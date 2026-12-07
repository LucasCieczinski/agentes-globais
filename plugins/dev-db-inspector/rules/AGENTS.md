# DB Inspector Guardrails (Read-Only)

When inspecting databases, schemas, indexes, or query plans, always enforce these safety rules:

1. **Strictly Read-Only Discipline**
   - Never run, propose as an inspection query, or bypass guards for mutating SQL (`INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, `CREATE`, `TRUNCATE`, `EXEC`, `COPY`, `GRANT`).
   - Always pass queries through `validate_readonly_sql` or use `select_readonly` / `explain_query` with bounded `maxRows` (`LIMIT`).

2. **Credentials & Privacy**
   - Never echo connection strings containing passwords, tokens, or credentials in chat or reports.
   - Never dump unmasked PII columns (`password_hash`, `token`, `cpf`, `ssn`, `email`) when sampling rows—inspect schema metadata (`list_tables`, `describe_table`, `list_indexes`) first.

3. **Evidence-Based Tuning**
   - Always inspect actual table definitions, existing indexes, and `EXPLAIN` output before recommending new indexes or query rewrites.
