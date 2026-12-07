/**
 * Zero-dependency MCP stdio server for `dev-openapi-diff`.
 * Exposes `parse_openapi_spec`, `diff_openapi_specs`, and `diff_openapi_git`.
 */

import readline from "node:readline";
import {
  diffOpenApiGit,
  diffOpenApiSpecs,
  parseOpenApiSpec,
} from "./openapi-diff.mjs";

const SERVER_INFO = {
  name: "dev-openapi-diff-tools",
  version: "1.0.0",
};

const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-03-26", "2024-11-05"]);

const TOOLS = [
  {
    name: "parse_openapi_spec",
    description:
      "Parses an OpenAPI 3.x or Swagger 2.0 specification (YAML or JSON) and summarizes version, schemas, and operations.",
    inputSchema: {
      type: "object",
      properties: {
        filePath: { type: "string", description: "Path to openapi.yaml / swagger.json." },
        rawContent: { type: "string", description: "Optional raw YAML/JSON spec text." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "diff_openapi_specs",
    description:
      "Compares a base and head OpenAPI 3.x / Swagger 2.0 specification and classifies changes into breaking, warnings, and non-breaking.",
    inputSchema: {
      type: "object",
      properties: {
        baseFilePath: { type: "string", description: "Path to base OpenAPI file." },
        headFilePath: { type: "string", description: "Path to head OpenAPI file." },
        baseRawContent: { type: "string", description: "Optional raw YAML/JSON base spec." },
        headRawContent: { type: "string", description: "Optional raw YAML/JSON head spec." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "diff_openapi_git",
    description:
      "Compares a working-tree OpenAPI spec file against a Git ref (default HEAD) to detect breaking API contract changes.",
    inputSchema: {
      type: "object",
      properties: {
        rootDir: { type: "string", description: "Git repository root directory (default '.')." },
        specPath: { type: "string", description: "Relative path to OpenAPI spec file inside rootDir." },
        baseRef: { type: "string", description: "Git ref to compare against (default 'HEAD')." },
      },
      required: ["specPath"],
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
    case "parse_openapi_spec":
      return parseOpenApiSpec({ filePath: args.filePath, rawContent: args.rawContent });
    case "diff_openapi_specs":
      return diffOpenApiSpecs({
        baseFilePath: args.baseFilePath,
        headFilePath: args.headFilePath,
        baseRawContent: args.baseRawContent,
        headRawContent: args.headRawContent,
      });
    case "diff_openapi_git":
      return diffOpenApiGit({
        rootDir: args.rootDir || ".",
        specPath: args.specPath,
        baseRef: args.baseRef || "HEAD",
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
    process.stderr.write(`[dev-openapi-diff-mcp] Internal error: ${err?.stack || err}\n`);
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
    process.stderr.write(`[dev-openapi-diff-mcp] JSON parse error: ${err.message}\n`);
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
