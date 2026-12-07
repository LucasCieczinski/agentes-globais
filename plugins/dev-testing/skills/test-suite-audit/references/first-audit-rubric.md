# F.I.R.S.T. Test Audit Rubric

Use this checklist when auditing an existing test suite.

| Principle | Red Flags to Inspect | Concrete Remedy |
| :--- | :--- | :--- |
| **Fast** | Fixed sleeps (`Thread.sleep`, `Task.Delay`, `time.Sleep`), heavy app/DB boot for pure math/validation | Extract pure logic to unit tests; use condition waiters or fake clocks |
| **Isolated** | `@Order` / `TestCaseOrderer`, shared static/module fields mutated without reset, fixed temp filenames or ports | Per-test fixtures, ephemeral ports (`:0`), transaction rollback or isolated schema |
| **Repeatable** | `new Date()`/`DateTime.Now`/`time.Now()` without tolerance/injection, unseeded `Random`, external HTTP URLs (`https://...` in tests) | Inject `Clock`/`TimeProvider`, seed PRNGs, mock/stub external HTTP via local server |
| **Self-Validating** | Test methods without assertions, `assertNotNull(res)` only, broad `try { ... } catch (Exception ignored) {}`, skipped tests (`@Disabled`, `Skip`, `.skip`) | Assert concrete values/state/errors; use `assertThrows`/`ExpectException`; remove or fix skips |
| **Timely / Thorough** | Happy-path-only coverage, missing negative/authz/boundary tests, over-mocking internal classes (`verifyNoMoreInteractions` on every helper) | Test observable contracts and edge cases; mock only true architectural boundaries |
