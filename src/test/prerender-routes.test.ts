import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_ROUTE_PATHS } from "@/AppRoutes";
import { getPrerenderEntries, NOT_FOUND_PATH, pathToOutFile } from "@/prerender/entries";

const vercel = JSON.parse(readFileSync(path.resolve(__dirname, "../../vercel.json"), "utf8")) as {
  rewrites: { source: string; destination: string }[];
  buildCommand: string;
  cleanUrls: boolean;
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
