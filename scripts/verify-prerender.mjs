#!/usr/bin/env node
/**
 * Checks a built dist/ (npm run build) in a real browser, offline:
 *   - prerendered pages show their content with JavaScript disabled
 *   - with JavaScript, hydration produces no React errors or warnings
 *   - the client-only app routes (served from spa.html) still render
 *   - client-side navigation (prerendered page → lazy app page) works
 *   - unknown paths answer 404
 *
 * Starts scripts/serve-dist.mjs itself. Every request that does not go to the
 * local server (Supabase, Stripe, fonts …) is aborted, so nothing leaves the
 * machine; the app must still render its shell.
 *
 *   node scripts/verify-prerender.mjs            (uses dist/)
 *   PRERENDER_PATHS="/,/agb" node scripts/verify-prerender.mjs
 *   PW_CHROMIUM=/path/to/chrome node scripts/verify-prerender.mjs
 *
 * Exit code 0 = all checks passed.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, devices } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.VERIFY_PORT ?? 4317);
const BASE = `http://127.0.0.1:${PORT}`;
const PRERENDERED = (process.env.PRERENDER_PATHS ?? "/,/agb,/datenschutz,/impressum").split(",");
const APP_ROUTES = (process.env.APP_PATHS ?? "/suche,/fahrt-erstellen,/auth,/dashboard,/konto,/fahrt/00000000-0000-0000-0000-000000000000").split(",");

const failures = [];
const check = (ok, msg) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${msg}`);
  if (!ok) failures.push(msg);
};

// Hydration problems: React dev warnings, and the production (minified) errors
// #418 (text/element mismatch), #423 (recovered by client render), #425 (text mismatch).
const HYDRATION_RE = /hydrat|did not match|server HTML|server rendered|Minified React error #(418|419|421|422|423|425)/i;
// Expected noise offline: aborted requests to Supabase etc. Plus React Router's
// dev-only future-flag notices (only in a development build, pre-existing).
const NETWORK_NOISE_RE = /Failed to load resource|net::ERR_|Failed to fetch|TypeError: Load failed|AuthRetryableFetchError|fetch failed|React Router Future Flag Warning/i;

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`${BASE}/`);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error("serve-dist did not start");
}

async function newContext(browser, opts = {}) {
  const context = await browser.newContext({ ...devices["iPhone 13"], ...opts });
  await context.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === "127.0.0.1" || u.hostname === "localhost") return route.continue();
    return route.abort();
  });
  return context;
}

function collectConsole(page) {
  const messages = [];
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") messages.push(`${m.type()}: ${m.text()}`);
  });
  page.on("pageerror", (e) => messages.push(`pageerror: ${e.message}`));
  return messages;
}

async function main() {
  const server = spawn(process.execPath, [path.join(root, "scripts/serve-dist.mjs"), String(PORT)], {
    stdio: "ignore",
  });
  try {
    await waitForServer();
    // PW_CHROMIUM: explicit browser binary when the bundled Playwright build
    // does not match the installed browsers (e.g. sandboxes with /opt/pw-browsers).
    const executablePath = process.env.PW_CHROMIUM || undefined;
    const browser = await chromium.launch(executablePath ? { executablePath } : {});

    // 1. HTTP status of an unknown path
    const r404 = await fetch(`${BASE}/gibts-nicht-xyz`);
    check(r404.status === 404, `/gibts-nicht-xyz → ${r404.status} (want 404)`);
    const r404body = await r404.text();
    check(/noindex/.test(r404body), "404.html carries robots noindex");
    for (const p of PRERENDERED) {
      const r = await fetch(`${BASE}${p}`);
      const html = await r.text();
      check(r.status === 200 && html.includes('data-prerendered="true"'), `${p} → ${r.status}, prerendered HTML`);
      check(!r.headers.get("x-robots-tag"), `${p} has no X-Robots-Tag`);
    }
    for (const p of APP_ROUTES) {
      const r = await fetch(`${BASE}${p}`);
      check(r.status === 200 && r.headers.get("x-robots-tag") === "noindex", `${p} → ${r.status}, X-Robots-Tag ${r.headers.get("x-robots-tag")}`);
    }

    // 2. JavaScript disabled: content is there and visible
    {
      const context = await newContext(browser, { javaScriptEnabled: false });
      const page = await context.newPage();
      for (const p of PRERENDERED) {
        await page.goto(`${BASE}${p}`);
        const h1 = page.locator("h1").first();
        const visible = await h1.isVisible();
        const opacity = visible ? await h1.evaluate((el) => {
          let o = 1;
          for (let n = el; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
          return o;
        }) : 0;
        const text = (await h1.textContent())?.trim();
        check(visible && opacity > 0.99, `no-JS ${p}: <h1> visible ("${text}")`);
      }
      await page.goto(`${BASE}/`);
      const faqAnswers = await page.locator("details p").count();
      check(faqAnswers > 0, `no-JS /: ${faqAnswers} FAQ answers in the HTML`);
      await context.close();
    }

    // 3. JavaScript enabled: hydration without errors (light and dark scheme)
    for (const colorScheme of ["light", "dark"]) {
      const context = await newContext(browser, { colorScheme });
      for (const p of PRERENDERED) {
        const page = await context.newPage();
        const messages = collectConsole(page);
        await page.goto(`${BASE}${p}`, { waitUntil: "load" });
        await page.waitForTimeout(1200);
        const hydrationIssues = messages.filter((m) => HYDRATION_RE.test(m));
        const other = messages.filter((m) => !HYDRATION_RE.test(m) && !NETWORK_NOISE_RE.test(m));
        check(hydrationIssues.length === 0, `JS ${colorScheme} ${p}: no hydration errors${hydrationIssues.length ? `\n      ${hydrationIssues.join("\n      ")}` : ""}`);
        check(other.length === 0, `JS ${colorScheme} ${p}: no other console errors/warnings${other.length ? `\n      ${other.join("\n      ")}` : ""}`);
        await page.close();
      }
      await context.close();
    }

    // 4. App routes (spa.html, createRoot) render their shell
    {
      const context = await newContext(browser);
      for (const p of APP_ROUTES) {
        const page = await context.newPage();
        const messages = collectConsole(page);
        await page.goto(`${BASE}${p}`, { waitUntil: "load" });
        await page.waitForTimeout(1500);
        const prerendered = await page.locator("#root[data-prerendered]").count();
        const hasNav = await page.locator("nav").count();
        const textLen = (await page.locator("#root").innerText()).trim().length;
        const errors = messages.filter((m) => m.startsWith("pageerror"));
        check(prerendered === 0 && hasNav > 0 && textLen > 20, `SPA ${p}: renders (nav ${hasNav}, ${textLen} chars)`);
        check(errors.length === 0, `SPA ${p}: no uncaught errors${errors.length ? `\n      ${errors.join("\n      ")}` : ""}`);
        await page.close();
      }

      // 5. Client-side navigation from a hydrated page
      const page = await context.newPage();
      const messages = collectConsole(page);
      await page.goto(`${BASE}/`, { waitUntil: "load" });
      await page.waitForTimeout(800);
      await page.locator('footer a[href="/impressum"]').click();
      await page.waitForURL(`${BASE}/impressum`);
      check((await page.locator("h1").first().textContent())?.includes("Impressum"), "client nav / → /impressum");
      await page.locator('a[href="/"]').first().click();
      await page.waitForURL(`${BASE}/`);
      await page.locator('a[href="/fahrt-erstellen"]').first().click();
      await page.waitForURL(`${BASE}/fahrt-erstellen`);
      await page.waitForTimeout(1000);
      const textLen = (await page.locator("#root").innerText()).trim().length;
      check(textLen > 20, `client nav / → /fahrt-erstellen (lazy chunk) renders (${textLen} chars)`);
      const errors = messages.filter((m) => m.startsWith("pageerror") || HYDRATION_RE.test(m));
      check(errors.length === 0, `client navigation: no errors${errors.length ? `\n      ${errors.join("\n      ")}` : ""}`);
      await context.close();
    }

    await browser.close();
  } finally {
    server.kill();
  }

  if (failures.length) {
    console.error(`\n${failures.length} check(s) failed`);
    process.exit(1);
  }
  console.log("\nall checks passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
