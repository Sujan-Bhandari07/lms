import { QdrantVectorStore } from "@langchain/qdrant";
import {
  classifyQdrantError,
  getQdrantClient,
  getQdrantConfig,
} from "../../config/qdrant.config";
import {
  getEmbeddingDimensions,
  getEmbeddingModelName,
  getEmbeddings,
} from "../models/embedding.llm";
import {
  buildQdrantFilter,
  verifyQdrantCollectionForRetrieval,
} from "./vector-store";

export interface RetrieveOptions {
  topK?: number;
  minScore?: number;
  filter?: Record<string, string | number | boolean>;
}

export interface RetrieveResult {
  context: string;
  sources: Array<Record<string, unknown>>;
  scores: number[];
  collection: string;
  embeddingModel: string;
  vectorSize: number;
  pointsCount: number;
}

export async function askDocuments(
  question: string,
  collection?: string,
  options: RetrieveOptions = {},
): Promise<RetrieveResult> {
  const query = question?.trim();
  if (!query) {
    throw new Error("Retrieval query must not be empty.");
  }

  const config = getQdrantConfig(collection);
  const client = getQdrantClient();
  const embeddings = getEmbeddings();
  const embeddingModel = getEmbeddingModelName();
  const vectorSize = await getEmbeddingDimensions();

  const { pointsCount } = await verifyQdrantCollectionForRetrieval(
    client,
    config.collection,
    vectorSize,
  );

  const topK = Math.min(Math.max(options.topK ?? 4, 1), 20);
  const qdrantFilter = buildQdrantFilter(options.filter);

  try {
    const vectorStore = await QdrantVectorStore.fromExistingCollection(
      embeddings,
      {
        client,
        collectionName: config.collection,
      },
    );

    const results = await vectorStore.similaritySearchWithScore(
      query,
      topK,
      qdrantFilter,
    );

    const filtered =
      options.minScore !== undefined
        ? results.filter(([, score]) => score >= options.minScore!)
        : results;

    const context = filtered.map(([doc]) => doc.pageContent).join("\n\n");
    const sources = filtered.map(([doc]) => doc.metadata);
    const scores = filtered.map(([, score]) => score);

    return {
      context,
      sources,
      scores,
      collection: config.collection,
      embeddingModel,
      vectorSize,
      pointsCount,
    };
  } catch (error) {
    throw classifyQdrantError(error);
  }
}
