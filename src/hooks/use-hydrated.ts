import { useEffect, useState } from "react";

/**
 * Prerender/hydration helpers.
 *
 * Prerendered pages (scripts/prerender.mjs) are rendered in Node and then
 * hydrated in the browser. The first client render must produce exactly the
 * server HTML, so anything that depends on the browser, the clock or an
 * entrance animation must wait until after that first render.
 */

let appHydrated = false;

/** Called once by AppShell in an effect, i.e. after the first commit (hydration or first SPA render). */
export function markAppHydrated(): void {
  appHydrated = true;
}

/**
 * True once the app has finished its first render on the client. Safe to read
 * during render: it is false on the server and during the hydration render,
 * and only flips in an effect afterwards. Use it for values that are only read
 * at mount (e.g. framer-motion `initial`) of elements that mount later.
 */
export function isAppHydrated(): boolean {
  return appHydrated;
}

/**
 * Entrance animations: returns false on the server and for everything that is
 * part of the first (hydrated) render, so those elements render in their final,
 * visible state (`initial={false}`). Components mounted later (client-side
 * navigation) get true and may animate in.
 */
export function useAnimateOnMount(): boolean {
  const [animate] = useState(isAppHydrated);
  return animate;
}

/** False on the server and during hydration, true after mount. */
export function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}
