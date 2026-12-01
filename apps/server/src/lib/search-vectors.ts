import type { Database } from "@rallycaststv/db";
import { searchDocument } from "@rallycaststv/db/schema/domain";
import {
  and,
  cosineDistance,
  eq,
  getTableColumns,
  isNotNull,
} from "drizzle-orm";

type SearchDocumentRow = typeof searchDocument.$inferSelect;

export interface SemanticDocumentRow extends SearchDocumentRow {
  distance: number;
}

/**
 * Nearest-neighbor search over Gemini Embedding 2 vectors stored in pgvector.
 * The HNSW index is created in the Postgres migration; keep the ORDER BY
 * expression identical to the index operator class (vector_cosine_ops).
 */
export const semanticSearchDocuments = async ({
  db,
  limit = 10,
  vector,
}: {
  db: Database;
  limit?: number;
  vector: number[];
}): Promise<SemanticDocumentRow[]> => {
  const rows = await db
    .select({
      ...getTableColumns(searchDocument),
      distance: cosineDistance(searchDocument.embedding, vector),
    })
    .from(searchDocument)
    .where(
      and(
        eq(searchDocument.embeddingStatus, "ready"),
        isNotNull(searchDocument.embedding)
      )
    )
    .orderBy(cosineDistance(searchDocument.embedding, vector))
    .limit(limit);

  return rows.map((row) => ({
    ...row,
    distance: Number(row.distance),
  }));
};

/** Convert pgvector cosine distance (0..2) to the 0..1 similarity used by feeds. */
export const similarityFromDistance = (distance: number) =>
  Math.max(0, Math.min(1, 1 - distance));
