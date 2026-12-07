/**
 * Zero-dependency testing setup detector, F.I.R.S.T. test-smell auditor, and
 * JUnit XML / .NET TRX / Go test-json report parser for `dev-testing`.
 */

import fs from "node:fs";
import path from "node:path";

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "target",
  "bin",
  "obj",
  "vendor",
  "dist",
  "build",
  "out",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  ".idea",
  ".vs",
  ".next",
  ".nuxt",
]);

const TEST_FILE_REGEX =
  /(^|\/)(tests?|specs?|__tests__|e2e|integration|functional)(\/|$)|(\.test\.|\.spec\.|Test\.java$|Tests\.cs$|_test\.go$|Test\.php$|^test_.*\.py$|_test\.py$)/i;

const SOURCE_EXTS = new Set([
  ".java",
  ".kt",
  ".cs",
  ".go",
  ".php",
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".py",
]);

const MAX_READ_BYTES = 512 * 1024;

function toPosix(p) {
  return String(p).replace(/\\/g, "/");
}

function readTextSafe(filePath, maxBytes = MAX_READ_BYTES) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    const buf = fs.readFileSync(filePath);
    if (buf.includes(0)) return null;
    return buf.toString("utf8");
  } catch {
    return null;
  }
}

function walkFilesBounded(rootDir, { maxDepth = 12, maxFiles = 3000, skipDirs = SKIP_DIRS } = {}) {
  const files = [];
  const queue = [{ dir: rootDir, depth: 0 }];

  while (queue.length > 0 && files.length < maxFiles) {
    const { dir, depth } = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length >= maxFiles) break;
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name) && depth < maxDepth) {
          queue.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
        }
      } else if (entry.isFile()) {
        files.push(path.join(dir, entry.name));
      }
    }
  }

  return files;
}

function resolveInsideRoot(rootDir, targetPath) {
  const absRoot = fs.realpathSync(path.resolve(rootDir));
  const candidate = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(absRoot, targetPath);

  const relLogical = path.relative(absRoot, candidate);
  if (relLogical.startsWith("..") || path.isAbsolute(relLogical)) {
    throw new Error(`Path escapes rootDir: ${targetPath}`);
  }

  if (fs.existsSync(candidate)) {
    const realCandidate = fs.realpathSync(candidate);
    const relReal = path.relative(absRoot, realCandidate);
    if (relReal.startsWith("..") || path.isAbsolute(relReal)) {
      throw new Error(`Resolved symlink escapes rootDir: ${targetPath}`);
    }
    return realCandidate;
  }

  return candidate;
}

function classifyTestLayer(relPath) {
  const lower = relPath.toLowerCase();
  if (/(e2e|playwright|cypress|selenium|browser)/.test(lower)) return "e2e";
  if (/(integration|inttest|it\.java$|integrationtests|testcontainers)/.test(lower)) {
    return "integration";
  }
  return "unit";
}

/**
 * Detects test frameworks, test file counts by layer, and runnable test commands.
 */
