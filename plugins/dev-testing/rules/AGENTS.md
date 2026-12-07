# Dev Testing & Quality Standards (F.I.R.S.T.)

When designing, writing, or auditing automated tests (Unit, Integration, Functional, or E2E), follow these engineering guardrails:

1. **Enforce F.I.R.S.T. Principles**
   - **Fast**: unit tests run in milliseconds with zero real network/disk waits; slow suites kill feedback loops.
   - **Isolated / Independent**: every test sets up and cleans up its own state; never rely on execution order or shared mutable globals.
   - **Repeatable**: inject clocks, ID generators, and random seeds; never hit live third-party endpoints or depend on local machine timezone/locale.
   - **Self-Validating**: assert concrete behavioral outcomes and state transitions—never rely on manual log inspection or assertionless smoke execution.
   - **Timely / Thorough**: write tests alongside production changes covering happy paths, edge boundaries, concurrency/idempotency, and error paths.

2. **Test Pyramid & Layer Discipline**
   - **Unit**: pure domain rules, state transitions, validation, and edge cases.
   - **Integration**: real persistence/SQL/migrations, serialization, and DI wiring using isolated containers/ephemeral DBs (`Testcontainers`, `WebApplicationFactory`, `httptest`, SQLite/Docker).
   - **Functional / API Contract**: full request-to-response HTTP/event contracts and authz boundaries.
   - **E2E**: keep lean and focused strictly on critical end-to-end user journeys.

3. **Ban Flaky & Low-Signal Anti-Patterns**
   - Never use fixed sleeps (`Thread.sleep`, `Task.Delay`, `time.Sleep`, `sleep`) for async synchronization—use deterministic conditions, latches, or polling with bounded timeouts.
   - Avoid over-mocking internals (mocking the unit's own helpers or mirroring implementation line-by-line instead of verifying observable behavior).
   - Never silently skip broken tests without an explicit tracked reason, and reproduce bug fixes with a failing regression test first.
