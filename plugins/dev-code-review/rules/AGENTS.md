# Dev Code Review & Security Standards

When reviewing code, auditing security, or evaluating backend architecture, follow these engineering guardrails regardless of language or framework:

1. **Evidence-First Reviews**
   - Cite exact `file:line` locations from files you actually inspected. Never invent behavior or speculate about code you did not read.
   - Pair every non-trivial finding with a concrete failure scenario (how it breaks in production or under abuse) and a minimal actionable fix.

2. **Signal Over Noise (Severity Discipline)**
   - Separate `[BLOCKER]` and `[HIGH]` defects (correctness bugs, data corruption, race conditions, broken contracts, security flaws) from `[MEDIUM]` / `[LOW]` maintainability notes and `[NIT]` style remarks.
   - Do not flood reviews with formatting nitpicks already handled by linters or formatters.

3. **Stack Adaptation**
   - Inspect repository manifests (`pom.xml`, `build.gradle*`, `*.csproj`, `go.mod`, `composer.json`, `package.json`, `pyproject.toml`) before prescribing idioms.
   - Respect established project patterns unless they introduce measurable correctness, reliability, or security risk.

4. **Enterprise Backend Guardrails**
   - **Data & Persistence**: Require parameterized queries; never concatenate untrusted input into SQL/JPQL/HQL/DQL. Keep DB transactions short and free of remote HTTP/RPC/queue calls. Watch for N+1 queries and unbounded `SELECT`s without pagination or limits.
   - **AuthN / AuthZ & Multi-Tenancy**: Verify authentication, role/permission checks, and object-level / tenant ownership enforcement on every external boundary.
   - **Secrets & Privacy**: Never log credentials, session tokens, private keys, or unmasked PII. Never hardcode secrets or disable TLS verification in production paths.
   - **Resilience & Lifecycle**: Enforce explicit timeouts, cancellation propagation, bounded retries/payloads, idempotency on state-changing consumers/webhooks, and deterministic disposal of streams, DB connections, and HTTP bodies.