export function detectTestSetup({ rootDir: rootDirInput = "." } = {}) {
  const rootDir = path.resolve(rootDirInput || ".");
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Directory not found: ${rootDir}`);
  }

  const files = walkFilesBounded(rootDir, { maxDepth: 12, maxFiles: 3000 });
  const relFiles = files.map((f) => toPosix(path.relative(rootDir, f)));

  const frameworks = new Set();
  const runnableCommands = [];
  const countsByLayer = { unit: 0, integration: 0, e2e: 0 };
  const testFiles = [];

  for (const rel of relFiles) {
    const ext = path.extname(rel).toLowerCase();
    if (SOURCE_EXTS.has(ext) && TEST_FILE_REGEX.test(rel)) {
      testFiles.push(rel);
      const layer = classifyTestLayer(rel);
      countsByLayer[layer] += 1;
    }
  }

  // Java
  const pomFiles = relFiles.filter((f) => /(^|\/)pom\.xml$/i.test(f));
  const gradleFiles = relFiles.filter((f) => /(^|\/)build\.gradle(\.kts)?$/i.test(f));
  if (pomFiles.length > 0 || gradleFiles.length > 0) {
    for (const mf of [...pomFiles, ...gradleFiles].slice(0, 8)) {
      const content = readTextSafe(path.join(rootDir, mf), 64 * 1024) || "";
      if (/junit-jupiter|junit5|spring-boot-starter-(?:[a-z0-9-]+-)?test/i.test(content)) {
        frameworks.add("JUnit 5");
      } else if (/junit/i.test(content)) {
        frameworks.add("JUnit");
      }
      if (/spring-boot-starter-webmvc-test/i.test(content)) frameworks.add("MockMvc");
      if (/mockito/i.test(content)) frameworks.add("Mockito");
      if (/assertj/i.test(content)) frameworks.add("AssertJ");
      if (/archunit/i.test(content)) frameworks.add("ArchUnit");
      if (/testcontainers/i.test(content)) frameworks.add("Testcontainers");
    }
    if (pomFiles.length > 0) {
      runnableCommands.push(
        relFiles.some((f) => /(^|\/)mvnw(\.cmd)?$/i.test(f)) ? "./mvnw test" : "mvn test"
      );
    }
    if (gradleFiles.length > 0) {
      runnableCommands.push(
        relFiles.some((f) => /(^|\/)gradlew(\.bat)?$/i.test(f))
          ? "./gradlew test"
          : "gradle test"
      );
    }
  }

  // C# / .NET
  const csprojFiles = relFiles.filter((f) => /\.csproj$/i.test(f));
  if (csprojFiles.length > 0) {
    let hasDotnetTests = false;
    for (const mf of csprojFiles.slice(0, 8)) {
      const content = readTextSafe(path.join(rootDir, mf), 64 * 1024) || "";
      if (/xunit/i.test(content)) {
        frameworks.add("xUnit");
        hasDotnetTests = true;
      }
      if (/nunit/i.test(content)) {
        frameworks.add("NUnit");
        hasDotnetTests = true;
      }
      if (/MSTest/i.test(content)) {
        frameworks.add("MSTest");
        hasDotnetTests = true;
      }
      if (/FluentAssertions/i.test(content)) frameworks.add("FluentAssertions");
      if (/Testcontainers/i.test(content)) frameworks.add("Testcontainers.NET");
    }
    if (hasDotnetTests || relFiles.some((f) => /Tests\.cs$/i.test(f))) {
      runnableCommands.push("dotnet test");
    }
  }

  // Go
  if (relFiles.some((f) => /(^|\/)go\.mod$/i.test(f))) {
    frameworks.add("go testing");
    const goMod = readTextSafe(path.join(rootDir, "go.mod"), 64 * 1024) || "";
    if (/stretchr\/testify/i.test(goMod)) frameworks.add("testify");
    runnableCommands.push("go test ./...");
    runnableCommands.push("go test -race ./...");
  }

  // PHP
  if (relFiles.some((f) => /(^|\/)composer\.json$/i.test(f))) {
    const raw = readTextSafe(path.join(rootDir, "composer.json"), 64 * 1024) || "";
    try {
      const parsed = JSON.parse(raw);
      const deps = { ...(parsed.require || {}), ...(parsed["require-dev"] || {}) };
      const keys = Object.keys(deps).join(" ");
      if (/pestphp\/pest/i.test(keys)) {
        frameworks.add("Pest");
        runnableCommands.push("./vendor/bin/pest");
      }
      if (/phpunit\/phpunit/i.test(keys)) {
        frameworks.add("PHPUnit");
        runnableCommands.push("./vendor/bin/phpunit");
      }
    } catch {
      // ignore invalid composer.json
    }
  }

  // Node / TS (supports monorepo subpackages)
  const pkgFiles = relFiles.filter((f) => /(^|\/)package\.json$/i.test(f));
  for (const pkgRel of pkgFiles.slice(0, 10)) {
    const raw = readTextSafe(path.join(rootDir, pkgRel), 64 * 1024) || "";
    try {
      const pkg = JSON.parse(raw);
      const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      if (deps.vitest) frameworks.add("Vitest");
      if (deps.jest) frameworks.add("Jest");
      if (deps["@playwright/test"] || deps.playwright) frameworks.add("Playwright");
      if (deps.cypress) frameworks.add("Cypress");
      if (deps["@angular/core"] && (deps.vitest || deps.jest || deps["@angular/build"] || testFiles.length > 0)) {
        frameworks.add("Angular TestBed");
      }
      const testScript = pkg.scripts?.test || "";
      if (/node\s+--test/i.test(testScript)) frameworks.add("node:test");
      if (testScript) runnableCommands.push("npm test");
    } catch {
      // ignore
    }
  }

  // Python
  const pyFiles = relFiles.filter((f) => /(^|\/)(pyproject\.toml|pytest\.ini|requirements.*\.txt)$/i.test(f));
  if (pyFiles.length > 0 || testFiles.some((f) => f.endsWith(".py"))) {
    frameworks.add("pytest/unittest");
    runnableCommands.push("pytest");
  }

  return {
    rootDir: toPosix(rootDir),
    frameworks: [...frameworks],
    totalTestFiles: testFiles.length,
    countsByLayer,
    runnableCommands: [...new Set(runnableCommands)],
    sampleTestFiles: testFiles.slice(0, 20),
  };
}

const HTTP_MOCK_FILE_REGEX =
  /\b(?:HttpTestingController|MockRestServiceServer|MockWebServer|WireMock|setupServer)\b|\bnock\s*\(/;

const FIRST_RULES = [
  {
    id: "FIRST-F01",
    principle: "Fast",
    severity: "high",
    title: "Fixed sleep inside test (slows suite and causes timing flakes)",
    regex:
      /\b(?:Thread\.sleep|Task\.Delay|time\.Sleep|usleep|sleep|waitForTimeout)\s*\(/g,
  },
  {
    id: "FIRST-R01",
    principle: "Repeatable",
    severity: "medium",
    title: "Direct wall-clock or unseeded randomness usage inside test",
    regex:
      /\b(?:LocalDateTime\.now|Instant\.now|DateTime\.(?:Now|UtcNow)|time\.Now\b|new\s+Date\s*\(\s*\)|Date\.now\s*\(|Math\.random\s*\(|new\s+Random\s*\()/g,
  },
  {
    id: "FIRST-I01",
    principle: "Isolated",
    severity: "medium",
    title: "Live non-localhost HTTP URL inside test",
    skipWhenHttpMock: true,
    regex:
      /https?:\/\/(?!(?:localhost|127\.0\.0\.1|0\.0\.0\.0|example\.com|api\.example\.com|example\.org|example\.net|[a-z0-9.-]+\.test)\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  },
  {
    id: "FIRST-I01",
    principle: "Isolated",
    severity: "medium",
    title: "Explicit test-order coupling",
    regex: /@(?:Order|TestMethodOrder|depends)\b|TestCaseOrderer/g,
  },
  {
    id: "FIRST-S01",
    principle: "Self-Validating",
    severity: "medium",
    title: "Skipped/disabled test or console debug noise",
    regex:
      /@(?:Disabled|Ignore)\b|\[(?:Fact|Theory)\s*\(\s*Skip\s*=|(?:\b(?:t\.Skip|markTestSkipped)\s*\()|\.(?:skip|only)\s*\(/g,
  },
];

const TEST_DECL_REGEX =
  /@Test\b|\[(?:Fact|Theory)\]|func\s+Test[A-Z_]|function\s+test[A-Z_]|(?:\b(?:test|it)\s*\()|\bdef\s+test_/m;
const ASSERTION_TOKEN_REGEX =
  /\b(?:assert\w*|Assert\.\w+|Expect\w*|expect\s*\(|Should\w*|\.should\b|require\.\w+|verify\s*\(|verifyNoMoreInteractions\s*\(|expectOne\s*\()|\.andExpect(?:All)?\s*\(/i;

/**
 * Scans test files for F.I.R.S.T. anti-patterns and assertionless tests.
 */
export function auditTestFirstSmells({ rootDir: rootDirInput = ".", maxFindings = 100 } = {}) {
  const rootDir = path.resolve(rootDirInput || ".");
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Directory not found: ${rootDir}`);
  }

  const cap = Math.min(Math.max(Number(maxFindings) || 100, 1), 500);
  const files = walkFilesBounded(rootDir, { maxDepth: 12, maxFiles: 3000 });
  const findings = [];
  let testFilesScanned = 0;
  let truncated = false;

  for (const absFile of files) {
    if (truncated) break;
    const ext = path.extname(absFile).toLowerCase();
    if (!SOURCE_EXTS.has(ext)) continue;

    const rel = toPosix(path.relative(rootDir, absFile));
    if (!TEST_FILE_REGEX.test(rel)) continue;

    const content = readTextSafe(absFile);
    if (!content) continue;
    testFilesScanned += 1;

    const lines = content.split(/\r?\n/);
    const usesHttpMock = HTTP_MOCK_FILE_REGEX.test(content);

    for (const rule of FIRST_RULES) {
      if (rule.skipWhenHttpMock && usesHttpMock) {
        continue;
      }
      if (findings.length >= cap) {
        truncated = true;
        break;
      }
      rule.regex.lastIndex = 0;
      let m;
      while ((m = rule.regex.exec(content)) !== null) {
        if (findings.length >= cap) {
          truncated = true;
          break;
        }
        const line = content.slice(0, m.index).split(/\r?\n/).length;
        const snippet = (lines[line - 1] || "").trim().slice(0, 180);
        findings.push({
          ruleId: rule.id,
          principle: rule.principle,
          severity: rule.severity,
          title: rule.title,
          file: rel,
          line,
          snippet,
        });
        if (m[0].length === 0) rule.regex.lastIndex += 1;
      }
    }

    if (!truncated && TEST_DECL_REGEX.test(content) && !ASSERTION_TOKEN_REGEX.test(content)) {
      findings.push({
        ruleId: "FIRST-T01",
        principle: "Self-Validating",
        severity: "high",
        title: "Test file declares test cases without detectable assertions",
        file: rel,
        line: 1,
        snippet: (lines[0] || "").trim().slice(0, 180),
      });
    }
  }

  const byPrinciple = {};
  for (const f of findings) {
    byPrinciple[f.principle] = (byPrinciple[f.principle] || 0) + 1;
  }

  return {
    rootDir: toPosix(rootDir),
    testFilesScanned,
    totalFindings: findings.length,
    truncated,
    byPrinciple,
    findings,
  };
}

