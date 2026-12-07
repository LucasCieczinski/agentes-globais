# OWASP & Enterprise Backend AppSec Checklist

Reference guide combining OWASP Top 10, OWASP API Security Top 10, and enterprise backend threat patterns.

## 1. Access Control & Multi-Tenancy (API1 / A01)
- **Object-level authorization (IDOR / BOLA)**: Every `GET/PUT/PATCH/DELETE /{resource}/{id}` must scope DB queries by authenticated `tenant_id` / `owner_id` or run an explicit ownership/policy check—never look up solely by client-supplied `id`.
- **Function-level authorization (BFLA)**: Admin, internal, and debug/actuator endpoints must enforce role/scope checks and never rely on hidden routes or frontend gating.
- **Tenant context trust**: Derive `tenantId` and `userId` from verified session/JWT claims—never trust `tenantId`/`role`/`isAdmin` from JSON body, query string, or unauthenticated headers (`X-User-Id`).

## 2. Injection & Untrusted Data Flows (A03)
- **SQL / JPQL / HQL / ORM Raw**: Reject string concatenation or interpolation (`+`, `fmt.Sprintf`, `$var`, `$"..."`, `${...}`) in SQL queries; require bind parameters. Dynamic `ORDER BY` columns/directions must match a strict static allowlist.
- **Command Injection**: Avoid shell invocation (`sh -c`, `cmd /c`, `exec()`); pass command + argument arrays directly (`execFile`, `ProcessBuilder`, `ProcessStartInfo` with `UseShellExecute = false`, `exec.Command` without shell).
- **Path Traversal & Zip Slip**: Canonicalize (`realpath` / `Path.GetFullPath`) and verify `resolved.startsWith(baseDir + sep)` before reading/writing/extracting archive entries.
- **SSRF (A10)**: Outbound fetches triggered by user URLs/webhooks must block loopback (`127.0.0.0/8`, `::1`), link-local/cloud metadata (`169.254.169.254`), RFC1918 private ranges, non-HTTP(S) schemes (`file://`, `gopher://`), and re-validate DNS resolution after redirects.

## 3. Authentication, Sessions & Cryptography (A02 / A07)
- **JWT validation**: Reject `alg: none`, pin expected asymmetric/symmetric algorithm, validate `exp`, `nbf`, `iss`, and `aud`.
- **Password & token storage**: Require Argon2id, bcrypt, or scrypt for passwords (never MD5/SHA1/raw SHA256). Hash API keys/reset tokens before DB persistence and compare secrets with constant-time functions (`MessageDigest.isEqual`, `CryptographicOperations.FixedTimeEquals`, `hmac.Equal`, `hash_equals`, `crypto.timingSafeEqual`).
- **Randomness**: Require CSPRNG (`SecureRandom`, `RandomNumberGenerator`, `crypto/rand`, `random_bytes`, `crypto.randomBytes`) for tokens, OTPs, session IDs, and nonces.
- **TLS & Certificates**: Reject `InsecureSkipVerify: true`, custom `TrustManager` accepting all certs, or `ServerCertificateCustomValidationCallback => true` outside isolated local dev profiles.

## 4. Deserialization, Mass Assignment & Config (A05 / A08)
- **Deserialization**: Reject native binary/polymorphic deserializers on untrusted bytes (`ObjectInputStream`, `BinaryFormatter`, PHP `unserialize` without `allowed_classes: false`, Jackson `enableDefaultTyping`, `Newtonsoft.Json` `TypeNameHandling.All`).
- **Mass Assignment (API3)**: Never bind request bodies directly onto ORM entities or pass raw request maps into `create`/`update`; bind strictly to explicit input DTOs / validated fields.
- **Security Misconfiguration & Secrets**:
  - No hardcoded keys, passwords, private keys, or bearer tokens in source or committed `.env` files.
  - No secrets/PII in logs or production error responses (`stackTrace`, debug pages, SQL error messages).
  - Restrict CORS origins (`*` + `AllowCredentials` is invalid/dangerous).
  - Enforce webhook signature verification (HMAC + timestamp tolerance against replay) before processing payloads.
