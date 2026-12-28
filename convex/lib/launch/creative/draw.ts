/**
 * Drawing the eight images. Pure: the same brand and concept always give the same SVG, which raster.ts turns into pixels.
 * Each layout is its own composition with its own art, in the company's color. Everything on it is measured first
 * (type.ts); anything that doesn't fit is reported in `problems`, and the file isn't delivered.
 */
import { printedAddress, type Concept, type Layout } from "./concepts";
import { drawable, FAMILY, fit, widthOf, type Weight } from "./type";

export type Logo = { data: string; width: number; height: number };
export type Brand = { company: string; color: string; accent: string; logo: Logo | null };
export type Drawn = { svg: string; width: number; height: number; problems: string[] };

export const IMAGE_SIZE = { width: 1080, height: 1350 } as const;

// ── Color ────────────────────────────────────────────────────────────────────────────────

type Hsl = [number, number, number];
function toHsl(hex: string): Hsl {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function toHex([h, s, l]: Hsl): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r, g, b].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("")}`;
}
export function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

export type Palette = { brand: string; deep: string; mid: string; soft: string; paper: string; ink: string; accent: string; onBrand: string; onDeep: string; onAccent: string };
export function paletteOf(brand: Pick<Brand, "color" | "accent">): Palette {
  const color = /^#[0-9a-f]{6}$/i.test(brand.color) ? brand.color.toLowerCase() : "#2f5d8a";
  const [h, s, l] = toHsl(color);
  const grey = s < 0.08;
  const ink = toHex([h, grey ? 0 : Math.min(s, 0.35), 0.11]);
  const on = (back: string) => (contrast("#ffffff", back) >= 4.5 ? "#ffffff" : ink);
  const deep = toHex([h, grey ? 0 : Math.min(0.62, Math.max(s, 0.3)), Math.min(0.2, l)]);
  let accent = /^#[0-9a-f]{6}$/i.test(brand.accent) ? brand.accent.toLowerCase() : color;
  // An accent that can't be told from the brand color or the paper gives way to a warm neutral.
  if (contrast(accent, color) < 1.35 || contrast(accent, deep) < 3) accent = toHex([(h + 150) % 360, 0.72, 0.68]);
  return {
    brand: color, deep, mid: toHex([h, grey ? 0 : Math.min(s, 0.5), 0.36]), soft: toHex([h, grey ? 0 : Math.min(s, 0.55), 0.86]), paper: toHex([h, grey ? 0 : Math.min(s, 0.45), 0.965]), ink,
    accent, onBrand: on(color), onDeep: "#ffffff", onAccent: on(accent),
  };
}

// ── Pieces ───────────────────────────────────────────────────────────────────────────────

const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const n = (value: number) => Math.round(value * 100) / 100;
export const rect = (x: number, y: number, w: number, h: number, fill: string, r = 0, more = "") => `<rect x="${n(x)}" y="${n(y)}" width="${n(Math.max(0, w))}" height="${n(Math.max(0, h))}" rx="${r}" fill="${fill}" ${more}/>`;
export const circle = (x: number, y: number, r: number, fill: string, more = "") => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(Math.max(0, r))}" fill="${fill}" ${more}/>`;
export const line = (x1: number, y1: number, x2: number, y2: number, stroke: string, width: number) => `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round"/>`;
export const path = (d: string, fill: string, more = "") => `<path d="${d}" fill="${fill}" ${more}/>`;
export const group = (inner: string, more = "") => `<g ${more}>${inner}</g>`;
export const words = (value: string, x: number, y: number, size: number, weight: Weight, fill: string, anchor: "start" | "middle" | "end" = "start") =>
  `<text x="${n(x)}" y="${n(y)}" font-family="${FAMILY[weight]}" font-size="${n(size)}" fill="${fill}" text-anchor="${anchor}">${esc(value)}</text>`;
