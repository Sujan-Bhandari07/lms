import { z } from "zod";

export const ProjectTaskSchema = z.object({
  title: z.string().trim().min(3, "Task title must be at least 3 characters."),
  description: z
    .string()
    .trim()
    .min(10, "Task description must be at least 10 characters."),
  implementationSteps: z
    .array(z.string().trim().min(5, "Implementation step is too short."))
    .min(2, "Each task must include at least 2 implementation steps."),
  deliverables: z
    .array(z.string().trim().min(3, "Deliverable description is too short."))
    .min(1, "Each task must include at least 1 deliverable."),
  priority: z.enum(["high", "medium", "low"]),
});

export const ProjectPhaseSchema = z.object({
  phaseName: z.string().trim().min(3, "Phase name must be at least 3 characters."),
  goal: z.string().trim().min(8, "Phase goal must be at least 8 characters."),
  estimatedDuration: z
    .string()
    .trim()
    .min(2, "Estimated duration is required."),
  tasks: z
    .array(ProjectTaskSchema)
    .min(1, "Each phase must include at least 1 task."),
});

export const RecommendedStackSchema = z.object({
  frontend: z.array(z.string().trim().min(1)).default([]),
  backend: z.array(z.string().trim().min(1)).default([]),
  database: z.array(z.string().trim().min(1)).default([]),
  tooling: z.array(z.string().trim().min(1)).default([]),
});

export const RiskMitigationSchema = z.object({
  risk: z.string().trim().min(5, "Risk description is too short."),
  mitigation: z.string().trim().min(5, "Mitigation description is too short."),
});

export const ProjectPlanSchema = z.object({
  projectTitle: z
    .string()
    .trim()
    .min(3, "Project title must be at least 3 characters."),
  summary: z.string().trim().min(20, "Summary must be at least 20 characters."),
  objectives: z
    .array(z.string().trim().min(5, "Objective is too short."))
    .min(2, "Include at least 2 project objectives."),
  recommendedStack: RecommendedStackSchema,
  architectureOverview: z
    .string()
    .trim()
    .min(20, "Architecture overview must be at least 20 characters."),
  phases: z
    .array(ProjectPhaseSchema)
    .min(2, "Include at least 2 phases for a complete project plan."),
  testingStrategy: z
    .array(z.string().trim().min(5, "Testing strategy item is too short."))
    .min(1, "Include at least 1 testing strategy item."),
  risksAndMitigations: z
    .array(RiskMitigationSchema)
    .min(1, "Include at least 1 risk and mitigation."),
  nextSteps: z
    .array(z.string().trim().min(5, "Next step is too short."))
    .min(1, "Include at least 1 immediate next step."),
});

export type ProjectPlan = z.infer<typeof ProjectPlanSchema>;

const PLACEHOLDER_PATTERN = /^(?:tbd|todo|n\/a|\.{2,}|placeholder|coming soon)$/i;

export function validateProjectPlanCompleteness(plan: ProjectPlan): string[] {
  const errors: string[] = [];

  const stackCount =
    plan.recommendedStack.frontend.length +
    plan.recommendedStack.backend.length +
    plan.recommendedStack.database.length +
    plan.recommendedStack.tooling.length;
  if (stackCount === 0) {
    errors.push("recommendedStack must include at least one technology.");
  }

  let totalTasks = 0;
  for (const [pIdx, phase] of plan.phases.entries()) {
    if (PLACEHOLDER_PATTERN.test(phase.phaseName)) {
      errors.push(`phases.${pIdx}.phaseName contains placeholder text.`);
    }
    for (const [tIdx, task] of phase.tasks.entries()) {
      totalTasks++;
      if (
        PLACEHOLDER_PATTERN.test(task.title) ||
        PLACEHOLDER_PATTERN.test(task.description)
      ) {
        errors.push(`phases.${pIdx}.tasks.${tIdx} contains placeholder text.`);
      }
      if (task.implementationSteps.some((s) => PLACEHOLDER_PATTERN.test(s))) {
        errors.push(
          `phases.${pIdx}.tasks.${tIdx}.implementationSteps contains placeholder text.`,
        );
      }
    }
  }

  if (totalTasks < 3) {
    errors.push(
      `Project plan must contain at least 3 meaningful tasks across phases (found ${totalTasks}).`,
    );
  }

  if (PLACEHOLDER_PATTERN.test(plan.summary)) {
    errors.push("summary contains placeholder text.");
  }

  return errors;
}

