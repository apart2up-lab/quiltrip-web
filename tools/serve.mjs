// 手元で試すための簡単なサーバー。node tools/serve.mjs [ポート] → http://localhost:8080/
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png",
  ".ttf": "font/ttf", ".bin": "application/octet-stream", ".txt": "text/plain; charset=utf-8",
};
const port = Number(process.argv[2] ?? 8080);

createServer(async (req, res) => {
  const parts = decodeURIComponent(new URL(req.url, "http://x").pathname).split("/").filter(Boolean);
  if (parts.some((s) => s === ".." || s.includes("\\"))) { res.writeHead(403).end(); return; }
  if (!parts.length || req.url.endsWith("/")) parts.push("index.html");
  const file = join(root, ...parts);
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}/`));
