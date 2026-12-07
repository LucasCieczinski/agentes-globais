# `dev-db-inspector`

Plugin modular para **inspeção segura e somente leitura de bancos de dados**: listagem de tabelas, colunas/PKs/FKs, índices, `EXPLAIN` de queries e consultas `SELECT` limitadas.

## Engines suportadas

- **SQLite (`sqlite`)**: nativo no `Node.js >= 22` via `node:sqlite` em modo `{ readOnly: true }` (zero dependências externas).
- **PostgreSQL (`postgres`)**: via `psql` no `PATH` (forçando `default_transaction_read_only=on`).
- **MySQL / MariaDB (`mysql`)**: via `mysql` no `PATH`.
- **SQL Server (`sqlserver`)**: via `sqlcmd` no `PATH`.

## Configuração opcional por variáveis de ambiente

- `DB_INSPECTOR_ENGINE`: `sqlite` | `postgres` | `mysql` | `sqlserver`
- `DB_INSPECTOR_TARGET` (ou `DATABASE_URL`): caminho do arquivo `.db`/`.sqlite` ou connection string/DSN.

## Uso rápido da CLI (sem MCP)

```bash
node tools/cli.mjs validate "SELECT id, name FROM users LIMIT 10"
node tools/cli.mjs tables --engine sqlite --target ./app.db
node tools/cli.mjs describe users --engine sqlite --target ./app.db
node tools/cli.mjs indexes users --engine sqlite --target ./app.db
node tools/cli.mjs explain "SELECT * FROM users WHERE email = 'a@b.com'" --engine sqlite --target ./app.db
node tools/cli.mjs query "SELECT id FROM users" --engine sqlite --target ./app.db --max-rows 20
```
