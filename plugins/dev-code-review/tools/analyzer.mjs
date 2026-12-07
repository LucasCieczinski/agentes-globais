/**
 * Zero-dependency repository stack detector, git diff summarizer, and static
 * security/reliability triage scanner for dev-code-review.
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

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

const SKIP_BINARY_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".svg",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".7z",
  ".jar",
  ".war",
  ".dll",
  ".exe",
  ".so",
  ".dylib",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".mp3",
  ".mp4",
  ".lock",
  ".class",
  ".pyc",
]);

const SKIP_FILE_NAMES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "composer.lock",
  "Cargo.lock",
  "poetry.lock",
  "go.sum",
]);

const TEST_PATH_REGEX =
  /(^|[\\/])(tests?|specs?|__tests__|test-fixtures)([\\/]|$)|(\.test\.|\.spec\.|Test\.java$|Tests\.cs$|_test\.go$|Test\.php$)/i;

const MAX_SCAN_FILE_BYTES = 512 * 1024;
const MAX_MANIFEST_READ_BYTES = 64 * 1024;

function toPosix(p) {
  return String(p).replace(/\\/g, "/");
}

function readTextSafe(filePath, maxBytes = MAX_SCAN_FILE_BYTES) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > maxBytes) {
      return null;
    }
    const buf = fs.readFileSync(filePath);
    // Quick binary check (NUL byte)
    if (buf.includes(0)) {
      return null;
    }
    return buf.toString("utf8");
  } catch {
    return null;
  }
}

function walkFilesBounded(rootDir, { maxDepth = 12, maxFiles = 3000 } = {}) {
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

    for (const entry of entries) {
      if (files.length >= maxFiles) break;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && depth < maxDepth) {
          queue.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
        }
      } else if (entry.isFile()) {
        files.push(path.join(dir, entry.name));
      }
    }
  }

  return files;
}

/**
 * Resolves a requested path and guarantees it stays inside `rootDir` (including symlink resolution).
 * @param {string} rootDir
 * @param {string} targetPath
 * @returns {string}
 */
