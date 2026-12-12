// Pure helpers for receipt photos (spec D.8, G.1 layers 3, 4 and 9): file
// type sniffing, the EXIF fields we keep as derived values (capture time and
// "taken near the route end"), the receipt crop and its 64-bit dHash.
// No Deno or npm imports: submit-receipt decodes the JPEG (npm:jpeg-js) and
// hands the pixels in; vitest runs the same code.

export type SniffedMime = "image/jpeg" | "image/png" | "image/webp" | "image/heic" | "image/heif";

/** File type from the magic bytes (never trust the client's content type). */
export function sniffImageMime(bytes: Uint8Array): SniffedMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "image/webp";
  if (bytes.length >= 12 && ascii(bytes, 4, 4) === "ftyp") {
    const brand = ascii(bytes, 8, 4);
    if (["heic", "heix", "heim", "heis", "hevc", "hevx"].includes(brand)) return "image/heic";
    if (["mif1", "msf1", "heif"].includes(brand)) return "image/heif";
  }
  return null;
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let s = "";
  for (let i = offset; i < offset + length && i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

/** JPEG frame size from the SOF marker, without decoding (null if not found). */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (sniffImageMime(bytes) !== "image/jpeg") return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) { i++; continue; }
    const marker = bytes[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    // SOF0..SOF15 except DHT (C4), JPG (C8), DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}

// ---------------------------------------------------------------------------
// EXIF (DateTimeOriginal, OffsetTimeOriginal, GPS position)
// ---------------------------------------------------------------------------

export interface ExifInfo {
  /** "YYYY:MM:DD HH:MM:SS" as written by the camera (local time) */
  dateTimeOriginal: string | null;
  /** "+01:00" when the camera wrote OffsetTimeOriginal */
  offsetTimeOriginal: string | null;
  gps: { lat: number; lon: number } | null;
}

const NO_EXIF: ExifInfo = { dateTimeOriginal: null, offsetTimeOriginal: null, gps: null };

/** Locate the TIFF header of the EXIF block in JPEG, PNG, WebP or HEIC bytes. */
function findTiff(bytes: Uint8Array): number | null {
  const mime = sniffImageMime(bytes);
  if (mime === "image/jpeg") {
    let i = 2;
    while (i + 4 < bytes.length && bytes[i] === 0xff) {
      const marker = bytes[i + 1];
      const len = (bytes[i + 2] << 8) | bytes[i + 3];
      if (marker === 0xda || len < 2) break; // start of scan: no more metadata
      if (marker === 0xe1 && ascii(bytes, i + 4, 6) === "Exif\0\0") return i + 10;
      i += 2 + len;
    }
    return null;
  }
  if (mime === "image/png") {
    let i = 8;
    while (i + 8 <= bytes.length) {
      const len = ((bytes[i] << 24) >>> 0) + (bytes[i + 1] << 16) + (bytes[i + 2] << 8) + bytes[i + 3];
      const type = ascii(bytes, i + 4, 4);
      if (type === "eXIf") return i + 8;
      if (type === "IEND") break;
      i += 12 + len;
    }
    return null;
  }
  if (mime === "image/webp") {
    let i = 12;
    while (i + 8 <= bytes.length) {
      const type = ascii(bytes, i, 4);
      const len = bytes[i + 4] | (bytes[i + 5] << 8) | (bytes[i + 6] << 16) | ((bytes[i + 7] << 24) >>> 0);
      if (type === "EXIF") {
        const start = i + 8;
        return ascii(bytes, start, 6) === "Exif\0\0" ? start + 6 : start;
      }
      i += 8 + len + (len % 2);
    }
    return null;
  }
  // HEIC/HEIF (and anything else): the Exif item usually carries the
  // "Exif\0\0" prefix before its TIFF header. Scan the first 4 MB for it.
  const limit = Math.min(bytes.length - 10, 4 * 1024 * 1024);
  for (let i = 0; i < limit; i++) {
    if (bytes[i] === 0x45 && ascii(bytes, i, 6) === "Exif\0\0") {
      const t = i + 6;
      const order = ascii(bytes, t, 2);
      if (order === "II" || order === "MM") return t;
    }
  }
  return null;
}

/** Parse the EXIF fields we use. Malformed data yields nulls, never an exception. */
export function readExif(bytes: Uint8Array): ExifInfo {
  try {
    const tiff = findTiff(bytes);
    if (tiff === null || tiff + 8 > bytes.length) return NO_EXIF;
    const order = ascii(bytes, tiff, 2);
    if (order !== "II" && order !== "MM") return NO_EXIF;
    const le = order === "II";
    const u16 = (o: number) => {
      const a = tiff + o;
      if (a + 2 > bytes.length) throw new Error("eof");
      return le ? bytes[a] | (bytes[a + 1] << 8) : (bytes[a] << 8) | bytes[a + 1];
    };
    const u32 = (o: number) => {
      const a = tiff + o;
      if (a + 4 > bytes.length) throw new Error("eof");
      return le
        ? (bytes[a] | (bytes[a + 1] << 8) | (bytes[a + 2] << 16) | (bytes[a + 3] << 24)) >>> 0
        : ((bytes[a] << 24) | (bytes[a + 1] << 16) | (bytes[a + 2] << 8) | bytes[a + 3]) >>> 0;
    };
    if (u16(2) !== 42) return NO_EXIF;

    type Entry = { tag: number; type: number; count: number; valueOffset: number };
    const readIfd = (offset: number): Map<number, Entry> => {
      const map = new Map<number, Entry>();
      if (offset <= 0 || tiff + offset + 2 > bytes.length) return map;
      const n = u16(offset);
      for (let k = 0; k < n && k < 512; k++) {
        const e = offset + 2 + k * 12;
        const type = u16(e + 2);
        const count = u32(e + 4);
        const size = ({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 } as Record<number, number>)[type] ?? 1;
        const inline = size * count <= 4;
        map.set(u16(e), { tag: u16(e), type, count, valueOffset: inline ? e + 8 : u32(e + 8) });
      }
      return map;
    };
    const str = (e: Entry | undefined): string | null => {
      if (!e || e.type !== 2) return null;
      let s = "";
      for (let k = 0; k < e.count && k < 64; k++) {
        const c = bytes[tiff + e.valueOffset + k];
        if (c === 0 || c === undefined) break;
        s += String.fromCharCode(c);
      }
      return s.trim() || null;
    };
    const rationals = (e: Entry | undefined): number[] | null => {
      if (!e || e.type !== 5 || e.count < 3) return null;
      const out: number[] = [];
      for (let k = 0; k < 3; k++) {
        const num = u32(e.valueOffset + k * 8);
        const den = u32(e.valueOffset + k * 8 + 4);
        if (den === 0) return null;
        out.push(num / den);
      }
      return out;
    };

    const ifd0 = readIfd(u32(4));
    const exifPtr = ifd0.get(0x8769);
    const exif = exifPtr ? readIfd(u32(exifPtr.valueOffset)) : new Map<number, Entry>();
    const dto = str(exif.get(0x9003)) ?? str(ifd0.get(0x0132));
    const offset = str(exif.get(0x9011));

    let gps: ExifInfo["gps"] = null;
    const gpsPtr = ifd0.get(0x8825);
    if (gpsPtr) {
      const g = readIfd(u32(gpsPtr.valueOffset));
      const lat = rationals(g.get(2));
      const lon = rationals(g.get(4));
      const latRef = str(g.get(1));
      const lonRef = str(g.get(3));
      if (lat && lon) {
        const toDeg = (v: number[]) => v[0] + v[1] / 60 + v[2] / 3600;
        const la = toDeg(lat) * (latRef === "S" ? -1 : 1);
        const lo = toDeg(lon) * (lonRef === "W" ? -1 : 1);
        if (Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180 && (la !== 0 || lo !== 0)) {
          gps = { lat: la, lon: lo };
        }
      }
    }
    return {
      dateTimeOriginal: dto && /^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}/.test(dto) ? dto.slice(0, 19) : null,
      offsetTimeOriginal: offset && /^[+-]\d{2}:\d{2}$/.test(offset) ? offset : null,
      gps,
    };
  } catch {
    return NO_EXIF;
  }
}

