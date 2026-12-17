import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { isAppPath } from "@/app-paths";
import { absoluteUrl } from "@/config/site";
import { getCatalogEntry } from "@/content/catalog";

/** Head of the app pages (dist/spa.html, index.html dev defaults). */
const DEFAULT_TITLE = "TaxiTeilen";
const DEFAULT_DESCRIPTION = "Teil dir das Taxi vom Flughafen in die Stadt. Richtpreis pro Strecke, echter Taxipreis zu gleichen Teilen.";
/** Head of dist/404.html (src/prerender/entries.ts NOT_FOUND_ENTRY). */
const NOT_FOUND_TITLE = "Seite nicht gefunden | TaxiTeilen";
const NOT_FOUND_DESCRIPTION = "Diese Seite gibt es nicht. Von der Startseite aus findest du alle Strecken.";


function setMeta(attr: "name" | "property", key: string, content: string | null) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (content === null) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  if (el.content !== content) el.content = content;
}

function setCanonical(href: string | null) {
  let el = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (href === null) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement("link");
    el.rel = "canonical";
    document.head.appendChild(el);
  }
  if (el.href !== href) el.href = href;
}

/**
 * Keeps <title>, description, robots, canonical and og:url/title/description
 * in sync on client-side navigation between prerendered pages (crawlers get
 * the static HTML anyway). App routes get the default title and noindex, as
 * in dist/spa.html; any other path is the 404 page and gets the 404 title and
 * noindex, as in dist/404.html. JSON-LD is not updated client-side.
 */
export function useDocumentHead(pathname: string) {
  useEffect(() => {
    const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
    const entry = getCatalogEntry(path);
    if (entry) {
      if (document.title !== entry.title) document.title = entry.title;
      setMeta("name", "description", entry.description);
      setMeta("name", "robots", entry.indexable ? "index,follow,max-image-preview:large" : "noindex,follow");
      setCanonical(absoluteUrl(entry.path));
      setMeta("property", "og:url", absoluteUrl(entry.path));
      setMeta("property", "og:title", entry.title);
      setMeta("property", "og:description", entry.description);
    } else if (!isAppPath(path)) {
      // Neither a catalog page nor an app route: the router renders NotFound.
      if (document.title !== NOT_FOUND_TITLE) document.title = NOT_FOUND_TITLE;
      setMeta("name", "description", NOT_FOUND_DESCRIPTION);
      setMeta("name", "robots", "noindex");
      setCanonical(null);
      setMeta("property", "og:url", null);
    } else {
      if (document.title !== DEFAULT_TITLE) document.title = DEFAULT_TITLE;
      setMeta("name", "description", DEFAULT_DESCRIPTION);
      setMeta("name", "robots", "noindex");
      setCanonical(null);
      setMeta("property", "og:url", null);
    }
  }, [pathname]);
}

/** Mount once inside the router (src/AppRoutes.tsx). Renders nothing. */
export function DocumentHead() {
  const { pathname } = useLocation();
  useDocumentHead(pathname);
  return null;
}

export default DocumentHead;
