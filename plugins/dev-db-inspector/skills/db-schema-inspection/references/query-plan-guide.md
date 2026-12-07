# Query Plan & Index Inspection Guide

## 1. Reading `EXPLAIN` Output Quickly
- **SQLite (`EXPLAIN QUERY PLAN`)**: Watch for `SCAN <table>` (full table scan) vs `SEARCH <table> USING INDEX <idx>` or `USING COVERING INDEX`.
- **PostgreSQL (`EXPLAIN`)**: Watch `Seq Scan` on large tables, `Sort` with high memory/disk spill, `Hash Join` vs `Nested Loop` with large outer row estimates, and huge estimate-vs-actual discrepancies.
- **MySQL (`EXPLAIN`)**: Check `type` (`ALL` = full scan, `index` = full index scan, `range`/`ref`/`eq_ref`/`const`), `key`, `rows`, and `Extra` (`Using filesort`, `Using temporary`).
- **SQL Server**: Check Clustered Index Scan / Table Scan vs Index Seek and Key Lookups.

## 2. Common Causes of Missing Index Usage
- **Non-SARGable predicates**: wrapping indexed columns in functions (`WHERE LOWER(email) = ...`, `WHERE YEAR(created_at) = 2026`) or leading wildcards (`LIKE '%foo'`).
- **Implicit type conversion**: comparing `VARCHAR` column with numeric literal or `NVARCHAR` vs `VARCHAR`.
- **Composite index column order**: an index on `(tenant_id, status, created_at)` serves `tenant_id = ?`, `(tenant_id, status)`, and `(tenant_id, status, created_at)`, **not** standalone `status = ?`.
- **Unindexed foreign keys**: slowing down parent deletes/updates and child joins.
