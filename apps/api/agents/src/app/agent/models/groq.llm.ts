import { ChatGroq } from "@langchain/groq";
import { DEFAULT_MODELS, getProviderApiKey, getProviderModelName } from "./llm-provider-manager";

export function getGroqModel(options?: {
  model?: string;
  temperature?: number;
  maxTokens?: number;
}) {
  const apiKey = getProviderApiKey("groq");
  if (!apiKey) {
    throw new Error("GROQ_API_KEY is not configured.");
  }
  return new ChatGroq({
    model: options?.model ?? getProviderModelName("groq"),
    temperature: options?.temperature ?? 0,
    ...(options?.maxTokens ? { maxTokens: options.maxTokens } : {}),
    apiKey,
    maxRetries: 0,
  });
}

export const GROQ_DEFAULT_MODEL = DEFAULT_MODELS.groq;
