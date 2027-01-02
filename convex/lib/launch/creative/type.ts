/**
 * Measuring words for the ads, from the fonts the ads are drawn with (fontData.ts). Every line is measured before it is
 * drawn, so words that don't fit are found here and never by someone looking at a finished file.
 */
import { BODY_FAMILY, BODY_TTF, HEAVY_FAMILY, HEAVY_TTF } from "./fontData";

export type Weight = "body" | "heavy";
export const FAMILY: Record<Weight, string> = { body: BODY_FAMILY, heavy: HEAVY_FAMILY };

export function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

type Metrics = { unitsPerEm: number; advance: (codePoint: number) => number | null };

/** The three tables a width needs: head (scale), cmap (letter to glyph) and hmtx (glyph to width). */
function readMetrics(bytes: Uint8Array): Metrics {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tables = new Map<string, number>();
  for (let i = 0; i < view.getUint16(4); i += 1) {
    const at = 12 + i * 16;
    tables.set(String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]), view.getUint32(at + 8));
  }
  const unitsPerEm = view.getUint16(tables.get("head")! + 18);
  const widths = view.getUint16(tables.get("hhea")! + 34);
  const hmtx = tables.get("hmtx")!;
  const cmap = tables.get("cmap")!;
  let table = -1;
  for (let i = 0; i < view.getUint16(cmap + 2); i += 1) {
    const offset = cmap + view.getUint32(cmap + 4 + i * 8 + 4);
    if (view.getUint16(offset) === 4) table = offset;
  }
  if (table < 0) throw new Error("The ad font has no letter map.");
  const segments = view.getUint16(table + 6) / 2;
  const glyph = (code: number): number => {
    for (let i = 0; i < segments; i += 1) {
      const end = view.getUint16(table + 14 + i * 2);
      if (code > end) continue;
      const start = view.getUint16(table + 16 + segments * 2 + i * 2);
      if (code < start) return 0;
      const delta = view.getUint16(table + 16 + segments * 4 + i * 2);
      const rangeAt = table + 16 + segments * 6 + i * 2;
      const range = view.getUint16(rangeAt);
      if (range === 0) return (code + delta) & 0xffff;
      const found = view.getUint16(rangeAt + range + (code - start) * 2);
      return found === 0 ? 0 : (found + delta) & 0xffff;
    }
    return 0;
  };
  const known = new Map<number, number | null>();
  return {
    unitsPerEm,
    advance: (code) => {
      if (!known.has(code)) {
        const id = code > 0xffff ? 0 : glyph(code);
        known.set(code, id === 0 ? null : view.getUint16(hmtx + Math.min(id, widths - 1) * 4));
      }
      return known.get(code)!;
    },
  };
}

const fonts: Partial<Record<Weight, Metrics>> = {};
const metricsOf = (weight: Weight) => (fonts[weight] ??= readMetrics(fromBase64(weight === "heavy" ? HEAVY_TTF : BODY_TTF)));

/** Words as the ad fonts can draw them: anything without a glyph is replaced by its plain letter, or left out. */
export function drawable(value: string): string {
  const font = metricsOf("body");
  let out = "";
  for (const letter of value.replace(/\s+/g, " ").trim()) {
    if (letter === " " || font.advance(letter.codePointAt(0)!) !== null) out += letter;
    else for (const plain of letter.normalize("NFKD")) if (font.advance(plain.codePointAt(0)!) !== null) out += plain;
  }
  return out.replace(/\s+/g, " ").trim();
}

export function widthOf(value: string, size: number, weight: Weight, tracking = 0): number {
  const font = metricsOf(weight);
  let units = 0;
  let count = 0;
  for (const letter of value) {
    units += font.advance(letter.codePointAt(0)!) ?? font.unitsPerEm * 0.5;
    count += 1;
  }
  return (units / font.unitsPerEm) * size + tracking * Math.max(0, count - 1);
}

export type Fitted = { lines: string[]; size: number; height: number; fits: boolean };

/** Breaks words into lines no wider than the box, at the largest size that fits its lines. `fits` is false when none does. */
export function fit(value: string, box: { width: number; maxLines: number; size: number; min: number; weight: Weight; leading?: number }): Fitted {
  const words = drawable(value).split(" ").filter(Boolean);
  const leading = box.leading ?? 1.12;
  const wrap = (size: number, width: number) => {
    const lines: string[] = [];
    let line = "";
    let wide = false;
    for (const word of words) {
      if (widthOf(word, size, box.weight) > width) wide = true;
      const next = line ? `${line} ${word}` : word;
      if (line && widthOf(next, size, box.weight) > width) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    if (line) lines.push(line);
    return { lines, wide };
  };
  let last: Fitted = { lines: [words.join(" ")], size: box.min, height: box.min * leading, fits: false };
  for (let size = box.size; size >= box.min; size -= 2) {
    let { lines, wide } = wrap(size, box.width);
    const fits = !wide && lines.length <= box.maxLines;
    // The same number of lines, evened out, so no word is left alone on the last one.
    if (fits && lines.length > 1) {
      for (let width = box.width * 0.97; width > box.width * 0.5; width -= box.width * 0.03) {
        const next = wrap(size, width);
        if (next.wide || next.lines.length > lines.length) break;
        ({ lines, wide } = next);
      }
    }
    last = { lines, size, height: lines.length * size * leading, fits };
    if (fits) return last;
  }
  return last;
}
