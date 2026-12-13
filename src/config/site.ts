/**
 * Public site origin. Every canonical, og:url, sitemap, robots and llms URL is
 * built from this one constant. Override per environment with VITE_SITE_URL
 * (no trailing slash).
 */
export const SITE_URL: string = (
  (import.meta.env.VITE_SITE_URL as string | undefined) || "https://www.taxi-teilen.de"
).replace(/\/+$/, "");

export const SITE_NAME = "TaxiTeilen";

/** Absolute URL for a site path ("/" → SITE_URL + "/"). */
export function absoluteUrl(path: string): string {
  if (path === "/" || path === "") return `${SITE_URL}/`;
  return `${SITE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}
