/**
 * Zero-dependency architectural analyzer for `dev-architect`:
 * - `mapArchitectureOverview`: bounded directory structure, roles, entrypoints, contract/schema artifacts
 * - `extractApiEndpoints`: multi-stack HTTP route, message listener, and scheduled job extraction
 * - `analyzeModuleDependencies`: directed module dependency graph, fan-in/fan-out, and cycle detection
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

const TEST_PATH_REGEX =
  /(^|[\\/])(tests?|specs?|__tests__|test-fixtures)([\\/]|$)|(\.test\.|\.spec\.|Test\.java$|Tests\.cs$|_test\.go$|Test\.php$)/i;

const CONTAINER_DIRS = new Set([
  "src",
  "app",
  "internal",
  "cmd",
  "pkg",
  "lib",
  "modules",
  "services",
  "plugins",
]);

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

    entries.sort((a, b) => a.name.localeCompare(b.name));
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

function inferDirectoryRole(dirRelPath) {
  const name = dirRelPath.toLowerCase();
  if (/(^|\/)(tests?|specs?|__tests__|e2e)(\/|$)/.test(name)) return "tests";
  if (/(^|\/)(docs?|adr|rfcs?)(\/|$)/.test(name)) return "docs";
  if (/(^|\/)(controllers?|routes?|routers?|endpoints?|handlers?|api|http|grpc|web)(\/|$)/.test(name)) {
    return "api-web";
  }
  if (/(^|\/)(domain|core|entities|model|models|services?|usecases?|application)(\/|$)/.test(name)) {
    return "domain-core";
  }
  if (/(^|\/)(repositories?|persistence|infra|infrastructure|db|database|migrations?|prisma|dal)(\/|$)/.test(name)) {
    return "persistence-data";
  }
  if (/(^|\/)(workers?|queues?|jobs?|consumers?|listeners?|events?|messaging|cron)(\/|$)/.test(name)) {
    return "messaging-workers";
  }
  if (/(^|\/)(docker|k8s|helm|terraform|deploy|\.github|ci|scripts)(\/|$)/.test(name)) {
    return "infra-deploy";
  }
  if (/(^|\/)(config|settings|env)(\/|$)/.test(name)) return "config";
  if (/(^|\/)(shared|common|utils?|helpers?|pkg|lib)(\/|$)/.test(name)) return "shared";
  return "general";
}

function isRuntimeEntrypoint(relPath, absFile) {
  const posix = toPosix(relPath);
  const base = path.basename(posix);
  if (
    /^(Program|Startup)\.cs$/i.test(base) ||
    /Application\.(java|kt)$/.test(base) ||
    /(^|\/)cmd\/[^/]+\/main\.go$/.test(posix) ||
    posix === "main.go" ||
    /(^|\/)routes\/[^/]+\.php$/.test(posix) ||
    /(^|\/)public\/index\.php$/.test(posix) ||
    /(^|\/)src\/(main|index|server|app)\.(ts|tsx|js|mjs)$/.test(posix) ||
    /(^|\/)(app|main|manage|wsgi|asgi)\.py$/.test(posix)
  ) {
    return true;
  }
  if ((base.endsWith(".java") || base.endsWith(".kt")) && absFile) {
    const content = readTextSafe(absFile, 32 * 1024);
    if (content && /@SpringBootApplication\b/.test(content)) {
      return true;
    }
  }
  return false;
}

/**
 * Maps repository directory structure, inferred architectural roles, entrypoints,
 * and contract/schema artifacts.
 */
