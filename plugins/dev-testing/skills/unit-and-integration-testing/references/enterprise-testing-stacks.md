# Enterprise Backend & Web Testing Stack Patterns

Idiomatic conventions for the main target stacks.

## Java (JUnit 5 + Mockito + Testcontainers / Spring Boot)
- Prefer constructor injection so unit tests instantiate services directly without `@SpringBootTest`.
- Use `@WebMvcTest` for controller slice validation/authz and `@DataJpaTest` + `@Testcontainers` (PostgreSQL/MySQL) for real repository/migration tests; avoid H2 pretending to be Postgres when using native SQL/JSONB.
- Include architectural fitness functions (`ArchUnit` / `CleanArchitectureTest`) to enforce domain-hexagonal boundaries continuously in CI.
- Replace `Thread.sleep` with `Awaitility.await().atMost(...)`.

## C# / .NET (xUnit + FluentAssertions / WebApplicationFactory)
- Use `WebApplicationFactory<Program>` + `Testcontainers` (or SQLite in-memory only for simple EF models) for full HTTP functional tests; inject `TimeProvider` (.NET 8+) for deterministic clocks.
- Avoid `Task.Delay` polling in tests; prefer `TaskCompletionSource` or bounded `Polly`/async polling helpers.
- Run with `dotnet test --filter ...` and inspect `.trx` with `--logger trx` for failure triage.

## Go (`testing` + `httptest` + `testify`)
- Use table-driven tests (`t.Run(tc.name, func(t *testing.T) { ... })`) with `t.Helper()` in test helpers and `t.Cleanup(...)` for teardown.
- Use `httptest.NewServer` for outbound HTTP clients and `net.Listen("tcp", "127.0.0.1:0")` for ephemeral ports.
- Always run concurrency-sensitive tests with `go test -race ./...` and `-count=1` to bypass test cache when validating fixes.

## PHP (Pest / PHPUnit + Laravel / Symfony)
- Use `RefreshDatabase` / `DatabaseTransactions` cleanly in feature tests and `Http::fake()` / `Bus::fake()` / `Queue::fake()` for external boundaries.
- Use `Carbon::setTestNow(...)` (or PSR-20 `ClockInterface`) for deterministic time assertions.

## Node / TypeScript, Angular & E2E (Vitest / Jest / Playwright)
- Use `node:test` or `vitest` with fake timers (`vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 0, 1))`) for timeout/retry/date logic.
- **Angular (Signals + Standalone + Vitest/jsdom)**: test components and services via `TestBed` + `provideHttpClient()` + `provideHttpClientTesting()` (`HttpTestingController`), flush `TestBed.flushEffects()` or `fixture.detectChanges()` after `signal.set(...)`, and assert `req.flush(...)` / `httpMock.verify()`.
- In Playwright E2E, rely on auto-retrying web-first assertions (`await expect(page.getByRole(...)).toBeVisible()`), trace-on-failure (`trace: 'on-first-retry'`), and isolated storageState/users per worker.
