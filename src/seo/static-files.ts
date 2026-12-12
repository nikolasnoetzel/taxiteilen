/**
 * Generated files next to the prerendered pages. scripts/prerender.mjs calls
 * getStaticFiles() from the SSR bundle and writes each file into dist/.
 */
import { getCatalog } from "@/content/catalog";
import { renderSitemap } from "./sitemap";
import { renderRobots } from "./robots";
import { renderLlmsFullTxt, renderLlmsTxt } from "./llms";

export interface StaticFile {
  file: string;
  content: string;
}

export function getStaticFiles(): StaticFile[] {
  const catalog = getCatalog();
  return [
    { file: "sitemap.xml", content: renderSitemap(catalog) },
    { file: "robots.txt", content: renderRobots() },
    { file: "llms.txt", content: renderLlmsTxt(catalog) },
    { file: "llms-full.txt", content: renderLlmsFullTxt(catalog) },
  ];
}
