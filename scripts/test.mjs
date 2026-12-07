import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  detectProjectStack,
  getGitDiffSummary,
  scanSecuritySmells,
} from "../plugins/dev-code-review/tools/analyzer.mjs";
import {
  analyzeModuleDependencies,
  extractApiEndpoints,
  mapArchitectureOverview,
} from "../plugins/dev-architect/tools/architect-analyzer.mjs";
import {
  auditTestFirstSmells,
  detectTestSetup,
  parseTestReports,
} from "../plugins/dev-testing/tools/testing-analyzer.mjs";
import { assertReadOnlySql } from "../plugins/dev-db-inspector/tools/sql-guard.mjs";
import {
  diffOpenApiGit,
  diffOpenApiSpecs,
  parseOpenApiSpec,
} from "../plugins/dev-openapi-diff/tools/openapi-diff.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const tempRoots = [];

function makeTempDir(prefix = "agentes-globais-test-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

after(() => {
  for (const dir of tempRoots) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("1. build.mjs and validate.mjs succeed cleanly", () => {
  const buildOut = execFileSync(process.execPath, [path.join(REPO_ROOT, "scripts", "build.mjs")], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  assert.match(buildOut, /dev-code-review/);
  assert.match(buildOut, /dev-architect/);
  assert.match(buildOut, /dev-testing/);
  assert.match(buildOut, /dev-db-inspector/);
  assert.match(buildOut, /dev-openapi-diff/);

  const validateOut = execFileSync(
    process.execPath,
    [path.join(REPO_ROOT, "scripts", "validate.mjs")],
    {
      cwd: REPO_ROOT,
      encoding: "utf8",
    }
  );
  assert.match(validateOut, /Validation passed cleanly/);
  assert.match(validateOut, /dev-architect/);
  assert.match(validateOut, /dev-testing/);
  assert.match(validateOut, /dev-db-inspector/);
  assert.match(validateOut, /dev-openapi-diff/);
});

test("2a. detectProjectStack identifies Java/Spring, C#/.NET, Go, and PHP/Laravel", () => {
  // Java / Spring
  const javaDir = makeTempDir("stack-java-");
  fs.writeFileSync(
    path.join(javaDir, "pom.xml"),
    "<project><dependencies><dependency>spring-boot-starter-data-jpa</dependency><dependency>flyway-core</dependency></dependencies></project>"
  );
  const javaRes = detectProjectStack(javaDir);
  assert.equal(javaRes.stacks.some((s) => s.id === "java" && s.frameworks.includes("Spring")), true);
  assert.equal(javaRes.recommendedReferences.includes("java-spring.md"), true);

  // C# / .NET
  const dotnetDir = makeTempDir("stack-dotnet-");
  fs.writeFileSync(
    path.join(dotnetDir, "App.csproj"),
    '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup><ItemGroup><PackageReference Include="Microsoft.EntityFrameworkCore" /><PackageReference Include="xunit" /></ItemGroup></Project>'
  );
  const dotnetRes = detectProjectStack(dotnetDir);
  const dotnetStack = dotnetRes.stacks.find((s) => s.id === "dotnet");
  assert.ok(dotnetStack);
  assert.equal(dotnetStack.targetFrameworks.includes("net8.0"), true);
  assert.equal(dotnetStack.persistence.includes("EF Core"), true);
  assert.equal(dotnetRes.recommendedReferences.includes("dotnet-csharp.md"), true);

  // Go
  const goDir = makeTempDir("stack-go-");
  fs.writeFileSync(
    path.join(goDir, "go.mod"),
    "module example.com/svc\n\ngo 1.23\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.10.0\n\tgithub.com/jackc/pgx/v5 v5.5.0\n)\n"
  );
  const goRes = detectProjectStack(goDir);
  const goStack = goRes.stacks.find((s) => s.id === "go");
  assert.ok(goStack);
  assert.equal(goStack.goVersion, "1.23");
  assert.equal(goStack.frameworks.includes("Gin"), true);
  assert.equal(goRes.recommendedReferences.includes("go.md"), true);

  // PHP / Laravel
  const phpDir = makeTempDir("stack-php-");
  fs.writeFileSync(
    path.join(phpDir, "composer.json"),
    JSON.stringify({
      require: { "laravel/framework": "^11.0" },
      "require-dev": { "pestphp/pest": "^2.0", "phpstan/phpstan": "^1.10" },
    })
  );
  const phpRes = detectProjectStack(phpDir);
  const phpStack = phpRes.stacks.find((s) => s.id === "php");
  assert.ok(phpStack);
  assert.equal(phpStack.frameworks.includes("Laravel"), true);
  assert.equal(phpRes.recommendedReferences.includes("php.md"), true);
});

test("2b. scanSecuritySmells detects vulnerabilities, redacts secrets, and blocks path traversal", () => {
  const scanDir = makeTempDir("scan-sec-");
  const fakeAwsKey = "AKIA" + "1234567890ABCDEF";

  fs.writeFileSync(
    path.join(scanDir, "UserService.java"),
    [
      "public class UserService {",
      `  String key = "${fakeAwsKey}";`,
      '  void q(EntityManager em, String id) { em.createNativeQuery("SELECT * FROM users WHERE id=" + id); }',
      "  Object load(InputStream is) throws Exception { return new ObjectInputStream(is).readObject(); }",
      "}",
    ].join("\n")
  );

  fs.writeFileSync(
    path.join(scanDir, "OrderClient.cs"),
    [
      "class OrderClient {",
      "  void Sync() { var x = GetAsync().GetAwaiter().GetResult(); }",
      "  void BadDeser() { var bf = new BinaryFormatter(); }",
      "}",
    ].join("\n")
  );

  fs.writeFileSync(
    path.join(scanDir, "client.go"),
    'package main\nimport "crypto/tls"\nvar cfg = &tls.Config{InsecureSkipVerify: true}\n'
  );

  fs.writeFileSync(
    path.join(scanDir, "SessionController.php"),
    "<?php\n$data = unserialize($_COOKIE['sess']);\n"
  );

  const res = scanSecuritySmells({ rootDir: scanDir });
  const ruleIds = new Set(res.findings.map((f) => f.ruleId));

  assert.equal(ruleIds.has("SEC-001"), true);
  assert.equal(ruleIds.has("SEC-005"), true);
  assert.equal(ruleIds.has("SEC-007"), true);
  assert.equal(ruleIds.has("SEC-008"), true);
  assert.equal(ruleIds.has("SEC-009"), true);
  assert.equal(ruleIds.has("SEC-010"), true);
  assert.equal(ruleIds.has("REL-001"), true);

  // Secret must be redacted in snippet
  const awsFinding = res.findings.find((f) => f.ruleId === "SEC-001");
  assert.ok(awsFinding);
  assert.equal(awsFinding.snippet.includes(fakeAwsKey), false);
  assert.match(awsFinding.snippet, /REDACTED/);

  // Path traversal must be rejected
  assert.throws(
    () => scanSecuritySmells({ rootDir: scanDir, files: ["../outside.txt"] }),
    /escapes rootDir/i
  );
});

test("2c. getGitDiffSummary handles git repos with risk buckets and non-git directories gracefully", () => {
  const nonGitDir = makeTempDir("nongit-");
  const nonGitRes = getGitDiffSummary({ rootDir: nonGitDir });
  assert.equal(nonGitRes.isGitRepo, false);

  const gitDir = makeTempDir("gitrepo-");
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: "Test Bot",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test Bot",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
  execFileSync("git", ["init"], { cwd: gitDir, env: gitEnv, stdio: "pipe" });
  fs.mkdirSync(path.join(gitDir, "src", "auth"), { recursive: true });
  fs.mkdirSync(path.join(gitDir, "db", "migrations"), { recursive: true });
  fs.writeFileSync(path.join(gitDir, "src", "auth", "LoginService.java"), "class LoginService {}\n");
  execFileSync("git", ["add", "."], { cwd: gitDir, env: gitEnv, stdio: "pipe" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: gitDir, env: gitEnv, stdio: "pipe" });

  // Modify auth file and add migration without tests
  fs.writeFileSync(
    path.join(gitDir, "src", "auth", "LoginService.java"),
    "class LoginService { boolean verify() { return true; } }\n"
  );
  fs.writeFileSync(
    path.join(gitDir, "db", "migrations", "V2__add_roles.sql"),
    "ALTER TABLE users ADD COLUMN role VARCHAR(32);\n"
  );

  const diffRes = getGitDiffSummary({ rootDir: gitDir });
  assert.equal(diffRes.isGitRepo, true);
  assert.equal(diffRes.riskBuckets.securitySensitive.includes("src/auth/LoginService.java"), true);
  assert.equal(
    diffRes.riskBuckets.persistenceAndMigrations.includes("db/migrations/V2__add_roles.sql"),
    true
  );
  assert.equal(diffRes.missingTestAlert, true);
});

test("3. MCP server stdio protocol handles initialize, ping, tools/list, and tools/call", async () => {
  const sampleDir = makeTempDir("mcp-fixture-");
  fs.writeFileSync(path.join(sampleDir, "go.mod"), "module example.com/api\ngo 1.22\n");
  fs.writeFileSync(
    path.join(sampleDir, "main.go"),
    'package main\nimport "crypto/tls"\nvar c = &tls.Config{InsecureSkipVerify: true}\n'
  );

  const serverPath = path.join(
    REPO_ROOT,
    "dist",
    "antigravity",
    "dev-code-review",
    "tools",
    "mcp-server.mjs"
  );

  const responses = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [serverPath], {
      cwd: REPO_ROOT,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`MCP server exited with code ${code}: ${stderr}`));
        return;
      }
      const lines = stdout
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      resolve(lines);
    });

    const requests = [
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "test-client", version: "1.0.0" },
        },
      },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "ping" },
      { jsonrpc: "2.0", id: 3, method: "tools/list" },
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "detect_project_stack", arguments: { rootDir: sampleDir } },
      },
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "scan_security_smells", arguments: { rootDir: sampleDir } },
      },
    ];

    for (const req of requests) {
      child.stdin.write(`${JSON.stringify(req)}\n`);
    }
    child.stdin.end();
  });

  assert.equal(responses.length, 5);
  const initResp = responses.find((r) => r.id === 1);
  assert.equal(initResp.result.serverInfo.name, "dev-code-review-tools");

  const listResp = responses.find((r) => r.id === 3);
  assert.equal(listResp.result.tools.length, 3);

  const stackResp = responses.find((r) => r.id === 4);
  assert.equal(stackResp.result.isError, false);
  const stackJson = JSON.parse(stackResp.result.content[0].text);
  assert.equal(stackJson.stacks.some((s) => s.id === "go"), true);

  const scanResp = responses.find((r) => r.id === 5);
  assert.equal(scanResp.result.isError, false);
  const scanJson = JSON.parse(scanResp.result.content[0].text);
  assert.equal(scanJson.findings.some((f) => f.ruleId === "SEC-010"), true);
});

