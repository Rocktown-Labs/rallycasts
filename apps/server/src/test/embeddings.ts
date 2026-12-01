const DIMENSIONS = 768;

/** Deterministic 768-dimensional vector for pgvector test fixtures. */
export const testEmbeddingValues = (seed = 0.1): number[] =>
  Array.from({ length: DIMENSIONS }, (_, index) => seed + (index % 17) / 1000);

/** JSON literal accepted by `?::vector` in raw test seeding SQL. */
export const testEmbeddingJson = (seed = 0.1): string =>
  JSON.stringify(testEmbeddingValues(seed));

/** Gemini Embedding 2 response shape used by the route tests. */
export const testEmbeddingResponse = (seed = 0.1) =>
  Response.json({ embedding: { values: testEmbeddingValues(seed) } });