/** Offset of Europe/Berlin at an instant, in minutes (+60 / +120). */
function berlinOffsetMinutes(utcMs: number): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - utcMs) / 60_000);
}

/**
 * The capture instant of an EXIF time. With OffsetTimeOriginal it is exact;
 * without, the camera's local time is read as Europe/Berlin (our rides are in
 * Germany; a phone on another time zone just fails the soft check).
 */
export function exifInstant(info: Pick<ExifInfo, "dateTimeOriginal" | "offsetTimeOriginal">): Date | null {
  const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(info.dateTimeOriginal ?? "");
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const local = Date.UTC(y, mo - 1, d, h, mi, s);
  if (info.offsetTimeOriginal) {
    const om = /^([+-])(\d{2}):(\d{2})$/.exec(info.offsetTimeOriginal);
    if (om) {
      const minutes = (Number(om[2]) * 60 + Number(om[3])) * (om[1] === "-" ? -1 : 1);
      return new Date(local - minutes * 60_000);
    }
  }
  // Two passes settle the DST edges (the offset at the guessed instant).
  let guess = local - 60 * 60_000;
  for (let i = 0; i < 2; i++) guess = local - berlinOffsetMinutes(guess) * 60_000;
  return new Date(guess);
}

/** Great-circle distance in km. */
export function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = (v: number) => (v * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * G.1 layer 9 (soft): EXIF capture time inside the ride window
 * T0' - before .. T0' + after (the same window as receipt_time_read).
 * null when the photo carries no capture time.
 */
export function exifTimeInWindow(
  captured: Date | null,
  effectiveDeparture: Date,
  window: { before: number; after: number },
): boolean | null {
  if (!captured) return null;
  const t = captured.getTime();
  return t >= effectiveDeparture.getTime() - window.before * 60_000 && t <= effectiveDeparture.getTime() + window.after * 60_000;
}

// ---------------------------------------------------------------------------
// Pixels: gray scale, receipt crop, dHash
// ---------------------------------------------------------------------------

export interface GrayImage {
  width: number;
  height: number;
  /** one byte per pixel, row major */
  data: Uint8Array;
}

/** RGBA (jpeg-js output) to 8-bit luma (BT.601). */
export function toGray(rgba: Uint8Array, width: number, height: number): GrayImage {
  const data = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < data.length; i++, p += 4) {
    data[i] = (rgba[p] * 299 + rgba[p + 1] * 587 + rgba[p + 2] * 114 + 500) / 1000;
  }
  return { width, height, data };
}

