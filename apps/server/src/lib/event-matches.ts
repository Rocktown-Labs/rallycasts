import type { createDb } from "@rallycaststv/db";
import { eventMatch } from "@rallycaststv/db/schema/domain";

type Db = ReturnType<typeof createDb>;
type NewEventMatch = typeof eventMatch.$inferInsert;

/**
 * D1 caps a statement at 100 bound parameters and event_match has 13 columns,
 * so at most 7 rows fit in one INSERT. Five rows (65 params) leaves headroom
 * for new columns.
 */
export const EVENT_MATCH_INSERT_CHUNK_SIZE = 5;

/**
 * Inserts many event_match rows as chunked INSERTs inside one D1 batch, so a
 * large bracket stays under the bind limit and is still written atomically.
 */
export const insertEventMatches = async (db: Db, rows: NewEventMatch[]) => {
  const statements = [];
  for (
    let index = 0;
    index < rows.length;
    index += EVENT_MATCH_INSERT_CHUNK_SIZE
  ) {
    statements.push(
      db
        .insert(eventMatch)
        .values(rows.slice(index, index + EVENT_MATCH_INSERT_CHUNK_SIZE))
    );
  }
  const [first, ...rest] = statements;
  if (!first) {
    return;
  }
  await db.batch([first, ...rest]);
};