function unescapeXml(str) {
  return String(str || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseXmlAttrs(attrStr) {
  const attrs = {};
  const re = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1]] = unescapeXml(m[2]);
  }
  return attrs;
}

function parseJunitXml(content, relPath) {
  let tests = 0;
  let failed = 0;
  let errors = 0;
  let skipped = 0;
  const failures = [];

  const caseRe = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  let m;
  while ((m = caseRe.exec(content)) !== null) {
    tests += 1;
    const attrs = parseXmlAttrs(m[1]);
    const body = m[2] || "";
    const testName = attrs.classname ? `${attrs.classname}.${attrs.name || ""}` : attrs.name || "unknown";

    const failMatch = body.match(/<(failure|error)\b([^>]*)>([\s\S]*?)<\/\1>/);
    if (failMatch) {
      const kind = failMatch[1].toLowerCase();
      failed += 1;
      if (kind === "error") errors += 1;

      const failAttrs = parseXmlAttrs(failMatch[2]);
      const rawStack = unescapeXml(failMatch[3] || "").trim();
      const stackExcerpt = rawStack
        ? rawStack.split(/\r?\n/).slice(0, 8).join("\n").slice(0, 600)
        : null;
      const msg = unescapeXml(failAttrs.message || rawStack || "").trim().slice(0, 600);
      const timeVal = attrs.time !== undefined ? Number(attrs.time) : NaN;

      failures.push({
        report: relPath,
        format: "junit-xml",
        kind,
        type: failAttrs.type || null,
        timeSeconds: Number.isFinite(timeVal) ? timeVal : null,
        test: testName,
        message: msg,
        ...(stackExcerpt ? { stackExcerpt } : {}),
      });
      continue;
    }

    if (/<skipped\b/i.test(body)) {
      skipped += 1;
    }
  }

  return {
    tests,
    failed,
    errors,
    skipped,
    passed: Math.max(0, tests - failed - skipped),
    failures,
  };
}

