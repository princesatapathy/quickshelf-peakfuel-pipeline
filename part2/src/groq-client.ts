// Real wiring against groq-sdk (OpenAI-compatible chat completions) --
// GROQ_API_KEY and the model id are both read from env vars (fail-fast if the
// key is missing). Cannot be exercised live in this environment (no key set);
// built correctly against the documented tool-calling API, not faked.
import Groq from "groq-sdk";
import type { ModelClient, ModelTurnResult, ToolCall, ToolDefinition } from "./model-client.ts";
import { requireEnv } from "./model-client.ts";

const DEFAULT_MODEL_ID = "openai/gpt-oss-120b";

// Real, live-reproduced bug: this used to be a 25s timeout applied fresh to
// EVERY individual runCompletion() call, with no cap across a loop's rounds.
// runToolCallingLoop allows up to MAX_TOOL_CALLS=8 tool-call rounds (9 model
// calls: 1 start + 8 continues), and Groq backs up to two independent loops
// per question -- the fallback answerer (after Gemini fails) AND the
// always-used judge. 9 calls x 25s x 2 loops = up to 450s worst case, which
// is what actually produced an observed ~8 minute "assistant unavailable" on
// one live question, not the 200s a single loop's math suggests. groq-sdk
// itself adds nothing on top of that number (its own internal 429/5xx
// retries run inside the single `create()` promise this file's 25s
// Promise.race already preempts), but the lack of a budget THAT SPANS ALL
// ROUNDS of one client instance does.
//
// Fix: this is now a total wall-clock budget for one createGroqModelClient
// instance's entire lifetime (every round of the one loop that owns it),
// not a per-call allowance. Each loop (fallback answerer, judge) gets its
// own fresh instance and its own fresh budget, so one question's worst case
// is bounded by (Gemini's own attempt) + (this budget, once per Groq-backed
// loop actually used) instead of growing with the round count.
const GROQ_CLIENT_BUDGET_MS = 20_000;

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
  const deadlineAt = Date.now() + GROQ_CLIENT_BUDGET_MS;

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
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 0) {
      throw new Error(`Groq chat completion budget of ${GROQ_CLIENT_BUDGET_MS}ms exhausted for this conversation`);
    }
    let timeoutHandle: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => reject(new Error(`Groq chat completion timed out after ${remainingMs}ms (remaining budget)`)), remainingMs);
    });
    let completion: Awaited<ReturnType<typeof client.chat.completions.create>>;
    try {
      completion = await Promise.race([
        client.chat.completions.create({ model: modelId, messages: messages as never, tools: tools as never, tool_choice: "auto" }),
        timeout,
      ]);
    } finally {
      clearTimeout(timeoutHandle!);
    }
    const message = (completion as { choices: { message: ChatMessage }[] }).choices[0].message;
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
