# PHP / Laravel / Symfony Review Checklist

Load this checklist when `composer.json`, `*.php`, Laravel, Symfony, or Doctrine files are in scope.

## 1. Type Safety & Correctness
- **Strict types & loose comparison**: encourage `declare(strict_types=1);` in new domain/service classes. Flag loose `==` / `!=` or `in_array($val, $arr)` without `true` strict flag on auth, tokens, IDs, or numeric strings (`"0e123"` type-juggling bugs in older patterns).
- **Error suppression `@`**: flag `@` operator hiding filesystem, network, or parsing failures.
- **Empty/falsy traps**: `empty("0")` is `true` in PHP—verify zero-value handling (`"0"`, `0`, `0.0`) on amounts, quantities, and filter params.

## 2. Database, ORM (Eloquent / Doctrine) & Performance
- **N+1 queries & lazy loading**: iterating Eloquent relations or Doctrine associations inside loops/Blade/Twig templates without `->with([...])` / `JOIN FETCH`. Consider flagging missing `Model::preventLazyLoading()` in non-production configs.
- **Unbounded collections**: `Model::all()`, `->get()`, or Doctrine `findAll()` on growing tables without pagination (`paginate()`, `cursorPaginate()`, `chunkById()`, or `LIMIT`).
- **Raw SQL injection**: flag `DB::raw(...)`, `whereRaw("... $var")`, `orderByRaw($request->sort)`, or Doctrine `createQuery("... $var")` without bound parameters (`?` / `:param`) or strict column allowlists.
- **Transaction safety**: multi-table mutations should wrap in `DB::transaction(fn () => ...)` or Doctrine `$em->wrapInTransaction(...)`; avoid external HTTP calls inside DB transactions.
- **Queue worker memory & stale state**: long-lived queue workers (`queue:work` / Symfony Messenger) keep static caches, Doctrine `EntityManager` identity maps, and open resources across jobs unless cleared/reset.

## 3. Laravel / Symfony Security & Mass Assignment
- **Mass assignment**: flag `$request->all()` passed directly into `Model::create(...)` / `->update(...)` or unvalidated `$guarded = []` models; require validated payloads (`$request->validated()`) and explicit `$fillable`.
- **Authorization & IDOR**: verify controller actions enforce Policies/Gates (`$this->authorize(...)`, `$this->denyAccessUnlessGranted(...)`) or scoped tenant relationships rather than trusting route `{id}` alone.
- **Unsafe deserialization & file ops**:
  - Never call `unserialize($untrustedInput)` without `['allowed_classes' => false]` (prefer `json_decode`).
  - Validate file uploads by server-side MIME/magic bytes, randomized filenames, and safe storage outside public webroot; beware `phar://` stream wrapper in file functions if user controls path prefixes.
- **Command & XSS sinks**:
  - `exec()`, `shell_exec()`, `system()`, `passthru()`, `proc_open()` must escape inputs with `escapeshellarg()` or better use `Symfony\Component\Process\Process` with array arguments.
  - Blade `{!! $var !!}` or Twig `|raw` with user-controlled strings causes stored/reflected XSS.
- **Secret & debug leaks**: ensure `APP_DEBUG=false` in production templates, no secrets committed in `.env*` or logs, and hash comparisons for webhooks/tokens use `hash_equals()`.
