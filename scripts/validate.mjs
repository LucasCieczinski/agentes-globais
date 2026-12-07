/**
 * Validates canonical plugins (`plugins/*`) and compiled multi-target bundles (`dist/*`).
 * Exits non-zero if any schema, link, permission, or TOML/JSON invariant fails.
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseMarkdownWithFrontmatter } from "./lib/frontmatter.mjs";
import { readJson } from "./lib/fs-utils.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const KEBAB_CASE_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ANTIGRAVITY_ALLOWED_FIELDS = new Set([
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
]);
const ANTIGRAVITY_VALID_TOOLS = new Set([
  "read_file",
  "edit_file",
  "write_file",
  "run_command",
  "manage_task",
  "search_web",
]);

function checkPythonTomllibAvailable() {
  for (const bin of ["python", "python3", "py"]) {
    try {
      execFileSync(bin, ["-c", "import tomllib"], { stdio: ["pipe", "pipe", "pipe"] });
      return bin;
    } catch {
      // try next
    }
  }
  return null;
}

function parseTomlWithPython(pythonBin, filePath) {
  const script = [
    "import json, sys, tomllib",
    "with open(sys.argv[1], 'rb') as f:",
    "    data = tomllib.load(f)",
    "print(json.dumps(data))",
  ].join("\n");
  const out = execFileSync(pythonBin, ["-c", script, filePath], {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
  return JSON.parse(out);
}

function collectMarkdownRelativeLinks(markdownBody) {
  // Strip fenced code blocks so illustrative markdown examples aren't treated as file links
  const withoutFences = markdownBody.replace(/```[\s\S]*?```/g, "");
  const links = [];
  const regex = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let match;
  while ((match = regex.exec(withoutFences)) !== null) {
    const target = match[1].trim();
    if (
      !target ||
      target.startsWith("#") ||
      target.startsWith("http://") ||
      target.startsWith("https://") ||
      target.startsWith("mailto:") ||
      /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(target)
    ) {
      continue;
    }
    const cleanTarget = target.split("#")[0];
    if (cleanTarget) {
      links.push(cleanTarget);
    }
  }
  return links;
}

function validateSkillsTree(skillsDir, label, errors) {
  if (!fs.existsSync(skillsDir)) {
    errors.push(`${label}: missing skills/ directory`);
    return 0;
  }

  const dirs = fs.readdirSync(skillsDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  let count = 0;

  for (const dir of dirs) {
    count += 1;
    const skillDir = path.join(skillsDir, dir.name);
    const skillMd = path.join(skillDir, "SKILL.md");
    if (!fs.existsSync(skillMd)) {
      errors.push(`${label}/skills/${dir.name}: missing SKILL.md`);
      continue;
    }

    const parsed = parseMarkdownWithFrontmatter(fs.readFileSync(skillMd, "utf8"));
    if (!parsed.hasFrontmatter) {
      errors.push(`${label}/skills/${dir.name}/SKILL.md: missing YAML frontmatter`);
      continue;
    }
    if (parsed.data.name !== dir.name) {
      errors.push(
        `${label}/skills/${dir.name}/SKILL.md: frontmatter name "${parsed.data.name}" must match folder "${dir.name}"`
      );
    }
    if (!parsed.data.description || String(parsed.data.description).trim().length < 10) {
      errors.push(`${label}/skills/${dir.name}/SKILL.md: frontmatter description is missing or too short`);
    }

    const relLinks = collectMarkdownRelativeLinks(parsed.body);
    for (const rel of relLinks) {
      const resolved = path.resolve(skillDir, rel);
      if (!fs.existsSync(resolved)) {
        errors.push(`${label}/skills/${dir.name}/SKILL.md: broken relative link "${rel}"`);
      }
    }
  }

  return count;
}

export function validateAll(repoRoot = REPO_ROOT) {
  const errors = [];
  const checks = [];
  const pythonBin = checkPythonTomllibAvailable();

  const pluginsRoot = path.join(repoRoot, "plugins");
  if (!fs.existsSync(pluginsRoot)) {
    throw new Error(`Missing plugins/ directory at ${pluginsRoot}`);
  }

  const pluginDirs = fs
    .readdirSync(pluginsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory());

  const seenNames = new Set();
  const canonicalReadOnlyByPlugin = new Map();

  // 1. Validate canonical plugins
  for (const dir of pluginDirs) {
    const srcDir = path.join(pluginsRoot, dir.name);
    const manifestPath = path.join(srcDir, "manifest.json");
    if (!fs.existsSync(manifestPath)) {
      errors.push(`plugins/${dir.name}: missing manifest.json`);
      continue;
    }

    let manifest;
    try {
      manifest = readJson(manifestPath);
    } catch (err) {
      errors.push(`plugins/${dir.name}/manifest.json: invalid JSON (${err.message})`);
      continue;
    }

    const pluginName = manifest.name;
    if (!pluginName || !KEBAB_CASE_REGEX.test(pluginName)) {
      errors.push(`plugins/${dir.name}/manifest.json: name "${pluginName}" must be lowercase kebab-case`);
    } else if (seenNames.has(pluginName)) {
      errors.push(`plugins/${dir.name}: duplicate plugin name "${pluginName}"`);
    } else {
      seenNames.add(pluginName);
    }

    if (!manifest.description || String(manifest.description).trim().length < 10) {
      errors.push(`plugins/${dir.name}/manifest.json: description is required`);
    }

    validateSkillsTree(path.join(srcDir, "skills"), `canonical:${pluginName}`, errors);

    const readOnlyAgents = new Set();
    const agentsDir = path.join(srcDir, "agents");
    if (fs.existsSync(agentsDir)) {
      for (const f of fs.readdirSync(agentsDir, { withFileTypes: true })) {
        if (!f.isFile() || !f.name.endsWith(".md")) continue;
        const parsed = parseMarkdownWithFrontmatter(
          fs.readFileSync(path.join(agentsDir, f.name), "utf8")
        );
        const agentName = String(parsed.data.name || path.basename(f.name, ".md"));
        if (!parsed.hasFrontmatter || !parsed.data.description) {
          errors.push(`canonical:${pluginName}/agents/${f.name}: missing frontmatter or description`);
        }
        if ((parsed.data.access || "read-only") === "read-only") {
          readOnlyAgents.add(agentName);
        }
      }
    }
    canonicalReadOnlyByPlugin.set(pluginName, readOnlyAgents);

    // 2. Validate built targets for each canonical plugin
    const distRoot = path.join(repoRoot, "dist");

    // --- Antigravity ---
    const agyDir = path.join(distRoot, "antigravity", pluginName);
    const agyPluginJsonPath = path.join(agyDir, "plugin.json");
    if (!fs.existsSync(agyPluginJsonPath)) {
      errors.push(`dist/antigravity/${pluginName}: missing plugin.json`);
    } else {
      const pj = readJson(agyPluginJsonPath);
      for (const key of Object.keys(pj)) {
        if (!ANTIGRAVITY_ALLOWED_FIELDS.has(key)) {
          errors.push(`dist/antigravity/${pluginName}/plugin.json: unknown top-level field "${key}"`);
        }
      }
      if (Array.isArray(pj.suggestedPrompts) && pj.suggestedPrompts.length > 3) {
        errors.push(`dist/antigravity/${pluginName}/plugin.json: suggestedPrompts exceeds 3 items`);
      }
    }

    const agyRulesPath = path.join(agyDir, "rules", "AGENTS.md");
    if (fs.existsSync(agyRulesPath)) {
      const buf = fs.readFileSync(agyRulesPath);
      if (buf.byteLength > 24000) {
        errors.push(`dist/antigravity/${pluginName}/rules/AGENTS.md: exceeds 24,000 byte cap (${buf.byteLength})`);
      }
      const parsedRule = parseMarkdownWithFrontmatter(buf.toString("utf8"));
      if (parsedRule.hasFrontmatter) {
        errors.push(`dist/antigravity/${pluginName}/rules/AGENTS.md: must not contain YAML frontmatter`);
      }
    }

    validateSkillsTree(path.join(agyDir, "skills"), `antigravity:${pluginName}`, errors);

    const agyAgentsDir = path.join(agyDir, "agents");
    if (fs.existsSync(agyAgentsDir)) {
      for (const f of fs.readdirSync(agyAgentsDir, { withFileTypes: true })) {
        if (!f.isFile() || !f.name.endsWith(".md")) continue;
        const parsed = parseMarkdownWithFrontmatter(
          fs.readFileSync(path.join(agyAgentsDir, f.name), "utf8")
        );
        const aName = String(parsed.data.name || path.basename(f.name, ".md"));
        if (parsed.data.subagent !== true || parsed.data.mainAgent !== false) {
          errors.push(`antigravity:${pluginName}/agents/${f.name}: must set subagent: true and mainAgent: false`);
        }
        const tools = Array.isArray(parsed.data.tools) ? parsed.data.tools : [];
        for (const t of tools) {
          if (!ANTIGRAVITY_VALID_TOOLS.has(t)) {
            errors.push(`antigravity:${pluginName}/agents/${f.name}: invalid Antigravity tool "${t}"`);
          }
        }
        if (readOnlyAgents.has(aName) && (tools.includes("edit_file") || tools.includes("write_file"))) {
          errors.push(`antigravity:${pluginName}/agents/${f.name}: read-only agent cannot grant edit_file/write_file`);
        }
      }
    }

    const agyMcpPath = path.join(agyDir, "mcp_config.json");
    if (fs.existsSync(agyMcpPath)) {
      const mcp = readJson(agyMcpPath);
      for (const [srv, cfg] of Object.entries(mcp.mcpServers || {})) {
        if (cfg.args?.[0] && !fs.existsSync(cfg.args[0])) {
          errors.push(`antigravity:${pluginName}/mcp_config.json: missing MCP target "${cfg.args[0]}" for ${srv}`);
        }
      }
    }

    const agyHooksPath = path.join(agyDir, "hooks.json");
    if (fs.existsSync(agyHooksPath)) {
      try {
        const hooksCfg = readJson(agyHooksPath);
        const validateHookScript = (hookName, h) => {
          const cmdParts = String(h?.command || "").trim().split(/\s+/);
          const scriptCandidate = cmdParts[0] === "node" ? cmdParts[1] : cmdParts[0];
          if (scriptCandidate && !fs.existsSync(path.resolve(agyDir, scriptCandidate))) {
            errors.push(
              `antigravity:${pluginName}/hooks.json (${hookName}): referenced script "${scriptCandidate}" does not exist`
            );
          }
        };
        for (const [hookName, spec] of Object.entries(hooksCfg)) {
          for (const evt of ["PreToolUse", "PostToolUse"]) {
            for (const group of spec[evt] || []) {
              for (const h of group.hooks || []) {
                validateHookScript(hookName, h);
              }
            }
          }
          for (const flatEvt of ["SessionStart", "PreInvocation", "PostInvocation", "Stop"]) {
            for (const h of spec[flatEvt] || []) {
              validateHookScript(hookName, h);
            }
          }
        }
      } catch (err) {
        errors.push(`antigravity:${pluginName}/hooks.json: invalid JSON (${err.message})`);
      }
    }

    // --- Claude Code ---
    const claudeDir = path.join(distRoot, "claude", pluginName);
    const claudeManifestPath = path.join(claudeDir, ".claude-plugin", "plugin.json");
    if (!fs.existsSync(claudeManifestPath)) {
      errors.push(`dist/claude/${pluginName}: missing .claude-plugin/plugin.json`);
    } else {
      readJson(claudeManifestPath);
    }
    validateSkillsTree(path.join(claudeDir, "skills"), `claude:${pluginName}`, errors);

    const claudeAgentsDir = path.join(claudeDir, "agents");
    if (fs.existsSync(claudeAgentsDir)) {
      for (const f of fs.readdirSync(claudeAgentsDir, { withFileTypes: true })) {
        if (!f.isFile() || !f.name.endsWith(".md")) continue;
        const parsed = parseMarkdownWithFrontmatter(
          fs.readFileSync(path.join(claudeAgentsDir, f.name), "utf8")
        );
        const aName = String(parsed.data.name || path.basename(f.name, ".md"));
        const tools = Array.isArray(parsed.data.tools) ? parsed.data.tools : [];
        const disallowed = Array.isArray(parsed.data.disallowedTools)
          ? parsed.data.disallowedTools
          : [];
        if (readOnlyAgents.has(aName)) {
          if (tools.includes("Edit") || tools.includes("Write")) {
            errors.push(`claude:${pluginName}/agents/${f.name}: read-only agent grants Edit/Write`);
          }
          if (!disallowed.includes("Edit") || !disallowed.includes("Write")) {
            errors.push(`claude:${pluginName}/agents/${f.name}: read-only agent must disallow [Edit, Write]`);
          }
        }
      }
    }

    const claudeMcpPath = path.join(claudeDir, ".mcp.json");
    if (fs.existsSync(claudeMcpPath)) {
      const mcp = readJson(claudeMcpPath);
      for (const [srv, cfg] of Object.entries(mcp.mcpServers || {})) {
        const arg0 = cfg.args?.[0];
        if (arg0 && arg0.startsWith("${CLAUDE_PLUGIN_ROOT}/")) {
          const rel = arg0.slice("${CLAUDE_PLUGIN_ROOT}/".length);
          if (!fs.existsSync(path.resolve(claudeDir, rel))) {
            errors.push(`claude:${pluginName}/.mcp.json: missing MCP target "${rel}" for ${srv}`);
          }
        }
      }
    }

    // --- OpenCode ---
    const ocDir = path.join(distRoot, "opencode", pluginName);
    validateSkillsTree(path.join(ocDir, "skills"), `opencode:${pluginName}`, errors);

    const ocAgentsDir = path.join(ocDir, "agents");
    if (fs.existsSync(ocAgentsDir)) {
      for (const f of fs.readdirSync(ocAgentsDir, { withFileTypes: true })) {
        if (!f.isFile() || !f.name.endsWith(".md")) continue;
        const parsed = parseMarkdownWithFrontmatter(
          fs.readFileSync(path.join(ocAgentsDir, f.name), "utf8")
        );
        const aName = path.basename(f.name, ".md");
        if (parsed.data.mode !== "subagent") {
          errors.push(`opencode:${pluginName}/agents/${f.name}: mode must be "subagent"`);
        }
        const toolsMap = parsed.data.tools || {};
        if (readOnlyAgents.has(aName) && (toolsMap.edit !== false || toolsMap.write !== false)) {
          errors.push(`opencode:${pluginName}/agents/${f.name}: read-only agent must set edit: false and write: false`);
        }
      }
    }

    const ocMcpPath = path.join(ocDir, "opencode.mcp.snippet.json");
    if (fs.existsSync(ocMcpPath)) {
      const ocMcp = readJson(ocMcpPath);
      for (const [srv, cfg] of Object.entries(ocMcp.mcp || {})) {
        const scriptPath = cfg.command?.[1];
        if (scriptPath && !fs.existsSync(scriptPath)) {
          errors.push(`opencode:${pluginName}/opencode.mcp.snippet.json: missing MCP target "${scriptPath}" for ${srv}`);
        }
      }
    }

    // --- Codex ---
    const codexDir = path.join(distRoot, "codex", pluginName);
    validateSkillsTree(path.join(codexDir, "skills"), `codex:${pluginName}`, errors);

    const codexAgentsDir = path.join(codexDir, "agents");
    if (fs.existsSync(codexAgentsDir)) {
      for (const f of fs.readdirSync(codexAgentsDir, { withFileTypes: true })) {
        if (!f.isFile() || !f.name.endsWith(".toml")) continue;
        const fullPath = path.join(codexAgentsDir, f.name);
        const aName = path.basename(f.name, ".toml");
        if (pythonBin) {
          try {
            const parsedToml = parseTomlWithPython(pythonBin, fullPath);
            for (const req of ["name", "description", "sandbox_mode", "developer_instructions"]) {
              if (!parsedToml[req]) {
                errors.push(`codex:${pluginName}/agents/${f.name}: missing TOML field "${req}"`);
              }
            }
            if (readOnlyAgents.has(aName) && parsedToml.sandbox_mode !== "read-only") {
              errors.push(`codex:${pluginName}/agents/${f.name}: read-only agent must use sandbox_mode = "read-only"`);
            }
          } catch (err) {
            errors.push(`codex:${pluginName}/agents/${f.name}: invalid TOML (${err.message})`);
          }
        } else {
          const text = fs.readFileSync(fullPath, "utf8");
          for (const req of ["name =", "description =", "sandbox_mode =", "developer_instructions ="]) {
            if (!text.includes(req)) {
              errors.push(`codex:${pluginName}/agents/${f.name}: missing TOML field "${req}"`);
            }
          }
        }
      }
    }

    const codexMcpPath = path.join(codexDir, "config.mcp.snippet.toml");
    if (fs.existsSync(codexMcpPath) && pythonBin) {
      try {
        const parsedMcpToml = parseTomlWithPython(pythonBin, codexMcpPath);
        for (const [srv, cfg] of Object.entries(parsedMcpToml.mcp_servers || {})) {
          const scriptPath = cfg.args?.[0];
          if (scriptPath && !fs.existsSync(scriptPath)) {
            errors.push(`codex:${pluginName}/config.mcp.snippet.toml: missing MCP target "${scriptPath}" for ${srv}`);
          }
        }
      } catch (err) {
        errors.push(`codex:${pluginName}/config.mcp.snippet.toml: invalid TOML (${err.message})`);
      }
    }

    // --- GitHub Copilot ---
    const copilotDir = path.join(distRoot, "copilot", pluginName);
    validateSkillsTree(path.join(copilotDir, "skills"), `copilot:${pluginName}`, errors);

    const copilotAgentsDir = path.join(copilotDir, "agents");
    if (fs.existsSync(copilotAgentsDir)) {
      for (const f of fs.readdirSync(copilotAgentsDir, { withFileTypes: true })) {
        if (!f.isFile() || !f.name.endsWith(".agent.md")) continue;
        const parsed = parseMarkdownWithFrontmatter(
          fs.readFileSync(path.join(copilotAgentsDir, f.name), "utf8")
        );
        const aName = String(parsed.data.name || path.basename(f.name, ".agent.md"));
        if (!parsed.hasFrontmatter || !parsed.data.name || !parsed.data.description) {
          errors.push(`copilot:${pluginName}/agents/${f.name}: missing frontmatter name or description`);
        }
        const tools = Array.isArray(parsed.data.tools) ? parsed.data.tools : null;
        if (!tools || tools.length === 0) {
          errors.push(`copilot:${pluginName}/agents/${f.name}: tools array is required`);
        } else if (readOnlyAgents.has(aName) && tools.includes("edit")) {
          errors.push(`copilot:${pluginName}/agents/${f.name}: read-only agent cannot include "edit" tool`);
        }
      }
    }

    const copilotVscodeMcp = path.join(copilotDir, "vscode-mcp-snippet.json");
    if (fs.existsSync(copilotVscodeMcp)) {
      const cfg = readJson(copilotVscodeMcp);
      for (const [srv, srvCfg] of Object.entries(cfg.servers || {})) {
        if (srvCfg.command && srvCfg.type !== "stdio") {
          errors.push(`copilot:${pluginName}/vscode-mcp-snippet.json: ${srv} must set type: "stdio"`);
        }
        if (srvCfg.args?.[0] && !fs.existsSync(srvCfg.args[0])) {
          errors.push(`copilot:${pluginName}/vscode-mcp-snippet.json: missing MCP target "${srvCfg.args[0]}" for ${srv}`);
        }
      }
    }

    const copilotCliMcp = path.join(copilotDir, "copilot-cli-mcp-snippet.json");
    if (fs.existsSync(copilotCliMcp)) {
      const cfg = readJson(copilotCliMcp);
      for (const [srv, srvCfg] of Object.entries(cfg.mcpServers || {})) {
        if (srvCfg.args?.[0] && !fs.existsSync(srvCfg.args[0])) {
          errors.push(`copilot:${pluginName}/copilot-cli-mcp-snippet.json: missing MCP target "${srvCfg.args[0]}" for ${srv}`);
        }
      }
    }

    checks.push({
      plugin: pluginName,
      tomlCheckedWithPython: Boolean(pythonBin),
    });
  }

  return { ok: errors.length === 0, errors, checks };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = validateAll();
  if (!result.ok) {
    console.error("Validation failed:\n");
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log("Validation passed cleanly:");
  for (const c of result.checks) {
    console.log(
      `  - ${c.plugin} (5 targets verified${c.tomlCheckedWithPython ? ", TOML parsed via Python tomllib" : ""})`
    );
  }
}
