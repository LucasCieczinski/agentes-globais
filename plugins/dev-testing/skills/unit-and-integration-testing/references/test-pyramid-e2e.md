# Test Pyramid: Unit, Integration, Functional & E2E

Choose the lowest layer that genuinely exercises the risk without duplicating slow tests everywhere.

## 1. Unit Tests
- **Scope**: Domain entities, value objects, calculators, state machines, parsers, mappers, validation rules.
- **Doubles**: Pure functions need zero mocks; use lightweight fakes for ports (in-memory repository/clock) rather than fragile mock verification chains (`verify(repo, times(1)).find...` coupled to internals).

## 2. Integration Tests
- **Scope**: Real database queries (SQL/ORM/indexes/constraints), schema migrations, transaction rollbacks, JSON/Protobuf serialization, DI container wiring, cache/broker adapters.
- **Golden rule**: Never mock your own repository/SQL layer to test a query—run it against a real engine (`Testcontainers` Postgres/MySQL/SQL Server, or SQLite only when dialect parity holds).

## 3. Functional / API Contract Tests
- **Scope**: Full HTTP/gRPC/message-handler boundary (`MockMvc`/`RestAssured`, `WebApplicationFactory`, `httptest`, Laravel `Feature` tests).
- **Verify**: Routing, validation errors (RFC 9457 / `422`), authentication (`401`), RBAC/tenant isolation (`403`/`404`), idempotency keys (`409`/cached `201`), and OpenAPI contract compliance.

## 4. End-to-End (E2E) Tests
- **Scope**: Small, high-value suite covering critical business journeys across real UI + API + DB + async workers (e.g., signup/login, checkout/payment, critical admin workflow).
- **Guardrails**:
  - Use stable selectors (`data-testid`, ARIA roles)—never brittle CSS/XPath chains.
  - Seed test data via API/DB setup before UI steps instead of clicking through 10 setup screens.
  - Wait on explicit UI/network assertions (`expect(locator).toBeVisible()`, response promises)—never `waitForTimeout(3000)`.
