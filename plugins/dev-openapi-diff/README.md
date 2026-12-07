# `dev-openapi-diff`

Plugin modular (zero dependências externas) para **análise de specs OpenAPI 3.x / Swagger 2.0** e detecção determinística de **breaking changes** entre arquivos ou contra refs do Git (`HEAD`, `main`, etc.).

## Componentes incluídos

- **Rule ([rules/AGENTS.md](./rules/AGENTS.md))**: disciplina de compatibilidade de contratos HTTP.
- **Subagente ([agents/openapi-diff-auditor.md](./agents/openapi-diff-auditor.md))**: auditor `read-only` de compatibilidade de contratos OpenAPI.
- **Skill ([openapi-breaking-change-audit](./skills/openapi-breaking-change-audit/SKILL.md))**: procedimento de auditoria + tabela de regras (`breaking-change-rules.md`).
- **Tools (`tools/`)**:
  - `mcp-server.mjs` (`dev-openapi-diff-tools`): expõe `parse_openapi_spec`, `diff_openapi_specs` e `diff_openapi_git`.
  - `cli.mjs`: wrapper CLI (`parse`, `diff`, `git-diff`).

## Uso rápido da CLI (sem MCP)

```bash
node tools/cli.mjs parse openapi.yaml
node tools/cli.mjs diff openapi-v1.yaml openapi-v2.yaml
node tools/cli.mjs git-diff . openapi.yaml --base HEAD
```
