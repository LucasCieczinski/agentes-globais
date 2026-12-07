---
name: code-quality-audit
description: >-
  Use this skill when the user asks to evaluate code quality, technical debt,
  reliability, concurrency, database/ORM performance, or refactoring priorities
  for an existing service, module, or codebase (not just a single PR diff).
---

# Enterprise Backend Quality & Reliability Audit

Evaluate a codebase or module holistically for production reliability, scalability, maintainability, and actionable refactoring priorities.

## Steps

1. **Profile the Repository & Architecture**
   - Call `detect_project_stack` (`{ rootDir }`, or `node <plugin-tools>/cli.mjs stack .`) to identify languages, frameworks, ORMs, migration tools, and test frameworks. Always pass `rootDir` explicitly.
   - Read entrypoints (controllers, handlers, workers), domain services, persistence repositories, and configuration/DI wiring to understand runtime boundaries.

2. **Load Reliability Reference & Inspect Key Pillars**
   - Consult [reliability-checklist.md](./references/reliability-checklist.md).
   - Optionally run `scan_security_smells` to surface static reliability & security signals across the target directory.
   - Evaluate the service across 5 pillars:
     1. **Persistence & Transactions** (tx scope, N+1, pagination, locking, migration safety).
     2. **Concurrency & Async Safety** (thread/goroutine leaks, deadlocks, mutable singletons, cancellation).
     3. **Resilience & Failure Modes** (timeouts, retries + jitter, idempotency, outbox/dual-writes, graceful shutdown).
     4. **Architecture & Maintainability** (layer boundaries, DTO separation, cohesion, error semantics, config hygiene).
     5. **Observability & Testability** (structured logging, metrics/tracing hooks, critical test coverage).

3. **Build a Risk-Ranked Hardening & Refactoring Plan**
   - Delegate to `backend-quality-auditor` (if subagents are available) or complete the audit directly in read-only mode.
   - Cite exact `file:line` evidence and explain concrete failure modes under load or partial failure.
   - Organize recommendations into:
     - **Quick Wins** (high impact, low blast radius—timeouts, `AsNoTracking`, closing resources, fixing tx scope).
     - **Structural Refactors** (decomposing god services, introducing Outbox/idempotency, isolating domain from ORM entities), ranked by **Risk × Effort**.
