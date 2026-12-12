import { useEffect, useLayoutEffect } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { isAppHydrated } from "@/hooks/use-hydrated";

// useLayoutEffect warns during the server render (prerender); it is a no-op there anyway.
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** `behavior: "instant"` overrides `html { scroll-behavior: smooth }`; older DOM typings only know "auto" | "smooth". */
const INSTANT = "instant" as ScrollBehavior;

/**
 * The one scroll reset of the app, mounted once in src/AppRoutes.tsx.
 * BrowserRouter keeps the scroll position on client-side navigation, so a
 * CTA at the bottom of a long SEO page would open /suche or
 * /fahrt-erstellen scrolled to the bottom. After every PUSH/REPLACE that
 * changes the path or the #hash, jump to the top (or to the #hash target)
 * before the browser paints, without the smooth-scroll animation.
 *
 * Skipped on back/forward (POP: the browser restores the position) and on
 * the first render (hydration or the first SPA render: the browser already
 * starts at the top or at the #hash). Changes to the query string alone
 * (search filters on /suche) never scroll.
 */
export function ScrollToTop(): null {
  const { pathname, hash } = useLocation();
  const navType = useNavigationType();
  useIsomorphicLayoutEffect(() => {
    if (!isAppHydrated() || navType === "POP") return;
    const target = hash ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
    if (target) target.scrollIntoView({ behavior: INSTANT, block: "start" });
    else window.scrollTo({ top: 0, left: 0, behavior: INSTANT });
    // Only on a new path or #hash; navType is read for the current navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, hash]);
  return null;
}

export default ScrollToTop;
