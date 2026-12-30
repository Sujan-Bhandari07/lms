import { Document } from "@langchain/core/documents";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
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
  DEFAULT_CHUNK_OVERLAP,
  DEFAULT_CHUNK_SIZE,
  ensureQdrantCollection,
} from "./vector-store";

export async function indexText(
  text: string,
  collection?: string,
  metadata: Record<string, string | number | boolean> = {},
) {
  const cleaned = text?.trim();
  if (!cleaned) {
    throw new Error("Cannot index empty text into Qdrant.");
  }

  const config = getQdrantConfig(collection);
  const client = getQdrantClient();
  const embeddings = getEmbeddings();
  const embeddingModel = getEmbeddingModelName();
  const vectorSize = await getEmbeddingDimensions();

  await ensureQdrantCollection(client, config.collection, vectorSize);

  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize: DEFAULT_CHUNK_SIZE,
    chunkOverlap: DEFAULT_CHUNK_OVERLAP,
  });

  const document = new Document({
    pageContent: cleaned,
    metadata,
  });

  const rawChunks = await splitter.splitDocuments([document]);
  const indexedAt = new Date().toISOString();
  const chunks = rawChunks.map((chunk, idx) => ({
    ...chunk,
    metadata: {
      ...chunk.metadata,
      ...metadata,
      source: String(metadata.source ?? "ujyalo-text"),
      chunkIndex: idx,
      totalChunks: rawChunks.length,
      collection: config.collection,
      embeddingModel,
      vectorSize,
      indexedAt,
    },
  }));

  try {
    await QdrantVectorStore.fromDocuments(chunks, embeddings, {
      client,
      collectionName: config.collection,
    });
  } catch (error) {
    throw classifyQdrantError(error);
  }

  return {
    message: "Text indexed successfully",
    collection: config.collection,
    embeddingModel,
    vectorSize,
    totalChunks: chunks.length,
  };
}