export const tick = (x: number, y: number, size: number, stroke: string, width: number) => `<path d="M${n(x)} ${n(y + size * 0.52)} l${n(size * 0.34)} ${n(size * 0.34)} l${n(size * 0.62)} ${n(-size * 0.72)}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;

/** One piece of a layout being built, noting what didn't fit. */
export class Sheet {
  parts: string[] = [];
  problems: string[] = [];
  constructor(
    readonly width: number,
    readonly height: number,
    readonly p: Palette,
    readonly brand: Brand,
  ) {}
  add(...rows: string[]) {
    this.parts.push(...rows);
  }
  /** A block of words, top-left at x, y. Returns the y below it. */
  text(value: string, x: number, y: number, box: { width: number; maxLines: number; size: number; min: number; weight: Weight; fill: string; leading?: number; anchor?: "start" | "middle" }): number {
    const leading = box.leading ?? (box.weight === "heavy" ? 1.08 : 1.32);
    const fitted = fit(value, { ...box, leading });
    if (!fitted.fits) this.problems.push(`"${value.slice(0, 60)}" doesn't fit`);
    fitted.lines.forEach((row, i) => this.add(words(row, box.anchor === "middle" ? x + box.width / 2 : x, y + fitted.size * 0.86 + i * fitted.size * leading, fitted.size, box.weight, box.fill, box.anchor)));
    const bottom = y + fitted.height;
    if (bottom > this.height - 24) this.problems.push(`"${value.slice(0, 60)}" runs off the bottom`);
    return bottom;
  }
  /** A web address: on one line, or broken after a slash where it is too long. Never shortened, so it always works. */
  address(value: string, x: number, y: number, box: Parameters<Sheet["text"]>[3]): number {
    if (fit(value, { ...box, leading: box.leading ?? 1.32 }).fits || !value.includes("/")) return this.text(value, x, y, box);
    const at = value.lastIndexOf("/") + 1;
    const size = Math.min(box.size, 22);
    const next = this.text(value.slice(0, at), x, y, { ...box, size, maxLines: 1, leading: 1.15 });
    return this.text(value.slice(at), x, next, { ...box, size, maxLines: 1, leading: 1.15 });
  }
  /** The company's mark: its logo undistorted on a clear plate, or its name when there is no logo. Returns its width. */
  mark(x: number, y: number, height: number, onDark: boolean, max = 420): number {
    const logo = this.brand.logo;
    if (logo && logo.width > 0 && logo.height > 0) {
      const pad = height * 0.16;
      const scale = Math.min((height - pad * 2) / logo.height, (max - pad * 2) / logo.width);
      const w = logo.width * scale;
      const h = logo.height * scale;
      this.add(rect(x, y, w + pad * 2, height, "#ffffff", height * 0.18), `<image x="${n(x + pad)}" y="${n(y + (height - h) / 2)}" width="${n(w)}" height="${n(h)}" href="${logo.data}" preserveAspectRatio="xMidYMid meet"/>`);
      return w + pad * 2;
    }
    const fitted = fit(this.brand.company, { width: max, maxLines: 2, size: height * 0.48, min: 20, weight: "heavy", leading: 1.05 });
    if (!fitted.fits) this.problems.push("The company's name doesn't fit");
    const top = y + (height - fitted.height) / 2;
    fitted.lines.forEach((row, i) => this.add(words(row, x, top + fitted.size * 0.86 + i * fitted.size * 1.05, fitted.size, "heavy", onDark ? "#ffffff" : this.p.ink)));
    return Math.max(...fitted.lines.map((row) => widthOf(row, fitted.size, "heavy")));
  }
  /** A button. Returns its width. */
  button(value: string, x: number, y: number, back: string, front: string, size = 36, max = 560): number {
    const fitted = fit(value, { width: max - size * 2, maxLines: 1, size, min: 24, weight: "heavy" });
    if (!fitted.fits) this.problems.push(`The button "${value}" doesn't fit`);
    const w = widthOf(fitted.lines[0], fitted.size, "heavy") + size * 2;
    const h = size * 2.3;
    this.add(rect(x, y, w, h, back, h / 2), words(fitted.lines[0], x + w / 2, y + h / 2 + fitted.size * 0.35, fitted.size, "heavy", front, "middle"));
    return w;
  }
  svg(back: string): string {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.width}" height="${this.height}" viewBox="0 0 ${this.width} ${this.height}">${rect(0, 0, this.width, this.height, back)}${this.parts.join("")}</svg>`;
  }
}

const M = 72;
const W = IMAGE_SIZE.width;
const H = IMAGE_SIZE.height;

