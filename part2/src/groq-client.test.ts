import { test } from "node:test";
import assert from "node:assert/strict";
import { compactOlderToolMessages } from "./groq-client.ts";
import type { ChatMessage } from "./groq-client.ts";

function toolMessage(content: string): ChatMessage {
  return { role: "tool", tool_call_id: "call_1", content };
}

test("case 1: with only 1 tool message total, nothing is compacted", () => {
  const messages: ChatMessage[] = [{ role: "system", content: "sys" }, { role: "user", content: "q" }, toolMessage("raw result")];
  const result = compactOlderToolMessages(messages);
  assert.equal(result[2].content, "raw result");
});

test("case 2: with 2 tool messages, the older one is compacted, the newer stays full", () => {
  const messages: ChatMessage[] = [toolMessage("first raw result"), toolMessage("second raw result")];
  const result = compactOlderToolMessages(messages);
  assert.ok(result[0].content?.startsWith("[earlier tool result omitted"));
  assert.equal(result[1].content, "second raw result");
});

test("case 3: with 3+ tool messages, everything but the most recent keepFullCount stays compacted", () => {
  const messages: ChatMessage[] = [toolMessage("one"), toolMessage("two"), toolMessage("three")];
  const result = compactOlderToolMessages(messages, 1);
  assert.ok(result[0].content?.startsWith("[earlier tool result omitted"));
  assert.ok(result[1].content?.startsWith("[earlier tool result omitted"));
  assert.equal(result[2].content, "three");
});

test("case 4: already-compacted messages aren't double-compacted -- idempotent", () => {
  const messages: ChatMessage[] = [toolMessage("one"), toolMessage("two"), toolMessage("three")];
  const once = compactOlderToolMessages(messages, 1);
  const twice = compactOlderToolMessages(once, 1);
  assert.deepEqual(once, twice);
});

test("case 5: non-tool messages (system/user/assistant) are never touched", () => {
  const messages: ChatMessage[] = [
    { role: "system", content: "sys" },
    { role: "user", content: "question" },
    toolMessage("one"),
    { role: "assistant", content: "thinking" },
    toolMessage("two"),
  ];
  const result = compactOlderToolMessages(messages, 1);
  assert.equal(result[0].content, "sys");
  assert.equal(result[1].content, "question");
  assert.equal(result[3].content, "thinking");
});
