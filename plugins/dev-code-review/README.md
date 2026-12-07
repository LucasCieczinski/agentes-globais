# `dev-code-review`

Plugin modular focado em **Code Review**, **Qualidade de Software** e **Auditoria AppSec (Segurança)** — adaptável a qualquer linguagem/framework, com checklists e heurísticas aprofundadas para backends corporativos (**Java/Spring**, **C#/.NET**, **Go**, **PHP**).

## Componentes incluídos

- **Rule (`rules/AGENTS.md`)**: diretrizes permanentes de revisão baseada em evidências (`file:line`), disciplina de severidade e guardrails de backend corporativo.
- **Subagentes (`agents/`)** (estritamente read-only):
  - `code-reviewer`: revisão funcional de PR/diff, edge cases, contratos e testes.
  - `security-auditor`: auditoria OWASP/AppSec, rastreamento source-to-sink, eliminação de falsos positivos.
  - `backend-quality-auditor`: análise profunda de transações, ORM/N+1, concorrência, resiliência e manutenibilidade.
- **Skills (`skills/`)** (progressive disclosure):
  - `pr-code-review`: fluxo completo de review com checklists específicos por stack (`references/`).
  - `security-audit`: auditoria AppSec guiada por `owasp-backend-checklist.md`.
  - `code-quality-audit`: avaliação holística e plano de refatoração priorizado (`reliability-checklist.md`).
- **Tools (`tools/`)**:
  - `mcp-server.mjs`: servidor MCP stdio (zero dependências) expondo `detect_project_stack`, `git_diff_summary` e `scan_security_smells`.
  - `cli.mjs`: interface CLI equivalente para uso direto ou por agentes sem suporte a MCP.
- **Hook opcional Antigravity (`antigravity/hooks.json`)**:
  - `dev-code-review-safety-guard`: trava preventiva contra comandos destrutivos (`rm -rf /`, `git reset --hard`, `git push --force` para `main`/`master`, `DROP DATABASE`). Vem **desabilitado por padrão** (`"enabled": false`); edite para `true` no bundle compilado/instalado se desejar ativá-lo.

## Uso rápido da CLI (sem MCP)

```bash
node tools/cli.mjs stack .
node tools/cli.mjs diff . --base main
node tools/cli.mjs scan . --diff-only
```
