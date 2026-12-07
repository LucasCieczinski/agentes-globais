/**
 * Multi-target plugin compiler.
 * Reads canonical plugins from `plugins/<name>/` and emits native bundles into
 * `dist/{antigravity,claude,opencode,codex}/<name>/`.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  parseMarkdownWithFrontmatter,
  yamlString,
  tomlString,
  formatTomlMultiline,
} from "./lib/frontmatter.mjs";
import {
  cleanDir,
  copyDirRecursive,
  ensureDir,
  readJson,
  toPosixPath,
  writeJson,
} from "./lib/fs-utils.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const ANTIGRAVITY_ALLOWED_MANIFEST_FIELDS = [
  "name",
  "displayName",
  "version",
  "description",
  "author",
  "homepage",
  "repository",
  "logo",
  "suggestedPrompts",
  "disabled",
];

function discoverPlugins(repoRoot = REPO_ROOT) {
  const pluginsRoot = path.join(repoRoot, "plugins");
  if (!fs.existsSync(pluginsRoot)) {
    return [];
  }

  return fs
    .readdirSync(pluginsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      dirName: entry.name,
      srcDir: path.join(pluginsRoot, entry.name),
      manifestPath: path.join(pluginsRoot, entry.name, "manifest.json"),
    }))
    .filter((item) => fs.existsSync(item.manifestPath));
}

function readCanonicalAgents(srcDir) {
  const agentsDir = path.join(srcDir, "agents");
  if (!fs.existsSync(agentsDir)) return [];

  return fs
    .readdirSync(agentsDir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) => {
      const filePath = path.join(agentsDir, e.name);
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = parseMarkdownWithFrontmatter(raw);
      const name = String(parsed.data.name || path.basename(e.name, ".md")).trim();
      const description = String(parsed.data.description || "").trim();
      const access = String(parsed.data.access || "read-only").trim();
      const capabilities = Array.isArray(parsed.data.capabilities)
        ? parsed.data.capabilities.map((c) => String(c).trim())
        : ["read", "search"];
      const body = parsed.body.trim();
      return {
        fileName: e.name,
        name,
        description,
        access,
        capabilities,
        body,
      };
    });
}

function mapAntigravityTools(capabilities, isReadOnly) {
  const tools = new Set();
  for (const cap of capabilities) {
    if (cap === "read" || cap === "search") {
      tools.add("read_file");
    } else if (cap === "shell") {
      tools.add("run_command");
      tools.add("manage_task");
    } else if (cap === "web") {
      tools.add("search_web");
    } else if ((cap === "edit" || cap === "write") && !isReadOnly) {
      tools.add(cap === "edit" ? "edit_file" : "write_file");
    }
  }
  if (tools.size === 0) {
    tools.add("read_file");
  }
  return [...tools];
}

function mapClaudeTools(capabilities, isReadOnly) {
  const tools = new Set();
  for (const cap of capabilities) {
    if (cap === "read") {
      tools.add("Read");
    } else if (cap === "search") {
      tools.add("Grep");
      tools.add("Glob");
    } else if (cap === "shell") {
      tools.add("Bash");
    } else if (cap === "web") {
      tools.add("WebSearch");
      tools.add("WebFetch");
    } else if (cap === "edit" && !isReadOnly) {
      tools.add("Edit");
    } else if (cap === "write" && !isReadOnly) {
      tools.add("Write");
    }
  }
  if (tools.size === 0) {
    tools.add("Read");
  }
  return [...tools];
}

function mapOpenCodeTools(capabilities, isReadOnly) {
  const has = (c) => capabilities.includes(c);
  return {
    read: has("read"),
    grep: has("search"),
    glob: has("search"),
    bash: has("shell"),
    edit: !isReadOnly && has("edit"),
    write: !isReadOnly && has("write"),
  };
}

function mapCopilotTools(capabilities, isReadOnly) {
  const tools = new Set();
  for (const cap of capabilities) {
    if (cap === "read") tools.add("read");
    else if (cap === "search") tools.add("search");
    else if (cap === "shell") tools.add("execute");
    else if (cap === "web") tools.add("web");
    else if ((cap === "edit" || cap === "write") && !isReadOnly) tools.add("edit");
  }
  if (tools.size === 0) {
    tools.add("read");
  }
  return [...tools];
}

function renderAntigravityAgent(agent) {
  const isReadOnly = agent.access === "read-only";
  const tools = mapAntigravityTools(agent.capabilities, isReadOnly);
  const frontmatter = [
    "---",
    `name: ${yamlString(agent.name)}`,
    `description: ${yamlString(agent.description)}`,
    "subagent: true",
    "mainAgent: false",
    `tools: [${tools.join(", ")}]`,
    "---",
  ].join("\n");
  return `${frontmatter}\n\n${agent.body}\n`;
}

function renderClaudeAgent(agent) {
  const isReadOnly = agent.access === "read-only";
  const tools = mapClaudeTools(agent.capabilities, isReadOnly);
  const lines = [
    "---",
    `name: ${yamlString(agent.name)}`,
    `description: ${yamlString(agent.description)}`,
    `tools: [${tools.join(", ")}]`,
  ];
  if (isReadOnly) {
    lines.push("disallowedTools: [Edit, Write]");
  }
  lines.push("---");
  return `${lines.join("\n")}\n\n${agent.body}\n`;
}

function renderOpenCodeAgent(agent) {
  const isReadOnly = agent.access === "read-only";
  const toolMap = mapOpenCodeTools(agent.capabilities, isReadOnly);
  const lines = [
    "---",
    `description: ${yamlString(agent.description)}`,
    "mode: subagent",
    "tools:",
    ...Object.entries(toolMap).map(([k, v]) => `  ${k}: ${v}`),
    "---",
  ];
  return `${lines.join("\n")}\n\n${agent.body}\n`;
}

function renderCodexAgentToml(agent) {
  const sandboxMode = agent.access === "read-only" ? "read-only" : "workspace-write";
  return [
    `name = ${tomlString(agent.name)}`,
    `description = ${tomlString(agent.description)}`,
    `sandbox_mode = ${tomlString(sandboxMode)}`,
    `developer_instructions = ${formatTomlMultiline(agent.body)}`,
    "",
  ].join("\n");
}

function renderCopilotAgent(agent) {
  const isReadOnly = agent.access === "read-only";
  const tools = mapCopilotTools(agent.capabilities, isReadOnly);
  const frontmatter = [
    "---",
    `name: ${yamlString(agent.name)}`,
    `description: ${yamlString(agent.description)}`,
    `tools: [${tools.map((t) => yamlString(t)).join(", ")}]`,
    "---",
  ].join("\n");
  return `${frontmatter}\n\n${agent.body}\n`;
}

function readRulesPlainMarkdown(srcDir) {
  const rulesPath = path.join(srcDir, "rules", "AGENTS.md");
  if (!fs.existsSync(rulesPath)) return null;
  const raw = fs.readFileSync(rulesPath, "utf8");
  const parsed = parseMarkdownWithFrontmatter(raw);
  return `${parsed.body.trim()}\n`;
}

function copyCommonAssets(srcDir, targetDir) {
  const skillsSrc = path.join(srcDir, "skills");
  if (fs.existsSync(skillsSrc)) {
    copyDirRecursive(skillsSrc, path.join(targetDir, "skills"));
  }
  const toolsSrc = path.join(srcDir, "tools");
  if (fs.existsSync(toolsSrc)) {
    copyDirRecursive(toolsSrc, path.join(targetDir, "tools"));
  }
  const readmeSrc = path.join(srcDir, "README.md");
  if (fs.existsSync(readmeSrc)) {
    ensureDir(targetDir);
    fs.copyFileSync(readmeSrc, path.join(targetDir, "README.md"));
  }
}

function buildAntigravityTarget({ srcDir, manifest, agents, rulesBody, outDir }) {
  ensureDir(outDir);

  const pluginJson = {};
  for (const field of ANTIGRAVITY_ALLOWED_MANIFEST_FIELDS) {
    if (manifest[field] !== undefined) {
      pluginJson[field] = manifest[field];
    }
  }
  writeJson(path.join(outDir, "plugin.json"), pluginJson);

  if (rulesBody) {
    ensureDir(path.join(outDir, "rules"));
    fs.writeFileSync(path.join(outDir, "rules", "AGENTS.md"), rulesBody, "utf8");
  }

  copyCommonAssets(srcDir, outDir);

  if (agents.length > 0) {
    ensureDir(path.join(outDir, "agents"));
    for (const agent of agents) {
      fs.writeFileSync(
        path.join(outDir, "agents", `${agent.name}.md`),
        renderAntigravityAgent(agent),
        "utf8"
      );
    }
  }

  if (manifest.mcpServers && Object.keys(manifest.mcpServers).length > 0) {
    const mcpServers = {};
    for (const [serverName, cfg] of Object.entries(manifest.mcpServers)) {
      if (cfg.url) {
        mcpServers[serverName] = { url: cfg.url, ...(cfg.headers ? { headers: cfg.headers } : {}) };
        continue;
      }
      const entryAbs = cfg.entry ? toPosixPath(path.resolve(outDir, cfg.entry)) : null;
      const args = [
        ...(entryAbs ? [entryAbs] : []),
        ...(Array.isArray(cfg.args) ? cfg.args : []),
      ];
      mcpServers[serverName] = {
        command: cfg.command || "node",
        args,
        ...(cfg.env ? { env: cfg.env } : {}),
      };
    }
    writeJson(path.join(outDir, "mcp_config.json"), { mcpServers });
  }

  // Antigravity hooks.json MUST sit directly at plugin root
  const agyDir = path.join(srcDir, "antigravity");
  if (fs.existsSync(agyDir)) {
    const hooksJsonSrc = path.join(agyDir, "hooks.json");
    if (fs.existsSync(hooksJsonSrc)) {
      fs.copyFileSync(hooksJsonSrc, path.join(outDir, "hooks.json"));
    }
    const hooksScriptsSrc = path.join(agyDir, "hooks");
    if (fs.existsSync(hooksScriptsSrc)) {
      copyDirRecursive(hooksScriptsSrc, path.join(outDir, "hooks"));
    }
  }
}

function buildClaudeTarget({ srcDir, manifest, agents, rulesBody, outDir }) {
  ensureDir(outDir);

  const claudeManifest = {
    name: manifest.name,
    version: manifest.version || "1.0.0",
    description: manifest.description || "",
    ...(manifest.author
      ? {
          author:
            typeof manifest.author === "string"
              ? { name: manifest.author }
              : manifest.author,
        }
      : {}),
  };
  writeJson(path.join(outDir, ".claude-plugin", "plugin.json"), claudeManifest);

  if (rulesBody) {
    fs.writeFileSync(path.join(outDir, "CLAUDE.md"), rulesBody, "utf8");
  }

  copyCommonAssets(srcDir, outDir);

  if (agents.length > 0) {
    ensureDir(path.join(outDir, "agents"));
    for (const agent of agents) {
      fs.writeFileSync(
        path.join(outDir, "agents", `${agent.name}.md`),
        renderClaudeAgent(agent),
        "utf8"
      );
    }
  }

  if (manifest.mcpServers && Object.keys(manifest.mcpServers).length > 0) {
    const mcpServers = {};
    for (const [serverName, cfg] of Object.entries(manifest.mcpServers)) {
      if (cfg.url) {
        mcpServers[serverName] = { type: "http", url: cfg.url };
        continue;
      }
      const entryRef = cfg.entry ? `\${CLAUDE_PLUGIN_ROOT}/${toPosixPath(cfg.entry)}` : null;
      const args = [
        ...(entryRef ? [entryRef] : []),
        ...(Array.isArray(cfg.args) ? cfg.args : []),
      ];
      mcpServers[serverName] = {
        command: cfg.command || "node",
        args,
        ...(cfg.env ? { env: cfg.env } : {}),
      };
    }
    writeJson(path.join(outDir, ".mcp.json"), { mcpServers });
  }
}

function buildOpenCodeTarget({ srcDir, manifest, agents, rulesBody, outDir }) {
  ensureDir(outDir);

  if (rulesBody) {
    fs.writeFileSync(path.join(outDir, "AGENTS.md"), rulesBody, "utf8");
  }

  copyCommonAssets(srcDir, outDir);

  if (agents.length > 0) {
    ensureDir(path.join(outDir, "agents"));
    for (const agent of agents) {
      fs.writeFileSync(
        path.join(outDir, "agents", `${agent.name}.md`),
        renderOpenCodeAgent(agent),
        "utf8"
      );
    }
  }

  if (manifest.mcpServers && Object.keys(manifest.mcpServers).length > 0) {
    const mcp = {};
    for (const [serverName, cfg] of Object.entries(manifest.mcpServers)) {
      if (cfg.url) {
        mcp[serverName] = { type: "remote", url: cfg.url, enabled: true };
        continue;
      }
      const entryAbs = cfg.entry ? toPosixPath(path.resolve(outDir, cfg.entry)) : null;
      const cmdParts = [
        cfg.command || "node",
        ...(entryAbs ? [entryAbs] : []),
        ...(Array.isArray(cfg.args) ? cfg.args : []),
      ];
      mcp[serverName] = {
        type: "local",
        command: cmdParts,
        enabled: true,
        ...(cfg.env ? { environment: cfg.env } : {}),
      };
    }
    writeJson(path.join(outDir, "opencode.mcp.snippet.json"), {
      $schema: "https://opencode.ai/config.json",
      mcp,
    });
  }
}

function buildCodexTarget({ srcDir, manifest, agents, rulesBody, outDir }) {
  ensureDir(outDir);

  if (rulesBody) {
    fs.writeFileSync(path.join(outDir, "AGENTS.md"), rulesBody, "utf8");
  }

  copyCommonAssets(srcDir, outDir);

  if (agents.length > 0) {
    ensureDir(path.join(outDir, "agents"));
    for (const agent of agents) {
      fs.writeFileSync(
        path.join(outDir, "agents", `${agent.name}.toml`),
        renderCodexAgentToml(agent),
        "utf8"
      );
    }
  }

  if (manifest.mcpServers && Object.keys(manifest.mcpServers).length > 0) {
    const lines = ["# Merge into ~/.codex/config.toml"];
    for (const [serverName, cfg] of Object.entries(manifest.mcpServers)) {
      lines.push("", `[mcp_servers.${serverName}]`);
      if (cfg.url) {
        lines.push(`url = ${tomlString(cfg.url)}`);
        continue;
      }
      const entryAbs = cfg.entry ? toPosixPath(path.resolve(outDir, cfg.entry)) : null;
      const args = [
        ...(entryAbs ? [entryAbs] : []),
        ...(Array.isArray(cfg.args) ? cfg.args : []),
      ];
      lines.push(`command = ${tomlString(cfg.command || "node")}`);
      lines.push(`args = [${args.map((a) => tomlString(a)).join(", ")}]`);
      if (cfg.env && Object.keys(cfg.env).length > 0) {
        lines.push("", `[mcp_servers.${serverName}.env]`);
        for (const [envKey, envVal] of Object.entries(cfg.env)) {
          lines.push(`${envKey} = ${tomlString(envVal)}`);
        }
      }
    }
    fs.writeFileSync(path.join(outDir, "config.mcp.snippet.toml"), `${lines.join("\n")}\n`, "utf8");
  }
}

function buildCopilotTarget({ srcDir, manifest, agents, rulesBody, outDir }) {
  ensureDir(outDir);

  if (rulesBody) {
    fs.writeFileSync(path.join(outDir, "AGENTS.md"), rulesBody, "utf8");
  }

  copyCommonAssets(srcDir, outDir);

  if (agents.length > 0) {
    ensureDir(path.join(outDir, "agents"));
    for (const agent of agents) {
      fs.writeFileSync(
        path.join(outDir, "agents", `${agent.name}.agent.md`),
        renderCopilotAgent(agent),
        "utf8"
      );
    }
  }

  if (manifest.mcpServers && Object.keys(manifest.mcpServers).length > 0) {
    const vscodeServers = {};
    const cliMcpServers = {};
    for (const [serverName, cfg] of Object.entries(manifest.mcpServers)) {
      if (cfg.url) {
        vscodeServers[serverName] = { type: "http", url: cfg.url };
        cliMcpServers[serverName] = { type: "http", url: cfg.url };
        continue;
      }
      const entryAbs = cfg.entry ? toPosixPath(path.resolve(outDir, cfg.entry)) : null;
      const args = [
        ...(entryAbs ? [entryAbs] : []),
        ...(Array.isArray(cfg.args) ? cfg.args : []),
      ];
      vscodeServers[serverName] = {
        type: "stdio",
        command: cfg.command || "node",
        args,
        ...(cfg.env ? { env: cfg.env } : {}),
      };
      cliMcpServers[serverName] = {
        command: cfg.command || "node",
        args,
        ...(cfg.env ? { env: cfg.env } : {}),
      };
    }
    writeJson(path.join(outDir, "vscode-mcp-snippet.json"), { servers: vscodeServers });
    writeJson(path.join(outDir, "copilot-cli-mcp-snippet.json"), { mcpServers: cliMcpServers });
  }
}

/**
 * Compiles all canonical plugins into `dist/`.
 * @param {string} repoRoot
 * @returns {Array<{ name: string, skills: number, agents: number, targets: string[] }>}
 */