test("4. CLI wrapper executes stack and scan commands", () => {
  const cliDir = makeTempDir("cli-fixture-");
  fs.writeFileSync(path.join(cliDir, "go.mod"), "module example.com/cli\ngo 1.22\n");
  fs.writeFileSync(path.join(cliDir, "api.go"), 'package main\nvar x = "ok"\n');

  const cliPath = path.join(REPO_ROOT, "plugins", "dev-code-review", "tools", "cli.mjs");
  const stackOut = execFileSync(process.execPath, [cliPath, "stack", cliDir], {
    encoding: "utf8",
  });
  const stackJson = JSON.parse(stackOut);
  assert.equal(stackJson.stacks.some((s) => s.id === "go"), true);

  const scanOut = execFileSync(process.execPath, [cliPath, "scan", cliDir], {
    encoding: "utf8",
  });
  const scanJson = JSON.parse(scanOut);
  assert.equal(scanJson.totalFindings, 0);
});

test("5. Antigravity safety-guard.mjs evaluates safe, high-risk, and catastrophic commands", () => {
  const hookPath = path.join(
    REPO_ROOT,
    "dist",
    "antigravity",
    "dev-code-review",
    "hooks",
    "safety-guard.mjs"
  );

  const runHook = (commandLine) => {
    const out = execFileSync(process.execPath, [hookPath], {
      input: JSON.stringify({
        hookEventName: "PreToolUse",
        toolCall: { id: "t1", name: "run_command", args: { CommandLine: commandLine } },
      }),
      encoding: "utf8",
    });
    return JSON.parse(out);
  };

  assert.deepEqual(runHook("git status"), {});
  assert.deepEqual(runHook("rm -rf ~/tmp"), {});
  assert.deepEqual(runHook("rm -rf $HOME/tmp"), {});
  assert.deepEqual(runHook("rm -rf /tmp/build-cache"), {});
  assert.deepEqual(runHook("Remove-Item ~/tmp -Recurse -Force"), {});
  assert.deepEqual(runHook("Remove-Item C:\\temp\\cache -Force -Recurse"), {});
  assert.deepEqual(runHook("rm -rf ./dist && echo /"), {});

  assert.equal(runHook("git push --force origin main").decision, "force_ask");
  assert.equal(runHook("git reset --hard HEAD~1").decision, "force_ask");
  assert.equal(runHook("DROP DATABASE prod_db;").decision, "force_ask");

  assert.equal(runHook("rm -rf /").decision, "deny");
  assert.equal(runHook("rm -rf ~/").decision, "deny");
  assert.equal(runHook("rm -rf $HOME").decision, "deny");
  assert.equal(runHook("rm -f -r /").decision, "deny");
  assert.equal(runHook("Remove-Item -Recurse -Force C:\\").decision, "deny");
  assert.equal(runHook("Remove-Item C:\\ -Recurse -Force").decision, "deny");
  assert.equal(runHook("Remove-Item -Force -Recurse C:\\").decision, "deny");
  assert.equal(runHook("Remove-Item $env:USERPROFILE -Force -Recurse").decision, "deny");

  const malformed = spawnSync(process.execPath, [hookPath], {
    input: "{not-valid-json",
    encoding: "utf8",
  });
  assert.equal(malformed.status, 0);
  assert.deepEqual(JSON.parse(malformed.stdout), {});
  assert.match(malformed.stderr, /Invalid JSON payload on stdin/);
});

