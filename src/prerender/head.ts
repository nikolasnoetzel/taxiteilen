import { SITE_NAME, absoluteUrl } from "@/config/site";

/** Escape text for use inside an HTML attribute or text node. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Serialize JSON-LD for a <script> tag (escapes "<" so "</script>" cannot occur). */
export function jsonLdScript(data: unknown): string {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
}

export interface HeadInput {
  /** Full <title>, e.g. "Impressum | TaxiTeilen". */
  title: string;
  description: string;
  /** Canonical path ("/", "/agb", …); made absolute with SITE_URL. Omit for pages without a canonical (404). */
  canonicalPath?: string;
  /** false → <meta name="robots" content="noindex">. */
  indexable: boolean;
  ogType?: "website" | "article";
  /** Absolute og:image URL (optional). */
  ogImage?: string;
  ogImageAlt?: string;
  /** og:image size in px (tech-plan §4.13); both or neither. */
  ogImageWidth?: number;
  ogImageHeight?: number;
  /** Extra raw head HTML appended at the end (JSON-LD, alternates, preloads). Trusted, not escaped. */
  extra?: string;
}

/**
 * The per-page <head> tags. scripts/prerender.mjs replaces the region between
 * <!--app-head:start--> and <!--app-head:end--> in index.html with this string.
 * Static tags that are the same on every page (charset, viewport, icons,
 * manifest, theme-color) stay in index.html outside that region.
 */
export function renderHeadTags(h: HeadInput): string {
  const tags: string[] = [
    `<title>${escapeHtml(h.title)}</title>`,
    `<meta name="description" content="${escapeHtml(h.description)}" />`,
    `<meta name="robots" content="${h.indexable ? "index,follow,max-image-preview:large" : "noindex,follow"}" />`,
  ];
  if (h.canonicalPath) {
    const url = absoluteUrl(h.canonicalPath);
    tags.push(`<link rel="canonical" href="${escapeHtml(url)}" />`);
    tags.push(`<meta property="og:url" content="${escapeHtml(url)}" />`);
  }
  tags.push(
    `<meta property="og:type" content="${h.ogType ?? "website"}" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:locale" content="de_DE" />`,
    `<meta property="og:title" content="${escapeHtml(h.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(h.description)}" />`,
    `<meta name="twitter:card" content="${h.ogImage ? "summary_large_image" : "summary"}" />`,
  );
  if (h.ogImage) {
    tags.push(`<meta property="og:image" content="${escapeHtml(h.ogImage)}" />`);
    if (h.ogImageWidth && h.ogImageHeight) {
      tags.push(
        `<meta property="og:image:width" content="${h.ogImageWidth}" />`,
        `<meta property="og:image:height" content="${h.ogImageHeight}" />`,
      );
    }
    if (h.ogImageAlt) tags.push(`<meta property="og:image:alt" content="${escapeHtml(h.ogImageAlt)}" />`);
  }
  if (h.extra) tags.push(h.extra);
  return tags.join("\n    ");
}
