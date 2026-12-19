// Versioned AGB addresses (gap P7, AGB § 15 Abs. 2): /agb/<version> exists for
// every entry of VERSIONED_TERMS_PAGES, is routed, prerendered (noindex, kept
// out of sitemap and llms.txt) and shows the version its address names. Plus
// the pure rules behind P7 (consent per ride) and P17 (line item labels).
import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));

import { TERMS_VERSION_PAGES } from "@/AppRoutes";
import { getCatalog, getCatalogEntry } from "@/content/catalog";
import { getPrerenderEntries } from "@/prerender/entries";
import { AGB_PAGE_VERSION, hasTermsPage, termsLabel, termsPath, termsUrl, VERSIONED_TERMS_PAGES } from "@/lib/terms-pages";
import { TERMS_VERSION_RECEIPT } from "../../supabase/functions/_shared/settlement";
import { rideTermsAccepted } from "../../supabase/functions/_shared/settlement-io";
import { fareShareLineName, serviceFeeLineName, sharePersonsOf } from "../../supabase/functions/_shared/pricing";

describe("terms page helpers", () => {
  it("link a version with a page of its own, otherwise the current /agb", () => {
    expect(termsPath("receipt-2")).toBe("/agb/receipt-2");
    expect(termsPath("receipt-1")).toBe("/agb");
    expect(termsPath(null)).toBe("/agb");
    expect(termsPath(undefined)).toBe("/agb");
    expect(termsPath("../impressum")).toBe("/agb");
    expect(termsUrl("https://taxi-teilen.de/", "receipt-2")).toBe("https://taxi-teilen.de/agb/receipt-2");
    expect(termsUrl("https://taxi-teilen.de", "receipt-1")).toBe("https://taxi-teilen.de/agb");
    expect(termsLabel("receipt-2")).toBe("AGB in der Fassung „receipt-2“");
    expect(termsLabel("receipt-1")).toBe("AGB");
    expect(hasTermsPage("receipt-2")).toBe(true);
    expect(hasTermsPage("receipt-1")).toBe(false);
  });

  it("the version /agb shows is the settlement default and has a page of its own", () => {
    expect(AGB_PAGE_VERSION).toBe(TERMS_VERSION_RECEIPT);
    expect(VERSIONED_TERMS_PAGES).toContain(AGB_PAGE_VERSION);
    const agbSource = readFileSync(path.resolve(__dirname, "../pages/AGB.tsx"), "utf8");
    expect(agbSource).toContain(`Fassung „${AGB_PAGE_VERSION}“`);
  });
});

describe("/agb/<version>", () => {
  it("every versioned page is routed and shows the version its address names", () => {
    expect(Object.keys(TERMS_VERSION_PAGES).sort()).toEqual([...VERSIONED_TERMS_PAGES].sort());
    for (const version of VERSIONED_TERMS_PAGES) {
      const { container } = render(
        createElement(MemoryRouter, { initialEntries: [`/agb/${version}`] }, createElement(TERMS_VERSION_PAGES[version])),
      );
      const html = container.innerHTML;
      cleanup();
      expect(html, version).toContain("Allgemeine Geschäftsbedingungen");
      expect(html, version).toContain(`Fassung „${version}“`);
      // a frozen page must not show any other version as its own
      for (const other of VERSIONED_TERMS_PAGES.filter((v) => v !== version)) {
        expect(html, version).not.toContain(`Fassung „${other}“, Stand`);
      }
    }
  });

  it("is in the catalog as a legal page without index, sitemap or llms.txt", () => {
    for (const version of VERSIONED_TERMS_PAGES) {
      const entry = getCatalogEntry(`/agb/${version}`);
      expect(entry, version).toBeTruthy();
      expect(entry!.kind).toBe("legal");
      expect(entry!.indexable).toBe(false);
      expect(entry!.title).toContain(version);
      expect(entry!.lastmod).toBe(getCatalogEntry("/agb")!.lastmod);
    }
    const versioned = getCatalog().filter((p) => p.path.startsWith("/agb/"));
    expect(versioned.map((p) => p.path).sort()).toEqual(VERSIONED_TERMS_PAGES.map((v) => `/agb/${v}`).sort());
  });

  it("is prerendered like /agb, with robots noindex", () => {
    const entries = getPrerenderEntries();
    for (const version of VERSIONED_TERMS_PAGES) {
      const e = entries.find((x) => x.path === `/agb/${version}`);
      expect(e, version).toBeTruthy();
      expect(e!.outFile).toBe(`agb/${version}.html`);
      expect(e!.indexable).toBe(false);
      expect(e!.head).toMatch(/name="robots" content="[^"]*noindex/);
    }
    expect(entries.find((x) => x.path === "/agb")?.outFile).toBe("agb.html");
  });
});

describe("consent per ride (P7)", () => {
  const ride = { terms_version: "receipt-1", created_at: "2026-12-01T10:00:00.000Z" };
  const before = "2026-11-30T10:00:00.000Z";
  const after = "2026-12-02T10:00:00.000Z";

  it("the ride's version counts even after the AGB changed", () => {
    expect(rideTermsAccepted([{ version: "receipt-1", accepted_at: before }], ride, "receipt-2")).toBe(true);
  });
  it("the current version counts too", () => {
    expect(rideTermsAccepted([{ version: "receipt-2", accepted_at: before }], ride, "receipt-2")).toBe(true);
  });
  it("a version accepted after the ride was created counts (takeover, § 8 Abs. 4)", () => {
    expect(rideTermsAccepted([{ version: "receipt-2", accepted_at: after }], ride, "receipt-3")).toBe(true);
  });
  it("an older version accepted before the ride does not", () => {
    expect(rideTermsAccepted([{ version: "receipt-0", accepted_at: before }], ride, "receipt-2")).toBe(false);
    expect(rideTermsAccepted([], ride, "receipt-2")).toBe(false);
  });
  it("a ride without a stored version falls back to the current version", () => {
    expect(rideTermsAccepted([{ version: "receipt-2", accepted_at: before }], { terms_version: null }, "receipt-2")).toBe(true);
    expect(rideTermsAccepted([{ version: "receipt-1", accepted_at: before }], { terms_version: null }, "receipt-2")).toBe(false);
  });
});

describe("line item labels (P17)", () => {
  it("name the persons of the share and the fee percentage", () => {
    expect(fareShareLineName(1)).toBe("Fahrtanteil für 1 Person");
    expect(fareShareLineName(3)).toBe("Fahrtanteil für 3 Personen");
    expect(fareShareLineName(null)).toBe("Fahrtanteil");
    expect(fareShareLineName(0)).toBe("Fahrtanteil");
    expect(fareShareLineName(1.5)).toBe("Fahrtanteil");
    expect(serviceFeeLineName()).toBe("Servicegebühr TaxiTeilen, 15 %");
    expect(serviceFeeLineName(12)).toBe("Servicegebühr TaxiTeilen, 12 %");
  });
  it("tell the persons from the final share", () => {
    expect(sharePersonsOf(7500, 3750)).toBe(2);
    expect(sharePersonsOf(3750, 3750)).toBe(1);
    expect(sharePersonsOf(0, 3750)).toBeNull();
    expect(sharePersonsOf(5000, 3750)).toBeNull();
    expect(sharePersonsOf(5000, 0)).toBeNull();
    expect(sharePersonsOf(null, 3750)).toBeNull();
  });
  it("contain no dashes", () => {
    for (const s of [fareShareLineName(2), serviceFeeLineName(), termsLabel("receipt-2")]) expect(s).not.toMatch(/[\u2013\u2014]/);
  });
});
