# General & Enterprise Backend Review Checklist

Use this baseline checklist on every backend or full-stack code review.

## 1. Correctness & Edge Cases
- Null / `nil` / empty collection / empty string handling at boundaries.
- Integer overflow, floating-point money calculations (require `BigDecimal` / `decimal` / integer minor units), and timezone conversions (require UTC storage + explicit offsets).
- Off-by-one pagination (`limit`/`offset` or cursor boundaries) and duplicate items when sorting without deterministic tie-breakers (e.g., `ORDER BY created_at DESC, id DESC`).
- Partial failure in multi-step operations: what happens if step 2 of 3 fails after step 1 already mutated external state?

## 2. API Contracts & Compatibility
- Backward compatibility for HTTP JSON fields, enums, query params, status codes, gRPC/proto tags, and queue event schemas.
- Input validation at the boundary: lengths, ranges, allowed enum values, max array/batch size, max upload size.
- Explicit separation between internal persistence models and public request/response DTOs.

## 3. Persistence, Transactions & Migrations
- Keep DB transactions strictly around DB reads/writes—never perform HTTP/gRPC calls, file uploads, or external broker waits inside an open DB transaction.
- Watch for N+1 queries inside loops; prefer batch lookups (`WHERE id IN (...)`) or controlled eager loading.
- Enforce bounded queries (explicit `LIMIT` / pagination) on list endpoints, exports, and background sweeps.
- Zero-downtime schema migrations: avoid adding `NOT NULL` columns without default/backfill, avoid dropping columns still read by running instances, and watch for full-table locks on large tables.

## 4. Concurrency, Resilience & Resource Lifecycle
- Explicit timeouts (connect + read/request) on every HTTP/RPC/DB client—never rely on infinite defaults.
- Retries only on idempotent operations (or with explicit idempotency keys), with bounded attempts and exponential backoff + jitter.
- Deterministic resource closing (`try-with-resources`, `using`, `defer Close()`, context managers) on files, DB cursors, streams, and locks.
- Shared mutable state (caches, counters, collections inside singleton services) must be thread-safe or avoided.

## 5. Observability & Tests
- Structured logs with correlation/request IDs and domain IDs—never log raw tokens, passwords, `Authorization` headers, cookies, or unmasked PII.
- Swallow-nothing rule: caught exceptions must either be handled meaningfully, rethrown with context, or logged with full error detail and escalated.
- New behavior and bug fixes include unit or integration tests covering both the happy path and key failure/boundary cases.
