---
name: pr-code-review
description: >-
  Use this skill when the user asks to review a pull request, git diff, staged
  changes, commit, or changed files for bugs, architecture, reliability, and
  security — especially in enterprise backend services (Java/Spring, C#/.NET,
  Go, PHP) or adaptive multi-language repositories.
---

# Pull Request & Diff Code Review

Run a structured, high-signal code review tailored to the repository's real tech stack and risk areas.

## Steps

1. **Detect Stack & Scope**
   - Call `detect_project_stack` (`{ rootDir }`) and `git_diff_summary` (`{ rootDir, baseRef, stagedOnly }`) if the `dev-code-review-tools` MCP tools are available. Always pass `rootDir` explicitly.
   - Otherwise, run `node <plugin-tools>/cli.mjs stack .` and `node <plugin-tools>/cli.mjs diff .` (or inspect project manifests and `git diff` / `git status`).
   - Identify what changed, whether tests are missing (`missingTestAlert`), and which risk categories were touched (`securitySensitive`, `persistenceAndMigrations`, `apiBoundary`, `concurrencyAndAsync`).

2. **Load Only Relevant Stack References (Progressive Disclosure)**
   - Always consult the baseline backend/general checklist:
     - [general-backend.md](./references/general-backend.md)
   - Load **only** the stack checklist(s) matching the detected language/framework:
     - Java / Spring / Quarkus: [java-spring.md](./references/java-spring.md)
     - C# / .NET / ASP.NET Core / EF Core: [dotnet-csharp.md](./references/dotnet-csharp.md)
     - Go: [go.md](./references/go.md)
     - PHP / Laravel / Symfony: [php.md](./references/php.md)
   - If the repository uses another stack (e.g., TypeScript/Node, Python, Rust), rely on `general-backend.md` plus the repository's own `package.json` / `pyproject.toml` / linter configs.

3. **Perform the Review (Single-Pass or Parallel Subagents)**
   - For **small diffs** (1–5 files, low risk): read each changed file with surrounding context and inspect callers/tests directly.
   - For **medium/large or high-risk diffs** (auth, money, persistence, migrations, concurrency): delegate parallel read-only passes when subagents are supported:
     - `code-reviewer`: functional correctness, contracts, edge cases, tests.
     - `security-auditor`: AppSec, injection, authz/IDOR, secrets, deserialization.
     - `backend-quality-auditor`: transactions, N+1, concurrency, timeouts, resource disposal.
   - If the diff touches security-sensitive boundaries, run `scan_security_smells` (`diffOnly: true`) and manually verify every alert before reporting it.

4. **Deduplicate, Verify & Calibrate Severity**
   - Verify every cited `file:line`, symbol, and failure scenario against actual file contents.
   - Classify findings accurately:
     - `[BLOCKER]`: data loss, security vulnerability, broken authz, deadlock, crash, breaking contract.
     - `[HIGH]`: subtle bug under edge cases, transaction/N+1 bottleneck, missing validation, missing critical tests.
     - `[MEDIUM]`: resilience gap, maintainability smell, missing timeout/observability.
     - `[LOW]` / `[NIT]`: minor clarity or cleanup note (keep brief).

5. **Deliver Report & Offer Targeted Fixes**
   - Present: **Summary**, **Findings** (with `file:line`, failure scenario, and minimal fix), **Missing Tests / Residual Risk**, and **Verdict** (`APPROVE`, `APPROVE_WITH_COMMENTS`, or `REQUEST_CHANGES`).
   - Do not modify files during review unless the user explicitly asks to apply fixes; instead, offer to implement the `[BLOCKER]`/`[HIGH]` fixes once confirmed.