/** Box-filter downscale to w x h (area average). */
export function resizeGray(img: GrayImage, w: number, h: number): GrayImage {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * img.height) / h);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * img.height) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * img.width) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * img.width) / w));
      let sum = 0;
      for (let yy = y0; yy < y1; yy++) {
        const row = yy * img.width;
        for (let xx = x0; xx < x1; xx++) sum += img.data[row + xx];
      }
      out[y * w + x] = Math.round(sum / ((y1 - y0) * (x1 - x0)));
    }
  }
  return { width: w, height: h, data: out };
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Otsu threshold of a gray image. */
function otsu(data: Uint8Array): number {
  const hist = new Array<number>(256).fill(0);
  for (const v of data) hist[v]++;
  const total = data.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 127;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += i * hist[i];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      threshold = i;
    }
  }
  return threshold;
}

/**
 * The receipt region: bounding box of the largest bright connected area on a
 * coarse grid (paper is brighter than the background). Falls back to the
 * whole image when that area is under 10 % or over 98 % of the frame, or the
 * image has no contrast. A simplification of spec E.1 "largest bright
 * quadrilateral": no perspective correction; the dHash is a soft signal only.
 */
export function receiptCrop(img: GrayImage, grid = 96): CropRect {
  const full: CropRect = { x: 0, y: 0, width: img.width, height: img.height };
  if (img.width < 16 || img.height < 16) return full;
  const scale = grid / Math.max(img.width, img.height);
  const gw = Math.max(8, Math.round(img.width * scale));
  const gh = Math.max(8, Math.round(img.height * scale));
  const small = resizeGray(img, gw, gh);
  let min = 255;
  let max = 0;
  for (const v of small.data) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (max - min < 32) return full;
  const th = otsu(small.data);
  const seen = new Uint8Array(gw * gh);
  let bestCount = 0;
  let bestBox: [number, number, number, number] | null = null;
  const queue = new Int32Array(gw * gh);
  for (let start = 0; start < gw * gh; start++) {
    if (seen[start] || small.data[start] <= th) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    seen[start] = 1;
    let count = 0;
    let x0 = gw, y0 = gh, x1 = 0, y1 = 0;
    while (head < tail) {
      const p = queue[head++];
      count++;
      const x = p % gw;
      const y = (p - x) / gw;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      const neighbours = [x > 0 ? p - 1 : -1, x < gw - 1 ? p + 1 : -1, y > 0 ? p - gw : -1, y < gh - 1 ? p + gw : -1];
      for (const q of neighbours) {
        if (q >= 0 && !seen[q] && small.data[q] > th) {
          seen[q] = 1;
          queue[tail++] = q;
        }
      }
    }
    if (count > bestCount) {
      bestCount = count;
      bestBox = [x0, y0, x1, y1];
    }
  }
  if (!bestBox) return full;
  const [bx0, by0, bx1, by1] = bestBox;
  const boxArea = (bx1 - bx0 + 1) * (by1 - by0 + 1);
  if (boxArea < 0.1 * gw * gh || boxArea > 0.98 * gw * gh) return full;
  const sx = img.width / gw;
  const sy = img.height / gh;
  const x = Math.max(0, Math.floor(bx0 * sx));
  const y = Math.max(0, Math.floor(by0 * sy));
  const width = Math.min(img.width - x, Math.ceil((bx1 + 1) * sx) - x);
  const height = Math.min(img.height - y, Math.ceil((by1 + 1) * sy) - y);
  return width >= 8 && height >= 8 ? { x, y, width, height } : full;
}

