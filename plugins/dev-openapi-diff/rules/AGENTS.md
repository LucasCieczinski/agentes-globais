# OpenAPI Contract Compatibility Guardrails

When reviewing or evolving HTTP APIs documented with OpenAPI 3.x or Swagger 2.0:

1. **Detect Breaking Changes Before Merge**
   - Always run `diff_openapi_git` or `diff_openapi_specs` whenever an OpenAPI/Swagger file changes.
   - Treat removed endpoints, removed response properties, narrowed types/enums, new required request fields, and tightened status/auth rules as `[BLOCKER]` breaking changes unless explicitly versioned or migrated via Expand-Contract.

2. **Preserve Backward Compatibility**
   - Keep response additions strictly optional/additive, avoid changing existing field types or formats in place, and verify error payloads remain consistent (prefer RFC 9457 `application/problem+json`).
