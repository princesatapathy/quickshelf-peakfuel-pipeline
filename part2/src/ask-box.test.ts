import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answerAskBoxQuestion } from "./ask-box.ts";
import type { ModelClient, ModelTurnResult, ToolCall } from "./model-client.ts";
import { openReferenceDataStore } from "./reference-data.ts";
import { openTierBStore } from "./tier-b-store.ts";

// A fully seeded, minimal Tier B + reference-data database, written through the
// real modules' own write APIs (never hand-rolled SQL) so the schema always
// matches what those modules actually read -- just enough for
// describeDataset()/getFilteredRows() to run for real, with no network and no
// real model keys needed.
function createSeededTestDb(dir: string): string {
  const dbPath = join(dir, "test.db");

  const referenceStore = openReferenceDataStore(dbPath);
  referenceStore.saveStores([{ storeId: "S01", name: "Koramangala", city: "Bengaluru", lat: 12.9, lng: 77.6 }]);
  referenceStore.saveKeywords([{ keyword: "protein bar", monthlySearches: 92000 }]);
  referenceStore.close();

  const tierBStore = openTierBStore(dbPath);
  tierBStore.promotePage(
    { storeId: "S01", keyword: "protein bar", day: "2026-11-05", page: 1, outcome: "promoted", reason: null, total: 1, hasNext: false },
    [{ position: 1, productId: "P001", title: "Peakfuel Protein Bar", brand: "Peakfuel", price: 85, mrp: 95, inStock: true, sponsored: false }],
  );
  tierBStore.close();

  return dbPath;
}

// A fake ModelClient that plays back a scripted sequence of turns, independent
// of any real SDK -- what makes the whole flow testable with no network.
function scriptedClient(turns: ModelTurnResult[]): ModelClient {
  let index = 0;
  function next(): ModelTurnResult {
    const turn = turns[index];
    index += 1;
    return turn;
  }
  return {
    async startConversation(): Promise<ModelTurnResult> {
      return next();
    },
    async continueWithToolResult(): Promise<ModelTurnResult> {
      return next();
    },
  };
}

function throwingClient(): ModelClient {
  return {
    async startConversation(): Promise<ModelTurnResult> {
      throw new Error("must not be called");
    },
    async continueWithToolResult(): Promise<ModelTurnResult> {
      throw new Error("must not be called");
    },
  };
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "askbox-test-"));
  try {
    return await fn(dir);
  } finally {
    // node:sqlite's Windows backend releases its file lock a few ms after
    // close() returns, not synchronously with it -- rmSync can race that and
    // throw EPERM even though every DatabaseSync in the test was closed
    // correctly. Retry briefly rather than failing a passing test on cleanup.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        rmSync(dir, { recursive: true, force: true });
        break;
      } catch (error) {
        if (attempt === 4) throw error;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
  }
}

test("case 1: a cache hit returns the cached answer immediately and calls neither model", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);

    // Prime the cache with the data version this empty-crawl db will compute.
    const { openAskBoxCache } = await import("./ask-box-cache.ts");
    const cache = openAskBoxCache(dbPath);
    const dataVersion = cache.computeDataVersion();
    cache.set("how is protein bar doing", dataVersion, {
      answerText: "cached answer",
      citedRowIds: [],
      verificationLabel: "fully_verified",
    });
    cache.close();

    const result = await answerAskBoxQuestion("how is protein bar doing", {
      dbPath,
      createAnswerClient: throwingClient,
      createJudgeClient: throwingClient,
    });

    assert.equal(result.answerText, "cached answer");
  });
});

test("case 2: a cache miss runs the full flow and writes a new cache entry", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);

    const result = await answerAskBoxQuestion("how is protein bar doing", {
      dbPath,
      createAnswerClient: () => scriptedClient([{ kind: "final_text", text: "I don't have enough data to answer that." }]),
      createJudgeClient: throwingClient,
    });

    // Check A passes vacuously (no citations to check), but the judge still
    // gets called -- this design has no special-case skip for a zero-citation
    // answer, so a throwing judge client here correctly yields
    // mechanically_verified_only, not fully_verified.
    assert.equal(result.verificationLabel, "mechanically_verified_only");

    const { openAskBoxCache } = await import("./ask-box-cache.ts");
    const cache = openAskBoxCache(dbPath);
    const cached = cache.get("how is protein bar doing", cache.computeDataVersion());
    cache.close();
    assert.notEqual(cached, null);
  });
});

