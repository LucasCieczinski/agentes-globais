# Criando Novos Plugins Modulares

Cada domínio (ex.: `dev-architect`, `dev-testing`, `dev-git-docs`) vive isolado em `plugins/<nome-do-plugin>/` e é compilado automaticamente por `npm run build` para **Antigravity**, **Claude Code**, **OpenCode** e **Codex**.

## 1. Estrutura Mínima

```text
plugins/<nome-do-plugin>/
├── manifest.json                 # Obrigatório (lowercase kebab-case)
├── README.md                     # Recomendado
├── rules/
│   └── AGENTS.md                 # Opcional (sem frontmatter YAML, <= 24 KB)
├── agents/
│   └── <subagente>.md            # Opcional (frontmatter canônico)
├── skills/
│   └── <skill-name>/
│       ├── SKILL.md              # Frontmatter name == nome da pasta
│       └── references/*.md       # Documentação detalhada sob demanda
├── tools/                        # Opcional (servidor MCP stdio + CLI)
│   ├── mcp-server.mjs
│   └── cli.mjs
└── antigravity/                  # Opcional (recursos exclusivos Antigravity)
    ├── hooks.json
    └── hooks/*.mjs
```

---

## 2. Templates Canônicos

### `manifest.json`

```json
{
  "name": "meu-plugin",
  "displayName": "Meu Plugin",
  "version": "1.0.0",
  "description": "Resumo claro de 1–2 frases do propósito do plugin.",
  "author": "Seu Nome",
  "suggestedPrompts": [
    "Prompt sugerido 1",
    "Prompt sugerido 2",
    "Prompt sugerido 3"
  ],
  "mcpServers": {
    "meu-plugin-tools": {
      "command": "node",
      "entry": "tools/mcp-server.mjs"
    }
  }
}
```

> **Dica**: Sempre prefixe o nome do servidor MCP com o nome do plugin (ex.: `meu-plugin-tools`) para evitar colisões globais.

### `agents/<subagente>.md`

Escreva instruções **independentes de ferramenta específica** (não cite `Bash`, `run_command` ou `read_file` no corpo — o compilador adapta permissões no frontmatter de cada IA):

```markdown
---
name: meu-subagente
description: Quando o orquestrador deve delegar para este especialista.
mode: subagent
access: read-only
capabilities:
  - read
  - search
  - shell
---

Você é um especialista atuando em modo **read-only**.
...
```

- `access`: `"read-only"` ou `"workspace-write"`.
- `capabilities`: subconjunto de `[read, search, shell, web, edit, write]`.
  - Mesmo que `edit`/`write` apareçam por engano, o compilador **nunca** os concede se `access: read-only`.

### `skills/<skill-name>/SKILL.md`

```markdown
---
name: skill-name
description: >-
  Use this skill when the user asks to ... (terceira pessoa, claro e objetivo).
---

# Título da Skill

1. Passo 1...
2. Consulte [detalhes.md](./references/detalhes.md) quando aplicável.
```

### `rules/AGENTS.md`

Markdown puro, **sem** bloco `---` de frontmatter, mantendo o conteúdo enxuto (idealmente < 4 KB; limite máximo validado de 24 KB).

---

## 3. Compilar, Validar e Testar

Após criar seu plugin:

```bash
npm run build
npm run validate
npm test
npm run sync:dry-run
```

O `validate.mjs` garante automaticamente:
- Unicidade e padrão `kebab-case` dos nomes de plugins.
- Campos válidos no `plugin.json` do Antigravity e tamanho/ausência de frontmatter em `rules/AGENTS.md`.
- Correspondência `name == pasta` e integridade de todos os links relativos `./...` em cada `SKILL.md`.
- Permissões `read-only` preservadas em todos os 4 targets.
- Sintaxe TOML válida para agentes e snippets do Codex (via `tomllib` do Python quando disponível).
