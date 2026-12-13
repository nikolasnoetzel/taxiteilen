/// <reference types="node" />
/**
 * Server entry for the build-time prerender (not deployed, never runs in the
 * browser). Built with `vite build --ssr src/entry-server.tsx --outDir dist-ssr`
 * and imported by scripts/prerender.mjs.
 *
 * It renders the exact tree the client hydrates (src/App.tsx):
 *   client: <BrowserRouter><AppShell/></BrowserRouter>
 *   server: <StaticRouter location={url}><AppShell/></StaticRouter>
 */
import { Writable } from "node:stream";
import { renderToPipeableStream } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server";
import { AppShell, createQueryClient } from "./AppShell";
import { getPrerenderEntries, type PrerenderEntry } from "./prerender/entries";
import { getStaticFiles as getSeoStaticFiles } from "./seo/static-files";

export { getPrerenderEntries, NOT_FOUND_PATH, pathToOutFile } from "./prerender/entries";
export type { PrerenderEntry } from "./prerender/entries";
export { SITE_URL } from "./config/site";

/**
 * Generated files for dist/ (sitemap.xml, robots.txt, llms.txt,
 * llms-full.txt). scripts/prerender.mjs calls this after the pages; the
 * catalog decides what is indexable, so the entries argument is not needed.
 */
export function getStaticFiles(_entries?: unknown): { file: string; content: string }[] {
  return getSeoStaticFiles();
}

export interface RenderResult {
  /** Markup for inside <div id="root">. */
  html: string;
  /** Markup for <head> (from the matching PrerenderEntry; "" if none). */
  head: string;
}

/** Render one URL to HTML. Waits for all Suspense boundaries (onAllReady); any render error rejects. */
export function renderApp(url: string): Promise<string> {
  const queryClient = createQueryClient();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let failed: unknown = null;
    const sink = new Writable({
      write(chunk, _encoding, callback) {
        // Keep raw bytes and decode once at the end, so a multibyte character
        // split across two chunks is not broken.
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        callback();
      },
    });
    sink.on("finish", () => {
      if (failed) return reject(failed);
      // React 18's Node stream writer can flush the unused tail of its
      // 2 KB view buffer as NUL bytes when a multibyte character ("ö", "→")
      // does not fit at the end of the view. The real character follows in
      // the next chunk, so the NULs are pure padding: drop them.
      resolve(Buffer.concat(chunks).toString("utf8").split(String.fromCharCode(0)).join(""));
    });
    sink.on("error", reject);

    const { pipe, abort } = renderToPipeableStream(
      <StaticRouter location={url}>
        <AppShell queryClient={queryClient} />
      </StaticRouter>,
      {
        onAllReady() {
          pipe(sink);
        },
        onShellError(error) {
          reject(error);
        },
        onError(error) {
          failed = error;
        },
      },
    );
    // A page that never resolves (e.g. a fetch that hangs) must not hang the build.
    setTimeout(() => abort(new Error(`Prerender timeout for ${url}`)), 20_000).unref();
  });
}

/**
 * Render a prerendered page: body HTML plus its head tags. `entry` defaults to
 * the registered entry with the same path.
 */
export async function render(url: string, entry?: PrerenderEntry): Promise<RenderResult> {
  const match = entry ?? getPrerenderEntries().find((e) => e.path === url);
  const html = await renderApp(url);
  return { html, head: match?.head ?? "" };
}
