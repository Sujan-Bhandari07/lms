import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { DEFAULT_MODELS, getProviderApiKey, getProviderModelName } from "./llm-provider-manager";

export function getGeminiModel(options?: {
  model?: string;
  temperature?: number;
  maxTokens?: number;
}) {
  const apiKey = getProviderApiKey("google");
  if (!apiKey) {
    throw new Error("GOOGLE_API_KEY is not configured.");
  }
  return new ChatGoogleGenerativeAI({
    model: options?.model ?? getProviderModelName("google"),
    temperature: options?.temperature ?? 0,
    ...(options?.maxTokens ? { maxOutputTokens: options.maxTokens } : {}),
    apiKey,
    maxRetries: 0,
  });
}

export const GEMINI_DEFAULT_MODEL = DEFAULT_MODELS.google;
