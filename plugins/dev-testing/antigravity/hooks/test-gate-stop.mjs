/**
 * Antigravity Stop hook for `dev-testing`.
 * Ensures automated tests are run when changes are extensive (>= 4 prod files or
 * >= 120 changed lines) OR touch critical paths (auth, security, persistence,
 * migrations, APIs, workers, hooks, MCP servers). Never loops when `continuationActive`
 * is true or when terminationReason is not `NO_TOOL_CALL`.
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const TEST_FILE_REGEX =
  /(^|[\\/])(tests?|specs?|__tests__|e2e|test-fixtures)([\\/]|$)|(\.test\.|\.spec\.|Test\.java$|Tests\.cs$|_test\.go$|Test\.php$)/i;
const NON_CODE_EXT_REGEX = /\.(?:md|txt|rst|adoc|png|jpg|jpeg|svg|gif|ico|webp|lock|pdf)$/i;
const CRITICAL_PATH_REGEX =
  /(?:auth|login|session|security|token|jwt|oauth|permission|rbac|acl|tenant|payment|billing|migration|schema|repository|dao|dbcontext|controller|router|route|handler|middleware|worker|queue|consumer|hook|mcp-server|\.sql$)/i;

const TEST_COMMAND_EVIDENCE_REGEX =
  /\b(?:npm(?:\.cmd)?\s+test|npm(?:\.cmd)?\s+run\s+test|pnpm\s+test|yarn\s+test|node\s+--test|dotnet\s+test|(?:\.\/)?mvnw(?:\.cmd)?\s+test|mvn\s+test|(?:\.\/)?gradlew(?:\.bat)?\s+test|gradle\s+test|go\s+test|phpunit|pest|pytest|vitest|jest|playwright\s+test)\b/i;

const EXTENSIVE_FILES_THRESHOLD = 4;
const EXTENSIVE_LINES_THRESHOLD = 120;
const TRANSCRIPT_TAIL_BYTES = 256 * 1024;

async function loadDetectTestSetup() {
  const candidates = [
    new URL("../tools/testing-analyzer.mjs", import.meta.url),
    new URL("../../tools/testing-analyzer.mjs", import.meta.url),
  ];
  for (const url of candidates) {
    if (fs.existsSync(url)) {
      const mod = await import(url.href);
      return mod.detectTestSetup;
    }
  }
  return null;
}

function runGit(rootDir, args) {
  return execFileSync("git", ["-C", rootDir, ...args], {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 5000,
    maxBuffer: 4 * 1024 * 1024,
  });
}

function isGitRepo(dir) {
  try {
    runGit(dir, ["rev-parse", "--show-toplevel"]);
    return true;
  } catch {
    return false;
  }
}

function discoverGitRepos(rootDir, cwd) {
  if (cwd && fs.existsSync(cwd) && isGitRepo(cwd)) {
    return [path.resolve(cwd)];
  }
  if (rootDir && fs.existsSync(rootDir) && isGitRepo(rootDir)) {
    return [path.resolve(rootDir)];
  }

  const found = [];
  if (!rootDir || !fs.existsSync(rootDir)) return found;
  try {
    const entries = fs
      .readdirSync(rootDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules")
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (found.length >= 3) break;
      const subDir = path.join(rootDir, entry.name);
      if (fs.existsSync(path.join(subDir, ".git")) && isGitRepo(subDir)) {
        found.push(subDir);
      }
    }
  } catch {
    // ignore scan errors
  }
  return found;
}

function inspectChangedProductionFiles(repoDir) {
  if (!isGitRepo(repoDir)) {
    return { isGitRepo: false, prodFiles: [], changedLines: 0, criticalFiles: [] };
  }

  let hasHead = false;
  try {
    runGit(repoDir, ["rev-parse", "--verify", "HEAD"]);
    hasHead = true;
  } catch {
    hasHead = false;
  }

  const changedSet = new Set();
  let changedLines = 0;

  try {
    const diffTarget = hasHead ? ["diff", "--numstat", "HEAD"] : ["diff", "--cached", "--numstat"];
    const numstat = runGit(repoDir, diffTarget);
    for (const line of numstat.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [insRaw, delRaw, filePath] = line.split("\t");
      if (!filePath) continue;
      const norm = filePath.replace(/\\/g, "/");
      if (TEST_FILE_REGEX.test(norm) || NON_CODE_EXT_REGEX.test(norm)) continue;
      changedSet.add(norm);
      const ins = Number(insRaw) || 0;
      const del = Number(delRaw) || 0;
      changedLines += ins + del;
    }
  } catch {
    // ignore diff errors
  }

  try {
    const untracked = runGit(repoDir, ["ls-files", "--others", "--exclude-standard"]);
    for (const line of untracked.split(/\r?\n/)) {
      const norm = line.trim().replace(/\\/g, "/");
      if (!norm || TEST_FILE_REGEX.test(norm) || NON_CODE_EXT_REGEX.test(norm)) continue;
      changedSet.add(norm);
    }
  } catch {
    // ignore untracked listing errors
  }

  const prodFiles = [...changedSet];
  const criticalFiles = prodFiles.filter((f) => CRITICAL_PATH_REGEX.test(f));

  return {
    isGitRepo: true,
    prodFiles,
    changedLines,
    criticalFiles,
  };
}

function transcriptShowsTestRun(transcriptPath) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) {
    return false;
  }

  let content = "";
  try {
    const stat = fs.statSync(transcriptPath);
    if (!stat.isFile() || stat.size === 0) return false;
    if (stat.size <= TRANSCRIPT_TAIL_BYTES) {
      content = fs.readFileSync(transcriptPath, "utf8");
    } else {
      const fd = fs.openSync(transcriptPath, "r");
      try {
        const buf = Buffer.alloc(TRANSCRIPT_TAIL_BYTES);
        fs.readSync(fd, buf, 0, TRANSCRIPT_TAIL_BYTES, stat.size - TRANSCRIPT_TAIL_BYTES);
        content = buf.toString("utf8");
      } finally {
        fs.closeSync(fd);
      }
    }
  } catch {
    return false;
  }

  const lines = content.split(/\r?\n/).filter(Boolean);
  let startIdx = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (
      (/"role"\s*:\s*"user"/.test(line) || /"userInput"\s*:/.test(line)) &&
      !/"systemMessage"\s*:/.test(line)
    ) {
      startIdx = i;
      break;
    }
  }

  const currentTurnSlice = lines.slice(startIdx).join("\n");
  return TEST_COMMAND_EVIDENCE_REGEX.test(currentTurnSlice);
}

async function main() {
  let raw = "";
  try {
    raw = fs.readFileSync(0, "utf8");
  } catch (err) {
    process.stderr.write(`[test-gate-stop] Failed to read stdin: ${err?.message || String(err)}\n`);
    process.stdout.write('{"decision":"allow"}\n');
    return;
  }

  if (!raw.trim()) {
    process.stdout.write('{"decision":"allow"}\n');
    return;
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch (err) {
    process.stderr.write(`[test-gate-stop] Invalid JSON on stdin: ${err?.message || String(err)}\n`);
    process.stdout.write('{"decision":"allow"}\n');
    return;
  }

  // Never loop on continuation turns or non-normal stops (errors, user cancellation, max budget)
  if (payload.continuationActive === true) {
    process.stdout.write('{"decision":"allow"}\n');
    return;
  }
  if (payload.terminationReason && payload.terminationReason !== "NO_TOOL_CALL") {
    process.stdout.write('{"decision":"allow"}\n');
    return;
  }

  const rootDir = path.resolve(
    (Array.isArray(payload.workspacePaths) && payload.workspacePaths[0]) ||
      payload.cwd ||
      process.cwd()
  );

  const repos = discoverGitRepos(rootDir, payload.cwd ? path.resolve(payload.cwd) : null);
  if (repos.length === 0) {
    process.stdout.write('{"decision":"allow"}\n');
    return;
  }

  const allProdFiles = [];
  const allCriticalFiles = [];
  let totalChangedLines = 0;
  for (const repoDir of repos) {
    const info = inspectChangedProductionFiles(repoDir);
    if (!info.isGitRepo) continue;
    allProdFiles.push(...info.prodFiles);
    allCriticalFiles.push(...info.criticalFiles);
    totalChangedLines += info.changedLines;
  }

  if (allProdFiles.length === 0) {
    process.stdout.write('{"decision":"allow"}\n');
    return;
  }

  const isExtensive =
    allProdFiles.length >= EXTENSIVE_FILES_THRESHOLD ||
    totalChangedLines >= EXTENSIVE_LINES_THRESHOLD;
  const hasCritical = allCriticalFiles.length > 0;

  if (!isExtensive && !hasCritical) {
    process.stdout.write('{"decision":"allow"}\n');
    return;
  }

  if (transcriptShowsTestRun(payload.transcriptPath)) {
    process.stdout.write('{"decision":"allow"}\n');
    return;
  }

  let suggestedCmd = "the project's test suite";
  try {
    const detectTestSetup = await loadDetectTestSetup();
    if (detectTestSetup) {
      const cmds = new Set();
      for (const repoDir of repos) {
        const setup = detectTestSetup({ rootDir: repoDir });
        for (const cmd of setup.runnableCommands) cmds.add(cmd);
      }
      if (cmds.size > 0) {
        suggestedCmd = [...cmds].join(" or ");
      }
    }
  } catch (err) {
    process.stderr.write(`[test-gate-stop] detectTestSetup warning: ${err?.message || String(err)}\n`);
  }

  const reasons = [];
  if (hasCritical) {
    reasons.push(`critical paths modified (${allCriticalFiles.slice(0, 5).join(", ")})`);
  }
  if (isExtensive) {
    reasons.push(
      `extensive changes (${allProdFiles.length} files, ${totalChangedLines} lines)`
    );
  }

  process.stdout.write(
    `${JSON.stringify({
      decision: "continue",
      reason: `Test verification gate: ${reasons.join(" and ")} without an observed test run in this turn. Run ${suggestedCmd} and verify all relevant tests pass before concluding.`,
    })}\n`
  );
}

main();
