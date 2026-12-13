#!/usr/bin/env node
/**
 * Build-time prerender (tech-plan option A). Runs after
 *   vite build                                              → dist/ (client)
 *   vite build --ssr src/entry-server.tsx --outDir dist-ssr → dist-ssr/entry-server.js
 *
 * What it does:
 *   1. Reads dist/index.html (the client template with hashed assets).
 *   2. Writes dist/spa.html: the untouched client shell for the app routes
 *      (/suche, /dashboard, …), default head + robots noindex, empty #root
 *      and a <noscript> notice with links to the prerendered pages.
 *   3. Imports the SSR bundle and asks it for the page list
 *      (getPrerenderEntries()). For each entry it renders the page with
 *      render(path, entry) and writes dist/<entry.outFile> with the entry's
 *      head tags between <!--app-head:start--> and <!--app-head:end--> and the
 *      markup in <div id="root" data-prerendered="true" data-path="/…">
 *      (main.tsx hydrates those at their own path, everything else gets
 *      createRoot; src/hydration.ts).
 *   4. Optional hook: if the SSR bundle exports getStaticFiles(entries), every
 *      { file, content } it returns is written to dist/ (sitemap.xml,
 *      robots.txt, llms.txt, …).
 *   5. Validates the output and exits non-zero on any problem.
 *   6. Removes dist-ssr/ (set KEEP_SSR=1 to keep it for debugging).
 *
 * No network access: everything comes from the repo and the two builds.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(root, "dist");
const ssrDir = path.join(root, "dist-ssr");

const HEAD_START = "<!--app-head:start-->";
const HEAD_END = "<!--app-head:end-->";
const ROOT_PLACEHOLDER = '<div id="root"><!--app-html--></div>';
const NOINDEX = '<meta name="robots" content="noindex" />';

/**
 * Shown on the client-only app pages (/suche, /auth, …) when JavaScript is off.
 * Inline styles: Tailwind only generates classes it finds in src/, and the
 * CSP allows style attributes (vercel.json). Links lead to prerendered pages,
 * which work without JavaScript.
 */
const SPA_NOSCRIPT = `<noscript><div style="max-width:36rem;margin:0 auto;padding:4rem 1.25rem;line-height:1.55">
      <h1 style="font-size:1.5rem;font-weight:800;margin:0 0 0.75rem">Diese Seite braucht JavaScript</h1>
      <p style="margin:0 0 1rem">Suche, Buchung und dein Konto laufen bei TaxiTeilen im Browser. Aktiviere JavaScript, um diese Seite zu nutzen.</p>
      <p style="margin:0 0 0.5rem">Strecken, Festpreise und Antworten findest du auch ohne JavaScript:</p>
      <ul style="margin:0;padding-left:1.25rem;list-style:disc">
        <li><a href="/" style="text-decoration:underline">Startseite</a></li>
        <li><a href="/flughafen" style="text-decoration:underline">Flughäfen und Strecken</a></li>
        <li><a href="/so-funktionierts" style="text-decoration:underline">So funktioniert's</a></li>
        <li><a href="/faq" style="text-decoration:underline">Häufige Fragen</a></li>
      </ul>
    </div></noscript>`;

const errors = [];
const fail = (msg) => errors.push(msg);

function headRegion(template) {
  const start = template.indexOf(HEAD_START);
  const end = template.indexOf(HEAD_END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`dist/index.html: head markers ${HEAD_START} … ${HEAD_END} not found`);
  }
  return { start, end: end + HEAD_END.length, inner: template.slice(start + HEAD_START.length, end) };
}

/** Replace the head region with `headHtml` and the root placeholder with `rootHtml`. */
function fillTemplate(template, headHtml, rootHtml) {
  const { start, end } = headRegion(template);
  const withHead = template.slice(0, start) + headHtml + template.slice(end);
  if (!withHead.includes(ROOT_PLACEHOLDER)) throw new Error(`dist/index.html: ${ROOT_PLACEHOLDER} not found`);
  return withHead.replace(ROOT_PLACEHOLDER, () => rootHtml);
}

function stripHtmlComments(html) {
  return html.replace(/<!--(?!\$|\/\$)[\s\S]*?-->/g, "");
}

async function writeDist(relFile, content) {
  const target = path.join(distDir, relFile);
  if (!target.startsWith(distDir + path.sep)) throw new Error(`Refusing to write outside dist/: ${relFile}`);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
}

function validatePage(entry, file, headHtml, bodyHtml) {
  const where = `${file} (${entry.path})`;
  const titles = headHtml.match(/<title>/g)?.length ?? 0;
  if (titles !== 1) fail(`${where}: expected exactly one <title> in head, found ${titles}`);
  if (!/<meta name="description" content="[^"]+"/.test(headHtml)) fail(`${where}: missing meta description`);
  const noindex = /<meta name="robots" content="[^"]*noindex/.test(headHtml);
  if (entry.indexable && noindex) fail(`${where}: indexable entry carries robots noindex`);
  if (!entry.indexable && !noindex) fail(`${where}: non-indexable entry lacks robots noindex`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(headHtml + bodyHtml)) fail(`${where}: control character (e.g. NUL) in output`);
  const h1 = bodyHtml.match(/<h1[\s>]/g)?.length ?? 0;
  if (h1 !== 1) fail(`${where}: expected exactly one <h1>, found ${h1}`);
  if (/style="[^"]*opacity:\s*0(?![.\d])/.test(bodyHtml)) {
    fail(`${where}: content rendered with opacity:0 (framer-motion initial state?); it would be invisible without JS`);
  }
  for (const m of headHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try {
      JSON.parse(m[1]);
    } catch (e) {
      fail(`${where}: JSON-LD does not parse: ${e.message}`);
    }
  }
  const canonical = headHtml.match(/<link rel="canonical" href="([^"]+)"/);
  if (canonical && !/^https:\/\//.test(canonical[1])) fail(`${where}: canonical is not absolute: ${canonical[1]}`);
}

