import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { BaseMessage, HumanMessage, SystemMessage } from "@langchain/core/messages";
import { StructuredToolInterface } from "@langchain/core/tools";
import { ChatGroq } from "@langchain/groq";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOpenRouter } from "@langchain/openrouter";
import { Logger } from "@nestjs/common";
import { z } from "zod";
import { redactSecrets } from "./security";

export type LlmProviderName = "groq" | "google" | "openrouter";

export type ProviderFailureCategory =
  | "not_configured"
  | "auth_error"
  | "model_not_found"
  | "rate_limit"
  | "quota_exhausted"
  | "server_error"
  | "timeout"
  | "network_error"
  | "json_validation_error"
  | "empty_response"
  | "unknown_provider_error";

export interface ProviderAttempt {
  provider: LlmProviderName;
  model: string;
  success: boolean;
  latencyMs: number;
  category?: ProviderFailureCategory;
  error?: string;
}

export interface ProviderInvocationResult {
  provider: LlmProviderName;
  model: string;
  message: BaseMessage;
  text: string;
  attempts: ProviderAttempt[];
}

export interface ProviderHealthStatus {
  provider: LlmProviderName;
  model: string;
  configured: boolean;
  available: boolean;
  latencyMs?: number;
  category?: ProviderFailureCategory;
  error?: string;
  availableModels?: string[];
}

export interface InvokeOptions {
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  jsonMode?: boolean;
  preferredProviders?: LlmProviderName[];
  modelOverride?: Partial<Record<LlmProviderName, string>>;
}

export interface StructuredGenerationOptions<T> {
  schema: z.ZodType<T>;
  schemaName: string;
  systemPrompt: string;
  userPrompt: string;
  history?: BaseMessage[];
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  maxRepairAttempts?: number;
  validateCompleteness?: (value: T) => string[];
}

export interface StructuredGenerationResult<T> {
  data: T;
  provider: LlmProviderName;
  model: string;
  rawText: string;
  repaired: boolean;
  attempts: ProviderAttempt[];
}

export class AllProvidersFailedError extends Error {
  public readonly attempts: ProviderAttempt[];

  constructor(message: string, attempts: ProviderAttempt[]) {
    super(redactSecrets(message));
    this.name = "AllProvidersFailedError";
    this.attempts = attempts;
  }
}

export class NonProviderError extends Error {
  constructor(message: string) {
    super(redactSecrets(message));
    this.name = "NonProviderError";
  }
}

export const DEFAULT_PROVIDER_ORDER: LlmProviderName[] = [
  "groq",
  "google",
  "openrouter",
];

export const DEFAULT_MODELS: Record<LlmProviderName, string> = {
  groq: "openai/gpt-oss-120b",
  google: "gemini-2.5-flash",
  openrouter: "deepseek/deepseek-chat",
};

const HARD_AUTH_COOLDOWN_MS = 5 * 60 * 1000;
const TRANSIENT_COOLDOWN_MS = 10 * 1000;

export function getGroqFallbackModels(primaryModel: string): string[] {
  const configured = process.env.GROQ_FALLBACK_MODELS?.trim();
  const defaults = ["openai/gpt-oss-20b", "qwen/qwen3.8-27b"];
  const list = configured
    ? configured
        .split(",")
        .map((m) => m.trim())
        .filter(Boolean)
    : defaults;
  return list.filter((m) => m !== primaryModel);
}

export function getProviderApiKey(provider: LlmProviderName): string | undefined {
  if (provider === "groq") return process.env.GROQ_API_KEY?.trim() || undefined;
  if (provider === "google") {
    return (
      process.env.GOOGLE_API_KEY?.trim() ||
      process.env.GEMINI_API_KEY?.trim() ||
      undefined
    );
  }
  return process.env.OPENROUTER_API_KEY?.trim() || undefined;
}

