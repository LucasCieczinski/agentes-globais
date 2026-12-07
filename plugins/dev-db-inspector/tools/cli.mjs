/**
 * Standalone CLI wrapper for `dev-db-inspector`.
 *
 * Usage:
 *   node cli.mjs validate "<sql>"
 *   node cli.mjs tables [--engine <e>] [--target <t>]
 *   node cli.mjs describe <table> [--engine <e>] [--target <t>]
 *   node cli.mjs indexes <table> [--engine <e>] [--target <t>]
 *   node cli.mjs explain "<sql>" [--engine <e>] [--target <t>]
 *   node cli.mjs query "<sql>" [--engine <e>] [--target <t>] [--max-rows <n>]
 */

import { assertReadOnlySql } from "./sql-guard.mjs";
import {
  describeTable,
  explainQuery,
  listIndexes,
  listTables,
  selectReadonly,
} from "./db-engine.mjs";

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

async function main() {
  const { command, positionals, flags } = parseArgs(process.argv.slice(2));
  if (!command || command === "--help" || command === "-h") {
    process.stderr.write(
      [
        "Usage:",
        '  node cli.mjs validate "<sql>"',
        "  node cli.mjs tables [--engine sqlite|postgres|mysql|sqlserver] [--target <path|dsn>]",
        "  node cli.mjs describe <table> [--engine ...] [--target ...]",
        "  node cli.mjs indexes <table> [--engine ...] [--target ...]",
        '  node cli.mjs explain "<sql>" [--engine ...] [--target ...]',
        '  node cli.mjs query "<sql>" [--engine ...] [--target ...] [--max-rows 100]',
        "",
      ].join("\n")
    );
    process.exit(command ? 0 : 1);
  }

  const conn = {
    engine: typeof flags.engine === "string" ? flags.engine : undefined,
    target: typeof flags.target === "string" ? flags.target : undefined,
  };

  let output;
  if (command === "validate") {
    output = assertReadOnlySql(positionals[0] || "");
  } else if (command === "tables") {
    output = await listTables(conn);
  } else if (command === "describe") {
    output = await describeTable({ ...conn, tableName: positionals[0] });
  } else if (command === "indexes") {
    output = await listIndexes({ ...conn, tableName: positionals[0] });
  } else if (command === "explain") {
    output = await explainQuery({ ...conn, sql: positionals[0] || "" });
  } else if (command === "query") {
    output = await selectReadonly({
      ...conn,
      sql: positionals[0] || "",
      maxRows: flags["max-rows"] ? Number(flags["max-rows"]) : undefined,
    });
  } else {
    process.stderr.write(`Unknown command: ${command}\n`);
    process.exit(1);
  }

  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
}

main().catch((err) => {
  process.stderr.write(`Error: ${err?.message || String(err)}\n`);
  process.exit(1);
});
