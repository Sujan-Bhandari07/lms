import { Annotation, MessagesAnnotation } from "@langchain/langgraph";

export type AgentRouteType = "general" | "tools" | "other" | "website" | "planner";

const state = Annotation.Root({
  ...MessagesAnnotation.spec,
  prompt: Annotation<string>(),
  response: Annotation<string>(),
  type: Annotation<AgentRouteType>(),
  provider: Annotation<string>(),
  model: Annotation<string>(),
  ragStatus: Annotation<"ok" | "empty" | "unavailable" | "skipped">(),
  ragError: Annotation<string | undefined>(),
  toolIterations: Annotation<number>(),
});

export type StateType = typeof state.State;
export { state };
