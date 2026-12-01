import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as authSchema from "./schema/auth";
import * as domainSchema from "./schema/domain";
import * as leagueSchema from "./schema/leagues";

const schema = {
  ...authSchema,
  ...domainSchema,
  ...leagueSchema,
};

export type PostgresClient = ReturnType<typeof postgres>;

const clientOptions = {
  // Close idle per-request clients quickly. Hyperdrive pools the origin
  // connections; the Workers test runner otherwise exhausts max_connections.
  idle_timeout: 0.05,
  max: 1,
  max_lifetime: 30,
  prepare: false,
} as const;

/**
 * Create a Drizzle client for the primary Postgres database.
 *
 * In Workers, pass the Hyperdrive connection string:
 *   createDb(env.HYPERDRIVE.connectionString)
 *
 * In tests/scripts, pass a postgres.js client so it can be closed explicitly:
 *   const client = postgres(connectionString);
 *   const db = createDb(client);
 *   await client.end();
 */
export const createDb = (connection: string | PostgresClient) => {
  const client =
    typeof connection === "string"
      ? postgres(connection, clientOptions)
      : connection;

  return drizzle(client, { schema });
};

export type Database = ReturnType<typeof createDb>;
