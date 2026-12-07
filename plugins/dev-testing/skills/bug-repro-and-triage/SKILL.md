---
name: bug-repro-and-triage
description: >-
  Use this skill when the user asks to analyze failing tests, parse JUnit/TRX/Go
  test reports, diagnose flaky CI failures, or write a deterministic regression
  test reproducing a bug before applying a fix.
---

# Bug Reproduction & Test Failure Triage

Turn noisy test failures and intermittent CI flakes into deterministic root-cause diagnoses and regression tests.

## Steps

1. **Parse Reports & Gather Context**
   - Call `parse_test_reports` (`{ rootDir, reportPaths }`) (or run `node <plugin-tools>/cli.mjs reports .`) when JUnit XML, `.NET TRX`, or `go test -json` reports exist, or read the concise failing test output. Always pass `rootDir` explicitly.
   - Consult [flake-and-repro-guide.md](./references/flake-and-repro-guide.md).

2. **Cluster & Classify Failures (Optionally via `failure-triage-analyst`)**
   - Group failures sharing one underlying exception or misconfiguration.
   - Inspect both the failing test and production code (`file:line`) to distinguish:
     - **Production Regression**: code violates expected invariant/contract.
     - **Stale Test**: intentional behavioral change left fixture outdated.
     - **Flake / Environment**: race condition, timing sleep, shared state, clock/timezone, or port conflict.

3. **Reproduce Before Fixing**
   - Write (or specify) a minimal failing regression test that reproduces the exact bug deterministically (using `-race` / repeated runs `-count=10` if concurrency-related).
   - Apply the minimal production fix, re-run the targeted test and broader suite, and confirm zero regressions.
