import type { createDb } from "@rallycaststv/db";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

type Db = ReturnType<typeof createDb>;
type Row<TTable extends SQLiteTable> = TTable["$inferInsert"];
type Selected<TTable extends SQLiteTable> = TTable["$inferSelect"];

/** D1 hard limit is 100 bound params per statement; target ≤ 90 for headroom. */
export const D1_SAFE_BIND_LIMIT = 90;

// Chunk sizes are derived from each table's FULL column count (see
// chunks.test.ts), not from the keys a caller happens to emit. Callers must
// normalize every row to the exact same key set (optional fields set to null)
// so Drizzle emits a fixed column count per statement.
// 21 cols → 84
export const LEAGUE_SESSION_INSERT_CHUNK = 4;
// 14 cols → 70
export const LEAGUE_CHECK_IN_INSERT_CHUNK = 5;
// 36 cols → 72 (3 × 36 = 108 would hit the hard limit)
export const SESSION_MATCHUP_INSERT_CHUNK = 2;
// 18 cols → 90
export const LEAGUE_PAYMENT_INSERT_CHUNK = 5;
// 9 cols → 72
export const SESSION_MATCHUP_PLAYER_INSERT_CHUNK = 8;
// 25 cols → 75
export const LEAGUE_STANDING_INSERT_CHUNK = 3;
// 11 cols → 77
export const LADDER_HISTORY_INSERT_CHUNK = 7;
// 11 cols → 55 (conservative 13-col budget = 65)
export const EVENT_REGISTRATION_INSERT_CHUNK = 5;
// 12 cols → 72 (conservative 14-col budget = 84; fixes unbounded legacy schedule insert)
export const LEGACY_LEAGUE_MATCHUP_INSERT_CHUNK = 6;

export interface InsertChunkedOptions {
  returning?: boolean;
}

/**
 * Inserts many rows as chunked INSERT statements so each statement stays under
 * D1's bind-parameter limit. Multiple chunks run in one `db.batch([...])`
 * (a single D1 transaction); a single chunk is a direct insert.
 *
 * Normalize row objects before calling: every row in a call must carry the
 * exact same key set (explicitly set optional fields to `null`).
 */
export async function insertChunked<
  TTable extends SQLiteTable,
  TRow extends Row<TTable>,
>(
  db: Db,
  table: TTable,
  rows: readonly TRow[],
  chunkSize: number,
  options: { returning: true }
): Promise<Selected<TTable>[]>;
export async function insertChunked<
  TTable extends SQLiteTable,
  TRow extends Row<TTable>,
>(
  db: Db,
  table: TTable,
  rows: readonly TRow[],
  chunkSize: number,
  options?: { returning?: false }
): Promise<void>;
export async function insertChunked<
  TTable extends SQLiteTable,
  TRow extends Row<TTable>,
>(
  db: Db,
  table: TTable,
  rows: readonly TRow[],
  chunkSize: number,
  options: InsertChunkedOptions = {}
): Promise<Selected<TTable>[] | void> {
  if (!Number.isInteger(chunkSize) || chunkSize < 1) {
    throw new Error(
      `insertChunked requires a positive integer chunkSize, got ${String(chunkSize)}`
    );
  }

  if (rows.length === 0) {
    return options.returning ? [] : undefined;
  }

  const chunks: TRow[][] = [];
  for (let index = 0; index < rows.length; index += chunkSize) {
    chunks.push(rows.slice(index, index + chunkSize));
  }

  const [firstChunk] = chunks;
  if (chunks.length === 1 && firstChunk) {
    const statement = db.insert(table).values(firstChunk);
    if (options.returning) {
      // Generic table: Drizzle's builder type narrows `.returning()` per
      // concrete table, so widen it here while keeping the awaitable shape.
      const inserted = await (
        statement as unknown as {
          returning: () => PromiseLike<Selected<TTable>[]>;
        }
      ).returning();
      return inserted;
    }
    await statement;
    return;
  }

  const statements = chunks.map((chunk) => {
    const statement = db.insert(table).values(chunk);
    if (options.returning) {
      // `.returning()` yields a batch item for the generic insert builder.
      return (
        statement as unknown as {
          returning: () => BatchItem<"sqlite">;
        }
      ).returning();
    }
    return statement;
  }) as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]];

  const results = await db.batch(statements);
  if (!options.returning) {
    return;
  }
  return results.flat() as Selected<TTable>[];
}
