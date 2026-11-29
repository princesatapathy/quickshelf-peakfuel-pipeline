import { test } from "node:test";
import assert from "node:assert/strict";
import { createFallbackAnswerClient } from "./fallback-answer-client.ts";
import type { ModelClient, ModelTurnResult } from "./model-client.ts";

function scriptedClient(turns: ModelTurnResult[]): ModelClient {
  let index = 0;
  return {
    async startConversation(): Promise<ModelTurnResult> {
      const turn = turns[index];
      index += 1;
      return turn;
    },
    async continueWithToolResult(): Promise<ModelTurnResult> {
      const turn = turns[index];
      index += 1;
      return turn;
    },
  };
}

// Succeeds on startConversation (so the primary looks healthy at first), then
// throws on the very next continueWithToolResult call -- simulates a
// mid-conversation failure, not an immediate one.
function succeedsOnceThenThrows(firstTurn: ModelTurnResult): ModelClient {
  return {
    async startConversation(): Promise<ModelTurnResult> {
      return firstTurn;
    },
    async continueWithToolResult(): Promise<ModelTurnResult> {
      throw new Error("primary unavailable mid-conversation");
    },
  };
}

test("case 1: primary succeeds on startConversation -- its result is returned, getAnsweredBy is primary, fallback never constructed", async () => {
  let fallbackConstructed = false;
  const client = createFallbackAnswerClient(
    () => scriptedClient([{ kind: "final_text", text: "primary answer" }]),
    () => {
      fallbackConstructed = true;
      throw new Error("must not be called");
    },
  );

  const result = await client.startConversation("system", "question", []);
  assert.deepEqual(result, { kind: "final_text", text: "primary answer" });
  assert.equal(client.getAnsweredBy(), "primary");
  assert.equal(fallbackConstructed, false);
});

test("case 2: primary throws on startConversation -- fallback's startConversation is called with the same saved args", async () => {
  let fallbackArgs: unknown;
  const client = createFallbackAnswerClient(
    () => ({
      async startConversation() {
        throw new Error("primary unavailable");
      },
      async continueWithToolResult() {
        throw new Error("must not be called");
      },
    }),
    () => ({
      async startConversation(systemPrompt: string, userMessage: string, tools: unknown) {
        fallbackArgs = { systemPrompt, userMessage, tools };
        return { kind: "final_text", text: "fallback answer" } as ModelTurnResult;
      },
      async continueWithToolResult() {
        throw new Error("must not be called");
      },
    }),
  );

  const result = await client.startConversation("system prompt", "user question", [{ name: "t", description: "d", parameters: {} }]);
  assert.deepEqual(result, { kind: "final_text", text: "fallback answer" });
  assert.equal(client.getAnsweredBy(), "fallback");
  assert.deepEqual(fallbackArgs, { systemPrompt: "system prompt", userMessage: "user question", tools: [{ name: "t", description: "d", parameters: {} }] });
});

test("case 3: primary succeeds on startConversation but throws on a later continueWithToolResult -- fallback restarts fresh via startConversation", async () => {
  const client = createFallbackAnswerClient(
    () => succeedsOnceThenThrows({ kind: "tool_call", call: { name: "t", args: {} } }),
    () => scriptedClient([{ kind: "final_text", text: "fallback restarted answer" }]),
  );

  const first = await client.startConversation("system", "question", []);
  assert.deepEqual(first, { kind: "tool_call", call: { name: "t", args: {} } });
  assert.equal(client.getAnsweredBy(), "primary");

  const second = await client.continueWithToolResult({ name: "t", args: {} }, "tool result");
  assert.deepEqual(second, { kind: "final_text", text: "fallback restarted answer" });
  assert.equal(client.getAnsweredBy(), "fallback");
});

test("case 4: once already on fallback, a further continueWithToolResult delegates directly, no repeated switching", async () => {
  let fallbackConstructCount = 0;
  const client = createFallbackAnswerClient(
    () => ({
      async startConversation() {
        throw new Error("primary unavailable");
      },
      async continueWithToolResult() {
        throw new Error("must not be called");
      },
    }),
    () => {
      fallbackConstructCount += 1;
      return scriptedClient([
        { kind: "tool_call", call: { name: "t", args: {} } },
        { kind: "final_text", text: "second fallback turn" },
      ]);
    },
  );

  await client.startConversation("system", "question", []);
  const result = await client.continueWithToolResult({ name: "t", args: {} }, "tool result");

  assert.deepEqual(result, { kind: "final_text", text: "second fallback turn" });
  assert.equal(fallbackConstructCount, 1);
});

test("case 5: if the fallback itself throws, the error propagates rather than being swallowed", async () => {
  const client = createFallbackAnswerClient(
    () => ({
      async startConversation() {
        throw new Error("primary unavailable");
      },
      async continueWithToolResult() {
        throw new Error("must not be called");
      },
    }),
    () => ({
      async startConversation() {
        throw new Error("fallback also unavailable");
      },
      async continueWithToolResult() {
        throw new Error("must not be called");
      },
    }),
  );

  await assert.rejects(() => client.startConversation("system", "question", []), /fallback also unavailable/);
});

test("case 6: continueWithToolResult called before startConversation throws, same contract as the plain clients", async () => {
  const client = createFallbackAnswerClient(
    () => scriptedClient([]),
    () => scriptedClient([]),
  );

  await assert.rejects(
    () => client.continueWithToolResult({ name: "t", args: {} }, "result"),
    /continueWithToolResult called before startConversation/,
  );
});
