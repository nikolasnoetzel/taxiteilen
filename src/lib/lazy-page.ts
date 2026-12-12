import { lazy, type ComponentType } from "react";

/** sessionStorage key: when this tab last reloaded because a page chunk was missing. */
export const CHUNK_RELOAD_KEY = "tt:chunk-reload";
const RELOAD_WINDOW_MS = 30_000;

/**
 * Reloads the tab once when a page chunk cannot be loaded. After a deploy the
 * old /assets/*.js files are gone, so a tab opened before it fails on its
 * next client-side navigation to an app page; the reload fetches the current
 * HTML with the new file names. Returns false (no reload) when the browser
 * is offline, the tab already reloaded within the last 30 seconds or storage
 * is unavailable, so a real outage ends in the error message of <AppPage>
 * (src/components/AppPage.tsx) instead of a reload loop.
 */
export function reloadForMissingChunk(): boolean {
  if (typeof window === "undefined") return false;
  // Offline: a reload would only swap the app for the browser's offline page.
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  try {
    const last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? 0);
    if (Date.now() - last < RELOAD_WINDOW_MS) return false;
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

/**
 * React.lazy for client-only code: the app pages (src/AppRoutes.tsx) and
 * TermsGate (src/AppShell.tsx). Never use it for anything a prerendered page
 * renders during hydration: hydration must not suspend.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() =>
    load().catch((error: unknown) => {
      // The reload replaces the page; until then keep showing the fallback.
      if (reloadForMissingChunk()) return new Promise<{ default: T }>(() => {});
      throw error;
    }),
  );
}
