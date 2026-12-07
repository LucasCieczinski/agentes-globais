# C# / .NET / ASP.NET Core Review Checklist

Load this checklist when `*.sln`, `*.csproj`, `.cs`, ASP.NET Core, or Entity Framework Core files are in scope.

## 1. Async, Deadlocks & Thread-Pool Starvation
- **Sync-over-async**: flag `.Result`, `.Wait()`, `.GetAwaiter().GetResult()` in ASP.NET Core request paths or UI/legacy synchronization contexts—causes deadlocks and thread-pool starvation under load.
- **`async void`**: forbidden outside top-level event handlers; unobserved exceptions crash the entire .NET process.
- **`CancellationToken` propagation**: controller/Minimal API endpoints, MediatR handlers, EF Core queries (`ToListAsync(ct)`), and `HttpClient` calls should accept and forward `CancellationToken` so aborted requests stop wasting DB/CPU resources.
- **Fire-and-forget `Task.Run`**: unawaited background tasks lose exceptions and silently die during app shutdown or DI scope disposal (using scoped services like `DbContext` inside `Task.Run` throws `ObjectDisposedException`).

## 2. Dependency Injection & Resource Lifecycle
- **Captive dependencies**: injecting a `Scoped` service (especially `DbContext` or unit-of-work) into a `Singleton` service or `IHostedService` causes stale data, concurrency crashes, and memory leaks.
- **`HttpClient` socket exhaustion**: instantiating `new HttpClient()` per request exhausts OS sockets/SNAT ports and misses DNS rotation; require `IHttpClientFactory` / typed clients with configured `Timeout` / resilience handlers.
- **`IDisposable` / `IAsyncDisposable`**: ensure `Stream`, `SqlConnection`, `HttpResponseMessage`, `MemoryStream`, and manually created `IServiceScope` use `using` / `await using`.

## 3. Entity Framework Core & Data Access
- **Read queries without `.AsNoTracking()`**: tracking read-only list queries wastes memory and CPU; enable `AsNoTracking()` (or `AsNoTrackingWithIdentityResolution()`).
- **Client-side evaluation / N+1**: watch for `IEnumerable` vs `IQueryable` premature `.ToList()`/`.AsEnumerable()` before `.Where()`/`.Take()`, or lazy loading inside `foreach` loops.
- **Unbounded `SaveChangesAsync` in loops**: batch updates/deletes or use `ExecuteUpdateAsync` / `ExecuteDeleteAsync` when appropriate (keeping concurrency tokens in mind).
- **Raw SQL interpolation**: `FromSqlRaw($"...")` or `ExecuteSqlRaw($"...")` is SQLi-vulnerable; require `FromSql($"...")` / `FromSqlInterpolated(...)` or explicit `SqlParameter`.

## 4. ASP.NET Core Security & Contracts
- **Over-posting / Mass Assignment**: binding EF Core entity classes directly as `[FromBody]` controller parameters lets attackers overwrite navigation properties, flags (`IsAdmin`), or tenant IDs; require dedicated input DTOs/records.
- **Auth attributes & tenant isolation**: check `[Authorize]` (or fallback policy), policy/role enforcement, and ensure resource queries filter by authenticated user/tenant ID rather than trusting `userId`/`tenantId` in the JSON body.
- **Unsafe deserialization & validation**: flag `BinaryFormatter`, `NetDataContractSerializer`, `TypeNameHandling.All` / `Auto` in `Newtonsoft.Json` without a strict `SerializationBinder`, and `ServerCertificateCustomValidationCallback` returning `true`.
- **Exception details leak**: ensure `UseDeveloperExceptionPage()` is strictly gated to `IsDevelopment()`, never leaked in production responses.
