import { matchPath } from "react-router-dom";

/**
 * Client-only app routes (src/AppRoutes.tsx). Every path here must also be
 * rewritten to /spa in vercel.json, otherwise a deep link 404s
 * (scripts/serve-dist.mjs reads the same vercel.json;
 * src/test/prerender-routes.test.ts checks the list).
 */
export const APP_ROUTE_PATHS = [
  "/suche",
  "/search",
  "/fahrt-erstellen",
  "/fahrt/:id",
  "/dashboard",
  "/konto",
  "/admin",
  "/auth",
  "/auth/confirm",
  "/stripe-onboarding",
  "/reset-password",
  "/nachzahlung/:topupId",
] as const;

/** true when `path` is a client-only app route, matched like react-router does (case-insensitive). */
export function isAppPath(path: string): boolean {
  return APP_ROUTE_PATHS.some((pattern) => matchPath({ path: pattern, caseSensitive: false, end: true }, path) !== null);
}
