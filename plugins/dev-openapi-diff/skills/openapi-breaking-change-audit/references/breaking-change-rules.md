# OpenAPI Breaking-Change Classification Rules

## Breaking Changes (`[BLOCKER]`)
- **Path or HTTP method removed** (`PATH_REMOVED`, `OPERATION_REMOVED`).
- **New required parameter or request body** (`PARAM_ADDED_REQUIRED`, `PARAM_BECAME_REQUIRED`, `REQUEST_BODY_BECAME_REQUIRED`).
- **Request property removed** (if strict validation rejects unknown fields) or **newly marked `required`** (`REQUEST_PROP_BECAME_REQUIRED`, `REQUEST_PROP_ADDED_REQUIRED`).
- **Response status code removed** (`RESPONSE_STATUS_REMOVED`, e.g., `200` or `201` removed).
- **Response property removed** (`RESPONSE_PROP_REMOVED`) or **became nullable** (`RESPONSE_PROP_BECAME_NULLABLE`) when clients expect non-null.
- **Primitive type or format changed incompatibly** (`SCHEMA_TYPE_CHANGED`, `SCHEMA_FORMAT_CHANGED`).
- **Request enum narrowed** (`REQUEST_ENUM_REMOVED`) or **response enum expanded** (`RESPONSE_ENUM_ADDED`) where clients switch exhaustively on enum values.
- **New required security scheme** added to an existing endpoint (`SECURITY_ADDED`).

## Warnings (`[MEDIUM]`)
- Operation marked `deprecated: true`.
- Request property removed when `additionalProperties` isn't false, or response enum value removed.

## Non-Breaking Changes
- New path or HTTP method added.
- New optional query/header parameter or optional request property added.
- New property added to response payload.
- Existing required request parameter/property relaxed to optional.
- New security alternative (OR option) added alongside existing auth.