export function mapArchitectureOverview({ rootDir: rootDirInput = ".", maxDepth = 3 } = {}) {
  const rootDir = path.resolve(rootDirInput || ".");
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Directory not found: ${rootDir}`);
  }

  const walkDepth = Math.max(12, Math.min(Number(maxDepth) || 3, 16));
  const files = walkFilesBounded(rootDir, { maxDepth: walkDepth, maxFiles: 3000 });
  const relFiles = files.map((f) => toPosix(path.relative(rootDir, f)));

  const dirCounts = new Map();
  const allDirSegmentsLower = new Set();
  const manifestDirs = new Set();
  const entrypoints = [];
  const contractArtifacts = [];

  for (let idx = 0; idx < relFiles.length; idx += 1) {
    const rel = relFiles[idx];
    const abs = files[idx];
    const parts = rel.split("/");
    if (parts.length > 1) {
      const top = parts[0];
      dirCounts.set(top, (dirCounts.get(top) || 0) + 1);

      if (CONTAINER_DIRS.has(top.toLowerCase()) && parts.length > 2) {
        const sub = `${parts[0]}/${parts[1]}`;
        dirCounts.set(sub, (dirCounts.get(sub) || 0) + 1);
      } else if (parts.length > 2) {
        const sub = `${parts[0]}/${parts[1]}`;
        dirCounts.set(sub, (dirCounts.get(sub) || 0) + 1);
      }

      for (const seg of parts.slice(0, -1)) {
        allDirSegmentsLower.add(seg.toLowerCase());
      }

      if (
        /^(pom\.xml|build\.gradle(\.kts)?|package\.json|go\.mod|composer\.json|Cargo\.toml|pyproject\.toml)$/i.test(
          parts[parts.length - 1]
        ) ||
        /\.csproj$/i.test(parts[parts.length - 1])
      ) {
        manifestDirs.add(parts[0]);
      }
    }

    if (isRuntimeEntrypoint(rel, abs)) {
      entrypoints.push(rel);
    }

    if (
      /(^|\/)(openapi|swagger)[^/]*\.(ya?ml|json)$/i.test(rel) ||
      /\.(proto|graphql|gql)$/i.test(rel) ||
      /(^|\/)schema\.prisma$/i.test(rel) ||
      /(^|\/)(migrations?|flyway|liquibase)\//i.test(rel) ||
      /\.sql$/i.test(rel) ||
      /(^|\/)(Dockerfile[^/]*|docker-compose[^/]*\.ya?ml)$/i.test(rel)
    ) {
      contractArtifacts.push(rel);
    }
  }

  const directories = [...dirCounts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dirPath, fileCount]) => ({
      path: dirPath,
      fileCount,
      role: inferDirectoryRole(dirPath),
    }));

  const rolesPresent = new Set(directories.map((d) => d.role));
  const styleHints = [];

  if (manifestDirs.size >= 2) {
    styleHints.push("monorepo");
  }
  if (
    allDirSegmentsLower.has("domain") &&
    (allDirSegmentsLower.has("infrastructure") ||
      allDirSegmentsLower.has("adapter") ||
      allDirSegmentsLower.has("adapters") ||
      allDirSegmentsLower.has("application"))
  ) {
    styleHints.push("clean-hexagonal");
  }
  if (
    (allDirSegmentsLower.has("controllers") || allDirSegmentsLower.has("controller")) &&
    (allDirSegmentsLower.has("services") ||
      allDirSegmentsLower.has("service") ||
      allDirSegmentsLower.has("repositories") ||
      allDirSegmentsLower.has("repository"))
  ) {
    styleHints.push("layered");
  }
  if (allDirSegmentsLower.has("modules") || allDirSegmentsLower.has("plugins")) {
    styleHints.push("modular-monolith");
  }
  if (allDirSegmentsLower.has("cmd") && allDirSegmentsLower.has("internal")) {
    styleHints.push("go-standard-layout");
  }
  if (
    allDirSegmentsLower.has("services") &&
    directories.filter((d) => d.path.startsWith("services/")).length >= 2
  ) {
    styleHints.push("multi-service");
  }
  if (styleHints.length === 0 && rolesPresent.size > 0) {
    styleHints.push("custom-or-flat");
  }

  return {
    rootDir: toPosix(rootDir),
    scannedFilesCount: relFiles.length,
    directories: directories.slice(0, 80),
    entrypoints: entrypoints.slice(0, 30),
    contractArtifacts: contractArtifacts.slice(0, 50),
    styleHints,
  };
}

function joinRoutePaths(prefix, sub) {
  const cleanPrefix = String(prefix || "").trim().replace(/\/+$/, "");
  const cleanSub = String(sub || "").trim().replace(/^\/+/, "");
  if (!cleanPrefix && !cleanSub) return "/";
  if (!cleanPrefix) return cleanSub.startsWith("/") ? cleanSub : `/${cleanSub}`;
  if (!cleanSub) return cleanPrefix.startsWith("/") ? cleanPrefix : `/${cleanPrefix}`;
  const combined = `${cleanPrefix}/${cleanSub}`;
  return combined.startsWith("/") ? combined : `/${combined}`;
}

function lineNumberAt(content, index) {
  return content.slice(0, index).split(/\r?\n/).length;
}

function collectJavaStringConstants(files, rootDir) {
  const constants = new Map();
  for (const absFile of files) {
    const ext = path.extname(absFile).toLowerCase();
    if (ext !== ".java" && ext !== ".kt") continue;
    const rel = toPosix(path.relative(rootDir, absFile));
    if (TEST_PATH_REGEX.test(rel)) continue;
    const content = readTextSafe(absFile);
    if (!content) continue;

    const clsMatch = content.match(/\b(?:class|interface|object)\s+([A-Za-z0-9_]+)/);
    const className = clsMatch ? clsMatch[1] : path.basename(absFile, ext);

    const constRe =
      /(?:static\s+final\s+String|const\s+val)\s+([A-Za-z0-9_]+)\s*(?::\s*String\s*)?=\s*["']([^"']+)["']/g;
    let m;
    while ((m = constRe.exec(content)) !== null) {
      constants.set(`${className}.${m[1]}`, m[2]);
      if (!constants.has(m[1])) {
        constants.set(m[1], m[2]);
      }
    }
  }
  return constants;
}

function resolveJavaRouteExpr(expr, constants) {
  const raw = String(expr || "").trim();
  if (!raw) return "";

  const literalMatch = raw.match(/(?:^|[=(,\s])["']([^"']*)["']/);
  if (literalMatch) {
    return literalMatch[1];
  }

  const valueExprMatch = raw.match(/(?:(?:value|path)\s*=\s*)?([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)?)/);
  if (valueExprMatch) {
    const sym = valueExprMatch[1];
    if (sym === "RequestMethod" || sym === "produces" || sym === "consumes") {
      return "";
    }
    if (constants.has(sym)) {
      return constants.get(sym);
    }
    return `{${sym}}`;
  }

  return "";
}

/**
 * Extracts HTTP endpoints, message listeners, and scheduled jobs across Java, C#, Go, PHP, Node/TS, and Python.
 */
export function extractApiEndpoints({ rootDir: rootDirInput = ".", maxEndpoints = 200 } = {}) {
  const rootDir = path.resolve(rootDirInput || ".");
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Directory not found: ${rootDir}`);
  }

  const cap = Math.min(Math.max(Number(maxEndpoints) || 200, 1), 1000);
  const files = walkFilesBounded(rootDir, { maxDepth: 12, maxFiles: 3000 });
  const javaConstants = collectJavaStringConstants(files, rootDir);
  const endpoints = [];
  const byFramework = {};
  let scannedFilesCount = 0;
  let truncated = false;

  const pushEndpoint = (ep) => {
    if (endpoints.length >= cap) {
      truncated = true;
      return false;
    }
    endpoints.push(ep);
    byFramework[ep.framework] = (byFramework[ep.framework] || 0) + 1;
    return true;
  };

  for (const absFile of files) {
    if (truncated) break;
    const ext = path.extname(absFile).toLowerCase();
    if (!SOURCE_EXTS.has(ext)) continue;

    const rel = toPosix(path.relative(rootDir, absFile));
    if (TEST_PATH_REGEX.test(rel)) continue;

    const content = readTextSafe(absFile);
    if (!content) continue;
    scannedFilesCount += 1;

    // --- Java / Kotlin (Spring / JAX-RS / Kafka / Rabbit) ---
    if (ext === ".java" || ext === ".kt") {
      const classDeclMatch = content.match(/\b(?:public|internal|open|final|abstract|\s)*(?:class|interface)\s+[A-Za-z0-9_]+/);
      const preamble = classDeclMatch ? content.slice(0, classDeclMatch.index) : "";
      const classMappingMatch = preamble.match(/@(?:RequestMapping|Path)\s*\(([^)]*)\)/);
      const prefix = classMappingMatch ? resolveJavaRouteExpr(classMappingMatch[1], javaConstants) : "";
      const classMappingIndex = classMappingMatch ? classMappingMatch.index : -1;

      const springMappingRe =
        /@(Get|Post|Put|Patch|Delete|Request)Mapping(?:\s*\(([^)]*)\))?/g;
      let m;
      while ((m = springMappingRe.exec(content)) !== null) {
        const line = lineNumberAt(content, m.index);
        if (classMappingIndex !== -1 && m.index === classMappingIndex) continue;
        const rawMethod = m[1].toUpperCase();
        let httpMethod = rawMethod === "REQUEST" ? "ANY" : rawMethod;
        if (rawMethod === "REQUEST" && m[2]) {
          const methodHint = m[2].match(/RequestMethod\.(GET|POST|PUT|PATCH|DELETE)/i);
          if (methodHint) httpMethod = methodHint[1].toUpperCase();
        }
        const subPath = m[2] ? resolveJavaRouteExpr(m[2], javaConstants) : "";
        if (!pushEndpoint({
          kind: "http",
          framework: "spring",
          method: httpMethod,
          path: joinRoutePaths(prefix, subPath),
          file: rel,
          line,
        })) break;
      }

      const asyncJavaRe = /@(KafkaListener|RabbitListener|Scheduled)\s*\(([^)]*)\)/g;
      while (!truncated && (m = asyncJavaRe.exec(content)) !== null) {
        const ann = m[1];
        const target =
          m[2].match(/(?:topics|queues|cron|fixedRate|fixedDelay)\s*=\s*["']?([^"',}\]]+)/)?.[1] ||
          m[2].trim().slice(0, 60);
        pushEndpoint({
          kind: ann === "Scheduled" ? "scheduled" : "message-listener",
          framework: "spring",
          method: ann,
          path: target || ann,
          file: rel,
          line: lineNumberAt(content, m.index),
        });
      }
      continue;
    }

    // --- C# / ASP.NET Core ---
    if (ext === ".cs") {
      const routeMatch = content.match(/\[Route\(\s*["']([^"']+)["']\s*\)\]/);
      const classPrefix = routeMatch ? routeMatch[1] : "";

      const csAttrRe = /\[Http(Get|Post|Put|Patch|Delete)(?:\(\s*["']([^"']*)["']\s*\))?\]/g;
      let m;
      while ((m = csAttrRe.exec(content)) !== null) {
        if (!pushEndpoint({
          kind: "http",
          framework: "aspnet-core",
          method: m[1].toUpperCase(),
          path: joinRoutePaths(classPrefix, m[2] || ""),
          file: rel,
          line: lineNumberAt(content, m.index),
        })) break;
      }

      const minimalApiRe = /\.Map(Get|Post|Put|Patch|Delete)\s*\(\s*["']([^"']+)["']/g;
      while (!truncated && (m = minimalApiRe.exec(content)) !== null) {
        pushEndpoint({
          kind: "http",
          framework: "aspnet-minimal-api",
          method: m[1].toUpperCase(),
          path: joinRoutePaths("", m[2]),
          file: rel,
          line: lineNumberAt(content, m.index),
        });
      }
      continue;
    }

    // --- Go (Gin / Echo / Fiber / Chi / net/http) ---
    if (ext === ".go") {
      const goRouteRe =
        /\b[A-Za-z_][A-Za-z0-9_]*\.(GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete|HandleFunc|Handle)\s*\(\s*["'`]([^"'`]+)["'`]/g;
      let m;
      while ((m = goRouteRe.exec(content)) !== null) {
        const raw = m[1].toUpperCase();
        const method = raw === "HANDLEFUNC" || raw === "HANDLE" ? "ANY" : raw;
        if (!pushEndpoint({
          kind: "http",
          framework: "go-http",
          method,
          path: joinRoutePaths("", m[2]),
          file: rel,
          line: lineNumberAt(content, m.index),
        })) break;
      }
      continue;
    }

    // --- PHP (Laravel / Symfony) ---
    if (ext === ".php") {
      const laravelRe =
        /Route::(get|post|put|patch|delete|any)\s*\(\s*["']([^"']+)["']/gi;
      let m;
      while ((m = laravelRe.exec(content)) !== null) {
        if (!pushEndpoint({
          kind: "http",
          framework: "laravel",
          method: m[1].toUpperCase(),
          path: joinRoutePaths("", m[2]),
          file: rel,
          line: lineNumberAt(content, m.index),
        })) break;
      }

      const symfonyRe =
        /#\[Route\s*\(\s*["']([^"']+)["'](?:[^)]*methods\s*:\s*\[([^\]]+)\])?/g;
      while (!truncated && (m = symfonyRe.exec(content)) !== null) {
        const methods = m[2]
          ? m[2].replace(/["'\s]/g, "").toUpperCase()
          : "ANY";
        pushEndpoint({
          kind: "http",
          framework: "symfony",
          method: methods,
          path: joinRoutePaths("", m[1]),
          file: rel,
          line: lineNumberAt(content, m.index),
        });
      }
      continue;
    }

    // --- Node / TS (Express / Fastify / NestJS) ---
    if (ext === ".ts" || ext === ".tsx" || ext === ".js" || ext === ".mjs" || ext === ".cjs") {
      const nestController = content.match(/@Controller\s*\(\s*["']([^"']*)["']\s*\)/);
      const nestPrefix = nestController ? nestController[1] : "";
      const nestRouteRe = /@(Get|Post|Put|Patch|Delete)\s*\(\s*(?:["']([^"']*)["'])?\s*\)/g;
      let m;
      while ((m = nestRouteRe.exec(content)) !== null) {
        if (!pushEndpoint({
          kind: "http",
          framework: "nestjs",
          method: m[1].toUpperCase(),
          path: joinRoutePaths(nestPrefix, m[2] || ""),
          file: rel,
          line: lineNumberAt(content, m.index),
        })) break;
      }

      const expressRe =
        /\b(?:app|router|fastify|server)\.(get|post|put|patch|delete)\s*\(\s*["'`]([^"'`]+)["'`]/gi;
      while (!truncated && (m = expressRe.exec(content)) !== null) {
        pushEndpoint({
          kind: "http",
          framework: "express-fastify",
          method: m[1].toUpperCase(),
          path: joinRoutePaths("", m[2]),
          file: rel,
          line: lineNumberAt(content, m.index),
        });
      }
      continue;
    }

    // --- Python (FastAPI / Flask) ---
    if (ext === ".py") {
      const pyRouteRe =
        /@(?:app|router|bp|blueprint)\.(get|post|put|patch|delete|route)\s*\(\s*["']([^"']+)["']/gi;
      let m;
      while ((m = pyRouteRe.exec(content)) !== null) {
        const raw = m[1].toUpperCase();
        if (!pushEndpoint({
          kind: "http",
          framework: "python-web",
          method: raw === "ROUTE" ? "ANY" : raw,
          path: joinRoutePaths("", m[2]),
          file: rel,
          line: lineNumberAt(content, m.index),
        })) break;
      }
    }
  }

  return {
    rootDir: toPosix(rootDir),
    scannedFilesCount,
    totalEndpoints: endpoints.length,
    truncated,
    byFramework,
    endpoints,
  };
}

function inferFolderModule(relPath) {
  const parts = toPosix(relPath).split("/");
  if (parts.length <= 1) return "(root)";
  if (CONTAINER_DIRS.has(parts[0].toLowerCase()) && parts.length >= 3) {
    return parts[1];
  }
  return parts[0];
}

function longestCommonDotPrefix(namespaces) {
  if (namespaces.length === 0) return [];
  const splitList = namespaces.map((ns) => ns.split(".").filter(Boolean));
  let common = splitList[0];
  for (let i = 1; i < splitList.length; i += 1) {
    const cur = splitList[i];
    let j = 0;
    while (j < common.length && j < cur.length && common[j] === cur[j]) {
      j += 1;
    }
    common = common.slice(0, j);
    if (common.length === 0) break;
  }
  const minLen = Math.min(...splitList.map((s) => s.length));
  if (common.length >= minLen && common.length > 0) {
    common = common.slice(0, minLen - 1);
  }
  return common;
}

function resolveJsRelativeTarget(fromAbsFile, spec, knownFilesSet) {
  const base = path.resolve(path.dirname(fromAbsFile), spec);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.mjs`,
    `${base}.cjs`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
    path.join(base, "index.js"),
    path.join(base, "index.mjs"),
  ];
  for (const c of candidates) {
    const norm = toPosix(path.normalize(c));
    if (knownFilesSet.has(norm)) return norm;
  }
  return null;
}

function detectUniqueCycles(modules, adjacency) {
  const uniqueByKey = new Map();
  const state = new Map(); // 0/undefined = unvisited, 1 = visiting, 2 = done
  const stack = [];

  const canonicalizeCycle = (cycleNodes) => {
    // cycleNodes is [a, b, ..., a] -> rotate ring [a, b, ...] to smallest lexicographic node
    const ring = cycleNodes.slice(0, -1);
    let minIdx = 0;
    for (let i = 1; i < ring.length; i += 1) {
      if (ring[i].localeCompare(ring[minIdx]) < 0) {
        minIdx = i;
      }
    }
    const rotated = [...ring.slice(minIdx), ...ring.slice(0, minIdx)];
    rotated.push(rotated[0]);
    return rotated;
  };

  const dfs = (node) => {
    state.set(node, 1);
    stack.push(node);

    const neighbors = [...(adjacency.get(node) || [])].sort();
    for (const next of neighbors) {
      const nextState = state.get(next) || 0;
      if (nextState === 1) {
        const idx = stack.indexOf(next);
        if (idx !== -1) {
          const rawCycle = [...stack.slice(idx), next];
          const canon = canonicalizeCycle(rawCycle);
          const key = canon.join("->");
          if (!uniqueByKey.has(key)) {
            uniqueByKey.set(key, canon);
          }
        }
      } else if (nextState === 0) {
        dfs(next);
      }
    }

    stack.pop();
    state.set(node, 2);
  };

  for (const mod of [...modules].sort()) {
    if ((state.get(mod) || 0) === 0) {
      dfs(mod);
    }
  }

  return [...uniqueByKey.values()];
}

/**
 * Builds a directed module dependency graph, detects circular dependencies,
 * and ranks coupling hotspots (fan-in / fan-out).
 */
export function analyzeModuleDependencies({ rootDir: rootDirInput = ".", maxFiles = 1000 } = {}) {
  const rootDir = path.resolve(rootDirInput || ".");
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Directory not found: ${rootDir}`);
  }

  const cap = Math.min(Math.max(Number(maxFiles) || 1000, 1), 2500);
  const walked = walkFilesBounded(rootDir, { maxDepth: 12, maxFiles: cap * 2 });
  const records = [];
  const knownFilesSet = new Set();

  for (const absFile of walked) {
    if (records.length >= cap) break;
    const ext = path.extname(absFile).toLowerCase();
    if (!SOURCE_EXTS.has(ext)) continue;

    const rel = toPosix(path.relative(rootDir, absFile));
    if (TEST_PATH_REGEX.test(rel)) continue;

    const content = readTextSafe(absFile);
    if (content === null) continue;

    const normAbs = toPosix(path.normalize(absFile));
    knownFilesSet.add(normAbs);
    records.push({
      absFile: normAbs,
      relPath: rel,
      ext,
      content,
      module: inferFolderModule(rel),
    });
  }

  // Refine Java packages -> base prefix
  const javaRecs = records.filter((r) => r.ext === ".java" || r.ext === ".kt");
  const javaPkgs = [];
  for (const r of javaRecs) {
    const pkgMatch = r.content.match(/^\s*package\s+([A-Za-z0-9_.]+)\s*;/m);
    if (pkgMatch) {
      r.javaPkg = pkgMatch[1];
      javaPkgs.push(pkgMatch[1]);
    }
  }
  const javaBaseParts = longestCommonDotPrefix(javaPkgs);
  const javaBasePrefix = javaBaseParts.join(".");
  if (javaBaseParts.length > 0) {
    for (const r of javaRecs) {
      if (r.javaPkg) {
        const parts = r.javaPkg.split(".");
        if (parts.length > javaBaseParts.length) {
          r.module = parts[javaBaseParts.length];
        }
      }
    }
  }

  // Refine C# namespaces -> base prefix
  const csRecs = records.filter((r) => r.ext === ".cs");
  const csNamespaces = [];
  for (const r of csRecs) {
    const nsMatch = r.content.match(/^\s*namespace\s+([A-Za-z0-9_.]+)\s*[;{]/m);
    if (nsMatch) {
      r.csNs = nsMatch[1];
      csNamespaces.push(nsMatch[1]);
    }
  }
  const csBaseParts = longestCommonDotPrefix(csNamespaces);
  const csBasePrefix = csBaseParts.join(".");
  if (csBaseParts.length > 0) {
    for (const r of csRecs) {
      if (r.csNs) {
        const parts = r.csNs.split(".");
        if (parts.length > csBaseParts.length) {
          r.module = parts[csBaseParts.length];
        }
      }
    }
  }

  // Refine PHP namespaces
  const phpRecs = records.filter((r) => r.ext === ".php");
  const phpNamespaces = [];
  for (const r of phpRecs) {
    const nsMatch = r.content.match(/^\s*namespace\s+([A-Za-z0-9_\\]+)\s*;/m);
    if (nsMatch) {
      r.phpNs = nsMatch[1].replace(/\\/g, ".");
      phpNamespaces.push(r.phpNs);
    }
  }
  const phpBaseParts = longestCommonDotPrefix(phpNamespaces);
  const phpBasePrefix = phpBaseParts.join(".");
  if (phpBaseParts.length > 0) {
    for (const r of phpRecs) {
      if (r.phpNs) {
        const parts = r.phpNs.split(".");
        if (parts.length > phpBaseParts.length) {
          r.module = parts[phpBaseParts.length];
        }
      }
    }
  }

  // Read Go module path if go.mod exists
  let goModuleName = null;
  const goModPath = path.join(rootDir, "go.mod");
  if (fs.existsSync(goModPath)) {
    const goModContent = readTextSafe(goModPath) || "";
    const modMatch = goModContent.match(/^\s*module\s+([^\s]+)/m);
    if (modMatch) goModuleName = modMatch[1].trim();
  }

  const fileModuleMap = new Map(records.map((r) => [r.absFile, r.module]));
  const modulesSet = new Set(records.map((r) => r.module));
  const adjacency = new Map();
  const addEdge = (fromMod, toMod) => {
    if (!fromMod || !toMod || fromMod === toMod || !modulesSet.has(toMod)) return;
    if (!adjacency.has(fromMod)) adjacency.set(fromMod, new Set());
    adjacency.get(fromMod).add(toMod);
  };

  for (const r of records) {
    // JS / TS relative imports
    if (r.ext === ".js" || r.ext === ".mjs" || r.ext === ".cjs" || r.ext === ".ts" || r.ext === ".tsx") {
      const importRe = /(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["'](\.[^"']+)["']|require\s*\(\s*["'](\.[^"']+)["']\s*\)/g;
      let m;
      while ((m = importRe.exec(r.content)) !== null) {
        const spec = m[1] || m[2];
        const targetAbs = resolveJsRelativeTarget(r.absFile, spec, knownFilesSet);
        if (targetAbs) {
          addEdge(r.module, fileModuleMap.get(targetAbs));
        }
      }
    }

    // Java / Kotlin package imports
    if ((r.ext === ".java" || r.ext === ".kt") && javaBasePrefix) {
      const escapedPrefix = javaBasePrefix.replace(/\./g, "\\.");
      const javaImportRe = new RegExp(`^\\s*import\\s+(?:static\\s+)?${escapedPrefix}\\.([A-Za-z0-9_]+)`, "gm");
      let m;
      while ((m = javaImportRe.exec(r.content)) !== null) {
        addEdge(r.module, m[1]);
      }
    }

    // C# using statements
    if (r.ext === ".cs" && csBasePrefix) {
      const escapedPrefix = csBasePrefix.replace(/\./g, "\\.");
      const csUsingRe = new RegExp(`^\\s*using\\s+${escapedPrefix}\\.([A-Za-z0-9_]+)`, "gm");
      let m;
      while ((m = csUsingRe.exec(r.content)) !== null) {
        addEdge(r.module, m[1]);
      }
    }

    // PHP use statements
    if (r.ext === ".php" && phpBasePrefix) {
      const escapedPrefix = phpBasePrefix.replace(/\./g, "\\\\");
      const phpUseRe = new RegExp(`^\\s*use\\s+${escapedPrefix}\\\\([A-Za-z0-9_]+)`, "gm");
      let m;
      while ((m = phpUseRe.exec(r.content)) !== null) {
        addEdge(r.module, m[1]);
      }
    }

    // Go internal imports
    if (r.ext === ".go" && goModuleName) {
      const escapedMod = goModuleName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const goImportRe = new RegExp(`["']${escapedMod}/([^"']+)["']`, "g");
      let m;
      while ((m = goImportRe.exec(r.content)) !== null) {
        const sub = m[1];
        const targetMod = inferFolderModule(`${sub}/dummy.go`);
        addEdge(r.module, targetMod);
      }
    }

    // Python internal imports
    if (r.ext === ".py") {
      const pyImportRe = /^\s*(?:from|import)\s+([A-Za-z0-9_]+)/gm;
      let m;
      while ((m = pyImportRe.exec(r.content)) !== null) {
        if (modulesSet.has(m[1])) {
          addEdge(r.module, m[1]);
        }
      }
    }
  }

  const edges = [];
  const fanOut = new Map();
  const fanIn = new Map();
  for (const mod of modulesSet) {
    fanOut.set(mod, 0);
    fanIn.set(mod, 0);
  }

  for (const [from, tos] of [...adjacency.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    for (const to of [...tos].sort()) {
      edges.push({ from, to });
      fanOut.set(from, (fanOut.get(from) || 0) + 1);
      fanIn.set(to, (fanIn.get(to) || 0) + 1);
    }
  }

  const circularDependencies = detectUniqueCycles(modulesSet, adjacency);

  const moduleMetrics = [...modulesSet]
    .sort()
    .map((name) => ({
      name,
      fanIn: fanIn.get(name) || 0,
      fanOut: fanOut.get(name) || 0,
    }));

  const highestFanIn = [...moduleMetrics]
    .filter((m) => m.fanIn > 0)
    .sort((a, b) => b.fanIn - a.fanIn || a.name.localeCompare(b.name))
    .slice(0, 5);

  const highestFanOut = [...moduleMetrics]
    .filter((m) => m.fanOut > 0)
    .sort((a, b) => b.fanOut - a.fanOut || a.name.localeCompare(b.name))
    .slice(0, 5);

  return {
    rootDir: toPosix(rootDir),
    scannedFilesCount: records.length,
    moduleCount: moduleMetrics.length,
    modules: moduleMetrics,
    edgeCount: edges.length,
    edges,
    circularDependencies,
    couplingHotspots: {
      highestFanIn,
      highestFanOut,
    },
  };
}
