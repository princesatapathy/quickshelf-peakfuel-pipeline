// Real wiring against @google/generative-ai -- GEMINI_API_KEY and the model id
// are both read from env vars (fail-fast if the key is missing), per the brief's
// own requirement.
//
// Does NOT use model.startChat()/chatSession.sendMessage() for the tool-result
// turn: that wrapper auto-assigns role "function" to a bare functionResponse
// part, which the current v1beta REST API rejects outright ("Role 'function'
// is not supported. Please use a valid role: user, model") -- a real bug found
// on the first actual live call, not a theoretical one. The current API's own
// contract is only 2 roles ever: "user" and "model". A function/tool result is
// sent as a "user"-role content containing a functionResponse part, not a
// third role. Fixed by managing the content history manually via
// model.generateContent() instead of the chat-session wrapper.
import { GoogleGenerativeAI } from "@google/generative-ai";
import type { ModelClient, ModelTurnResult, ToolCall, ToolDefinition } from "./model-client.ts";
import { requireEnv } from "./model-client.ts";

const DEFAULT_MODEL_ID = "gemini-3.8-flash";

// Real bug, found live: a quota-exhausted free-tier key doesn't make this SDK call reject --
// it hangs forever (confirmed directly: a bare generateContent() call never resolved or
// rejected in 20s+ of waiting, while the equivalent Groq call returned in under a second).
// ask-box.ts's own try/catch around the answerer call exists specifically to degrade to
// "assistant unavailable" on failure, but a promise that never settles never reaches that
// catch -- the whole request just hangs. A client-side timeout is what turns "hang forever"
// into "a real rejection," letting the existing fallback logic actually run.
const REQUEST_TIMEOUT_MS = 25_000;

function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`Gemini request timed out after ${REQUEST_TIMEOUT_MS}ms (${label})`)), REQUEST_TIMEOUT_MS)),
  ]);
}

export type GeminiContent = { role: "user" | "model"; parts: Array<Record<string, unknown>> };

const COMPACTED_PLACEHOLDER = "[earlier tool result omitted to save tokens]";

function isFunctionResponseContent(content: GeminiContent): boolean {
  return content.role === "user" && content.parts.some((part) => "functionResponse" in part);
}

// Same reasoning as groq-client.ts's compactOlderToolMessages: every function
// response from an earlier round gets replaced with a short placeholder, only
// the most recent `keepFullCount` are sent in full -- a conversation's raw
// tool payloads would otherwise keep accumulating on every subsequent call.
export function compactOlderFunctionResponses(history: GeminiContent[], keepFullCount = 1): GeminiContent[] {
  const functionResponseIndices: number[] = [];
  history.forEach((content, index) => {
    if (isFunctionResponseContent(content)) functionResponseIndices.push(index);
  });
  const indicesToCompact = new Set(functionResponseIndices.slice(0, Math.max(0, functionResponseIndices.length - keepFullCount)));

  return history.map((content, index) => {
    if (!indicesToCompact.has(index)) return content;
    return {
      ...content,
      parts: content.parts.map((part) => {
        if (!("functionResponse" in part)) return part;
        const functionResponse = part.functionResponse as { name: string; response: { result: unknown } };
        if (functionResponse.response.result === COMPACTED_PLACEHOLDER) return part; // idempotent
        return { functionResponse: { name: functionResponse.name, response: { result: COMPACTED_PLACEHOLDER } } };
      }),
    };
  });
}

export function createGeminiModelClient(): ModelClient {
  const apiKey = requireEnv("GEMINI_API_KEY");
  const modelId = process.env.GEMINI_MODEL_ID ?? DEFAULT_MODEL_ID;
  const client = new GoogleGenerativeAI(apiKey);

  // Reset on every startConversation -- fine since ask-box.ts creates a fresh
  // client per turn.
  let history: GeminiContent[] = [];
  let model: ReturnType<GoogleGenerativeAI["getGenerativeModel"]> | undefined;

  function toModelTurnResult(response: { functionCalls(): Array<{ name: string; args: Record<string, unknown> }> | undefined; text(): string }): ModelTurnResult {
    const calls = response.functionCalls();
    const firstCall = calls?.[0];
    if (firstCall !== undefined) {
      return { kind: "tool_call", call: { name: firstCall.name, args: firstCall.args } };
    }
    return { kind: "final_text", text: response.text() };
  }

  async function send(newContent: GeminiContent): Promise<ModelTurnResult> {
    if (model === undefined) {
      throw new Error("send called before startConversation");
    }
    history.push(newContent);
    history = compactOlderFunctionResponses(history);
    const result = await withTimeout(model.generateContent({ contents: history }), "generateContent");
    const candidateParts = result.response.candidates?.[0]?.content?.parts ?? [];
    history.push({ role: "model", parts: candidateParts as Array<Record<string, unknown>> });
    return toModelTurnResult(result.response);
  }

  return {
    async startConversation(systemPrompt: string, userMessage: string, tools: ToolDefinition[]): Promise<ModelTurnResult> {
      model = client.getGenerativeModel({
        model: modelId,
        systemInstruction: systemPrompt,
        tools: [{ functionDeclarations: tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters })) }],
      });
      history = [];
      return send({ role: "user", parts: [{ text: userMessage }] });
    },

    async continueWithToolResult(toolCall: ToolCall, toolResult: unknown): Promise<ModelTurnResult> {
      return send({ role: "user", parts: [{ functionResponse: { name: toolCall.name, response: { result: toolResult } } }] });
    },
  };
}
