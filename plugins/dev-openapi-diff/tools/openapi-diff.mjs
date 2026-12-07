/**
 * Zero-dependency OpenAPI 3.x / Swagger 2.0 parser and breaking-change diff analyzer.
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseYamlOrJson, resolveLocalRefs } from "./yaml-parser.mjs";

const HTTP_METHODS = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "options",
  "head",
  "trace",
]);

function loadSpecObject({ filePath, rawContent }) {
  let raw = rawContent;
  if (!raw && filePath) {
    const abs = path.resolve(filePath);
    if (!fs.existsSync(abs)) {
      throw new Error(`OpenAPI spec file not found: ${abs}`);
    }
    raw = fs.readFileSync(abs, "utf8");
  }
  const parsed = parseYamlOrJson(raw);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Parsed OpenAPI spec is not an object.");
  }
  if (!parsed.openapi && !parsed.swagger) {
    throw new Error("Spec does not declare `openapi` (3.x) or `swagger` (2.0) version.");
  }
  return resolveLocalRefs(parsed);
}

/**
 * Parses an OpenAPI 3.x or Swagger 2.0 specification (YAML or JSON) and summarizes it.
 */
export function parseOpenApiSpec({ filePath, rawContent } = {}) {
  const doc = loadSpecObject({ filePath, rawContent });
  const version = String(doc.openapi || doc.swagger);
  const pathsObj = doc.paths || {};
  const operations = [];

  for (const [routePath, pathItem] of Object.entries(pathsObj)) {
    if (!pathItem || typeof pathItem !== "object") continue;
    for (const [method, op] of Object.entries(pathItem)) {
      if (!HTTP_METHODS.has(method.toLowerCase()) || !op || typeof op !== "object") continue;
      operations.push({
        method: method.toUpperCase(),
        path: routePath,
        operationId: op.operationId || null,
        deprecated: Boolean(op.deprecated),
        responseStatuses: Object.keys(op.responses || {}),
      });
    }
  }

  const schemas = Object.keys(doc.components?.schemas || doc.definitions || {});

  return {
    specVersion: version,
    title: doc.info?.title || null,
    apiVersion: doc.info?.version || null,
    pathCount: Object.keys(pathsObj).length,
    operationCount: operations.length,
    schemas,
    operations,
  };
}

function getEffectiveParameters(pathItem, op) {
  const merged = new Map();
  for (const p of [...(pathItem?.parameters || []), ...(op?.parameters || [])]) {
    if (!p || typeof p !== "object" || !p.name) continue;
    merged.set(`${p.in || "query"}:${p.name}`, p);
  }
  return merged;
}

function getRequestSchema(op) {
  // OpenAPI 3.x
  if (op?.requestBody?.content) {
    const content = op.requestBody.content;
    const media = content["application/json"] || Object.values(content)[0];
    return {
      required: Boolean(op.requestBody.required),
      schema: media?.schema || null,
    };
  }
  // Swagger 2.0 body parameter
  const bodyParam = (op?.parameters || []).find((p) => p?.in === "body");
  if (bodyParam) {
    return {
      required: Boolean(bodyParam.required),
      schema: bodyParam.schema || null,
    };
  }
  return { required: false, schema: null };
}

function getResponseSchema(resp) {
  if (!resp || typeof resp !== "object") return null;
  if (resp.content) {
    const media = resp.content["application/json"] || Object.values(resp.content)[0];
    return media?.schema || null;
  }
  return resp.schema || null;
}

function flattenObjectSchema(schema, prefix = "", depth = 0, outProps = new Map()) {
  if (!schema || typeof schema !== "object" || depth > 5 || schema.$circularRef) {
    return outProps;
  }

  if (Array.isArray(schema.allOf)) {
    for (const part of schema.allOf) {
      flattenObjectSchema(part, prefix, depth + 1, outProps);
    }
  }

  const requiredSet = new Set(Array.isArray(schema.required) ? schema.required : []);
  if (schema.properties && typeof schema.properties === "object") {
    for (const [propName, propSchema] of Object.entries(schema.properties)) {
      if (!propSchema || typeof propSchema !== "object") continue;
      const fullName = prefix ? `${prefix}.${propName}` : propName;
      outProps.set(fullName, {
        type: propSchema.type || (Array.isArray(propSchema.oneOf) ? "oneOf" : "any"),
        format: propSchema.format || null,
        nullable: Boolean(propSchema.nullable),
        required: requiredSet.has(propName),
        enum: Array.isArray(propSchema.enum) ? propSchema.enum.map(String) : null,
      });

      if (propSchema.properties) {
        flattenObjectSchema(propSchema, fullName, depth + 1, outProps);
      } else if (propSchema.items && propSchema.items.properties) {
        flattenObjectSchema(propSchema.items, `${fullName}[]`, depth + 1, outProps);
      }
    }
  } else if (schema.items && schema.items.properties) {
    flattenObjectSchema(schema.items, `${prefix}[]`, depth + 1, outProps);
  }

  return outProps;
}

