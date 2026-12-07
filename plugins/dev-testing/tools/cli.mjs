/**
 * Standalone CLI wrapper around testing-analyzer.mjs for non-MCP agents or terminal use.
 *
 * Usage:
 *   node cli.mjs setup [dir]
 *   node cli.mjs audit [dir] [--max-findings <n>]
 *   node cli.mjs reports [dir] [--files a,b]
 */

import {
  auditTestFirstSmells,
  detectTestSetup,
  parseTestReports,
} from "./testing-analyzer.mjs";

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
        "  node cli.mjs setup [dir]",
        "  node cli.mjs audit [dir] [--max-findings <n>]",
        "  node cli.mjs reports [dir] [--files a,b]",
        "",
      ].join("\n")
    );
    process.exit(command ? 0 : 1);
  }

  let output;
  if (command === "setup") {
    output = detectTestSetup({ rootDir });
  } else if (command === "audit") {
    output = auditTestFirstSmells({
      rootDir,
      maxFindings: flags["max-findings"] ? Number(flags["max-findings"]) : undefined,
    });
  } else if (command === "reports") {
    const reportPaths =
      typeof flags.files === "string"
        ? flags.files.split(",").map((s) => s.trim()).filter(Boolean)
        : undefined;
    output = parseTestReports({ rootDir, reportPaths });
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
