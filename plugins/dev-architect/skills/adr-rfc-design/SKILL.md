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
   - Call `map_architecture_overview` (`{ rootDir }`) and `analyze_module_dependencies` (`{ rootDir }`) if available (always pass `rootDir` explicitly; if `analyze_module_dependencies` is disabled in the MCP panel, run `node <plugin-tools>/cli.mjs deps .` or inspect module imports directly).
   - Check if the repository already defines a local ADR/RFC template (e.g., `docs/adr/ADR-000-*.md`) and follow that format/numbering when present.
   - Clarify drivers: scale/latency targets, consistency model, team ownership, infra primitives already running in production, and reversibility.

2. **Load Only the Matching Template & Pattern Reference**
   - If the repository has no existing ADR/RFC template, use [adr-template.md](./references/adr-template.md) for a focused choice or [rfc-template.md](./references/rfc-template.md) for a cross-cutting feature design.
   - When evaluating distributed/enterprise patterns (Modular Monolith vs Microservices, Outbox, Saga, CQRS, Caching, Multi-Tenancy): consult [enterprise-patterns.md](./references/enterprise-patterns.md).

3. **Compare Realistic Alternatives & Stress-Test Failures**
   - Present at least **2 concrete options** (always including the simplest viable approach using existing stack primitives).
   - Explicitly examine failure modes: partial failures, duplicate messages/retries, timeouts, lock contention, backward compatibility (`N` vs `N-1`), and rollback strategy.
   - Optionally delegate trade-off review to `system-architect` in `read-only` mode.

4. **Deliver Document**
   - Present the complete ADR/RFC cleanly (citing verified `file:line` references where existing code is affected) and ask whether the user wants it saved into the repository (e.g., `docs/adr/NNNN-...md` or `docs/rfcs/...`).
