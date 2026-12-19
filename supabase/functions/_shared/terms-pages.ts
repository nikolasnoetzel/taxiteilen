// Feste Adressen der AGB-Fassungen (AGB § 15 Abs. 2): Für die Abrechnung einer
// Fahrt gilt die Fassung, die beim Anlegen galt (ride_groups.terms_version).
// Zahlungsfenster, Buchungsbestätigung und Fahrtseite verlinken deshalb die
// Fassung der Fahrt unter /agb/<fassung>; /agb zeigt immer die aktuelle.
//
// Pure module (no Deno/Node APIs): edge functions and the frontend
// (src/lib/terms-pages.ts) use the same list.
//
// Eine neue Fassung (receipt-3): bevor terms_version_receipt umgestellt wird,
// den Text von receipt-2 als eigene Seite einfrieren und die Route
// /agb/receipt-2 darauf zeigen lassen (src/AppRoutes.tsx), dann receipt-3 hier
// ergänzen und AGB_PAGE_VERSION umstellen. Katalog, Prerender und Routen
// folgen dieser Liste; src/test/terms-pages.test.ts prüft, dass jede Adresse
// die Fassung zeigt, deren Namen sie trägt.

/**
 * Die Fassung, die /agb zeigt (src/pages/AGB.tsx). Die Registrierung nennt sie
 * dem Server (auth-signup speichert sie, wenn sie die aktuelle ist).
 */
export const AGB_PAGE_VERSION = "receipt-2";

/** AGB-Fassungen mit eigener Seite unter /agb/<fassung> (alte bleiben stehen; enthält AGB_PAGE_VERSION). */
export const VERSIONED_TERMS_PAGES: readonly string[] = ["receipt-2"];

/** true, wenn die Fassung eine eigene Seite hat. */
export function hasTermsPage(version: string | null | undefined): version is string {
  return typeof version === "string" && VERSIONED_TERMS_PAGES.includes(version);
}

/** Pfad der AGB in einer Fassung; ohne eigene Seite die aktuelle Fassung unter /agb. */
export function termsPath(version?: string | null): string {
  return hasTermsPage(version) ? `/agb/${version}` : "/agb";
}

/** Absolute Adresse der AGB in einer Fassung (siteUrl ohne oder mit Schrägstrich am Ende). */
export function termsUrl(siteUrl: string, version?: string | null): string {
  return `${siteUrl.replace(/\/+$/, "")}${termsPath(version)}`;
}

/** Linktext: „AGB in der Fassung „receipt-2““, ohne eigene Seite nur „AGB“. */
export function termsLabel(version?: string | null): string {
  return hasTermsPage(version) ? `AGB in der Fassung „${version}“` : "AGB";
}
