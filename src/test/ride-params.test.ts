// URL parameters of the app pages (src/lib/ride-params.ts).
import { describe, expect, it } from "vitest";
import { createRideHref, isIsoDay, isUuid, parseDirection, searchHref } from "@/lib/ride-params";

const ROUTE = "fe421522-4c94-4536-87d9-6ae61c7b03cd";

describe("isUuid", () => {
  it("accepts the ids our links carry", () => {
    expect(isUuid(ROUTE)).toBe(true);
    expect(isUuid(ROUTE.toUpperCase())).toBe(true);
    expect(isUuid("00000000-0000-0000-0000-000000000000")).toBe(true);
  });

  it("rejects what PostgREST would answer with a 400", () => {
    for (const bad of ["not-a-uuid", "", `${ROUTE}x`, ROUTE.slice(1), ROUTE.replace(/-/g, ""), `{${ROUTE}}`, null, undefined]) {
      expect(isUuid(bad)).toBe(false);
    }
  });
});

describe("parseDirection", () => {
  it("keeps the two directions only", () => {
    expect(parseDirection("to_hub")).toBe("to_hub");
    expect(parseDirection("from_hub")).toBe("from_hub");
    expect(parseDirection("TO_HUB")).toBeUndefined();
    expect(parseDirection("")).toBeUndefined();
    expect(parseDirection(null)).toBeUndefined();
  });
});

describe("isIsoDay", () => {
  it("accepts real calendar days", () => {
    expect(isIsoDay("2026-12-20")).toBe(true);
    expect(isIsoDay("2028-02-29")).toBe(true);
  });

  it("rejects malformed and impossible days", () => {
    for (const bad of ["2026-02-30", "2026-13-01", "2026-12-1", "20.12.2026", "2026-12-20T00:00", "", null, undefined]) {
      expect(isIsoDay(bad)).toBe(false);
    }
  });
});

describe("createRideHref / searchHref", () => {
  it("keeps route, direction and day", () => {
    expect(createRideHref({ routeId: ROUTE, direction: "from_hub", date: "2026-12-20" })).toBe(
      `/fahrt-erstellen?route=${ROUTE}&richtung=from_hub&datum=2026-12-20`,
    );
    expect(searchHref({ routeId: ROUTE, direction: "from_hub" })).toBe(`/suche?route=${ROUTE}&richtung=from_hub`);
  });

  it("defaults the direction like the search form and works without a route", () => {
    expect(createRideHref({ routeId: ROUTE })).toBe(`/fahrt-erstellen?route=${ROUTE}&richtung=to_hub`);
    expect(createRideHref({ date: "2026-12-20" })).toBe("/fahrt-erstellen?datum=2026-12-20");
    expect(createRideHref({})).toBe("/fahrt-erstellen");
    expect(searchHref({})).toBe("/suche");
  });
});