function parseTrxXml(content, relPath) {
  let tests = 0;
  let failed = 0;
  let skipped = 0;
  let passed = 0;
  const failures = [];

  const resRe = /<UnitTestResult\b([^>]*?)(?:\/>|>([\s\S]*?)<\/UnitTestResult>)/g;
  let m;
  while ((m = resRe.exec(content)) !== null) {
    tests += 1;
    const attrs = parseXmlAttrs(m[1]);
    const body = m[2] || "";
    const outcome = (attrs.outcome || "").toLowerCase();

    if (outcome === "passed") {
      passed += 1;
    } else if (outcome === "notexecuted" || outcome === "inconclusive") {
      skipped += 1;
    } else if (outcome === "failed" || outcome === "error" || outcome === "timeout") {
      failed += 1;
      const msgMatch = body.match(/<Message>([\s\S]*?)<\/Message>/);
      const stackMatch = body.match(/<StackTrace>([\s\S]*?)<\/StackTrace>/);
      const combined = [msgMatch ? unescapeXml(msgMatch[1]) : "", stackMatch ? unescapeXml(stackMatch[1]) : ""]
        .filter(Boolean)
        .join("\n")
        .trim()
        .slice(0, 600);
      failures.push({
        report: relPath,
        format: "trx",
        test: attrs.testName || "unknown",
        message: combined,
      });
    }
  }

  return { tests, failed, skipped, passed, failures };
}

