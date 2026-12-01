import type { AppEnv } from "./types";

const GEMINI_EMBEDDING_MODEL = "gemini-embedding-2" as const;
const GEMINI_EMBEDDING_DIMENSIONS = 768;
const GEMINI_API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

type EmbeddingBindings = Pick<
  AppEnv["Bindings"],
  "GOOGLE_GENERATIVE_AI_API_KEY"
>;

export type EmbeddingPurpose = "document" | "query";

/**
 * A single Gemini Embedding 2 content part. Text and inline media can be
 * mixed in one request; the model returns one 768-dimensional vector for the
 * combined input. Keep media payloads small and prefer URLs/R2 references for
 * large video assets.
 */
export type EmbeddingPart =
  | { text: string }
  | {
      inline_data: {
        data: string;
        mime_type: string;
      };
    };

export type EmbeddingInput = string | EmbeddingPart[];

export interface EmbeddingResult {
  model: string;
  values: number[];
}

export const formatSearchDocumentInput = (title: string, content: string) =>
  `title: ${title || "none"} | text: ${content}`;

export const formatSearchQueryInput = (query: string) =>
  `task: search result | query: ${query}`;

const toParts = (
  input: EmbeddingInput,
  purpose: EmbeddingPurpose
): EmbeddingPart[] => {
  if (Array.isArray(input)) {
    return input;
  }

  return [
    {
      text: purpose === "query" ? formatSearchQueryInput(input) : input,
    },
  ];
};

export const generateEmbedding = async (
  env: EmbeddingBindings,
  input: EmbeddingInput,
  purpose: EmbeddingPurpose
): Promise<EmbeddingResult | null> => {
  if (!env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return null;
  }

  const values = await generateGeminiEmbedding(
    env.GOOGLE_GENERATIVE_AI_API_KEY,
    toParts(input, purpose)
  );

  return values
    ? {
        model: `${GEMINI_EMBEDDING_MODEL}:${GEMINI_EMBEDDING_DIMENSIONS}`,
        values,
      }
    : null;
};

const generateGeminiEmbedding = async (
  apiKey: string,
  parts: EmbeddingPart[]
): Promise<number[] | null> => {
  const response = await fetch(
    `${GEMINI_API_BASE_URL}/models/${GEMINI_EMBEDDING_MODEL}:embedContent`,
    {
      body: JSON.stringify({
        content: {
          parts,
        },
        output_dimensionality: GEMINI_EMBEDDING_DIMENSIONS,
      }),
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      method: "POST",
    }
  );

  if (!response.ok) {
    return null;
  }

  const payload = (await response.json()) as {
    embedding?: { values?: number[] };
    embeddings?: { values?: number[] }[];
  };

  return payload.embedding?.values ?? payload.embeddings?.[0]?.values ?? null;
};
