import type { createDb } from "@rallycaststv/db";
import { eventMatch } from "@rallycaststv/db/schema/domain";

type Db = ReturnType<typeof createDb>;
type NewEventMatch = typeof eventMatch.$inferInsert;

/**
 * D1 caps a statement at 100 bound parameters. event_match has 17 columns
 * (13 original + 4 nullable league side-label/team columns), so four rows per
 * INSERT is 68 params — under the 90-param target with headroom.
 */
export const EVENT_MATCH_INSERT_CHUNK_SIZE = 4;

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
