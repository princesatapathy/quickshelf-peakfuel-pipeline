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
import { withTimeoutBudget } from "./timeout-budget.ts";

const DEFAULT_MODEL_ID = "gemini-3.8-flash";

// Real, live-reproduced bug: Gemini returning a 503 ("high demand") is fast
// (1-3s) when called directly, but model.generateContent() itself has no
// timeout -- and createFallbackAnswerClient only switches to Groq when the
// primary call THROWS. A stalled call that never settles means the fallback
// never fires either, so the whole ask-box hangs instead of failing over.
const REQUEST_TIMEOUT_MS = 25_000;

export type GeminiContent = { role: "user" | "model"; parts: Array<Record<string, unknown>> };

// Real, live-reproduced bug: this project's tool schemas use the standard
// JSON-Schema union form for an optional field -- `{ type: ["string",
// "null"] }` -- which Groq's OpenAI-compatible validator accepts fine. But
// Gemini's real v1beta REST API backs its schema with a proto `Schema`
// message whose `type` field is a single enum, not a repeating field, so a
// JSON array there is rejected outright: "Unknown name 'type' ... Proto
// field is not repeating, cannot start list." Google's own way to express
// "nullable" is a separate `nullable: true` boolean alongside one `type`,
// not a type union -- this recursively rewrites any tool schema into that
// shape (and drops a bare `null` out of `enum`, which has the same problem)
// before it's ever sent to Gemini. ToolDefinition.parameters itself is left
// alone -- Groq still gets the original JSON-Schema-union form.
export function toGeminiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (schema === null || typeof schema !== "object") return schema;

  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    if (key === "type" && Array.isArray(value)) {
      const nonNullTypes = value.filter((t) => t !== "null");
      result.type = nonNullTypes[0];
      if (nonNullTypes.length < value.length) result.nullable = true;
    } else if (key === "enum" && Array.isArray(value)) {
      result.enum = value.filter((v) => v !== null);
    } else if (key === "properties" && value !== null && typeof value === "object") {
      result.properties = Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, toGeminiSchema(v)]));
    } else if (key === "items") {
      result.items = toGeminiSchema(value);
    } else {
      result[key] = value;
    }
  }
  return result;
}

// Real, previously-live issue (not a crash, just wasted work): TOOL_DEFINITIONS
// is one module-level constant in ask-box.ts, reused unchanged for every
// question -- but startConversation() ran every tool's schema through
// toGeminiSchema() again on every single question. Cached by the tools
// array's own identity so the conversion happens once per distinct array,
// not once per question.
//
// shortcut: this cache goes stale if a caller mutates a tools array in
// place (or a nested schema object inside it) after it's first been
// converted -- safe only because ask-box.ts's TOOL_DEFINITIONS is a true
// module-level const, built once and never mutated, so its identity and
// contents always change together (never apart). If a caller ever needs to
// vary tool schemas at runtime for the same array reference, key this on
// the array's content (e.g. JSON.stringify(tools)) instead of its identity.
const functionDeclarationsCache = new WeakMap<ToolDefinition[], Array<{ name: string; description: string; parameters: unknown }>>();

export function toGeminiFunctionDeclarations(tools: ToolDefinition[]): Array<{ name: string; description: string; parameters: unknown }> {
  const cached = functionDeclarationsCache.get(tools);
  if (cached !== undefined) return cached;
  const declarations = tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: toGeminiSchema(tool.parameters) }));
  functionDeclarationsCache.set(tools, declarations);
  return declarations;
}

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
    const result = await withTimeoutBudget(
      model.generateContent({ contents: history }),
      REQUEST_TIMEOUT_MS,
      `Gemini generateContent timed out after ${REQUEST_TIMEOUT_MS}ms`,
    );
    const candidateParts = result.response.candidates?.[0]?.content?.parts ?? [];
    history.push({ role: "model", parts: candidateParts as Array<Record<string, unknown>> });
    return toModelTurnResult(result.response);
  }

  return {
    async startConversation(systemPrompt: string, userMessage: string, tools: ToolDefinition[]): Promise<ModelTurnResult> {
      model = client.getGenerativeModel({
        model: modelId,
        systemInstruction: systemPrompt,
        tools: [{ functionDeclarations: toGeminiFunctionDeclarations(tools) }],
      });
      history = [];
      return send({ role: "user", parts: [{ text: userMessage }] });
    },

    async continueWithToolResult(toolCall: ToolCall, toolResult: unknown): Promise<ModelTurnResult> {
      return send({ role: "user", parts: [{ functionResponse: { name: toolCall.name, response: { result: toolResult } } }] });
    },
  };
}
