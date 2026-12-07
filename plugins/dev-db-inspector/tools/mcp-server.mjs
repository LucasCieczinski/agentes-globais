/**
 * Zero-dependency MCP stdio server for `dev-db-inspector`.
 * Exposes strict read-only SQL validation, schema/index inspection, EXPLAIN,
 * and bounded SELECT tools.
 */

import readline from "node:readline";
import { assertReadOnlySql } from "./sql-guard.mjs";
import {
  describeTable,
  explainQuery,
  listIndexes,
  listTables,
  selectReadonly,
} from "./db-engine.mjs";

const SERVER_INFO = {
  name: "dev-db-inspector-tools",
  version: "1.0.0",
};

const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-03-26", "2024-11-05"]);

const COMMON_CONN_PROPS = {
  engine: {
    type: "string",
    enum: ["sqlite", "postgres", "mysql", "sqlserver"],
    description: "Database engine (sqlite, postgres, mysql, sqlserver). Optional if DB_INSPECTOR_ENGINE or target URI implies it.",
  },
  target: {
    type: "string",
    description: "SQLite file path or connection string/DSN (falls back to DB_INSPECTOR_TARGET / DATABASE_URL).",
  },
};

const TOOLS = [
  {
    name: "validate_readonly_sql",
    description:
      "Checks whether a SQL statement is strictly single-statement and read-only without executing it against a database.",
    inputSchema: {
      type: "object",
      properties: {
        sql: { type: "string", description: "SQL statement to validate." },
      },
      required: ["sql"],
      additionalProperties: false,
    },
  },
  {
    name: "list_tables",
    description: "Lists tables and views in the target database in strictly read-only mode.",
    inputSchema: {
      type: "object",
      properties: { ...COMMON_CONN_PROPS },
      additionalProperties: false,
    },
  },
  {
    name: "describe_table",
    description: "Describes columns, types, nullability, defaults, primary keys, and foreign keys for a table.",
    inputSchema: {
      type: "object",
      properties: {
        ...COMMON_CONN_PROPS,
        tableName: { type: "string", description: "Table name (or schema.table)." },
      },
      required: ["tableName"],
      additionalProperties: false,
    },
  },
  {
    name: "list_indexes",
    description: "Lists existing indexes and indexed columns for a table.",
    inputSchema: {
      type: "object",
      properties: {
        ...COMMON_CONN_PROPS,
        tableName: { type: "string", description: "Table name (or schema.table)." },
      },
      required: ["tableName"],
      additionalProperties: false,
    },
  },
  {
    name: "explain_query",
    description: "Runs EXPLAIN / EXPLAIN QUERY PLAN for a validated read-only SQL query.",
    inputSchema: {
      type: "object",
      properties: {
        ...COMMON_CONN_PROPS,
        sql: { type: "string", description: "Read-only SQL query to explain." },
      },
      required: ["sql"],
      additionalProperties: false,
    },
  },
  {
    name: "select_readonly",
    description: "Executes a validated read-only SELECT/WITH query with bounded row cap (default 100, max 500).",
    inputSchema: {
      type: "object",
      properties: {
        ...COMMON_CONN_PROPS,
        sql: { type: "string", description: "Read-only SELECT/WITH query." },
        maxRows: { type: "number", description: "Maximum rows to return (default 100, max 500)." },
      },
      required: ["sql"],
      additionalProperties: false,
    },
  },
];