/** Mark, button and address along the bottom. */
function foot(s: Sheet, c: Concept, y: number, tone: { back: string; front: string; quiet: string; dark: boolean }) {
  const bw = s.button(c.cta, 0, -900, tone.back, tone.front);
  s.parts.splice(-2, 2);
  s.button(c.cta, W - M - bw, y, tone.back, tone.front);
  s.mark(M, y - 2, 88, tone.dark, W - M * 2 - bw - 40);
  const address = printedAddress(c.destination);
  if (address) s.address(address, M, y + 108, { width: W - M * 2, maxLines: 1, size: 27, min: 17, weight: "body", fill: tone.quiet });
}

// ── The eight compositions ───────────────────────────────────────────────────────────────

function calendar(s: Sheet, c: Concept) {
  const p = s.p;
  s.add(rect(0, 0, W, 560, p.brand));
  let y = s.text(c.hook, M, 84, { width: W - M * 2, maxLines: 3, size: 112, min: 64, weight: "heavy", fill: p.onBrand });
  s.text(c.support, M, y + 22, { width: 820, maxLines: 2, size: 38, min: 28, weight: "body", fill: p.onBrand });
  const top = 500;
  const w = W - M * 2;
  s.add(rect(M, top + 10, w, 600, p.deep, 36, 'opacity="0.18"'), rect(M, top, w, 600, "#ffffff", 36));
  const names = ["S", "M", "T", "W", "T", "F", "S"];
  const cell = (w - 80) / 7;
  names.forEach((name, i) => s.add(words(name, M + 40 + cell * i + cell / 2, top + 68, 28, "body", p.mid, "middle")));
  const every = /two weeks/.test(c.support) ? 2 : /every month/.test(c.support) ? 4 : 1;
  for (let i = 0; i < 28; i += 1) {
    const row = Math.floor(i / 7);
    const cx = M + 40 + cell * (i % 7) + cell / 2;
    const cy = top + 150 + row * 116;
    const clean = i % 7 === 4 && row % every === 0;
    const rest = c.line === "residential" && (i % 7 === 6 || i % 7 === 0);
    s.add(circle(cx, cy, 44, clean ? p.brand : rest ? p.soft : p.paper));
    s.add(clean ? tick(cx - 20, cy - 20, 40, p.onBrand, 9) : words(String(i + 1), cx, cy + 11, 31, "body", p.ink, "middle"));
  }
  y = top + 640;
  foot(s, c, y, { back: p.deep, front: p.onDeep, quiet: p.mid, dark: false });
}

function scope(s: Sheet, c: Concept) {
  const p = s.p;
  s.add(rect(0, 0, 24, H, p.brand));
  let y = s.text(c.hook, M, 84, { width: 880, maxLines: 3, size: 104, min: 60, weight: "heavy", fill: p.ink });
  y = s.text(c.support, M, y + 20, { width: 800, maxLines: 2, size: 36, min: 27, weight: "body", fill: p.mid });
  const rows = c.points.slice(0, 6);
  const top = Math.max(y + 44, 460);
  const step = Math.min(112, (1130 - top) / Math.max(1, rows.length));
  rows.forEach((row, i) => {
    const at = top + i * step;
    s.add(rect(M, at, W - M * 2, step - 14, i % 2 ? "#ffffff" : p.soft, 20), circle(M + 52, at + (step - 14) / 2, 25, p.brand), tick(M + 39, at + (step - 14) / 2 - 13, 26, p.onBrand, 6));
    s.text(row, M + 104, at + (step - 14) / 2 - 24, { width: W - M * 2 - 140, maxLines: 1, size: 37, min: 25, weight: "body", fill: p.ink, leading: 1.2 });
  });
  foot(s, c, 1160, { back: p.brand, front: p.onBrand, quiet: p.mid, dark: false });
}

