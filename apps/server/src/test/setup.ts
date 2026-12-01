import { env } from "cloudflare:workers";
import postgres from "postgres";
import { beforeEach } from "vitest";

import { D1Compat } from "./d1-compat";
import { requireLocalTestDatabase } from "./database-url";

const testEnv = env as unknown as {
  DATABASE_URL?: string;
  DB: D1Compat;
  HYPERDRIVE: { connectionString: string };
};

const connectionString = requireLocalTestDatabase(
  testEnv.DATABASE_URL ?? testEnv.HYPERDRIVE.connectionString
);
const client = postgres(connectionString, { max: 1, prepare: false });

// Route tests still seed with the D1-style prepare/bind API. Point that at the
// real Postgres test database; production code always uses HYPERDRIVE.
testEnv.DB = new D1Compat(client);

beforeEach(async () => {
  const tables = await client<{ tablename: string }[]>`
    select tablename from pg_tables where schemaname = 'public'
  `;

  if (tables.length === 0) {
    return;
  }

  const tableList = tables
    .map(({ tablename }) => `"${tablename.replaceAll('"', '""')}"`)
    .join(", ");

  await client.unsafe(`truncate table ${tableList} restart identity cascade`);
});