function sendMessage(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function sendResult(id, result) {
  sendMessage({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message, data) {
  const error = data !== undefined ? { code, message, data } : { code, message };
  sendMessage({ jsonrpc: "2.0", id, error });
}

async function handleToolCall(name, args = {}) {
  switch (name) {
    case "validate_readonly_sql":
      return assertReadOnlySql(args.sql);
    case "list_tables":
      return listTables({ engine: args.engine, target: args.target });
    case "describe_table":
      return describeTable({
        engine: args.engine,
        target: args.target,
        tableName: args.tableName,
      });
    case "list_indexes":
      return listIndexes({
        engine: args.engine,
        target: args.target,
        tableName: args.tableName,
      });
    case "explain_query":
      return explainQuery({
        engine: args.engine,
        target: args.target,
        sql: args.sql,
      });
    case "select_readonly":
      return selectReadonly({
        engine: args.engine,
        target: args.target,
        sql: args.sql,
        maxRows: args.maxRows,
      });
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function handleRequest(msg) {
  const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;
  const method = msg.method;

  if (!method) {
    if (hasId) sendError(msg.id, -32600, "Invalid Request: missing method");
    return;
  }

  if (!hasId) return;

  try {
    if (method === "initialize") {
      const requestedVersion = msg.params?.protocolVersion;
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
        ? requestedVersion
        : "2024-11-05";
      sendResult(msg.id, {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      });
      return;
    }

    if (method === "ping") {
      sendResult(msg.id, {});
      return;
    }

    if (method === "tools/list") {
      sendResult(msg.id, { tools: TOOLS });
      return;
    }

    if (method === "tools/call") {
      const toolName = msg.params?.name;
      const toolDef = TOOLS.find((t) => t.name === toolName);
      if (!toolName || !toolDef) {
        sendResult(msg.id, {
          content: [{ type: "text", text: `Unknown tool: ${String(toolName)}` }],
          isError: true,
        });
        return;
      }

      const rawArgs = msg.params?.arguments;
      if (rawArgs !== undefined && (rawArgs === null || typeof rawArgs !== "object" || Array.isArray(rawArgs))) {
        sendResult(msg.id, {
          content: [{ type: "text", text: `Invalid arguments for ${toolName}: expected an object.` }],
          isError: true,
        });
        return;
      }
      const toolArgs = rawArgs || {};

      if (toolDef.inputSchema?.additionalProperties === false) {
        const allowedKeys = new Set(Object.keys(toolDef.inputSchema.properties || {}));
        const unknownKeys = Object.keys(toolArgs).filter((k) => !allowedKeys.has(k));
        if (unknownKeys.length > 0) {
          sendResult(msg.id, {
            content: [
              {
                type: "text",
                text: `Unknown argument(s) for ${toolName}: ${unknownKeys.join(", ")}. Allowed arguments: ${[...allowedKeys].join(", ") || "none"}`,
              },
            ],
            isError: true,
          });
          return;
        }
      }

      if (Array.isArray(toolDef.inputSchema?.required)) {
        const missingKeys = toolDef.inputSchema.required.filter(
          (k) => !Object.prototype.hasOwnProperty.call(toolArgs, k) || toolArgs[k] === undefined
        );
        if (missingKeys.length > 0) {
          sendResult(msg.id, {
            content: [
              {
                type: "text",
                text: `Missing required argument(s) for ${toolName}: ${missingKeys.join(", ")}`,
              },
            ],
            isError: true,
          });
          return;
        }
      }

      try {
        const resultData = await handleToolCall(toolName, toolArgs);
        sendResult(msg.id, {
          content: [{ type: "text", text: JSON.stringify(resultData, null, 2) }],
          isError: false,
        });
      } catch (toolErr) {
        sendResult(msg.id, {
          content: [
            { type: "text", text: `Tool execution failed: ${toolErr?.message || String(toolErr)}` },
          ],
          isError: true,
        });
      }
      return;
    }

    sendError(msg.id, -32601, `Method not found: ${method}`);
  } catch (err) {
    process.stderr.write(`[dev-db-inspector-mcp] Internal error: ${err?.stack || err}\n`);
    sendError(msg.id, -32603, "Internal error", err?.message || String(err));
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

let queue = Promise.resolve();
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    process.stderr.write(`[dev-db-inspector-mcp] JSON parse error: ${err.message}\n`);
    sendError(null, -32700, "Parse error");
    return;
  }

  queue = queue.then(async () => {
    if (Array.isArray(parsed)) {
      for (const item of parsed) await handleRequest(item);
    } else {
      await handleRequest(parsed);
    }
  });
});

rl.on("close", () => {
  queue.finally(() => process.exit(0));
});
