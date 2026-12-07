# Enterprise Backend Reliability & Quality Checklist

Use this reference when auditing an existing service, worker, or module for production readiness and technical debt.

## 1. Persistence & Transaction Boundaries
- **Short transactions**: DB transactions open only for local SQL work—no outbound HTTP, gRPC, email, or synchronous queue waits inside a transaction.
- **Connection pool pressure**: Pool sizes aligned with DB limits and worker concurrency; no leaked connections/cursors in exception paths.
- **Query scale**: No N+1 loops, no unbounded `SELECT *` on growing tables, pagination uses stable sort keys, and hot filter/join columns are indexed.
- **Migration safety**: Schema migrations are additive/backward-compatible with N-1 application versions during rolling deploys.

## 2. Concurrency, Lifecycle & Resource Management
- **Cancellation propagation**: Request disconnects or job timeouts propagate (`CancellationToken` / `context.Context` / reactor cancel) all the way to DB and HTTP calls.
- **Bounded parallelism**: Fan-outs use bounded worker pools / semaphores (`errgroup.SetLimit`, `SemaphoreSlim`, bounded `ExecutorService`) rather than spawning unbounded tasks per item.
- **Graceful shutdown**: HTTP servers and queue consumers stop accepting new work, drain in-flight requests within a shutdown grace period, and close pools cleanly.
- **Stateless workers/beans**: No per-request state stored in singleton fields or long-lived static caches without eviction/TTL and thread safety.

## 3. Resilience & Distributed Consistency
- **Timeouts everywhere**: Connect, read, and total call deadlines configured explicitly on HTTP clients, DB pools, Redis, and RPC clients.
- **Idempotency & deduplication**: Payment, order, billing, and webhook/consumer handlers handle duplicate deliveries safely using idempotency keys or DB unique constraints.
- **Dual-write safety**: Avoid updating DB and publishing a broker event without Transactional Outbox or explicit compensation when consistency matters.
- **Retry discipline**: Only retry transient errors (`429`, `503`, timeouts) on idempotent calls with capped attempts and jittered exponential backoff; never retry `4xx` validation/auth errors.

## 4. Architecture, Contracts & Observability
- **Clean boundaries**: Domain logic independent of HTTP framework details; persistence entities decoupled from external API contracts.
- **Failure-path logging**: Errors logged once at the handling boundary with correlation ID, operation name, and redacted context—never swallowed or logged three times up the stack.
- **Health & readiness**: `/health/live` (process up) separated from `/health/ready` (critical dependencies reachable without hammering external third parties).
