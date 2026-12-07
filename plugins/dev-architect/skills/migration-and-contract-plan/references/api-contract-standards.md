# API & Event Contract Design Standards

Practical rules for designing and evolving REST/HTTP, gRPC, and async event contracts safely.

## 1. HTTP / REST Conventions
- **Resource & Status Semantics**:
  - `200 OK` (read/sync update), `201 Created` (+ `Location` header), `202 Accepted` (async job/command with status URL), `204 No Content` (delete/action without body).
  - `400` / `422` (validation), `401` (unauthenticated), `403` (forbidden), `404` (not found / hidden cross-tenant resource), `409` (conflict / state transition / idempotency mismatch), `429` (rate limit + `Retry-After`).
- **RFC 9457 Problem Details (`application/problem+json`)**:
  ```json
  {
    "type": "https://api.example.com/errors/insufficient-balance",
    "title": "Insufficient Balance",
    "status": 422,
    "detail": "Account lacks funds for the requested transfer.",
    "instance": "/v1/transfers/req_123",
    "traceId": "4bf92f3577b34da6a3ce929d0e0e4736"
  }
  ```
  Never leak stack traces, SQL errors, or internal hostnames in `detail`.
- **Pagination**:
  - Prefer **cursor/keyset pagination** (`?cursor=...&limit=50`) for live/growing feeds (stable under concurrent inserts/deletes, no deep `OFFSET` scan degradation).
  - Always enforce a server-side `maxLimit` (e.g., `<= 100`) and deterministic tie-breaker sort (`ORDER BY created_at DESC, id DESC`).
- **Idempotency on Mutations**:
  - Require `Idempotency-Key` on payment, transfer, order creation, and retry-sensitive `POST` endpoints. Scope stored keys by `(tenant_id, endpoint, idempotency_key)` and reject key reuse with a **different request payload hash** using `409` or `422`.

## 2. Versioning & Safe Evolution
- **Additive changes are non-breaking** (provided clients ignore unknown JSON fields): adding optional response fields, adding optional request fields with sensible defaults, adding new endpoints.
- **Breaking changes require a new version or Expand-Contract**: renaming/removing fields, changing primitive types (`"123"` <-> `123`), making optional request fields required, narrowing response enums, changing error codes clients branch on.
- **Deprecation**: return `Deprecation` and `Sunset` HTTP headers, track caller usage by version/client ID, and publish a concrete removal date.

## 3. Async Events & Webhooks
- **Standard Envelope**:
  ```json
  {
    "eventId": "evt_01J...",
    "eventType": "orders.order_created",
    "schemaVersion": "1.0",
    "occurredAt": "2026-12-07T12:00:00Z",
    "traceId": "...",
    "tenantId": "tnt_...",
    "data": {}
  }
  ```
- **Compatibility**: keep `data` additive; never mutate field types in place; partition by aggregate ID (`orderId`) only where per-entity ordering matters.
- **Webhooks**: sign raw payload + timestamp (`X-Signature`, `X-Timestamp`) via HMAC-SHA256 so receivers verify authenticity and reject replay windows (> 5 min).
