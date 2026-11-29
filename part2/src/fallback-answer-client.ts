// Gemini stays the primary answerer; any failure (503, quota, anything) falls
// back to Groq for that turn. The judge is unaffected either way -- always
// Groq, independent regardless of which model answered.
//
// Gemini's and Groq's ModelClient implementations each hold their own
// internal conversation state in an incompatible shape (a chat session vs a
// plain messages array) -- splicing one into the other mid-conversation would
// be fragile. So a failure at ANY point, whether the first call or a later
// continueWithToolResult mid-loop, restarts the whole exchange fresh on the
// fallback client via its own startConversation, using the same
// systemPrompt/userMessage/tools the caller originally gave. ask-box.ts's
// runToolCallingLoop needs no changes for this: it just keeps looping on
// whatever ModelTurnResult comes back, never caring which provider produced it.
import type { ModelClient, ModelTurnResult, ToolCall, ToolDefinition } from "./model-client.ts";

export type AnsweredBy = "primary" | "fallback" | "unknown";

export interface FallbackAwareModelClient extends ModelClient {
  getAnsweredBy(): AnsweredBy;
}

export function createFallbackAnswerClient(
  createPrimary: () => ModelClient,
  createFallback: () => ModelClient,
): FallbackAwareModelClient {
  let answeredBy: AnsweredBy = "unknown";
  let activeClient: ModelClient | undefined;
  let savedSystemPrompt = "";
  let savedUserMessage = "";
  let savedTools: ToolDefinition[] = [];

  async function switchToFallbackAndRestart(): Promise<ModelTurnResult> {
    answeredBy = "fallback";
    activeClient = createFallback();
    return activeClient.startConversation(savedSystemPrompt, savedUserMessage, savedTools);
  }

  return {
    async startConversation(systemPrompt: string, userMessage: string, tools: ToolDefinition[]): Promise<ModelTurnResult> {
      savedSystemPrompt = systemPrompt;
      savedUserMessage = userMessage;
      savedTools = tools;
      activeClient = createPrimary();
      answeredBy = "primary";
      try {
        return await activeClient.startConversation(systemPrompt, userMessage, tools);
      } catch {
        return switchToFallbackAndRestart();
      }
    },

    async continueWithToolResult(toolCall: ToolCall, toolResult: unknown): Promise<ModelTurnResult> {
      if (activeClient === undefined) {
        throw new Error("continueWithToolResult called before startConversation");
      }
      try {
        return await activeClient.continueWithToolResult(toolCall, toolResult);
      } catch (error) {
        // Already on the fallback -- one fallback attempt, not a retry loop.
        if (answeredBy === "fallback") throw error;
        return switchToFallbackAndRestart();
      }
    },

    getAnsweredBy(): AnsweredBy {
      return answeredBy;
    },
  };
}
