const SECRET_ENV_KEYS = [
  "GROQ_API_KEY",
  "GOOGLE_API_KEY",
  "GEMINI_API_KEY",
  "OPENROUTER_API_KEY",
  "QDRANT_API_KEY",
  "TAVILY_API_KEY",
  "MONGO_AGENTS_URI",
  "MONGO_CHECKPOINTER_URI",
  "MONGO_URI",
  "RABBITMQ_URL",
] as const;

export function redactSecrets(input: unknown): string {
  let message =
    input instanceof Error
      ? input.message
      : typeof input === "string"
        ? input
        : String(input ?? "");

  for (const key of SECRET_ENV_KEYS) {
    const value = process.env[key];
    if (value && value.length >= 6) {
      message = message.split(value).join(`[REDACTED:${key}]`);
    }
  }

  // Redact common bearer/API key patterns even if not present in env
  message = message
    .replace(/\b(gsk_[A-Za-z0-9_-]{8,})\b/g, "[REDACTED:GROQ_KEY]")
    .replace(/\b(sk-or-[A-Za-z0-9_-]{8,})\b/g, "[REDACTED:OPENROUTER_KEY]")
    .replace(/\b(AIza[A-Za-z0-9_-]{16,})\b/g, "[REDACTED:GOOGLE_KEY]")
    .replace(/\b(AQ\.[A-Za-z0-9._-]{16,})\b/g, "[REDACTED:GOOGLE_KEY]")
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{10,}/gi, "$1[REDACTED]")
    .replace(/([?&]key=)[^&\s]+/gi, "$1[REDACTED]");

  return message;
}
