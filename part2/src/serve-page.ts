import { createServer } from "node:http";
import { buildPageViewModel } from "./page-view-model.ts";
import { renderPage } from "./render-page.ts";
import { answerAskBoxQuestion } from "./ask-box.ts";
import { createGeminiModelClient } from "./gemini-client.ts";
import { createGroqModelClient } from "./groq-client.ts";

const PORT = Number(process.env.PAGE_PORT ?? 8787);
const dbPath = process.env.CAPTURES_DB_PATH;
if (!dbPath) {
  throw new Error("CAPTURES_DB_PATH env var must point at captures.db (see README) -- failing fast rather than guessing a path.");
}

function readJsonBody(req: import("node:http").IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      try {
        resolve(body.length > 0 ? JSON.parse(body) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

// Re-opens the database and recomputes the report on every request -- this is a once-a-morning
// page over a small SQLite file, not a service worth caching (YAGNI, matches the rest of Part 2).
createServer((req, res) => {
  if (req.method === "GET" && req.url === "/") {
    try {
      const html = renderPage(buildPageViewModel(dbPath));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
    } catch (error) {
      res.writeHead(500, { "content-type": "text/plain" }).end(String(error));
    }
    return;
  }

  if (req.method === "POST" && req.url === "/ask") {
    readJsonBody(req)
      .then(async (body) => {
        const question = typeof (body as { question?: unknown }).question === "string" ? (body as { question: string }).question.trim() : "";
        if (question.length === 0) {
          res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "question is required" }));
          return;
        }
        const answer = await answerAskBoxQuestion(question, {
          dbPath,
          createAnswerClient: createGeminiModelClient,
          createJudgeClient: createGroqModelClient,
        });
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
      })
      .catch((error) => {
        res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: String(error) }));
      });
    return;
  }

  res.writeHead(404).end("not found");
}).listen(PORT, () => {
  console.log(`Peakfuel page: http://127.0.0.1:${PORT}/ (reading ${dbPath})`);
});
