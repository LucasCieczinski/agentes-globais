# Enterprise Backend Architecture Patterns & Trade-Offs

Reference cheat sheet for evaluating common backend design decisions.

## 1. Modular Monolith vs. Microservices
- **Prefer a Modular Monolith** when: a single team or small group of teams owns the product, domain boundaries are still evolving, ACID transactions across closely related entities simplify invariants, and operational overhead of multi-service tracing/deployments isn't justified yet.
  - *Guardrail*: enforce strict module boundaries (separate packages/namespaces, public module facades, no cross-module repository/table joins) so extraction later is cheap.
- **Consider Service Extraction** when: independent scaling profiles conflict dramatically (e.g., CPU-heavy media/PDF worker vs low-latency API), distinct teams collide on release cadence, or strict security/compliance isolation demands separate runtimes and credentials.

## 2. Dual-Write Problem & Transactional Outbox
- **Anti-pattern**: `db.save(order)` followed by `kafka.publish(OrderCreated)` in the same request. If the broker fails or the process crashes in between, DB and event stream diverge silently; if `kafka.publish` runs *inside* the DB transaction, slow broker I/O exhausts DB connection pools.
- **Transactional Outbox**: persist the domain state and an `outbox_events` row in the **same local ACID transaction**; a separate poller or CDC relay (e.g., Debezium) publishes pending rows to the broker and marks them published.
  - *Requirement*: consumers **must be idempotent** (deduplicate by `eventId`), because Outbox guarantees *at-least-once* delivery.

## 3. Distributed Workflows: Saga vs. Synchronous Orchestration
- **Synchronous orchestration** fits short, low-latency internal queries, not multi-party side effects (payment + inventory + email).
- **Choreography vs. Orchestration Saga**:
  - *Choreography* (events between services) decouples senders but makes end-to-end state hard to trace as steps grow.
  - *Orchestration* (explicit state machine / workflow table) centralizes retries, timeouts, and **compensating actions** (`refundPayment`, `releaseStock`). Always model states explicitly (`PENDING -> RESERVED -> CONFIRMED | COMPENSATING -> FAILED`).

## 4. Caching Strategies & Pitfalls
- **Cache-Aside**: simple, works for read-heavy data with tolerable staleness; protect hot keys against **cache stampede** (singleflight/coalescing, jittered TTLs) and negative lookups (short TTL for missing keys).
- **Rules**: never cache authorization/tenant permissions with long TTLs without explicit invalidation; keep payloads versioned by key prefix (`v2:user:{id}`) so rolling deploys don't deserialize incompatible formats.

## 5. Multi-Tenancy Data Isolation
- **Shared DB + `tenant_id` column** (most cost-effective): require `tenant_id` in composite primary/unique keys and indexes, enforce tenant scoping in a central repository/query filter (or PostgreSQL RLS), and never read `tenant_id` from unverified client payloads.
- **Schema-per-tenant / DB-per-tenant**: stronger physical isolation and per-tenant backup/restore, at the cost of connection-pool multiplication and migration fan-out complexity.
