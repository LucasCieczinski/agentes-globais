/**
 * Global syncer for Antigravity, Claude Code, OpenCode, and Codex.
 * Installs or uninstalls compiled plugins into user home paths cleanly,
 * with dry-run support and an overridable `--home` flag for isolated testing.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tomlString } from "./lib/frontmatter.mjs";
import {
  ensureDir,
  readJson,
  removeManagedBlock,
  syncDirInPlace,
  toPosixPath,
  upsertManagedBlock,
  writeJson,
} from "./lib/fs-utils.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const VALID_TARGETS = new Set(["antigravity", "claude", "opencode", "codex", "copilot", "all"]);

function parseCliArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    }
  }
  return flags;
}

function listAvailablePlugins(repoRoot, filterCsv) {
  const agyRoot = path.join(repoRoot, "dist", "antigravity");
  if (!fs.existsSync(agyRoot)) {
    throw new Error("dist/ is empty or missing. Run `npm run build` first.");
  }

  const built = fs
    .readdirSync(agyRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  if (!filterCsv) return built;

  const requested = filterCsv
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  for (const r of requested) {
    if (!built.includes(r)) {
      throw new Error(`Requested plugin "${r}" is not built in dist/. Available: ${built.join(", ")}`);
    }
  }
  return requested;
}

function loadManifestServers(repoRoot, pluginName) {
  const manifestPath = path.join(repoRoot, "plugins", pluginName, "manifest.json");
  if (!fs.existsSync(manifestPath)) return {};
  return readJson(manifestPath).mcpServers || {};
}

function logAction(logs, dryRun, msg) {
  const line = dryRun ? `[DRY-RUN] ${msg}` : msg;
  logs.push(line);
}

function syncAntigravity({ repoRoot, homeDir, pluginName, uninstall, dryRun, logs }) {
  const installDir = path.join(homeDir, ".gemini", "config", "plugins", pluginName);
  const srcDir = path.join(repoRoot, "dist", "antigravity", pluginName);

  if (uninstall) {
    if (fs.existsSync(installDir)) {
      logAction(logs, dryRun, `Remove Antigravity plugin: ${toPosixPath(installDir)}`);
      if (!dryRun) {
        fs.rmSync(installDir, { recursive: true, force: true });
      }
    } else {
      logAction(logs, dryRun, `Antigravity plugin not installed (skip): ${pluginName}`);
    }
    return;
  }

  logAction(logs, dryRun, `Install Antigravity plugin ${pluginName} -> ${toPosixPath(installDir)}`);
  if (!dryRun) {
    syncDirInPlace(srcDir, installDir);

    const mcpConfigPath = path.join(installDir, "mcp_config.json");
    if (fs.existsSync(mcpConfigPath)) {
      const mcpConfig = readJson(mcpConfigPath);
      const manifestServers = loadManifestServers(repoRoot, pluginName);
      for (const [serverName, cfg] of Object.entries(mcpConfig.mcpServers || {})) {
        const entry = manifestServers[serverName]?.entry;
        if (entry && Array.isArray(cfg.args)) {
          cfg.args[0] = toPosixPath(path.resolve(installDir, entry));
        }
      }
      writeJson(mcpConfigPath, mcpConfig);
    }
  }

  logAction(
    logs,
    dryRun,
    `Manage in Antigravity UI: [${pluginName}](customization://${pluginName}) (config.json untouched)`
  );
}

function buildRewrittenMcpSnippets({ target, pluginName, manifestServers, installedToolsDir }) {
  if (target === "claude") {
    const mcpServers = {};
    for (const [serverName, cfg] of Object.entries(manifestServers)) {
      if (cfg.url) {
        mcpServers[serverName] = { type: "http", url: cfg.url };
        continue;
      }
      const relFromTools = cfg.entry ? toPosixPath(cfg.entry).replace(/^tools\//, "") : null;
      const entryAbs = relFromTools ? toPosixPath(path.resolve(installedToolsDir, relFromTools)) : null;
      mcpServers[serverName] = {
        command: cfg.command || "node",
        args: [...(entryAbs ? [entryAbs] : []), ...(Array.isArray(cfg.args) ? cfg.args : [])],
        ...(cfg.env ? { env: cfg.env } : {}),
      };
    }
    return [
      {
        fileName: "mcp-snippet.json",
        content: `${JSON.stringify({ mcpServers }, null, 2)}\n`,
      },
    ];
  }

  if (target === "opencode") {
    const mcp = {};
    for (const [serverName, cfg] of Object.entries(manifestServers)) {
      if (cfg.url) {
        mcp[serverName] = { type: "remote", url: cfg.url, enabled: true };
        continue;
      }
      const relFromTools = cfg.entry ? toPosixPath(cfg.entry).replace(/^tools\//, "") : null;
      const entryAbs = relFromTools ? toPosixPath(path.resolve(installedToolsDir, relFromTools)) : null;
      mcp[serverName] = {
        type: "local",
        command: [
          cfg.command || "node",
          ...(entryAbs ? [entryAbs] : []),
          ...(Array.isArray(cfg.args) ? cfg.args : []),
        ],
        enabled: true,
        ...(cfg.env ? { environment: cfg.env } : {}),
      };
    }
    return [
      {
        fileName: "opencode-mcp-snippet.json",
        content: `${JSON.stringify({ $schema: "https://opencode.ai/config.json", mcp }, null, 2)}\n`,
      },
    ];
  }

  if (target === "copilot") {
    const vscodeServers = {};
    const cliMcpServers = {};
    for (const [serverName, cfg] of Object.entries(manifestServers)) {
      if (cfg.url) {
        vscodeServers[serverName] = { type: "http", url: cfg.url };
        cliMcpServers[serverName] = { type: "http", url: cfg.url };
        continue;
      }
      const relFromTools = cfg.entry ? toPosixPath(cfg.entry).replace(/^tools\//, "") : null;
      const entryAbs = relFromTools ? toPosixPath(path.resolve(installedToolsDir, relFromTools)) : null;
      const args = [...(entryAbs ? [entryAbs] : []), ...(Array.isArray(cfg.args) ? cfg.args : [])];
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
    return [
      {
        fileName: "vscode-mcp-snippet.json",
        content: `${JSON.stringify({ servers: vscodeServers }, null, 2)}\n`,
      },
      {
        fileName: "copilot-cli-mcp-snippet.json",
        content: `${JSON.stringify({ mcpServers: cliMcpServers }, null, 2)}\n`,
      },
    ];
  }

  // codex
  const lines = [`# Merge into ~/.codex/config.toml (installed for ${pluginName})`];
  for (const [serverName, cfg] of Object.entries(manifestServers)) {
    lines.push("", `[mcp_servers.${serverName}]`);
    if (cfg.url) {
      lines.push(`url = ${tomlString(cfg.url)}`);
      continue;
    }
    const relFromTools = cfg.entry ? toPosixPath(cfg.entry).replace(/^tools\//, "") : null;
    const entryAbs = relFromTools ? toPosixPath(path.resolve(installedToolsDir, relFromTools)) : null;
    const args = [...(entryAbs ? [entryAbs] : []), ...(Array.isArray(cfg.args) ? cfg.args : [])];
    lines.push(`command = ${tomlString(cfg.command || "node")}`);
    lines.push(`args = [${args.map((a) => tomlString(a)).join(", ")}]`);
  }
  return [
    {
      fileName: "codex-mcp-snippet.toml",
      content: `${lines.join("\n")}\n`,
    },
  ];
}

function getTargetConfig(target, homeDir) {
  if (target === "claude") {
    const base = path.join(homeDir, ".claude");
    return {
      baseDir: base,
      skillsDir: path.join(base, "skills"),
      agentsDir: path.join(base, "agents"),
      toolsRoot: path.join(base, "agentes-globais"),
      instructionsFile: path.join(base, "CLAUDE.md"),
      rulesFileName: "CLAUDE.md",
      agentExt: ".md",
    };
  }
  if (target === "opencode") {
    const base = path.join(homeDir, ".config", "opencode");
    return {
      baseDir: base,
      skillsDir: path.join(base, "skills"),
      agentsDir: path.join(base, "agents"),
      toolsRoot: path.join(base, "agentes-globais"),
      instructionsFile: path.join(base, "AGENTS.md"),
      rulesFileName: "AGENTS.md",
      agentExt: ".md",
    };
  }
  if (target === "copilot") {
    const base = path.join(homeDir, ".copilot");
    return {
      baseDir: base,
      skillsDir: path.join(base, "skills"),
      agentsDir: path.join(base, "agents"),
      toolsRoot: path.join(base, "agentes-globais"),
      instructionsFile: path.join(base, "AGENTS.md"),
      rulesFileName: "AGENTS.md",
      agentExt: ".agent.md",
    };
  }
  // codex
  const base = path.join(homeDir, ".codex");
  return {
    baseDir: base,
    skillsDir: path.join(base, "skills"),
    agentsDir: path.join(base, "agents"),
    toolsRoot: path.join(base, "agentes-globais"),
    instructionsFile: path.join(base, "AGENTS.md"),
    rulesFileName: "AGENTS.md",
    agentExt: ".toml",
  };
}

function syncStandardTarget({ target, repoRoot, homeDir, pluginName, uninstall, dryRun, logs }) {
  const cfg = getTargetConfig(target, homeDir);
  const srcDir = path.join(repoRoot, "dist", target, pluginName);
  const srcSkillsDir = path.join(srcDir, "skills");
  const srcAgentsDir = path.join(srcDir, "agents");
  const srcToolsDir = path.join(srcDir, "tools");
  const pluginBundleDir = path.join(cfg.toolsRoot, pluginName);

  const skillNames = fs.existsSync(srcSkillsDir)
    ? fs.readdirSync(srcSkillsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
    : [];
  const agentFiles = fs.existsSync(srcAgentsDir)
    ? fs.readdirSync(srcAgentsDir, { withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith(cfg.agentExt)).map((f) => f.name)
    : [];

  if (uninstall) {
    for (const skill of skillNames) {
      const destSkill = path.join(cfg.skillsDir, skill);
      if (fs.existsSync(destSkill)) {
        logAction(logs, dryRun, `[${target}] Remove skill: ${toPosixPath(destSkill)}`);
        if (!dryRun) fs.rmSync(destSkill, { recursive: true, force: true });
      }
    }
    for (const agentFile of agentFiles) {
      const destAgent = path.join(cfg.agentsDir, agentFile);
      if (fs.existsSync(destAgent)) {
        logAction(logs, dryRun, `[${target}] Remove agent: ${toPosixPath(destAgent)}`);
        if (!dryRun) fs.rmSync(destAgent, { force: true });
      }
    }
    if (fs.existsSync(pluginBundleDir)) {
      logAction(logs, dryRun, `[${target}] Remove tools/snippets: ${toPosixPath(pluginBundleDir)}`);
      if (!dryRun) fs.rmSync(pluginBundleDir, { recursive: true, force: true });
    }
    if (fs.existsSync(cfg.instructionsFile)) {
      const existing = fs.readFileSync(cfg.instructionsFile, "utf8");
      const updated = removeManagedBlock(existing, pluginName);
      if (updated !== existing) {
        logAction(
          logs,
          dryRun,
          `[${target}] Remove managed block "${pluginName}" from ${toPosixPath(cfg.instructionsFile)}`
        );
        if (!dryRun) {
          fs.writeFileSync(cfg.instructionsFile, updated, "utf8");
        }
      }
    }
    return;
  }

  // Install / update
  for (const skill of skillNames) {
    const destSkill = path.join(cfg.skillsDir, skill);
    logAction(logs, dryRun, `[${target}] Sync skill ${skill} -> ${toPosixPath(destSkill)}`);
    if (!dryRun) {
      syncDirInPlace(path.join(srcSkillsDir, skill), destSkill);
    }
  }

  for (const agentFile of agentFiles) {
    const destAgent = path.join(cfg.agentsDir, agentFile);
    logAction(logs, dryRun, `[${target}] Sync agent ${agentFile} -> ${toPosixPath(destAgent)}`);
    if (!dryRun) {
      ensureDir(cfg.agentsDir);
      fs.copyFileSync(path.join(srcAgentsDir, agentFile), destAgent);
    }
  }

  const installedToolsDir = path.join(pluginBundleDir, "tools");
  if (fs.existsSync(srcToolsDir)) {
    logAction(logs, dryRun, `[${target}] Sync tools -> ${toPosixPath(installedToolsDir)}`);
    if (!dryRun) {
      syncDirInPlace(srcToolsDir, installedToolsDir);
    }
  }

  const manifestServers = loadManifestServers(repoRoot, pluginName);
  if (Object.keys(manifestServers).length > 0) {
    const snippets = buildRewrittenMcpSnippets({
      target,
      pluginName,
      manifestServers,
      installedToolsDir,
    });
    for (const snippet of snippets) {
      const snippetPath = path.join(pluginBundleDir, snippet.fileName);
      logAction(logs, dryRun, `[${target}] Write MCP snippet -> ${toPosixPath(snippetPath)}`);
      if (!dryRun) {
        ensureDir(pluginBundleDir);
        fs.writeFileSync(snippetPath, snippet.content, "utf8");
      }
    }
  }

  const srcRulesPath = path.join(srcDir, cfg.rulesFileName);
  if (fs.existsSync(srcRulesPath)) {
    const rulesContent = fs.readFileSync(srcRulesPath, "utf8");
    logAction(
      logs,
      dryRun,
      `[${target}] Upsert managed rules block "${pluginName}" in ${toPosixPath(cfg.instructionsFile)}`
    );
    if (!dryRun) {
      ensureDir(path.dirname(cfg.instructionsFile));
      const existing = fs.existsSync(cfg.instructionsFile)
        ? fs.readFileSync(cfg.instructionsFile, "utf8")
        : "";
      const next = upsertManagedBlock(existing, pluginName, rulesContent);
      fs.writeFileSync(cfg.instructionsFile, next, "utf8");
    }
  }
}

export function runSync({
  repoRoot = REPO_ROOT,
  target,
  pluginsCsv,
  uninstall = false,
  dryRun = false,
  homeDir = os.homedir(),
}) {
  if (!target || !VALID_TARGETS.has(target)) {
    throw new Error(
      `Invalid or missing --target "${target}". Expected one of: antigravity, claude, opencode, codex, copilot, all`
    );
  }

  const targets =
    target === "all" ? ["antigravity", "claude", "opencode", "codex", "copilot"] : [target];
  const plugins = listAvailablePlugins(repoRoot, pluginsCsv);
  const logs = [];

  for (const t of targets) {
    for (const pluginName of plugins) {
      if (t === "antigravity") {
        syncAntigravity({ repoRoot, homeDir, pluginName, uninstall, dryRun, logs });
      } else {
        syncStandardTarget({ target: t, repoRoot, homeDir, pluginName, uninstall, dryRun, logs });
      }
    }
  }

  return { targets, plugins, uninstall, dryRun, homeDir, logs };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const flags = parseCliArgs(process.argv.slice(2));
  try {
    const result = runSync({
      target: typeof flags.target === "string" ? flags.target : "",
      pluginsCsv: typeof flags.plugins === "string" ? flags.plugins : undefined,
      uninstall: Boolean(flags.uninstall),
      dryRun: Boolean(flags["dry-run"]),
      homeDir: typeof flags.home === "string" ? path.resolve(flags.home) : os.homedir(),
    });
    for (const line of result.logs) {
      console.log(line);
    }
  } catch (err) {
    console.error(`Sync error: ${err?.message || String(err)}`);
    process.exit(1);
  }
}
