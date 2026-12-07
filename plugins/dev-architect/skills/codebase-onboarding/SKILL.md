---
name: codebase-onboarding
description: >-
  Use this skill when the user asks to understand, map, document, or onboard
  into an unfamiliar or legacy codebase—identifying modules, layers, entrypoints,
  API endpoints, data stores, dependencies, and critical execution paths.
---

# Codebase Architectural Onboarding

Rapidly map an unfamiliar repository into a clear, verified mental model backed by real files and line numbers.

## Steps

1. **Collect Automated Structural Overview**
   - Call `map_architecture_overview` (`{ rootDir, maxDepth }`), `extract_api_endpoints` (`{ rootDir, maxEndpoints }`), and `analyze_module_dependencies` (`{ rootDir, maxFiles }`) via the `dev-architect-tools` MCP server. Always pass `rootDir` explicitly.
   - If `analyze_module_dependencies` or any MCP tool is disabled/unavailable in your client, run the CLI fallback: `node <plugin-tools>/cli.mjs overview .`, `endpoints .`, and `deps .`.
   - Read the root build manifest(s) (`pom.xml`, `*.csproj`, `go.mod`, `composer.json`, `package.json`, `pyproject.toml`) and container/infra files (`Dockerfile`, `docker-compose*`) to understand runtime dependencies.

2. **Load Mapping Checklist & Inspect Core Paths**
   - Consult [architecture-mapping-guide.md](./references/architecture-mapping-guide.md).
   - Read runtime entrypoints (`Program.cs`, `*Application.java`, `main.go`, `routes/*.php`, `src/main.*`), DI/wiring config, database configuration/migrations, and 1–2 representative vertical slices end-to-end.
   - For medium/large repositories, delegate deep exploration to `codebase-explorer` in `read-only` mode.

3. **Surface Coupling & Architectural Risks**
   - Inspect any circular dependencies (`circularDependencies`) and high fan-in/fan-out modules (`couplingHotspots`) reported by `analyze_module_dependencies`.
   - Confirm whether boundaries follow layered, clean/hexagonal, modular-monolith, or tightly coupled patterns.

4. **Deliver the Onboarding Brief**
   - Summarize: **System Purpose & Stack**, **Module/Layer Map** (include a concise Mermaid `flowchart` when helpful), **Entrypoints & APIs**, **Critical Flows (`file:line`)**, **Coupling Hotspots**, and a **Recommended Reading Order** for new developers.
   - Do not modify project files unless the user explicitly asks to write documentation (e.g. updating `README.md` or `ARCHITECTURE.md`).