function compareSchemas({ baseSchema, headSchema, direction, routePath, method, status, push }) {
  const baseProps = flattenObjectSchema(baseSchema);
  const headProps = flattenObjectSchema(headSchema);
  const locSuffix = status ? ` (status ${status})` : "";

  for (const [prop, baseMeta] of baseProps.entries()) {
    const headMeta = headProps.get(prop);
    if (!headMeta) {
      if (direction === "response") {
        push(
          "breaking",
          "RESPONSE_PROP_REMOVED",
          routePath,
          method,
          `Response property "${prop}"${locSuffix} was removed.`
        );
      } else {
        push(
          "warning",
          "REQUEST_PROP_REMOVED",
          routePath,
          method,
          `Request property "${prop}" was removed (breaks strict payload validation if enabled).`
        );
      }
      continue;
    }

    if (baseMeta.type !== headMeta.type) {
      push(
        "breaking",
        "SCHEMA_TYPE_CHANGED",
        routePath,
        method,
        `${direction} property "${prop}"${locSuffix} changed type from "${baseMeta.type}" to "${headMeta.type}".`
      );
    } else if (baseMeta.format !== headMeta.format && (baseMeta.format || headMeta.format)) {
      push(
        "breaking",
        "SCHEMA_FORMAT_CHANGED",
        routePath,
        method,
        `${direction} property "${prop}"${locSuffix} changed format from "${baseMeta.format}" to "${headMeta.format}".`
      );
    }

    if (direction === "request" && !baseMeta.required && headMeta.required) {
      push(
        "breaking",
        "REQUEST_PROP_BECAME_REQUIRED",
        routePath,
        method,
        `Request property "${prop}" became required.`
      );
    } else if (direction === "request" && baseMeta.required && !headMeta.required) {
      push(
        "non-breaking",
        "REQUEST_PROP_BECAME_OPTIONAL",
        routePath,
        method,
        `Request property "${prop}" became optional.`
      );
    }

    if (direction === "response" && !baseMeta.nullable && headMeta.nullable) {
      push(
        "breaking",
        "RESPONSE_PROP_BECAME_NULLABLE",
        routePath,
        method,
        `Response property "${prop}"${locSuffix} became nullable.`
      );
    }

    if (baseMeta.enum || headMeta.enum) {
      const baseSet = new Set(baseMeta.enum || []);
      const headSet = new Set(headMeta.enum || []);
      if (direction === "request") {
        for (const val of baseSet) {
          if (headMeta.enum && !headSet.has(val)) {
            push(
              "breaking",
              "REQUEST_ENUM_REMOVED",
              routePath,
              method,
              `Request property "${prop}" removed allowed enum value "${val}".`
            );
          }
        }
      } else if (direction === "response") {
        for (const val of headSet) {
          if (baseMeta.enum && !baseSet.has(val)) {
            push(
              "breaking",
              "RESPONSE_ENUM_ADDED",
              routePath,
              method,
              `Response property "${prop}"${locSuffix} added new enum value "${val}" (may break exhaustive client switches).`
            );
          }
        }
        for (const val of baseSet) {
          if (headMeta.enum && !headSet.has(val)) {
            push(
              "warning",
              "RESPONSE_ENUM_REMOVED",
              routePath,
              method,
              `Response property "${prop}"${locSuffix} removed enum value "${val}" (verify consumer filters/mappings).`
            );
          }
        }
      }
    }
  }

  for (const [prop, headMeta] of headProps.entries()) {
    if (!baseProps.has(prop)) {
      if (direction === "request" && headMeta.required) {
        push(
          "breaking",
          "REQUEST_PROP_ADDED_REQUIRED",
          routePath,
          method,
          `Added new required request property "${prop}".`
        );
      } else {
        push(
          "non-breaking",
          direction === "request" ? "REQUEST_PROP_ADDED_OPTIONAL" : "RESPONSE_PROP_ADDED",
          routePath,
          method,
          `Added ${direction} property "${prop}"${locSuffix}.`
        );
      }
    }
  }
}

