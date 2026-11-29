import { test } from "node:test";
import assert from "node:assert/strict";
import { compactOlderFunctionResponses } from "./gemini-client.ts";
import type { GeminiContent } from "./gemini-client.ts";

function functionResponseContent(result: unknown): GeminiContent {
  return { role: "user", parts: [{ functionResponse: { name: "t", response: { result } } }] };
}

test("case 1: with only 1 function-response content, nothing is compacted", () => {
  const history: GeminiContent[] = [{ role: "user", parts: [{ text: "question" }] }, functionResponseContent("raw result")];
  const result = compactOlderFunctionResponses(history);
  assert.deepEqual(result[1].parts[0].functionResponse, { name: "t", response: { result: "raw result" } });
});

test("case 2: with 2 function-response contents, the older one is compacted, the newer stays full", () => {
  const history: GeminiContent[] = [functionResponseContent("first"), functionResponseContent("second")];
  const result = compactOlderFunctionResponses(history);
  const firstResponse = result[0].parts[0].functionResponse as { response: { result: unknown } };
  const secondResponse = result[1].parts[0].functionResponse as { response: { result: unknown } };
  assert.equal(firstResponse.response.result, "[earlier tool result omitted to save tokens]");
  assert.equal(secondResponse.response.result, "second");
});

test("case 3: with 3+ function-response contents, everything but the most recent keepFullCount stays compacted", () => {
  const history: GeminiContent[] = [functionResponseContent("one"), functionResponseContent("two"), functionResponseContent("three")];
  const result = compactOlderFunctionResponses(history, 1);
  const results = result.map((c) => (c.parts[0].functionResponse as { response: { result: unknown } }).response.result);
  assert.deepEqual(results, ["[earlier tool result omitted to save tokens]", "[earlier tool result omitted to save tokens]", "three"]);
});

test("case 4: already-compacted contents aren't double-compacted -- idempotent", () => {
  const history: GeminiContent[] = [functionResponseContent("one"), functionResponseContent("two"), functionResponseContent("three")];
  const once = compactOlderFunctionResponses(history, 1);
  const twice = compactOlderFunctionResponses(once, 1);
  assert.deepEqual(once, twice);
});

test("case 5: non-function-response contents (plain text/model turns) are never touched", () => {
  const history: GeminiContent[] = [
    { role: "user", parts: [{ text: "question" }] },
    functionResponseContent("one"),
    { role: "model", parts: [{ text: "thinking" }] },
    functionResponseContent("two"),
  ];
  const result = compactOlderFunctionResponses(history, 1);
  assert.deepEqual(result[0].parts[0], { text: "question" });
  assert.deepEqual(result[2].parts[0], { text: "thinking" });
});
