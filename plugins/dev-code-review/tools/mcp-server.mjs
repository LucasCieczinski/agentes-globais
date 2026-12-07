/**
 * Zero-dependency MCP (Model Context Protocol) stdio server using newline-delimited
 * JSON-RPC 2.0 over stdin/stdout. All diagnostic logs go strictly to stderr.
 */

import readline from "node:readline";
import {
  detectProjectStack,
  getGitDiffSummary,
  scanSecuritySmells,
} from "./analyzer.mjs";

const SERVER_INFO = {
  name: "dev-code-review-tools",
  version: "1.0.0",
};

const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-03-26", "2024-11-05"]);

const TOOLS = [
  {
    name: "detect_project_stack",
    description:
      "Inspects a repository directory (bounded walk) to detect backend/frontend languages, frameworks, ORMs, migration tools, test frameworks, and recommended code-review reference checklists.",
    inputSchema: {
      type: "object",
      properties: {
        rootDir: {
          type: "string",
          description: "Target repository root directory (defaults to current working directory).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "git_diff_summary",
    description:
      "Summarizes git changes (working tree, staged, or vs a baseRef), categorizes modified files into backend risk buckets (security, persistence, API boundary, concurrency, infra, tests), flags missing tests, and returns a bounded diff excerpt.",
    inputSchema: {
      type: "object",
      properties: {
        rootDir: {
          type: "string",
          description: "Repository root directory (defaults to current working directory).",
        },
        baseRef: {
          type: "string",
          description: "Optional git ref/branch/commit to diff against (e.g., origin/main or HEAD~1).",
        },
        stagedOnly: {
          type: "boolean",
          description: "When true, inspect only staged (--cached) changes.",
        },
        includeUntracked: {
          type: "boolean",
          description: "Include untracked files in summary when not stagedOnly/baseRef (default true).",
        },
        maxDiffChars: {
          type: "number",
          description: "Maximum characters of unified diff excerpt to return (default 12000, max 40000).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "scan_security_smells",
    description:
      "Runs deterministic static triage for common backend AppSec and reliability pitfalls (secrets with redaction, SQL concatenation, unsafe deserialization, disabled TLS verification, command execution, mass assignment, sync-over-async, missing HTTP timeouts). Always manually verify hits.",
    inputSchema: {
      type: "object",
      properties: {
        rootDir: {
          type: "string",
          description: "Repository root directory (defaults to current working directory).",
        },
        files: {
          type: "array",
          items: { type: "string" },
          description: "Optional explicit list of relative or in-root file paths to scan.",
        },
        diffOnly: {
          type: "boolean",
          description: "Scan only files changed in git diff.",
        },
        baseRef: {
          type: "string",
          description: "Optional base git ref when diffOnly is true.",
        },
        maxFindings: {
          type: "number",
          description: "Maximum findings to return (default 100, max 500).",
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
    case "detect_project_stack": {
      return detectProjectStack(args.rootDir || ".");
    }
    case "git_diff_summary": {
      return getGitDiffSummary({
        rootDir: args.rootDir || ".",
        baseRef: args.baseRef,
        stagedOnly: Boolean(args.stagedOnly),
        includeUntracked: args.includeUntracked !== false,
        maxDiffChars: args.maxDiffChars,
      });
    }
    case "scan_security_smells": {
      return scanSecuritySmells({
        rootDir: args.rootDir || ".",
        files: args.files,
        diffOnly: Boolean(args.diffOnly),
        baseRef: args.baseRef,
        maxFindings: args.maxFindings,
      });
    }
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

  // Notifications have no id and expect no response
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
    process.stderr.write(`[mcp-server] Internal error: ${err?.stack || err}\n`);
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
    process.stderr.write(`[mcp-server] JSON parse error: ${err.message}\n`);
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
