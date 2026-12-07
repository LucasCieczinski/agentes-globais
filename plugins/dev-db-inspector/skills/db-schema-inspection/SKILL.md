---
name: db-schema-inspection
description: >-
  Use this skill when the user asks to inspect database tables, foreign keys,
  indexes, query execution plans (EXPLAIN), or run safe read-only SQL checks
  against SQLite, PostgreSQL, MySQL, or SQL Server.
---

# Read-Only Database Schema & Query Plan Inspection

Inspect real database schemas, indexes, and execution plans safely using strict read-only SQL guards.

## Steps

1. **Inspect Schema & Indexes**
   - Load [query-plan-guide.md](./references/query-plan-guide.md).
   - Run `list_tables` (`{ engine, target }`), `describe_table` (`{ engine, target, tableName }`), and `list_indexes` (`{ engine, target, tableName }`) via `dev-db-inspector-tools` (or `node <plugin-tools>/cli.mjs tables|describe|indexes`).
   - Review data types, foreign keys, check constraints, uniqueness constraints, and existing composite indexes.

2. **Validate & Analyze Queries**
   - Always validate custom SQL with `validate_readonly_sql` (`{ sql }`), or run `node <plugin-tools>/cli.mjs validate "<sql>"` if disabled in the MCP panel (note: `explain_query` and `select_readonly` also enforce the exact same read-only SQL guard internally).
   - Run `explain_query` (`{ engine, target, sql }`) on slow or suspicious queries and `select_readonly` (`{ engine, target, sql, maxRows }`) strictly capped.

3. **Deliver Actionable Tuning Advice**
   - Optionally delegate deep analysis to `db-inspector` in `read-only` mode.
   - Report findings with concrete `EXPLAIN` evidence, non-SARGable predicate fixes, and lock-safe index creation notes.
