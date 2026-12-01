import fs from "node:fs";
import path from "node:path";

import postgres from "postgres";

import { requireLocalTestDatabase } from "./database-url";

const DEFAULT_DATABASE_URL =
  "postgres://postgres:postgres@127.0.0.1:5432/rallycasts_test";

/**
 * Vitest global setup: reset the Postgres test database once per test run and
 * apply the generated Postgres migration. Individual test files only truncate
 * tables, so this stays fast.
 */
export default async function setup() {
  const databaseUrl = requireLocalTestDatabase(
    process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL
  );
  const client = postgres(databaseUrl, { max: 1, prepare: false });

  try {
    await client.unsafe("set client_min_messages to warning");
    await client.unsafe("drop schema if exists public cascade");
    await client.unsafe("create schema public");

    const migrationPath = path.resolve(
      process.cwd(),
      "../../packages/db/src/migrations-pg/0000_init.sql"
    );
    const migrationSql = fs.readFileSync(migrationPath, "utf-8");
    const statements = migrationSql
      .split("--> statement-breakpoint")
      .map((statement) => statement.trim())
      .filter(Boolean);

    await client.begin(async (tx) => {
      for (const statement of statements) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- DDL must run in order
        await tx.unsafe(statement);
      }
    });
  } finally {
    await client.end();
  }
}
