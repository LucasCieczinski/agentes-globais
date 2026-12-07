# Java & Spring / Jakarta EE Review Checklist

Load this checklist when `pom.xml`, `build.gradle*`, `.java`, or Spring/Quarkus/Micronaut files are in scope.

## 1. Spring `@Transactional` Pitfalls
- **Self-invocation bypass**: calling a `@Transactional` method from another method in the same class bypasses the Spring AOP proxy—the transaction annotation is silently ignored.
- **Checked exceptions don't roll back by default**: `@Transactional` only rolls back on `RuntimeException` and `Error` unless `rollbackFor = Exception.class` is configured.
- **Transaction across external I/O**: calling `RestTemplate` / `WebClient` / `FeignClient` / Kafka sync send inside `@Transactional` holds DB connections from HikariCP until the remote call finishes, causing pool exhaustion under latency spikes.
- **Read-only queries**: read-only service methods should use `@Transactional(readOnly = true)` to skip dirty-checking overhead and allow read-replica routing where configured.

## 2. JPA / Hibernate Performance & Correctness
- **N+1 queries**: iterating lazy `@OneToMany` / `@ManyToOne` associations without `JOIN FETCH`, `@EntityGraph`, or DTO projections.
- **`spring.jpa.open-in-view` (OSIV)**: relying on lazy loading in controllers/serializers hides DB queries during JSON serialization and keeps DB sessions open during HTTP response writing.
- **Paging with `JOIN FETCH` on collections**: Hibernate warns `HHH90003004: firstResult/maxResults specified with collection fetch; applying in memory`—pulls entire result sets into JVM heap. Split ID pagination and batch fetch instead.
- **Equals/hashCode on `@Entity`**: avoid using mutable fields or generated IDs inconsistently across `Set`s before/after `persist()`.
- **Money `BigDecimal` scale & optimistic locking**: normalize `BigDecimal` scale (`setScale(..., RoundingMode.HALF_UP)`) to match `NUMERIC(p,s)` columns (avoid `equals()` traps between `10.0` and `10.00`), and require `@Version` optimistic locking (or atomic `UPDATE ... WHERE`) on concurrent read-modify-write mutations.
- **Entities exposed in `@RestController`**: causes accidental lazy-loading leaks, Jackson infinite recursion, or over-posting mass assignment.

## 3. Concurrency, Beans & Resource Safety
- **Singleton bean mutability**: `@Service`, `@Component`, `@Repository`, and `@Controller` are singletons by default—instance fields storing mutable state (e.g., `SimpleDateFormat`, `HashMap`, `ArrayList`, user context) cause cross-request race conditions and data leaks.
- **Virtual threads / WebFlux blocking**: calling `.block()`, `Thread.sleep()`, or JDBC inside reactive Netty event-loop threads stalls the entire server; watch synchronized blocks pinning Java 21 virtual threads around I/O.
- **Streams & Closeables**: `Files.lines()`, `Files.walk()`, `Stream` from Spring Data JPA, `Connection`, `PreparedStatement`, and `InputStream` must be closed with `try-with-resources`.
- **`Optional` misuse**: avoid `Optional.get()` without `isPresent()`/`orElseThrow()`, and avoid `Optional` as entity fields or method parameters.

## 4. Security & Deserialization (Java)
- **SQL / JPQL concatenation**: flag string concatenation in `createNativeQuery`, `createQuery`, `JdbcTemplate`, or MyBatis `${...}` (require `# {...}` or `?` / named parameters).
- **Deserialization**: flag `ObjectInputStream.readObject()`, `XMLDecoder`, Snakeyaml `new Yaml()` without `SafeConstructor`, or Jackson `enableDefaultTyping()` / `activateDefaultTyping` with permissive `PolymorphicTypeValidator`.
- **XXE**: `DocumentBuilderFactory`, `SAXParserFactory`, `XMLInputFactory` without `FEATURE_SECURE_PROCESSING` and disabled DOCTYPE/external entities.
- **SpEL injection**: user input passed to `SpelExpressionParser.parseExpression()`.
- **Spring Security**: check `@PreAuthorize` / `SecurityFilterChain` ordering (`permitAll()` placed too broadly), CSRF disabled on cookie sessions, and `CorsConfiguration` combining `allowedOrigins("*")` with `allowCredentials(true)`.
