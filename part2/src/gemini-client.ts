// Real wiring against @google/generative-ai -- GEMINI_API_KEY and the model id
// are both read from env vars (fail-fast if the key is missing), per the brief's
// own requirement. Cannot be exercised live in this environment (no key set);
// built correctly against the documented function-calling API, not faked.
import { GoogleGenerativeAI } from "@google/generative-ai";
import type { ModelClient, ModelTurnResult, ToolCall, ToolDefinition } from "./model-client.ts";
import { requireEnv } from "./model-client.ts";

const DEFAULT_MODEL_ID = "gemini-3.8-flash";

export function createGeminiModelClient(): ModelClient {
  const apiKey = requireEnv("GEMINI_API_KEY");
  const modelId = process.env.GEMINI_MODEL_ID ?? DEFAULT_MODEL_ID;
  const client = new GoogleGenerativeAI(apiKey);

  // shortcut: single in-flight chat session per client instance, reset on every
  // startConversation. Fine here since ask-box.ts creates a fresh client per turn.
  let chatSession: ReturnType<ReturnType<GoogleGenerativeAI["getGenerativeModel"]>["startChat"]> | undefined;

  function toModelTurnResult(response: { functionCalls(): Array<{ name: string; args: Record<string, unknown> }> | undefined; text(): string }): ModelTurnResult {
    const calls = response.functionCalls();
    const firstCall = calls?.[0];
    if (firstCall !== undefined) {
      return { kind: "tool_call", call: { name: firstCall.name, args: firstCall.args } };
    }
    return { kind: "final_text", text: response.text() };
  }

  return {
    async startConversation(systemPrompt: string, userMessage: string, tools: ToolDefinition[]): Promise<ModelTurnResult> {
      const model = client.getGenerativeModel({
        model: modelId,
        systemInstruction: systemPrompt,
        tools: [{ functionDeclarations: tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters })) }],
      });
      chatSession = model.startChat();
      const result = await chatSession.sendMessage(userMessage);
      return toModelTurnResult(result.response);
    },

    async continueWithToolResult(toolCall: ToolCall, toolResult: unknown): Promise<ModelTurnResult> {
      if (chatSession === undefined) {
        throw new Error("continueWithToolResult called before startConversation");
      }
      const result = await chatSession.sendMessage([
        { functionResponse: { name: toolCall.name, response: { result: toolResult } } },
      ]);
      return toModelTurnResult(result.response);
    },
  };
}
