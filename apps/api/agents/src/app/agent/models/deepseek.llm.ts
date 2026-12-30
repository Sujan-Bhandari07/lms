import { ChatOpenRouter } from "@langchain/openrouter";
import { DEFAULT_MODELS, getProviderApiKey, getProviderModelName } from "./llm-provider-manager";

export function getOpenRouterModel(options?: {
  model?: string;
  temperature?: number;
  maxTokens?: number;
}) {
  const apiKey = getProviderApiKey("openrouter");
  if (!apiKey) {
    throw new Error("OPENROUTER_API_KEY is not configured.");
  }
  return new ChatOpenRouter({
    model: options?.model ?? getProviderModelName("openrouter"),
    temperature: options?.temperature ?? 0,
    ...(options?.maxTokens ? { maxTokens: options.maxTokens } : { maxTokens: 4096 }),
    apiKey,
    maxRetries: 0,
  });
}

export const OPENROUTER_DEFAULT_MODEL = DEFAULT_MODELS.openrouter;
