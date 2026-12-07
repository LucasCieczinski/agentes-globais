/**
 * Standalone CLI wrapper around architect-analyzer.mjs for non-MCP agents or local terminal use.
 *
 * Usage:
 *   node cli.mjs overview [dir] [--max-depth <n>]
 *   node cli.mjs endpoints [dir] [--max-endpoints <n>]
 *   node cli.mjs deps [dir] [--max-files <n>]
 */

import {
  analyzeModuleDependencies,
  extractApiEndpoints,
  mapArchitectureOverview,
} from "./architect-analyzer.mjs";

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
        "  node cli.mjs overview [dir] [--max-depth <n>]",
        "  node cli.mjs endpoints [dir] [--max-endpoints <n>]",
        "  node cli.mjs deps [dir] [--max-files <n>]",
        "",
      ].join("\n")
    );
    process.exit(command ? 0 : 1);
  }

  let output;
  if (command === "overview") {
    output = mapArchitectureOverview({
      rootDir,
      maxDepth: flags["max-depth"] ? Number(flags["max-depth"]) : undefined,
    });
  } else if (command === "endpoints") {
    output = extractApiEndpoints({
      rootDir,
      maxEndpoints: flags["max-endpoints"] ? Number(flags["max-endpoints"]) : undefined,
    });
  } else if (command === "deps") {
    output = analyzeModuleDependencies({
      rootDir,
      maxFiles: flags["max-files"] ? Number(flags["max-files"]) : undefined,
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