/**
 * A Vercel production build must name its public origin explicitly. Without
 * VITE_SITE_URL, src/config/site.ts falls back to https://taxi-teilen.de, and
 * until that domain points to Vercel (docs/go-live.md Phase 5) every
 * canonical, og:url and the sitemap would point to the old Lovable v1 site.
 * The value comes from the environment or from the committed .env.production
 * (read the same way Vite reads it for the build).
 */
async function checkSiteUrl() {
  const { loadEnv } = await import("vite");
  const fromFiles = loadEnv("production", root, "VITE_").VITE_SITE_URL;
  const siteUrl = process.env.VITE_SITE_URL || fromFiles;
  if (process.env.VERCEL_ENV === "production" && !siteUrl) {
    throw new Error(
      "VITE_SITE_URL is not set for this Vercel production build. Set it in .env.production: " +
        "https://taxiteilen.vercel.app while taxi-teilen.de still points to Lovable, https://taxi-teilen.de after the DNS move " +
        "(docs/go-live.md Phase 4.4 and 5).",
    );
  }
  console.log(`prerender: site origin ${siteUrl || "https://taxi-teilen.de (default)"}`);
}

async function main() {
  await checkSiteUrl();
  const templatePath = path.join(distDir, "index.html");
  const ssrEntry = path.join(ssrDir, "entry-server.js");
  if (!existsSync(templatePath)) throw new Error("dist/index.html missing: run `vite build` first");
  if (!existsSync(ssrEntry)) throw new Error("dist-ssr/entry-server.js missing: run `vite build --ssr src/entry-server.tsx --outDir dist-ssr` first");

  const template = await readFile(templatePath, "utf8");
  const defaultHead = headRegion(template).inner.trim();
  const ssr = await import(pathToFileURL(ssrEntry).href);
  if (typeof ssr.render !== "function" || typeof ssr.getPrerenderEntries !== "function") {
    throw new Error("dist-ssr/entry-server.js must export render() and getPrerenderEntries()");
  }

  // 1. SPA shell for the client-only app routes (rewritten to /spa by vercel.json),
  //    with a <noscript> notice: these pages are rendered in the browser only.
  const spaHead = `${stripHtmlComments(defaultHead).trim()}\n    ${NOINDEX}`;
  await writeDist("spa.html", fillTemplate(template, spaHead, `<div id="root"></div>${SPA_NOSCRIPT}`));

  // 2. Prerendered pages.
  const entries = ssr.getPrerenderEntries();
  const seenPaths = new Set();
  const seenFiles = new Set();
  for (const entry of entries) {
    if (seenPaths.has(entry.path)) fail(`duplicate path ${entry.path}`);
    if (seenFiles.has(entry.outFile)) fail(`duplicate outFile ${entry.outFile}`);
    seenPaths.add(entry.path);
    seenFiles.add(entry.outFile);
    if (entry.outFile === "spa.html") fail(`${entry.path}: outFile spa.html is reserved`);
    if (!/^\/([a-z0-9-]+(\/[a-z0-9-]+)*)?$/.test(entry.path) && entry.path !== ssr.NOT_FOUND_PATH) {
      fail(`${entry.path}: paths must be lowercase [a-z0-9-/] without trailing slash`);
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));

  const started = Date.now();
  for (const entry of entries) {
    const { html, head } = await ssr.render(entry.path, entry);
    const headHtml = head && head.trim() ? head : `${stripHtmlComments(defaultHead).trim()}`;
    validatePage(entry, entry.outFile, headHtml, html);
    // data-path: the path this markup was rendered for; main.tsx hydrates only there (src/hydration.ts).
    const page = fillTemplate(template, headHtml, `<div id="root" data-prerendered="true" data-path="${entry.path}">${html}</div>`);
    await writeDist(entry.outFile, page);
  }

  // 3. Optional generated files (sitemap.xml, robots.txt, llms.txt, …).
  let extra = 0;
  if (typeof ssr.getStaticFiles === "function") {
    const files = await ssr.getStaticFiles(entries);
    for (const { file, content } of files ?? []) {
      if (seenFiles.has(file) || file === "spa.html") fail(`getStaticFiles: ${file} collides with a prerendered page`);
      await writeDist(file, content);
      extra++;
    }
  }

  if (errors.length) throw new Error(errors.join("\n"));
  if (!process.env.KEEP_SSR) await rm(ssrDir, { recursive: true, force: true });

  console.log(
    `prerender: ${entries.length} pages + spa.html${extra ? ` + ${extra} files` : ""} in ${Date.now() - started} ms`,
  );
  for (const e of entries) console.log(`  ${e.indexable ? "index  " : "noindex"} ${e.path} → dist/${e.outFile}`);
}

main().catch((err) => {
  console.error(`prerender failed:\n${err?.stack ?? err}`);
  process.exit(1);
});