function boxes(s: Sheet, c: Concept) {
  const p = s.p;
  s.add(rect(0, 0, W, 770, p.soft), rect(0, 640, W, 130, p.mid, 0, 'opacity="0.28"'));
  // An open doorway with light on the floor, and what is left to carry out.
  s.add(rect(610, 110, 330, 530, "#ffffff"), path("M610 640 L940 640 L1080 770 L430 770 Z", "#ffffff", 'opacity="0.65"'), rect(610, 110, 330, 530, "none", 0, `stroke="${p.deep}" stroke-width="16"`));
  s.add(path("M940 110 L1040 60 L1040 700 L940 640 Z", p.brand), circle(1000, 392, 13, p.accent));
  const box = (x: number, y: number, w: number, h: number, a: string, b: string) => rect(x, y, w, h, a, 6) + rect(x, y, w, h * 0.2, b, 6) + rect(x + w * 0.42, y, w * 0.16, h * 0.42, b);
  s.add(box(96, 420, 260, 230, p.brand, p.deep), box(330, 500, 200, 150, p.mid, p.deep), box(150, 270, 180, 150, p.accent, p.deep));
  // A broom against the wall.
  s.add(line(548, 190, 500, 560, p.deep, 14), path("M470 548 L534 556 L548 650 L440 650 Z", p.accent));
  const y = s.text(c.hook, M, 818, { width: W - M * 2, maxLines: 3, size: 86, min: 52, weight: "heavy", fill: p.ink });
  s.text(c.support, M, y + 14, { width: 860, maxLines: 2, size: 34, min: 26, weight: "body", fill: p.mid });
  foot(s, c, 1158, { back: p.brand, front: p.onBrand, quiet: p.mid, dark: false });
}

