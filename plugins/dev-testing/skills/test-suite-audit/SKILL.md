---
name: test-suite-audit
description: >-
  Use this skill when the user asks to audit, review, or assess the quality of
  an existing test suite for F.I.R.S.T. compliance, flakiness, over-mocking,
  execution speed, assertion quality, or coverage gaps.
---

# Test Suite Quality & F.I.R.S.T. Audit

Evaluate an existing test suite systematically and produce an actionable hardening plan.

## Steps

1. **Inventory Test Setup & Run Static F.I.R.S.T. Scan**
   - Invoke `detect_test_setup` (`{ rootDir }`) and `audit_test_first_smells` (`{ rootDir, maxFindings }`) (or run `node <plugin-tools>/cli.mjs setup .` and `audit .`). Always pass `rootDir` explicitly.
   - Load [first-audit-rubric.md](./references/first-audit-rubric.md).

2. **Inspect Flagged Tests & Critical Production Coverage**
   - Verify each hit from `audit_test_first_smells` in context (dismiss safe patterns such as intentional retry/backoff unit tests using fake timers).
   - Delegate deep read-only inspection to `test-auditor` when auditing a medium/large suite.
   - Cross-check production risk areas (authz/tenancy, persistence/transactions, billing/state transitions, error handling) against existing test files to identify missing coverage.

3. **Deliver Prioritized Audit Report**
   - Group findings by F.I.R.S.T. principle and severity (`[HIGH]`, `[MEDIUM]`, `[LOW]`) with `file:line`, failure/flake mechanism, and concrete refactoring snippet.
   - Summarize **Quick De-Flake Wins** vs **Structural Test Improvements**.