export function getProviderModelName(
  provider: LlmProviderName,
  override?: string,
): string {
  if (override?.trim()) return override.trim();
  if (provider === "groq") {
    return process.env.GROQ_MODEL?.trim() || DEFAULT_MODELS.groq;
  }
  if (provider === "google") {
    return (
      process.env.GEMINI_MODEL?.trim() ||
      process.env.GOOGLE_MODEL?.trim() ||
      DEFAULT_MODELS.google
    );
  }
  return process.env.OPENROUTER_MODEL?.trim() || DEFAULT_MODELS.openrouter;
}

export function extractTextContent(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) {
          return String((part as { text: unknown }).text ?? "");
        }
        return "";
      })
      .join("")
      .trim();
  }
  return "";
}

function getStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const err = error as Record<string, unknown>;
  const candidates = [
    err.status,
    err.statusCode,
    err.code,
    (err.response as Record<string, unknown> | undefined)?.status,
    (err.error as Record<string, unknown> | undefined)?.code,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "number" && candidate >= 100 && candidate < 600) {
      return candidate;
    }
    if (typeof candidate === "string" && /^\d{3}$/.test(candidate)) {
      return Number(candidate);
    }
  }
  return undefined;
}

/**
 * Classifies whether an error is a provider-level failure eligible for fallback.
 * Returns null for ordinary application errors or invalid user input.
 */
export function classifyProviderError(
  error: unknown,
): ProviderFailureCategory | null {
  if (!error) return null;
  if (error instanceof NonProviderError) return null;

  const status = getStatusCode(error);
  const rawMessage = redactSecrets(error).toLowerCase();
  const errName = error instanceof Error ? error.name.toLowerCase() : "";

  // Explicit NestJS / application input errors must NOT switch providers
  if (
    errName.includes("badrequest") ||
    errName.includes("unauthorizedexception") ||
    errName.includes("forbiddenexception") ||
    errName.includes("notfoundexception") ||
    errName.includes("validationerror")
  ) {
    return null;
  }

  if (
    rawMessage.includes("json_validate_failed") ||
    rawMessage.includes("failed_generation") ||
    rawMessage.includes("failed to validate json") ||
    rawMessage.includes("failed to generate json")
  ) {
    return "json_validation_error";
  }

  if (rawMessage.includes("empty response")) {
    return "empty_response";
  }

  if (
    status === 401 ||
    status === 403 ||
    rawMessage.includes("api key not valid") ||
    rawMessage.includes("invalid_api_key") ||
    rawMessage.includes("invalid api key") ||
    rawMessage.includes("unauthenticated") ||
    rawMessage.includes("user not found") ||
    rawMessage.includes("access_token_type_unsupported") ||
    rawMessage.includes("permission_denied") ||
    rawMessage.includes("unauthorized")
  ) {
    return "auth_error";
  }

  if (
    status === 404 ||
    rawMessage.includes("model_not_found") ||
    rawMessage.includes("model not found") ||
    rawMessage.includes("does not exist") ||
    rawMessage.includes("not found for api version") ||
    rawMessage.includes("decommissioned") ||
    rawMessage.includes("no longer available")
  ) {
    return "model_not_found";
  }

  if (
    status === 429 ||
    rawMessage.includes("rate_limit_exceeded") ||
    rawMessage.includes("rate limit") ||
    rawMessage.includes("rate_limit") ||
    rawMessage.includes("tokens per minute") ||
    rawMessage.includes("too many requests")
  ) {
    return "rate_limit";
  }

  if (
    status === 402 ||
    rawMessage.includes("insufficient_quota") ||
    rawMessage.includes("quota exceeded") ||
    rawMessage.includes("resource_exhausted") ||
    rawMessage.includes("out of credits") ||
    rawMessage.includes("insufficient credits")
  ) {
    return "quota_exhausted";
  }

  if (
    errName.includes("timeout") ||
    errName.includes("abort") ||
    rawMessage.includes("timed out") ||
    rawMessage.includes("timeout") ||
    rawMessage.includes("aborted") ||
    rawMessage.includes("etimedout")
  ) {
    return "timeout";
  }

  if (
    rawMessage.includes("econnreset") ||
    rawMessage.includes("econnrefused") ||
    rawMessage.includes("enotfound") ||
    rawMessage.includes("fetch failed") ||
    rawMessage.includes("network error") ||
    rawMessage.includes("socket hang up")
  ) {
    return "network_error";
  }

  if (
    (status !== undefined && status >= 500) ||
    rawMessage.includes("overloaded") ||
    rawMessage.includes("service unavailable") ||
    rawMessage.includes("bad gateway") ||
    rawMessage.includes("internal server error")
  ) {
    return "server_error";
  }

  // Fallback check: errors originating from known provider SDKs without 400 user input
  if (
    rawMessage.includes("groq") ||
    rawMessage.includes("gemini") ||
    rawMessage.includes("openrouter") ||
    rawMessage.includes("generativelanguage") ||
    rawMessage.includes("completion")
  ) {
    return "unknown_provider_error";
  }

  return null;
}

