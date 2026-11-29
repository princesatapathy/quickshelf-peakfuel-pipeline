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
export type ChatMessage = { role: string; content?: string | null; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>; tool_call_id?: string };

const COMPACTED_PREFIX = "[earlier tool result omitted -- ";

// A live call hit a real 413: 26,845 tokens requested against Groq's 8,000
// TPM free-tier limit, after enough tool-calling rounds. Every raw tool
// result from an earlier round gets replaced with a short placeholder
// (keeping role/tool_call_id so the API's message-sequencing stays valid) --
// only the most recent `keepFullCount` tool results are sent in full.
export function compactOlderToolMessages(messages: ChatMessage[], keepFullCount = 1): ChatMessage[] {
  const toolMessageIndices: number[] = [];
  messages.forEach((message, index) => {
    if (message.role === "tool") toolMessageIndices.push(index);
  });
  const indicesToCompact = new Set(toolMessageIndices.slice(0, Math.max(0, toolMessageIndices.length - keepFullCount)));

  return messages.map((message, index) => {
    if (!indicesToCompact.has(index)) return message;
    if (message.content?.startsWith(COMPACTED_PREFIX) === true) return message; // idempotent
    const originalLength = message.content?.length ?? 0;
    return { ...message, content: `${COMPACTED_PREFIX}${originalLength} chars omitted to save tokens]` };
  });
}

// modelId lets two roles (answerer, judge) share this one factory with two
// different models -- falls back to GROQ_MODEL_ID, then the hardcoded
// default, so existing standalone usage is unaffected.
export function createGroqModelClient(modelId: string = process.env.GROQ_MODEL_ID ?? DEFAULT_MODEL_ID): ModelClient {
  const apiKey = requireEnv("GROQ_API_KEY");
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
    messages = compactOlderToolMessages(messages);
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