test("6. sync.mjs supports dry-run, isolated install across 4 targets, and clean uninstall preserving user rules", () => {
  const fakeHome = makeTempDir("fake-home-");
  const syncPath = path.join(REPO_ROOT, "scripts", "sync.mjs");

  const claudeRulesPath = path.join(fakeHome, ".claude", "CLAUDE.md");
  const codexRulesPath = path.join(fakeHome, ".codex", "AGENTS.md");
  const copilotRulesPath = path.join(fakeHome, ".copilot", "AGENTS.md");
  fs.mkdirSync(path.dirname(claudeRulesPath), { recursive: true });
  fs.mkdirSync(path.dirname(codexRulesPath), { recursive: true });
  fs.mkdirSync(path.dirname(copilotRulesPath), { recursive: true });
  fs.writeFileSync(claudeRulesPath, "# My Personal Claude Rules\nKeep answers brief.\n", "utf8");
  fs.writeFileSync(codexRulesPath, "# My Personal Codex Rules\nPrefer small diffs.\n", "utf8");
  fs.writeFileSync(copilotRulesPath, "# My Personal Copilot Rules\nUse strict types.\n", "utf8");

  // Dry run must not write new plugin files
  execFileSync(
    process.execPath,
    [syncPath, "--target", "all", "--dry-run", "--home", fakeHome],
    { cwd: REPO_ROOT, encoding: "utf8" }
  );
  assert.equal(
    fs.existsSync(path.join(fakeHome, ".gemini", "config", "plugins", "dev-code-review")),
    false
  );

  // Full install into fakeHome
  execFileSync(process.execPath, [syncPath, "--target", "all", "--home", fakeHome], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });

  // Verify Antigravity install & untouched config.json
  const agyPluginDir = path.join(fakeHome, ".gemini", "config", "plugins", "dev-code-review");
  assert.equal(fs.existsSync(path.join(agyPluginDir, "plugin.json")), true);
  assert.equal(fs.existsSync(path.join(agyPluginDir, "hooks.json")), true);
  assert.equal(fs.existsSync(path.join(fakeHome, ".gemini", "config", "config.json")), false);

  const installedAgyMcp = JSON.parse(
    fs.readFileSync(path.join(agyPluginDir, "mcp_config.json"), "utf8")
  );
  const expectedAgyServer = path
    .resolve(agyPluginDir, "tools", "mcp-server.mjs")
    .replace(/\\/g, "/");
  assert.equal(installedAgyMcp.mcpServers["dev-code-review-tools"].args[0], expectedAgyServer);

  // Re-sync Antigravity in-place and confirm stale entries are pruned without removing installDir
  const staleFile = path.join(agyPluginDir, "stale-old.txt");
  fs.writeFileSync(staleFile, "stale", "utf8");
  execFileSync(
    process.execPath,
    [syncPath, "--target", "antigravity", "--home", fakeHome],
    { cwd: REPO_ROOT, encoding: "utf8" }
  );
  assert.equal(fs.existsSync(staleFile), false);
  assert.equal(fs.existsSync(path.join(agyPluginDir, "plugin.json")), true);
  const resyncedAgyMcp = JSON.parse(
    fs.readFileSync(path.join(agyPluginDir, "mcp_config.json"), "utf8")
  );
  assert.equal(resyncedAgyMcp.mcpServers["dev-code-review-tools"].args[0], expectedAgyServer);

  // Verify Claude, OpenCode, Codex installs + preserved personal lines
  assert.equal(
    fs.existsSync(path.join(fakeHome, ".claude", "skills", "pr-code-review", "SKILL.md")),
    true
  );
  assert.equal(
    fs.existsSync(path.join(fakeHome, ".claude", "agents", "code-reviewer.md")),
    true
  );
  const claudeRulesAfter = fs.readFileSync(claudeRulesPath, "utf8");
  assert.match(claudeRulesAfter, /Keep answers brief\./);
  assert.match(claudeRulesAfter, /BEGIN agentes-globais:dev-code-review/);

  assert.equal(
    fs.existsSync(
      path.join(fakeHome, ".config", "opencode", "agents", "security-auditor.md")
    ),
    true
  );
  assert.equal(
    fs.existsSync(
      path.join(fakeHome, ".codex", "agents", "backend-quality-auditor.toml")
    ),
    true
  );
  const codexRulesAfter = fs.readFileSync(codexRulesPath, "utf8");
  assert.match(codexRulesAfter, /Prefer small diffs\./);
  assert.match(codexRulesAfter, /BEGIN agentes-globais:dev-code-review/);

  // Verify dev-architect install across Antigravity, Claude, OpenCode, Codex
  const agyArchDir = path.join(fakeHome, ".gemini", "config", "plugins", "dev-architect");
  assert.equal(fs.existsSync(path.join(agyArchDir, "plugin.json")), true);
  const installedArchMcp = JSON.parse(
    fs.readFileSync(path.join(agyArchDir, "mcp_config.json"), "utf8")
  );
  const expectedArchServer = path
    .resolve(agyArchDir, "tools", "mcp-server.mjs")
    .replace(/\\/g, "/");
  assert.equal(installedArchMcp.mcpServers["dev-architect-tools"].args[0], expectedArchServer);

  assert.equal(
    fs.existsSync(path.join(fakeHome, ".claude", "skills", "codebase-onboarding", "SKILL.md")),
    true
  );
  assert.equal(
    fs.existsSync(path.join(fakeHome, ".claude", "agents", "codebase-explorer.md")),
    true
  );
  assert.match(claudeRulesAfter, /BEGIN agentes-globais:dev-architect/);
  assert.equal(
    fs.existsSync(
      path.join(fakeHome, ".config", "opencode", "agents", "system-architect.md")
    ),
    true
  );
  assert.equal(
    fs.existsSync(
      path.join(fakeHome, ".codex", "agents", "api-contract-designer.toml")
    ),
    true
  );

  // Verify GitHub Copilot installs (.agent.md, skills, AGENTS.md managed block, MCP snippets)
  assert.equal(
    fs.existsSync(path.join(fakeHome, ".copilot", "agents", "code-reviewer.agent.md")),
    true
  );
  assert.equal(
    fs.existsSync(path.join(fakeHome, ".copilot", "agents", "test-auditor.agent.md")),
    true
  );
  assert.equal(
    fs.existsSync(path.join(fakeHome, ".copilot", "skills", "unit-and-integration-testing", "SKILL.md")),
    true
  );
  const copilotRulesAfter = fs.readFileSync(copilotRulesPath, "utf8");
  assert.match(copilotRulesAfter, /Use strict types\./);
  assert.match(copilotRulesAfter, /BEGIN agentes-globais:dev-testing/);
  const copilotVscodeSnippet = JSON.parse(
    fs.readFileSync(
      path.join(fakeHome, ".copilot", "agentes-globais", "dev-db-inspector", "vscode-mcp-snippet.json"),
      "utf8"
    )
  );
  assert.equal(copilotVscodeSnippet.servers["dev-db-inspector-tools"].type, "stdio");
  assert.equal(
    fs.existsSync(
      path.join(fakeHome, ".copilot", "agentes-globais", "dev-openapi-diff", "copilot-cli-mcp-snippet.json")
    ),
    true
  );

  // Uninstall and verify personal lines remain intact
  execFileSync(
    process.execPath,
    [syncPath, "--target", "all", "--uninstall", "--home", fakeHome],
    { cwd: REPO_ROOT, encoding: "utf8" }
  );

  assert.equal(fs.existsSync(agyPluginDir), false);
  assert.equal(fs.existsSync(agyArchDir), false);
  assert.equal(
    fs.existsSync(path.join(fakeHome, ".claude", "skills", "pr-code-review")),
    false
  );
  assert.equal(
    fs.existsSync(path.join(fakeHome, ".claude", "skills", "codebase-onboarding")),
    false
  );
  assert.equal(
    fs.existsSync(path.join(fakeHome, ".codex", "agents", "code-reviewer.toml")),
    false
  );
  assert.equal(
    fs.existsSync(path.join(fakeHome, ".codex", "agents", "api-contract-designer.toml")),
    false
  );
  assert.equal(
    fs.existsSync(path.join(fakeHome, ".copilot", "agents", "code-reviewer.agent.md")),
    false
  );
  assert.equal(
    fs.readFileSync(claudeRulesPath, "utf8"),
    "# My Personal Claude Rules\nKeep answers brief.\n"
  );
  assert.equal(
    fs.readFileSync(codexRulesPath, "utf8"),
    "# My Personal Codex Rules\nPrefer small diffs.\n"
  );
  assert.equal(
    fs.readFileSync(copilotRulesPath, "utf8"),
    "# My Personal Copilot Rules\nUse strict types.\n"
  );
});