export function createChatModel(
  provider: LlmProviderName,
  options: InvokeOptions = {},
): BaseChatModel {
  const apiKey = getProviderApiKey(provider);
  if (!apiKey) {
    throw new Error(`${provider} API key is not configured.`);
  }

  const model = getProviderModelName(provider, options.modelOverride?.[provider]);
  const temperature = options.temperature ?? 0;
  const maxTokens = options.maxTokens;
  const timeout = options.timeoutMs ?? Number(process.env.LLM_TIMEOUT_MS || 30000);

  if (provider === "groq") {
    const modelKwargs: Record<string, unknown> = {};
    if (options.jsonMode) {
      modelKwargs.response_format = { type: "json_object" };
    }
    return new ChatGroq({
      apiKey,
      model,
      temperature,
      ...(maxTokens ? { maxTokens } : {}),
      timeout,
      maxRetries: 0,
      ...(Object.keys(modelKwargs).length ? { modelKwargs } : {}),
    });
  }

  if (provider === "google") {
    return new ChatGoogleGenerativeAI({
      apiKey,
      model,
      temperature,
      ...(maxTokens ? { maxOutputTokens: maxTokens } : {}),
      maxRetries: 0,
      ...(options.jsonMode ? { json: true } : {}),
    });
  }

  return new ChatOpenRouter({
    apiKey,
    model,
    temperature,
    ...(maxTokens ? { maxTokens } : {}),
    maxRetries: 0,
    ...(options.jsonMode
      ? { modelKwargs: { response_format: { type: "json_object" } } }
      : {}),
  });
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

interface CooldownEntry {
  until: number;
  category: ProviderFailureCategory;
  reason: string;
}

export type ModelFactory = (
  provider: LlmProviderName,
  options: InvokeOptions,
) => BaseChatModel;

export class LlmProviderManager {
  private readonly logger = new Logger(LlmProviderManager.name);
  private readonly providerCooldowns = new Map<LlmProviderName, CooldownEntry>();
  private readonly modelCooldowns = new Map<string, CooldownEntry>();
  private readonly modelFactory: ModelFactory;
  private readonly keyReader: (provider: LlmProviderName) => string | undefined;

  constructor(options?: {
    modelFactory?: ModelFactory;
    keyReader?: (provider: LlmProviderName) => string | undefined;
  }) {
    this.modelFactory = options?.modelFactory ?? createChatModel;
    this.keyReader = options?.keyReader ?? getProviderApiKey;
  }

  resetHealth() {
    this.providerCooldowns.clear();
    this.modelCooldowns.clear();
  }

  getConfiguredProviders(order?: LlmProviderName[]): LlmProviderName[] {
    const candidates = order ?? this.getProviderOrder();
    return candidates.filter((p) => Boolean(this.keyReader(p)));
  }

  getProviderOrder(): LlmProviderName[] {
    const raw = process.env.LLM_PROVIDER_ORDER?.trim();
    if (!raw) return [...DEFAULT_PROVIDER_ORDER];
    const parsed = raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(
        (s): s is LlmProviderName =>
          s === "groq" || s === "google" || s === "openrouter",
      );
    return parsed.length ? parsed : [...DEFAULT_PROVIDER_ORDER];
  }

  private getActiveOrder(preferred?: LlmProviderName[]): LlmProviderName[] {
    const base = preferred?.length ? preferred : this.getProviderOrder();
    const now = Date.now();
    const ready: LlmProviderName[] = [];
    const cooling: LlmProviderName[] = [];
    for (const p of base) {
      const entry = this.providerCooldowns.get(p);
      if (entry && entry.until > now) {
        cooling.push(p);
      } else {
        if (entry) this.providerCooldowns.delete(p);
        ready.push(p);
      }
    }
    return ready.length > 0 ? ready : cooling;
  }

  private getModelsForProvider(
    provider: LlmProviderName,
    override?: string,
    allowIntraProviderFallback = false,
  ): string[] {
    const primary = getProviderModelName(provider, override);
    if (provider !== "groq" || !allowIntraProviderFallback) return [primary];
    const now = Date.now();
    const candidates = [primary, ...getGroqFallbackModels(primary)];
    const ready = candidates.filter((m) => {
      const entry = this.modelCooldowns.get(`${provider}:${m}`);
      if (entry && entry.until > now) return false;
      if (entry) this.modelCooldowns.delete(`${provider}:${m}`);
      return true;
    });
    return ready.length > 0 ? ready : [primary];
  }

  private recordFailure(
    provider: LlmProviderName,
    model: string,
    category: ProviderFailureCategory,
    reason: string,
  ) {
    if (category === "auth_error") {
      this.providerCooldowns.set(provider, {
        until: Date.now() + HARD_AUTH_COOLDOWN_MS,
        category,
        reason,
      });
    } else if (category === "model_not_found") {
      this.modelCooldowns.set(`${provider}:${model}`, {
        until: Date.now() + HARD_AUTH_COOLDOWN_MS,
        category,
        reason,
      });
    } else if (
      category === "rate_limit" ||
      category === "quota_exhausted" ||
      category === "server_error"
    ) {
      this.modelCooldowns.set(`${provider}:${model}`, {
        until: Date.now() + TRANSIENT_COOLDOWN_MS,
        category,
        reason,
      });
    }
  }

  async invokeMessages(
    messages: BaseMessage[],
    options: InvokeOptions = {},
  ): Promise<ProviderInvocationResult> {
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new NonProviderError("Cannot invoke LLM with an empty message list.");
    }
    const order = this.getActiveOrder(options.preferredProviders);
    const timeoutMs =
      options.timeoutMs ?? Number(process.env.LLM_TIMEOUT_MS || 30000);
    const attempts: ProviderAttempt[] = [];

    for (const provider of order) {
      const model = getProviderModelName(
        provider,
        options.modelOverride?.[provider],
      );
      if (!this.keyReader(provider)) {
        attempts.push({
          provider,
          model,
          success: false,
          latencyMs: 0,
          category: "not_configured",
          error: `${provider} API key is not configured.`,
        });
        continue;
      }

      const models = this.getModelsForProvider(
        provider,
        options.modelOverride?.[provider],
        this.modelFactory === createChatModel,
      );
      for (const model of models) {
        const start = Date.now();
        try {
          const llm = this.modelFactory(provider, {
            ...options,
            timeoutMs,
            modelOverride: { ...options.modelOverride, [provider]: model },
          });
          const response = await withTimeout(
            llm.invoke(messages),
            timeoutMs,
            `${provider}/${model}`,
          );
          const text = extractTextContent(response.content);
          if (!text && !(response as { tool_calls?: unknown[] }).tool_calls?.length) {
            throw new Error(`${provider}/${model} returned an empty response.`);
          }
          const latencyMs = Date.now() - start;
          attempts.push({ provider, model, success: true, latencyMs });
          this.providerCooldowns.delete(provider);
          this.modelCooldowns.delete(`${provider}:${model}`);
          this.logger.log(
            `LLM success provider=${provider} model=${model} latencyMs=${latencyMs}`,
          );
          return { provider, model, message: response, text, attempts };
        } catch (error) {
          const latencyMs = Date.now() - start;
          const category = classifyProviderError(error);
          const safeError = redactSecrets(error);
          if (!category) {
            this.logger.error(
              `LLM non-provider error provider=${provider} model=${model}: ${safeError}`,
            );
            throw error;
          }
          attempts.push({
            provider,
            model,
            success: false,
            latencyMs,
            category,
            error: safeError,
          });
          this.recordFailure(provider, model, category, safeError);
          this.logger.warn(
            `LLM fallback provider=${provider} model=${model} category=${category} latencyMs=${latencyMs} error=${safeError}`,
          );
          // Skip other models on the same provider if auth/network failed
          if (category === "auth_error" || category === "network_error") {
            break;
          }
        }
      }
    }

    throw new AllProvidersFailedError(this.formatFailureSummary(attempts), attempts);
  }

  async invokeWithTools(
    messages: BaseMessage[],
    tools: StructuredToolInterface[],
    options: InvokeOptions = {},
  ): Promise<ProviderInvocationResult> {
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new NonProviderError("Cannot invoke LLM with an empty message list.");
    }
    const order = this.getActiveOrder(options.preferredProviders);
    const timeoutMs =
      options.timeoutMs ?? Number(process.env.LLM_TIMEOUT_MS || 30000);
    const attempts: ProviderAttempt[] = [];

    for (const provider of order) {
      const model = getProviderModelName(
        provider,
        options.modelOverride?.[provider],
      );
      if (!this.keyReader(provider)) {
        attempts.push({
          provider,
          model,
          success: false,
          latencyMs: 0,
          category: "not_configured",
          error: `${provider} API key is not configured.`,
        });
        continue;
      }

      const start = Date.now();
      try {
        const llm = this.modelFactory(provider, { ...options, timeoutMs });
        if (typeof llm.bindTools !== "function") {
          throw new Error(`${provider}/${model} does not support tool binding.`);
        }
        const bound = llm.bindTools(tools);
        const response = await withTimeout(
          bound.invoke(messages),
          timeoutMs,
          `${provider}/${model}:tools`,
        );
        const text = extractTextContent(response.content);
        const toolCalls =
          response && typeof response === "object" && "tool_calls" in response
            ? (response as { tool_calls?: unknown[] }).tool_calls
            : undefined;
        if (!text && (!Array.isArray(toolCalls) || toolCalls.length === 0)) {
          throw new Error(`${provider}/${model} returned an empty response.`);
        }
        const latencyMs = Date.now() - start;
        attempts.push({ provider, model, success: true, latencyMs });
        this.providerCooldowns.delete(provider);
        this.modelCooldowns.delete(`${provider}:${model}`);
        this.logger.log(
          `LLM tools success provider=${provider} model=${model} toolCalls=${toolCalls?.length ?? 0} latencyMs=${latencyMs}`,
        );
        return { provider, model, message: response, text, attempts };
      } catch (error) {
        const latencyMs = Date.now() - start;
        const category = classifyProviderError(error);
        const safeError = redactSecrets(error);
        if (!category) {
          this.logger.error(
            `LLM tools non-provider error provider=${provider} model=${model}: ${safeError}`,
          );
          throw error;
        }
        attempts.push({
          provider,
          model,
          success: false,
          latencyMs,
          category,
          error: safeError,
        });
        this.recordFailure(provider, model, category, safeError);
        this.logger.warn(
          `LLM tools fallback provider=${provider} model=${model} category=${category} latencyMs=${latencyMs} error=${safeError}`,
        );
      }
    }

    throw new AllProvidersFailedError(this.formatFailureSummary(attempts), attempts);
  }

  /**
   * Generates a schema-validated JSON object across the provider fallback chain.
   * Uses JSON object mode (avoiding brittle provider strict-schema rejections),
   * performs robust extraction + Zod validation, allows a bounded repair attempt
   * on malformed/incomplete JSON, and falls back to the next provider on failure.
   */
  async generateStructured<T>(
    options: StructuredGenerationOptions<T>,
  ): Promise<StructuredGenerationResult<T>> {
    const order = this.getActiveOrder();
    const timeoutMs =
      options.timeoutMs ?? Number(process.env.LLM_PLAN_TIMEOUT_MS || 45000);
    const maxTokens = options.maxTokens ?? 8192;
    const maxRepairAttempts = Math.min(Math.max(options.maxRepairAttempts ?? 1, 0), 2);
    const attempts: ProviderAttempt[] = [];

    for (const provider of order) {
      if (!this.keyReader(provider)) {
        attempts.push({
          provider,
          model: getProviderModelName(provider),
          success: false,
          latencyMs: 0,
          category: "not_configured",
          error: `${provider} API key is not configured.`,
        });
        continue;
      }

      const models = this.getModelsForProvider(
        provider,
        undefined,
        this.modelFactory === createChatModel,
      );
      let skipProvider = false;

      for (const model of models) {
        if (skipProvider) break;
        const history = options.history ?? [];
        const baseMessages: BaseMessage[] = [
          new SystemMessage(options.systemPrompt),
          ...history,
          new HumanMessage(options.userPrompt),
        ];

        let lastRaw = "";
        let lastErrors: string[] = [];
        let jsonMode = true;

        for (let attemptIdx = 0; attemptIdx <= maxRepairAttempts; attemptIdx++) {
          const isRepair = attemptIdx > 0;
          const start = Date.now();
          try {
            const messages: BaseMessage[] = isRepair
              ? [
                  new SystemMessage(
                    `${options.systemPrompt}\n\nYou are repairing an invalid JSON response for "${options.schemaName}". Return ONLY one complete, valid JSON object with no markdown fences and no surrounding prose.`,
                  ),
                  new HumanMessage(
                    [
                      `Original user request:\n${options.userPrompt}`,
                      `Previous invalid output:\n${lastRaw.slice(0, 6000)}`,
                      `Validation errors to fix:\n- ${lastErrors.join("\n- ")}`,
                      "Return the complete corrected JSON object satisfying every required field.",
                    ].join("\n\n"),
                  ),
                ]
              : baseMessages;

            const llm = this.modelFactory(provider, {
              maxTokens,
              temperature: options.temperature ?? 0,
              timeoutMs,
              jsonMode,
              modelOverride: { [provider]: model },
            });
            const response = await withTimeout(
              llm.invoke(messages),
              timeoutMs,
              `${provider}/${model}:${options.schemaName}`,
            );
            const rawText = extractTextContent(response.content);
            lastRaw = rawText;

            if (!rawText) {
              lastErrors = ["Provider returned an empty response."];
              attempts.push({
                provider,
                model,
                success: false,
                latencyMs: Date.now() - start,
                category: "empty_response",
                error: lastErrors[0],
              });
              continue;
            }

            const parsedResult = parseAndValidateJson(
              rawText,
              options.schema,
              options.validateCompleteness,
            );
            if ("data" in parsedResult) {
              const latencyMs = Date.now() - start;
              attempts.push({ provider, model, success: true, latencyMs });
              this.providerCooldowns.delete(provider);
              this.modelCooldowns.delete(`${provider}:${model}`);
              this.logger.log(
                `Structured LLM success provider=${provider} model=${model} schema=${options.schemaName} repaired=${isRepair} latencyMs=${latencyMs}`,
              );
              return {
                data: parsedResult.data,
                provider,
                model,
                rawText,
                repaired: isRepair,
                attempts,
              };
            } else {
              lastErrors = parsedResult.errors;
            }
            attempts.push({
              provider,
              model,
              success: false,
              latencyMs: Date.now() - start,
              category: "json_validation_error",
              error: `Schema validation failed: ${lastErrors.join("; ").slice(0, 300)}`,
            });
            this.logger.warn(
              `Structured LLM invalid output provider=${provider} model=${model} attempt=${attemptIdx + 1} errors=${lastErrors.join("; ").slice(0, 240)}`,
            );
          } catch (error) {
            const latencyMs = Date.now() - start;
            const category = classifyProviderError(error);
            const safeError = redactSecrets(error);
            if (!category) {
              throw error;
            }
            attempts.push({
              provider,
              model,
              success: false,
              latencyMs,
              category,
              error: safeError,
            });
            // On Groq json_validate_failed, retry once without strict json_object mode before switching model/provider
            if (
              category === "json_validation_error" &&
              !isRepair &&
              attemptIdx < maxRepairAttempts
            ) {
              jsonMode = false;
              lastErrors = [
                `Provider rejected JSON format (${safeError.slice(0, 200)}). Return a complete valid JSON object matching the schema.`,
              ];
              this.logger.warn(
                `Structured LLM retrying without jsonMode provider=${provider} model=${model}: ${safeError}`,
              );
              continue;
            }
            this.recordFailure(provider, model, category, safeError);
            this.logger.warn(
              `Structured LLM fallback provider=${provider} model=${model} category=${category} latencyMs=${latencyMs} error=${safeError}`,
            );
            if (category === "auth_error" || category === "network_error") {
              skipProvider = true;
            }
            break;
          }
        }
      }
    }

    throw new AllProvidersFailedError(this.formatFailureSummary(attempts), attempts);
  }

  /**
   * Probes live connectivity and model availability for all providers.
   * Never exposes API keys.
   */
  async probeProviders(timeoutMs = 10000): Promise<ProviderHealthStatus[]> {
    const order = this.getProviderOrder();
    const results: ProviderHealthStatus[] = [];

    for (const provider of order) {
      const model = getProviderModelName(provider);
      const apiKey = this.keyReader(provider);
      if (!apiKey) {
        results.push({
          provider,
          model,
          configured: false,
          available: false,
          category: "not_configured",
          error: `${provider} API key is not configured.`,
        });
        continue;
      }

      const start = Date.now();
      try {
        const probe = await withTimeout(
          this.probeSingleProvider(provider, apiKey, model),
          timeoutMs,
          `probe:${provider}`,
        );
        results.push({
          provider,
          model,
          configured: true,
          latencyMs: Date.now() - start,
          ...probe,
        });
      } catch (error) {
        const category = classifyProviderError(error) ?? "unknown_provider_error";
        results.push({
          provider,
          model,
          configured: true,
          available: false,
          latencyMs: Date.now() - start,
          category,
          error: redactSecrets(error),
        });
      }
    }
    return results;
  }

  private async probeSingleProvider(
    provider: LlmProviderName,
    apiKey: string,
    model: string,
  ): Promise<{
    available: boolean;
    category?: ProviderFailureCategory;
    error?: string;
    availableModels?: string[];
  }> {
    if (provider === "groq") {
      const res = await fetch("https://api.groq.com/openai/v1/models", {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) {
        const body = redactSecrets(await res.text());
        return {
          available: false,
          category: res.status === 401 || res.status === 403 ? "auth_error" : "server_error",
          error: `HTTP ${res.status}: ${body.slice(0, 200)}`,
        };
      }
      const json = (await res.json()) as { data?: Array<{ id?: string }> };
      const models = (json.data ?? [])
        .map((m) => m.id)
        .filter((id): id is string => Boolean(id))
        .sort();
      if (!models.includes(model)) {
        return {
          available: false,
          category: "model_not_found",
          error: `Configured model "${model}" is not available for this Groq API key.`,
          availableModels: models,
        };
      }
      return { available: true, availableModels: models };
    }

    if (provider === "google") {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models`,
        { headers: { "x-goog-api-key": apiKey } },
      );
      if (!res.ok) {
        const body = redactSecrets(await res.text());
        return {
          available: false,
          category: res.status === 401 || res.status === 403 ? "auth_error" : "server_error",
          error: `HTTP ${res.status}: ${body.slice(0, 200)}`,
        };
      }
      const json = (await res.json()) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      };
      const models = (json.models ?? [])
        .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
        .map((m) => (m.name ?? "").replace(/^models\//, ""))
        .filter(Boolean)
        .sort();
      if (!models.includes(model)) {
        return {
          available: false,
          category: "model_not_found",
          error: `Configured model "${model}" is not available for this Google API key.`,
          availableModels: models.slice(0, 30),
        };
      }
      return { available: true, availableModels: models.slice(0, 30) };
    }

    // OpenRouter
    const res = await fetch("https://openrouter.ai/api/v1/key", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!res.ok) {
      const body = redactSecrets(await res.text());
      return {
        available: false,
        category:
          res.status === 401 || res.status === 403
            ? "auth_error"
            : res.status === 402
              ? "quota_exhausted"
              : "server_error",
        error: `HTTP ${res.status}: ${body.slice(0, 200)}`,
      };
    }
    return { available: true };
  }

  private formatFailureSummary(attempts: ProviderAttempt[]): string {
    if (attempts.length === 0) {
      return "No LLM providers are configured. Please set GROQ_API_KEY, GOOGLE_API_KEY, or OPENROUTER_API_KEY.";
    }
    const details = attempts
      .map(
        (a) =>
          `${a.provider} (${a.model}): ${a.category ?? "failed"}`,
      )
      .join("; ");
    return `All configured AI providers failed to complete the request. Attempts: ${details}.`;
  }
}

export function extractJsonCandidate(rawText: string): {
  jsonText: string | null;
  truncated: boolean;
  reason?: string;
} {
  let cleaned = rawText
    // Strip <think>...</think> reasoning blocks if leaked
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();

  // Strip surrounding markdown code fences
  const fenceMatch = cleaned.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  } else if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json|JSON)?\s*/i, "").trim();
  }

  const start = cleaned.indexOf("{");
  if (start === -1) {
    return {
      jsonText: null,
      truncated: false,
      reason: "Response did not contain a JSON object.",
    };
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return {
          jsonText: cleaned.slice(start, i + 1),
          truncated: false,
        };
      }
    }
  }

  return {
    jsonText: cleaned.slice(start),
    truncated: true,
    reason: "JSON response appears truncated (unclosed braces or string).",
  };
}

export function parseAndValidateJson<T>(
  rawText: string,
  schema: z.ZodType<T>,
  validateCompleteness?: (value: T) => string[],
): { ok: true; data: T } | { ok: false; errors: string[]; truncated: boolean } {
  const candidate = extractJsonCandidate(rawText);
  if (!candidate.jsonText) {
    return {
      ok: false,
      errors: [candidate.reason ?? "No JSON object found in output."],
      truncated: candidate.truncated,
    };
  }
  if (candidate.truncated) {
    return {
      ok: false,
      errors: [candidate.reason ?? "Truncated JSON object."],
      truncated: true,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate.jsonText);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Invalid JSON syntax.";
    return {
      ok: false,
      errors: [`Malformed JSON: ${msg}`],
      truncated: false,
    };
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    const errors = result.error.issues.map(
      (issue) => `${issue.path.join(".") || "root"}: ${issue.message}`,
    );
    return { ok: false, errors, truncated: false };
  }

  if (validateCompleteness) {
    const completenessErrors = validateCompleteness(result.data);
    if (completenessErrors.length > 0) {
      return { ok: false, errors: completenessErrors, truncated: false };
    }
  }

  return { ok: true, data: result.data };
}

export const llmProviderManager = new LlmProviderManager();
