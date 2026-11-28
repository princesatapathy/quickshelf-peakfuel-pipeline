import { createServer } from "node:http";
import { openTierBStore } from "./tier-b-store.ts";
import { buildPageViewModel } from "./page-view-model.ts";
import { renderPage } from "./render-page.ts";

const PORT = Number(process.env.PAGE_PORT ?? 8787);
const dbPath = process.env.CAPTURES_DB_PATH;
if (!dbPath) {
  throw new Error("CAPTURES_DB_PATH env var must point at captures.db (see README) -- failing fast rather than guessing a path.");
}

const tierBStore = openTierBStore(dbPath);

createServer((req, res) => {
  if (req.url !== "/") {
    res.writeHead(404).end("not found");
    return;
  }
  try {
    const html = renderPage(buildPageViewModel(tierBStore));
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
  } catch (error) {
    res.writeHead(500, { "content-type": "text/plain" }).end(String(error));
  }
}).listen(PORT, () => {
  console.log(`Peakfuel page: http://127.0.0.1:${PORT}/ (reading ${dbPath})`);
});
