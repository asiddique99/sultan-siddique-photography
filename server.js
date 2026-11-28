// Node server for hosting outside Vercel (e.g. Hostinger Web Apps).
// Serves the static pages with clean URLs and the same cache headers as vercel.json,
// and runs the functions in api/ unchanged (they use the standard Request/Response API).
// Start with: npm start   (listens on $PORT, default 3000)
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

const API = {
  "/api/shop": "api/shop.js",
  "/api/studio": "api/studio.js",
  "/api/stripe-webhook": "api/stripe-webhook.js",
};
const PUBLIC_DIRS = ["css/", "js/", "img/"];
const PUBLIC_FILES = new Set(["robots.txt", "favicon.ico"]);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

// Same rules as the "headers" section of vercel.json.
function extraHeaders(p) {
  const h = {};
  if (p.startsWith("/img/")) h["cache-control"] = "public, max-age=31536000, immutable";
  if (p.startsWith("/css/") || p.startsWith("/js/")) h["cache-control"] = "public, max-age=0, must-revalidate";
  if (p.startsWith("/studio")) {
    h["x-robots-tag"] = "noindex, nofollow";
    h["cache-control"] = "no-store";
  }
  if (p.startsWith("/api/")) h["x-robots-tag"] = "noindex";
  return h;
}

const modules = {};
async function loadApi(file) {
  if (!modules[file]) modules[file] = import(pathToFileURL(path.join(ROOT, file)).href);
  return modules[file];
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function sendResponse(res, response, extra) {
  const headers = {};
  response.headers.forEach((v, k) => {
    if (k !== "set-cookie") headers[k] = v;
  });
  const cookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
  if (cookies.length) headers["set-cookie"] = cookies;
  // The function's own headers win; the vercel.json-style headers only fill gaps.
  for (const [k, v] of Object.entries(extra)) if (!(k in headers)) headers[k] = v;
  res.writeHead(response.status, headers);
  if (response.body) {
    for await (const chunk of response.body) res.write(chunk);
  }
  res.end();
}

async function handleApi(req, res, pathname, file) {
  const mod = await loadApi(file);
  const fn = mod[req.method] || (req.method === "HEAD" ? mod.GET : null);
  if (!fn) {
    res.writeHead(405, { allow: Object.keys(mod).filter((k) => /^[A-Z]+$/.test(k)).join(", ") });
    return res.end();
  }
  const proto = req.headers["x-forwarded-proto"] || "http";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost";
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
    else if (v != null) headers.set(k, v);
  }
  const hasBody = !["GET", "HEAD"].includes(req.method);
  const request = new Request(`${proto}://${host}${req.url}`, {
    method: req.method,
    headers,
    body: hasBody ? await readBody(req) : undefined,
  });
  let response;
  try {
    response = await fn(request);
  } catch (e) {
    console.error(`[${pathname}]`, e);
    response = new Response(JSON.stringify({ error: "Server error" }), {
      status: 500,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }
  await sendResponse(res, response, extraHeaders(pathname));
}

async function fileIfExists(rel) {
  const full = path.join(ROOT, rel);
  if (!full.startsWith(ROOT + path.sep)) return null;
  try {
    const s = await stat(full);
    return s.isFile() ? full : null;
  } catch {
    return null;
  }
}

async function handleStatic(req, res, pathname) {
  // cleanUrls: /page.html -> 308 /page, and /index -> /
  if (pathname.endsWith(".html")) {
    let clean = pathname.slice(0, -5);
    if (clean === "/index") clean = "/";
    const q = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
    res.writeHead(308, { location: clean + q });
    return res.end();
  }
  let rel = pathname.replace(/^\/+/, "");
  let full = null;
  if (rel === "") full = await fileIfExists("index.html");
  else if (!rel.includes("/") && !rel.includes(".")) full = await fileIfExists(rel + ".html");
  else if (PUBLIC_FILES.has(rel) || PUBLIC_DIRS.some((d) => rel.startsWith(d))) full = await fileIfExists(rel);
  if (!full) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    return res.end("Not found");
  }
  const body = await readFile(full);
  const type = TYPES[path.extname(full).toLowerCase()] || "application/octet-stream";
  const headers = { "content-type": type, "content-length": body.length, ...extraHeaders(pathname) };
  if (type.startsWith("text/html") && !headers["cache-control"]) headers["cache-control"] = "public, max-age=0, must-revalidate";
  res.writeHead(200, headers);
  res.end(req.method === "HEAD" ? undefined : body);
}

const server = http.createServer(async (req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
  } catch {
    res.writeHead(400);
    return res.end();
  }
  try {
    const apiPath = pathname.replace(/\/+$/, "");
    if (API[apiPath]) return await handleApi(req, res, apiPath, API[apiPath]);
    if (pathname.startsWith("/api/")) {
      res.writeHead(404, { "content-type": "application/json" });
      return res.end('{"error":"Not found"}');
    }
    if (!["GET", "HEAD"].includes(req.method)) {
      res.writeHead(405);
      return res.end();
    }
    await handleStatic(req, res, pathname);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

server.listen(PORT, () => console.log(`Sultan Siddique Photography listening on port ${PORT}`));
