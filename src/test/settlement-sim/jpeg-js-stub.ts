// Test stand-in for npm:jpeg-js (aliased in vitest.config.ts). submit-receipt
// decodes the stored JPEG to compute the receipt's perceptual hash. The
// simulation's "photos" (see receiptPhoto below) carry a scene id and a shot
// id in a COM segment; decode() renders a deterministic gray receipt for the
// scene, with small per-shot noise: two shots of the same receipt are
// byte-different but perceptually near (duplicate_near), a different scene is
// far, and identical bytes are an exact duplicate (duplicate_exact).

function prng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 0x1_0000_0000;
  };
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h;
}

function comment(bytes: Uint8Array): string | null {
  for (let i = 2; i + 4 < bytes.length; i++) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xfe) {
      const len = (bytes[i + 2] << 8) | bytes[i + 3];
      return new TextDecoder().decode(bytes.slice(i + 4, i + 2 + len));
    }
  }
  return null;
}

/** A fake JPEG "photo" of receipt `scene`, shot number `shot` (different bytes per shot). */
export function receiptPhoto(scene: string, shot = 1, size = { width: 1200, height: 1600 }): Uint8Array {
  const text = new TextEncoder().encode(`SIM:${scene}:${shot}`);
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, size.height >> 8, size.height & 0xff, size.width >> 8, size.width & 0xff, 0x03,
    0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01];
  const com = [0xff, 0xfe, (text.length + 2) >> 8, (text.length + 2) & 0xff, ...text];
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
  return new Uint8Array([0xff, 0xd8, ...app0, ...com, ...sof, 0xff, 0xd9]);
}

function decode(bytes: Uint8Array, _opts?: unknown): { width: number; height: number; data: Uint8Array } {
  const c = comment(bytes);
  const m = c ? /^SIM:(.+):(\d+)$/.exec(c) : null;
  if (!m) throw new Error("jpeg-js stub: not a simulation photo");
  const width = 96;
  const height = 128;
  const scene = prng(hashString(m[1]));
  const noise = prng(hashString(`${m[1]}#${m[2]}`));
  // dark table, white paper from x 16..80, y 8..120, printed rows of scene-specific darkness
  const rows: number[] = [];
  for (let r = 0; r < 28; r++) rows.push(Math.floor(scene() * 200));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const paper = x >= 16 && x < 80 && y >= 8 && y < 120;
      let v = 25;
      if (paper) {
        const row = Math.floor((y - 8) / 4);
        const ink = (x - 16) < 8 + ((rows[row] ?? 0) % 48);
        v = ink ? 255 - (rows[row] ?? 0) : 245;
      }
      v = Math.max(0, Math.min(255, v + Math.floor(noise() * 5) - 2));
      const i = (y * width + x) * 4;
      data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

export default { decode };
export { decode };