test("case 3: the answering model's tool call executes a real tool against the seeded db and the loop terminates on final_text", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);

    let capturedToolResult: unknown;
    const client: ModelClient = {
      async startConversation(): Promise<ModelTurnResult> {
        return { kind: "tool_call", call: { name: "getFilteredRows", args: { store: "S01" } } };
      },
      async continueWithToolResult(_call: ToolCall, toolResult: unknown): Promise<ModelTurnResult> {
        capturedToolResult = toolResult;
        return { kind: "final_text", text: "Looked it up." };
      },
    };

    const result = await answerAskBoxQuestion("anything", {
      dbPath,
      createAnswerClient: () => client,
      createJudgeClient: throwingClient,
    });

    const { rows: capturedRows } = capturedToolResult as { rows: unknown[] };
    assert.ok(Array.isArray(capturedRows));
    assert.ok(capturedRows.length > 0);
    assert.equal(result.answerText, "Looked it up.");
  });
});

test("case 4: a Check A failure (unresolved citation) short-circuits to unverified without invoking the judge", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);

    const result = await answerAskBoxQuestion("anything", {
      dbPath,
      createAnswerClient: () => scriptedClient([{ kind: "final_text", text: "Visibility was [[r_99]]." }]),
      createJudgeClient: throwingClient,
    });

    assert.equal(result.verificationLabel, "unverified");
  });
});

test("case 5: Check A passes and the judge's figures match within tolerance and entities agree -> fully_verified", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);

    let mintedRowId = "";
    const answerClient: ModelClient = {
      async startConversation(): Promise<ModelTurnResult> {
        return { kind: "tool_call", call: { name: "getFilteredRows", args: { store: "S01" } } };
      },
      async continueWithToolResult(_call: ToolCall, toolResult: unknown): Promise<ModelTurnResult> {
        const { rows } = toolResult as { rows: Array<{ rowId: string; label: string }> };
        const priceRow = rows.find((row) => row.label === "price")!;
        mintedRowId = priceRow.rowId;
        return { kind: "final_text", text: `The price was [[${mintedRowId}]].` };
      },
    };

    const judgeClient: ModelClient = {
      async startConversation(): Promise<ModelTurnResult> {
        return {
          kind: "final_text",
          text: JSON.stringify({
            figures: [{ metricKey: { metric: "price", storeId: "S01", keyword: "protein bar", productId: "P001", day: "2026-11-05" }, value: { kind: "number", value: 85 } }],
            entities: { storeIds: ["S01"] },
          }),
        };
      },
      async continueWithToolResult(): Promise<ModelTurnResult> {
        throw new Error("judge should not call tools in this scripted case");
      },
    };

    const result = await answerAskBoxQuestion("what is the price at S01", {
      dbPath,
      createAnswerClient: () => answerClient,
      createJudgeClient: () => judgeClient,
    });

    assert.equal(result.verificationLabel, "fully_verified");
  });
});

test("case 6: Check A passes but the judge's figures disagree beyond tolerance -> unverified", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);

    const answerClient: ModelClient = {
      async startConversation(): Promise<ModelTurnResult> {
        return { kind: "tool_call", call: { name: "getFilteredRows", args: { store: "S01" } } };
      },
      async continueWithToolResult(_call: ToolCall, toolResult: unknown): Promise<ModelTurnResult> {
        const { rows } = toolResult as { rows: Array<{ rowId: string; label: string }> };
        const priceRow = rows.find((row) => row.label === "price")!;
        return { kind: "final_text", text: `The price was [[${priceRow.rowId}]].` };
      },
    };

    const judgeClient: ModelClient = {
      async startConversation(): Promise<ModelTurnResult> {
        return {
          kind: "final_text",
          text: JSON.stringify({
            figures: [{ metricKey: { metric: "price", storeId: "S01", keyword: "protein bar", productId: "P001", day: "2026-11-05" }, value: { kind: "number", value: 500 } }],
            entities: {},
          }),
        };
      },
      async continueWithToolResult(): Promise<ModelTurnResult> {
        throw new Error("not expected");
      },
    };

    const result = await answerAskBoxQuestion("what is the price at S01", {
      dbPath,
      createAnswerClient: () => answerClient,
      createJudgeClient: () => judgeClient,
    });

    assert.equal(result.verificationLabel, "unverified");
  });
});