/**
 * Compares two OpenAPI 3.x / Swagger 2.0 specs and returns categorized changes.
 */
export function diffOpenApiSpecs({
  baseFilePath,
  headFilePath,
  baseRawContent,
  headRawContent,
} = {}) {
  const baseDoc = loadSpecObject({ filePath: baseFilePath, rawContent: baseRawContent });
  const headDoc = loadSpecObject({ filePath: headFilePath, rawContent: headRawContent });

  const breaking = [];
  const warnings = [];
  const nonBreaking = [];

  const push = (level, code, routePath, method, message) => {
    const item = { code, path: routePath, ...(method ? { method } : {}), message };
    if (level === "breaking") breaking.push(item);
    else if (level === "warning") warnings.push(item);
    else nonBreaking.push(item);
  };

  const basePaths = baseDoc.paths || {};
  const headPaths = headDoc.paths || {};

  for (const [routePath, basePathItem] of Object.entries(basePaths)) {
    const headPathItem = headPaths[routePath];
    if (!headPathItem) {
      push("breaking", "PATH_REMOVED", routePath, null, `Path "${routePath}" was removed.`);
      continue;
    }

    for (const [methodKey, baseOp] of Object.entries(basePathItem || {})) {
      if (!HTTP_METHODS.has(methodKey.toLowerCase()) || !baseOp) continue;
      const method = methodKey.toUpperCase();
      const headOp = headPathItem[methodKey] || headPathItem[methodKey.toLowerCase()];
      if (!headOp) {
        push("breaking", "OPERATION_REMOVED", routePath, method, `${method} ${routePath} was removed.`);
        continue;
      }

      if (!baseOp.deprecated && headOp.deprecated) {
        push("warning", "OPERATION_DEPRECATED", routePath, method, `${method} ${routePath} was marked deprecated.`);
      }

      const baseSec = Array.isArray(baseOp.security) ? baseOp.security : baseDoc.security || [];
      const headSec = Array.isArray(headOp.security) ? headOp.security : headDoc.security || [];
      if (baseSec.length === 0 && headSec.length > 0) {
        push("breaking", "SECURITY_ADDED", routePath, method, `${method} ${routePath} added required authentication.`);
      }

      // Parameters
      const baseParams = getEffectiveParameters(basePathItem, baseOp);
      const headParams = getEffectiveParameters(headPathItem, headOp);
      for (const [pKey, bp] of baseParams.entries()) {
        const hp = headParams.get(pKey);
        if (!hp) {
          push("breaking", "PARAM_REMOVED", routePath, method, `Parameter "${bp.name}" (${bp.in}) was removed.`);
        } else if (!bp.required && hp.required) {
          push("breaking", "PARAM_BECAME_REQUIRED", routePath, method, `Parameter "${bp.name}" (${bp.in}) became required.`);
        } else if ((bp.schema?.type || bp.type) !== (hp.schema?.type || hp.type)) {
          push(
            "breaking",
            "PARAM_TYPE_CHANGED",
            routePath,
            method,
            `Parameter "${bp.name}" changed type from "${bp.schema?.type || bp.type}" to "${hp.schema?.type || hp.type}".`
          );
        }
      }
      for (const [pKey, hp] of headParams.entries()) {
        if (!baseParams.has(pKey)) {
          if (hp.required) {
            push("breaking", "PARAM_ADDED_REQUIRED", routePath, method, `Added new required parameter "${hp.name}" (${hp.in}).`);
          } else {
            push("non-breaking", "PARAM_ADDED_OPTIONAL", routePath, method, `Added optional parameter "${hp.name}" (${hp.in}).`);
          }
        }
      }

      // Request body
      const baseReq = getRequestSchema(baseOp);
      const headReq = getRequestSchema(headOp);
      if (!baseReq.required && headReq.required) {
        push("breaking", "REQUEST_BODY_BECAME_REQUIRED", routePath, method, "Request body became required.");
      }
      if (baseReq.schema && headReq.schema) {
        compareSchemas({
          baseSchema: baseReq.schema,
          headSchema: headReq.schema,
          direction: "request",
          routePath,
          method,
          push,
        });
      }

      // Responses
      const baseResps = baseOp.responses || {};
      const headResps = headOp.responses || {};
      for (const [status, bResp] of Object.entries(baseResps)) {
        const hResp = headResps[status];
        if (!hResp) {
          push("breaking", "RESPONSE_STATUS_REMOVED", routePath, method, `Response status "${status}" was removed.`);
          continue;
        }
        const bSchema = getResponseSchema(bResp);
        const hSchema = getResponseSchema(hResp);
        if (bSchema && hSchema) {
          compareSchemas({
            baseSchema: bSchema,
            headSchema: hSchema,
            direction: "response",
            routePath,
            method,
            status,
            push,
          });
        }
      }
      for (const status of Object.keys(headResps)) {
        if (!baseResps[status]) {
          push("non-breaking", "RESPONSE_STATUS_ADDED", routePath, method, `Added response status "${status}".`);
        }
      }
    }
  }

  for (const [routePath, headPathItem] of Object.entries(headPaths)) {
    if (!basePaths[routePath]) {
      push("non-breaking", "PATH_ADDED", routePath, null, `Added new path "${routePath}".`);
      continue;
    }
    for (const methodKey of Object.keys(headPathItem || {})) {
      if (!HTTP_METHODS.has(methodKey.toLowerCase())) continue;
      const basePathItem = basePaths[routePath] || {};
      if (!basePathItem[methodKey] && !basePathItem[methodKey.toLowerCase()]) {
        push("non-breaking", "OPERATION_ADDED", routePath, methodKey.toUpperCase(), `Added ${methodKey.toUpperCase()} ${routePath}.`);
      }
    }
  }

  const countOperations = (doc) => {
    let count = 0;
    for (const pathItem of Object.values(doc.paths || {})) {
      if (!pathItem || typeof pathItem !== "object") continue;
      for (const methodKey of Object.keys(pathItem)) {
        if (HTTP_METHODS.has(methodKey.toLowerCase()) && pathItem[methodKey]) count += 1;
      }
    }
    return count;
  };

  const verdict =
    breaking.length > 0
      ? "BREAKING"
      : warnings.length > 0
      ? "COMPATIBLE_WITH_WARNINGS"
      : "COMPATIBLE";

  return {
    verdict,
    metadata: {
      baseSpecVersion: String(baseDoc.openapi || baseDoc.swagger),
      headSpecVersion: String(headDoc.openapi || headDoc.swagger),
      baseApiVersion: baseDoc.info?.version || null,
      headApiVersion: headDoc.info?.version || null,
      basePathCount: Object.keys(basePaths).length,
      headPathCount: Object.keys(headPaths).length,
      baseOperationCount: countOperations(baseDoc),
      headOperationCount: countOperations(headDoc),
    },
    summary: {
      breakingCount: breaking.length,
      warningCount: warnings.length,
      nonBreakingCount: nonBreaking.length,
    },
    breaking,
    warnings,
    nonBreaking,
  };
}