function map(s: Sheet, c: Concept) {
  const p = s.p;
  const road = (d: string, w: number) => `<path d="${d}" fill="none" stroke="#ffffff" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  s.add(rect(0, 0, W, 800, p.soft), path("M0 520 C200 470 300 640 520 600 S900 560 1080 660 L1080 800 L0 800 Z", p.brand, 'opacity="0.22"'));
  s.add(road("M-20 180 L1100 330", 34), road("M260 -20 L190 820", 34), road("M620 -20 L700 820", 34), road("M-20 440 L1100 560", 22), road("M430 -20 L400 820", 18), road("M880 -20 L930 820", 20), road("M-20 690 L1100 760", 18));
  for (const [x, y, w, h] of [[290, 60, 100, 110], [480, 90, 110, 90], [740, 110, 110, 120], [40, 260, 110, 130], [470, 330, 160, 110], [740, 380, 140, 100], [250, 520, 120, 90], [960, 420, 90, 70]]) s.add(rect(x, y, w, h, p.mid, 8, 'opacity="0.3"'));
  const pin = (x: number, y: number, r: number, fill: string) => path(`M${x} ${y} C${x - r * 1.5} ${y - r * 1.6} ${x - r} ${y - r * 3} ${x} ${y - r * 3} C${x + r} ${y - r * 3} ${x + r * 1.5} ${y - r * 1.6} ${x} ${y} Z`, fill) + circle(x, y - r * 1.95, r * 0.42, "#ffffff");
  s.add(`<ellipse cx="560" cy="520" rx="96" ry="26" fill="${p.deep}" opacity="0.25"/>`, pin(560, 516, 130, p.brand), pin(250, 330, 46, p.deep), pin(870, 640, 46, p.deep));
  s.add(path("M0 730 L1080 690 L1080 1350 L0 1350 Z", p.deep));
  const y = s.text(c.hook, M, 800, { width: W - M * 2, maxLines: 2, size: 92, min: 54, weight: "heavy", fill: p.onDeep });
  s.text(c.support, M, y + 16, { width: 880, maxLines: 3, size: 35, min: 26, weight: "body", fill: p.soft });
  foot(s, c, 1158, { back: p.accent, front: p.onAccent, quiet: p.soft, dark: true });
}

function windowScene(s: Sheet, c: Concept) {
  const p = s.p;
  const work = c.line === "commercial";
  s.add(rect(0, 0, W, H, p.deep));
  let y = s.text(c.hook, M, 80, { width: W - M * 2, maxLines: 3, size: 100, min: 58, weight: "heavy", fill: p.onDeep });
  y = s.text(c.support, M, y + 18, { width: 860, maxLines: 2, size: 36, min: 27, weight: "body", fill: p.soft });
  const top = Math.max(y + 46, 470);
  const bottom = 1130;
  const h = bottom - top;
  s.add(rect(M, top, W - M * 2, h, p.paper, 28));
  // A tall window, daylight across a clean floor.
  const wx = M + 70;
  const wh = h * 0.56;
  s.add(rect(wx, top + 50, 360, wh, p.soft, 10), path(`M${wx} ${top + 50 + wh} L${wx + 360} ${top + 50 + wh} L${wx + 360} ${top + 50 + wh * 0.62} C${wx + 260} ${top + 50 + wh * 0.5} ${wx + 120} ${top + 50 + wh * 0.8} ${wx} ${top + 50 + wh * 0.66} Z`, p.brand, 'opacity="0.55"'), circle(wx + 280, top + 50 + wh * 0.28, 34, "#ffffff"));
  s.add(rect(wx + 172, top + 50, 14, wh, "#ffffff"), rect(wx, top + 50 + wh / 2 - 7, 360, 14, "#ffffff"), rect(wx, top + 50, 360, wh, "none", 10, `stroke="#ffffff" stroke-width="16"`));
  const floor = top + h * 0.8;
  s.add(path(`M${M} ${floor} H${W - M} V${bottom - 28} Q${W - M} ${bottom} ${W - M - 28} ${bottom} H${M + 28} Q${M} ${bottom} ${M} ${bottom - 28} Z`, p.soft), path(`M${wx + 30} ${floor} L${wx + 390} ${floor} L${wx + 520} ${bottom} L${wx + 90} ${bottom} Z`, "#ffffff", 'opacity="0.75"'));
  const x = 560;
  if (work) {
    s.add(rect(x, floor - 150, 380, 20, p.brand, 6), rect(x + 24, floor - 130, 16, 130, p.brand), rect(x + 340, floor - 130, 16, 130, p.brand));
    s.add(rect(x + 60, floor - 292, 180, 118, p.deep, 10), rect(x + 74, floor - 278, 152, 90, p.mid, 4), rect(x + 140, floor - 176, 20, 26, p.deep), rect(x + 282, floor - 196, 46, 46, p.accent, 8));
    s.add(path(`M${x + 305} ${floor - 196} C${x + 262} ${floor - 262} ${x + 290} ${floor - 300} ${x + 305} ${floor - 318} C${x + 326} ${floor - 296} ${x + 352} ${floor - 262} ${x + 305} ${floor - 196} Z`, p.brand));
  } else {
    s.add(rect(x, floor - 150, 380, 110, p.brand, 34), rect(x + 26, floor - 206, 328, 92, p.mid, 30), rect(x - 12, floor - 168, 62, 124, p.mid, 26), rect(x + 330, floor - 168, 62, 124, p.mid, 26), rect(x + 30, floor - 42, 16, 42, p.deep), rect(x + 334, floor - 42, 16, 42, p.deep));
    s.add(rect(x + 74, floor - 196, 92, 74, p.accent, 16, `transform="rotate(-8 ${x + 120} ${floor - 160})"`), rect(x + 90, floor - 400, 200, 130, "#ffffff", 8, `stroke="${p.mid}" stroke-width="8"`), circle(x + 160, floor - 330, 24, p.accent), path(`M${x + 96} ${floor - 276} L${x + 200} ${floor - 350} L${x + 284} ${floor - 276} Z`, p.brand));
  }
  foot(s, c, 1164, { back: p.accent, front: p.onAccent, quiet: p.soft, dark: true });
}

function floors(s: Sheet, c: Concept) {
  const p = s.p;
  const work = c.line === "commercial";
  s.add(rect(0, 0, 500, H, p.brand));
  // A cutaway: four levels of the same building, each with something that gets cleaned.
  const x = 54;
  const w = 392;
  const top = 190;
  const each = 262;
  s.add(work ? rect(x - 14, top - 34, w + 28, 34, p.deep, 4) : path(`M${x - 34} ${top} L${x + w / 2} ${top - 134} L${x + w + 34} ${top} Z`, p.deep));
  for (let i = 0; i < 4; i += 1) {
    const at = top + i * each;
    s.add(rect(x, at, w, each - 12, i % 2 ? p.soft : p.paper), rect(x, at + each - 12, w, 12, p.deep));
    const base = at + each - 12;
    if (work && i < 3) {
      // Desks, a shared restroom and a meeting room.
      if (i === 0) s.add(...[0, 1].map((k) => rect(x + 34 + k * 170, base - 64, 140, 12, p.deep) + rect(x + 46 + k * 170, base - 52, 10, 52, p.deep) + rect(x + 152 + k * 170, base - 52, 10, 52, p.deep) + rect(x + 62 + k * 170, base - 124, 82, 52, p.mid, 6)));
      if (i === 1) s.add(...[0, 1].map((k) => rect(x + 34 + k * 88, base - 158, 74, 140, "#ffffff", 4, `stroke="${p.mid}" stroke-width="7"`) + circle(x + 94 + k * 88, base - 88, 5, p.mid)), rect(x + 244, base - 74, 116, 20, p.mid, 6), rect(x + 292, base - 54, 20, 54, p.mid), rect(x + 250, base - 176, 104, 66, "#ffffff", 8, `stroke="${p.mid}" stroke-width="6"`));
      if (i === 2) s.add(rect(x + 66, base - 74, 258, 18, p.deep, 9), rect(x + 184, base - 56, 22, 56, p.deep), ...[0, 1, 2].map((k) => rect(x + 84 + k * 82, base - 108, 54, 34, p.mid, 10)), rect(x + 126, base - 196, 140, 62, "#ffffff", 6, `stroke="${p.mid}" stroke-width="7"`), circle(x + 196, base - 88, 12, p.accent));
      continue;
    }
    if (i === 0) s.add(rect(x + 40, base - 70, 130, 70, p.mid, 8), rect(x + 40, base - 104, 34, 104, p.deep, 6), rect(x + 232, base - 142, 92, 74, "#ffffff", 4, `stroke="${p.mid}" stroke-width="7"`));
    if (i === 1) s.add(rect(x + 46, base - 58, 140, 58, "#ffffff", 26), rect(x + 58, base - 120, 10, 64, p.mid), rect(x + 250, base - 86, 74, 86, p.mid, 6), rect(x + 256, base - 158, 62, 54, "#ffffff", 27, `stroke="${p.mid}" stroke-width="6"`));
    if (i === 2) s.add(rect(x + 30, base - 84, 214, 84, p.mid, 6), rect(x + 30, base - 96, 214, 12, p.deep), rect(x + 272, base - 156, 78, 156, "#ffffff", 8), rect(x + 336, base - 118, 7, 40, p.mid), circle(x + 96, base - 126, 17, p.accent));
    if (i === 3) s.add(rect(x + 154, base - 150, 84, 150, p.deep, 6), circle(x + 224, base - 74, 6, p.accent), ...[0, 1, 2].map((k) => rect(x + 266 + k * 34, base - 34 * (k + 1), 90 - k * 28, 34 * (k + 1), p.mid)), rect(x + 40, base - 66, 48, 66, p.accent, 6), circle(x + 64, base - 92, 34, p.mid));
  }
  s.add(rect(0, top + each * 4, 500, H - top - each * 4, p.deep));
  const left = 548;
  let y = s.text(c.hook, left, 96, { width: W - left - 48, maxLines: 6, size: 88, min: 46, weight: "heavy", fill: p.ink });
  y = s.text(c.support, left, y + 22, { width: W - left - 56, maxLines: 5, size: 33, min: 25, weight: "body", fill: p.mid });
  y += 30;
  for (const row of c.points.slice(0, 4)) {
    if (y > 960) break;
    s.add(tick(left, y + 4, 28, p.brand, 7));
    y = s.text(row, left + 46, y, { width: W - left - 96, maxLines: 2, size: 34, min: 23, weight: "body", fill: p.ink, leading: 1.22 }) + 22;
  }
  s.mark(left, 1060, 92, false, W - left - 48);
  s.button(c.cta, left, 1176, p.brand, p.onBrand, 32, W - left - 40);
  const address = printedAddress(c.destination);
  if (address) s.address(address, left, 1270, { width: W - left - 40, maxLines: 2, size: 22, min: 15, weight: "body", fill: p.mid, leading: 1.15 });
}

function inspection(s: Sheet, c: Concept) {
  const p = s.p;
  s.add(rect(0, 0, W, H, p.brand));
  const cardTop = 96;
  const cardH = 740;
  s.add(group(rect(116, cardTop, W - 232, cardH, p.deep, 30, 'opacity="0.35"'), `transform="rotate(-2.2 540 460)"`), rect(116, cardTop, W - 232, cardH, "#ffffff", 30), rect(W / 2 - 120, cardTop - 34, 240, 68, p.deep, 18), circle(W / 2, cardTop, 12, p.accent));
  let y = cardTop + 88;
  s.add(line(170, y - 14, W - 170, y - 14, p.soft, 5));
  const rows = c.points.slice(0, 4);
  const step = (cardH - 130) / Math.max(rows.length, 3);
  for (const row of rows) {
    s.add(rect(170, y + step / 2 - 30, 60, 60, p.soft, 14), tick(183, y + step / 2 - 17, 34, p.mid, 9));
    const fitted = fit(row, { width: W - 340 - 100, maxLines: 3, size: 36, min: 25, weight: "body", leading: 1.22 });
    s.text(row, 262, y + step / 2 - fitted.height / 2, { width: W - 340 - 100, maxLines: 3, size: 36, min: 25, weight: "body", fill: p.ink, leading: 1.22 });
    y += step;
    if (row !== rows.at(-1)) s.add(line(170, y, W - 170, y, p.paper, 4));
  }
  y = s.text(c.hook, M, 880, { width: W - M * 2, maxLines: 2, size: 78, min: 48, weight: "heavy", fill: p.onBrand });
  s.text(c.support, M, y + 10, { width: 860, maxLines: 1, size: 33, min: 25, weight: "body", fill: p.onBrand });
  foot(s, c, 1160, { back: p.deep, front: p.onDeep, quiet: p.onBrand, dark: p.onBrand === "#ffffff" });
}

function phone(s: Sheet, c: Concept) {
  const p = s.p;
  s.add(rect(0, 0, W, H, p.paper), circle(860, 640, 470, p.soft), circle(860, 640, 330, p.brand, 'opacity="0.35"'));
  const x = 604;
  s.add(rect(x, 250, 410, 800, p.deep, 60), rect(x + 18, 268, 374, 764, "#ffffff", 46), rect(x + 145, 288, 120, 20, p.deep, 10));
  s.add(rect(x + 18, 340, 374, 104, p.brand));
  s.text(s.brand.company, x + 48, 374, { width: 314, maxLines: 1, size: 32, min: 16, weight: "heavy", fill: p.onBrand });
  c.points.slice(0, 3).forEach((row, i) => {
    const at = 484 + i * 142;
    s.text(row, x + 48, at, { width: 314, maxLines: 1, size: 25, min: 18, weight: "body", fill: p.ink, leading: 1.2 });
    s.add(rect(x + 48, at + 40, 314, 66, p.paper, 14, `stroke="${p.soft}" stroke-width="4"`), i === 0 ? tick(x + 312, at + 58, 28, p.brand, 7) : rect(x + 68, at + 66, [150, 200, 120][i], 14, p.soft, 7));
  });
  s.add(rect(x + 48, 922, 314, 74, p.brand, 37));
  s.text(c.cta, x + 68, 944, { width: 274, maxLines: 1, size: 27, min: 17, weight: "heavy", fill: p.onBrand, anchor: "middle", leading: 1.1 });
  let y = s.text(c.hook, M, 130, { width: 520, maxLines: 6, size: 96, min: 50, weight: "heavy", fill: p.ink });
  y = s.text(c.support, M, y + 26, { width: 470, maxLines: 6, size: 35, min: 26, weight: "body", fill: p.mid });
  if (y > 1080) s.problems.push("The words run into the footer");
  foot(s, c, 1160, { back: p.brand, front: p.onBrand, quiet: p.mid, dark: false });
}

const LAYOUTS: Record<Layout, (s: Sheet, c: Concept) => void> = { calendar, scope, boxes, map, window: windowScene, floors, inspection, phone };

export function drawImage(concept: Concept, brand: Brand): Drawn {
  const p = paletteOf(brand);
  const s = new Sheet(W, H, p, { ...brand, company: drawable(brand.company) || "Your company" });
  LAYOUTS[concept.layout ?? "phone"](s, concept);
  return { svg: s.svg(p.paper), width: W, height: H, problems: s.problems };
}
