import { QdrantClient } from "@qdrant/js-client-rest";
import {
  classifyQdrantError,
  RagServiceError,
} from "../../config/qdrant.config";

export const DEFAULT_CHUNK_SIZE = 500;
export const DEFAULT_CHUNK_OVERLAP = 150;

const PAYLOAD_FILTER_FIELDS = ["source", "category", "courseId", "type"] as const;

export function extractCollectionVectorSize(info: {
  config?: { params?: { vectors?: unknown } };
}): number | null {
  const vectors = info.config?.params?.vectors;
  if (
    vectors &&
    typeof vectors === "object" &&
    "size" in vectors &&
    typeof (vectors as { size: unknown }).size === "number"
  ) {
    return (vectors as { size: number }).size;
  }
  return null;
}

export async function ensureQdrantCollection(
  client: QdrantClient,
  collectionName: string,
  expectedVectorSize: number,
): Promise<{ created: boolean; vectorSize: number }> {
  try {
    const { collections } = await client.getCollections();
    const exists = collections.some((c) => c.name === collectionName);

    if (!exists) {
      await client.createCollection(collectionName, {
        vectors: {
          size: expectedVectorSize,
          distance: "Cosine",
        },
      });
      // Ensure common keyword payload indexes exist for metadata filtering
      for (const fieldName of PAYLOAD_FILTER_FIELDS) {
        try {
          await client.createPayloadIndex(collectionName, {
            field_name: fieldName,
            field_schema: "keyword",
          });
        } catch {
          // Index creation failure should not block collection creation
        }
      }
      return { created: true, vectorSize: expectedVectorSize };
    }

    const info = await client.getCollection(collectionName);
    const existingSize = extractCollectionVectorSize(info);
    if (existingSize !== null && existingSize !== expectedVectorSize) {
      throw new RagServiceError(
        "RAG_DIMENSION_MISMATCH",
        `Qdrant collection "${collectionName}" expects vector size ${existingSize}, but the active embedding model produces size ${expectedVectorSize}. Use a matching collection or embedding model.`,
      );
    }

    return { created: false, vectorSize: existingSize ?? expectedVectorSize };
  } catch (error) {
    throw classifyQdrantError(error);
  }
}

export async function verifyQdrantCollectionForRetrieval(
  client: QdrantClient,
  collectionName: string,
  expectedVectorSize: number,
): Promise<{ vectorSize: number | null; pointsCount: number }> {
  try {
    const { collections } = await client.getCollections();
    const exists = collections.some((c) => c.name === collectionName);
    if (!exists) {
      throw new RagServiceError(
        "RAG_COLLECTION_NOT_FOUND",
        `Qdrant collection "${collectionName}" does not exist yet. Ingest documents before retrieving.`,
      );
    }
    const info = await client.getCollection(collectionName);
    const existingSize = extractCollectionVectorSize(info);
    if (existingSize !== null && existingSize !== expectedVectorSize) {
      throw new RagServiceError(
        "RAG_DIMENSION_MISMATCH",
        `Qdrant collection "${collectionName}" uses vector size ${existingSize}, which does not match embedding model dimension ${expectedVectorSize}.`,
      );
    }
    return {
      vectorSize: existingSize,
      pointsCount: info.points_count ?? 0,
    };
  } catch (error) {
    throw classifyQdrantError(error);
  }
}

export function buildQdrantFilter(
  filter?: Record<string, string | number | boolean>,
): { must: Array<{ key: string; match: { value: string | number | boolean } }> } | undefined {
  if (!filter) return undefined;
  const entries = Object.entries(filter).filter(
    ([, val]) => val !== undefined && val !== null && val !== "",
  );
  if (entries.length === 0) return undefined;
  return {
    must: entries.map(([key, value]) => ({
      key: `metadata.${key}`,
      match: { value },
    })),
  };
}
