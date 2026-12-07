/**
 * Antigravity PostToolUse hook for `edit_file|write_file`.
 * Performs fast deterministic formatting hygiene (trailing whitespace + single
 * trailing newline) and invokes native local formatters (`gofmt`, local `prettier`,
 * `ruff format`) when available. Errors are logged to stderr; stdout always emits `{}`.
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const HYGIENE_EXTS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".json",
  ".css",
  ".scss",
  ".html",
  ".java",
  ".kt",
  ".cs",
  ".go",
  ".php",
  ".py",
  ".sql",
  ".yml",
  ".yaml",
  ".toml",
  ".xml",
]);

const PRETTIER_EXTS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".json",
  ".css",
  ".scss",
  ".html",
]);

const MAX_FILE_BYTES = 512 * 1024;

function isInsideWorkspace(filePath, workspacePaths, cwd) {
  const roots = [
    ...(Array.isArray(workspacePaths) ? workspacePaths : []),
    ...(cwd ? [cwd] : []),
  ]
    .filter(Boolean)
    .map((r) => {
      try {
        return fs.realpathSync(path.resolve(r));
      } catch {
        return path.resolve(r);
      }
    });

  if (roots.length === 0) return false;

  let resolvedFile;
  try {
    resolvedFile = fs.realpathSync(path.resolve(filePath));
  } catch {
    return false;
  }

  return roots.some((root) => {
    const rel = path.relative(root, resolvedFile);
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
  });
}

function findWorkspaceRoot(filePath, workspacePaths, cwd) {
  const candidates = [
    ...(Array.isArray(workspacePaths) ? workspacePaths : []),
    ...(cwd ? [cwd] : []),
  ].filter(Boolean);

  for (const root of candidates) {
    const absRoot = path.resolve(root);
    const rel = path.relative(absRoot, path.resolve(filePath));
    if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
      return absRoot;
    }
  }
  return cwd ? path.resolve(cwd) : path.dirname(path.resolve(filePath));
}

function applyWhitespaceHygiene(filePath) {
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return false;

  const buf = fs.readFileSync(filePath);
  if (buf.includes(0)) return false;

  const raw = buf.toString("utf8");
  if (!raw) return false;

  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/).map((line) => line.replace(/[ \t]+$/, ""));
  while (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  const normalized = lines.length > 0 ? `${lines.join(eol)}${eol}` : "";

  if (normalized !== raw) {
    fs.writeFileSync(filePath, normalized, "utf8");
    return true;
  }
  return false;
}

function findNearestLocalPrettier(filePath, workspaceRoot) {
  const binName = process.platform === "win32" ? "prettier.cmd" : "prettier";
  const absRoot = path.resolve(workspaceRoot);
  let cur = path.dirname(path.resolve(filePath));

  while (true) {
    const candidate = path.join(cur, "node_modules", ".bin", binName);
    if (fs.existsSync(candidate)) {
      return { bin: candidate, pkgRoot: cur };
    }
    if (cur === absRoot) break;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    const rel = path.relative(absRoot, parent);
    if (rel.startsWith("..") || path.isAbsolute(rel)) break;
    cur = parent;
  }
  return null;
}

function runOptionalFormatter(filePath, ext, workspaceRoot) {
  try {
    if (ext === ".go") {
      execFileSync("gofmt", ["-w", filePath], { stdio: "pipe", timeout: 5000 });
      return;
    }
    if (ext === ".py") {
      execFileSync("ruff", ["format", "--quiet", filePath], { stdio: "pipe", timeout: 5000 });
      return;
    }
    if (PRETTIER_EXTS.has(ext)) {
      const localPrettier = findNearestLocalPrettier(filePath, workspaceRoot);
      if (localPrettier) {
        if (process.platform === "win32" && localPrettier.bin.toLowerCase().endsWith(".cmd")) {
          execFileSync(
            "cmd.exe",
            ["/c", localPrettier.bin, "--write", "--log-level", "silent", filePath],
            { cwd: localPrettier.pkgRoot, stdio: "pipe", timeout: 5000 }
          );
        } else {
          execFileSync(localPrettier.bin, ["--write", "--log-level", "silent", filePath], {
            cwd: localPrettier.pkgRoot,
            stdio: "pipe",
            timeout: 5000,
          });
        }
      }
    }
  } catch (err) {
    if (err?.code !== "ENOENT") {
      process.stderr.write(
        `[post-edit-format] Optional formatter skipped for ${path.basename(filePath)}: ${err?.message || String(err)}\n`
      );
    }
  }
}

function main() {
  let raw = "";
  try {
    raw = fs.readFileSync(0, "utf8");
  } catch (err) {
    process.stderr.write(`[post-edit-format] Failed to read stdin: ${err?.message || String(err)}\n`);
    process.stdout.write("{}\n");
    return;
  }

  if (!raw.trim()) {
    process.stdout.write("{}\n");
    return;
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch (err) {
    process.stderr.write(`[post-edit-format] Invalid JSON on stdin: ${err?.message || String(err)}\n`);
    process.stdout.write("{}\n");
    return;
  }

  if (payload.error) {
    process.stdout.write("{}\n");
    return;
  }

  const args = payload?.toolCall?.args || {};
  const rawPath = args.Path ?? args.path ?? args.TargetFile ?? args.targetFile;
  if (!rawPath || typeof rawPath !== "string") {
    process.stdout.write("{}\n");
    return;
  }

  const absTarget = path.isAbsolute(rawPath)
    ? path.resolve(rawPath)
    : path.resolve(payload.cwd || process.cwd(), rawPath);

  if (!fs.existsSync(absTarget) || !isInsideWorkspace(absTarget, payload.workspacePaths, payload.cwd)) {
    process.stdout.write("{}\n");
    return;
  }

  const ext = path.extname(absTarget).toLowerCase();
  if (!HYGIENE_EXTS.has(ext)) {
    process.stdout.write("{}\n");
    return;
  }

  try {
    applyWhitespaceHygiene(absTarget);
    const wsRoot = findWorkspaceRoot(absTarget, payload.workspacePaths, payload.cwd);
    runOptionalFormatter(absTarget, ext, wsRoot);
  } catch (err) {
    process.stderr.write(`[post-edit-format] Formatting error: ${err?.message || String(err)}\n`);
  }

  process.stdout.write("{}\n");
}

main();
