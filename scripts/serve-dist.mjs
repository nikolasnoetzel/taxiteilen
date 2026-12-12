#!/usr/bin/env node
/**
 * Local static server for dist/ that follows the vercel.json semantics we rely
 * on, so the prerendered build can be tested without deploying:
 *
 *   - trailingSlash: false  → "/agb/" 308 → "/agb"
 *   - cleanUrls: true       → "/agb.html" 308 → "/agb", "/agb" serves agb.html,
 *                             "/index.html" 308 → "/"
 *   - filesystem first, then the explicit rewrites from vercel.json
 *     (e.g. /suche → /spa → spa.html)
 *   - anything else         → 404.html with status 404
 *   - headers from vercel.json (all matching rules are applied, in order)
 *
 * Usage: node scripts/serve-dist.mjs [port]   (default 4173, or $PORT)
 * Not a production server. No dependencies.
 */
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(root, process.env.DIST_DIR ?? "dist");
const config = JSON.parse(readFileSync(path.join(root, "vercel.json"), "utf8"));
const port = Number(process.argv[2] ?? process.env.PORT ?? 4173);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

/** Vercel source pattern (path-to-regexp style with regex groups) → RegExp. */
function sourceToRegExp(source) {
  const pattern = source
    .replace(/:(\w+)\*/g, "(?<$1>.*)")
    .replace(/:(\w+)\+/g, "(?<$1>.+)")
    .replace(/:(\w+)/g, "(?<$1>[^/]+)");
  return new RegExp(`^${pattern}$`);
}

const rewrites = (config.rewrites ?? []).map((r) => ({ re: sourceToRegExp(r.source), destination: r.destination }));
const headerRules = (config.headers ?? []).map((h) => ({ re: sourceToRegExp(h.source), headers: h.headers }));
const redirects = (config.redirects ?? []).filter((r) => !r.has).map((r) => ({ re: sourceToRegExp(r.source), ...r }));

function fileFor(urlPath) {
  const safe = path.normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, "");
  const candidates = [];
  if (safe === "/" || safe === "") candidates.push("index.html");
  else {
    candidates.push(safe);
    if (config.cleanUrls) candidates.push(`${safe}.html`, path.join(safe, "index.html"));
  }
  for (const c of candidates) {
    const abs = path.join(distDir, c);
    if (!abs.startsWith(distDir)) continue;
    if (existsSync(abs) && statSync(abs).isFile()) return abs;
  }
  return null;
}

function send(res, status, file, reqPath, extraHeaders = {}) {
  const headers = { "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream", ...extraHeaders };
  for (const rule of headerRules) {
    if (rule.re.test(reqPath)) for (const { key, value } of rule.headers) headers[key] = value;
  }
  res.writeHead(status, headers);
  createReadStream(file).pipe(res);
}

function redirect(res, location) {
  res.writeHead(308, { Location: location });
  res.end();
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  const p = url.pathname;
  const qs = url.search;

  if (config.trailingSlash === false && p.length > 1 && p.endsWith("/")) return redirect(res, p.replace(/\/+$/, "") + qs);
  if (config.cleanUrls && p.endsWith(".html")) {
    const clean = p.replace(/\.html$/, "").replace(/\/index$/, "") || "/";
    return redirect(res, clean + qs);
  }
  for (const r of redirects) {
    const m = r.re.exec(p);
    if (m) {
      let dest = r.destination;
      for (const [k, v] of Object.entries(m.groups ?? {})) dest = dest.replace(`:${k}*`, v).replace(`:${k}`, v);
      res.writeHead(r.permanent === false ? 307 : 308, { Location: dest });
      return res.end();
    }
  }

  // 1. Filesystem first
  const direct = fileFor(p);
  if (direct) return send(res, 200, direct, p);

  // 2. Rewrites
  for (const r of rewrites) {
    if (r.re.test(p)) {
      const target = fileFor(r.destination);
      if (target) return send(res, 200, target, p);
    }
  }

  // 3. 404.html with status 404
  const notFound = path.join(distDir, "404.html");
  if (existsSync(notFound)) return send(res, 404, notFound, p);
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
});

server.listen(port, () => {
  console.log(`serve-dist: http://localhost:${port} (${path.relative(root, distDir)}/, vercel.json semantics)`);
});
