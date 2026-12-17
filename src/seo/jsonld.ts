/**
 * JSON-LD builders (tech-plan §4.9). Every node uses a stable @id; every value
 * is also visible on the page (Google: structured data must be "a true
 * representation of the page content"). Prices come from src/content/prices.ts.
 *
 * - Home: Organization + WebSite + WebPage (no contact data until the
 *   Impressum is complete, no SearchAction).
 * - Every other page: WebPage + BreadcrumbList.
 * - Route: Service with an Offer for the per-person price with 4 seats.
 * - Airport: Airport + ItemList of the route Services.
 * - FAQPage where a FAQ is visible, but each question + answer only once per
 *   site: the home FAQ repeats /faq and carries none. Guide: Article.
 */
import { SITE_NAME, SITE_URL, absoluteUrl } from "@/config/site";
import { GERMAN_AIRPORTS } from "@/lib/german-airports";
import { receiptSeatPrice, schemaPrice, formatEur, FEE_PERCENT } from "@/content/prices";
import { DEMOCRATIC_BUFFER_PCT } from "@/lib/settlement-v2";
import type { SnapRoute } from "@/content/snapshot";

export type JsonLdNode = Record<string, unknown>;

export interface Crumb {
  name: string;
  path: string;
}

export const ORG_ID = `${SITE_URL}/#organization`;
export const WEBSITE_ID = `${SITE_URL}/#website`;

export const pageId = (path: string) => `${absoluteUrl(path)}#webpage`;
export const breadcrumbId = (path: string) => `${absoluteUrl(path)}#breadcrumb`;
export const serviceId = (routePath: string) => `${absoluteUrl(routePath)}#service`;
export const airportId = (airportPath: string) => `${absoluteUrl(airportPath)}#airport`;

export function graph(nodes: JsonLdNode[]): JsonLdNode {
  return { "@context": "https://schema.org", "@graph": nodes };
}

export function organizationNode(): JsonLdNode {
  return {
    "@type": "Organization",
    "@id": ORG_ID,
    name: SITE_NAME,
    legalName: "Snohomish Capital UG (haftungsbeschränkt)",
    url: `${SITE_URL}/`,
    logo: { "@type": "ImageObject", url: absoluteUrl("/icon-512.png"), width: 512, height: 512 },
  };
}

export function websiteNode(): JsonLdNode {
  return {
    "@type": "WebSite",
    "@id": WEBSITE_ID,
    name: SITE_NAME,
    alternateName: "Taxi Teilen",
    url: `${SITE_URL}/`,
    inLanguage: "de-DE",
    publisher: { "@id": ORG_ID },
  };
}

export function webPageNode(opts: {
  path: string;
  name: string;
  description: string;
  dateModified: string;
  hasBreadcrumb: boolean;
  mainEntityId?: string;
  type?: string;
}): JsonLdNode {
  const node: JsonLdNode = {
    "@type": opts.type ?? "WebPage",
    "@id": pageId(opts.path),
    url: absoluteUrl(opts.path),
    name: opts.name,
    description: opts.description,
    inLanguage: "de-DE",
    isPartOf: { "@id": WEBSITE_ID },
    dateModified: opts.dateModified,
  };
  if (opts.hasBreadcrumb) node.breadcrumb = { "@id": breadcrumbId(opts.path) };
  if (opts.mainEntityId) node.mainEntity = { "@id": opts.mainEntityId };
  return node;
}

export function breadcrumbNode(path: string, crumbs: Crumb[]): JsonLdNode {
  return {
    "@type": "BreadcrumbList",
    "@id": breadcrumbId(path),
    itemListElement: crumbs.map((c, i) => {
      const item: JsonLdNode = { "@type": "ListItem", position: i + 1, name: c.name };
      // The last item (the page itself) may omit `item`.
      if (i < crumbs.length - 1) item.item = absoluteUrl(c.path);
      return item;
    }),
  };
}

export function airportNode(code: string, name: string, path: string): JsonLdNode {
  const geo = GERMAN_AIRPORTS.find((a) => a.iata === code);
  const node: JsonLdNode = { "@type": "Airport", "@id": airportId(path), name, iataCode: code };
  if (geo) node.geo = { "@type": "GeoCoordinates", latitude: Number(geo.lat), longitude: Number(geo.lon) };
  return node;
}

/**
 * Service + Offer for one route. Offer.price = what one rider pays today with
 * 4 seats from the airport (share + fee + buffer), the figure the booking card
 * shows largest; the description names the expected final amount.
 */
export function routeServiceNode(r: SnapRoute): JsonLdNode {
  const p4 = receiptSeatPrice(r.pricing, "from_hub", 4);
  return {
    "@type": "Service",
    "@id": serviceId(r.path),
    name: `Geteiltes Taxi ${r.hub.name} ↔ ${r.city.name}`,
    serviceType: "Vermittlung geteilter Flughafen-Taxifahrten (Kostenteilung)",
    url: absoluteUrl(r.path),
    provider: { "@id": ORG_ID },
    areaServed: [{ "@id": airportId(`/flughafen/${r.airport.slug}`) }, { "@type": "City", name: r.city.name }],
    offers: {
      "@type": "Offer",
      priceCurrency: "EUR",
      price: schemaPrice(p4.todayCents),
      description: `Vorab pro Person bei 4 Plätzen vom Flughafen inkl. ${FEE_PERCENT} % Servicegebühr und ${DEMOCRATIC_BUFFER_PCT} % Puffer; abgerechnet wird der Taxipreis laut Beleg, voraussichtlich ${formatEur(p4.expectedCents, "always")} pro Person bei einem Richtpreis von ${formatEur(p4.richtpreisCents)}`.replace(/\u00a0/g, " "),
      priceSpecification: {
        "@type": "UnitPriceSpecification",
        price: schemaPrice(p4.todayCents),
        priceCurrency: "EUR",
        referenceQuantity: { "@type": "QuantitativeValue", value: 1, unitText: "Person" },
      },
    },
  };
}

export function itemListNode(path: string, name: string, items: { url: string; name: string; id?: string }[]): JsonLdNode {
  return {
    "@type": "ItemList",
    "@id": `${absoluteUrl(path)}#routes`,
    name,
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      url: absoluteUrl(it.url),
      name: it.name,
      ...(it.id ? { item: { "@id": it.id } } : {}),
    })),
  };
}

export function faqNode(path: string, items: { q: string; a: string }[]): JsonLdNode {
  return {
    "@type": "FAQPage",
    "@id": `${absoluteUrl(path)}#faq`,
    mainEntity: items.map((it) => ({
      "@type": "Question",
      name: it.q,
      acceptedAnswer: { "@type": "Answer", text: it.a },
    })),
  };
}

export function articleNode(opts: {
  path: string;
  headline: string;
  description: string;
  datePublished: string;
  dateModified: string;
}): JsonLdNode {
  return {
    "@type": "Article",
    "@id": `${absoluteUrl(opts.path)}#article`,
    headline: opts.headline,
    description: opts.description,
    inLanguage: "de-DE",
    datePublished: opts.datePublished,
    dateModified: opts.dateModified,
    author: { "@id": ORG_ID },
    publisher: { "@id": ORG_ID },
    mainEntityOfPage: { "@id": pageId(opts.path) },
  };
}