test("7. dev-architect analyzer maps overview, extracts endpoints across stacks, and detects dependency cycles", () => {
  // 7a. mapArchitectureOverview
  const ovDir = makeTempDir("arch-overview-");
  fs.mkdirSync(path.join(ovDir, "src", "controllers"), { recursive: true });
  fs.mkdirSync(path.join(ovDir, "src", "domain"), { recursive: true });
  fs.mkdirSync(path.join(ovDir, "db", "migrations"), { recursive: true });
  fs.writeFileSync(path.join(ovDir, "Program.cs"), "var builder = WebApplication.CreateBuilder(args);\n");
  fs.writeFileSync(path.join(ovDir, "src", "controllers", "OrdersController.cs"), "class OrdersController {}\n");
  fs.writeFileSync(path.join(ovDir, "src", "domain", "Order.cs"), "class Order {}\n");
  fs.writeFileSync(path.join(ovDir, "db", "migrations", "001_init.sql"), "CREATE TABLE orders (id INT);\n");
  fs.writeFileSync(path.join(ovDir, "openapi.yaml"), "openapi: 3.0.3\n");
  fs.writeFileSync(path.join(ovDir, "Dockerfile"), "FROM mcr.microsoft.com/dotnet/aspnet:8.0\n");

  const overview = mapArchitectureOverview({ rootDir: ovDir });
  assert.equal(overview.entrypoints.includes("Program.cs"), true);
  assert.equal(overview.contractArtifacts.includes("openapi.yaml"), true);
  assert.equal(overview.contractArtifacts.includes("Dockerfile"), true);
  assert.equal(
    overview.directories.some((d) => d.path === "src/controllers" && d.role === "api-web"),
    true
  );
  assert.equal(
    overview.directories.some((d) => d.path === "src/domain" && d.role === "domain-core"),
    true
  );

  // 7b. extractApiEndpoints across Java, C#, Go, PHP
  const epDir = makeTempDir("arch-endpoints-");
  fs.writeFileSync(
    path.join(epDir, "OrderController.java"),
    [
      '@RequestMapping("/api/v1/orders")',
      "public class OrderController {",
      '  @PostMapping("")',
      "  public void create() {}",
      '  @KafkaListener(topics = "orders.created")',
      "  public void onCreated() {}",
      "}",
    ].join("\n")
  );
  fs.writeFileSync(
    path.join(epDir, "UsersController.cs"),
    [
      '[Route("api/users")]',
      "public class UsersController {",
      '  [HttpGet("{id}")]',
      "  public void GetById() {}",
      "}",
      'app.MapDelete("/health", () => "ok");',
    ].join("\n")
  );
  fs.writeFileSync(
    path.join(epDir, "routes.go"),
    'package main\nfunc routes(r Router) {\n  r.GET("/v1/items", listItems)\n}\n'
  );
  fs.writeFileSync(
    path.join(epDir, "api.php"),
    "<?php\nRoute::post('/invoices', [InvoiceController::class, 'store']);\n"
  );

  const epRes = extractApiEndpoints({ rootDir: epDir });
  assert.equal(
    epRes.endpoints.some(
      (e) => e.framework === "spring" && e.method === "POST" && e.path === "/api/v1/orders"
    ),
    true
  );
  assert.equal(
    epRes.endpoints.some(
      (e) => e.framework === "spring" && e.kind === "message-listener" && e.path === "orders.created"
    ),
    true
  );
  assert.equal(
    epRes.endpoints.some(
      (e) => e.framework === "aspnet-core" && e.method === "GET" && e.path === "/api/users/{id}"
    ),
    true
  );
  assert.equal(
    epRes.endpoints.some(
      (e) => e.framework === "aspnet-minimal-api" && e.method === "DELETE" && e.path === "/health"
    ),
    true
  );
  assert.equal(
    epRes.endpoints.some(
      (e) => e.framework === "go-http" && e.method === "GET" && e.path === "/v1/items"
    ),
    true
  );
  assert.equal(
    epRes.endpoints.some(
      (e) => e.framework === "laravel" && e.method === "POST" && e.path === "/invoices"
    ),
    true
  );

  // 7c. analyzeModuleDependencies (JS circular dependency + Java package cycle)
  const jsDepsDir = makeTempDir("arch-deps-js-");
  fs.mkdirSync(path.join(jsDepsDir, "src", "orders"), { recursive: true });
  fs.mkdirSync(path.join(jsDepsDir, "src", "billing"), { recursive: true });
  fs.mkdirSync(path.join(jsDepsDir, "src", "shared"), { recursive: true });
  fs.writeFileSync(
    path.join(jsDepsDir, "src", "orders", "service.js"),
    'import { bill } from "../billing/invoice.js";\nimport { log } from "../shared/log.js";\n'
  );
  fs.writeFileSync(
    path.join(jsDepsDir, "src", "billing", "invoice.js"),
    'import { getOrder } from "../orders/service.js";\n'
  );
  fs.writeFileSync(path.join(jsDepsDir, "src", "shared", "log.js"), "export const log = () => {};\n");

  const jsDeps = analyzeModuleDependencies({ rootDir: jsDepsDir });
  assert.equal(
    jsDeps.edges.some((e) => e.from === "orders" && e.to === "billing"),
    true
  );
  assert.equal(
    jsDeps.edges.some((e) => e.from === "billing" && e.to === "orders"),
    true
  );
  assert.equal(jsDeps.circularDependencies.length, 1);
  assert.deepEqual(jsDeps.circularDependencies[0], ["billing", "orders", "billing"]);

  const javaDepsDir = makeTempDir("arch-deps-java-");
  fs.mkdirSync(path.join(javaDepsDir, "src", "orders"), { recursive: true });
  fs.mkdirSync(path.join(javaDepsDir, "src", "billing"), { recursive: true });
  fs.writeFileSync(
    path.join(javaDepsDir, "src", "orders", "OrderSvc.java"),
    "package com.acme.app.orders;\nimport com.acme.app.billing.BillingSvc;\nclass OrderSvc {}\n"
  );
  fs.writeFileSync(
    path.join(javaDepsDir, "src", "billing", "BillingSvc.java"),
    "package com.acme.app.billing;\nimport com.acme.app.orders.OrderSvc;\nclass BillingSvc {}\n"
  );
  const javaDeps = analyzeModuleDependencies({ rootDir: javaDepsDir });
  assert.equal(javaDeps.circularDependencies.length, 1);
  assert.deepEqual(javaDeps.circularDependencies[0], ["billing", "orders", "billing"]);
});

test("8. dev-architect MCP server stdio and CLI wrapper work end-to-end", async () => {
  const fixtureDir = makeTempDir("arch-mcp-");
  fs.mkdirSync(path.join(fixtureDir, "src", "catalog"), { recursive: true });
  fs.writeFileSync(
    path.join(fixtureDir, "src", "catalog", "routes.go"),
    'package catalog\nfunc Mount(r Router) {\n  r.GET("/v1/products", list)\n}\n'
  );

  const serverPath = path.join(
    REPO_ROOT,
    "dist",
    "antigravity",
    "dev-architect",
    "tools",
    "mcp-server.mjs"
  );

  const responses = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [serverPath], {
      cwd: REPO_ROOT,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => {
      stdout += c.toString("utf8");
    });
    child.stderr.on("data", (c) => {
      stderr += c.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`dev-architect MCP exited with ${code}: ${stderr}`));
        return;
      }
      resolve(
        stdout
          .trim()
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      );
    });

    const requests = [
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "test-client", version: "1.0.0" },
        },
      },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "ping" },
      { jsonrpc: "2.0", id: 3, method: "tools/list" },
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "map_architecture_overview", arguments: { rootDir: fixtureDir } },
      },
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "extract_api_endpoints", arguments: { rootDir: fixtureDir } },
      },
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "analyze_module_dependencies", arguments: { rootDir: fixtureDir } },
      },
    ];

    for (const req of requests) {
      child.stdin.write(`${JSON.stringify(req)}\n`);
    }
    child.stdin.end();
  });

  assert.equal(responses.length, 6);
  assert.equal(responses.find((r) => r.id === 1).result.serverInfo.name, "dev-architect-tools");
  assert.equal(responses.find((r) => r.id === 3).result.tools.length, 3);

  const epJson = JSON.parse(responses.find((r) => r.id === 5).result.content[0].text);
  assert.equal(epJson.endpoints.some((e) => e.path === "/v1/products"), true);

  const cliPath = path.join(REPO_ROOT, "plugins", "dev-architect", "tools", "cli.mjs");
  for (const subcmd of ["overview", "endpoints", "deps"]) {
    const out = execFileSync(process.execPath, [cliPath, subcmd, fixtureDir], {
      encoding: "utf8",
    });
    assert.ok(JSON.parse(out));
  }
});

function runMcpSession(serverPath, requests) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [serverPath], {
      cwd: REPO_ROOT,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => {
      stdout += c.toString("utf8");
    });
    child.stderr.on("data", (c) => {
      stderr += c.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`MCP server exited with ${code}: ${stderr}`));
        return;
      }
      resolve(
        stdout
          .trim()
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      );
    });
    for (const req of requests) {
      child.stdin.write(`${JSON.stringify(req)}\n`);
    }
    child.stdin.end();
  });
}

