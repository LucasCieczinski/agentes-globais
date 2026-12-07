# `dev-architect`

Plugin modular focado em **Arquitetura de Software**, **Onboarding/Mapeamento de Codebase**, **ADRs & RFCs**, **Design de Contratos (REST/gRPC/Eventos)** e **Migrações Zero-Downtime** — adaptável a qualquer stack e aprofundado para backends corporativos (**Java/Spring**, **C#/.NET**, **Go**, **PHP**).

## Componentes incluídos

- **Rule (`rules/AGENTS.md`)**: diretrizes arquiteturais permanentes (design ancorado no código real, simplicidade modular, trade-offs explícitos e evolução backward-compatible).
- **Subagentes (`agents/`)** (estritamente `read-only`):
  - `codebase-explorer`: mapeamento rápido de módulos, entrypoints, fluxos críticos e hotspots de acoplamento.
  - `system-architect`: análise de trade-offs, fronteiras de domínio, escalabilidade, resiliência e crítica/autoria de ADRs/RFCs.
  - `api-contract-designer`: especificação e evolução compatível de APIs HTTP/REST, gRPC e eventos assíncronos.
- **Skills (`skills/`)** (*progressive disclosure*):
  - `codebase-onboarding`: roteiro estruturado de onboarding arquitetural (+ `architecture-mapping-guide.md`).
  - `adr-rfc-design`: escrita e avaliação de ADRs/RFCs (+ `adr-template.md`, `rfc-template.md`, `enterprise-patterns.md`).
  - `migration-and-contract-plan`: planejamento de migrações Expand-Contract e evolução de contratos (+ `zero-downtime-migrations.md`, `api-contract-standards.md`).
- **Tools (`tools/`)** (`Node.js >= 20`, zero dependências):
  - `mcp-server.mjs`: servidor MCP stdio expondo `map_architecture_overview`, `extract_api_endpoints` e `analyze_module_dependencies`.
  - `cli.mjs`: wrapper CLI equivalente para uso direto ou por agentes sem MCP.

## Uso rápido da CLI (sem MCP)

```bash
node tools/cli.mjs overview .
node tools/cli.mjs endpoints .
node tools/cli.mjs deps .
```
