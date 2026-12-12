// Code splitting of the client-only app pages (live audit F06) and the
// header without JavaScript (F04).
import { renderToString } from "react-dom/server";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { StaticRouter } from "react-router-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppPage } from "@/components/AppPage";
import Navbar from "@/components/Navbar";
import { CHUNK_RELOAD_KEY, lazyPage } from "@/lib/lazy-page";

const LOADING = "Wird geladen";
const FAILED = "Die Seite konnte nicht geladen werden";
/** The fallback of <AppPage> (src/components/AppPage.tsx). */
const LOADING_MARK = "data-page-loading";

function renderPage(element: JSX.Element) {
  return render(
    <MemoryRouter initialEntries={["/x"]}>
      <Routes>
        <Route path="/x" element={<AppPage>{element}</AppPage>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("lazyPage + AppPage", () => {
  const reload = vi.fn();
  const realLocation = window.location;

  beforeEach(() => {
    sessionStorage.clear();
    reload.mockReset();
    Object.defineProperty(window, "location", { configurable: true, value: { ...realLocation, reload } });
  });
  afterEach(() => {
    Object.defineProperty(window, "location", { configurable: true, value: realLocation });
    vi.restoreAllMocks();
  });

  it("shows the page-shaped fallback, then the page", async () => {
    let resolve!: (m: { default: () => JSX.Element }) => void;
    const Page = lazyPage(() => new Promise<{ default: () => JSX.Element }>((r) => (resolve = r)));
    renderPage(<Page />);
    expect(screen.getByText(new RegExp(LOADING))).toBeInTheDocument();
    await act(async () => resolve({ default: () => <h1>Fahrt finden</h1> }));
    expect(await screen.findByRole("heading", { name: "Fahrt finden" })).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(LOADING))).not.toBeInTheDocument();
  });

  it("reloads once when a chunk is missing (a deploy replaced it), and keeps the fallback meanwhile", async () => {
    const Page = lazyPage(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module")));
    renderPage(<Page />);
    await act(async () => {});
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).not.toBeNull();
    expect(screen.getByText(new RegExp(LOADING))).toBeInTheDocument();
  });

  it("shows an error with a reload button instead of reloading in a loop", async () => {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Page = lazyPage(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module")));
    renderPage(<Page />);
    expect(await screen.findByRole("heading", { name: FAILED })).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
    screen.getByRole("button", { name: /Seite neu laden/ }).click();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not reload while offline", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Page = lazyPage(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module")));
    renderPage(<Page />);
    expect(await screen.findByRole("heading", { name: FAILED })).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });
});

// Needs VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY (.env), like entry-server.test.tsx.
const hasEnv = Boolean(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY);

describe.skipIf(!hasEnv)("route tree", () => {
  // ScrollToTop's layout effect warns under renderToString in jsdom (window exists)
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  // renderToString does not wait for lazy components: a route that renders the
  // fallback here is a split chunk, one that renders its h1 is in the entry.
  async function renderSync(path: string): Promise<string> {
    const { AppShell, createQueryClient } = await import("@/AppShell");
    return renderToString(
      <StaticRouter location={path}>
        <AppShell queryClient={createQueryClient()} />
      </StaticRouter>,
    );
  }

  it("renders every prerendered page without suspending (hydration must never suspend)", async () => {
    const { getPrerenderEntries } = await import("@/prerender/entries");
    for (const entry of getPrerenderEntries()) {
      const html = await renderSync(entry.path);
      expect(html, entry.path).not.toContain(LOADING_MARK);
      expect(html.match(/<h1[\s>]/g)?.length, entry.path).toBe(1);
    }
  });

  it("loads the client-only app pages on demand", async () => {
    const { APP_ROUTE_PATHS } = await import("@/app-paths");
    for (const pattern of APP_ROUTE_PATHS.filter((p) => p !== "/search")) {
      const html = await renderSync(pattern.replace(":id", "4c705a5c-1111-4222-8333-444455556666"));
      expect(html, pattern).toContain(LOADING_MARK);
    }
  });
});

describe("Navbar", () => {
  const ssr = () =>
    renderToString(
      <StaticRouter location="/flughafen">
        <Navbar />
      </StaticRouter>,
    );

  it("works without JavaScript: CTAs are links, the phone menu is a :target panel", () => {
    const html = ssr();
    expect(html).toMatch(/<a [^>]*href="\/auth"[^>]*>Anmelden<\/a>/);
    expect(html).toMatch(/<a [^>]*href="\/fahrt-erstellen"/);
    expect(html).toMatch(/<a [^>]*href="#mobile-menu"[^>]*aria-label="Menü öffnen"/);
    const menu = /<div id="mobile-menu" class="([^"]*)"/.exec(html);
    expect(menu?.[1].split(" ")).toEqual(expect.arrayContaining(["hidden", "max-md:target:block"]));
    expect(html).not.toMatch(/<button/);
  });

  it("is the usual button-driven menu once mounted", () => {
    render(
      <MemoryRouter>
        <Navbar />
      </MemoryRouter>,
    );
    expect(document.getElementById("mobile-menu")).toBeNull();
    act(() => screen.getByRole("button", { name: "Menü öffnen" }).click());
    expect(document.getElementById("mobile-menu")).not.toBeNull();
    expect(screen.getAllByRole("link", { name: "Anmelden" }).map((a) => a.getAttribute("href"))).toContain("/auth");
  });
});
