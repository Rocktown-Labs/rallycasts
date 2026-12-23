/* oxlint-disable max-classes-per-file, typescript/parameter-properties, eslint/class-methods-use-this, eslint/require-await, eslint/no-plusplus, eslint/prefer-named-capture-group -- test-only D1 compatibility shim */
import type postgres from "postgres";

type Sql = ReturnType<typeof postgres>;

type Row = Record<string, unknown>;

/**
 * Test-only shim that lets the existing route tests keep their D1-style
 * seeding calls while executing against the real Postgres test database.
 *
 * It intentionally supports only the small SQL surface used by tests:
 * positional `?` parameters, prepare/bind/run/all/first, and batch. New tests
 * should prefer Drizzle or postgres.js directly.
 */
export class D1Compat {
  constructor(private readonly client: Sql) {}

  prepare(query: string) {
    return new D1CompatStatement(this.client, query);
  }

  async batch(statements: D1CompatStatement[]) {
    return Promise.all(statements.map((statement) => statement.run()));
  }
}

class D1CompatStatement {
  private params: unknown[] = [];

  constructor(
    private readonly client: Sql,
    private readonly query: string
  ) {}

  bind(...params: unknown[]) {
    this.params = params;
    return this;
  }

  async first<T = Row>(): Promise<T | null> {
    const rows = await this.execute();
    return (rows[0] as T | undefined) ?? null;
  }

  async all<T = Row>() {
    const rows = await this.execute();
    return {
      meta: { changes: 0, duration: 0 },
      results: rows as T[],
      success: true as const,
    };
  }

  async run() {
    const rows = await this.execute();
    return {
      meta: { changes: rows.length, duration: 0 },
      results: rows,
      success: true as const,
    };
  }

  private async execute(): Promise<Row[]> {
    const query = normalizeSql(toPostgresPlaceholders(this.query));
    return (await this.client.unsafe(query, this.params as never[])) as Row[];
  }
}

const toPostgresPlaceholders = (query: string) => {
  let index = 0;
  return query.replaceAll("?", () => `$${++index}`);
};

const normalizeSql = (query: string) =>
  query
    .replaceAll(/\bcount\(\*\)(?!::)/giu, "count(*)::int")
    .replaceAll(
      /\b(insert\s+into|update|delete\s+from|from|join)\s+user\b/giu,
      '$1 "user"'
    )
    .replaceAll(
      /(insert\s+into\s+"?user"?\s*\([^)]*email_verified[^)]*\)\s*values\s*\([^)]*),\s*1\)/giu,
      "$1, true)"
    )
    .replaceAll(
      /(insert\s+into\s+"?user_subscription"?\s*\([^)]*cancel_at_period_end[^)]*\)\s*values\s*\([^)]*),\s*0\)/giu,
      "$1, false)"
    )
    .replaceAll(/\bas\s+([a-z][A-Za-z0-9_]*[A-Z][A-Za-z0-9_]*)\b/gu, 'as "$1"')
    .replaceAll(/\bemail_verified\s*=\s*1\b/gu, "email_verified = true")
    .replaceAll(/\bemail_verified\s*=\s*0\b/gu, "email_verified = false")
    .replaceAll(
      /\bcancel_at_period_end\s*=\s*1\b/gu,
      "cancel_at_period_end = true"
    )
    .replaceAll(
      /\bcancel_at_period_end\s*=\s*0\b/gu,
      "cancel_at_period_end = false"
    );