export const PROJECT_PLAN_JSON_CONTRACT = `{
  "projectTitle": "string",
  "summary": "string (2-3 clear sentences describing scope and value)",
  "objectives": ["string (at least 2 clear objectives)"],
  "recommendedStack": {
    "frontend": ["string"],
    "backend": ["string"],
    "database": ["string"],
    "tooling": ["string"]
  },
  "architectureOverview": "string (concise overview of components, data flow, and boundaries)",
  "phases": [
    {
      "phaseName": "string",
      "goal": "string",
      "estimatedDuration": "string (e.g. '1 week', '2 days')",
      "tasks": [
        {
          "title": "string",
          "description": "string",
          "implementationSteps": ["string (at least 2 concrete actionable steps)"],
          "deliverables": ["string (at least 1 tangible deliverable)"],
          "priority": "high | medium | low"
        }
      ]
    }
  ],
  "testingStrategy": ["string (at least 1 concrete testing item)"],
  "risksAndMitigations": [
    {
      "risk": "string",
      "mitigation": "string"
    }
  ],
  "nextSteps": ["string (at least 1 immediate action)"]
}`;

export function formatProjectPlanMarkdown(
  plan: ProjectPlan,
  meta?: { ragNote?: string },
): string {
  const lines: string[] = [];

  lines.push(`## ${plan.projectTitle}`);
  lines.push("");
  lines.push(plan.summary);

  if (meta?.ragNote) {
    lines.push("");
    lines.push(`> **Note:** ${meta.ragNote}`);
  }

  lines.push("");
  lines.push("### Objectives");
  for (const obj of plan.objectives) {
    lines.push(`- ${obj}`);
  }

  lines.push("");
  lines.push("### Recommended Stack");
  const stackSections: Array<[string, string[]]> = [
    ["Frontend", plan.recommendedStack.frontend],
    ["Backend", plan.recommendedStack.backend],
    ["Database", plan.recommendedStack.database],
    ["Tooling", plan.recommendedStack.tooling],
  ];
  for (const [label, items] of stackSections) {
    if (items.length > 0) {
      lines.push(`- **${label}:** ${items.join(", ")}`);
    }
  }

  lines.push("");
  lines.push("### Architecture Overview");
  lines.push(plan.architectureOverview);

  lines.push("");
  lines.push("### Implementation Phases & Tasks");
  plan.phases.forEach((phase, phaseIndex) => {
    lines.push("");
    lines.push(
      `#### Phase ${phaseIndex + 1}: ${phase.phaseName} (${phase.estimatedDuration})`,
    );
    lines.push(`**Goal:** ${phase.goal}`);
    phase.tasks.forEach((task, taskIndex) => {
      lines.push("");
      lines.push(
        `**${phaseIndex + 1}.${taskIndex + 1} ${task.title}** _(Priority: ${task.priority})_`,
      );
      lines.push(task.description);
      lines.push("");
      lines.push("Implementation steps:");
      task.implementationSteps.forEach((step, stepIndex) => {
        lines.push(`${stepIndex + 1}. ${step}`);
      });
      lines.push(`- **Deliverables:** ${task.deliverables.join("; ")}`);
    });
  });

  lines.push("");
  lines.push("### Testing Strategy");
  for (const item of plan.testingStrategy) {
    lines.push(`- ${item}`);
  }

  lines.push("");
  lines.push("### Risks & Mitigations");
  for (const item of plan.risksAndMitigations) {
    lines.push(`- **${item.risk}:** ${item.mitigation}`);
  }

  lines.push("");
  lines.push("### Immediate Next Steps");
  plan.nextSteps.forEach((step, idx) => {
    lines.push(`${idx + 1}. ${step}`);
  });

  return lines.join("\n").trim();
}