test("9. dev-testing analyzer, MCP server, and CLI detect setups, audit FIRST smells, and parse JUnit/TRX/Go reports", async () => {
  const testDir = makeTempDir("dev-testing-");
  fs.mkdirSync(path.join(testDir, "tests", "e2e"), { recursive: true });
  fs.writeFileSync(
    path.join(testDir, "package.json"),
    JSON.stringify({
      scripts: { test: "vitest run" },
      devDependencies: { vitest: "^2.0.0", "@playwright/test": "^1.48.0" },
    })
  );
  fs.writeFileSync(
    path.join(testDir, "tests", "OrderService.test.ts"),
    [
      'import { describe, it } from "vitest";',
      'it("sleeps and hits external url", async () => {',
      "  const now = Date.now();",
      '  await fetch("https://payments.prod.internal/charge");',
      "  Thread.sleep(100);",
      "});",
    ].join("\n")
  );
  fs.writeFileSync(
    path.join(testDir, "tests", "e2e", "checkout.spec.ts"),
    'test.skip("flaky checkout", async () => {});\n'
  );
  fs.writeFileSync(
    path.join(testDir, "TEST-junit.xml"),
    '<testsuite tests="2" failures="1"><testcase classname="OrderTest" name="testOk"/><testcase classname="OrderTest" name="testFail"><failure message="expected 200 got 500">stack</failure></testcase></testsuite>'
  );
  fs.writeFileSync(
    path.join(testDir, "results.trx"),
    '<TestRun><Results><UnitTestResult testName="UserAuthTest" outcome="Failed"><Output><ErrorInfo><Message>Unauthorized</Message></ErrorInfo></Output></UnitTestResult></Results></TestRun>'
  );
  fs.writeFileSync(
    path.join(testDir, "go-test.jsonl"),
    [
      '{"Action":"output","Package":"pkg/pay","Test":"TestCharge","Output":"panic: nil ptr\\n"}',
      '{"Action":"fail","Package":"pkg/pay","Test":"TestCharge"}',
      '{"Action":"pass","Package":"pkg/pay","Test":"TestRefund"}',
    ].join("\n")
  );

  const setup = detectTestSetup({ rootDir: testDir });
  assert.equal(setup.frameworks.includes("Vitest"), true);
  assert.equal(setup.frameworks.includes("Playwright"), true);
  assert.equal(setup.countsByLayer.unit, 1);
  assert.equal(setup.countsByLayer.e2e, 1);
  assert.equal(setup.runnableCommands.includes("npm test"), true);

  const audit = auditTestFirstSmells({ rootDir: testDir });
  const ruleIds = new Set(audit.findings.map((f) => f.ruleId));
  assert.equal(ruleIds.has("FIRST-F01"), true);
  assert.equal(ruleIds.has("FIRST-R01"), true);
  assert.equal(ruleIds.has("FIRST-I01"), true);
  assert.equal(ruleIds.has("FIRST-S01"), true);
  assert.equal(ruleIds.has("FIRST-T01"), true);

  const reports = parseTestReports({ rootDir: testDir });
  assert.equal(reports.totals.tests, 5);
  assert.equal(reports.totals.passed, 2);
  assert.equal(reports.totals.failed, 3);
  assert.equal(reports.failures.length, 3);

  const serverPath = path.join(
    REPO_ROOT,
    "dist",
    "antigravity",
    "dev-testing",
    "tools",
    "mcp-server.mjs"
  );
  const resps = await runMcpSession(serverPath, [
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "1" } },
    },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "audit_test_first_smells", arguments: { rootDir: testDir } },
    },
  ]);
  assert.equal(resps.find((r) => r.id === 2).result.tools.length, 3);
  assert.equal(JSON.parse(resps.find((r) => r.id === 3).result.content[0].text).totalFindings > 0, true);

  const cliPath = path.join(REPO_ROOT, "plugins", "dev-testing", "tools", "cli.mjs");
  assert.ok(JSON.parse(execFileSync(process.execPath, [cliPath, "setup", testDir], { encoding: "utf8" })));
});

test("10. dev-db-inspector blocks mutating SQL and inspects live SQLite DB via MCP and CLI", async () => {
  // SQL guard unit tests
  assert.equal(assertReadOnlySql("SELECT id, name FROM users WHERE action = 'DELETE';").verb, "SELECT");
  assert.equal(assertReadOnlySql("WITH cte AS (SELECT id FROM orders) SELECT * FROM cte").verb, "WITH");
  assert.equal(assertReadOnlySql("EXPLAIN SELECT * FROM orders").verb, "EXPLAIN");

  for (const badSql of [
    "DELETE FROM users",
    "INSERT INTO users VALUES (1, 'a')",
    "UPDATE users SET role = 'admin'",
    "DROP TABLE users",
    "WITH d AS (DELETE FROM users RETURNING *) SELECT * FROM d",
    "SELECT 1; DROP TABLE users;",
  ]) {
    assert.throws(() => assertReadOnlySql(badSql), /Rejected/i);
  }

  // Create temp SQLite fixture
  const dbDir = makeTempDir("db-sqlite-");
  const dbFile = path.join(dbDir, "app.db");
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dbFile);
  db.exec(`
    CREATE TABLE customers (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE);
    CREATE TABLE orders (
      id INTEGER PRIMARY KEY,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      total_cents INTEGER NOT NULL
    );
    CREATE INDEX idx_orders_customer ON orders(customer_id);
    INSERT INTO customers (id, email) VALUES (1, 'alice@example.com');
    INSERT INTO orders (id, customer_id, total_cents) VALUES (10, 1, 2500), (11, 1, 5000);
  `);
  db.close();

  const serverPath = path.join(
    REPO_ROOT,
    "dist",
    "antigravity",
    "dev-db-inspector",
    "tools",
    "mcp-server.mjs"
  );
  const resps = await runMcpSession(serverPath, [
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "1" } },
    },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "list_tables", arguments: { engine: "sqlite", target: dbFile } },
    },
    {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "describe_table", arguments: { engine: "sqlite", target: dbFile, tableName: "orders" } },
    },
    {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "list_indexes", arguments: { engine: "sqlite", target: dbFile, tableName: "orders" } },
    },
    {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: {
        name: "explain_query",
        arguments: { engine: "sqlite", target: dbFile, sql: "SELECT * FROM orders WHERE customer_id = 1" },
      },
    },
    {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: {
        name: "select_readonly",
        arguments: { engine: "sqlite", target: dbFile, sql: "SELECT id, total_cents FROM orders ORDER BY id", maxRows: 1 },
      },
    },
  ]);

  assert.equal(resps.find((r) => r.id === 2).result.tools.length, 6);
  const tablesRes = JSON.parse(resps.find((r) => r.id === 3).result.content[0].text);
  assert.equal(tablesRes.tables.some((t) => t.name === "orders"), true);

  const descRes = JSON.parse(resps.find((r) => r.id === 4).result.content[0].text);
  assert.equal(descRes.foreignKeys.some((fk) => fk.referencesTable === "customers"), true);

  const idxRes = JSON.parse(resps.find((r) => r.id === 5).result.content[0].text);
  assert.equal(idxRes.indexes.some((i) => i.name === "idx_orders_customer"), true);

  const explainRes = JSON.parse(resps.find((r) => r.id === 6).result.content[0].text);
  assert.equal(explainRes.plan.length > 0, true);

  const queryRes = JSON.parse(resps.find((r) => r.id === 7).result.content[0].text);
  assert.equal(queryRes.rowCount, 1);
  assert.equal(queryRes.truncated, true);

  const cliPath = path.join(REPO_ROOT, "plugins", "dev-db-inspector", "tools", "cli.mjs");
  const cliTables = JSON.parse(
    execFileSync(process.execPath, [cliPath, "tables", "--engine", "sqlite", "--target", dbFile], {
      encoding: "utf8",
    })
  );
  assert.equal(cliTables.tables.length, 2);
});

