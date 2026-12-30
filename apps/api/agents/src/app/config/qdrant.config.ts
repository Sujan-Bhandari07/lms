import { QdrantClient } from "@qdrant/js-client-rest";
import { redactSecrets } from "../agent/models/security";

export const DEFAULT_QDRANT_COLLECTION = "Ujyalo";

export type RagErrorCode =
  | "RAG_NOT_CONFIGURED"
  | "RAG_UNAVAILABLE"
  | "RAG_AUTH_ERROR"
  | "RAG_COLLECTION_NOT_FOUND"
  | "RAG_DIMENSION_MISMATCH"
  | "RAG_EMBEDDING_NOT_CONFIGURED"
  | "RAG_EMBEDDING_AUTH_ERROR"
  | "RAG_EMBEDDING_ERROR";

export class RagServiceError extends Error {
  public readonly code: RagErrorCode;
  public readonly cause?: unknown;

  constructor(code: RagErrorCode, message: string, cause?: unknown) {
    super(redactSecrets(message));
    this.name = "RagServiceError";
    this.code = code;
    this.cause = cause;
  }
}

export interface QdrantConfig {
  url: string;
  apiKey?: string;
  collection: string;
}

export function getQdrantConfig(collectionOverride?: string): QdrantConfig {
  const rawUrl =
    process.env.QDRANT_URL?.trim() || process.env.QDRANT_CLUSTER?.trim();
  if (!rawUrl) {
    throw new RagServiceError(
      "RAG_NOT_CONFIGURED",
      "Qdrant is not configured. Set QDRANT_CLUSTER (or QDRANT_URL) in the agents service environment.",
    );
  }
  let url: string;
  try {
    const parsed = new URL(rawUrl);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      throw new Error("URL must use http or https.");
    }
    url = rawUrl.replace(/\/+$/, "");
  } catch (error) {
    throw new RagServiceError(
      "RAG_NOT_CONFIGURED",
      `Invalid Qdrant URL configuration: ${redactSecrets(error)}`,
      error,
    );
  }

  return {
    url,
    apiKey: process.env.QDRANT_API_KEY?.trim() || undefined,
    collection:
      collectionOverride?.trim() ||
      process.env.QDRANT_COLLECTION?.trim() ||
      DEFAULT_QDRANT_COLLECTION,
  };
}

let cachedUrl: string | null = null;
let cachedApiKey: string | undefined;
let cachedClient: QdrantClient | null = null;

export function getQdrantClient(): QdrantClient {
  const config = getQdrantConfig();
  if (
    cachedClient &&
    cachedUrl === config.url &&
    cachedApiKey === config.apiKey
  ) {
    return cachedClient;
  }
  cachedUrl = config.url;
  cachedApiKey = config.apiKey;
  cachedClient = new QdrantClient({
    url: config.url,
    apiKey: config.apiKey,
    timeout: Number(process.env.QDRANT_TIMEOUT_MS || 10000),
    checkCompatibility: false,
  });
  return cachedClient;
}

export function resetQdrantClient() {
  cachedUrl = null;
  cachedApiKey = undefined;
  cachedClient = null;
}

export function classifyQdrantError(error: unknown): RagServiceError {
  if (error instanceof RagServiceError) return error;
  const msg = redactSecrets(error);
  const status =
    error && typeof error === "object"
      ? (error as { status?: number; statusCode?: number }).status ??
        (error as { statusCode?: number }).statusCode
      : undefined;

  if (status === 401 || status === 403 || /unauthoriz|forbidden|api[- ]key/i.test(msg)) {
    return new RagServiceError(
      "RAG_AUTH_ERROR",
      `Qdrant authentication failed: ${msg}`,
      error,
    );
  }
  if (status === 404 || /not found|doesn't exist/i.test(msg)) {
    return new RagServiceError(
      "RAG_COLLECTION_NOT_FOUND",
      `Qdrant collection not found: ${msg}`,
      error,
    );
  }
  return new RagServiceError(
    "RAG_UNAVAILABLE",
    `Qdrant service is unreachable: ${msg}`,
    error,
  );
}

export interface QdrantHealthStatus {
  configured: boolean;
  reachable: boolean;
  host?: string;
  collection: string;
  collectionExists?: boolean;
  pointsCount?: number;
  vectorSize?: number | null;
  errorCode?: RagErrorCode;
  error?: string;
}

export async function probeQdrantHealth(
  collectionOverride?: string,
): Promise<QdrantHealthStatus> {
  let config: QdrantConfig;
  try {
    config = getQdrantConfig(collectionOverride);
  } catch (error) {
    const ragErr = classifyQdrantError(error);
    return {
      configured: false,
      reachable: false,
      collection: collectionOverride || DEFAULT_QDRANT_COLLECTION,
      errorCode: ragErr.code,
      error: ragErr.message,
    };
  }

  const host = new URL(config.url).host;
  try {
    const client = getQdrantClient();
    const { collections } = await client.getCollections();
    const exists = collections.some((c) => c.name === config.collection);
    if (!exists) {
      return {
        configured: true,
        reachable: true,
        host,
        collection: config.collection,
        collectionExists: false,
      };
    }
    const info = await client.getCollection(config.collection);
    const vectors = info.config?.params?.vectors;
    const vectorSize =
      vectors && typeof vectors === "object" && "size" in vectors
        ? Number((vectors as { size: number }).size)
        : null;
    return {
      configured: true,
      reachable: true,
      host,
      collection: config.collection,
      collectionExists: true,
      pointsCount: info.points_count ?? 0,
      vectorSize,
    };
  } catch (error) {
    const ragErr = classifyQdrantError(error);
    return {
      configured: true,
      reachable: false,
      host,
      collection: config.collection,
      errorCode: ragErr.code,
      error: ragErr.message,
    };
  }
}
