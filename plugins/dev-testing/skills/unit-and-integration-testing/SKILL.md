---
name: unit-and-integration-testing
description: >-
  Use this skill when the user asks to design, write, or improve unit tests,
  integration tests, functional/API contract tests, or E2E tests following
  F.I.R.S.T. principles across Java/Spring, C#/.NET, Go, PHP, Node/TS, or Python.
---

# Unit, Integration, Functional & E2E Testing

Design and implement high-signal, deterministic automated tests aligned with F.I.R.S.T. and the repository's real conventions.

## Steps

1. **Detect Test Stack & Existing Conventions**
   - Call `detect_test_setup` (`{ rootDir }`) (or run `node <plugin-tools>/cli.mjs setup .`) to inspect installed test frameworks, directory structure, and runnable commands. Always pass `rootDir` explicitly.
   - Read 1–2 existing test files in the repository so new tests match established naming, fixture builders, and assertion libraries.

2. **Load Only the Relevant Testing References**
   - Always apply F.I.R.S.T. fundamentals: [first-principles.md](./references/first-principles.md).
   - For layer boundaries (Unit vs Integration vs Functional vs E2E): [test-pyramid-e2e.md](./references/test-pyramid-e2e.md).
   - For stack-specific patterns (Java/JUnit 5/Testcontainers, C#/xUnit/WebApplicationFactory, Go `testing`/`httptest`/`-race`, PHP Pest/PHPUnit, Node/Playwright): [enterprise-testing-stacks.md](./references/enterprise-testing-stacks.md).

3. **Design Before Coding (Optionally via `test-architect`)**
   - Cover: happy path, boundary/empty/null inputs, error/timeout handling, idempotency/concurrency (where applicable), and authorization/tenant boundaries.
   - Mock only external I/O boundaries when writing unit tests; use real DBs/containers/in-process HTTP servers for integration & functional tests rather than mocking SQL/ORMs.

4. **Implement & Verify Deterministically**
   - Follow Arrange–Act–Assert (Given–When–Then) with zero fixed sleeps, zero shared mutable state, and specific assertions.
   - Execute the target test command and verify all new/updated tests pass cleanly.