/**
 * Compares a working-tree OpenAPI spec file against a Git ref (`HEAD`, `main`, etc.).
 */
export function diffOpenApiGit({ rootDir: rootDirInput = ".", specPath, baseRef = "HEAD" } = {}) {
  const rootDir = path.resolve(rootDirInput || ".");
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Directory not found: ${rootDir}`);
  }
  if (!specPath) {
    throw new Error("specPath is required.");
  }

  const ref = String(baseRef || "HEAD").trim();
  if (ref.startsWith("-")) {
    throw new Error(`Invalid baseRef (cannot start with '-'): ${ref}`);
  }

  const absRoot = fs.realpathSync(rootDir);
  const absSpec = path.resolve(absRoot, specPath);
  const relFromRoot = path.relative(absRoot, absSpec);
  if (relFromRoot.startsWith("..") || path.isAbsolute(relFromRoot)) {
    throw new Error(`specPath escapes rootDir: ${specPath}`);
  }
  if (!fs.existsSync(absSpec)) {
    throw new Error(`Working-tree spec file not found: ${absSpec}`);
  }

  const relPosix = relFromRoot.replace(/\\/g, "/");
  let baseRawContent;
  try {
    baseRawContent = execFileSync("git", ["-C", absRoot, "show", `${ref}:${relPosix}`], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 5 * 1024 * 1024,
    });
  } catch (err) {
    throw new Error(`Unable to load "${relPosix}" at git ref "${ref}": ${err?.stderr || err.message}`);
  }

  const headRawContent = fs.readFileSync(absSpec, "utf8");
  const diff = diffOpenApiSpecs({ baseRawContent, headRawContent });

  return {
    specPath: relPosix,
    baseRef: ref,
    ...diff,
  };
}
