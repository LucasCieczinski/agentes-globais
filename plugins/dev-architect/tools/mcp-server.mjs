/**
 * Zero-dependency MCP (Model Context Protocol) stdio server using newline-delimited
 * JSON-RPC 2.0 over stdin/stdout for `dev-architect`. All diagnostic logs go to stderr.
 */

import readline from "node:readline";
import {
  analyzeModuleDependencies,
  extractApiEndpoints,
  mapArchitectureOverview,
} from "./architect-analyzer.mjs";

const SERVER_INFO = {
  name: "dev-architect-tools",
  version: "1.0.0",
};

const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-03-26", "2024-11-05"]);

const TOOLS = [
  {
    name: "map_architecture_overview",
    description:
      "Maps repository directory layout, inferred architectural roles (api-web, domain-core, persistence-data, messaging-workers, infra-deploy, tests), runtime entrypoints, contract/schema artifacts, and architectural style hints.",
    inputSchema: {
      type: "object",
      properties: {
        rootDir: {
          type: "string",
          description: "Target repository root directory (defaults to current working directory).",
        },
        maxDepth: {
          type: "number",
          description: "Maximum directory summary depth (default 3, max 6).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "extract_api_endpoints",
    description:
      "Extracts HTTP routes, message listeners, and scheduled jobs across Java/Spring, C#/.NET (Controllers + Minimal APIs), Go, PHP (Laravel/Symfony), Node/TS (Express/Fastify/NestJS), and Python (FastAPI/Flask).",
    inputSchema: {
      type: "object",
      properties: {
        rootDir: {
          type: "string",
          description: "Repository root directory (defaults to current working directory).",
        },
        maxEndpoints: {
          type: "number",
          description: "Maximum endpoints to return (default 200, max 1000).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "analyze_module_dependencies",
    description:
      "Builds a directed module dependency graph from source imports/packages, detects circular dependencies, and identifies high fan-in/fan-out coupling hotspots.",
    inputSchema: {
      type: "object",
      properties: {
        rootDir: {
          type: "string",
          description: "Repository root directory (defaults to current working directory).",
        },
        maxFiles: {
          type: "number",
          description: "Maximum source files to analyze (default 1000, max 2500).",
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
    case "map_architecture_overview":
      return mapArchitectureOverview({
        rootDir: args.rootDir || ".",
        maxDepth: args.maxDepth,
      });
    case "extract_api_endpoints":
      return extractApiEndpoints({
        rootDir: args.rootDir || ".",
        maxEndpoints: args.maxEndpoints,
      });
    case "analyze_module_dependencies":
      return analyzeModuleDependencies({
        rootDir: args.rootDir || ".",
        maxFiles: args.maxFiles,
      });
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function handleRequest(msg) {
  const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;
  const method = msg.method;

  if (!method) {
    if (hasId) {
      sendError(msg.id, -32600, "Invalid Request: missing method");
    }
    return;
  }

  if (!hasId) {
    return;
  }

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
            {
              type: "text",
              text: `Tool execution failed: ${toolErr?.message || String(toolErr)}`,
            },
          ],
          isError: true,
        });
      }
      return;
    }

    sendError(msg.id, -32601, `Method not found: ${method}`);
  } catch (err) {
    process.stderr.write(`[dev-architect-mcp] Internal error: ${err?.stack || err}\n`);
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
    process.stderr.write(`[dev-architect-mcp] JSON parse error: ${err.message}\n`);
    sendError(null, -32700, "Parse error");
    return;
  }

  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      handleRequest(item);
    }
  } else {
    handleRequest(parsed);
  }
});

rl.on("close", () => {
  process.exit(0);
});