function parseGoTestJson(content, relPath) {
  let tests = 0;
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  const outputs = new Map();
  const failures = [];

  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let ev;
    try {
      ev = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!ev.Test || !ev.Action) continue;
    const key = `${ev.Package || ""}::${ev.Test}`;
    if (ev.Action === "output" && ev.Output) {
      const prev = outputs.get(key) || "";
      if (prev.length < 600) {
        outputs.set(key, `${prev}${ev.Output}`.slice(0, 600));
      }
    } else if (ev.Action === "pass") {
      tests += 1;
      passed += 1;
    } else if (ev.Action === "skip") {
      tests += 1;
      skipped += 1;
    } else if (ev.Action === "fail") {
      tests += 1;
      failed += 1;
      failures.push({
        report: relPath,
        format: "go-test-json",
        test: key,
        message: (outputs.get(key) || "").trim().slice(0, 600),
      });
    }
  }

  return { tests, passed, failed, skipped, failures };
}

function discoverReportFiles(rootDir) {
  const skipBuildReportWalk = new Set([".git", "node_modules", "vendor", ".venv", "venv"]);
  const all = walkFilesBounded(rootDir, { maxDepth: 12, maxFiles: 3000, skipDirs: skipBuildReportWalk });
  return all.filter((abs) => {
    const rel = toPosix(path.relative(rootDir, abs));
    return (
      /\.trx$/i.test(rel) ||
      /(^|\/)(?:TEST-[^/]+|.*junit[^/]*)\.xml$/i.test(rel) ||
      /(^|\/)(?:surefire|failsafe)-reports\/[^/]+\.xml$/i.test(rel) ||
      /(^|\/).*go-test.*\.json(?:l)?$/i.test(rel)
    );
  });
}

/**
 * Parses JUnit XML, .NET TRX, and Go `go test -json` reports into bounded failure summaries.
 */
export function parseTestReports({ rootDir: rootDirInput = ".", reportPaths } = {}) {
  const rootDir = path.resolve(rootDirInput || ".");
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Directory not found: ${rootDir}`);
  }

  let candidateFiles = [];
  if (Array.isArray(reportPaths) && reportPaths.length > 0) {
    for (const rp of reportPaths) {
      const safeAbs = resolveInsideRoot(rootDir, rp);
      if (fs.existsSync(safeAbs) && fs.statSync(safeAbs).isFile()) {
        candidateFiles.push(safeAbs);
      }
    }
  } else {
    candidateFiles = discoverReportFiles(rootDir);
  }

  const totals = { tests: 0, passed: 0, failed: 0, errors: 0, skipped: 0 };
  const failures = [];
  const reportsParsed = [];

  for (const abs of candidateFiles.slice(0, 50)) {
    const content = readTextSafe(abs, 2 * 1024 * 1024);
    if (!content) continue;
    const rel = toPosix(path.relative(rootDir, abs));

    let res = null;
    if (abs.toLowerCase().endsWith(".trx") || /<UnitTestResult\b/.test(content)) {
      res = parseTrxXml(content, rel);
    } else if (/<testsuites?\b|<testcase\b/.test(content)) {
      res = parseJunitXml(content, rel);
    } else if (/"Action"\s*:\s*"(?:run|output|pass|fail|skip)"/.test(content)) {
      res = parseGoTestJson(content, rel);
    }

    if (res) {
      reportsParsed.push(rel);
      totals.tests += res.tests;
      totals.passed += res.passed;
      totals.failed += res.failed;
      totals.errors += res.errors || 0;
      totals.skipped += res.skipped;
      for (const f of res.failures) {
        if (failures.length < 100) failures.push(f);
      }
    }
  }

  return {
    rootDir: toPosix(rootDir),
    reportsParsed,
    totals,
    failures,
  };
}
