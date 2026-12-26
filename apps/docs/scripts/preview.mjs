import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { basePath } from "./base-path.mjs";

const root = resolve("out");
const port = Number(process.env.PORT || 4360);
const types = {
  ".css": "text/css",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, "http://127.0.0.1");
    if (!pathname.startsWith(basePath + "/")) throw new Error();
    const path = decodeURIComponent(pathname.slice(basePath.length + 1));
    const file = resolve(root, path, pathname.endsWith("/") ? "index.html" : "");
    if (!file.startsWith(root + sep)) throw new Error();
    const data = await readFile(file);
    res.writeHead(200, { "Content-Type": types[extname(file)] ?? "text/plain" });
    res.end(data);
  } catch {
    res.writeHead(404).end("Not found");
  }
}).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}${basePath}/`));