export function cropGray(img: GrayImage, rect: CropRect): GrayImage {
  const data = new Uint8Array(rect.width * rect.height);
  for (let y = 0; y < rect.height; y++) {
    const src = (rect.y + y) * img.width + rect.x;
    data.set(img.data.subarray(src, src + rect.width), y * rect.width);
  }
  return { width: rect.width, height: rect.height, data };
}

/** 64-bit difference hash: 9x8 average-downscaled, left < right per row. */
export function dHash64(img: GrayImage): bigint {
  const small = resizeGray(img, 9, 8);
  let hash = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      hash = (hash << 1n) | (small.data[y * 9 + x] < small.data[y * 9 + x + 1] ? 1n : 0n);
    }
  }
  return hash;
}

/** receipts.phash is a signed bigint: the 64 hash bits as two's complement, as a decimal string. */
export function phashToSigned(hash: bigint): string {
  const v = BigInt.asIntN(64, hash);
  return v.toString();
}

export function hammingDistance(a: bigint, b: bigint): number {
  let x = BigInt.asUintN(64, a ^ b);
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}

/** Hex SHA-256 (Web Crypto: Deno and Node 20). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Storage paths of a submission: `{ride}/{uuid}.{ext}` (D.8), never `{ride}/witness/...`. */
export function isReceiptPath(path: unknown, rideId: string, exts: readonly string[]): path is string {
  if (typeof path !== "string" || path.length > 200) return false;
  const m = /^([0-9a-f-]{36})\/([0-9a-f-]{36})\.([a-z0-9]{3,4})$/.exec(path);
  return !!m && m[1] === rideId && exts.includes(m[3]);
}

/** Witness meter photo path: `{ride}/witness/{uuid}.jpg`. */
export function isWitnessPath(path: unknown, rideId: string): path is string {
  if (typeof path !== "string" || path.length > 200) return false;
  const m = /^([0-9a-f-]{36})\/witness\/([0-9a-f-]{36})\.(jpg|jpeg|png|webp)$/.exec(path);
  return !!m && m[1] === rideId;
}
