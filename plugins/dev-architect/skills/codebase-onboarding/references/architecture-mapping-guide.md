# Architecture Mapping & Onboarding Guide

Structured heuristics for turning an unfamiliar codebase into a reliable mental model.

## 1. The 4-Layer Inspection Order
1. **Runtime & Build Surface**: Manifests (`pom.xml`, `*.csproj`, `go.mod`, `composer.json`, `package.json`), `Dockerfile`, `docker-compose*.yml`, and CI workflows reveal language versions, datastores, message brokers, and external dependencies in seconds.
2. **Bootstrap & Wiring**: Trace `Program.cs` / `Startup.cs`, `@SpringBootApplication` + `@Configuration`, `cmd/*/main.go` + wire/DI setup, or Laravel `bootstrap/app.php` + `ServiceProvider`s to see how HTTP, auth, DB pools, caches, and workers are wired.
3. **External Boundaries**: Map inbound surfaces (HTTP controllers/routes, gRPC services, queue consumers, cron/background jobs) and outbound surfaces (HTTP clients, SQL repositories, event publishers).
4. **One Vertical Slice End-to-End**: Follow a single core business command (e.g., `POST /orders`) from router -> auth/middleware -> validation -> domain service -> repository/transaction -> event emission.

## 2. Recognizing Common Enterprise Layouts
- **Layered (`controller -> service -> repository`)**: Watch for fat services holding business logic + HTTP DTOs + transaction orchestration, or repositories leaking ORM entities to controllers.
- **Clean / Hexagonal (`domain -> application -> infrastructure`)**: Domain has zero framework/ORM imports; ports (interfaces) live inside application/domain and adapters live in infrastructure. Verify dependency direction actually points inward.
- **Modular Monolith (`modules/<domain>/...`)**: Each module owns its domain logic, API, and schema tables; cross-module calls go through public module facades or in-process events rather than reaching into another module's repositories.
- **Go Standard Layout (`cmd/`, `internal/`, `pkg/`)**: `cmd/<app>/main.go` wires `internal/` packages; `internal/` enforces compiler-level encapsulation from external consumers.

## 3. Red Flags to Call Out During Onboarding
- **Circular module dependencies**: e.g., `orders -> billing -> orders` complicates testing, extraction, and reasoning about transaction boundaries.
- **God modules (`highestFanIn` / `highestFanOut`)**: Shared `Common`/`Utils`/`Core` packages coupled to everything, or orchestrator services importing every module.
- **Hidden side effects**: Implicit triggers, ORM lifecycle hooks (`@EntityListeners`, Eloquent observers, EF `SaveChanges` interceptors) mutating external state silently.
- **Dual-write gaps**: Updating the DB and publishing to Kafka/RabbitMQ/HTTP without an Outbox or compensation mechanism.
