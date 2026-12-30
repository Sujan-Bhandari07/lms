import { describe, expect, it, vi, beforeEach } from "vitest";
import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { BadRequestException } from "@nestjs/common";
import {
  AllProvidersFailedError,
  classifyProviderError,
  extractJsonCandidate,
  LlmProviderManager,
  LlmProviderName,
  parseAndValidateJson,
} from "./llm-provider-manager";
import { redactSecrets } from "./security";
import {
  formatProjectPlanMarkdown,
  ProjectPlanSchema,
  validateProjectPlanCompleteness,
} from "../schemas/project-plan.schema";

const VALID_PLAN = {
  projectTitle: "Basic Calculator App",
  summary:
    "A responsive web calculator supporting core arithmetic operations with keyboard support and clear error handling.",
  objectives: [
    "Support addition, subtraction, multiplication, and division accurately.",
    "Provide keyboard and mouse input with division-by-zero protection.",
  ],
  recommendedStack: {
    frontend: ["TypeScript", "React", "Tailwind CSS"],
    backend: [],
    database: [],
    tooling: ["Vitest", "ESLint"],
  },
  architectureOverview:
    "A pure expression-evaluation module drives a stateless display component and button grid inside a single-page frontend app.",
  phases: [
    {
      phaseName: "Core Logic & UI Shell",
      goal: "Build the arithmetic engine and responsive calculator layout.",
      estimatedDuration: "2 days",
      tasks: [
        {
          title: "Implement arithmetic engine",
          description: "Create pure functions for parsing and evaluating operations safely.",
          implementationSteps: [
            "Define calculator state type for display value, operand, and operator.",
            "Implement chained operations and division-by-zero error states.",
          ],
          deliverables: ["calculatorEngine.ts module"],
          priority: "high",
        },
        {
          title: "Build calculator UI grid",
          description: "Create accessible keypad buttons and high-contrast display screen.",
          implementationSteps: [
            "Compose numeric and operator buttons in a responsive CSS grid.",
            "Connect button click and keyboard keydown handlers to state actions.",
          ],
          deliverables: ["Calculator.tsx component"],
          priority: "high",
        },
      ],
    },
    {
      phaseName: "Testing & Polish",
      goal: "Verify edge cases and ensure responsive accessibility.",
      estimatedDuration: "1 day",
      tasks: [
        {
          title: "Write unit tests",
          description: "Cover floating-point precision, chaining, clear, and error cases.",
          implementationSteps: [
            "Add Vitest specs for all four arithmetic operators.",
            "Verify keyboard shortcuts and division-by-zero recovery.",
          ],
          deliverables: ["calculatorEngine.spec.ts"],
          priority: "medium",
        },
      ],
    },
  ],
  testingStrategy: [
    "Run automated unit tests for arithmetic engine and edge cases.",
    "Manually verify keyboard navigation and mobile screen layout.",
  ],
  risksAndMitigations: [
    {
      risk: "Floating-point rounding errors (e.g., 0.1 + 0.2)",
      mitigation: "Format final display results with bounded decimal precision.",
    },
  ],
  nextSteps: [
    "Initialize the project workspace and create calculatorEngine.ts.",
  ],
};

function makeFakeModel(impl: (messages: unknown[]) => Promise<AIMessage>) {
  return {
    invoke: vi.fn(impl),
    bindTools: vi.fn(() => ({ invoke: vi.fn(impl) })),
  } as any;
}