test("11. dev-openapi-diff parses YAML/JSON specs, detects breaking changes, and supports git diff via MCP and CLI", async () => {
  const baseYaml = [
    "openapi: 3.0.3",
    "info:",
    "  title: Orders API",
    "  version: 1.0.0",
    "paths:",
    "  /orders:",
    "    get:",
    "      responses:",
    "        '200':",
    "          description: ok",
    "          content:",
    "            application/json:",
    "              schema:",
    "                $ref: '#/components/schemas/OrderList'",
    "components:",
    "  schemas:",
    "    OrderList:",
    "      type: object",
    "      properties:",
    "        total:",
    "          type: integer",
    "        currency:",
    "          type: string",
  ].join("\n");

  const headYaml = [
    "openapi: 3.0.3",
    "info:",
    "  title: Orders API",
    "  version: 1.1.0",
    "paths:",
    "  /orders:",
    "    get:",
    "      parameters:",
    "        - name: tenantId",
    "          in: header",
    "          required: true",
    "          schema:",
    "            type: string",
    "      responses:",
    "        '200':",
    "          description: ok",
    "          content:",
    "            application/json:",
    "              schema:",
    "                $ref: '#/components/schemas/OrderList'",
    "    post:",
    "      responses:",
    "        '201':",
    "          description: created",
    "components:",
    "  schemas:",
    "    OrderList:",
    "      type: object",
    "      properties:",
    "        total:",
    "          type: string",
    "        nextCursor:",
    "          type: string",
  ].join("\n");

  const parsed = parseOpenApiSpec({ rawContent: baseYaml });
  assert.equal(parsed.specVersion, "3.0.3");
  assert.equal(parsed.operations.length, 1);

  const diff = diffOpenApiSpecs({ baseRawContent: baseYaml, headRawContent: headYaml });
  assert.equal(diff.verdict, "BREAKING");
  const breakingCodes = new Set(diff.breaking.map((b) => b.code));
  assert.equal(breakingCodes.has("PARAM_ADDED_REQUIRED"), true);
  assert.equal(breakingCodes.has("RESPONSE_PROP_REMOVED"), true);
  assert.equal(breakingCodes.has("SCHEMA_TYPE_CHANGED"), true);
  assert.equal(diff.nonBreaking.some((n) => n.code === "OPERATION_ADDED"), true);

  // Git diff test
  const apiGitDir = makeTempDir("openapi-git-");
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: "Test Bot",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test Bot",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
  execFileSync("git", ["init"], { cwd: apiGitDir, env: gitEnv, stdio: "pipe" });
  fs.writeFileSync(path.join(apiGitDir, "openapi.yaml"), baseYaml, "utf8");
  execFileSync("git", ["add", "."], { cwd: apiGitDir, env: gitEnv, stdio: "pipe" });
  execFileSync("git", ["commit", "-m", "base spec"], { cwd: apiGitDir, env: gitEnv, stdio: "pipe" });
  fs.writeFileSync(path.join(apiGitDir, "openapi.yaml"), headYaml, "utf8");

  const gitDiffRes = diffOpenApiGit({ rootDir: apiGitDir, specPath: "openapi.yaml", baseRef: "HEAD" });
  assert.equal(gitDiffRes.verdict, "BREAKING");

  const serverPath = path.join(
    REPO_ROOT,
    "dist",
    "antigravity",
    "dev-openapi-diff",
    "tools",
    "mcp-server.mjs"
  );
  const resps = await runMcpSession(serverPath, [
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "1" } },
    },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "diff_openapi_git",
        arguments: { rootDir: apiGitDir, specPath: "openapi.yaml", baseRef: "HEAD" },
      },
    },
  ]);
  assert.equal(resps.find((r) => r.id === 2).result.tools.length, 3);
  assert.equal(
    JSON.parse(resps.find((r) => r.id === 3).result.content[0].text).verdict,
    "BREAKING"
  );

  const cliPath = path.join(REPO_ROOT, "plugins", "dev-openapi-diff", "tools", "cli.mjs");
  const cliOut = JSON.parse(
    execFileSync(process.execPath, [cliPath, "git-diff", apiGitDir, "openapi.yaml"], {
      encoding: "utf8",
    })
  );
  assert.equal(cliOut.verdict, "BREAKING");
});

