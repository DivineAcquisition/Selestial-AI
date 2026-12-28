/**
 * Creative Studio's drawing, on a canvas, from the words and photos it is given (docs/marketing/11-ad-creative-sets.md).
 * Deterministic: the same ad draws the same picture, in the preview and in the file. Photos are framed and cropped,
 * never retouched or stretched. In a creative set, words that don't fit are reported, so nobody publishes half a
 * sentence; nothing is cut to make it fit.
 */
import { SIZE_SPECS, type Size, type Style, type Treatment } from "../../../../convex/lib/marketing/creative/catalog";
import type { Content, Quote, Scene } from "../../../../convex/lib/marketing/creative/content";

export type Draw = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type Picture = { image: CanvasImageSource; width: number; height: number };

// ── One photo, every size (Creative Studio › Make one) ────────────────────────────────────────────

export type Sheet = { a: HTMLImageElement | null; b: HTMLImageElement | null; logo: HTMLImageElement | null; caption: string; small: string };

/** Crops to fill a box without stretching: the photo's content is shown as it is, only framed. */
function cover(context: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const scale = Math.max(w / image.width, h / image.height);
  const sw = w / scale;
  const sh = h / scale;
  context.drawImage(image, (image.width - sw) / 2, (image.height - sh) / 2, sw, sh, x, y, w, h);
}

/** The words over as many lines as they need, two or three at most; the last is cut with an ellipsis rather than run off. */
function wrapWords(context: CanvasRenderingContext2D, text: string, width: number, most: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const longer = line ? `${line} ${word}` : word;
    if (!line || context.measureText(longer).width <= width) line = longer;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= most) return lines;
  const last = `${lines[most - 1]}…`;
  return [...lines.slice(0, most - 1), last];
}

export function drawAd(context: CanvasRenderingContext2D, width: number, height: number, sheet: Sheet) {
  context.fillStyle = "#e9e1ff";
  context.fillRect(0, 0, width, height);
  const { a, b, logo } = sheet;
  const tall = height > width * 1.2;
  if (a && b) {
    if (tall) {
      cover(context, a, 0, 0, width, height / 2);
      cover(context, b, 0, height / 2, width, height / 2);
    } else {
      cover(context, a, 0, 0, width / 2, height);
      cover(context, b, width / 2, 0, width / 2, height);
    }
  } else if (a || b) cover(context, (a ?? b)!, 0, 0, width, height);
  const unit = Math.min(width, height);
  const pad = Math.round(unit * 0.065);
  if (a && b) {
    context.font = `600 ${Math.round(unit * 0.036)}px Inter, sans-serif`;
    const label = (text: string, x: number, y: number) => {
      const h = Math.round(unit * 0.062);
      context.fillStyle = "rgba(23,10,70,.82)";
      context.fillRect(x, y, context.measureText(text).width + h * 0.7, h);
      context.fillStyle = "#ffffff";
      context.fillText(text, x + h * 0.35, y + h * 0.7);
    };
    label("Before", pad, pad);
    label("After", tall ? pad : width / 2 + pad, tall ? height / 2 + pad : pad);
  }
  // Words sit on a shade drawn over the lower part, so they read on any photo. The photo itself isn't changed.
  const size = Math.round(unit * (tall ? 0.092 : 0.085));
  const smallSize = Math.round(size * 0.46);
  const room = width - pad * 2 - (logo ? size * 2.2 : 0);
  context.font = `700 ${size}px Inter, sans-serif`;
  const lines = wrapWords(context, sheet.caption, room, tall ? 4 : 2);
  const block = lines.length * size * 1.08 + (sheet.small ? smallSize * 1.9 : 0) + pad;
  const top = Math.max(0, height - block - unit * 0.2);
  const shade = context.createLinearGradient(0, top, 0, height);
  shade.addColorStop(0, "rgba(23,10,70,0)");
  shade.addColorStop(0.45, "rgba(23,10,70,.7)");
  shade.addColorStop(1, "rgba(23,10,70,.94)");
  context.fillStyle = shade;
  context.fillRect(0, top, width, height - top);
  context.fillStyle = "#ffffff";
  lines.forEach((text, index) => context.fillText(text, pad, height - block + size * 0.86 + index * size * 1.08, room));
  if (sheet.small) {
    context.font = `500 ${smallSize}px Inter, sans-serif`;
    context.fillText(sheet.small, pad, height - pad * 0.95, room);
  }
  if (logo) {
    const box = size * 1.9;
    const scale = Math.min(box / logo.width, box / logo.height);
    context.drawImage(logo, width - pad - logo.width * scale, height - pad - logo.height * scale, logo.width * scale, logo.height * scale);
  }
}

