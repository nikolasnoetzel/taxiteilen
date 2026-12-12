/**
 * robots.txt (owner decision 12.12.2026): everything is allowed for search
 * engines, AI search, AI assistants and AI training. One group with many
 * User-agent lines, so a later Disallow cannot silently miss a bot
 * (tech-plan §4.11). No Disallow for app routes: they carry
 * X-Robots-Tag: noindex (vercel.json), which only works if crawlable.
 */
import { SITE_URL } from "@/config/site";

export const ROBOTS_USER_AGENTS = [
  "Googlebot",
  "Bingbot",
  "Applebot",
  "DuckDuckBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "GPTBot",
  "Claude-SearchBot",
  "Claude-User",
  "ClaudeBot",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
  "CCBot",
  "*",
] as const;

export function renderRobots(): string {
  return [
    "# Suchmaschinen, KI-Suche, KI-Assistenten und KI-Training: ausdrücklich erlaubt.",
    ...ROBOTS_USER_AGENTS.map((ua) => `User-agent: ${ua}`),
    "Allow: /",
    "",
    `Sitemap: ${SITE_URL}/sitemap.xml`,
    "",
  ].join("\n");
}
