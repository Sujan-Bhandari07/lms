import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  classifyQdrantError,
  getQdrantConfig,
  RagServiceError,
} from "../../config/qdrant.config";
import {
  buildQdrantFilter,
  ensureQdrantCollection,
  verifyQdrantCollectionForRetrieval,
} from "./vector-store";
import { getEmbeddings, resetEmbeddingCache } from "../models/embedding.llm";

describe("Qdrant RAG config and vector-store", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.QDRANT_URL;
    delete process.env.QDRANT_CLUSTER;
    delete process.env.QDRANT_API_KEY;
    delete process.env.QDRANT_COLLECTION;
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GEMINI_API_KEY;
    resetEmbeddingCache();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetEmbeddingCache();
  });

  it("reads QDRANT_CLUSTER fallback and strips trailing slashes", () => {
    process.env.QDRANT_CLUSTER = "https://cluster.example.qdrant.io///";
    process.env.QDRANT_API_KEY = "test-api-key";
    const config = getQdrantConfig();
    expect(config.url).toBe("https://cluster.example.qdrant.io");
    expect(config.apiKey).toBe("test-api-key");
    expect(config.collection).toBe("Ujyalo");
  });

  it("throws RAG_NOT_CONFIGURED when neither QDRANT_URL nor QDRANT_CLUSTER is set", () => {
    expect(() => getQdrantConfig()).toThrow(RagServiceError);
    try {
      getQdrantConfig();
    } catch (err) {
      expect((err as RagServiceError).code).toBe("RAG_NOT_CONFIGURED");
    }
  });

  it("builds metadata filters scoped to metadata.<key>", () => {
    expect(buildQdrantFilter()).toBeUndefined();
    expect(
      buildQdrantFilter({ category: "enrollment", courseId: "abc", empty: "" }),
    ).toEqual({
      must: [
        { key: "metadata.category", match: { value: "enrollment" } },
        { key: "metadata.courseId", match: { value: "abc" } },
      ],
    });
  });

  it("creates missing collection with cosine distance and payload indexes", async () => {
    const client = {
      getCollections: vi.fn().mockResolvedValue({ collections: [] }),
      createCollection: vi.fn().mockResolvedValue(true),
      createPayloadIndex: vi.fn().mockResolvedValue(true),
      getCollection: vi.fn(),
    } as any;

    const result = await ensureQdrantCollection(client, "Ujyalo", 3072);
    expect(result).toEqual({ created: true, vectorSize: 3072 });
    expect(client.createCollection).toHaveBeenCalledWith("Ujyalo", {
      vectors: { size: 3072, distance: "Cosine" },
    });
    expect(client.createPayloadIndex).toHaveBeenCalled();
  });

  it("detects embedding dimension mismatch on both ingestion and retrieval", async () => {
    const client = {
      getCollections: vi.fn().mockResolvedValue({ collections: [{ name: "Ujyalo" }] }),
      getCollection: vi.fn().mockResolvedValue({
        points_count: 10,
        config: { params: { vectors: { size: 768 } } },
      }),
    } as any;

    await expect(ensureQdrantCollection(client, "Ujyalo", 3072)).rejects.toMatchObject({
      code: "RAG_DIMENSION_MISMATCH",
    });
    await expect(
      verifyQdrantCollectionForRetrieval(client, "Ujyalo", 3072),
    ).rejects.toMatchObject({
      code: "RAG_DIMENSION_MISMATCH",
    });
  });

  it("throws RAG_COLLECTION_NOT_FOUND when retrieving from missing collection", async () => {
    const client = {
      getCollections: vi.fn().mockResolvedValue({ collections: [] }),
    } as any;
    await expect(
      verifyQdrantCollectionForRetrieval(client, "MissingCol", 3072),
    ).rejects.toMatchObject({
      code: "RAG_COLLECTION_NOT_FOUND",
    });
  });

  it("classifies Qdrant errors clearly and validates missing embedding key", () => {
    expect(classifyQdrantError(Object.assign(new Error("forbidden"), { status: 403 })).code).toBe(
      "RAG_AUTH_ERROR",
    );
    expect(classifyQdrantError(new Error("read ECONNRESET")).code).toBe(
      "RAG_UNAVAILABLE",
    );
    expect(() => getEmbeddings()).toThrow(RagServiceError);
  });
});