test("12. Antigravity PostToolUse formatter and Stop test-gate hooks behave safely and accurately", () => {
  // 12a. post-edit-format.mjs
  const fmtHookPath = path.join(
    REPO_ROOT,
    "dist",
    "antigravity",
    "dev-code-review",
    "hooks",
    "post-edit-format.mjs"
  );
  const wsDir = makeTempDir("hook-format-");
  const dirtyFile = path.join(wsDir, "sample.js");
  fs.writeFileSync(dirtyFile, "const a = 1;   \nconst b = 2;\t\n\n\n", "utf8");

  const fmtRun = spawnSync(process.execPath, [fmtHookPath], {
    input: JSON.stringify({
      hookEventName: "PostToolUse",
      cwd: wsDir,
      workspacePaths: [wsDir],
      toolCall: { id: "e1", name: "edit_file", args: { Path: dirtyFile } },
    }),
    encoding: "utf8",
  });
  assert.equal(fmtRun.status, 0);
  assert.deepEqual(JSON.parse(fmtRun.stdout), {});
  assert.equal(fs.readFileSync(dirtyFile, "utf8"), "const a = 1;\nconst b = 2;\n");

  // Must ignore when tool call errored
  fs.writeFileSync(dirtyFile, "const a = 1;   ", "utf8");
  const fmtErrRun = spawnSync(process.execPath, [fmtHookPath], {
    input: JSON.stringify({
      hookEventName: "PostToolUse",
      cwd: wsDir,
      workspacePaths: [wsDir],
      error: "edit failed",
      toolCall: { id: "e2", name: "edit_file", args: { Path: dirtyFile } },
    }),
    encoding: "utf8",
  });
  assert.equal(fmtErrRun.status, 0);
  assert.equal(fs.readFileSync(dirtyFile, "utf8"), "const a = 1;   ");

  // 12b. test-gate-stop.mjs
  const stopHookPath = path.join(
    REPO_ROOT,
    "dist",
    "antigravity",
    "dev-testing",
    "hooks",
    "test-gate-stop.mjs"
  );
  const gitWs = makeTempDir("hook-stop-");
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: "Test Bot",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test Bot",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
  execFileSync("git", ["init"], { cwd: gitWs, env: gitEnv, stdio: "pipe" });
  fs.mkdirSync(path.join(gitWs, "src", "auth"), { recursive: true });
  fs.writeFileSync(path.join(gitWs, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
  fs.writeFileSync(path.join(gitWs, "src", "helper.js"), "export const h = 1;\n");
  fs.writeFileSync(path.join(gitWs, "src", "auth", "guard.js"), "export const ok = true;\n");
  execFileSync("git", ["add", "."], { cwd: gitWs, env: gitEnv, stdio: "pipe" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: gitWs, env: gitEnv, stdio: "pipe" });

  const runStop = (extra) => {
    const res = spawnSync(process.execPath, [stopHookPath], {
      input: JSON.stringify({
        hookEventName: "Stop",
        cwd: gitWs,
        workspacePaths: [gitWs],
        terminationReason: "NO_TOOL_CALL",
        continuationActive: false,
        ...extra,
      }),
      encoding: "utf8",
    });
    assert.equal(res.status, 0);
    return JSON.parse(res.stdout);
  };

  // Trivial 1-file non-critical change -> allow
  fs.writeFileSync(path.join(gitWs, "src", "helper.js"), "export const h = 2;\n");
  assert.equal(runStop({}).decision, "allow");

  // Critical auth file change without test run -> continue
  fs.writeFileSync(path.join(gitWs, "src", "auth", "guard.js"), "export const ok = false;\n");
  const criticalDecision = runStop({});
  assert.equal(criticalDecision.decision, "continue");
  assert.match(criticalDecision.reason, /npm test/);

  // Must allow when continuationActive is true (anti-loop)
  assert.equal(runStop({ continuationActive: true }).decision, "allow");

  // Must allow when terminationReason is USER_CANCELED
  assert.equal(runStop({ terminationReason: "USER_CANCELED" }).decision, "allow");

  // Must allow when current turn transcript shows a test command ran
  const transcriptPath = path.join(gitWs, "transcript.jsonl");
  fs.writeFileSync(
    transcriptPath,
    [
      JSON.stringify({ role: "user", userInput: "Fix auth guard" }),
      JSON.stringify({ toolCall: { name: "run_command", args: { CommandLine: "npm test" } } }),
    ].join("\n")
  );
  assert.equal(runStop({ transcriptPath }).decision, "allow");
});

test("13. Deep Java (depth 8-10), Spring Boot 4 starters, @RequestMapping constants, and Angular/Vitest monorepo are detected", () => {
  const monoDir = makeTempDir("monorepo-spring-angular-");
  const javaBase = path.join(monoDir, "api-financas", "src", "main", "java", "com", "acme", "app");
  const javaTestBase = path.join(monoDir, "api-financas", "src", "test", "java", "com", "acme", "app");

  fs.mkdirSync(path.join(javaBase, "adapter", "web", "controller"), { recursive: true });
  fs.mkdirSync(path.join(javaBase, "domain", "model"), { recursive: true });
  fs.mkdirSync(path.join(javaBase, "infrastructure", "persistence"), { recursive: true });
  fs.mkdirSync(path.join(javaTestBase, "domain", "model"), { recursive: true });
  fs.mkdirSync(path.join(monoDir, "web-financas", "src", "app"), { recursive: true });

  fs.writeFileSync(path.join(monoDir, "api-financas", "mvnw.cmd"), "@echo off\n");
  fs.writeFileSync(
    path.join(monoDir, "api-financas", "pom.xml"),
    [
      "<project><dependencies>",
      "<dependency><artifactId>spring-boot-starter-webmvc-test</artifactId></dependency>",
      "<dependency><artifactId>spring-boot-starter-data-jpa-test</artifactId></dependency>",
      "<dependency><artifactId>assertj-core</artifactId></dependency>",
      "<dependency><artifactId>archunit-junit5</artifactId></dependency>",
      "<dependency><artifactId>springdoc-openapi-starter-webmvc-ui</artifactId></dependency>",
      "</dependencies></project>",
    ].join("\n")
  );
  fs.writeFileSync(
    path.join(javaBase, "FinancasApplication.java"),
    "package com.acme.app;\n@SpringBootApplication\npublic class FinancasApplication {}\n"
  );
  fs.writeFileSync(
    path.join(javaBase, "adapter", "web", "controller", "ApiPaths.java"),
    'package com.acme.app.adapter.web.controller;\npublic final class ApiPaths { public static final String ORDERS = "/api/v1/orders"; }\n'
  );
  fs.writeFileSync(
    path.join(javaBase, "adapter", "web", "controller", "OrderController.java"),
    [
      "package com.acme.app.adapter.web.controller;",
      '@Tag(name = "Orders", description = "Order API")',
      '@SecurityRequirement(name = "bearerAuth")',
      "@RequestMapping(ApiPaths.ORDERS)",
      "@RestController",
      "public class OrderController {",
      "  @GetMapping",
      "  public void list() {}",
      '  @PostMapping("/{id}/confirm")',
      "  public void confirm() {}",
      "}",
    ].join("\n")
  );
  fs.writeFileSync(path.join(javaBase, "domain", "model", "Order.java"), "package com.acme.app.domain.model;\nclass Order {}\n");
  fs.writeFileSync(path.join(javaBase, "infrastructure", "persistence", "Repo.java"), "package com.acme.app.infrastructure.persistence;\nclass Repo {}\n");
  fs.writeFileSync(path.join(javaTestBase, "domain", "model", "OrderTest.java"), "class OrderTest { @Test void ok() { assertThat(1).isEqualTo(1); } }\n");

  fs.writeFileSync(
    path.join(monoDir, "web-financas", "package.json"),
    JSON.stringify({
      scripts: { test: "vitest run" },
      dependencies: { "@angular/core": "^22.1.0" },
      devDependencies: { vitest: "^4.1.0" },
    })
  );
  fs.writeFileSync(path.join(monoDir, "web-financas", "src", "main.ts"), "bootstrapApplication();\n");
  fs.writeFileSync(path.join(monoDir, "web-financas", "src", "app", "app.spec.ts"), 'it("works", () => { expect(1).toBe(1); });\n');

  const stack = detectProjectStack(monoDir);
  const javaStack = stack.stacks.find((s) => s.id === "java");
  assert.ok(javaStack);
  assert.equal(javaStack.sourceFiles >= 5, true);
  assert.equal(javaStack.frameworks.includes("Spring"), true);
  assert.equal(javaStack.testing.includes("JUnit 5"), true);
  assert.equal(javaStack.testing.includes("AssertJ"), true);
  assert.equal(javaStack.testing.includes("ArchUnit"), true);
  const nodeStack = stack.stacks.find((s) => s.id === "node-ts");
  assert.ok(nodeStack);
  assert.equal(nodeStack.frameworks.includes("Angular"), true);
  assert.equal(nodeStack.frameworks.includes("Vitest"), true);

  const overview = mapArchitectureOverview({ rootDir: monoDir });
  assert.equal(overview.styleHints.includes("clean-hexagonal"), true);
  assert.equal(overview.styleHints.includes("monorepo"), true);
  assert.equal(overview.entrypoints.some((e) => e.endsWith("FinancasApplication.java")), true);
  assert.equal(overview.entrypoints.some((e) => e.endsWith("web-financas/src/main.ts")), true);

  const eps = extractApiEndpoints({ rootDir: monoDir });
  assert.equal(
    eps.endpoints.some((e) => e.method === "GET" && e.path === "/api/v1/orders"),
    true
  );
  assert.equal(
    eps.endpoints.some((e) => e.method === "POST" && e.path === "/api/v1/orders/{id}/confirm"),
    true
  );

  const testSetup = detectTestSetup({ rootDir: monoDir });
  assert.equal(testSetup.totalTestFiles, 2);
  assert.equal(testSetup.frameworks.includes("JUnit 5"), true);
  assert.equal(testSetup.frameworks.includes("MockMvc"), true);
  assert.equal(testSetup.frameworks.includes("Vitest"), true);
  assert.equal(testSetup.frameworks.includes("Angular TestBed"), true);
  assert.equal(testSetup.runnableCommands.includes("./mvnw test"), true);
  assert.equal(testSetup.runnableCommands.includes("npm test"), true);
});

test("14. All MCP servers strictly reject unknown argument keys instead of falling back to cwd", async () => {
  const cases = [
    {
      server: path.join(REPO_ROOT, "dist", "antigravity", "dev-architect", "tools", "mcp-server.mjs"),
      tool: "extract_api_endpoints",
      badArgs: { path: "." },
    },
    {
      server: path.join(REPO_ROOT, "dist", "antigravity", "dev-testing", "tools", "mcp-server.mjs"),
      tool: "detect_test_setup",
      badArgs: { projectPath: "." },
    },
    {
      server: path.join(REPO_ROOT, "dist", "antigravity", "dev-code-review", "tools", "mcp-server.mjs"),
      tool: "detect_project_stack",
      badArgs: { dir: "." },
    },
    {
      server: path.join(REPO_ROOT, "dist", "antigravity", "dev-db-inspector", "tools", "mcp-server.mjs"),
      tool: "list_tables",
      badArgs: { database: "app.db" },
    },
    {
      server: path.join(REPO_ROOT, "dist", "antigravity", "dev-openapi-diff", "tools", "mcp-server.mjs"),
      tool: "parse_openapi_spec",
      badArgs: { path: "openapi.yaml" },
    },
  ];

  for (const c of cases) {
    const resps = await runMcpSession(c.server, [
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "1" } },
      },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: c.tool, arguments: c.badArgs },
      },
    ]);
    const callResp = resps.find((r) => r.id === 2);
    assert.equal(callResp.result.isError, true);
    assert.match(callResp.result.content[0].text, /Unknown argument/);
  }
});

test("15. F.I.R.S.T. audit eliminates MockMvc/HttpTestingController/setSystemTime false positives and JUnit parser enriches failures", () => {
  const dir = makeTempDir("first-fp-");
  fs.mkdirSync(path.join(dir, "tests"), { recursive: true });

  // Clean MockMvc test -> 0 FIRST-T01
  fs.writeFileSync(
    path.join(dir, "tests", "UserControllerTest.java"),
    [
      "class UserControllerTest {",
      "  @Test void shouldReturnOk() throws Exception {",
      '    mockMvc.perform(get("/users")).andExpect(status().isOk());',
      "  }",
      "}",
    ].join("\n")
  );

  // Clean Angular HttpTestingController + vi.setSystemTime + RFC 2606 example.org -> 0 FIRST findings
  fs.writeFileSync(
    path.join(dir, "tests", "api.spec.ts"),
    [
      "describe('Api', () => {",
      "  it('uses fake system time and HttpTestingController', () => {",
      "    vi.setSystemTime(new Date(2026, 10, 12, 12, 0, 0));",
      "    httpTestingController.expectOne('https://example.org/api/items');",
      "  });",
      "});",
    ].join("\n")
  );

  // Real bare new Date() -> 1 FIRST-R01
  fs.writeFileSync(
    path.join(dir, "tests", "clock.spec.ts"),
    "it('reads wall clock', () => { expect(new Date().getFullYear()).toBe(2026); });\n"
  );

  const audit = auditTestFirstSmells({ rootDir: dir });
  assert.equal(audit.totalFindings, 1);
  assert.equal(audit.findings[0].ruleId, "FIRST-R01");
  assert.equal(audit.findings[0].file, "tests/clock.spec.ts");

  // Enriched JUnit XML parsing
  fs.writeFileSync(
    path.join(dir, "TEST-rich.xml"),
    [
      '<testsuite tests="2" failures="1" errors="1">',
      '  <testcase classname="PayTest" name="testTimeout" time="5.025">',
      '    <error type="java.net.SocketTimeoutException" message="Read timed out">java.net.SocketTimeoutException: Read timed out',
      "      at Client.call(Client.java:42)</error>",
      "  </testcase>",
      '  <testcase classname="PayTest" name="testAmount" time="0.012">',
      '    <failure type="org.opentest4j.AssertionFailedError" message="expected 10 but was 20">AssertionFailedError',
      "      at PayTest.testAmount(PayTest.java:18)</failure>",
      "  </testcase>",
      "</testsuite>",
    ].join("\n")
  );

  const reports = parseTestReports({ rootDir: dir, reportPaths: ["TEST-rich.xml"] });
  assert.equal(reports.totals.tests, 2);
  assert.equal(reports.totals.failed, 2);
  assert.equal(reports.totals.errors, 1);
  const timeoutErr = reports.failures.find((f) => f.test === "PayTest.testTimeout");
  assert.equal(timeoutErr.kind, "error");
  assert.equal(timeoutErr.type, "java.net.SocketTimeoutException");
  assert.equal(timeoutErr.timeSeconds, 5.025);
  assert.match(timeoutErr.stackExcerpt, /Client\.java:42/);
});

