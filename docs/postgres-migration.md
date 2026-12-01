# Postgres migration

**Status:** application migration complete locally; PlanetScale + Hyperdrive provisioning pending credentials **Date:** 2026-10-29 **Target:** PlanetScale Postgres behind Cloudflare Hyperdrive

## Summary

RallyCasts now runs its relational workload on Postgres in local development and tests. D1 has been removed from the server, queue, cron, and Durable Object bindings. The Drizzle schema was converted to `pg-core` (56 tables), a Postgres baseline migration was generated, Gemini Embedding 2 vectors now live in pgvector, and the full server suite passes against a real Postgres 17 database with pgvector 0.8.7.

The remaining work is operational: create the PlanetScale Postgres database, enable pgvector, create the Hyperdrive configuration, and run the migration in staging/production. No PlanetScale or Cloudflare credentials were available in this environment, so those steps could not be executed here.

## Target architecture

```
Workers / Hono
  ├── Hyperdrive (HYPERDRIVE binding)
  │     └── PlanetScale Postgres (primary relational DB)
  │           ├── 56 app/auth/league tables
  │           ├── search_document.embedding vector(768) + HNSW
  │           └── message / conversation (durable social messages)
  ├── Durable Objects (SQLite-backed)
  │     ├── ChatRoom (live event chat)
  │     ├── VenuePresence
  │     ├── EventCoordinator
  │     └── UserNotifications
  ├── R2 (media)
  └── Gemini Embedding 2 (multimodal embedding API)
```

### D1's place in the stack

D1 is no longer used for the primary database. Chat is already handled by the `ChatRoom` Durable Object (SQLite-backed per room), and durable social messages live in Postgres (`conversation`, `message`). There is no remaining relational workload that needs D1. If a future feature needs an edge-local ephemeral store, a Durable Object is the better fit than reintroducing a second primary database.

## What changed

### Database schema and client

- `packages/db/src/schema/*` converted from `drizzle-orm/sqlite-core` to `drizzle-orm/pg-core`.
- SQLite integer timestamps became `timestamp with time zone`; integer booleans became `boolean`; `real` coordinates became `double precision`.
- `packages/db/src/index.ts` now uses `drizzle-orm/postgres-js` + `postgres`. `createDb()` accepts either a Hyperdrive connection string or an existing postgres.js client (used by tests).
- `packages/db/src/migrations-pg/0000_init.sql` is the Postgres baseline. It creates the `vector` extension and the 56 tables/indexes.
- `packages/db/drizzle.config.ts` targets the `postgresql` dialect and `src/migrations-pg`.
- The old `src/migrations` SQLite history is retained for reference/rollback; it is not applied to Postgres.

### Auth

- `packages/auth` now takes a Postgres connection string and uses `drizzleAdapter(..., { provider: "pg" })`.
- The auth tables (`user`, `session`, `account`, `verification`, `apikey`, `passkey`) were converted to Postgres types. Auth sign-up/session tests pass against Postgres.

### Embeddings: Gemini Embedding 2 + pgvector

- Provider stays **Google Gemini Embedding 2**, including multimodal content parts (`text` and `inline_data` media) in `apps/server/src/lib/embeddings.ts`.
- `search_document.embedding` is `vector(768)` with an HNSW cosine index (`search_document_embedding_idx`).
- `apps/server/src/lib/search-index.ts` stores the generated vector directly on the document row; it no longer calls Vectorize.
- `apps/server/src/lib/search-vectors.ts` runs nearest-neighbor queries with `cosineDistance(...)` (`<=>`), ordered by the HNSW index.
- `search`, the home feed, and the legacy video feed use the same pgvector helper. Vectorize and the `SEARCH_INDEX` binding were removed.
- Backfill remains `POST /api/v1/search/backfill`: it upserts documents and schedules Gemini embedding generation. Existing rows with `embedding_status = 'pending'` can be re-embedded after cutover.

### Workers, queues, and cron

- `HYPERDRIVE` replaces `DB` in `AppEnv` and every queue/cron/DO environment.
- Health check executes `select 1` through Hyperdrive.
- `wrangler.jsonc` declares a `HYPERDRIVE` binding for local development.
- `packages/infra/alchemy.run.ts` creates a `Cloudflare.Hyperdrive.Connection` from `DATABASE_URL` (and `LOCAL_DATABASE_URL` for dev), then binds it to the server, web, ads, geofence, event-activity, and maintenance Workers.

### Tests

- The D1 migration/test harness was replaced with a real Postgres harness:
  - `apps/server/src/test/global-setup.ts` resets the schema and applies `0000_init.sql` once per run.
  - `apps/server/src/test/setup.ts` truncates all tables before each test and installs a test-only D1-compatible seeding shim.
  - `apps/server/src/test/d1-compat.ts` translates the small D1-style `prepare/bind/run/all/first/batch` surface used by existing tests into Postgres SQL (including `?` → `$n`, `"user"` quoting, boolean and alias normalization). New tests should use Drizzle or postgres.js directly.
- `apps/server/vitest.config.ts` passes a `HYPERDRIVE` local connection string and `DATABASE_URL` to the Workers test runtime.

