# Failure Triage & Flake Diagnosis Guide

## 1. Triaging Failing Suites Without Noise
- **Fix the root domino first**: if 25 tests fail with `Connection refused` or `Missing DI service`, isolate that single setup failure before inspecting individual test cases.
- **Separate contract bugs from test bugs**: verify the intended business requirement in specs/callers before changing a failing assertion.

## 2. Diagnosing Intermittent Flakes
- **Timing & Async**: replace sleeps with latches/events/polling (`Awaitility`, `eventually`, web-first Playwright assertions).
- **Concurrency & Races**: run `go test -race -count=10`, `./mvnw test -Dtest=ClassName#methodName` (or `@RepeatedTest(10)` in JUnit 5 / `./gradlew test --tests ...`), or stress-run parallel workers (`dotnet test`, `vitest --repeat=10`). Look for unsynchronized maps, shared singletons, or unawaited background tasks.
- **State Leakage**: run the flaky test alone vs right after another test in the same class/suite; check static caches, environment variable mutations (`t.Setenv`), and DB rows not cleaned up on failure.
- **Time & Locale**: test across midnight UTC vs local TZ (`-03:00`) and leap/DST boundaries with an injected fake clock.

## 3. Regression Test Discipline
1. Write a failing test capturing the exact bug trigger.
2. Watch it fail for the expected reason.
3. Implement the minimal fix.
4. Confirm the regression test and full suite pass.
