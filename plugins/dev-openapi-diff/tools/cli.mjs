/**
 * Standalone CLI wrapper for `dev-openapi-diff`.
 *
 * Usage:
 *   node cli.mjs parse <specPath>
 *   node cli.mjs diff <basePath> <headPath>
 *   node cli.mjs git-diff <rootDir> <specPath> [--base <ref>]
 */

import {
  diffOpenApiGit,
  diffOpenApiSpecs,
  parseOpenApiSpec,
} from "./openapi-diff.mjs";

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
  if (!command || command === "--help" || command === "-h") {
    process.stderr.write(
      [
        "Usage:",
        "  node cli.mjs parse <specPath>",
        "  node cli.mjs diff <basePath> <headPath>",
        "  node cli.mjs git-diff <rootDir> <specPath> [--base HEAD]",
        "",
      ].join("\n")
    );
    process.exit(command ? 0 : 1);
  }

  let output;
  if (command === "parse") {
    output = parseOpenApiSpec({ filePath: positionals[0] });
  } else if (command === "diff") {
    output = diffOpenApiSpecs({
      baseFilePath: positionals[0],
      headFilePath: positionals[1],
    });
  } else if (command === "git-diff") {
    output = diffOpenApiGit({
      rootDir: positionals[0] || ".",
      specPath: positionals[1],
      baseRef: typeof flags.base === "string" ? flags.base : "HEAD",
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