**Verification:** `37/37` test files and `203/203` tests pass against Postgres 17 with pgvector 0.8.7. Server, db, and auth typechecks pass.

## PlanetScale Postgres setup

These are the manual steps that require PlanetScale and Cloudflare access.

1. Create a PlanetScale Postgres database and a non-production branch for migration validation. Use a user-defined application role, not the default role.
2. Enable the **pgvector** extension from the PlanetScale Extensions tab, then install it in the database:

   ```sql
   CREATE EXTENSION IF NOT EXISTS vector;
   ```

3. Decide on the connection path:
   - Direct port `5432` for session-dependent features.
   - PgBouncer port `6432` for high-churn application connections. Hyperdrive also pools connections; start with the direct endpoint and review `branch connections top` after load testing.
4. Store the connection string as `DATABASE_URL` in the deployment secret manager. For local development, use `LOCAL_DATABASE_URL`.
5. Apply the baseline migration through the normal migration workflow:

   ```sh
   DATABASE_URL=postgres://... bunx drizzle-kit migrate
   ```

   Validate on the non-production branch first. The migration is a fresh baseline; do not run the legacy SQLite migrations against Postgres.

6. Enable PITR/backups and confirm a restore drill before production cutover.

## Cloudflare Hyperdrive setup

Alchemy creates the Hyperdrive configuration in `packages/infra/alchemy.run.ts` from `DATABASE_URL`. It also supplies `LOCAL_DATABASE_URL` as the dev origin.

Required deployment environment variables:

- `DATABASE_URL` — PlanetScale Postgres connection string (required in production; the infra stack throws if missing).
- `LOCAL_DATABASE_URL` — local Postgres URL for `alchemy dev` (optional; defaults to `DATABASE_URL`).

The Worker binding is `HYPERDRIVE`; application code reads `env.HYPERDRIVE.connectionString`.

If provisioning Hyperdrive manually instead of through Alchemy:

```sh
npx wrangler hyperdrive create rallycasts-pg \
  --connection-string="postgres://USER:PASSWORD@HOST:5432/DATABASE"
```

Then add the returned ID to `apps/server/wrangler.jsonc` and the Worker env.

## Local development and tests

Prerequisites: PostgreSQL 17+ with pgvector available.

```sh
createdb rallycasts_test
psql rallycasts_test -c 'CREATE EXTENSION IF NOT EXISTS vector;'

export DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/rallycasts_test
bunx drizzle-kit migrate

cd apps/server
DATABASE_URL="$DATABASE_URL" bunx vitest run
```

The test harness drops/recreates the public schema once per run and truncates tables before each test. It expects a dedicated test database and refuses to run unless the URL is local (`127.0.0.1`, `localhost`, or `::1`) and the database name ends with `_test`. This prevents a copied production `DATABASE_URL` from destroying real data.

CI runs the server tests against a `pgvector/pgvector:pg17` service and passes `DATABASE_URL` through Turbo. The migration is applied by the test global setup.

## Production cutover runbook

1. **Freeze writes** or schedule a maintenance window. At 0 users this is trivial; after launch, use a short read-only window.
2. **Inventory and export D1** before cutover. Do not assume production is empty. Export every table that contains data worth preserving: `wrangler d1 export <db> --remote --output=d1-backup.sql`. Record row counts and decide which tables need a data transfer versus a fresh start.
3. **Apply the Postgres migration** to the PlanetScale branch and validate the schema.
4. **Deploy** with `DATABASE_URL` and the Hyperdrive binding. Confirm `/health` returns 200 and auth sign-up/sign-in works.
5. **Backfill embeddings**: call `POST /api/v1/search/backfill` as an admin, or run the existing backfill job, until `search_document.embedding_status` has no pending rows. Search falls back to keyword mode while embeddings are pending.
6. **Verify** caster/player/event/venue search, home feed, chat, and payments.
7. **Remove D1** from the deployment once Postgres is healthy. Keep the D1 export until the rollback window closes.

### Rollback

The application rollback is a deploy of the previous Worker version, which still points at D1. Because the Postgres migration is a fresh baseline and D1 was not modified, rollback does not require a reverse schema migration. Do not delete the D1 database until the rollback window has passed.

## Remaining work / blockers

- **Credentials:** PlanetScale database/branch/role and Cloudflare Hyperdrive creation were not available in this environment. The config is in place; the provisioning commands above are the manual step.
- **CI:** the server test job now uses a PostgreSQL 17 + pgvector service and the harness applies the baseline automatically. Confirm the workflow on the PR before merging.
- **Production data:** inventory D1, decide what must be transferred, and rehearse the transfer/backfill on a staging PlanetScale branch. Do not assume production is empty.
- **Staging cutover/rollback:** validate the cutover and rollback on staging before touching production.
- **Deployment workflow:** update any deploy workflow that still assumes D1 (`wrangler d1 migrations apply`) to use the Postgres migration workflow.
- **Monitoring:** add PlanetScale Query Insights tags and review slow queries after launch. Consider Traffic Control for analytics/backfill jobs if they share the primary database.
- **Search tuning:** HNSW parameters and `topK` should be tuned with real data. The current index uses pgvector defaults.
- **D1 decommission:** export and delete the D1 database only after the production rollback window closes.
