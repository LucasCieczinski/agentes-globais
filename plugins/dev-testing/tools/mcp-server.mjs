/**
 * Zero-dependency MCP stdio server for `dev-testing`.
 * Exposes `detect_test_setup`, `audit_test_first_smells`, and `parse_test_reports`.
 */

import readline from "node:readline";
import {
  auditTestFirstSmells,
  detectTestSetup,
  parseTestReports,
} from "./testing-analyzer.mjs";

const SERVER_INFO = {
  name: "dev-testing-tools",
  version: "1.0.0",
};

const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-03-26", "2024-11-05"]);

const TOOLS = [
  {
    name: "detect_test_setup",
    description:
      "Detects test frameworks, unit/integration/E2E test counts, sample test files, and runnable test commands across Java, C#/.NET, Go, PHP, Node/TS, and Python.",
    inputSchema: {
      type: "object",
      properties: {
        rootDir: {
          type: "string",
          description: "Repository root directory (defaults to current working directory).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "audit_test_first_smells",
    description:
      "Audits test files for F.I.R.S.T. anti-patterns (fixed sleeps, wall-clock/unseeded random, live external URLs, test-order coupling, skipped tests, and assertionless test files).",
    inputSchema: {
      type: "object",
      properties: {
        rootDir: {
          type: "string",
          description: "Repository root directory (defaults to current working directory).",
        },
        maxFindings: {
          type: "number",
          description: "Maximum findings to return (default 100, max 500).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "parse_test_reports",
    description:
      "Parses JUnit XML, .NET TRX, and Go `go test -json` reports (auto-discovered or explicit paths inside rootDir) into pass/fail/skip totals and bounded failure excerpts.",
    inputSchema: {
      type: "object",
      properties: {
        rootDir: {
          type: "string",
          description: "Repository root directory (defaults to current working directory).",
        },
        reportPaths: {
          type: "array",
          items: { type: "string" },
          description: "Optional explicit relative or in-root report file paths.",
        },
      },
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

function handleToolCall(name, args = {}) {
  switch (name) {
    case "detect_test_setup":
      return detectTestSetup({ rootDir: args.rootDir || "." });
    case "audit_test_first_smells":
      return auditTestFirstSmells({
        rootDir: args.rootDir || ".",
        maxFindings: args.maxFindings,
      });
    case "parse_test_reports":
      return parseTestReports({
        rootDir: args.rootDir || ".",
        reportPaths: args.reportPaths,
      });
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function handleRequest(msg) {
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
        const resultData = handleToolCall(toolName, toolArgs);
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
    process.stderr.write(`[dev-testing-mcp] Internal error: ${err?.stack || err}\n`);
    sendError(msg.id, -32603, "Internal error", err?.message || String(err));
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    process.stderr.write(`[dev-testing-mcp] JSON parse error: ${err.message}\n`);
    sendError(null, -32700, "Parse error");
    return;
  }

  if (Array.isArray(parsed)) {
    for (const item of parsed) handleRequest(item);
  } else {
    handleRequest(parsed);
  }
});

rl.on("close", () => {
  process.exit(0);
});
