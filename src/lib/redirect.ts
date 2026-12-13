/**
 * Redirect targets that come from the URL or from storage (?redirect=, ?next=,
 * the remembered onboarding return) must stay on this site.
 *
 * A prefix check ("starts with / but not //") is not enough: browsers read "\"
 * as "/" and drop tabs and newlines, so "/\evil.example" or "/\t/evil.example"
 * point to another origin, and dot segments turn "/.//evil.example" into
 * "//evil.example". react-router falls back to location.assign() when
 * pushState refuses a foreign URL, so such a value would leave the app.
 */

/** Backslash, ASCII control characters (U+0000–U+001F) and DEL. */
function hasUnsafeChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

const isRootRelative = (value: string) => value.startsWith("/") && !value.startsWith("//");

/**
 * Returns `raw` as a normalised same-origin path (pathname + search + hash),
 * or `fallback` when it is missing or could lead anywhere else.
 */
export function safeInternalPath(raw: string | null | undefined, fallback?: string): string;
export function safeInternalPath(raw: string | null | undefined, fallback: null): string | null;
export function safeInternalPath(raw: string | null | undefined, fallback: string | null = "/"): string | null {
  if (typeof raw !== "string" || !isRootRelative(raw) || hasUnsafeChar(raw)) return fallback;
  try {
    const origin = window.location.origin;
    const url = new URL(raw, origin);
    if (url.origin !== origin) return fallback;
    const path = url.pathname + url.search + url.hash;
    // Dot segments can collapse into a leading "//" after resolving
    return isRootRelative(path) ? path : fallback;
  } catch {
    return fallback;
  }
}
