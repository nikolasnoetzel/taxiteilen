import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_ROUTE_PATHS } from "@/AppRoutes";
import { getPrerenderEntries, NOT_FOUND_PATH, pathToOutFile } from "@/prerender/entries";

const vercel = JSON.parse(readFileSync(path.resolve(__dirname, "../../vercel.json"), "utf8")) as {
  rewrites: { source: string; destination: string }[];
  buildCommand: string;
  cleanUrls: boolean;
  headers: { source: string; headers: { key: string; value: string }[] }[];
};

/** Same conversion as scripts/serve-dist.mjs. */
function sourceToRegExp(source: string): RegExp {
  return new RegExp(
    `^${source.replace(/:(\w+)\*/g, "(.*)").replace(/:(\w+)\+/g, "(.+)").replace(/:(\w+)/g, "([^/]+)")}$`,
  );
}
const concrete = (p: string) => p.replace(/:(\w+)/g, "x123");
const rewrittenToSpa = (p: string) =>
  vercel.rewrites.some((r) => r.destination === "/spa" && sourceToRegExp(r.source).test(p));

describe("vercel.json", () => {
  it("runs the prerender build", () => {
    expect(vercel.buildCommand).toBe("npm run build");
    expect(vercel.cleanUrls).toBe(true);
  });

  it("rewrites every client-only app route to /spa", () => {
    for (const p of APP_ROUTE_PATHS) expect(rewrittenToSpa(concrete(p)), p).toBe(true);
  });

  it("has no catch-all rewrite (unknown paths must 404)", () => {
    expect(rewrittenToSpa("/gibts-nicht")).toBe(false);
  });
});

describe("vercel.json security headers (live audit F05)", () => {
  const all = vercel.headers.find((h) => h.source === "/(.*)")?.headers ?? [];
  const header = (key: string) => all.find((h) => h.key.toLowerCase() === key.toLowerCase())?.value ?? "";
  const csp = Object.fromEntries(
    header("Content-Security-Policy")
      .split(";")
      .map((d) => d.trim().split(/\s+/))
      .filter((d) => d[0])
      .map(([name, ...values]) => [name, values]),
  ) as Record<string, string[]>;

  it("sends a Content-Security-Policy on every response", () => {
    expect(csp["default-src"]).toEqual(["'self'"]);
    expect(csp["frame-ancestors"]).toEqual(["'none'"]);
    expect(csp["object-src"]).toEqual(["'none'"]);
    expect(csp["base-uri"]).toEqual(["'self'"]);
  });

  it("runs no inline or eval'd script (JSON-LD blocks are data, not script)", () => {
    expect(csp["script-src"]).toEqual(["'self'"]);
  });

  it("lets the app reach its Supabase project (REST, auth, functions and realtime)", () => {
    const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    if (!url) return; // no .env: nothing to compare with
    const origin = new URL(url).origin;
    expect(csp["connect-src"]).toEqual(expect.arrayContaining(["'self'", origin, origin.replace(/^https:/, "wss:")]));
  });

  it("sends a Permissions-Policy that switches off what the app never uses", () => {
    const policy = header("Permissions-Policy");
    for (const feature of ["camera", "microphone", "geolocation", "payment"]) expect(policy).toContain(`${feature}=()`);
  });
});

describe("prerender entries", () => {
  const entries = getPrerenderEntries();

  it("have unique paths and files", () => {
    expect(new Set(entries.map((e) => e.path)).size).toBe(entries.length);
    expect(new Set(entries.map((e) => e.outFile)).size).toBe(entries.length);
  });

  it("include home and 404", () => {
    expect(entries.find((e) => e.path === "/")?.outFile).toBe("index.html");
    expect(entries.find((e) => e.path === NOT_FOUND_PATH)?.outFile).toBe("404.html");
  });

  it("use clean lowercase paths and matching file names", () => {
    for (const e of entries.filter((e) => e.path !== NOT_FOUND_PATH)) {
      expect(e.path).toMatch(/^\/([a-z0-9-]+(\/[a-z0-9-]+)*)?$/);
      expect(e.outFile).toBe(pathToOutFile(e.path));
      expect(rewrittenToSpa(e.path), `${e.path} is shadowed by nothing`).toBe(false);
    }
  });

  it("carry robots noindex exactly when not indexable", () => {
    for (const e of entries) {
      expect(/name="robots" content="[^"]*noindex/.test(e.head), e.path).toBe(!e.indexable);
      expect(e.head.match(/<title>/g)?.length, e.path).toBe(1);
    }
  });
});
