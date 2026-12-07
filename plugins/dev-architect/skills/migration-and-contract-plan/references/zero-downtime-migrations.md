# Zero-Downtime Database Migrations (Expand-Contract)

Rules and lock-safe DDL practices for live enterprise databases during rolling deploys (`N` and `N-1` app versions running simultaneously).

## 1. The Expand-Contract Pattern
Never couple a breaking schema change with code that drops or renames in a single release:
1. **Expand (Migration 1)**: Add new nullable columns, new tables, or new indexes online. Existing `N-1` app code continues reading/writing old columns safely.
2. **Dual-Write & Backfill (App Deploy 1 + Batch Job)**: New code writes **both** old and new columns (reads old or falls back gracefully). Run throttled batch backfill (`UPDATE ... WHERE id BETWEEN ... LIMIT 1000` with short pauses) so replication lag and locks stay minimal.
3. **Verify & Switch Reads (App Deploy 2)**: Validate zero nulls / parity between old and new columns; switch reads to the new column/table. Add `NOT NULL` / `CHECK` constraints safely once backfill is 100% complete.
4. **Contract (Migration 2 — separate later release)**: Stop writing legacy column, then drop it only after rollback window has passed and no `N-1` code or downstream ETL still reads it.

## 2. Lock-Safe DDL by Engine
- **PostgreSQL**:
  - `CREATE INDEX CONCURRENTLY` / `DROP INDEX CONCURRENTLY` (cannot run inside a transaction block; configure Flyway/Liquibase/Goose `no-transaction` when needed).
  - Adding `NOT NULL` on large tables: add `CHECK (col IS NOT NULL) NOT VALID`, then `ALTER TABLE ... VALIDATE CONSTRAINT ...` (avoids long `ACCESS EXCLUSIVE` scan lock; on PG 12+, `SET NOT NULL` can reuse a validated check constraint).
  - Set `lock_timeout = '3s'` and `statement_timeout` on DDL migrations so a blocked `ALTER TABLE` fails fast instead of queuing every normal query behind it.
- **MySQL / MariaDB**:
  - Prefer `ALGORITHM=INPLACE, LOCK=NONE` (or online DDL tools like `gh-ost` / `pt-online-schema-change` for large table rebuilds/type changes).
- **SQL Server**:
  - Use `ONLINE = ON` for index builds where supported; watch schema-modification locks (`Sch-M`) on `ALTER TABLE`.

## 3. Tooling Notes (Java / .NET / Go / PHP)
- **Flyway / Liquibase**: Keep migrations immutable once applied; never edit checksum-tracked historical migrations. Use separate non-transactional files for `CONCURRENTLY`.
- **EF Core**: Always review generated `Migration` classes (`AddColumn`, `AlterColumn`, `DropColumn`)—never auto-apply `Migrate()` blindly at multi-replica startup without a distributed lock or dedicated migration job.
- **Goose / golang-migrate**: Tag non-transactional Postgres migrations explicitly (`-- +goose NO TRANSACTION`).
- **Laravel Migrations**: Avoid chaining destructive `dropColumn`/`renameColumn` with production code in the same deploy; split into separate PRs/releases.
