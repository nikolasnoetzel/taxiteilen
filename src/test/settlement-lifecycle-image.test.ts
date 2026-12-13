// Receipt photo helpers (spec D.8, G.1 layers 3/4/9): file sniffing, EXIF
// capture time and GPS, receipt crop, dHash, storage paths.
import { describe, expect, it } from "vitest";
import {
  cropGray,
  dHash64,
  exifInstant,
  exifTimeInWindow,
  hammingDistance,
  haversineKm,
  isReceiptPath,
  isWitnessPath,
  jpegSize,
  phashToSigned,
  readExif,
  receiptCrop,
  sha256Hex,
  sniffImageMime,
  type GrayImage,
} from "../../supabase/functions/_shared/receipt-image";

// ---------------------------------------------------------------------------
// A tiny JPEG: SOI, APP1 (Exif, little-endian TIFF), SOF0 (size), EOI.
// ---------------------------------------------------------------------------
class Tiff {
  bytes: number[] = [];
  u16(v: number) { this.bytes.push(v & 0xff, (v >> 8) & 0xff); }
  u32(v: number) { this.bytes.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff); }
}
function ascii(s: string): number[] {
  return [...s].map((c) => c.charCodeAt(0)).concat(0);
}
/** IFD entries: [tag, type, count, inline value or data bytes] */
function exifJpeg(opts: { dto?: string; offset?: string; gps?: { lat: [number, number, number]; latRef: string; lon: [number, number, number]; lonRef: string } }): Uint8Array {
  // Layout: header(8) | IFD0 | ExifIFD | GPS IFD | data
  const t = new Tiff();
  const data: number[] = [];
  const ifd0Entries = 1 + (opts.gps ? 1 : 0);
  const exifEntries = (opts.dto ? 1 : 0) + (opts.offset ? 1 : 0);
  const gpsEntries = opts.gps ? 4 : 0;
  const ifdSize = (n: number) => 2 + n * 12 + 4;
  const ifd0At = 8;
  const exifAt = ifd0At + ifdSize(ifd0Entries);
  const gpsAt = exifAt + ifdSize(exifEntries);
  const dataAt = gpsAt + (opts.gps ? ifdSize(gpsEntries) : 0);
  const put = (bytes: number[]) => { const at = dataAt + data.length; data.push(...bytes); return at; };
  // header
  t.bytes.push(0x49, 0x49); t.u16(42); t.u32(ifd0At);
  // IFD0
  t.u16(ifd0Entries);
  t.u16(0x8769); t.u16(4); t.u32(1); t.u32(exifAt);
  if (opts.gps) { t.u16(0x8825); t.u16(4); t.u32(1); t.u32(gpsAt); }
  t.u32(0);
  // Exif IFD
  t.u16(exifEntries);
  if (opts.dto) { const b = ascii(opts.dto); t.u16(0x9003); t.u16(2); t.u32(b.length); t.u32(put(b)); }
  if (opts.offset) { const b = ascii(opts.offset); t.u16(0x9011); t.u16(2); t.u32(b.length); t.u32(put(b)); }
  t.u32(0);
  // GPS IFD
  if (opts.gps) {
    const rat = (v: [number, number, number]) => {
      const r = new Tiff();
      for (const x of v) { r.u32(Math.round(x * 1000)); r.u32(1000); }
      return r.bytes;
    };
    t.u16(4);
    t.u16(1); t.u16(2); t.u32(2); t.bytes.push(opts.gps.latRef.charCodeAt(0), 0, 0, 0);
    t.u16(2); t.u16(5); t.u32(3); t.u32(put(rat(opts.gps.lat)));
    t.u16(3); t.u16(2); t.u32(2); t.bytes.push(opts.gps.lonRef.charCodeAt(0), 0, 0, 0);
    t.u16(4); t.u16(5); t.u32(3); t.u32(put(rat(opts.gps.lon)));
    t.u32(0);
  }
  const tiff = [...t.bytes, ...data];
  const app1 = [...ascii("Exif"), 0, ...tiff];
  const len = app1.length + 2;
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x01, 0x90, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 0xff, ...app1, ...sof, 0xff, 0xd9]);
}

