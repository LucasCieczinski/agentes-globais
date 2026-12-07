/**
 * Opt-in Antigravity PreToolUse safety guard hook for `run_command`.
 * Blocks catastrophic filesystem wipes and forces explicit confirmation
 * for destructive git/database commands while leaving normal commands untouched.
 */

import fs from "node:fs";

const DISK_FORMAT_PATTERN = {
  regex: /\b(?:mkfs(?:\.[a-z0-9]+)?|format\s+[A-Za-z]:|dd\s+if=[^\s]+\s+of=\/dev\/(?:sd|nvme|vd|disk))/i,
  reason: "Blocked destructive disk formatting or raw device write command.",
};

const HIGH_RISK_PATTERNS = [
  {
    regex: /\bgit\s+push\b[^\n]*(?:--force(?:-with-lease)?|\s-f(?:\s|$))[^\n]*\b(?:main|master)\b|\bgit\s+push\b[^\n]*\b(?:main|master)\b[^\n]*(?:--force(?:-with-lease)?|\s-f(?:\s|$))/i,
    reason: "Force-pushing to main/master rewrites shared history. Confirm explicitly.",
  },
  {
    regex: /\bgit\s+reset\s+--hard\b/i,
    reason: "git reset --hard discards uncommitted local changes permanently. Confirm explicitly.",
  },
  {
    regex: /\b(?:DROP\s+(?:DATABASE|SCHEMA)|TRUNCATE\s+TABLE)\b/i,
    reason: "Command contains destructive SQL statement (DROP DATABASE/SCHEMA or TRUNCATE TABLE). Confirm explicitly.",
  },
];

const CATASTROPHIC_TARGET_PATTERNS = [
  /^\/(?:\*)?$/,
  /^~(?:[/\\]\*?)?$/,
  /^\$(?:\{HOME\}|HOME)(?:[/\\]\*?)?$/i,
  /^(?:\$env:USERPROFILE|%USERPROFILE%)(?:[/\\]\*?)?$/i,
  /^[A-Za-z]:[/\\](?:\*)?$/,
];

/**
 * Splits a command line into segments by `;`, `&&`, `||`, or newlines, respecting quotes.
 * @param {string} commandLine
 * @returns {string[]}
 */
function splitCommandSegments(commandLine) {
  const segments = [];
  let current = "";
  let quote = null;

  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i];
    const next = commandLine[i + 1];

    if (quote) {
      current += ch;
      if (ch === "\\" && quote === '"' && i + 1 < commandLine.length) {
        current += next;
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }

    if (ch === ";" || ch === "\n" || ch === "\r") {
      if (current.trim()) segments.push(current.trim());
      current = "";
      continue;
    }

    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      if (current.trim()) segments.push(current.trim());
      current = "";
      i += 1;
      continue;
    }

    current += ch;
  }

  if (current.trim()) {
    segments.push(current.trim());
  }

  return segments;
}

/**
 * Tokenizes a single command segment by whitespace, stripping matching outer quotes.
 * @param {string} segment
 * @returns {string[]}
 */
function tokenizeSegment(segment) {
  const tokens = [];
  let current = "";
  let quote = null;

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];

    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < segment.length) {
        current += segment[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
        continue;
      }
      current += ch;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }

    if (/\s/.test(ch)) {
      if (current !== "") {
        tokens.push(current);
        current = "";
      }
      continue;
    }

    current += ch;
  }

  if (current !== "") {
    tokens.push(current);
  }

  return tokens;
}

function isCatastrophicTargetToken(token) {
  const trimmed = String(token || "").trim();
  if (!trimmed || trimmed.startsWith("-")) {
    return false;
  }
  return CATASTROPHIC_TARGET_PATTERNS.some((re) => re.test(trimmed));
}

function evaluateRmSegment(tokens) {
  const startIdx = tokens[0] === "sudo" && tokens[1] === "rm" ? 1 : 0;
  if (tokens[startIdx] !== "rm" && tokens[startIdx] !== "/bin/rm") {
    return null;
  }

  let hasRecursive = false;
  let hasForce = false;
  let hasCatastrophicTarget = false;
  let endOfFlags = false;

  for (let i = startIdx + 1; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (!endOfFlags && tok === "--") {
      endOfFlags = true;
      continue;
    }
    if (!endOfFlags && tok.startsWith("--")) {
      const lower = tok.toLowerCase();
      if (lower === "--recursive") hasRecursive = true;
      if (lower === "--force") hasForce = true;
      continue;
    }
    if (!endOfFlags && /^-[a-zA-Z]+$/.test(tok)) {
      if (/[rR]/.test(tok)) hasRecursive = true;
      if (/f/.test(tok)) hasForce = true;
      continue;
    }
    if (isCatastrophicTargetToken(tok)) {
      hasCatastrophicTarget = true;
    }
  }

  if (hasRecursive && hasForce && hasCatastrophicTarget) {
    return {
      decision: "deny",
      reason: "Blocked catastrophic recursive force-delete targeting root or home directory.",
    };
  }
  return null;
}

function evaluateRemoveItemSegment(tokens) {
  if (!tokens[0] || tokens[0].toLowerCase() !== "remove-item") {
    return null;
  }

  let hasRecursive = false;
  let hasForce = false;
  let hasCatastrophicTarget = false;

  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.startsWith("-")) {
      const lower = tok.toLowerCase();
      if (lower === "-recurse" || lower === "-r") hasRecursive = true;
      if (lower === "-force" || lower === "-fo") hasForce = true;
      continue;
    }
    if (isCatastrophicTargetToken(tok)) {
      hasCatastrophicTarget = true;
    }
  }

  if (hasRecursive && hasForce && hasCatastrophicTarget) {
    return {
      decision: "deny",
      reason:
        "Blocked catastrophic PowerShell Remove-Item -Recurse -Force targeting drive root or user profile.",
    };
  }
  return null;
}

function evaluateCommand(commandLine) {
  const cmd = String(commandLine || "").trim();
  if (!cmd) {
    return {};
  }

  const segments = splitCommandSegments(cmd);

  for (const segment of segments) {
    const tokens = tokenizeSegment(segment);
    const rmDecision = evaluateRmSegment(tokens);
    if (rmDecision) return rmDecision;

    const removeItemDecision = evaluateRemoveItemSegment(tokens);
    if (removeItemDecision) return removeItemDecision;

    if (DISK_FORMAT_PATTERN.regex.test(segment)) {
      return { decision: "deny", reason: DISK_FORMAT_PATTERN.reason };
    }
  }

  for (const segment of segments) {
    for (const rule of HIGH_RISK_PATTERNS) {
      if (rule.regex.test(segment)) {
        return { decision: "force_ask", reason: rule.reason };
      }
    }
  }

  return {};
}

function main() {
  let raw = "";
  try {
    raw = fs.readFileSync(0, "utf8");
  } catch (err) {
    process.stderr.write(`[safety-guard] Failed to read stdin: ${err?.message || String(err)}\n`);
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
    process.stderr.write(
      `[safety-guard] Invalid JSON payload on stdin: ${err?.message || String(err)}\n`
    );
    process.stdout.write("{}\n");
    return;
  }

  const args = payload?.toolCall?.args || {};
  const commandLine = args.CommandLine ?? args.commandLine ?? args.command ?? "";
  const result = evaluateCommand(commandLine);
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

main();
