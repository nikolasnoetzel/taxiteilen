/**
 * Head tags for one catalog page: title, description, robots, canonical,
 * OG/Twitter and the JSON-LD @graph. The prerender script writes this string
 * into the page's <head>; useDocumentHead() mirrors title, description,
 * robots and canonical on client-side navigation.
 */
import { absoluteUrl } from "@/config/site";
import type { PageEntry } from "@/content/catalog";
import { jsonLdScript, renderHeadTags } from "@/prerender/head";

export function renderPageHead(entry: PageEntry): string {
  return renderHeadTags({
    title: entry.title,
    description: entry.description,
    canonicalPath: entry.path,
    indexable: entry.indexable,
    ogType: entry.ogType,
    ogImage: absoluteUrl(entry.ogImage),
    ogImageAlt: entry.ogImageAlt,
    extra: jsonLdScript(entry.jsonLd()),
  });
}