describe("file type and size", () => {
  it("sniffs magic bytes, never the file name", () => {
    expect(sniffImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    const webp = new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ");
    expect(sniffImageMime(webp)).toBe("image/webp");
    const heic = new Uint8Array([0, 0, 0, 24, ...new TextEncoder().encode("ftypheic")]);
    expect(sniffImageMime(heic)).toBe("image/heic");
    expect(sniffImageMime(new TextEncoder().encode("%PDF-1.7"))).toBeNull();
  });

  it("reads the JPEG frame size without decoding", () => {
    expect(jpegSize(exifJpeg({}))).toEqual({ width: 400, height: 600 });
    expect(jpegSize(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull();
  });
});

describe("EXIF", () => {
  const gps = { lat: [53, 37, 48] as [number, number, number], latRef: "N", lon: [9, 59, 18] as [number, number, number], lonRef: "E" };

  it("reads capture time, offset and GPS", () => {
    const info = readExif(exifJpeg({ dto: "2026:12:14 07:42:10", offset: "+01:00", gps }));
    expect(info.dateTimeOriginal).toBe("2026:12:14 07:42:10");
    expect(info.offsetTimeOriginal).toBe("+01:00");
    expect(info.gps!.lat).toBeCloseTo(53.63, 2);
    expect(info.gps!.lon).toBeCloseTo(9.988, 2);
    expect(exifInstant(info)!.toISOString()).toBe("2026-12-14T06:42:10.000Z");
  });

  it("reads local time as Europe/Berlin when the camera wrote no offset, across DST", () => {
    expect(exifInstant({ dateTimeOriginal: "2026:12:14 07:42:10", offsetTimeOriginal: null })!.toISOString()).toBe("2026-12-14T06:42:10.000Z");
    expect(exifInstant({ dateTimeOriginal: "2026:07:14 07:42:10", offsetTimeOriginal: null })!.toISOString()).toBe("2026-07-14T05:42:10.000Z");
    expect(exifInstant({ dateTimeOriginal: "2026:13:14 07:42:10", offsetTimeOriginal: null })).toBeNull();
    expect(exifInstant({ dateTimeOriginal: null, offsetTimeOriginal: null })).toBeNull();
  });

  it("returns nulls for photos without EXIF and for garbage, never throws", () => {
    expect(readExif(exifJpeg({}))).toEqual({ dateTimeOriginal: null, offsetTimeOriginal: null, gps: null });
    expect(readExif(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0, 0]))).toEqual({ dateTimeOriginal: null, offsetTimeOriginal: null, gps: null });
    const broken = exifJpeg({ dto: "2026:12:14 07:42:10", gps }).slice(0, 40);
    expect(() => readExif(broken)).not.toThrow();
    expect(readExif(new Uint8Array(0)).gps).toBeNull();
  });

  it("checks the capture time against the ride window (soft signal)", () => {
    const t0 = new Date("2026-12-14T05:30:00Z");
    const win = { before: 30, after: 70 + 120 };
    expect(exifTimeInWindow(new Date("2026-12-14T06:42:10Z"), t0, win)).toBe(true);
    expect(exifTimeInWindow(new Date("2026-12-13T06:42:10Z"), t0, win)).toBe(false);
    expect(exifTimeInWindow(null, t0, win)).toBeNull();
  });

  it("measures distances in km", () => {
    expect(haversineKm({ lat: 54.3233, lon: 10.1228 }, { lat: 53.6304, lon: 9.9882 })).toBeGreaterThan(75);
    expect(haversineKm({ lat: 54.3233, lon: 10.1228 }, { lat: 54.3233, lon: 10.1228 })).toBe(0);
  });
});

describe("receipt crop and dHash", () => {
  /** Dark background with a bright receipt in the middle and some print on it. */
  function photo(shiftX = 0, w = 200, h = 300): GrayImage {
    const data = new Uint8Array(w * h).fill(30);
    for (let y = 60; y < 260; y++) {
      for (let x = 60 + shiftX; x < 140 + shiftX; x++) {
        const rx = x - shiftX - 60;
        // print lines of different length, like a receipt
        const line = y % 20 < 4 && rx > 6 && rx < 20 + ((y * 7) % 50);
        data[y * w + x] = line ? 70 : 235;
      }
    }
    return { width: w, height: h, data };
  }

  it("finds the bright paper area", () => {
    const rect = receiptCrop(photo());
    expect(rect.x).toBeGreaterThanOrEqual(50);
    expect(rect.x).toBeLessThanOrEqual(64);
    expect(rect.width).toBeGreaterThan(70);
    expect(rect.width).toBeLessThan(100);
    expect(rect.height).toBeGreaterThan(180);
  });

  it("falls back to the whole frame without contrast", () => {
    const flat: GrayImage = { width: 50, height: 50, data: new Uint8Array(2500).fill(128) };
    expect(receiptCrop(flat)).toEqual({ x: 0, y: 0, width: 50, height: 50 });
  });

  it("gives the same receipt photographed at another position (almost) the same hash", () => {
    const a = photo(0), b = photo(25);
    const ha = dHash64(cropGray(a, receiptCrop(a)));
    const hb = dHash64(cropGray(b, receiptCrop(b)));
    expect(hammingDistance(ha, hb)).toBeLessThanOrEqual(6);
    const other: GrayImage = { width: 200, height: 300, data: new Uint8Array(60000).map((_, i) => (i * 37) % 251) };
    expect(hammingDistance(ha, dHash64(other))).toBeGreaterThan(10);
  });

  it("stores the 64 hash bits as a signed bigint", () => {
    expect(phashToSigned(0xffffffffffffffffn)).toBe("-1");
    expect(phashToSigned(0x7fffffffffffffffn)).toBe("9223372036854775807");
    expect(BigInt.asUintN(64, BigInt(phashToSigned(0x8000000000000001n)))).toBe(0x8000000000000001n);
    expect(hammingDistance(0n, 0xffffffffffffffffn)).toBe(64);
    expect(hammingDistance(BigInt(phashToSigned(0xf0n)), 0xf1n)).toBe(1);
  });

  it("hashes bytes with SHA-256", async () => {
    expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("storage paths (D.8)", () => {
  const ride = "6f1c2a9e-3b7d-4c11-9a0e-2d5f8b7c4e10";
  const file = "0b8e8c55-1f2a-4c3d-9e8f-7a6b5c4d3e2f";
  it("accepts only {ride}/{uuid}.{ext} of this ride", () => {
    expect(isReceiptPath(`${ride}/${file}.jpg`, ride, ["jpg", "jpeg"])).toBe(true);
    expect(isReceiptPath(`${ride}/${file}.png`, ride, ["jpg", "jpeg"])).toBe(false);
    expect(isReceiptPath(`${file}/${file}.jpg`, ride, ["jpg"])).toBe(false);
    expect(isReceiptPath(`${ride}/../${file}.jpg`, ride, ["jpg"])).toBe(false);
    expect(isReceiptPath(`${ride}/witness/${file}.jpg`, ride, ["jpg"])).toBe(false);
    expect(isReceiptPath(42, ride, ["jpg"])).toBe(false);
  });

  it("keeps witness photos in their own folder", () => {
    expect(isWitnessPath(`${ride}/witness/${file}.jpg`, ride)).toBe(true);
    expect(isWitnessPath(`${ride}/${file}.jpg`, ride)).toBe(false);
    expect(isWitnessPath(`${ride}/witness/${file}.gif`, ride)).toBe(false);
  });
});
