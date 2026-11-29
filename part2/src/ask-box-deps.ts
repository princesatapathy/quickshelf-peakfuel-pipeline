// Production wiring for answerAskBoxQuestion. Gemini stays the primary
// answerer (per the user's revised decision); any Gemini failure falls back
// to Groq's answerer model for that turn, via fallback-answer-client.ts. The
// judge is always Groq's second model, independent regardless of which model
// answered. Two distinct Groq models so the judge is a genuinely different
// model's blind spots, not a second instance of the answerer -- checked
// against Groq's current docs/changelog, not guessed: openai/gpt-oss-120b
// (this project's original judge model, confirmed production-tier,
// tool-use yes) and openai/gpt-oss-20b (same family, different size -- the
// model Groq's own migration guidance currently points newly-deprecating
// traffic toward, so it's a live, supported model, not a guess).
import { createGeminiModelClient } from "./gemini-client.ts";
import { createGroqModelClient } from "./groq-client.ts";
import { createFallbackAnswerClient } from "./fallback-answer-client.ts";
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
    createAnswerClient: () => createFallbackAnswerClient(createGeminiModelClient, () => createGroqModelClient(answererModelId)),
    createJudgeClient: () => createGroqModelClient(judgeModelId),
  };
}
