// Review fixes in the pure view helpers (settlement: review fixes).
import { describe, expect, it } from "vitest";
import { isNoReceiptHold, settlementTerms } from "@/lib/settlement";
import {
  chipOf,
  exampleRows,
  initiatorStatusText,
  outcomeAt,
  receiptAmountProblems,
  uploadPreview,
  uploadPreviewText,
} from "@/lib/settlement-view";
import {
  originalContentType,
  storageErrorText,
  UPLOAD_FAILED,
  UPLOAD_FORMAT,
  UPLOAD_OFFLINE,
  UPLOAD_TOO_LARGE,
} from "@/lib/receipt-capture";
import { inNoReceiptHold } from "../../supabase/functions/_shared/settlement-cron";

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");
// Pinned to the v1 rules (10 % buffer, capped at R_cap): legacy rides keep this math.
const kiel = settlementTerms(15000, 4, 15, 10, { rulesVersion: 1 });

describe("U1: one no-receipt hold predicate", () => {
  it("hold, or 'kein Beleg' declared with no receipt; the cron uses the same rule", () => {
    expect(isNoReceiptHold({ status: "no_receipt_hold", receiptsCount: 0, noReceiptDeclared: false })).toBe(true);
    expect(isNoReceiptHold({ status: "escalated", receiptsCount: 0, noReceiptDeclared: true })).toBe(true);
    expect(isNoReceiptHold({ status: "escalated", receiptsCount: 1, noReceiptDeclared: true })).toBe(false);
    expect(isNoReceiptHold({ status: "escalated", receiptsCount: 0, noReceiptDeclared: false })).toBe(false);
    expect(isNoReceiptHold({ status: "in_review", receiptsCount: 0, noReceiptDeclared: true })).toBe(false);
    expect(inNoReceiptHold({ status: "escalated", receiptsCount: 0, escalationReasons: ["no_receipt_declared"] })).toBe(true);
    expect(inNoReceiptHold({ status: "escalated", receiptsCount: 1, escalationReasons: ["no_receipt_declared"] })).toBe(false);
  });

  it("initiator text after 'kein Beleg' talks about the missing receipt", () => {
    expect(plain(initiatorStatusText({ status: "escalated", noReceiptHold: true, richtpreisCents: 15000, expectedAtRichtpreisCents: 11250, noReceiptCapCents: 13000 })!))
      .toBe("Dein Beleg fehlt. Danach rechnen wir ohne Beleg mit höchstens 130,00 € ab.");
  });
});

describe("U4/U5: above the cap the distributed amount is min(F, R_cap)", () => {
  it("upload preview says what is distributed and that the rest stays with the initiator", () => {
    const p = uploadPreview({ terms: kiel, totalCents: 19000, tipCents: 0, privateExtraCents: 0, otherPersons: 3 })!;
    expect(p).toMatchObject({ sharedCents: 19000, countedCents: 16500, seatShareCents: 4125, payoutCents: 12375 });
    expect(plain(uploadPreviewText(p))).toBe(
      "Verteilt werden 165,00 € (Beleg 190,00 €, den Rest trägst du). Pro Platz 41,25 €. Du bekommst voraussichtlich 123,75 €. Deine Mitfahrer bekommen pro Platz 0,00 € zurück.",
    );
    const below = uploadPreview({ terms: kiel, totalCents: 12000, tipCents: 0, privateExtraCents: 0, otherPersons: 3 })!;
    expect(below.countedCents).toBe(12000);
    expect(plain(uploadPreviewText(below))).toMatch(/^Verteilt werden 120,00 €\. Pro Platz/);
  });

  it("approved text shows the counted amount", () => {
    expect(plain(initiatorStatusText({ status: "approved", richtpreisCents: 15000, expectedAtRichtpreisCents: 11250, sharedCents: 19000, countedCents: 16500 })!))
      .toBe("Freigegeben: 165,00 € (Beleg 190,00 €, über der Puffergrenze trägst du den Rest).");
    expect(plain(initiatorStatusText({ status: "approved", richtpreisCents: 15000, expectedAtRichtpreisCents: 11250, sharedCents: 12000, countedCents: 12000 })!))
      .toBe("Freigegeben: 120,00 €.");
  });
});

describe("U6: amount problems are named per field", () => {
  it("tip at or above the total, private part at or above the fare", () => {
    expect(receiptAmountProblems({ totalCents: 12000, tipCents: 12000, privateExtraCents: null }).tip).toBe("Das Trinkgeld kann nicht höher sein als der Betrag.");
    expect(receiptAmountProblems({ totalCents: 12000, tipCents: 500, privateExtraCents: null }).tip).toBeNull();
    expect(receiptAmountProblems({ totalCents: 12000, tipCents: 0, privateExtraCents: 13000 }).privateExtra).toBe("Dein privater Teil kann nicht höher sein als der Fahrpreis.");
    expect(receiptAmountProblems({ totalCents: 12000, tipCents: 0, privateExtraCents: 2000 }).privateExtra).toBeNull();
  });
});

describe("U11: example labels are exact (PAngV)", () => {
  it("Lübeck large vehicle: cap 190,30 € is labelled as such and pays nothing back from there", () => {
    const luebeck = settlementTerms(17300, 6, 15, 10, { rulesVersion: 1 });
    expect(luebeck.rCapCents).toBe(19030);
    const rows = exampleRows(luebeck, 1).map((r) => plain(r.label));
    expect(rows).toEqual(["Taxi kostet 138,40 €", "Taxi kostet 173 €", "Taxi kostet ab 190,30 €"]);
    expect(outcomeAt(luebeck, 1, 19030).refundCents).toBe(0);
    expect(plain(exampleRows(kiel, 1)[2].label)).toBe("Taxi kostet ab 165 €");
  });
});

describe("U3: dashboard chip for a refund that did not go through", () => {
  it("refund_delayed is not 'Erstattet'", () => {
    expect(plain(chipOf({ chip: "refund_delayed", due_at: null, amount_cents: 1294 })!.label)).toBe("Erstattung verzögert (12,94 €)");
  });
});

describe("U7/U8: storage errors in German, original content type from the extension", () => {
  it("maps network, size and format errors", () => {
    expect(storageErrorText({ message: "Failed to fetch" })).toBe(UPLOAD_OFFLINE);
    expect(storageErrorText({ message: "The object exceeded the maximum allowed size", statusCode: "413" })).toBe(UPLOAD_TOO_LARGE);
    expect(storageErrorText({ message: "mime type application/octet-stream is not supported", statusCode: "415" })).toBe(UPLOAD_FORMAT);
    expect(storageErrorText({ message: "Internal Server Error", statusCode: "500" })).toBe(UPLOAD_FAILED);
  });

  it("derives the bucket's allowed type from the path, never octet-stream", () => {
    expect(originalContentType("g/x.heic")).toBe("image/heic");
    expect(originalContentType("g/x.HEIF")).toBe("image/heif");
    expect(originalContentType("g/x.jpg")).toBe("image/jpeg");
    expect(originalContentType("g/x.png")).toBe("image/png");
  });
});
