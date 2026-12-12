import { describe, expect, it } from "vitest";

// Runs in the shared jsdom environment (src/test/setup.ts needs window), so it
// checks the server render output, not the absence of browser globals; the
// latter is covered by `npm run build`, whose prerender step imports the app
// in plain Node. Needs VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY (.env).
const hasEnv = Boolean(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY);

describe.skipIf(!hasEnv)("entry-server (SSR)", () => {
  it("renders every prerender entry visibly (no opacity:0, one h1)", async () => {
    const { render, getPrerenderEntries } = await import("@/entry-server");
    for (const entry of getPrerenderEntries()) {
      const { html, head } = await render(entry.path, entry);
      expect(head).toBe(entry.head);
      expect(html.match(/<h1[\s>]/g)?.length, entry.path).toBe(1);
      expect(html, entry.path).not.toMatch(/opacity:\s*0(?![.\d])/);
    }
    // The first import transforms the whole app (all routes are eager); in a
    // full parallel run that alone came close to the 5 s default.
  }, 20_000);

  it("never leaves NUL bytes from React's stream buffer in the HTML", async () => {
    const { renderApp } = await import("@/entry-server");
    // These pages put a multibyte character ("ö", "→") at a 2 KB buffer edge.
    for (const p of ["/flughafen/hamburg/kiel", "/flughafen/duesseldorf", "/flughafen/duesseldorf/duisburg"]) {
      const html = await renderApp(p);
      expect(html.includes(String.fromCharCode(0)), p).toBe(false);
    }
  });

  it("puts the home FAQ answers into the HTML", async () => {
    const { renderApp } = await import("@/entry-server");
    const html = await renderApp("/");
    expect(html).toContain("<details");
    expect(html).toContain("Bis 24 Stunden vor der Abfahrt kostenlos");
  });
});