export function resolveInsideRoot(rootDir, targetPath) {
  const absRoot = fs.realpathSync(path.resolve(rootDir));
  const candidate = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(absRoot, targetPath);

  const relLogical = path.relative(absRoot, candidate);
  if (
    relLogical.startsWith("..") ||
    path.isAbsolute(relLogical)
  ) {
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

/**
 * Detects project stacks, frameworks, ORMs, migrations, and test tooling.
 * @param {string} rootDirInput
 */
export function detectProjectStack(rootDirInput = ".") {
  const rootDir = path.resolve(rootDirInput || ".");
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Directory not found: ${rootDir}`);
  }

  const files = walkFilesBounded(rootDir, { maxDepth: 12, maxFiles: 3000 });
  const relFiles = files.map((f) => toPosix(path.relative(rootDir, f)));
  const extCounts = {};
  for (const rel of relFiles) {
    const ext = path.extname(rel).toLowerCase();
    if (ext) extCounts[ext] = (extCounts[ext] || 0) + 1;
  }

  const stacks = [];
  const recommendedReferences = new Set(["general-backend.md"]);

  // --- Java / JVM ---
  const javaManifests = relFiles.filter((f) =>
    /(^|\/)(pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?)$/i.test(f)
  );
  if (javaManifests.length > 0 || (extCounts[".java"] || 0) > 0 || (extCounts[".kt"] || 0) > 0) {
    const frameworks = new Set();
    const persistence = new Set();
    const testing = new Set();

    for (const m of javaManifests.slice(0, 8)) {
      const content = readTextSafe(path.join(rootDir, m), MAX_MANIFEST_READ_BYTES) || "";
      if (/spring-boot|org\.springframework/i.test(content)) frameworks.add("Spring");
      if (/quarkus/i.test(content)) frameworks.add("Quarkus");
      if (/micronaut/i.test(content)) frameworks.add("Micronaut");
      if (/springdoc/i.test(content)) frameworks.add("Springdoc OpenAPI");
      if (/hibernate|spring-boot-starter-data-jpa|jakarta\.persistence|javax\.persistence/i.test(content)) {
        persistence.add("JPA/Hibernate");
      }
      if (/flyway/i.test(content)) persistence.add("Flyway");
      if (/liquibase/i.test(content)) persistence.add("Liquibase");
      if (/mybatis/i.test(content)) persistence.add("MyBatis");
      if (/junit-jupiter|junit5|spring-boot-starter-(?:[a-z0-9-]+-)?test/i.test(content)) {
        testing.add("JUnit 5");
      } else if (/junit|mockito/i.test(content)) {
        testing.add("JUnit/Mockito");
      }
      if (/mockito/i.test(content)) testing.add("Mockito");
      if (/assertj/i.test(content)) testing.add("AssertJ");
      if (/archunit/i.test(content)) testing.add("ArchUnit");
    }

    stacks.push({
      id: "java",
      name: "Java / JVM",
      manifests: javaManifests.slice(0, 10),
      sourceFiles: (extCounts[".java"] || 0) + (extCounts[".kt"] || 0),
      frameworks: [...frameworks],
      persistence: [...persistence],
      testing: [...testing],
    });
    recommendedReferences.add("java-spring.md");
  }

  // --- C# / .NET ---
  const dotnetManifests = relFiles.filter((f) => /\.(sln|csproj)$/i.test(f));
  if (dotnetManifests.length > 0 || (extCounts[".cs"] || 0) > 0) {
    const targetFrameworks = new Set();
    const frameworks = new Set();
    const persistence = new Set();
    const testing = new Set();

    for (const m of dotnetManifests.filter((x) => x.endsWith(".csproj")).slice(0, 8)) {
      const content = readTextSafe(path.join(rootDir, m), MAX_MANIFEST_READ_BYTES) || "";
      const tfmMatches = content.matchAll(/<TargetFrameworks?>([^<]+)<\/TargetFrameworks?>/gi);
      for (const match of tfmMatches) {
        match[1]
          .split(";")
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((t) => targetFrameworks.add(t));
      }
      if (/Microsoft\.NET\.Sdk\.Web|Microsoft\.AspNetCore/i.test(content)) {
        frameworks.add("ASP.NET Core");
      }
      if (/MediatR/i.test(content)) frameworks.add("MediatR");
      if (/EntityFrameworkCore|Npgsql\.EntityFrameworkCore/i.test(content)) {
        persistence.add("EF Core");
      }
      if (/Dapper/i.test(content)) persistence.add("Dapper");
      if (/xunit/i.test(content)) testing.add("xUnit");
      if (/nunit/i.test(content)) testing.add("NUnit");
      if (/MSTest/i.test(content)) testing.add("MSTest");
    }

    stacks.push({
      id: "dotnet",
      name: "C# / .NET",
      manifests: dotnetManifests.slice(0, 10),
      sourceFiles: extCounts[".cs"] || 0,
      targetFrameworks: [...targetFrameworks],
      frameworks: [...frameworks],
      persistence: [...persistence],
      testing: [...testing],
    });
    recommendedReferences.add("dotnet-csharp.md");
  }

  // --- Go ---
  const goManifests = relFiles.filter((f) => /(^|\/)go\.mod$/i.test(f));
  if (goManifests.length > 0 || (extCounts[".go"] || 0) > 0) {
    let goVersion = null;
    const frameworks = new Set();
    const persistence = new Set();
    const testing = new Set();

    for (const m of goManifests.slice(0, 3)) {
      const content = readTextSafe(path.join(rootDir, m), MAX_MANIFEST_READ_BYTES) || "";
      const verMatch = content.match(/^go\s+([0-9]+\.[0-9]+(?:\.[0-9]+)?)/m);
      if (verMatch && !goVersion) goVersion = verMatch[1];
      if (/gin-gonic\/gin/i.test(content)) frameworks.add("Gin");
      if (/labstack\/echo/i.test(content)) frameworks.add("Echo");
      if (/gofiber\/fiber/i.test(content)) frameworks.add("Fiber");
      if (/go-chi\/chi/i.test(content)) frameworks.add("Chi");
      if (/gorm\.io\/gorm/i.test(content)) persistence.add("GORM");
      if (/jackc\/pgx/i.test(content)) persistence.add("pgx");
      if (/jmoiron\/sqlx/i.test(content)) persistence.add("sqlx");
      if (/stretchr\/testify/i.test(content)) testing.add("testify");
    }

    const linters = relFiles.filter((f) => /(^|\/)\.golangci\.(ya?ml)$/i.test(f));
    stacks.push({
      id: "go",
      name: "Go",
      goVersion,
      manifests: goManifests.slice(0, 10),
      sourceFiles: extCounts[".go"] || 0,
      frameworks: [...frameworks],
      persistence: [...persistence],
      testing: [...testing],
      linters: linters.slice(0, 5),
    });
    recommendedReferences.add("go.md");
  }

  // --- PHP ---
  const phpManifests = relFiles.filter((f) => /(^|\/)composer\.json$/i.test(f));
  if (phpManifests.length > 0 || (extCounts[".php"] || 0) > 0) {
    const frameworks = new Set();
    const persistence = new Set();
    const testing = new Set();
    const staticAnalysis = new Set();

    for (const m of phpManifests.slice(0, 3)) {
      const raw = readTextSafe(path.join(rootDir, m), MAX_MANIFEST_READ_BYTES);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        const deps = { ...(parsed.require || {}), ...(parsed["require-dev"] || {}) };
        const keys = Object.keys(deps).join(" ");
        if (/laravel\/framework/i.test(keys)) frameworks.add("Laravel");
        if (/symfony\//i.test(keys)) frameworks.add("Symfony");
        if (/doctrine\//i.test(keys)) persistence.add("Doctrine");
        if (/illuminate\/database|laravel\/framework/i.test(keys)) persistence.add("Eloquent");
        if (/phpunit\/phpunit/i.test(keys)) testing.add("PHPUnit");
        if (/pestphp\/pest/i.test(keys)) testing.add("Pest");
        if (/phpstan\/phpstan|nunomaduro\/larastan/i.test(keys)) staticAnalysis.add("PHPStan");
        if (/vimeo\/psalm/i.test(keys)) staticAnalysis.add("Psalm");
      } catch {
        // Ignore invalid composer.json
      }
    }

    stacks.push({
      id: "php",
      name: "PHP",
      manifests: phpManifests.slice(0, 10),
      sourceFiles: extCounts[".php"] || 0,
      frameworks: [...frameworks],
      persistence: [...persistence],
      testing: [...testing],
      staticAnalysis: [...staticAnalysis],
    });
    recommendedReferences.add("php.md");
  }

  // --- Adaptive: TypeScript / Node.js ---
  const nodeManifests = relFiles.filter((f) => /(^|\/)package\.json$/i.test(f));
  if (nodeManifests.length > 0 || (extCounts[".ts"] || 0) > 0 || (extCounts[".tsx"] || 0) > 0) {
    const frameworks = new Set();
    for (const m of nodeManifests.slice(0, 10)) {
      const raw = readTextSafe(path.join(rootDir, m), MAX_MANIFEST_READ_BYTES);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        const deps = { ...(parsed.dependencies || {}), ...(parsed.devDependencies || {}) };
        if (deps["@angular/core"]) frameworks.add("Angular");
        if (deps["@nestjs/core"]) frameworks.add("NestJS");
        if (deps.express) frameworks.add("Express");
        if (deps.fastify) frameworks.add("Fastify");
        if (deps.next) frameworks.add("Next.js");
        if (deps.react) frameworks.add("React");
        if (deps.vue) frameworks.add("Vue");
        if (deps.prisma || deps["@prisma/client"]) frameworks.add("Prisma");
        if (deps.vitest) frameworks.add("Vitest");
        if (deps.jest) frameworks.add("Jest");
        if (deps["@playwright/test"] || deps.playwright) frameworks.add("Playwright");
      } catch {
        // ignore
      }
    }
    stacks.push({
      id: "node-ts",
      name: "Node.js / TypeScript",
      manifests: nodeManifests.slice(0, 10),
      sourceFiles:
        (extCounts[".ts"] || 0) +
        (extCounts[".tsx"] || 0) +
        (extCounts[".js"] || 0) +
        (extCounts[".mjs"] || 0),
      frameworks: [...frameworks],
    });
  }

  // --- Adaptive: Python ---
  const pyManifests = relFiles.filter((f) =>
    /(^|\/)(pyproject\.toml|requirements.*\.txt|Pipfile)$/i.test(f)
  );
  if (pyManifests.length > 0 || (extCounts[".py"] || 0) > 0) {
    const frameworks = new Set();
    for (const m of pyManifests.slice(0, 3)) {
      const raw = readTextSafe(path.join(rootDir, m), MAX_MANIFEST_READ_BYTES) || "";
      if (/fastapi/i.test(raw)) frameworks.add("FastAPI");
      if (/django/i.test(raw)) frameworks.add("Django");
      if (/flask/i.test(raw)) frameworks.add("Flask");
      if (/sqlalchemy/i.test(raw)) frameworks.add("SQLAlchemy");
      if (/pytest/i.test(raw)) frameworks.add("pytest");
    }
    stacks.push({
      id: "python",
      name: "Python",
      manifests: pyManifests.slice(0, 10),
      sourceFiles: extCounts[".py"] || 0,
      frameworks: [...frameworks],
    });
  }

  // --- Adaptive: Rust ---
  const rustManifests = relFiles.filter((f) => /(^|\/)Cargo\.toml$/i.test(f));
  if (rustManifests.length > 0 || (extCounts[".rs"] || 0) > 0) {
    stacks.push({
      id: "rust",
      name: "Rust",
      manifests: rustManifests.slice(0, 10),
      sourceFiles: extCounts[".rs"] || 0,
    });
  }

  const infraSignals = relFiles.filter((f) =>
    /(^|\/)(Dockerfile.*|docker-compose.*\.ya?ml|\.github\/workflows\/.*\.ya?ml)$|\.sql$|\.tf$/i.test(
      f
    )
  );

  return {
    rootDir: toPosix(rootDir),
    scannedFilesCount: relFiles.length,
    stacks,
    infraAndSqlSignals: infraSignals.slice(0, 20),
    recommendedReferences: [...recommendedReferences],
  };
}

function runGit(rootDir, args) {
  return execFileSync("git", ["-C", rootDir, ...args], {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 10 * 1024 * 1024,
  });
}

function categorizeChangedFiles(changedEntries) {
  const buckets = {
    securitySensitive: [],
    persistenceAndMigrations: [],
    apiBoundary: [],
    concurrencyAndAsync: [],
    configAndInfra: [],
    tests: [],
    other: [],
  };

  for (const entry of changedEntries) {
    const file = entry.path;
    const isTest = TEST_PATH_REGEX.test(file);
    if (isTest) {
      buckets.tests.push(file);
      continue;
    }

    let matched = false;
    if (
      /auth|login|session|token|jwt|oauth|security|rbac|acl|permission|policy|middleware|guard|crypto|secret|password|webhook|cors/i.test(
        file
      )
    ) {
      buckets.securitySensitive.push(file);
      matched = true;
    }
    if (
      /migration|schema|repository|dao|entity|model|database|prisma|flyway|liquibase|alembic|efcore|dbcontext|\.sql$/i.test(
        file
      )
    ) {
      buckets.persistenceAndMigrations.push(file);
      matched = true;
    }
    if (
      /controller|handler|router|route|endpoint|resolver|grpc|proto|dto|request|response|validator|serializer/i.test(
        file
      )
    ) {
      buckets.apiBoundary.push(file);
      matched = true;
    }
    if (/worker|queue|job|consumer|producer|cron|scheduler|async|concurrent|lock|pool|stream/i.test(file)) {
      buckets.concurrencyAndAsync.push(file);
      matched = true;
    }
    if (
      /config|settings|\.env|dockerfile|compose|helm|k8s|terraform|\.github|\.ya?ml$|\.toml$|\.json$|\.xml$/i.test(
        file
      )
    ) {
      buckets.configAndInfra.push(file);
      matched = true;
    }

    if (!matched) {
      buckets.other.push(file);
    }
  }

  const nonTestCodeChanges = changedEntries.filter(
    (e) =>
      !TEST_PATH_REGEX.test(e.path) &&
      !/\.(md|txt|rst|adoc|png|jpg|jpeg|svg|gif)$/i.test(e.path)
  );

  return {
    buckets,
    missingTestAlert: nonTestCodeChanges.length > 0 && buckets.tests.length === 0,
  };
}

/**
 * Summarizes git diff scope, risk buckets, missing test alerts, and bounded patch excerpt.
 * @param {object} options
 */
export function getGitDiffSummary({
  rootDir: rootDirInput = ".",
  baseRef,
  stagedOnly = false,
  includeUntracked = true,
  maxDiffChars = 12000,
} = {}) {
  const rootDir = path.resolve(rootDirInput || ".");
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Directory not found: ${rootDir}`);
  }

  if (baseRef !== undefined && baseRef !== null && String(baseRef).trim() !== "") {
    const trimmedRef = String(baseRef).trim();
    if (trimmedRef.startsWith("-")) {
      throw new Error(`Invalid baseRef (cannot start with '-'): ${trimmedRef}`);
    }
  }

  let repoTopLevel;
  try {
    repoTopLevel = runGit(rootDir, ["rev-parse", "--show-toplevel"]).trim();
  } catch {
    return {
      isGitRepo: false,
      rootDir: toPosix(rootDir),
      message: "Target directory is not a git repository or git is unavailable.",
      changedFiles: [],
      riskBuckets: {},
      missingTestAlert: false,
      diffExcerpt: "",
    };
  }

  let hasHead = false;
  try {
    runGit(rootDir, ["rev-parse", "--verify", "HEAD"]);
    hasHead = true;
  } catch {
    hasHead = false;
  }

  const diffArgsBase = ["diff", "--no-color"];
  let mode;
  let nameStatusArgs;
  let patchArgs;

  if (stagedOnly) {
    mode = "staged";
    nameStatusArgs = [...diffArgsBase, "--cached", "--name-status"];
    patchArgs = [...diffArgsBase, "--cached", "--unified=3"];
  } else if (baseRef && String(baseRef).trim() !== "") {
    const ref = String(baseRef).trim();
    mode = `base:${ref}`;
    nameStatusArgs = [...diffArgsBase, "--name-status", ref];
    patchArgs = [...diffArgsBase, "--unified=3", ref];
  } else if (hasHead) {
    mode = "working-tree-vs-HEAD";
    nameStatusArgs = [...diffArgsBase, "--name-status", "HEAD"];
    patchArgs = [...diffArgsBase, "--unified=3", "HEAD"];
  } else {
    mode = "unborn-staged";
    nameStatusArgs = [...diffArgsBase, "--cached", "--name-status"];
    patchArgs = [...diffArgsBase, "--cached", "--unified=3"];
  }

  const changedEntries = [];
  const seenPaths = new Set();

  try {
    const rawNameStatus = runGit(rootDir, nameStatusArgs);
    for (const line of rawNameStatus.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = line.split("\t");
      const status = parts[0].trim();
      const filePath = toPosix((parts[parts.length - 1] || "").trim());
      if (filePath && !seenPaths.has(filePath)) {
        seenPaths.add(filePath);
        changedEntries.push({ status, path: filePath });
      }
    }
  } catch (err) {
    return {
      isGitRepo: true,
      repoTopLevel: toPosix(repoTopLevel),
      mode,
      error: `Failed to run git diff (${mode}): ${err.message}`,
      changedFiles: [],
      riskBuckets: {},
      missingTestAlert: false,
      diffExcerpt: "",
    };
  }

  if (includeUntracked && !stagedOnly && !baseRef) {
    try {
      const untracked = runGit(rootDir, ["ls-files", "--others", "--exclude-standard"]);
      for (const line of untracked.split(/\r?\n/)) {
        const filePath = toPosix(line.trim());
        if (filePath && !seenPaths.has(filePath)) {
          seenPaths.add(filePath);
          changedEntries.push({ status: "??", path: filePath });
        }
      }
    } catch {
      // ignore untracked listing errors
    }
  }

  let rawDiff = "";
  try {
    rawDiff = runGit(rootDir, patchArgs);
  } catch {
    rawDiff = "";
  }

  const boundedLimit = Math.min(Math.max(Number(maxDiffChars) || 12000, 500), 40000);
  const diffTruncated = rawDiff.length > boundedLimit;
  const diffExcerpt = diffTruncated ? rawDiff.slice(0, boundedLimit) : rawDiff;

  const { buckets, missingTestAlert } = categorizeChangedFiles(changedEntries);

  return {
    isGitRepo: true,
    repoTopLevel: toPosix(repoTopLevel),
    hasHead,
    mode,
    changedCount: changedEntries.length,
    changedFiles: changedEntries,
    riskBuckets: buckets,
    missingTestAlert,
    diffTruncated,
    diffTotalChars: rawDiff.length,
    diffExcerpt,
  };
}

