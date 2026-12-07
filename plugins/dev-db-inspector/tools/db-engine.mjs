/**
 * Read-only database inspection engine for `dev-db-inspector`.
 * Uses Node's built-in `node:sqlite` (`{ readOnly: true }`) for SQLite with zero
 * npm dependencies, and pluggable CLI adapters (`psql`, `mysql`, `sqlcmd`) for
 * PostgreSQL, MySQL, and SQL Server.
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { assertReadOnlySql, sanitizeIdentifier } from "./sql-guard.mjs";

const SUPPORTED_ENGINES = new Set(["sqlite", "postgres", "mysql", "sqlserver"]);

function redactTarget(target) {
  return String(target || "").replace(/:([^:@/\s]+)@/g, ":***@");
}

function resolveConnection({ engine, target } = {}) {
  const chosenEngine = String(
    engine || process.env.DB_INSPECTOR_ENGINE || ""
  )
    .trim()
    .toLowerCase();
  const chosenTarget = String(
    target || process.env.DB_INSPECTOR_TARGET || process.env.DATABASE_URL || ""
  ).trim();

  let inferredEngine = chosenEngine;
  if (!inferredEngine && chosenTarget) {
    if (/^postgres(?:ql)?:\/\//i.test(chosenTarget)) inferredEngine = "postgres";
    else if (/^mysql:\/\//i.test(chosenTarget)) inferredEngine = "mysql";
    else if (/^(?:mssql|sqlserver):\/\//i.test(chosenTarget)) inferredEngine = "sqlserver";
    else if (/\.(?:db|sqlite|sqlite3)$/i.test(chosenTarget) || fs.existsSync(chosenTarget)) {
      inferredEngine = "sqlite";
    }
  }

  if (!inferredEngine || !SUPPORTED_ENGINES.has(inferredEngine)) {
    throw new Error(
      `Unsupported or missing database engine "${inferredEngine || "none"}". Specify engine: sqlite | postgres | mysql | sqlserver.`
    );
  }
  if (!chosenTarget) {
    throw new Error(
      "Missing database target (file path for SQLite, or connection string/DSN via `target` or DB_INSPECTOR_TARGET / DATABASE_URL)."
    );
  }

  return { engine: inferredEngine, target: chosenTarget };
}

async function openSqliteReadOnly(targetPath) {
  const absPath = path.resolve(targetPath);
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    throw new Error(`SQLite database file not found: ${absPath}`);
  }
  const { DatabaseSync } = await import("node:sqlite");
  return new DatabaseSync(absPath, { readOnly: true });
}

function runCliClient(bin, args, envExtra = {}) {
  try {
    return execFileSync(bin, args, {
      encoding: "utf8",
      env: { ...process.env, ...envExtra },
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 15000,
      maxBuffer: 5 * 1024 * 1024,
    });
  } catch (err) {
    if (err?.code === "ENOENT") {
      throw new Error(
        `Database CLI "${bin}" is not installed or not on PATH. Install "${bin}" or use SQLite (built-in).`
      );
    }
    const detail = redactTarget(err?.stderr || err?.message || String(err));
    throw new Error(`${bin} execution failed: ${detail.trim()}`);
  }
}

function splitSchemaTable(ident) {
  const clean = sanitizeIdentifier(ident);
  const parts = clean.split(".");
  return parts.length === 2
    ? { schema: parts[0], table: parts[1], full: clean }
    : { schema: null, table: parts[0], full: clean };
}

function quoteSqliteIdent(ident) {
  return `"${sanitizeIdentifier(ident).replace(/\./g, '"."')}"`;
}

function parseCsvOrTsvLines(raw, delimiter = "\t") {
  const lines = String(raw || "")
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean);
  if (lines.length === 0) return [];
  const headers = lines[0].split(delimiter);
  return lines.slice(1).map((line) => {
    const cols = line.split(delimiter);
    const row = {};
    headers.forEach((h, idx) => {
      row[h] = cols[idx] ?? null;
    });
    return row;
  });
}

export async function listTables({ engine, target } = {}) {
  const conn = resolveConnection({ engine, target });

  if (conn.engine === "sqlite") {
    const db = await openSqliteReadOnly(conn.target);
    try {
      const rows = db
        .prepare(
          "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
        .all();
      return { engine: "sqlite", target: conn.target, tables: rows };
    } finally {
      db.close();
    }
  }

  if (conn.engine === "postgres") {
    const sql =
      "SELECT table_schema || '.' || table_name AS name, table_type AS type FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1;";
    const out = runCliClient("psql", [conn.target, "-X", "-A", "-F", "\t", "-c", sql], {
      PGOPTIONS: "-c default_transaction_read_only=on",
    });
    return {
      engine: "postgres",
      target: redactTarget(conn.target),
      tables: parseCsvOrTsvLines(out, "\t"),
    };
  }

  if (conn.engine === "mysql") {
    const sql =
      "SELECT CONCAT(table_schema, '.', table_name) AS name, table_type AS type FROM information_schema.tables WHERE table_schema = DATABASE() ORDER BY table_name;";
    const out = runCliClient("mysql", ["--batch", "-e", sql, conn.target]);
    return {
      engine: "mysql",
      target: redactTarget(conn.target),
      tables: parseCsvOrTsvLines(out, "\t"),
    };
  }

  // sqlserver
  const sql =
    "SELECT TABLE_SCHEMA + '.' + TABLE_NAME AS name, TABLE_TYPE AS type FROM INFORMATION_SCHEMA.TABLES ORDER BY 1";
  const out = runCliClient("sqlcmd", ["-S", conn.target, "-s", "\t", "-W", "-Q", sql]);
  return {
    engine: "sqlserver",
    target: redactTarget(conn.target),
    tables: parseCsvOrTsvLines(out, "\t"),
  };
}

function extractCheckConstraints(tableSql) {
  if (!tableSql) return [];
  const checks = [];
  const re = /\bCHECK\s*\(/gi;
  let m;
  while ((m = re.exec(tableSql)) !== null) {
    let idx = m.index + m[0].length;
    let depth = 1;
    let quote = null;
    const start = idx;
    while (idx < tableSql.length && depth > 0) {
      const ch = tableSql[idx];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === "'" || ch === '"') {
        quote = ch;
      } else if (ch === "(") {
        depth += 1;
      } else if (ch === ")") {
        depth -= 1;
        if (depth === 0) {
          checks.push(tableSql.slice(start, idx).trim());
          break;
        }
      }
      idx += 1;
    }
  }
  return checks;
}

export async function describeTable({ engine, target, tableName } = {}) {
  const conn = resolveConnection({ engine, target });
  const { schema, table, full } = splitSchemaTable(tableName);

  if (conn.engine === "sqlite") {
    const db = await openSqliteReadOnly(conn.target);
    try {
      const cols = db.prepare(`PRAGMA table_info(${quoteSqliteIdent(table)})`).all();
      const fks = db.prepare(`PRAGMA foreign_key_list(${quoteSqliteIdent(table)})`).all();
      if (cols.length === 0) {
        throw new Error(`Table "${table}" not found or has no columns.`);
      }
      const metaRow = db
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table);
      const tableSql = metaRow?.sql || null;
      const checkConstraints = extractCheckConstraints(tableSql);
      return {
        engine: "sqlite",
        table: full,
        columns: cols.map((c) => ({
          name: c.name,
          type: c.type,
          nullable: c.notnull === 0,
          defaultValue: c.dflt_value,
          primaryKey: c.pk > 0,
        })),
        foreignKeys: fks.map((fk) => ({
          fromColumn: fk.from,
          referencesTable: fk.table,
          toColumn: fk.to,
          onUpdate: fk.on_update,
          onDelete: fk.on_delete,
        })),
        checkConstraints,
        ...(tableSql ? { tableSql } : {}),
      };
    } finally {
      db.close();
    }
  }

  if (conn.engine === "postgres") {
    const schemaFilter = schema ? `table_schema = '${schema}'` : "table_schema = current_schema()";
    const sql = `SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE ${schemaFilter} AND table_name = '${table}' ORDER BY ordinal_position;`;
    const out = runCliClient("psql", [conn.target, "-X", "-A", "-F", "\t", "-c", sql], {
      PGOPTIONS: "-c default_transaction_read_only=on",
    });
    return {
      engine: "postgres",
      table: full,
      columns: parseCsvOrTsvLines(out, "\t"),
    };
  }

  if (conn.engine === "mysql") {
    const sql = `SELECT column_name, column_type, is_nullable, column_key, column_default FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = '${table}' ORDER BY ordinal_position;`;
    const out = runCliClient("mysql", ["--batch", "-e", sql, conn.target]);
    return {
      engine: "mysql",
      table: full,
      columns: parseCsvOrTsvLines(out, "\t"),
    };
  }

  const sql = `SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = '${table}' ORDER BY ORDINAL_POSITION`;
  const out = runCliClient("sqlcmd", ["-S", conn.target, "-s", "\t", "-W", "-Q", sql]);
  return {
    engine: "sqlserver",
    table: full,
    columns: parseCsvOrTsvLines(out, "\t"),
  };
}

export async function listIndexes({ engine, target, tableName } = {}) {
  const conn = resolveConnection({ engine, target });
  const { schema, table, full } = splitSchemaTable(tableName);

  if (conn.engine === "sqlite") {
    const db = await openSqliteReadOnly(conn.target);
    try {
      const idxRows = db.prepare(`PRAGMA index_list(${quoteSqliteIdent(table)})`).all();
      const indexes = idxRows.map((idx) => {
        const xCols = db
          .prepare(`PRAGMA index_xinfo(${quoteSqliteIdent(idx.name)})`)
          .all()
          .filter((c) => c.key === 1);
        return {
          name: idx.name,
          unique: idx.unique === 1,
          origin: idx.origin,
          columns: xCols.map((c) => c.name),
          columnDetails: xCols.map((c) => ({
            name: c.name,
            direction: c.desc === 1 ? "DESC" : "ASC",
          })),
        };
      });
      return { engine: "sqlite", table: full, indexes };
    } finally {
      db.close();
    }
  }

  if (conn.engine === "postgres") {
    const schemaFilter = schema ? `schemaname = '${schema}'` : "schemaname = current_schema()";
    const sql = `SELECT indexname, indexdef FROM pg_indexes WHERE ${schemaFilter} AND tablename = '${table}' ORDER BY indexname;`;
    const out = runCliClient("psql", [conn.target, "-X", "-A", "-F", "\t", "-c", sql], {
      PGOPTIONS: "-c default_transaction_read_only=on",
    });
    return { engine: "postgres", table: full, indexes: parseCsvOrTsvLines(out, "\t") };
  }

  if (conn.engine === "mysql") {
    const out = runCliClient("mysql", ["--batch", "-e", `SHOW INDEX FROM ${table};`, conn.target]);
    return { engine: "mysql", table: full, indexes: parseCsvOrTsvLines(out, "\t") };
  }

  const sql = `SELECT i.name AS index_name, i.type_desc, i.is_unique FROM sys.indexes i INNER JOIN sys.tables t ON i.object_id = t.object_id WHERE t.name = '${table}' AND i.name IS NOT NULL`;
  const out = runCliClient("sqlcmd", ["-S", conn.target, "-s", "\t", "-W", "-Q", sql]);
  return { engine: "sqlserver", table: full, indexes: parseCsvOrTsvLines(out, "\t") };
}

export async function explainQuery({ engine, target, sql } = {}) {
  const conn = resolveConnection({ engine, target });
  const checked = assertReadOnlySql(sql);
  const queryToExplain = checked.verb === "EXPLAIN" ? checked.normalizedSql : `EXPLAIN ${checked.normalizedSql}`;

  if (conn.engine === "sqlite") {
    const db = await openSqliteReadOnly(conn.target);
    try {
      const sqliteExplain = checked.verb === "EXPLAIN" ? checked.normalizedSql : `EXPLAIN QUERY PLAN ${checked.normalizedSql}`;
      const plan = db.prepare(sqliteExplain).all();
      return { engine: "sqlite", sql: checked.normalizedSql, plan };
    } finally {
      db.close();
    }
  }

  if (conn.engine === "postgres") {
    const out = runCliClient("psql", [conn.target, "-X", "-A", "-c", `${queryToExplain};`], {
      PGOPTIONS: "-c default_transaction_read_only=on",
    });
    return { engine: "postgres", sql: checked.normalizedSql, planText: out.trim() };
  }

  if (conn.engine === "mysql") {
    const out = runCliClient("mysql", ["--batch", "-e", `${queryToExplain};`, conn.target]);
    return { engine: "mysql", sql: checked.normalizedSql, plan: parseCsvOrTsvLines(out, "\t") };
  }

  const out = runCliClient("sqlcmd", [
    "-S",
    conn.target,
    "-Q",
    `SET SHOWPLAN_TEXT ON; ${checked.normalizedSql}`,
  ]);
  return { engine: "sqlserver", sql: checked.normalizedSql, planText: out.trim() };
}

export async function selectReadonly({ engine, target, sql, maxRows = 100 } = {}) {
  const conn = resolveConnection({ engine, target });
  const checked = assertReadOnlySql(sql);
  const cap = Math.min(Math.max(Number(maxRows) || 100, 1), 500);

  if (conn.engine === "sqlite") {
    const db = await openSqliteReadOnly(conn.target);
    try {
      const stmt = db.prepare(checked.normalizedSql);
      const allRows = stmt.all();
      const truncated = allRows.length > cap;
      const rows = truncated ? allRows.slice(0, cap) : allRows;
      return {
        engine: "sqlite",
        rowCount: rows.length,
        truncated,
        maxRows: cap,
        rows,
      };
    } finally {
      db.close();
    }
  }

  if (conn.engine === "postgres") {
    const wrapped = `SELECT * FROM (${checked.normalizedSql}) AS _q LIMIT ${cap + 1};`;
    const out = runCliClient("psql", [conn.target, "-X", "-A", "-F", "\t", "-c", wrapped], {
      PGOPTIONS: "-c default_transaction_read_only=on",
    });
    const parsed = parseCsvOrTsvLines(out, "\t");
    const truncated = parsed.length > cap;
    const rows = truncated ? parsed.slice(0, cap) : parsed;
    return { engine: "postgres", rowCount: rows.length, truncated, maxRows: cap, rows };
  }

  if (conn.engine === "mysql") {
    const wrapped = `SELECT * FROM (${checked.normalizedSql}) AS _q LIMIT ${cap + 1};`;
    const out = runCliClient("mysql", ["--batch", "-e", wrapped, conn.target]);
    const parsed = parseCsvOrTsvLines(out, "\t");
    const truncated = parsed.length > cap;
    const rows = truncated ? parsed.slice(0, cap) : parsed;
    return { engine: "mysql", rowCount: rows.length, truncated, maxRows: cap, rows };
  }

  const wrapped = `SELECT TOP (${cap + 1}) * FROM (${checked.normalizedSql}) AS _q`;
  const out = runCliClient("sqlcmd", ["-S", conn.target, "-s", "\t", "-W", "-Q", wrapped]);
  const parsed = parseCsvOrTsvLines(out, "\t");
  const truncated = parsed.length > cap;
  const rows = truncated ? parsed.slice(0, cap) : parsed;
  return { engine: "sqlserver", rowCount: rows.length, truncated, maxRows: cap, rows };
}
