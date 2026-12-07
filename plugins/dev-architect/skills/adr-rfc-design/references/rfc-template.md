# Technical RFC Template (Request for Comments)

Use this structure for larger feature designs, cross-module changes, or new integrations.

```markdown
# RFC-XXXX: <Feature / System Design Title>

- **Status**: Draft | In Review | Approved | Implemented
- **Authors**: <Names>
- **Target Services / Modules**: <Names>

## 1. Summary
2–4 sentences explaining what is being built, why now, and the core architectural approach.

## 2. Goals & Non-Goals
- **Goals**: Concrete functional and non-functional targets.
- **Non-Goals**: Explicitly out of scope for this iteration.

## 3. Current State & Constraints
Describe existing modules, data ownership, and integration surfaces (citing verified `file:line` paths).

## 4. Proposed Design
- **Architecture & Data Flow**: Step-by-step flow (include a Mermaid sequence or flowchart diagram).
- **Module / Service Boundaries**: Who owns which tables, invariants, and APIs.
- **API / Event Contracts**: Key endpoints, schemas, idempotency keys, and error semantics.
- **Data Model & Migrations**: Schema changes and Expand-Contract rollout plan if live tables are altered.

## 5. Alternatives Considered
Comparison table of Option A vs Option B (Complexity, Consistency, Latency, Operational Cost, Reversibility).

## 6. Reliability, Security & Observability
- **Failure Modes**: Downstream outage, duplicate delivery, partial writes, timeout behavior.
- **Security**: AuthN/AuthZ, tenant isolation, PII/secret handling, rate limits.
- **Observability**: Key metrics (latency, error rate, queue lag), structured logs, alerts.

## 7. Rollout & Rollback Plan
1. Schema expand -> 2. Dual-write / feature-flagged rollout -> 3. Backfill/verify -> 4. Cleanup.
Include exact feature flags and safe rollback conditions.

## 8. Open Questions
List unresolved product/infra decisions with owners.
```