describe("LlmProviderManager fallback and validation", () => {
  const configuredKeys = new Set<LlmProviderName>(["groq", "google", "openrouter"]);

  beforeEach(() => {
    configuredKeys.clear();
    configuredKeys.add("groq");
    configuredKeys.add("google");
    configuredKeys.add("openrouter");
  });

  it("falls back from groq (429 rate limit) to google", async () => {
    const called: LlmProviderName[] = [];
    const manager = new LlmProviderManager({
      keyReader: (p) => (configuredKeys.has(p) ? `fake-${p}-key` : undefined),
      modelFactory: (provider) =>
        makeFakeModel(async () => {
          called.push(provider);
          if (provider === "groq") {
            const err: any = new Error("429 Rate limit reached for requests");
            err.status = 429;
            throw err;
          }
          return new AIMessage("Hello from Gemini fallback");
        }),
    });

    const result = await manager.invokeMessages([new HumanMessage("Hi")]);
    expect(result.provider).toBe("google");
    expect(result.text).toBe("Hello from Gemini fallback");
    expect(called).toEqual(["groq", "google"]);
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[0].category).toBe("rate_limit");
    expect(result.attempts[1].success).toBe(true);
  });

  it("falls back from groq (auth) -> google (model_not_found) -> openrouter", async () => {
    const called: LlmProviderName[] = [];
    const manager = new LlmProviderManager({
      keyReader: (p) => (configuredKeys.has(p) ? `fake-${p}-key` : undefined),
      modelFactory: (provider) =>
        makeFakeModel(async () => {
          called.push(provider);
          if (provider === "groq") {
            const err: any = new Error("401 invalid_api_key");
            err.status = 401;
            throw err;
          }
          if (provider === "google") {
            const err: any = new Error("404 models/gemini-3.5-flash is not found");
            err.status = 404;
            throw err;
          }
          return new AIMessage("Hello from OpenRouter");
        }),
    });

    const result = await manager.invokeMessages([new HumanMessage("Hi")]);
    expect(result.provider).toBe("openrouter");
    expect(called).toEqual(["groq", "google", "openrouter"]);
  });

  it("does NOT switch providers on ordinary application/user input errors", async () => {
    const called: LlmProviderName[] = [];
    const manager = new LlmProviderManager({
      keyReader: (p) => (configuredKeys.has(p) ? `fake-${p}-key` : undefined),
      modelFactory: (provider) =>
        makeFakeModel(async () => {
          called.push(provider);
          throw new BadRequestException("Invalid user payload");
        }),
    });

    await expect(
      manager.invokeMessages([new HumanMessage("Hi")]),
    ).rejects.toThrow(BadRequestException);
    expect(called).toEqual(["groq"]);
  });

  it("throws AllProvidersFailedError with redacted keys when all providers fail", async () => {
    const secretGroq = "gsk_supersecretkey123456789012345";
    process.env.GROQ_API_KEY = secretGroq;
    const manager = new LlmProviderManager({
      keyReader: () => "fake-key",
      modelFactory: (provider) =>
        makeFakeModel(async () => {
          const err: any = new Error(`Failed with ${secretGroq} on ${provider}`);
          err.status = 503;
          throw err;
        }),
    });

    try {
      await manager.invokeMessages([new HumanMessage("Hi")]);
      expect.unreachable("Should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(AllProvidersFailedError);
      const message = (err as Error).message;
      expect(message).not.toContain(secretGroq);
      const attemptsJson = JSON.stringify((err as AllProvidersFailedError).attempts);
      expect(attemptsJson).not.toContain(secretGroq);
      expect(attemptsJson).toContain("[REDACTED:GROQ_API_KEY]");
    } finally {
      delete process.env.GROQ_API_KEY;
    }
  });

  it("repairs malformed JSON output on the same provider before returning valid plan", async () => {
    let calls = 0;
    const manager = new LlmProviderManager({
      keyReader: (p) => (p === "groq" ? "fake-key" : undefined),
      modelFactory: () =>
        makeFakeModel(async () => {
          calls++;
          if (calls === 1) {
            return new AIMessage('```json\n{"projectTitle": "Calc", "summary": "Short"}\n```');
          }
          return new AIMessage(JSON.stringify(VALID_PLAN));
        }),
    });

    const result = await manager.generateStructured({
      schema: ProjectPlanSchema,
      schemaName: "project_plan",
      systemPrompt: "Return JSON",
      userPrompt: "Plan a calculator",
      maxRepairAttempts: 1,
      validateCompleteness: validateProjectPlanCompleteness,
    });

    expect(calls).toBe(2);
    expect(result.repaired).toBe(true);
    expect(result.data.projectTitle).toBe("Basic Calculator App");
    const markdown = formatProjectPlanMarkdown(result.data);
    expect(markdown).toContain("## Basic Calculator App");
    expect(markdown).toContain("### Implementation Phases & Tasks");
    expect(markdown).toContain("Implement arithmetic engine");
  });

  it("retries without jsonMode on Groq json_validate_failed and falls back if repair fails", async () => {
    const called: LlmProviderName[] = [];
    const manager = new LlmProviderManager({
      keyReader: (p) => (configuredKeys.has(p) ? `fake-${p}-key` : undefined),
      modelFactory: (provider) =>
        makeFakeModel(async () => {
          called.push(provider);
          if (provider === "groq") {
            const err: any = new Error("400 json_validate_failed: Failed to validate JSON");
            err.status = 400;
            throw err;
          }
          return new AIMessage("```json\n" + JSON.stringify(VALID_PLAN) + "\n```");
        }),
    });

    const result = await manager.generateStructured({
      schema: ProjectPlanSchema,
      schemaName: "project_plan",
      systemPrompt: "Return JSON",
      userPrompt: "Plan a calculator",
      maxRepairAttempts: 1,
      validateCompleteness: validateProjectPlanCompleteness,
    });

    expect(result.provider).toBe("google");
    expect(called).toEqual(["groq", "groq", "google"]);
  });

  it("rejects truncated JSON and placeholder-filled project plans", () => {
    const truncated = extractJsonCandidate('{"projectTitle": "LMS", "phases": [{"phaseName": "Phase 1"');
    expect(truncated.truncated).toBe(true);

    const fenced = parseAndValidateJson(
      "Here is the plan:\n```json\n" + JSON.stringify(VALID_PLAN) + "\n```",
      ProjectPlanSchema,
      validateProjectPlanCompleteness,
    );
    expect(fenced.ok).toBe(true);

    const placeholderPlan = structuredClone(VALID_PLAN);
    placeholderPlan.phases[0].tasks[0].title = "TBD";
    const invalid = parseAndValidateJson(
      JSON.stringify(placeholderPlan),
      ProjectPlanSchema,
      validateProjectPlanCompleteness,
    );
    expect(invalid.ok).toBe(false);
    expect("errors" in invalid && invalid.errors.join(" ")).toContain("placeholder");
  });

  it("classifies errors accurately and redacts secret token patterns", () => {
    expect(classifyProviderError(new Error("json_validate_failed"))).toBe(
      "json_validation_error",
    );
    expect(
      classifyProviderError(
        Object.assign(
          new Error(
            "429 Rate limit reached on tokens per minute (TPM). Upgrade at https://console.groq.com/settings/billing",
          ),
          { status: 429 },
        ),
      ),
    ).toBe("rate_limit");
    expect(classifyProviderError(new Error("User not found"))).toBe("auth_error");
    expect(classifyProviderError(new Error("ETIMEDOUT"))).toBe("timeout");
    expect(classifyProviderError(new BadRequestException("bad input"))).toBeNull();
    expect(redactSecrets("Bearer abcdefghijklmnop123456")).toBe(
      "Bearer [REDACTED]",
    );
    expect(
      redactSecrets("url=https://x?key=AIzaSyDummyKeyValue1234567890123"),
    ).toContain("[REDACTED]");
  });
});
