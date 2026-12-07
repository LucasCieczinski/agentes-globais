# ADR Template (Architecture Decision Record)

Use this concise structure for focused, high-clarity technical decisions.

```markdown
# ADR-XXXX: <Short Decision Title>

- **Status**: Proposed | Accepted | Deprecated | Superseded by ADR-YYYY
- **Date**: YYYY-MM-DD
- **Owners**: <Team / Authors>
- **Scope**: <Service / Module / Repository>

## 1. Context & Problem Statement
What technical or business problem are we solving? Include observed constraints from the codebase (e.g., `file:line`), current load/latency drivers, and what happens if we do nothing.

## 2. Decision Drivers
- Driver 1 (e.g., must preserve transactional consistency for ledger writes)
- Driver 2 (e.g., zero new stateful infrastructure in phase 1)
- Driver 3 (e.g., reversible without downtime)

## 3. Considered Options

### Option A: <Simplest Viable Approach>
- **How it works**: ...
- **Pros**: ...
- **Cons / Risks**: ...

### Option B: <Alternative Approach>
- **How it works**: ...
- **Pros**: ...
- **Cons / Risks**: ...

### Option C (optional): <Third Alternative>
- ...

## 4. Decision Outcome
Chosen option: **Option X**, because ...

### Consequences
- **Positive**: ...
- **Negative / Trade-offs Accepted**: ...
- **Follow-up Actions & Guardrails**: ...

## 5. Failure Modes & Rollback
- **Failure scenario**: ... -> **Mitigation**: ...
- **Rollback plan**: How to revert safely if production metrics degrade.
```
