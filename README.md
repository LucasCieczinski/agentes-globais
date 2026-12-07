# `agentes-globais`

Repositório modular de ferramentas globais para desenvolvimento assistido por IA — **skills**, **subagentes**, **regras**, **servidores MCP zero-dependências** e **hooks de ciclo de vida** — escritos em **fonte canônica única** (`plugins/<domínio>/`) e compilados para **Antigravity**, **GitHub Copilot**, **Claude Code**, **OpenCode** e **Codex** (`Node.js >= 22` recomendado; zero pacotes npm externos).

---

## Arquitetura: Fonte Canônica → Build Multi-Target → Sync Global

```text
plugins/<domínio>/                # Fonte canônica única (portável e versionada)
├── manifest.json                 # Metadados + servidores MCP do domínio
├── rules/AGENTS.md               # Diretrizes permanentes do domínio
├── agents/*.md                   # Subagentes canônicos (access + capabilities)
├── skills/<skill>/SKILL.md       # Runbooks sob demanda + references/
├── tools/                        # Servidor MCP stdio + CLI standalone (Node.js)
└── antigravity/                  # Recursos exclusivos Antigravity (hooks.json + hooks/)
        │
        ▼  node scripts/build.mjs
dist/
├── antigravity/<domínio>/        # Plugin nativo (plugin.json, rules/, skills/, agents/, mcp_config.json, hooks.json)
├── copilot/<domínio>/            # Bundle Copilot (AGENTS.md, skills/, agents/*.agent.md, vscode/cli MCP snippets)
├── claude/<domínio>/             # Plugin Claude Code (.claude-plugin/, CLAUDE.md, skills/, agents/, .mcp.json)
├── opencode/<domínio>/           # Bundle OpenCode (AGENTS.md, skills/, agents/, opencode.mcp.snippet.json)
└── codex/<domínio>/              # Bundle Codex (AGENTS.md, skills/, agents/*.toml, config.mcp.snippet.toml)
        │
        ▼  node scripts/sync.mjs --target <alvo>
Instalação global (~/.gemini/config/plugins, ~/.copilot, ~/.claude, ~/.config/opencode, ~/.codex)
```

---

## Plugins Disponíveis

| Plugin | Foco | Subagentes (`read-only`) | Skills | MCP / CLI Tools | Hooks Antigravity |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **[`dev-code-review`](./plugins/dev-code-review/README.md)** | Code Review, Qualidade e AppSec | `code-reviewer`, `security-auditor`, `backend-quality-auditor` | `pr-code-review`, `security-audit`, `code-quality-audit` | `detect_project_stack`, `git_diff_summary`, `scan_security_smells` | `PostToolUse` formatação/limpeza (`enabled: true`); `PreToolUse` safety guard (`enabled: false`) |
| **[`dev-architect`](./plugins/dev-architect/README.md)** | Arquitetura, Onboarding, ADRs/RFCs e Migrações | `codebase-explorer`, `system-architect`, `api-contract-designer` | `codebase-onboarding`, `adr-rfc-design`, `migration-and-contract-plan` | `map_architecture_overview`, `extract_api_endpoints`, `analyze_module_dependencies` | — |
| **[`dev-testing`](./plugins/dev-testing/README.md)** | Testes Unitário, Integração, Funcional, E2E e F.I.R.S.T. | `test-auditor`, `test-architect`, `failure-triage-analyst` | `unit-and-integration-testing`, `test-suite-audit`, `bug-repro-and-triage` | `detect_test_setup`, `audit_test_first_smells`, `parse_test_reports` | `Stop` gate de testes para mudanças extensas ou críticas (`enabled: true`) |
| **[`dev-db-inspector`](./plugins/dev-db-inspector/README.md)** | Inspeção `read-only` de Schemas, Índices e `EXPLAIN` | `db-inspector` | `db-schema-inspection` | `validate_readonly_sql`, `list_tables`, `describe_table`, `list_indexes`, `explain_query`, `select_readonly` | — |
| **[`dev-openapi-diff`](./plugins/dev-openapi-diff/README.md)** | Diff de Contratos OpenAPI 3.x / Swagger 2.0 | `openapi-diff-auditor` | `openapi-breaking-change-audit` | `parse_openapi_spec`, `diff_openapi_specs`, `diff_openapi_git` | — |

---

## Início Rápido

> **Nota no Windows PowerShell**: caso a `ExecutionPolicy` bloqueie `npm.ps1`, use `npm.cmd run ...` ou execute `node scripts/...` diretamente.

```bash
# 1. Compilar todos os plugins para os 5 targets
node scripts/build.mjs

# 2. Validar manifestos, links relativos, permissões read-only, JSON e TOML
node scripts/validate.mjs

# 3. Rodar a suíte de testes automatizados
node --test scripts/test.mjs

# 4. Simular sincronização global sem alterar o disco
node scripts/sync.mjs --target all --dry-run

# 5. Instalar globalmente no ambiente desejado
node scripts/sync.mjs --target antigravity
node scripts/sync.mjs --target copilot
node scripts/sync.mjs --target claude
node scripts/sync.mjs --target opencode
node scripts/sync.mjs --target codex
node scripts/sync.mjs --target all
```

### Opções úteis do `sync.mjs`

```bash
# Instalar apenas plugins específicos
node scripts/sync.mjs --target antigravity --plugins dev-code-review,dev-testing

# Desinstalar preservando regras pessoais em CLAUDE.md / AGENTS.md
node scripts/sync.mjs --target all --uninstall

# Testar em um diretório home isolado
node scripts/sync.mjs --target all --home /caminho/temp
```

---

## Como usar por ferramenta / IDE

- **Antigravity**: instalados em `~/.gemini/config/plugins/<plugin>/` com ativação automática, MCP escopado ao plugin (`mcp_config.json`) e hooks nativos (`PostToolUse` e `Stop`). Gerencie cada plugin individualmente na tela de Customizations/Plugins.
- **GitHub Copilot (VS Code & CLI)**:
  - Subagentes `.agent.md` em `~/.copilot/agents/` e skills em `~/.copilot/skills/` + `~/.copilot/AGENTS.md`.
  - Para ativar os MCP servers no VS Code, copie o conteúdo de `~/.copilot/agentes-globais/<plugin>/vscode-mcp-snippet.json` para o `.vscode/mcp.json` (ou `mcp.json` de usuário). Para Copilot CLI, use `copilot-cli-mcp-snippet.json`.
- **Claude Code / OpenCode / Codex**:
  - Skills, agentes (`*.md` ou `*.toml`) e blocos gerenciados em `CLAUDE.md` / `AGENTS.md` são sincronizados automaticamente; snippets MCP prontos ficam salvos em `agentes-globais/<plugin>/` dentro da pasta global de cada ferramenta.

---

## Criando novos plugins e CI

- Guia completo de autoria: [docs/creating-plugins.md](./docs/creating-plugins.md).
- Pipeline CI em [.github/workflows/ci.yml](./.github/workflows/ci.yml) executa `build`, `validate` e `test` em Ubuntu e Windows (Node 22 e 24).
