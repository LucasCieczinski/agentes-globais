/**
 * Standalone CLI wrapper around analyzer.mjs so non-MCP agents or developers
 * can invoke stack detection, git diff summary, and security triage directly.
 *
 * Usage:
 *   node cli.mjs stack [dir]
 *   node cli.mjs diff [dir] [--base <ref>] [--staged] [--max-chars <n>]
 *   node cli.mjs scan [dir] [--diff-only] [--base <ref>] [--files a,b] [--max-findings <n>]
 */

import {
  detectProjectStack,
  getGitDiffSummary,
  scanSecuritySmells,
} from "./analyzer.mjs";

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const positionals = [];
  const flags = {};

  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = rest[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(token);
    }
  }

  return { command, positionals, flags };
}

function main() {
  const { command, positionals, flags } = parseArgs(process.argv.slice(2));
  const rootDir = positionals[0] || ".";

  if (!command || command === "--help" || command === "-h") {
    process.stderr.write(
      [
        "Usage:",
        "  node cli.mjs stack [dir]",
        "  node cli.mjs diff [dir] [--base <ref>] [--staged] [--max-chars <n>]",
        "  node cli.mjs scan [dir] [--diff-only] [--base <ref>] [--files a,b] [--max-findings <n>]",
        "",
      ].join("\n")
    );
    process.exit(command ? 0 : 1);
  }

  let output;
  if (command === "stack") {
    output = detectProjectStack(rootDir);
  } else if (command === "diff") {
    output = getGitDiffSummary({
      rootDir,
      baseRef: typeof flags.base === "string" ? flags.base : undefined,
      stagedOnly: Boolean(flags.staged),
      maxDiffChars: flags["max-chars"] ? Number(flags["max-chars"]) : undefined,
    });
  } else if (command === "scan") {
    const files =
      typeof flags.files === "string"
        ? flags.files
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
    output = scanSecuritySmells({
      rootDir,
      files,
      diffOnly: Boolean(flags["diff-only"]),
      baseRef: typeof flags.base === "string" ? flags.base : undefined,
      maxFindings: flags["max-findings"] ? Number(flags["max-findings"]) : undefined,
    });
  } else {
    process.stderr.write(`Unknown command: ${command}\n`);
    process.exit(1);
  }

  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
}

try {
  main();
} catch (err) {
  process.stderr.write(`Error: ${err?.message || String(err)}\n`);
  process.exit(1);
}
