// Rules version 2 numbers shown in the app and on the SEO pages (D2.A.6):
// Kiel -> Hamburg Airport, Richtpreis 160 EUR, 4 seats, 20 % buffer.
import { describe, expect, it } from "vitest";
import {
  aboveCapExampleFare,
  democraticTerms,
  exampleFares,
  maxTopupCents,
  maxTotalCents,
  outcomeAtFare,
  personRange,
  upfrontOf,
} from "@/lib/settlement-v2";
import { receiptSeatPrice } from "@/content/prices";
import { getSnapRoute } from "@/content/snapshot";

const kiel = democraticTerms(16_000, 4, { fareLowCents: 14_900, fareHighCents: 17_000 });

describe("democratic settlement math (Kiel 160 EUR, 4 seats)", () => {
  it("freezes the terms of D2.A.6", () => {
    expect(kiel.seatShareCents).toBe(4_000);
    expect(kiel.rCapCents).toBe(19_200);
    expect(kiel.seatCapCents).toBe(4_800);
    expect(kiel.rMaxCents).toBe(24_000);
    expect(upfrontOf(kiel, 1)).toEqual({ shareCents: 4_000, feeCents: 600, bufferCents: 920, todayCents: 5_520, expectedCents: 4_600 });
    expect(maxTotalCents(kiel, 1)).toBe(6_900);
    expect(maxTopupCents(kiel, 1)).toBe(1_380);
    expect(personRange(kiel, 1)).toEqual({ lowCents: 4_284, highCents: 4_888 });
  });

  it("settles the example table: 120, 160, 192, 210 and 250 EUR", () => {
    expect(exampleFares(kiel)).toEqual([12_000, 16_000, 19_200, 21_000]);
    expect(aboveCapExampleFare(kiel)).toBe(21_000);
    const at = (f: number) => outcomeAtFare(kiel, 1, f);
    expect([at(12_000).payCents, at(12_000).refundCents, at(12_000).topupCents]).toEqual([3_450, 2_070, 0]);
    expect([at(16_000).payCents, at(16_000).refundCents]).toEqual([4_600, 920]);
    expect([at(19_200).payCents, at(19_200).refundCents]).toEqual([5_520, 0]);
    expect(at(21_000)).toMatchObject({ payCents: 6_038, refundCents: 0, topupCents: 518, topupShareCents: 450, topupFeeCents: 68 });
    expect(at(25_000)).toMatchObject({ payCents: 6_900, topupCents: 1_380, topupShareCents: 1_200, topupFeeCents: 180, aboveLimit: true });
  });

  it("waives a top-up below 0,50 EUR and rounds seat shares up", () => {
    expect(outcomeAtFare(kiel, 1, 19_201)).toMatchObject({ topupCents: 0, waivedCents: 1, payCents: 5_520 });
    expect(outcomeAtFare(kiel, 1, 16_001)).toMatchObject({ seatShareCents: 4_001, payCents: 4_601, refundCents: 919 });
  });

  it("matches the other Kiel cases of D2.A.6", () => {
    expect(upfrontOf(kiel, 2).todayCents).toBe(11_040);
    expect(outcomeAtFare(kiel, 2, 21_000).topupCents).toBe(1_035);
    const fromHub = democraticTerms(21_000, 4, { fareLowCents: 15_900, fareHighCents: 23_000 });
    expect(upfrontOf(fromHub, 1)).toMatchObject({ todayCents: 7_245, expectedCents: 6_038 });
    expect(maxTotalCents(fromHub, 1)).toBe(9_056);
    expect(maxTopupCents(fromHub, 1)).toBe(1_811);
    expect(personRange(fromHub, 1)).toEqual({ lowCents: 4_571, highCents: 6_613 });
    const muc = democraticTerms(9_600, 4);
    expect(upfrontOf(muc, 1)).toMatchObject({ todayCents: 3_312, expectedCents: 2_760 });
    expect(outcomeAtFare(muc, 1, 12_600)).toMatchObject({ topupCents: 311, topupShareCents: 270, topupFeeCents: 41 });
  });

  it("feeds the SEO pages from the route snapshot", () => {
    const p = receiptSeatPrice(getSnapRoute("HAM:kiel")!.pricing, "to_hub", 4);
    expect(p).toMatchObject({ richtpreisCents: 16_000, todayCents: 5_520, expectedCents: 4_600, maxCents: 6_900, rangeLowCents: 4_284, rangeHighCents: 4_888, aboveCapFareCents: 21_000, aboveCapTopupCents: 518 });
  });
});
