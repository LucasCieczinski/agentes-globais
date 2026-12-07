/**
 * Zero-dependency filesystem, path normalization, JSON I/O, and idempotent
 * managed-block utilities for the plugin compiler and global syncer.
 */

import fs from "node:fs";
import path from "node:path";

const SKIP_COPY_NAMES = new Set(["node_modules", ".git", ".DS_Store", "Thumbs.db"]);

/**
 * Converts OS paths (including Windows backslashes) to POSIX forward slashes.
 * @param {string} p
 * @returns {string}
 */
export function toPosixPath(p) {
  return String(p).replace(/\\/g, "/");
}

/**
 * Ensures a directory exists (mkdir -p).
 * @param {string} dir
 */
export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

/**
 * Removes and recreates a directory cleanly.
 * @param {string} dir
 */
export function cleanDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

/**
 * Recursively copies a directory, skipping VCS/dependency artifacts.
 * @param {string} src
 * @param {string} dest
 */
export function copyDirRecursive(src, dest) {
  ensureDir(dest);
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_COPY_NAMES.has(entry.name)) {
      continue;
    }
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Synchronizes `src` into `dest` in-place without deleting `dest` itself
 * (safe on Windows when an active process holds a CWD handle on `dest`).
 * Overwrites existing files and prunes stale files/directories absent from `src`.
 * @param {string} src
 * @param {string} dest
 */
export function syncDirInPlace(src, dest) {
  ensureDir(dest);
  const srcEntries = fs
    .readdirSync(src, { withFileTypes: true })
    .filter((entry) => !SKIP_COPY_NAMES.has(entry.name));
  const expectedNames = new Set(srcEntries.map((entry) => entry.name));

  for (const existing of fs.readdirSync(dest, { withFileTypes: true })) {
    if (!expectedNames.has(existing.name)) {
      fs.rmSync(path.join(dest, existing.name), { recursive: true, force: true });
    }
  }

  for (const entry of srcEntries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (fs.existsSync(destPath)) {
      const destStat = fs.lstatSync(destPath);
      if (
        (entry.isDirectory() && !destStat.isDirectory()) ||
        (entry.isFile() && destStat.isDirectory())
      ) {
        fs.rmSync(destPath, { recursive: true, force: true });
      }
    }
    if (entry.isDirectory()) {
      syncDirInPlace(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Reads and parses a JSON file.
 * @param {string} filePath
 * @returns {any}
 */
export function readJson(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  return JSON.parse(raw);
}

/**
 * Writes a JSON file formatted with 2 spaces and a trailing newline.
 * @param {string} filePath
 * @param {unknown} obj
 */
export function writeJson(filePath, obj) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(obj, null, 2)}\n`, "utf8");
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Upserts a delimited managed block for a plugin inside an instruction file
 * (`CLAUDE.md` / `AGENTS.md`), preserving all user content outside the markers.
 * @param {string} existingContent
 * @param {string} pluginName
 * @param {string} blockBody
 * @returns {string}
 */
export function upsertManagedBlock(existingContent, pluginName, blockBody) {
  const beginMarker = `<!-- BEGIN agentes-globais:${pluginName} -->`;
  const endMarker = `<!-- END agentes-globais:${pluginName} -->`;
  const block = `${beginMarker}\n${blockBody.trim()}\n${endMarker}`;

  const normalized = (existingContent || "").replace(/\r\n/g, "\n");
  const pattern = new RegExp(
    `${escapeRegex(beginMarker)}[\\s\\S]*?${escapeRegex(endMarker)}`,
    "m"
  );

  if (pattern.test(normalized)) {
    const updated = normalized.replace(pattern, block);
    return `${updated.replace(/\n+$/, "")}\n`;
  }

  const trimmed = normalized.replace(/\n+$/, "");
  if (!trimmed) {
    return `${block}\n`;
  }
  return `${trimmed}\n\n${block}\n`;
}

/**
 * Removes a delimited managed block for a plugin from an instruction file,
 * cleaning up extra blank lines while keeping surrounding user content intact.
 * @param {string} existingContent
 * @param {string} pluginName
 * @returns {string}
 */
export function removeManagedBlock(existingContent, pluginName) {
  const beginMarker = `<!-- BEGIN agentes-globais:${pluginName} -->`;
  const endMarker = `<!-- END agentes-globais:${pluginName} -->`;
  const normalized = (existingContent || "").replace(/\r\n/g, "\n");

  const pattern = new RegExp(
    `\\n*${escapeRegex(beginMarker)}[\\s\\S]*?${escapeRegex(endMarker)}\\n*`,
    "gm"
  );

  const stripped = normalized
    .replace(pattern, "\n\n")
    .replace(/^\n+/, "")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\n+$/, "");

  return stripped ? `${stripped}\n` : "";
}
