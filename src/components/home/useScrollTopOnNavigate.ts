import { useEffect } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { isAppHydrated } from "@/hooks/use-hydrated";

/**
 * The app has no global scroll reset. When the home page is opened by a
 * client-side PUSH/REPLACE (logo, footer), start at the top or at the #hash
 * target. Never on the hydration render and never on back/forward.
 */
export function useScrollTopOnNavigate(): void {
  const { pathname, hash } = useLocation();
  const navType = useNavigationType();
  useEffect(() => {
    if (!isAppHydrated() || navType === "POP") return;
    const target = hash ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
    if (target) target.scrollIntoView();
    else window.scrollTo(0, 0);
    // Only when the page is entered; in-page #anchors are handled by the browser.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
}
