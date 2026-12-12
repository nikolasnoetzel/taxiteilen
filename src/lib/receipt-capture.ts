// Browser side of the receipt upload (spec F.4 step 2, C/E.1 submit-receipt):
// decode the photo, refuse one that is too small, re-encode a JPEG (long edge
// at most 2048 px, quality 0.85) for the review copy, and upload it together
// with the untouched original (EXIF stays there) to the private buckets.
// Paths are fixed per attempt, so "Erneut senden" reuses them and the server
// treats a repeat as the same receipt.
import { supabase } from "@/integrations/supabase/client";

export const RECEIPT_MIN_EDGE = 320;
export const RECEIPT_MAX_EDGE = 2048;
export const RECEIPT_JPEG_QUALITY = 0.85;

export const IMAGE_TOO_SMALL = "Das Foto ist zu klein oder unscharf. Geh näher ran und halte das Handy ruhig.";
export const IMAGE_UNREADABLE = "Das Foto konnten wir nicht lesen. Bitte mach ein neues Foto.";

export class ReceiptImageError extends Error {}

const ORIGINAL_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
};

/** Extension for the receipt-originals copy, or null when the type is not kept. */
export function originalExtension(file: Pick<File, "type" | "name">): string | null {
  const byType = ORIGINAL_EXT[file.type.toLowerCase()];
  if (byType) return byType;
  const m = /\.([a-z0-9]{3,4})$/i.exec(file.name);
  const ext = m?.[1].toLowerCase();
  if (ext === "jpeg") return "jpg";
  return ext && ["jpg", "png", "webp", "heic", "heif"].includes(ext) ? ext : null;
}

/** Target size for the stored copy: long edge capped, aspect kept. */
export function scaledSize(width: number, height: number, maxEdge = RECEIPT_MAX_EDGE): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= maxEdge) return { width, height };
  const f = maxEdge / long;
  return { width: Math.round(width * f), height: Math.round(height * f) };
}

export function checkMinSize(width: number, height: number): void {
  if (Math.min(width, height) < RECEIPT_MIN_EDGE) throw new ReceiptImageError(IMAGE_TOO_SMALL);
}

async function decode(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      /* fall back to <img> (e.g. HEIC on Safari) */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new ReceiptImageError(IMAGE_UNREADABLE);
  }
}

export interface PreparedReceipt {
  /** re-encoded JPEG for the receipts bucket */
  jpeg: Blob;
  width: number;
  height: number;
  original: File;
  originalExt: string | null;
  previewUrl: string;
}

export async function prepareReceiptImage(file: File): Promise<PreparedReceipt> {
  if (!file.type.startsWith("image/") && !originalExtension(file)) throw new ReceiptImageError(IMAGE_UNREADABLE);
  const img = await decode(file);
  try {
    checkMinSize(img.width, img.height);
    const size = scaledSize(img.width, img.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new ReceiptImageError(IMAGE_UNREADABLE);
    ctx.drawImage(img.source, 0, 0, size.width, size.height);
    const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", RECEIPT_JPEG_QUALITY));
    if (!jpeg) throw new ReceiptImageError(IMAGE_UNREADABLE);
    return {
      jpeg,
      width: size.width,
      height: size.height,
      original: file,
      originalExt: originalExtension(file),
      previewUrl: URL.createObjectURL(jpeg),
    };
  } finally {
    img.close();
  }
}

export interface ReceiptPaths {
  storagePath: string;
  originalPath: string | null;
}

export function newReceiptPaths(rideId: string, originalExt: string | null): ReceiptPaths {
  return {
    storagePath: `${rideId}/${crypto.randomUUID()}.jpg`,
    originalPath: originalExt ? `${rideId}/${crypto.randomUUID()}.${originalExt}` : null,
  };
}

export function newWitnessPath(rideId: string): string {
  return `${rideId}/witness/${crypto.randomUUID()}.jpg`;
}

/** Content type of the receipt-originals copy from its extension (the bucket allows exactly these). */
const ORIGINAL_CONTENT_TYPE: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
};

export function originalContentType(path: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1].toLowerCase() ?? "";
  return ORIGINAL_CONTENT_TYPE[ext] ?? "image/jpeg";
}

export const UPLOAD_OFFLINE = "Keine Verbindung. Versuch es gleich nochmal.";
export const UPLOAD_TOO_LARGE = "Das Foto ist zu groß. Bitte mach ein neues Foto.";
export const UPLOAD_FORMAT = "Dieses Bildformat können wir nicht annehmen. Bitte mach ein Foto mit der Kamera.";
export const UPLOAD_NOT_ALLOWED = "Gerade kannst du hier kein Foto hochladen. Lade die Seite neu und versuch es nochmal.";
export const UPLOAD_FAILED = "Das Foto ist nicht angekommen. Bitte versuch es nochmal.";

/** German text for a storage error; raw (English) storage messages never reach the user. */
export function storageErrorText(error: { message?: string; statusCode?: string | number; status?: number; name?: string } | null | undefined): string {
  const status = String(error?.statusCode ?? error?.status ?? "");
  const message = error?.message ?? "";
  if (/failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(message) || error?.name === "TypeError") {
    return UPLOAD_OFFLINE;
  }
  if (status === "413" || /maximum allowed size|too large|payload/i.test(message)) return UPLOAD_TOO_LARGE;
  if (status === "415" || /mime type|not supported|invalid_mime/i.test(message)) return UPLOAD_FORMAT;
  if (status === "401" || status === "403" || /row-level security|unauthorized|not allowed/i.test(message)) return UPLOAD_NOT_ALLOWED;
  return UPLOAD_FAILED;
}

/** An object that is already there from an earlier attempt counts as uploaded. */
function alreadyThere(error: { message?: string; statusCode?: string | number } | null): boolean {
  if (!error) return false;
  return String(error.statusCode ?? "") === "409" || /exists|duplicate/i.test(error.message ?? "");
}

async function put(bucket: string, path: string, body: Blob, contentType: string): Promise<void> {
  let error: { message?: string; statusCode?: string } | null;
  try {
    ({ error } = await supabase.storage.from(bucket).upload(path, body, { contentType, upsert: false }));
  } catch (err) {
    throw new Error(storageErrorText(err as Error));
  }
  if (error && !alreadyThere(error)) throw new Error(storageErrorText(error));
}

/**
 * Both copies in parallel (F.4 step 2). The review copy is required; the
 * untouched original only adds provenance (EXIF), so when it cannot be stored
 * the receipt goes in without it (`originalUploaded: false`, submit with
 * original_path null).
 */
export async function uploadReceipt(prepared: PreparedReceipt, paths: ReceiptPaths): Promise<{ originalUploaded: boolean }> {
  const [, original] = await Promise.all([
    put("receipts", paths.storagePath, prepared.jpeg, "image/jpeg"),
    paths.originalPath
      ? put("receipt-originals", paths.originalPath, prepared.original, originalContentType(paths.originalPath)).then(
          () => true,
          () => false,
        )
      : Promise.resolve(false),
  ]);
  return { originalUploaded: original };
}

export async function uploadWitnessPhoto(prepared: PreparedReceipt, path: string): Promise<void> {
  await put("receipts", path, prepared.jpeg, "image/jpeg");
}
