---
name: adr-rfc-design
description: >-
  Use this skill when the user asks to design a new feature architecture, compare
  technical approaches, write an ADR (Architecture Decision Record) or RFC
  (Request for Comments), or evaluate trade-offs like monolith vs microservices,
  Outbox, Saga, CQRS, caching, or multi-tenancy.
---

# Architecture Decision Records (ADR) & Technical RFCs

Produce grounded, decision-ready ADRs, RFCs, and system design comparisons anchored in the repository's real constraints.

## Steps

1. **Inspect Existing Architecture & Constraints**
   - Call `map_architecture_overview` and `analyze_module_dependencies` if available (or inspect manifests, directory structure, DB setup, and related modules).
   - Clarify drivers: scale/latency targets, consistency model, team ownership, infra primitives already running in production, and reversibility.

2. **Load Only the Matching Template & Pattern Reference**
   - For a focused, single architectural choice (DB, library, pattern, boundary): use [adr-template.md](./references/adr-template.md).
   - For a cross-cutting feature or multi-service system design proposal: use [rfc-template.md](./references/rfc-template.md).
   - When evaluating distributed/enterprise patterns (Modular Monolith vs Microservices, Outbox, Saga, CQRS, Caching, Multi-Tenancy): consult [enterprise-patterns.md](./references/enterprise-patterns.md).

3. **Compare Realistic Alternatives & Stress-Test Failures**
   - Present at least **2 concrete options** (always including the simplest viable approach using existing stack primitives).
   - Explicitly examine failure modes: partial failures, duplicate messages/retries, timeouts, lock contention, backward compatibility (`N` vs `N-1`), and rollback strategy.
   - Optionally delegate trade-off review to `system-architect` in `read-only` mode.

4. **Deliver Document**
   - Present the complete ADR/RFC cleanly (citing verified `file:line` references where existing code is affected) and ask whether the user wants it saved into the repository (e.g., `docs/adr/NNNN-...md` or `docs/rfcs/...`).