test("16. OpenAPI diff detects RESPONSE_ENUM_REMOVED + metadata and SQLite DB inspector exposes direction + CHECK constraints", async () => {
  const baseSpec = [
    "openapi: 3.0.3",
    "info:",
    "  title: Debt API",
    "  version: 1.0.0",
    "paths:",
    "  /debts:",
    "    get:",
    "      responses:",
    "        '200':",
    "          description: ok",
    "          content:",
    "            application/json:",
    "              schema:",
    "                $ref: '#/components/schemas/DebtResponseDto'",
    "components:",
    "  schemas:",
    "    DebtResponseDto:",
    "      type: object",
    "      properties:",
    "        status:",
    "          type: string",
    "          enum: [ABERTA, QUITADA, ATRASADA]",
  ].join("\n");

  const headSpec = baseSpec.replace("enum: [ABERTA, QUITADA, ATRASADA]", "enum: [ABERTA, QUITADA]");
  const diff = diffOpenApiSpecs({ baseRawContent: baseSpec, headRawContent: headSpec });
  assert.equal(diff.verdict, "COMPATIBLE_WITH_WARNINGS");
  assert.equal(
    diff.warnings.some((w) => w.code === "RESPONSE_ENUM_REMOVED" && /ATRASADA/.test(w.message)),
    true
  );
  assert.equal(diff.metadata.baseApiVersion, "1.0.0");
  assert.equal(diff.metadata.baseOperationCount, 1);

  const dbDir = makeTempDir("db-enriched-");
  const dbFile = path.join(dbDir, "enriched.db");
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dbFile);
  db.exec(`
    CREATE TABLE movements (
      id INTEGER PRIMARY KEY,
      amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
      status TEXT NOT NULL CHECK (status IN ('OPEN', 'PAID')),
      created_at TEXT NOT NULL
    );
    CREATE INDEX idx_mov_status_created ON movements(status ASC, created_at DESC);
  `);
  db.close();

  const { describeTable, listIndexes } = await import("../plugins/dev-db-inspector/tools/db-engine.mjs");
  const desc = await describeTable({ engine: "sqlite", target: dbFile, tableName: "movements" });
  assert.equal(desc.checkConstraints.length, 2);
  assert.equal(desc.checkConstraints.some((c) => /amount_cents > 0/.test(c)), true);
  assert.equal(desc.checkConstraints.some((c) => /status IN/.test(c)), true);

  const idx = await listIndexes({ engine: "sqlite", target: dbFile, tableName: "movements" });
  const comp = idx.indexes.find((i) => i.name === "idx_mov_status_created");
  assert.ok(comp);
  assert.deepEqual(comp.columnDetails, [
    { name: "status", direction: "ASC" },
    { name: "created_at", direction: "DESC" },
  ]);
});

test("17. Monorepo hooks find nested prettier and nested level-1 .git repositories", () => {
  // 17a. post-edit-format finds nested subapp/node_modules/.bin/prettier
  const fmtHookPath = path.join(
    REPO_ROOT,
    "dist",
    "antigravity",
    "dev-code-review",
    "hooks",
    "post-edit-format.mjs"
  );
  const wsDir = makeTempDir("hook-mono-fmt-");
  const binDir = path.join(wsDir, "web-financas", "node_modules", ".bin");
  fs.mkdirSync(path.join(wsDir, "web-financas", "src"), { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });

  const mockFormatterScript = path.join(binDir, "prettier-mock.cjs");
  fs.writeFileSync(
    mockFormatterScript,
    'const fs = require("fs"); const f = process.argv[2]; fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace("UNFORMATTED", "FORMATTED"));\n',
    "utf8"
  );
  if (process.platform === "win32") {
    fs.writeFileSync(
      path.join(binDir, "prettier.cmd"),
      '@echo off\r\nnode "%~dp0prettier-mock.cjs" "%~4"\r\n',
      "utf8"
    );
  } else {
    const shPath = path.join(binDir, "prettier");
    fs.writeFileSync(shPath, '#!/bin/sh\nexec node "$(dirname "$0")/prettier-mock.cjs" "$4"\n', "utf8");
    fs.chmodSync(shPath, 0o755);
  }

  const targetTs = path.join(wsDir, "web-financas", "src", "app.ts");
  fs.writeFileSync(targetTs, "export const x = 'UNFORMATTED';   \n", "utf8");

  const fmtRes = spawnSync(process.execPath, [fmtHookPath], {
    input: JSON.stringify({
      hookEventName: "PostToolUse",
      cwd: wsDir,
      workspacePaths: [wsDir],
      toolCall: { id: "e1", name: "edit_file", args: { Path: targetTs } },
    }),
    encoding: "utf8",
  });
  assert.equal(fmtRes.status, 0);
  assert.equal(fs.readFileSync(targetTs, "utf8"), "export const x = 'FORMATTED';\n");

  // 17b. test-gate-stop detects nested level-1 .git repo with critical change
  const stopHookPath = path.join(
    REPO_ROOT,
    "dist",
    "antigravity",
    "dev-testing",
    "hooks",
    "test-gate-stop.mjs"
  );
  const parentWs = makeTempDir("hook-mono-stop-");
  const nestedRepo = path.join(parentWs, "projeto-repo");
  fs.mkdirSync(path.join(nestedRepo, "api", "src", "security"), { recursive: true });
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: "Test Bot",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test Bot",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
  execFileSync("git", ["init"], { cwd: nestedRepo, env: gitEnv, stdio: "pipe" });
  fs.writeFileSync(path.join(nestedRepo, "package.json"), JSON.stringify({ scripts: { test: "vitest run" } }));
  fs.writeFileSync(path.join(nestedRepo, "api", "src", "security", "JwtFilter.java"), "class JwtFilter {}\n");
  execFileSync("git", ["add", "."], { cwd: nestedRepo, env: gitEnv, stdio: "pipe" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: nestedRepo, env: gitEnv, stdio: "pipe" });

  // Modify critical security file in nested repo while workspacePaths points to parentWs
  fs.writeFileSync(
    path.join(nestedRepo, "api", "src", "security", "JwtFilter.java"),
    "class JwtFilter { boolean ok() { return false; } }\n"
  );

  const stopRes = spawnSync(process.execPath, [stopHookPath], {
    input: JSON.stringify({
      hookEventName: "Stop",
      cwd: parentWs,
      workspacePaths: [parentWs],
      terminationReason: "NO_TOOL_CALL",
      continuationActive: false,
    }),
    encoding: "utf8",
  });
  assert.equal(stopRes.status, 0);
  const parsedStop = JSON.parse(stopRes.stdout);
  assert.equal(parsedStop.decision, "continue");
  assert.match(parsedStop.reason, /JwtFilter\.java/);
  assert.match(parsedStop.reason, /npm test/);
});
