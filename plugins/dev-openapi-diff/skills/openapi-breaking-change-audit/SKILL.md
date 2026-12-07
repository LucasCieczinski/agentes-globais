---
name: openapi-breaking-change-audit
description: >-
  Use this skill when the user asks to diff OpenAPI or Swagger specifications,
  check API backward compatibility, or detect breaking contract changes between
  two spec files or against a git base branch.
---

# OpenAPI Breaking-Change Audit

Detect contract regressions deterministically across OpenAPI 3.x and Swagger 2.0 specs (JSON or YAML).

## Steps

1. **Load Rules & Run Deterministic Diff**
   - Load [breaking-change-rules.md](./references/breaking-change-rules.md).
   - Run `diff_openapi_git` (`{ rootDir, specPath, baseRef }`, e.g., `origin/main` or `HEAD`) or `diff_openapi_specs` (`{ baseFilePath, headFilePath }`) / `parse_openapi_spec` (`{ filePath }`) via `dev-openapi-diff-tools` (or `node <plugin-tools>/cli.mjs git-diff` / `diff`). Always pass explicit path arguments.

2. **Cross-Check Against Implementation & Consumers**
   - Verify whether any flagged `breaking` item is actually covered by a new versioned path or intentional deprecation.
   - Optionally delegate deep compatibility review to `openapi-diff-auditor` in `read-only` mode.

3. **Deliver Compatibility Report**
   - Present `breaking` changes as `[BLOCKER]`, `warning` items as `[HIGH]`/`[MEDIUM]`, and `non-breaking` additions concisely—alongside concrete steps to make breaking edits additive.
