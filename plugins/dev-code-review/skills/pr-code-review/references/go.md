# Go Backend Review Checklist

Load this checklist when `go.mod`, `*.go`, or Go microservice files are in scope.

## 1. Error Handling & `context.Context`
- **Ignored errors**: flag `_ = ...` on functions returning an `error` (especially `Close()`, `Flush()`, `Write()`, `Rollback()`, `Encode()`, `Unmarshal()`).
- **Error wrapping & inspection**: preserve root errors with `fmt.Errorf("...: %w", err)` and match with `errors.Is` / `errors.As` instead of fragile string comparison or `==`.
- **Context propagation**: pass `ctx context.Context` as the first parameter across handlers, services, DB queries (`QueryContext`/`ExecContext`), and outbound HTTP (`http.NewRequestWithContext`); never replace incoming request `ctx` with `context.Background()` in synchronous request work.
- **Context cancel leaks**: every `context.WithTimeout` / `context.WithCancel` / `context.WithDeadline` must pair with `defer cancel()`.

## 2. Concurrency, Goroutines & Data Races
- **Goroutine leaks**: launching `go func() { ... }()` without a clear exit condition (`ctx.Done()`, closed channel, `errgroup`, or `sync.WaitGroup`) leaks memory and goroutines permanently when consumers exit early.
- **Channel deadlocks & unbuffered sends**: sending on an unbuffered channel without checking `select { case ch <- v: case <-ctx.Done(): }` blocks forever if the receiver exits.
- **Data races & map concurrency**: concurrent map reads/writes panic the Go process; protect shared state with `sync.RWMutex`, atomics, or single-owner goroutines.
- **Copying synchronization primitives**: never pass structs containing `sync.Mutex`, `sync.RWMutex`, or `sync.WaitGroup` by value (`go vet` flags this).
- **Loop variable / shared slice aliasing**: watch for subtle slice `append` aliasing on shared backing arrays and check `go.mod` Go version (`>= 1.22` changed `for` loop variable semantics).

## 3. HTTP, DB & Resource Lifecycle
- **`http.DefaultClient` / missing timeouts**: `http.Get()` and `&http.Client{}` have **no timeout** (`Timeout: 0` = wait forever); require an explicit `Timeout` and transport timeouts (`DialContext`, `TLSHandshakeTimeout`, `ResponseHeaderTimeout`). On servers, require `ReadHeaderTimeout`, `ReadTimeout`, `WriteTimeout`, `IdleTimeout`.
- **Response body leaks**: always check `err` first, then `defer resp.Body.Close()`; drain small bodies if reusing keep-alive connections (`io.Copy(io.Discard, resp.Body)`).
- **`database/sql` correctness**:
  - Always `defer rows.Close()` **and** check `if err := rows.Err(); err != nil` after the `for rows.Next()` loop.
  - Transactions (`BeginTx`): use `defer tx.Rollback()` safely before operations and check `tx.Commit()` error.
  - Use parameterized placeholders (`$1`, `?`)—never `fmt.Sprintf` in SQL strings (if building dynamic identifiers/sort columns, strictly allowlist).
- **`defer` inside loops**: `defer` runs when the surrounding *function* returns, not at the end of each loop iteration—extract a helper function so file descriptors/locks/rows close per iteration.

## 4. Security (Go)
- **TLS verification disabled**: `InsecureSkipVerify: true` in `tls.Config` enables MitM attacks.
- **Command injection & path traversal**: check `exec.Command` avoiding `"sh", "-c"` with user input, and validate `filepath.Join(base, userPath)` against directory escape (recall `filepath.Clean` alone does not prevent `../` escape outside `base`).
- **Template XSS**: using `text/template` instead of `html/template` for HTML responses skips auto-escaping.
- **Weak randomness**: `math/rand` must never be used for tokens, secrets, CSRF, or session IDs—require `crypto/rand`.
