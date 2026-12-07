---
name: migration-and-contract-plan
description: >-
  Use this skill when the user asks to plan a zero-downtime database migration
  (Expand-Contract), evolve an API or event contract without breaking consumers,
  design REST/gRPC/webhook specs, or prepare a phased rollout and rollback plan.
---

# Zero-Downtime Migrations & Contract Evolution

Design safe, backward-compatible database and API/event changes for live production services where `N` and `N-1` versions run concurrently.

## Steps

1. **Inspect Current Schemas & Exposed Contracts**
   - Call `extract_api_endpoints` (`{ rootDir }`, or `node <plugin-tools>/cli.mjs endpoints .`) and inspect existing DB migrations, ORM entities, OpenAPI/Proto/event schemas, and consumers. Always pass `rootDir` explicitly.
   - Identify every running reader/writer (`API instances`, `background workers`, `BI/ETL jobs`, `external webhook/event consumers`), and preserve established legacy `/api/v1` error envelopes unless planning an explicit versioned migration to RFC 9457.

2. **Load Relevant Standards**
   - For database schema or data migrations: load [zero-downtime-migrations.md](./references/zero-downtime-migrations.md).
   - For HTTP/REST, gRPC, or async event contract design/changes: load [api-contract-standards.md](./references/api-contract-standards.md).

3. **Apply Expand-Contract & Compatibility Checks**
   - Break breaking changes (renaming/dropping columns, adding `NOT NULL`, changing column types, renaming/removing JSON/event fields, tightening validation) into safe deploy phases:
     - **Phase 1 (Expand)**: additive nullable schema/fields; code tolerates old & new shapes.
     - **Phase 2 (Dual-Write / Backfill)**: populate new columns/fields in batches with throttling; verify parity.
     - **Phase 3 (Switch Reads & Enforcements)**: swap reads, add `NOT NULL` / constraints safely after verification.
     - **Phase 4 (Contract)**: remove legacy columns/fields only after all `N-1` instances and external consumers have drained.
   - Optionally delegate contract review to `api-contract-designer` in `read-only` mode.

4. **Deliver Phased Rollout & Rollback Runbook**
   - Output exact phases, DDL/contract notes, verification queries/metrics, and safe rollback boundaries for each deploy step.
