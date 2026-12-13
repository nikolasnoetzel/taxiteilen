/**
 * sitemap.xml: indexable catalog pages only, absolute canonical <loc>, and
 * <lastmod> from the page's editorial date (never the build time). No
 * priority or changefreq: Google ignores them (tech-plan §4.10).
 */
import { absoluteUrl } from "@/config/site";
import type { PageEntry } from "@/content/catalog";

const xmlEscape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export function renderSitemap(entries: Pick<PageEntry, "path" | "indexable" | "lastmod">[]): string {
  const urls = entries
    .filter((e) => e.indexable)
    .map((e) => `  <url>\n    <loc>${xmlEscape(absoluteUrl(e.path))}</loc>\n    <lastmod>${e.lastmod}</lastmod>\n  </url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}
