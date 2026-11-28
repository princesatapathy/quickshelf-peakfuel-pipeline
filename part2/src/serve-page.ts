import { createServer } from "node:http";
import { buildPageViewModel } from "./page-view-model.ts";
import { renderPage } from "./render-page.ts";

const PORT = Number(process.env.PAGE_PORT ?? 8787);
const dbPath = process.env.CAPTURES_DB_PATH;
if (!dbPath) {
  throw new Error("CAPTURES_DB_PATH env var must point at captures.db (see README) -- failing fast rather than guessing a path.");
}

// Re-opens the database and recomputes the report on every request -- this is a once-a-morning
// page over a small SQLite file, not a service worth caching (YAGNI, matches the rest of Part 2).
createServer((req, res) => {
  if (req.url !== "/") {
    res.writeHead(404).end("not found");
    return;
  }
  try {
    const html = renderPage(buildPageViewModel(dbPath));
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
  } catch (error) {
    res.writeHead(500, { "content-type": "text/plain" }).end(String(error));
  }
}).listen(PORT, () => {
  console.log(`Peakfuel page: http://127.0.0.1:${PORT}/ (reading ${dbPath})`);
});
