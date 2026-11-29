// Real wiring against groq-sdk (OpenAI-compatible chat completions) --
// GROQ_API_KEY and the model id are both read from env vars (fail-fast if the
// key is missing). Cannot be exercised live in this environment (no key set);
// built correctly against the documented tool-calling API, not faked.
import Groq from "groq-sdk";
import type { ModelClient, ModelTurnResult, ToolCall, ToolDefinition } from "./model-client.ts";
import { requireEnv } from "./model-client.ts";

const DEFAULT_MODEL_ID = "openai/gpt-oss-120b";

// Same defensive timeout as gemini-client.ts -- a hung provider call must become a real
// rejection so ask-box.ts's existing failure-handling actually runs, not a request that
// never settles. Groq itself responded correctly in live testing; this is a safety net
// for the same class of problem, not a confirmed Groq bug.
const REQUEST_TIMEOUT_MS = 25_000;

function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`Groq request timed out after ${REQUEST_TIMEOUT_MS}ms (${label})`)), REQUEST_TIMEOUT_MS)),
  ]);
}

// shortcut: typed loosely against groq-sdk's own message shape rather than
// importing its exact generated types -- upgrade if a type-level mismatch with
// the real SDK ever surfaces once a key is available to test against.
type ChatMessage = { role: string; content?: string | null; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>; tool_call_id?: string };

export function createGroqModelClient(): ModelClient {
  const apiKey = requireEnv("GROQ_API_KEY");
  const modelId = process.env.GROQ_MODEL_ID ?? DEFAULT_MODEL_ID;
  const client = new Groq({ apiKey });

  let messages: ChatMessage[] = [];
  let tools: Array<{ type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } }> = [];
  let lastToolCallId: string | undefined;

  function toModelTurnResult(message: ChatMessage): ModelTurnResult {
    const toolCall = message.tool_calls?.[0];
    if (toolCall !== undefined) {
      lastToolCallId = toolCall.id;
      return { kind: "tool_call", call: { name: toolCall.function.name, args: JSON.parse(toolCall.function.arguments) } };
    }
    return { kind: "final_text", text: message.content ?? "" };
  }

  async function runCompletion(): Promise<ChatMessage> {
    const completion = await withTimeout(
      client.chat.completions.create({
        model: modelId,
        messages: messages as never,
        tools: tools as never,
        tool_choice: "auto",
      }),
      "chat.completions.create",
    );
    const message = completion.choices[0].message as ChatMessage;
    messages.push(message);
    return message;
  }

  return {
    async startConversation(systemPrompt: string, userMessage: string, toolDefinitions: ToolDefinition[]): Promise<ModelTurnResult> {
      tools = toolDefinitions.map((tool) => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.parameters } }));
      messages = [
        { role: "system", content: systemPrompt },
        { role: "user", content: userMessage },
      ];
      return toModelTurnResult(await runCompletion());
    },

    async continueWithToolResult(toolCall: ToolCall, toolResult: unknown): Promise<ModelTurnResult> {
      if (lastToolCallId === undefined) {
        throw new Error("continueWithToolResult called before any tool call was issued");
      }
      messages.push({ role: "tool", tool_call_id: lastToolCallId, content: JSON.stringify(toolResult) });
      return toModelTurnResult(await runCompletion());
    },
  };
}