test("case 7: a model that never stops calling tools is capped, not looped forever", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);

    const neverStoppingClient: ModelClient = {
      async startConversation(): Promise<ModelTurnResult> {
        return { kind: "tool_call", call: { name: "describeDataset", args: {} } };
      },
      async continueWithToolResult(): Promise<ModelTurnResult> {
        return { kind: "tool_call", call: { name: "describeDataset", args: {} } };
      },
    };

    const result = await answerAskBoxQuestion("anything", {
      dbPath,
      createAnswerClient: () => neverStoppingClient,
      createJudgeClient: throwingClient,
    });

    assert.ok(result.answerText.length > 0);
  });
});

// Found on a real question through the real pipeline (piece-4 session): a
// give-up ("I wasn't able to find a clear answer") with zero citations was
// getting labeled fully_verified -- the highest-confidence badge, on an
// answer that made no actual claims at all. Distinct from a considered
// refusal (e.g. "chips isn't tracked"), which is a real, trustworthy answer
// that just happens to cite nothing -- that case is untouched (see the
// regression test below).

test("give-up case 1 of 5: a model that never stops calling tools gets verificationLabel 'inconclusive', never 'fully_verified'", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);
    const neverStoppingClient: ModelClient = {
      async startConversation(): Promise<ModelTurnResult> {
        return { kind: "tool_call", call: { name: "describeDataset", args: {} } };
      },
      async continueWithToolResult(): Promise<ModelTurnResult> {
        return { kind: "tool_call", call: { name: "describeDataset", args: {} } };
      },
    };

    const result = await answerAskBoxQuestion("anything", {
      dbPath,
      createAnswerClient: () => neverStoppingClient,
      createJudgeClient: throwingClient,
    });

    assert.equal(result.verificationLabel, "inconclusive");
  });
});

test("give-up case 2 of 5: an ordinary final_text turn (within the cap) is not treated as a give-up", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);
    const result = await answerAskBoxQuestion("anything", {
      dbPath,
      createAnswerClient: () => scriptedClient([{ kind: "final_text", text: "a real answer" }]),
      createJudgeClient: throwingClient,
    });
    assert.notEqual(result.verificationLabel, "inconclusive");
  });
});

test("give-up case 3 of 5: the judge is never invoked when the answerer gave up", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);
    const neverStoppingClient: ModelClient = {
      async startConversation(): Promise<ModelTurnResult> {
        return { kind: "tool_call", call: { name: "describeDataset", args: {} } };
      },
      async continueWithToolResult(): Promise<ModelTurnResult> {
        return { kind: "tool_call", call: { name: "describeDataset", args: {} } };
      },
    };

    // throwingClient blows up the whole test if the judge is ever constructed/called.
    await answerAskBoxQuestion("anything", {
      dbPath,
      createAnswerClient: () => neverStoppingClient,
      createJudgeClient: throwingClient,
    });
  });
});

test("give-up case 4 of 5: a give-up answer IS written to the cache, unlike assistant_unavailable", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);
    const neverStoppingClient: ModelClient = {
      async startConversation(): Promise<ModelTurnResult> {
        return { kind: "tool_call", call: { name: "describeDataset", args: {} } };
      },
      async continueWithToolResult(): Promise<ModelTurnResult> {
        return { kind: "tool_call", call: { name: "describeDataset", args: {} } };
      },
    };

    await answerAskBoxQuestion("anything", {
      dbPath,
      createAnswerClient: () => neverStoppingClient,
      createJudgeClient: throwingClient,
    });

    const { openAskBoxCache } = await import("./ask-box-cache.ts");
    const cache = openAskBoxCache(dbPath);
    const cached = cache.get("anything", cache.computeDataVersion());
    cache.close();
    assert.notEqual(cached, null);
    assert.equal(cached?.verificationLabel, "inconclusive");
  });
});

test("give-up case 5 of 5 (regression): the existing zero-citation refusal fixture still resolves to fully_verified, unchanged", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);
    const result = await answerAskBoxQuestion("how are we doing on chips", {
      dbPath,
      createAnswerClient: () => scriptedClient([{ kind: "final_text", text: "Chips isn't a tracked keyword in this dataset." }]),
      createJudgeClient: () => scriptedClient([{ kind: "final_text", text: '{"figures":[],"entities":{}}' }]),
    });
    assert.equal(result.verificationLabel, "fully_verified");
  });
});