export function buildAll(repoRoot = REPO_ROOT) {
  const plugins = discoverPlugins(repoRoot);
  if (plugins.length === 0) {
    throw new Error(`No plugins found in ${path.join(repoRoot, "plugins")}`);
  }

  const distRoot = path.join(repoRoot, "dist");
  cleanDir(distRoot);

  const summary = [];
  for (const plugin of plugins) {
    const manifest = readJson(plugin.manifestPath);
    const pluginName = manifest.name || plugin.dirName;
    const agents = readCanonicalAgents(plugin.srcDir);
    const rulesBody = readRulesPlainMarkdown(plugin.srcDir);
    const skillsDir = path.join(plugin.srcDir, "skills");
    const skillCount = fs.existsSync(skillsDir)
      ? fs.readdirSync(skillsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).length
      : 0;

    const ctx = {
      srcDir: plugin.srcDir,
      manifest: { ...manifest, name: pluginName },
      agents,
      rulesBody,
    };

    buildAntigravityTarget({
      ...ctx,
      outDir: path.join(distRoot, "antigravity", pluginName),
    });
    buildClaudeTarget({
      ...ctx,
      outDir: path.join(distRoot, "claude", pluginName),
    });
    buildOpenCodeTarget({
      ...ctx,
      outDir: path.join(distRoot, "opencode", pluginName),
    });
    buildCodexTarget({
      ...ctx,
      outDir: path.join(distRoot, "codex", pluginName),
    });
    buildCopilotTarget({
      ...ctx,
      outDir: path.join(distRoot, "copilot", pluginName),
    });

    summary.push({
      name: pluginName,
      skills: skillCount,
      agents: agents.length,
      targets: ["antigravity", "claude", "opencode", "codex", "copilot"],
    });
  }

  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const summary = buildAll();
  console.log("Build completed successfully:\n");
  for (const item of summary) {
    console.log(
      `  - ${item.name}: ${item.skills} skills, ${item.agents} subagents -> [${item.targets.join(", ")}]`
    );
  }
}
