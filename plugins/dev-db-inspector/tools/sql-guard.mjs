/**
 * Strict read-only SQL validator and identifier sanitizer for `dev-db-inspector`.
 * Blocks multi-statement SQL, DDL/DML mutations, and procedural execution while
 * preserving string literals in WHERE filters.
 */

const FORBIDDEN_KEYWORDS = [
  "INSERT",
  "UPDATE",
  "DELETE",
  "DROP",
  "ALTER",
  "CREATE",
  "TRUNCATE",
  "REPLACE",
  "MERGE",
  "UPSERT",
  "GRANT",
  "REVOKE",
  "EXEC",
  "EXECUTE",
  "CALL",
  "ATTACH",
  "DETACH",
  "VACUUM",
  "REINDEX",
  "COPY",
  "LOCK",
  "UNLOCK",
  "SET",
  "BEGIN",
  "COMMIT",
  "ROLLBACK",
  "SAVEPOINT",
  "ANALYZE",
];

const FORBIDDEN_PHRASES = [
  /\bINTO\s+(?:OUTFILE|DUMPFILE)\b/i,
  /\bSELECT\b[\s\S]*\bINTO\b\s+(?:TEMP|TEMPORARY|TABLE)?\s*[A-Za-z_]/i,
];

const ALLOWED_PRAGMAS = new Set([
  "table_info",
  "table_xinfo",
  "index_list",
  "index_info",
  "foreign_key_list",
]);

/**
 * Strips SQL comments (`--` and `/* ... *\/`) and replaces quoted string literals
 * with spaces so keyword checks never match inside data strings or comments.
 * @param {string} sql
 * @returns {string}
 */
export function stripCommentsAndLiterals(sql) {
  const input = String(sql || "");
  let out = "";
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];

    // Line comment --
    if (ch === "-" && next === "-") {
      i += 2;
      while (i < input.length && input[i] !== "\n") i += 1;
      out += " ";
      continue;
    }

    // Block comment /* ... */
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) {
        i += 1;
      }
      i += 2;
      out += " ";
      continue;
    }

    // Quoted string literal or quoted identifier ('...' or "..." or `...`)
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      i += 1;
      while (i < input.length) {
        if (input[i] === "\\" && i + 1 < input.length) {
          i += 2;
          continue;
        }
        if (input[i] === quote) {
          if (input[i + 1] === quote) {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      out += quote === "'" ? " '' " : " id ";
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Validates that a SQL string is strictly single-statement and read-only.
 * Returns normalized metadata or throws an Error explaining the rejection.
 * @param {string} sql
 * @returns {{ ok: true, verb: string, normalizedSql: string }}
 */
export function assertReadOnlySql(sql) {
  const raw = String(sql || "").trim();
  if (!raw) {
    throw new Error("SQL query is empty.");
  }

  const scrubbed = stripCommentsAndLiterals(raw).trim();
  const withoutTrailingSemi = scrubbed.replace(/;+\s*$/, "").trim();
  if (!withoutTrailingSemi) {
    throw new Error("SQL query contains no executable tokens.");
  }

  if (withoutTrailingSemi.includes(";")) {
    throw new Error("Rejected multi-statement SQL: semicolons inside query body are forbidden.");
  }

  const verbMatch = withoutTrailingSemi.match(/^([A-Za-z_]+)/);
  if (!verbMatch) {
    throw new Error("Rejected SQL: missing leading statement verb.");
  }
  const verb = verbMatch[1].toUpperCase();

  const allowedVerbs = new Set(["SELECT", "WITH", "EXPLAIN", "SHOW", "DESCRIBE", "DESC", "PRAGMA"]);
  if (!allowedVerbs.has(verb)) {
    throw new Error(`Rejected non-read-only SQL verb "${verb}". Only SELECT/WITH/EXPLAIN/SHOW/DESCRIBE are allowed.`);
  }

  if (verb === "PRAGMA") {
    const pragmaMatch = withoutTrailingSemi.match(/^PRAGMA\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:\(|$)/i);
    const pragmaName = pragmaMatch ? pragmaMatch[1].toLowerCase() : "";
    if (!ALLOWED_PRAGMAS.has(pragmaName) || /=/.test(withoutTrailingSemi)) {
      throw new Error(`Rejected PRAGMA "${pragmaName || "unknown"}": only schema-inspection PRAGMAs are allowed.`);
    }
  }

  for (const kw of FORBIDDEN_KEYWORDS) {
    const re = new RegExp(`\\b${kw}\\b`, "i");
    if (re.test(withoutTrailingSemi)) {
      throw new Error(`Rejected SQL containing forbidden keyword "${kw}".`);
    }
  }

  for (const re of FORBIDDEN_PHRASES) {
    if (re.test(withoutTrailingSemi)) {
      throw new Error("Rejected SQL containing forbidden write/export clause.");
    }
  }

  return {
    ok: true,
    verb,
    normalizedSql: raw.replace(/;+\s*$/, "").trim(),
  };
}

/**
 * Validates a SQL identifier (`table` or `schema.table`) against strict allowlist characters.
 * @param {string} ident
 * @returns {string}
 */
export function sanitizeIdentifier(ident) {
  const trimmed = String(ident || "").trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?$/.test(trimmed)) {
    throw new Error(`Invalid SQL identifier: "${trimmed}"`);
  }
  return trimmed;
}