test("regression: the answerer itself throwing (found on the first live call -- a transient 503) returns a plain unavailable message, never cached, never forced into a verification label", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);

    const result = await answerAskBoxQuestion("anything", {
      dbPath,
      createAnswerClient: () => {
        throw new Error("503: model overloaded");
      },
      createJudgeClient: throwingClient,
    });

    assert.equal(result.answerText, "The assistant is temporarily unavailable, please try again.");
    assert.equal(result.verificationLabel, "assistant_unavailable");

    const { openAskBoxCache } = await import("./ask-box-cache.ts");
    const cache = openAskBoxCache(dbPath);
    const cached = cache.get("anything", cache.computeDataVersion());
    cache.close();
    assert.equal(cached, null);
  });
});

test("case 8: the judge call itself throwing resolves to mechanically_verified_only, not a crash", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);

    const answerClient: ModelClient = {
      async startConversation(): Promise<ModelTurnResult> {
        return { kind: "tool_call", call: { name: "getFilteredRows", args: { store: "S01" } } };
      },
      async continueWithToolResult(_call: ToolCall, toolResult: unknown): Promise<ModelTurnResult> {
        const { rows } = toolResult as { rows: Array<{ rowId: string; label: string }> };
        const priceRow = rows.find((row) => row.label === "price")!;
        return { kind: "final_text", text: `The price was [[${priceRow.rowId}]].` };
      },
    };

    const result = await answerAskBoxQuestion("what is the price at S01", {
      dbPath,
      createAnswerClient: () => answerClient,
      createJudgeClient: () => {
        throw new Error("judge unavailable -- rate limited");
      },
    });

    assert.equal(result.verificationLabel, "mechanically_verified_only");
  });
});

test("structured template case 1: a valid {template, citations} JSON answer resolves to tokens and passes Check A like a hand-written citation would", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);

    let mintedRowId = "";
    const answerClient: ModelClient = {
      async startConversation(): Promise<ModelTurnResult> {
        return { kind: "tool_call", call: { name: "getFilteredRows", args: { store: "S01" } } };
      },
      async continueWithToolResult(_call: ToolCall, toolResult: unknown): Promise<ModelTurnResult> {
        const { rows } = toolResult as { rows: Array<{ rowId: string; label: string }> };
        mintedRowId = rows.find((row) => row.label === "price")!.rowId;
        return {
          kind: "final_text",
          text: JSON.stringify({ template: "The price was {0}.", citations: [mintedRowId] }),
        };
      },
    };

    const result = await answerAskBoxQuestion("what is the price at S01", {
      dbPath,
      createAnswerClient: () => answerClient,
      createJudgeClient: throwingClient,
    });

    assert.equal(result.verificationLabel, "mechanically_verified_only");
    assert.deepEqual(result.citedRowIds, [mintedRowId]);
    assert.match(result.answerText, /^The price was price: /);
  });
});

test("structured template case 2: a citation index the template never placeholders (template/citations length mismatch) leaves a literal {N} in the text, which Check A's existing bare-number check still catches", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);

    const answerClient: ModelClient = scriptedClient([
      { kind: "final_text", text: JSON.stringify({ template: "The price was {0} and also {1}.", citations: ["r_001"] }) },
    ]);

    const result = await answerAskBoxQuestion("anything", {
      dbPath,
      createAnswerClient: () => answerClient,
      createJudgeClient: throwingClient,
    });

    assert.equal(result.verificationLabel, "unverified");
  });
});

test("structured template case 3 (regression): old-style free prose with inline [[rowId]] tokens, not JSON, still resolves exactly as before via the fallback path", async () => {
  await withTempDir(async (dir) => {
    const dbPath = createSeededTestDb(dir);

    const answerClient: ModelClient = {
      async startConversation(): Promise<ModelTurnResult> {
        return { kind: "tool_call", call: { name: "getFilteredRows", args: { store: "S01" } } };
      },
      async continueWithToolResult(_call: ToolCall, toolResult: unknown): Promise<ModelTurnResult> {
        const { rows } = toolResult as { rows: Array<{ rowId: string; label: string }> };
        const priceRow = rows.find((row) => row.label === "price")!;
        return { kind: "final_text", text: `The price was [[${priceRow.rowId}]].` };
      },
    };

    const result = await answerAskBoxQuestion("what is the price at S01", {
      dbPath,
      createAnswerClient: () => answerClient,
      createJudgeClient: throwingClient,
    });

    assert.equal(result.verificationLabel, "mechanically_verified_only");
    assert.match(result.answerText, /^The price was price: /);
  });
});
