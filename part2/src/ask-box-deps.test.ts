import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_ANSWERER_MODEL_ID,
  DEFAULT_JUDGE_MODEL_ID,
  resolveAnswererModelId,
  resolveJudgeModelId,
} from "./ask-box-deps.ts";

test("resolveAnswererModelId falls back to the hardcoded default when ASK_BOX_ANSWERER_MODEL isn't set", () => {
  assert.equal(resolveAnswererModelId({}), DEFAULT_ANSWERER_MODEL_ID);
});

test("resolveAnswererModelId uses ASK_BOX_ANSWERER_MODEL when set", () => {
  assert.equal(resolveAnswererModelId({ ASK_BOX_ANSWERER_MODEL: "some-other-model" }), "some-other-model");
});

test("resolveJudgeModelId falls back to the hardcoded default when ASK_BOX_JUDGE_MODEL isn't set", () => {
  assert.equal(resolveJudgeModelId({}), DEFAULT_JUDGE_MODEL_ID);
});

test("resolveJudgeModelId uses ASK_BOX_JUDGE_MODEL when set", () => {
  assert.equal(resolveJudgeModelId({ ASK_BOX_JUDGE_MODEL: "some-other-model" }), "some-other-model");
});

test("the answerer and judge default to two distinct models, not the same model twice", () => {
  assert.notEqual(DEFAULT_ANSWERER_MODEL_ID, DEFAULT_JUDGE_MODEL_ID);
});
