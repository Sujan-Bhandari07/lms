import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { RagServiceError } from "../../config/qdrant.config";
import { getProviderApiKey } from "./llm-provider-manager";
import { redactSecrets } from "./security";

export const DEFAULT_EMBEDDING_MODEL = "gemini-embedding-001";

let cachedModelName: string | null = null;
let cachedApiKey: string | null = null;
let cachedEmbeddings: GoogleGenerativeAIEmbeddings | null = null;
let cachedDimensions: number | null = null;

export function getEmbeddingModelName(): string {
  return process.env.EMBEDDING_MODEL?.trim() || DEFAULT_EMBEDDING_MODEL;
}

export function getEmbeddings(): GoogleGenerativeAIEmbeddings {
  const apiKey = getProviderApiKey("google");
  if (!apiKey) {
    throw new RagServiceError(
      "RAG_EMBEDDING_NOT_CONFIGURED",
      "Embedding provider is not configured. Set a valid GOOGLE_API_KEY for RAG embeddings.",
    );
  }
  const model = getEmbeddingModelName();
  if (
    cachedEmbeddings &&
    cachedModelName === model &&
    cachedApiKey === apiKey
  ) {
    return cachedEmbeddings;
  }
  cachedModelName = model;
  cachedApiKey = apiKey;
  cachedDimensions = null;
  cachedEmbeddings = new GoogleGenerativeAIEmbeddings({
    model,
    apiKey,
  });
  return cachedEmbeddings;
}

export async function getEmbeddingDimensions(): Promise<number> {
  const embeddings = getEmbeddings();
  if (cachedDimensions !== null) return cachedDimensions;
  try {
    const vector = await embeddings.embedQuery("dimension probe");
    if (!Array.isArray(vector) || vector.length === 0) {
      throw new RagServiceError(
        "RAG_EMBEDDING_ERROR",
        `Embedding model "${getEmbeddingModelName()}" returned an empty vector.`,
      );
    }
    cachedDimensions = vector.length;
    return vector.length;
  } catch (error) {
    if (error instanceof RagServiceError) throw error;
    const msg = redactSecrets(error);
    const isAuth =
      /401|403|api key not valid|unauthenticated|access_token_type_unsupported/i.test(
        msg,
      );
    throw new RagServiceError(
      isAuth ? "RAG_EMBEDDING_AUTH_ERROR" : "RAG_EMBEDDING_ERROR",
      isAuth
        ? `Embedding authentication failed for model "${getEmbeddingModelName()}". Verify GOOGLE_API_KEY is a valid Gemini API key.`
        : `Embedding request failed for model "${getEmbeddingModelName()}": ${msg}`,
      error,
    );
  }
}

export function resetEmbeddingCache() {
  cachedModelName = null;
  cachedApiKey = null;
  cachedEmbeddings = null;
  cachedDimensions = null;
}
