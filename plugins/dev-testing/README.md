# `dev-testing`

Plugin modular focado em **Engenharia de Testes**, **Auditoria F.I.R.S.T.**, **Pirâmide de Testes (Unitário, Integração, Funcional e E2E)** e **Triagem de Falhas/Flakiness** — adaptável a qualquer stack e aprofundado para backends corporativos (**Java/Spring**, **C#/.NET**, **Go**, **PHP**, **Node/Playwright**).

## Componentes incluídos

- **Rule ([rules/AGENTS.md](./rules/AGENTS.md))**: diretrizes permanentes de F.I.R.S.T., pirâmide de testes e combate a anti-patterns instáveis.
- **Subagentes (`agents/`)** (estritamente `read-only`):
  - `test-auditor`: audita suítes existentes contra F.I.R.S.T., aponta riscos de flakiness, over-mocking e lacunas de cobertura.
  - `test-architect`: projeta estratégia por camada (Unit, Integration, Functional, E2E) e matriz de casos de borda.
  - `failure-triage-analyst`: interpreta relatórios de teste (JUnit XML, `.trx`, `go test -json`), agrupa falhas por causa raiz e diferencia regressão de flake.
- **Skills (`skills/`)** (*progressive disclosure*):
  - `unit-and-integration-testing`: criação de testes limpos por camada e stack (+ `first-principles.md`, `test-pyramid-e2e.md`, `enterprise-testing-stacks.md`).
  - `test-suite-audit`: auditoria completa da suíte seguindo rubrica F.I.R.S.T. (+ `first-audit-rubric.md`).
  - `bug-repro-and-triage`: reprodução determinística de bugs e análise de falhas/flakes (+ `flake-and-repro-guide.md`).
- **Tools (`tools/`)** (`Node.js >= 20`, zero dependências):
  - `mcp-server.mjs` (`dev-testing-tools`): expõe `detect_test_setup`, `audit_test_first_smells` e `parse_test_reports`.
  - `cli.mjs`: wrapper CLI equivalente (`setup`, `audit`, `reports`).
- **Hook Antigravity (`antigravity/hooks.json`)**:
  - `dev-testing-critical-test-gate` (`Stop`): garante execução de testes quando alterações forem extensas ou tocarem áreas críticas (auth, segurança, banco, migrations, APIs, workers).

## Uso rápido da CLI (sem MCP)

```bash
node tools/cli.mjs setup .
node tools/cli.mjs audit .
node tools/cli.mjs reports .
```
