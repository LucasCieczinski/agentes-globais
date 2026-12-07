# F.I.R.S.T. Testing Principles

Practical rules for writing reliable tests that teams actually trust.

## F — Fast
- Keep unit tests in memory (milliseconds total). Never spin up Docker containers, full HTTP servers, or `sleep()` inside unit tests.
- Split fast unit suites from slower integration/E2E suites using tags/profiles (`@Tag("integration")`, `[Trait("Category", "Integration")]`, `//go:build integration`) so local inner loops stay instant.

## I — Isolated / Independent
- Every test must run standalone and in **any order** (`--shuffle` / parallel workers).
- Create fresh per-test fixtures or isolated DB schemas/transactions rolled back after each test; avoid shared static counters, shared temp paths, or hardcoded TCP ports (`:8080` -> use `:0` ephemeral ports).

## R — Repeatable
- Deterministic across developer laptops, CI runners, timezones, and dates.
- Inject `Clock`/`TimeProvider` instead of calling `LocalDateTime.now()` / `DateTime.UtcNow` / `time.Now()` directly; seed PRNGs or use fixed fake IDs; never call live external APIs in automated suites (use `WireMock`, `httptest.Server`, `MockHttpMessageHandler`, or `Http::fake()`).

## S — Self-Validating
- Every test must automatically pass or fail via concrete assertions on return values, persisted state, emitted events, or HTTP status/body.
- Avoid `assertNotNull(result)` as the only check; verify exact domain invariants and error codes.

## T — Timely / Thorough
- Write tests alongside the feature or bug fix—not months later as afterthought boilerplate.
- Test boundaries (`0`, `-1`, `max`, empty list, duplicate request, expired token, unauthorized tenant) rather than duplicating 5 variations of the happy path.