function redactSecret(matchText) {
  if (!matchText) return "[REDACTED]";
  if (matchText.length <= 12) return "***REDACTED***";
  return `${matchText.slice(0, 4)}...${matchText.slice(-3)} [REDACTED]`;
}

const SECURITY_RULES = [
  {
    id: "SEC-001",
    severity: "high",
    confidence: "high",
    category: "secrets",
    title: "Possible hardcoded AWS Access Key ID",
    regex: /\bAKIA[0-9A-Z]{16}\b/g,
    redact: true,
    cwe: "CWE-798",
  },
  {
    id: "SEC-002",
    severity: "high",
    confidence: "high",
    category: "secrets",
    title: "Private key material detected in source",
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
    redact: true,
    cwe: "CWE-321",
  },
  {
    id: "SEC-003",
    severity: "medium",
    confidence: "medium",
    category: "secrets",
    title: "Possible hardcoded secret, password, or token literal",
    regex:
      /\b(?:password|passwd|pwd|secret|api_?key|access_?token|auth_?token|private_?key|jwt_?secret|client_?secret)\b\s*[:=]\s*["'][^"'\s]{8,}["']/gi,
    redact: true,
    cwe: "CWE-798",
  },
  {
    id: "SEC-004",
    severity: "high",
    confidence: "medium",
    category: "secrets",
    title: "Connection string with embedded credentials",
    regex:
      /(?:jdbc:[a-z0-9:]+:\/\/|(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/)[^:\s"']+:[^@\s"']{4,}@/gi,
    redact: true,
    cwe: "CWE-798",
  },
  {
    id: "SEC-005",
    severity: "high",
    confidence: "medium",
    category: "injection",
    title: "Potential SQL/JPQL string concatenation or interpolation",
    regex:
      /(?:createNativeQuery|createQuery|FromSqlRaw|ExecuteSqlRaw|whereRaw|orderByRaw|DB::raw|queryRaw)\s*\(\s*(?:["'`][^"'`]*["'`]\s*(?:\+|\.)|\$["']|fmt\.Sprintf)/gi,
    cwe: "CWE-89",
  },
  {
    id: "SEC-006",
    severity: "high",
    confidence: "medium",
    category: "injection",
    title: "Potential SQL concatenation with fmt.Sprintf or direct SELECT/UPDATE + var",
    regex:
      /fmt\.Sprintf\s*\(\s*["'`](?:SELECT|INSERT|UPDATE|DELETE)\b[^"'`]*%[sv]/gi,
    cwe: "CWE-89",
  },
  {
    id: "SEC-007",
    severity: "high",
    confidence: "high",
    category: "deserialization",
    title: "Unsafe Java deserialization or Jackson polymorphic typing",
    regex:
      /\b(?:ObjectInputStream|XMLDecoder)\b|\.(?:enableDefaultTyping|activateDefaultTyping)\s*\(|new\s+Yaml\s*\(\s*\)/g,
    cwe: "CWE-502",
  },
  {
    id: "SEC-008",
    severity: "high",
    confidence: "high",
    category: "deserialization",
    title: "Unsafe .NET deserialization (BinaryFormatter / NetDataContractSerializer / TypeNameHandling)",
    regex:
      /\b(?:BinaryFormatter|NetDataContractSerializer|SoapFormatter)\b|TypeNameHandling\.(?:All|Auto|Objects|Arrays)/g,
    cwe: "CWE-502",
  },
  {
    id: "SEC-009",
    severity: "high",
    confidence: "medium",
    category: "deserialization",
    title: "PHP unserialize() call (verify allowed_classes=false or prefer JSON)",
    regex: /\bunserialize\s*\(/g,
    cwe: "CWE-502",
  },
  {
    id: "SEC-010",
    severity: "high",
    confidence: "high",
    category: "tls",
    title: "Go TLS certificate verification disabled (InsecureSkipVerify: true)",
    regex: /InsecureSkipVerify\s*:\s*true\b/g,
    cwe: "CWE-295",
  },
  {
    id: "SEC-011",
    severity: "high",
    confidence: "high",
    category: "tls",
    title: ".NET TLS certificate validation bypass",
    regex:
      /ServerCertificateCustomValidationCallback\s*=\s*[^;\n]*=>\s*true\b|DangerousAcceptAnyServerCertificateValidator/g,
    cwe: "CWE-295",
  },
  {
    id: "SEC-012",
    severity: "high",
    confidence: "high",
    category: "tls",
    title: "Java permissive hostname verifier or TrustAll TLS configuration",
    regex: /\b(?:NoopHostnameVerifier|ALLOW_ALL_HOSTNAME_VERIFIER)\b/g,
    cwe: "CWE-295",
  },
  {
    id: "SEC-013",
    severity: "high",
    confidence: "medium",
    category: "command-injection",
    title: "Shell command execution API (verify inputs are constant or array-escaped)",
    regex:
      /(?:Runtime\.getRuntime\(\)\.exec\s*\(|exec\.Command\s*\(\s*["'](?:sh|bash|cmd)["']|UseShellExecute\s*=\s*true|\b(?:shell_exec|passthru)\s*\(|child_process.*\bexec\s*\(|shell\s*=\s*True)/g,
    cwe: "CWE-78",
  },
  {
    id: "SEC-014",
    severity: "medium",
    confidence: "medium",
    category: "crypto",
    title: "Weak hash algorithm (MD5 / SHA-1) usage (verify non-security context)",
    regex:
      /(?:MessageDigest\.getInstance\s*\(\s*["'](?:MD5|SHA-?1)["']|crypto\/(?:md5|sha1)|MD5\.Create\s*\(|SHA1\.Create\s*\(|\b(?:md5|sha1)\s*\()/gi,
    cwe: "CWE-328",
  },
  {
    id: "SEC-015",
    severity: "high",
    confidence: "medium",
    category: "mass-assignment",
    title: "PHP/Laravel mass-assignment risk ($guarded = [] or unvalidated $request->all() write)",
    regex: /\$guarded\s*=\s*\[\s*\]|::(?:create|update|fill)\s*\(\s*\$request->all\s*\(/g,
    cwe: "CWE-915",
  },
  {
    id: "SEC-016",
    severity: "medium",
    confidence: "medium",
    category: "xss",
    title: "Unescaped HTML output / template sink",
    regex: /\{!!\s*[^!]+!!\}|dangerouslySetInnerHTML|\btext\/template\b/g,
    cwe: "CWE-79",
  },
  {
    id: "SEC-017",
    severity: "medium",
    confidence: "medium",
    category: "cors-config",
    title: "Permissive CORS origin wildcard paired with credentials or AllowAnyOrigin",
    regex:
      /AllowAnyOrigin\s*\(\s*\)[\s\S]{0,80}AllowCredentials|allowedOrigins\s*\(\s*["']\*["']\s*\)[\s\S]{0,80}allowCredentials\s*\(\s*true/gi,
    cwe: "CWE-942",
  },
  {
    id: "SEC-018",
    severity: "medium",
    confidence: "medium",
    category: "config",
    title: "Debug mode enabled in environment/config",
    regex: /^\s*APP_DEBUG\s*=\s*true\b/gim,
    cwe: "CWE-489",
  },
  {
    id: "REL-001",
    severity: "medium",
    confidence: "medium",
    category: "reliability-dotnet",
    title: "C# sync-over-async or async void risk",
    regex: /\.GetAwaiter\s*\(\s*\)\.GetResult\s*\(\s*\)|\basync\s+void\s+[A-Za-z_]/g,
    cwe: "CWE-833",
  },
  {
    id: "REL-002",
    severity: "medium",
    confidence: "medium",
    category: "reliability-dotnet",
    title: "Direct new HttpClient() instantiation (prefer IHttpClientFactory)",
    regex: /\bnew\s+HttpClient\s*\(/g,
    cwe: "CWE-400",
  },
  {
    id: "REL-003",
    severity: "medium",
    confidence: "medium",
    category: "reliability-go",
    title: "Go http.Get/Post or &http.Client{} (verify explicit Timeout)",
    regex: /\bhttp\.(?:Get|Post|PostForm|Head)\s*\(|&http\.Client\s*\{\s*\}/g,
    cwe: "CWE-400",
  },
  {
    id: "REL-004",
    severity: "low",
    confidence: "medium",
    category: "reliability-php",
    title: "PHP error suppression operator @ before I/O or deserialization",
    regex: /@(?:fopen|file_get_contents|unlink|unserialize|curl_exec|mysqli_|pg_)\b/g,
    cwe: "CWE-391",
  },
];

function collectFilesToScan(rootDir, { files, diffOnly, baseRef }) {
  if (Array.isArray(files) && files.length > 0) {
    const resolved = [];
    for (const f of files) {
      const safeAbs = resolveInsideRoot(rootDir, f);
      if (fs.existsSync(safeAbs) && fs.statSync(safeAbs).isFile()) {
        resolved.push(safeAbs);
      }
    }
    return { files: resolved, scope: "explicit-files" };
  }

  if (diffOnly) {
    const diff = getGitDiffSummary({ rootDir, baseRef, includeUntracked: true });
    if (!diff.isGitRepo) {
      return { files: [], scope: "diff-only-non-git", message: diff.message };
    }
    const resolved = [];
    for (const entry of diff.changedFiles) {
      if (entry.status.startsWith("D")) continue;
      try {
        const safeAbs = resolveInsideRoot(rootDir, entry.path);
        if (fs.existsSync(safeAbs) && fs.statSync(safeAbs).isFile()) {
          resolved.push(safeAbs);
        }
      } catch {
        // skip out-of-root
      }
    }
    return { files: resolved, scope: `diff:${diff.mode}` };
  }

  return {
    files: walkFilesBounded(rootDir, { maxDepth: 6, maxFiles: 2500 }),
    scope: "workspace-walk",
  };
}

/**
 * Runs deterministic static security & backend reliability triage across a repo or diff.
 * All pattern matches require manual confirmation; secret values are redacted.
 * @param {object} options
 */
export function scanSecuritySmells({
  rootDir: rootDirInput = ".",
  files,
  diffOnly = false,
  baseRef,
  maxFindings = 100,
} = {}) {
  const rootDir = path.resolve(rootDirInput || ".");
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Directory not found: ${rootDir}`);
  }

  const { files: candidateFiles, scope, message } = collectFilesToScan(rootDir, {
    files,
    diffOnly,
    baseRef,
  });

  const cap = Math.min(Math.max(Number(maxFindings) || 100, 1), 500);
  const findings = [];
  let scannedFileCount = 0;
  let truncated = false;

  for (const absFile of candidateFiles) {
    const baseName = path.basename(absFile);
    const ext = path.extname(absFile).toLowerCase();
    if (SKIP_FILE_NAMES.has(baseName) || SKIP_BINARY_EXTS.has(ext) || baseName.endsWith(".min.js")) {
      continue;
    }

    const content = readTextSafe(absFile, MAX_SCAN_FILE_BYTES);
    if (content === null) continue;

    scannedFileCount += 1;
    const relPath = toPosix(path.relative(rootDir, absFile));
    const isTestFile = TEST_PATH_REGEX.test(relPath);
    const lines = content.split(/\r?\n/);

    for (const rule of SECURITY_RULES) {
      if (findings.length >= cap) {
        truncated = true;
        break;
      }

      rule.regex.lastIndex = 0;
      let match;
      while ((match = rule.regex.exec(content)) !== null) {
        if (findings.length >= cap) {
          truncated = true;
          break;
        }
        const offset = match.index;
        const lineNumber = content.slice(0, offset).split(/\r?\n/).length;
        let lineText = (lines[lineNumber - 1] || "").trim();

        if (rule.redact) {
          lineText = lineText.replace(match[0], redactSecret(match[0]));
        }
        if (lineText.length > 200) {
          lineText = `${lineText.slice(0, 197)}...`;
        }

        findings.push({
          ruleId: rule.id,
          severity: isTestFile && rule.severity === "high" ? "low" : rule.severity,
          confidence: rule.confidence,
          category: rule.category,
          cwe: rule.cwe,
          title: rule.title,
          file: relPath,
          line: lineNumber,
          isTestFile,
          snippet: lineText,
        });

        if (match[0].length === 0) {
          rule.regex.lastIndex += 1;
        }
      }
      if (truncated) break;
    }
    if (truncated) break;
  }

  const bySeverity = { high: 0, medium: 0, low: 0 };
  for (const f of findings) {
    bySeverity[f.severity] = (bySeverity[f.severity] || 0) + 1;
  }

  return {
    rootDir: toPosix(rootDir),
    scope,
    ...(message ? { message } : {}),
    scannedFileCount,
    totalFindings: findings.length,
    truncated,
    bySeverity,
    triageNote:
      "Static pattern triage only. Manually inspect surrounding source-to-sink context to confirm real vulnerabilities and dismiss false positives.",
    findings,
  };
}
