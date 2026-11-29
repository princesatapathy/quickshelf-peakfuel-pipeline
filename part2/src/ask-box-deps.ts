// Production wiring for answerAskBoxQuestion -- both roles on Groq (not
// Gemini: its free tier caps at 20 req/day, already exhausted during live
// testing; Groq's is ~1000/day). Two distinct models so the judge is a
// genuinely different model's blind spots, not a second instance of the
// answerer. Checked against Groq's current docs/changelog, not guessed:
// openai/gpt-oss-120b (this project's original judge model, confirmed
// production-tier, tool-use yes) and openai/gpt-oss-20b (same family,
// different size -- the model Groq's own migration guidance currently
// points newly-deprecating traffic toward, so it's a live, supported model,
// not a guess). gemini-client.ts stays in the codebase, unused here, since
// it's already correct and could matter again once a paid tier exists.
import { createGroqModelClient } from "./groq-client.ts";
import type { AskBoxDependencies } from "./ask-box.ts";

export const DEFAULT_ANSWERER_MODEL_ID = "openai/gpt-oss-20b";
export const DEFAULT_JUDGE_MODEL_ID = "openai/gpt-oss-120b";

// Pure, exported separately so the env-var/default logic is testable without
// a real GROQ_API_KEY or any network call.
export function resolveAnswererModelId(env: NodeJS.ProcessEnv = process.env): string {
  return env.ASK_BOX_ANSWERER_MODEL ?? DEFAULT_ANSWERER_MODEL_ID;
}

export function resolveJudgeModelId(env: NodeJS.ProcessEnv = process.env): string {
  return env.ASK_BOX_JUDGE_MODEL ?? DEFAULT_JUDGE_MODEL_ID;
}

export function createLiveAskBoxDependencies(dbPath: string): AskBoxDependencies {
  const answererModelId = resolveAnswererModelId();
  const judgeModelId = resolveJudgeModelId();

  return {
    dbPath,
    createAnswerClient: () => createGroqModelClient(answererModelId),
    createJudgeClient: () => createGroqModelClient(judgeModelId),
  };
}
