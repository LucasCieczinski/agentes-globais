---
name: security-audit
description: >-
  Use this skill when the user asks to run a security audit, AppSec review,
  vulnerability scan, OWASP check, or check authentication, authorization,
  injection, secrets, or unsafe configs in a codebase or diff.
---

# Application Security (AppSec) Audit

Perform a thorough, evidence-backed security audit combining deterministic static triage with deep manual source-to-sink verification.

## Steps

1. **Run Stack Detection & Static Security Triage**
   - Invoke `detect_project_stack` (`{ rootDir }`) and `scan_security_smells` (`{ rootDir, diffOnly, baseRef, files }`) via the `dev-code-review-tools` MCP server (or run `node <plugin-tools>/cli.mjs stack .` and `node <plugin-tools>/cli.mjs scan .` from the shell). Always pass `rootDir` explicitly.
   - If auditing a specific diff or module, narrow scope with `diffOnly: true` or pass the specific `files`.

2. **Map Entrypoints & Trust Boundaries**
   - Load the AppSec verification checklist: [owasp-backend-checklist.md](./references/owasp-backend-checklist.md).
   - Enumerate all untrusted input surfaces: HTTP endpoints, GraphQL resolvers, gRPC methods, message consumers, webhooks, file uploads, and CLI/cron args.
   - Identify tenant boundaries, privilege levels (anonymous, authenticated user, tenant admin, system admin), and sensitive data assets.

3. **Trace Sources to Sinks & Verify Static Signals**
   - Do **not** blindly report pattern matches from `scan_security_smells`. Inspect each matched file and line range to confirm whether untrusted input actually reaches the sink without sanitization, parameterization, or safe validation.
   - Check high-impact areas often missed by regex scanners:
     - **Broken Object Level Authorization (BOLA / IDOR)** and cross-tenant leaks.
     - **Authentication & JWT validation** (algorithm `none`, missing `exp`/`aud`/`iss` verification, timing-unsafe token comparisons).
     - **Mass assignment / over-posting** via direct entity binding.
     - **SSRF** in outbound webhook/URL-fetch/image-proxy features.
     - **Business logic & race conditions** (TOCTOU double-spend, coupon/quota bypass, missing idempotency).

4. **Eliminate False Positives & Produce Report**
   - Delegate to `security-auditor` if running a multi-agent workflow or execute the audit directly in read-only mode.
   - Separate verified findings (`[CRITICAL]`, `[HIGH]`, `[MEDIUM]`, `[LOW]`) with OWASP/CWE mapping, `file:line`, exploit preconditions, and concrete fix snippets.
   - Explicitly list **Dismissed False Positives** (patterns checked and confirmed safe) and optional **Hardening Recommendations**.
