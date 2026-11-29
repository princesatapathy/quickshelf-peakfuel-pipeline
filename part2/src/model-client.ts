// Decouples the ask-box turn-handler from which SDK is underneath -- the same
// interface drives both the answering model (Gemini) and the judge (Groq), so the
// orchestration logic in ask-box.ts is identical for both, and fully testable with
// fake clients standing in for either real SDK.

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>; // JSON schema, same shape both SDKs expect
}

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

export type ModelTurnResult = { kind: "tool_call"; call: ToolCall } | { kind: "final_text"; text: string };

export interface ModelClient {
  startConversation(systemPrompt: string, userMessage: string, tools: ToolDefinition[]): Promise<ModelTurnResult>;
  continueWithToolResult(toolCall: ToolCall, toolResult: unknown): Promise<ModelTurnResult>;
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.length === 0) {
    throw new Error(`${name} is not set -- fail fast, no silent fallback`);
  }
  return value;
}