// ── One look for every ad in a set ───────────────────────────────────────────────────────────────

export type Brand = { name: string; main: string; accent: string };
export type Ad = { size: Size; style: Style; treatment: Treatment; content: Content; brand: Brand; quote: Quote | null; disclosure: string | null; cta: string; host: string; picture: (id: string | undefined) => Picture | null; font: string };

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const hex = (c: readonly number[]) => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;
export const mix = (a: string, b: string, share: number) => hex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * share));
const light = (color: string) => rgb(color).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
export const contrast = (a: string, b: string) => {
  const [x, y] = [light(a), light(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
/** The company's color, pushed far enough toward `to` that words in `ink` always read on it. */
function until(color: string, to: string, ink: string, least = 7): string {
  for (let share = 0; share <= 1; share += 0.05) if (contrast(mix(color, to, share), ink) >= least) return mix(color, to, share);
  return to;
}
export function paletteOf(brand: Brand) {
  const deep = until(brand.main, "#0c0720", "#ffffff", 9);
  const tint = until(brand.main, "#ffffff", deep, 8);
  const ink = "#160d33";
  const button = contrast(brand.accent, deep) >= 3 ? brand.accent : "#ffffff";
  return { deep, deeper: mix(deep, "#000000", 0.35), tint, soft: mix(tint, brand.main, 0.16), main: brand.main, ink, button, onButton: contrast(ink, button) >= 4.5 ? ink : "#ffffff" };
}

type Box = { x: number; y: number; w: number; h: number };
const round = (c: Draw, { x, y, w, h }: Box, r: number, fill: string) => {
  c.fillStyle = fill;
  c.beginPath();
  c.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
  c.fill();
};

/** A photo or a frame filling a box, centred where the person put it. */
export function frame(c: Draw, p: Picture, box: Box, look: { x: number; y: number; zoom: number } = { x: 0.5, y: 0.5, zoom: 1 }) {
  const scale = Math.max(box.w / p.width, box.h / p.height) * look.zoom;
  const sw = box.w / scale;
  const sh = box.h / scale;
  c.save();
  c.beginPath();
  c.rect(box.x, box.y, box.w, box.h);
  c.clip();
  c.drawImage(p.image, (p.width - sw) * look.x, (p.height - sh) * look.y, sw, sh, box.x, box.y, box.w, box.h);
  c.restore();
}

export type Fitted = { lines: string[]; size: number; height: number; fits: boolean };
/** The biggest size at which every word fits the box, on whole lines. `fits` is false when even the smallest doesn't. */
export function fitWords(c: Draw, text: string, o: { width: number; height: number; size: number; least: number; weight: number; font: string; leading?: number }): Fitted {
  const leading = o.leading ?? 1.08;
  let last: Fitted = { lines: [], size: o.size, height: 0, fits: true };
  if (!text) return last;
  for (let size = o.size; ; size = Math.max(o.least, size * 0.94)) {
    c.font = `${o.weight} ${size}px ${o.font}`;
    const lines: string[] = [];
    let line = "";
    let wide = false;
    for (const word of text.split(/\s+/).filter(Boolean)) {
      if (c.measureText(word).width > o.width) wide = true;
      const longer = line ? `${line} ${word}` : word;
      if (!line || c.measureText(longer).width <= o.width) line = longer;
      else {
        lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
    const height = lines.length * size * leading;
    last = { lines, size, height, fits: !wide && height <= o.height };
    if (last.fits || size <= o.least) return last;
  }
}
function write(c: Draw, f: Fitted, x: number, y: number, o: { weight: number; font: string; color: string; align?: "left" | "center"; leading?: number; shown?: number }) {
  c.font = `${o.weight} ${f.size}px ${o.font}`;
  c.fillStyle = o.color;
  c.textAlign = o.align ?? "left";
  c.textBaseline = "alphabetic";
  f.lines.slice(0, o.shown ?? f.lines.length).forEach((line, i) => c.fillText(line, x, y + f.size * 0.86 + i * f.size * (o.leading ?? 1.08)));
  c.textAlign = "left";
}
function chip(c: Draw, text: string, x: number, y: number, size: number, o: { bg: string; ink: string; font: string; right?: boolean }): Box {
  c.font = `650 ${size}px ${o.font}`;
  const w = c.measureText(text).width + size * 1.5;
  const box = { x: o.right ? x - w : x, y, w, h: size * 2 };
  round(c, box, size, o.bg);
  c.fillStyle = o.ink;
  c.textBaseline = "middle";
  c.textAlign = "left";
  c.fillText(text, box.x + size * 0.75, y + size * 1.04);
  c.textBaseline = "alphabetic";
  return box;
}
function button(c: Draw, text: string, x: number, y: number, size: number, o: { bg: string; ink: string; font: string; center?: boolean }): Box {
  c.font = `700 ${size}px ${o.font}`;
  const w = c.measureText(text).width + size * 2.4;
  const box = { x: o.center ? x - w / 2 : x, y, w, h: size * 2.5 };
  round(c, box, size * 0.8, o.bg);
  c.fillStyle = o.ink;
  c.textBaseline = "middle";
  c.fillText(text, box.x + size * 1.2, y + size * 1.29);
  c.textBaseline = "alphabetic";
  return box;
}
function tick(c: Draw, x: number, y: number, size: number, bg: string, ink: string, grown = 1) {
  if (grown <= 0) return;
  c.fillStyle = bg;
  c.beginPath();
  c.arc(x + size / 2, y + size / 2, (size / 2) * grown, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = ink;
  c.lineWidth = size * 0.12 * grown;
  c.lineCap = "round";
  c.lineJoin = "round";
  c.beginPath();
  c.moveTo(x + size * 0.29, y + size * 0.52);
  c.lineTo(x + size * 0.44, y + size * 0.66);
  c.lineTo(x + size * 0.72, y + size * 0.36);
  c.stroke();
}
/** Soap bubbles: the one decoration, drawn from the brand's own colors. */
function bubbles(c: Draw, w: number, h: number, fill: string, drift = 0) {
  const u = Math.min(w, h);
  c.save();
  for (const [x, y, r, a] of [[0.94, 0.06, 0.3, 0.5], [0.7, -0.03, 0.13, 0.36], [1.02, 0.32, 0.1, 0.42], [-0.04, 0.97, 0.2, 0.34], [0.16, 1.03, 0.09, 0.4]] as const) {
    c.globalAlpha = a;
    c.fillStyle = fill;
    c.beginPath();
    c.arc(x * w, y * h - drift * u * r * 0.35, r * u, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}
/** The part of the picture no app draws over. Every word goes in here. */
export function safeBox(size: Size): Box {
  const { width, height, safe } = SIZE_SPECS[size];
  return { x: width * safe.side, y: height * safe.top, w: width * (1 - safe.side * 2), h: height * (1 - safe.top - safe.bottom) };
}

const stars = (rating: number) => `${Number.isInteger(rating) ? rating : rating.toFixed(1)} of 5`;

/** One picture ad, or one card of a carousel. Returns which words didn't fit, by name. */
export function drawStill(c: Draw, ad: Ad, card = 0): string[] {
  const { width: w, height: h } = SIZE_SPECS[ad.size];
  const over: string[] = [];
  const { content, font } = ad;
  const p = paletteOf(ad.brand);
  const s = safeBox(ad.size);
  const u = w / 1080;
  const need = (name: string, f: Fitted) => {
    if (!f.fits) over.push(name);
    return f;
  };
  // Every file is solid: a gap between two photos is white, whatever it is shown on.
  c.fillStyle = "#ffffff";
  c.fillRect(0, 0, w, h);
  const label = () => ad.disclosure && chip(c, ad.disclosure, s.x + s.w, s.y, 26 * u, { bg: "#ffffff", ink: "#160d33", font, right: true });
  const photo = ad.picture(content.photoId);

  if (ad.style === "before_after") {
    const after = ad.picture(content.afterId);
    if (ad.treatment === "cards") {
      const shown = card === 0 ? photo : after;
      c.fillStyle = p.deep;
      c.fillRect(0, 0, w, h);
      if (shown) frame(c, shown, { x: 0, y: 0, w, h }, content.look);
      chip(c, card === 0 ? "Before" : "After", s.x, s.y, 40 * u, { bg: card === 0 ? "#160d33" : "#ffffff", ink: card === 0 ? "#ffffff" : "#160d33", font });
      const words = need("The opening", fitWords(c, card === 0 ? content.hook : ad.cta, { width: s.w - 88 * u, height: 170 * u, size: 58 * u, least: 34 * u, weight: 720, font }));
      const box = { x: s.x, y: s.y + s.h - words.height - 76 * u, w: s.w, h: words.height + 76 * u };
      round(c, box, 40 * u, p.deep);
      write(c, words, box.x + 44 * u, box.y + 38 * u, { weight: 720, font, color: "#ffffff" });
      return over;
    }
    const tall = ad.size === "9x16";
    const words = need("The opening", fitWords(c, content.hook, { width: s.w - 80 * u, height: 190 * u, size: 60 * u, least: 34 * u, weight: 720, font }));
    const btn = 30 * u;
    const band = words.height + btn * 2.5 + 100 * u;
    const halves: [Picture | null, Box, string][] = tall
      ? [[photo, { x: 0, y: 0, w, h: h / 2 - 4 * u }, p.soft], [after, { x: 0, y: h / 2 + 4 * u, w, h: h / 2 - 4 * u }, p.tint]]
      : [[photo, { x: 0, y: 0, w: w / 2 - 4 * u, h }, p.soft], [after, { x: w / 2 + 4 * u, y: 0, w: w / 2 - 4 * u, h }, p.tint]];
    for (const [half, box, blank] of halves) {
      if (half) frame(c, half, box, content.look);
      // A plain space where a photo will go: never a stand-in photo.
      else round(c, box, 0, blank);
    }
    chip(c, "Before", s.x, s.y, 34 * u, { bg: "#160d33", ink: "#ffffff", font });
    const y = tall ? h / 2 - band / 2 : s.y + s.h - band;
    round(c, { x: s.x, y, w: s.w, h: band }, 44 * u, p.deep);
    write(c, words, s.x + 40 * u, y + 38 * u, { weight: 720, font, color: "#ffffff" });
    button(c, ad.cta, s.x + 40 * u, y + 38 * u + words.height + 22 * u, btn, { bg: p.button, ink: p.onButton, font });
    chip(c, "After", tall ? s.x : w / 2 + 40 * u, tall ? y + band + 24 * u : s.y, 34 * u, { bg: "#ffffff", ink: "#160d33", font });
    return over;
  }

  if (ad.style === "review_card") {
    c.fillStyle = p.deep;
    c.fillRect(0, 0, w, h);
    bubbles(c, w, h, mix(p.deep, p.main, 0.6));
    const q = ad.quote;
    const foot = 210 * u;
    chip(c, content.hook || "In a customer's words", s.x, s.y, 28 * u, { bg: mix(p.deep, "#ffffff", 0.14), ink: "#ffffff", font });
    const words = need("The review", fitWords(c, q ? `“${q.text}”` : "", { width: s.w, height: s.h - foot - 150 * u, size: 88 * u, least: 40 * u, weight: 660, font, leading: 1.14 }));
    write(c, words, s.x, s.y + 110 * u, { weight: 660, font, color: "#ffffff", leading: 1.14 });
    if (q) {
      const by = need("Who said it", fitWords(c, `${q.author}, ${q.source}${q.rating !== null ? ` · ${stars(q.rating)}` : ""}`, { width: s.w, height: 90 * u, size: 36 * u, least: 26 * u, weight: 560, font }));
      write(c, by, s.x, s.y + 110 * u + words.height + 26 * u, { weight: 560, font, color: mix(p.deep, "#ffffff", 0.78) });
    }
    footer(c, ad, p, s, u, "#ffffff");
    return over;
  }

  if (ad.style === "service_carousel") {
    const item = content.cards[card];
    const last = card === content.cards.length - 1;
    const first = card === 0;
    const own = ad.picture(item?.assetId);
    c.fillStyle = first || last ? p.deep : p.tint;
    c.fillRect(0, 0, w, h);
    const ink = first || last ? "#ffffff" : p.ink;
    if (own) frame(c, own, { x: 0, y: 0, w, h: h * 0.54 }, content.look);
    else bubbles(c, w, h, first || last ? mix(p.deep, p.main, 0.6) : p.soft);
    chip(c, `${card + 1} of ${content.cards.length}`, s.x + s.w, s.y, 26 * u, { bg: first || last ? "#ffffff" : p.deep, ink: first || last ? "#160d33" : "#ffffff", font, right: true });
    if (ad.disclosure && own) chip(c, ad.disclosure, s.x, s.y, 26 * u, { bg: "#ffffff", ink: "#160d33", font });
    const room = (own ? s.y + s.h - h * 0.54 - 50 * u : s.h * 0.72) - (last ? 120 * u : 0);
    const title = need(`Card ${card + 1}'s title`, fitWords(c, item?.title ?? "", { width: s.w, height: room * 0.55, size: (first ? 112 : 92) * u, least: 44 * u, weight: 740, font, leading: 1.02 }));
    const body = need(`Card ${card + 1}'s words`, fitWords(c, item?.body ?? "", { width: s.w, height: room * 0.45 - 24 * u, size: 46 * u, least: 28 * u, weight: 500, font, leading: 1.28 }));
    const base = s.y + s.h - (last ? 120 * u : 0) - body.height - title.height - 24 * u;
    write(c, title, s.x, base, { weight: 740, font, color: ink, leading: 1.02 });
    write(c, body, s.x, base + title.height + 24 * u, { weight: 500, font, color: first || last ? mix(p.deep, "#ffffff", 0.86) : mix(p.ink, "#ffffff", 0.14), leading: 1.28 });
    if (last) footer(c, ad, p, s, u, "#ffffff");
    return over;
  }

  if (ad.treatment === "type_only" || !photo) {
    c.fillStyle = p.tint;
    c.fillRect(0, 0, w, h);
    bubbles(c, w, h, p.soft);
    c.font = `700 ${32 * u}px ${font}`;
    c.fillStyle = p.deep;
    c.fillText(ad.brand.name, s.x, s.y + 34 * u, s.w * 0.7);
    const listed = content.points.slice(0, ad.size === "1x1" ? 3 : 4);
    const list = listed.length * 74 * u;
    const words = need("The opening", fitWords(c, content.hook, { width: s.w, height: s.h - list - 330 * u, size: 124 * u, least: 48 * u, weight: 760, font, leading: 1.0 }));
    write(c, words, s.x, s.y + 92 * u, { weight: 760, font, color: p.ink, leading: 1.0 });
    let y = s.y + 92 * u + words.height + 34 * u;
    const sub = need("The second line", fitWords(c, content.line, { width: s.w, height: 100 * u, size: 40 * u, least: 28 * u, weight: 560, font, leading: 1.2 }));
    write(c, sub, s.x, y, { weight: 560, font, color: p.deep, leading: 1.2 });
    y = Math.max(y + sub.height + 26 * u, s.y + s.h - 120 * u - list);
    for (const point of listed) {
      tick(c, s.x, y, 46 * u, p.deep, "#ffffff");
      const f = need("The list", fitWords(c, point, { width: s.w - 70 * u, height: 56 * u, size: 38 * u, least: 26 * u, weight: 560, font }));
      write(c, f, s.x + 68 * u, y + 3 * u, { weight: 560, font, color: p.ink });
      y += 74 * u;
    }
    footer(c, ad, p, s, u, p.ink, true);
    return over;
  }

  // Over a photo: the words sit on their own panel, so they read whatever the photo is.
  frame(c, photo, { x: 0, y: 0, w, h }, content.look);
  const team = ad.style === "meet_team";
  const inner = s.w - 88 * u;
  const lead = team && content.person?.name ? content.person.name : content.hook;
  const words = need("The opening", fitWords(c, lead, { width: inner, height: s.h * 0.34, size: 84 * u, least: 42 * u, weight: 740, font, leading: 1.03 }));
  const second = team ? [content.person?.role, content.person?.trust || content.line].filter(Boolean).join(". ") : content.line;
  const sub = need("The second line", fitWords(c, second, { width: inner, height: 130 * u, size: 38 * u, least: 27 * u, weight: 520, font, leading: 1.25 }));
  const btn = 32 * u;
  const height = 44 * u + words.height + (second ? 18 * u + sub.height : 0) + 28 * u + btn * 2.5 + 44 * u;
  const y = content.look.text === "top" ? s.y + (ad.disclosure ? 74 * u : 0) : content.look.text === "middle" ? s.y + (s.h - height) / 2 : s.y + s.h - height;
  round(c, { x: s.x, y, w: s.w, h: height }, 48 * u, p.deep);
  write(c, words, s.x + 44 * u, y + 44 * u, { weight: 740, font, color: "#ffffff", leading: 1.03 });
  if (second) write(c, sub, s.x + 44 * u, y + 44 * u + words.height + 18 * u, { weight: 520, font, color: mix(p.deep, "#ffffff", 0.86), leading: 1.25 });
  const at = button(c, ad.cta, s.x + 44 * u, y + height - 44 * u - btn * 2.5, btn, { bg: p.button, ink: p.onButton, font });
  c.font = `600 ${27 * u}px ${font}`;
  c.fillStyle = mix(p.deep, "#ffffff", 0.86);
  const left = s.x + s.w - 44 * u - (at.x + at.w + 24 * u);
  if (c.measureText(ad.brand.name).width <= left) c.fillText(ad.brand.name, at.x + at.w + 24 * u, at.y + btn * 1.55);
  label();
  return over;
}

function footer(c: Draw, ad: Ad, p: ReturnType<typeof paletteOf>, s: Box, u: number, ink: string, onLight = false) {
  const size = 34 * u;
  const y = s.y + s.h - size * 2.5;
  const box = button(c, ad.cta, s.x, y, size, onLight ? { bg: p.deep, ink: "#ffffff", font: ad.font } : { bg: p.button, ink: p.onButton, font: ad.font });
  if (onLight) return;
  const room = s.x + s.w - (box.x + box.w + 28 * u);
  const name = fitWords(c, ad.brand.name, { width: room, height: size * 2.4, size: 30 * u, least: 20 * u, weight: 620, font: ad.font });
  if (name.fits) write(c, name, box.x + box.w + 28 * u, y + (size * 2.5 - name.height) / 2, { weight: 620, font: ad.font, color: ink });
}

// ── Moving ───────────────────────────────────────────────────────────────────────────────────────

const ease = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

/**
 * One moment of one scene. `clip` is the frame of its footage then, when it has any. The same function draws the preview
 * and every frame of the file. Returns the words that didn't fit.
 */
export function drawMoment(c: Draw, ad: Ad, scene: Scene, at: number, length: number, clip: Picture | null): string[] {
  const { width: w, height: h } = SIZE_SPECS[ad.size];
  const { content, font } = ad;
  const p = paletteOf(ad.brand);
  const s = safeBox(ad.size);
  const u = w / 1080;
  const over: string[] = [];
  const need = (name: string, f: Fitted) => {
    if (!f.fits) over.push(name);
    return f;
  };
  const rise = (t: number, by = 46) => (1 - ease(t)) * by * u;
  c.clearRect(0, 0, w, h);
  c.fillStyle = p.deep;
  c.fillRect(0, 0, w, h);

  const caption = (text: string) => {
    if (!text) return;
    const f = need("A caption", fitWords(c, text, { width: s.w - 72 * u, height: s.h * 0.36, size: 56 * u, least: 34 * u, weight: 680, font, leading: 1.16 }));
    const box = { x: s.x, y: s.y + s.h - f.height - 60 * u, w: s.w, h: f.height + 60 * u };
    round(c, box, 34 * u, "rgba(18,10,44,.86)");
    write(c, f, w / 2, box.y + 30 * u, { weight: 680, font, color: "#ffffff", align: "center", leading: 1.16 });
  };

  switch (scene.kind) {
    case "person":
    case "work": {
      if (clip) frame(c, clip, { x: 0, y: 0, w, h }, content.look);
      else {
        bubbles(c, w, h, mix(p.deep, p.main, 0.6));
        const f = fitWords(c, scene.film || "Your clip goes here", { width: s.w, height: s.h * 0.4, size: 46 * u, least: 28 * u, weight: 540, font, leading: 1.25 });
        write(c, f, s.x, s.y + 130 * u, { weight: 540, font, color: mix(p.deep, "#ffffff", 0.82), leading: 1.25 });
      }
      const said = scene.kind === "person" && ad.disclosure ? chip(c, ad.disclosure, s.x, s.y, 32 * u, { bg: "#ffffff", ink: "#160d33", font }).h + 16 * u : 0;
      if (scene.assetId && (scene.speed ?? 1) > 1) chip(c, `Sped up ${Number((scene.speed ?? 1).toFixed(1))}×`, s.x, s.y + said, 28 * u, { bg: "rgba(18,10,44,.86)", ink: "#ffffff", font });
      caption(content.captions && scene.say ? scene.say : scene.show);
      return over;
    }
    case "photo": {
      const photo = ad.picture(scene.assetId);
      if (photo) frame(c, photo, { x: 0, y: 0, w, h }, { ...content.look, zoom: content.look.zoom * (1 + 0.05 * (at / length)) });
      caption(content.captions && scene.say ? scene.say : scene.show);
      return over;
    }
    case "wipe": {
      const [before, after] = [ad.picture(content.photoId), ad.picture(content.afterId)];
      if (before) frame(c, before, { x: 0, y: 0, w, h }, content.look);
      const t = ease((at - length * 0.25) / (length * 0.45));
      const x = w * t;
      if (after && t > 0) {
        c.save();
        c.beginPath();
        c.rect(0, 0, x, h);
        c.clip();
        frame(c, after, { x: 0, y: 0, w, h }, content.look);
        c.restore();
        if (t < 1) {
          c.fillStyle = "#ffffff";
          c.fillRect(x - 4 * u, 0, 8 * u, h);
        }
      }
      chip(c, t > 0.5 ? "After" : "Before", s.x, s.y, 44 * u, t > 0.5 ? { bg: "#ffffff", ink: "#160d33", font } : { bg: "#160d33", ink: "#ffffff", font });
      caption(scene.show);
      return over;
    }
    case "line": {
      bubbles(c, w, h, mix(p.deep, p.main, 0.6), at / length);
      const f = need("The opening", fitWords(c, scene.show, { width: s.w, height: s.h * 0.8, size: 132 * u, least: 58 * u, weight: 760, font, leading: 1.02 }));
      const y = s.y + (s.h - f.height) / 2;
      f.lines.forEach((line, i) => {
        const t = (at - i * 0.16) / 0.5;
        c.globalAlpha = ease(t);
        write(c, { ...f, lines: [line] }, s.x, y + i * f.size * 1.02 + rise(t), { weight: 760, font, color: "#ffffff" });
      });
      c.globalAlpha = 1;
      return over;
    }
    case "points":
    case "steps": {
      c.fillStyle = p.tint;
      c.fillRect(0, 0, w, h);
      bubbles(c, w, h, p.soft, at / length);
      const list = content.points;
      const title = need("The title", fitWords(c, scene.show, { width: s.w, height: 210 * u, size: 82 * u, least: 42 * u, weight: 750, font }));
      const row = Math.min(150 * u, (s.h - title.height - 40 * u) / Math.max(1, list.length));
      // A short list sits in the middle of the clear part instead of leaving the screen empty under it.
      const lead = Math.max(0, (s.h - title.height - 40 * u - row * list.length) / 2);
      write(c, title, s.x, s.y + lead, { weight: 750, font, color: p.ink });
      const top = s.y + lead + title.height + 40 * u;
      const mark = Math.min(66 * u, row * 0.62);
      const gap = Math.max(0.2, Math.min(1.1, (length - 1.1) / Math.max(1, list.length)));
      list.forEach((point, i) => {
        const t = (at - 0.35 - i * gap) / 0.4;
        if (t <= 0) return;
        const y = top + i * row;
        const f = need("The list", fitWords(c, point, { width: s.w - mark - 32 * u, height: row * 0.86, size: 50 * u, least: 28 * u, weight: 600, font, leading: 1.12 }));
        if (scene.kind === "points") tick(c, s.x, y + (row * 0.86 - mark) / 2, mark, p.deep, "#ffffff", ease(t * 1.2));
        else {
          round(c, { x: s.x, y: y + (row * 0.86 - mark) / 2, w: mark, h: mark }, mark * 0.3, p.deep);
          c.font = `720 ${mark * 0.56}px ${font}`;
          c.fillStyle = "#ffffff";
          c.textAlign = "center";
          c.fillText(String(i + 1), s.x + mark / 2, y + row * 0.43 + mark * 0.2);
          c.textAlign = "left";
        }
        c.globalAlpha = ease(t);
        write(c, f, s.x + mark + 32 * u, y + (row * 0.86 - f.height) / 2 + rise(t, 20), { weight: 600, font, color: p.ink, leading: 1.12 });
        c.globalAlpha = 1;
      });
      return over;
    }
    case "calendar": {
      c.fillStyle = p.tint;
      c.fillRect(0, 0, w, h);
      bubbles(c, w, h, p.soft, at / length);
      const title = need("The title", fitWords(c, scene.show, { width: s.w, height: s.h * 0.3, size: 72 * u, least: 40 * u, weight: 750, font }));
      write(c, title, s.x, s.y, { weight: 750, font, color: p.ink });
      const top = s.y + title.height + 44 * u;
      const cell = Math.min((s.w - 6 * 12 * u) / 7, (s.y + s.h - top - 3 * 12 * u) / 4);
      for (let i = 0; i < 28; i += 1) {
        const x = s.x + (i % 7) * (cell + 12 * u);
        const y = top + Math.floor(i / 7) * (cell + 12 * u);
        round(c, { x, y, w: cell, h: cell }, cell * 0.22, "#ffffff");
        const visitAt = [3, 17].indexOf(i);
        if (visitAt >= 0) tick(c, x + cell * 0.18, y + cell * 0.18, cell * 0.64, p.deep, "#ffffff", ease((at - 0.6 - visitAt * 1.1) / 0.45));
      }
      return over;
    }
    case "quote": {
      bubbles(c, w, h, mix(p.deep, p.main, 0.6), at / length);
      const q = ad.quote;
      const f = need("The review", fitWords(c, q ? `“${q.text}”` : "", { width: s.w, height: s.h - 190 * u, size: 92 * u, least: 42 * u, weight: 680, font, leading: 1.14 }));
      const pace = Math.min(0.55, (length * 0.55) / Math.max(1, f.lines.length));
      f.lines.forEach((line, i) => {
        c.globalAlpha = ease((at - i * pace) / 0.45);
        write(c, { ...f, lines: [line] }, s.x, s.y + 20 * u + i * f.size * 1.14, { weight: 680, font, color: "#ffffff" });
      });
      c.globalAlpha = ease((at - f.lines.length * pace) / 0.4);
      if (q) write(c, need("Who said it", fitWords(c, `${q.author}, ${q.source}${q.rating !== null ? ` · ${stars(q.rating)}` : ""}`, { width: s.w, height: 100 * u, size: 40 * u, least: 26 * u, weight: 560, font })), s.x, s.y + 60 * u + f.height, { weight: 560, font, color: mix(p.deep, "#ffffff", 0.8) });
      c.globalAlpha = 1;
      return over;
    }
    case "end": {
      bubbles(c, w, h, mix(p.deep, p.main, 0.6), at / length);
      const words = need("The last line", fitWords(c, scene.show || ad.cta, { width: s.w, height: s.h * 0.4, size: 104 * u, least: 48 * u, weight: 750, font, leading: 1.04 }));
      const name = need("Your name", fitWords(c, ad.brand.name, { width: s.w, height: 120 * u, size: 46 * u, least: 26 * u, weight: 640, font }));
      const total = name.height + 30 * u + words.height + 50 * u + 100 * u + (ad.host ? 64 * u : 0);
      let y = s.y + (s.h - total) / 2 + rise(at / 0.5);
      c.globalAlpha = ease(at / 0.4);
      write(c, name, s.x, y, { weight: 640, font, color: p.button === "#ffffff" ? mix(p.deep, "#ffffff", 0.8) : p.button });
      y += name.height + 30 * u;
      write(c, words, s.x, y, { weight: 750, font, color: "#ffffff", leading: 1.04 });
      y += words.height + 50 * u;
      button(c, ad.cta, s.x, y, 40 * u, { bg: p.button, ink: p.onButton, font });
      if (ad.host) write(c, fitWords(c, ad.host, { width: s.w, height: 50 * u, size: 32 * u, least: 20 * u, weight: 520, font }), s.x, y + 118 * u, { weight: 520, font, color: mix(p.deep, "#ffffff", 0.8) });
      c.globalAlpha = 1;
      return over;
    }
  }
}
