/**
 * How a finished ad is laid out: the composition manifest, and the drawing it becomes. Pure, with no imports, so the
 * screen's live preview and the render worker draw the very same thing from the same data.
 *
 * A manifest is everything needed to make the ad again: the source assets by id, their crop and timing, every word, the
 * brand as it was that day, the captions, the size and the renderer's version. It holds no web address and no file.
 * Real photos are placed, scaled and cropped. Nothing here can change what is in one.
 */
export const RENDERER = "selestial-ad-1";

export type Focus = { x: number; y: number };
export type SceneText = { headline?: string; support?: string; offer?: string; area?: string; cta?: string };
export type Scene = {
  key: string;
  /** still: one picture. clip: moving footage. pair: two pictures side by side. card: words on the brand color. */
  kind: "still" | "clip" | "pair" | "card";
  sources: { assetId: string; focus: Focus; label?: string }[];
  startMs: number;
  durationMs: number;
  motion: "none" | "push_in";
  text: SceneText;
  /** Where the words sit. Cards center them; everything else keeps them at the foot, over a shade. */
  place: "foot" | "center";
};
export type Brand = { name: string; color: string; ink: string; logoAssetId: string | null };
export type Caption = { startMs: number; endMs: number; text: string };
export type Manifest = {
  version: 1;
  renderer: string;
  kind: "still" | "carousel" | "video";
  ratio: string;
  width: number;
  height: number;
  fps: number;
  durationMs: number;
  transitionMs: number;
  brand: Brand;
  scenes: Scene[];
  captions: Caption[];
  audio: { assetId: string; durationMs: number } | null;
};

export type Node =
  | { t: "image"; assetId: string; x: number; y: number; w: number; h: number; focus: Focus }
  | { t: "rect"; x: number; y: number; w: number; h: number; r: number; fill: string }
  | { t: "shade"; x: number; y: number; w: number; h: number }
  | { t: "text"; x: number; y: number; size: number; weight: number; fill: string; anchor: "start" | "middle"; value: string };

/** Inter's advance widths at weight 700, in thousandths of the type size: enough to break lines the same way everywhere. */
const WIDE: Record<string, number> = { " ": 240, i: 280, l: 280, I: 290, j: 290, f: 380, t: 390, r: 410, ".": 300, ",": 300, "'": 260, "’": 260, ":": 300, "-": 470, m: 900, w: 830, M: 910, W: 1050, "%": 980, "@": 1010, "&": 680, $: 660 };
const wide = (char: string) => WIDE[char] ?? (/[A-Z]/.test(char) ? 730 : /[0-9]/.test(char) ? 660 : /[a-z]/.test(char) ? 600 : 1000);
export const textWidth = (text: string, size: number): number => ([...text].reduce((sum, char) => sum + wide(char), 0) * size) / 1000;

/** Words over at most `most` lines. A word wider than the line is split, and what doesn't fit ends in an ellipsis. */
export function wrap(text: string, size: number, width: number, most: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean).flatMap((word) => {
    const parts: string[] = [];
    let part = "";
    for (const char of word) {
      if (part && textWidth(part + char, size) > width) {
        parts.push(part);
        part = char;
      } else part += char;
    }
    return part ? [...parts, part] : parts;
  });
  const lines: string[] = [];
  for (const word of words) {
    const last = lines[lines.length - 1];
    if (last !== undefined && textWidth(`${last} ${word}`, size) <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  if (lines.length <= most) return lines;
  let cut = lines[most - 1];
  while (cut && textWidth(`${cut}…`, size) > width) cut = cut.slice(0, -1);
  return [...lines.slice(0, most - 1), `${cut.trimEnd()}…`];
}

/** The largest size, from `big` down to `small`, at which the words fit in `most` lines without being cut. */
function fitted(text: string, big: number, small: number, width: number, most: number): { size: number; lines: string[] } {
  for (let size = big; size > small; size -= 2) {
    const lines = wrap(text, size, width, most);
    if (!lines.some((line) => line.endsWith("…"))) return { size, lines };
  }
  return { size: small, lines: wrap(text, small, width, most) };
}

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** White or near-black, whichever reads better on a color. */
export const inkOn = (hex: string): string => (1.05 / (luminance(hex) + 0.05) >= (luminance(hex) + 0.05) / 0.0565 ? "#ffffff" : "#170a46");

/** How tall the two photos of a before and after are together. Everything under them is for words. */
const pairHeight = (m: Pick<Manifest, "width" | "height">) => m.height - Math.round(Math.min(m.width, m.height) * 0.39) - (m.height / m.width > 1.5 ? Math.round(m.height * 0.12) : 0);

/** The pictures of a scene, before any words. */
export function pictureNodes(m: Manifest, scene: Scene): Node[] {
  const { width: W, height: H } = m;
  if (scene.kind === "card") return [{ t: "rect", x: 0, y: 0, w: W, h: H, r: 0, fill: m.brand.color }];
  if (scene.kind === "pair") {
    // The words get a band of their own, so nothing is laid over the evidence.
    const P = pairHeight(m);
    const tall = P > W;
    const gap = Math.round(Math.min(W, H) * 0.008);
    const [a, b] = scene.sources;
    const back: Node = { t: "rect", x: 0, y: 0, w: W, h: H, r: 0, fill: "#170a46" };
    if (!a || !b) return [back];
    return tall
      ? [back, { t: "image", assetId: a.assetId, x: 0, y: 0, w: W, h: Math.floor((P - gap) / 2), focus: a.focus }, { t: "image", assetId: b.assetId, x: 0, y: Math.ceil((P + gap) / 2), w: W, h: Math.floor((P - gap) / 2), focus: b.focus }]
      : [back, { t: "image", assetId: a.assetId, x: 0, y: 0, w: Math.floor((W - gap) / 2), h: P, focus: a.focus }, { t: "image", assetId: b.assetId, x: Math.ceil((W + gap) / 2), y: 0, w: Math.floor((W - gap) / 2), h: P, focus: b.focus }];
  }
  const source = scene.sources[0];
  return source ? [{ t: "image", assetId: source.assetId, x: 0, y: 0, w: W, h: H, focus: source.focus }] : [];
}

/** The words, labels and logo of a scene, over whatever is behind them. */
export function wordNodes(m: Manifest, scene: Scene): Node[] {
  const { width: W, height: H } = m;
  const unit = Math.min(W, H);
  const pad = Math.round(unit * 0.07);
  // Story and reel placements cover the top and foot of a tall ad with their own buttons.
  const story = H / W > 1.5;
  const foot = story ? Math.round(H * 0.17) : pad;
  const top = story ? Math.round(H * 0.12) : pad;
  const width = W - pad * 2;
  const center = scene.place === "center";
  const ink = scene.kind === "card" ? m.brand.ink : "#ffffff";
  const nodes: Node[] = [];
  const pair = scene.kind === "pair";
  const { headline = "", offer = "", cta = "" } = scene.text;
  const support = pair ? "" : (scene.text.support ?? "");
  const area = pair ? "" : (scene.text.area ?? "");
  /** The band under two photos is shorter than a whole picture, so its words are smaller. */
  const k = pair ? 0.72 : 1;

  if (scene.kind === "pair") {
    const size = Math.round(unit * 0.036);
    for (const [index, source] of scene.sources.entries()) {
      if (!source.label) continue;
      const P = pairHeight(m);
      const tall = P > W;
      const x = !tall && index === 1 ? Math.round(W / 2) + pad / 2 : pad / 2;
      const y = (tall && index === 1 ? Math.round(P / 2) : story && index === 0 ? Math.round(H * 0.08) : 0) + pad / 2;
      nodes.push({ t: "rect", x, y, w: Math.round(textWidth(source.label, size) + size * 1.4), h: Math.round(size * 1.8), r: Math.round(size * 0.9), fill: "#170a46" }, { t: "text", x: x + size * 0.7, y: y + size * 1.25, size, weight: 700, fill: "#ffffff", anchor: "start", value: source.label });
    }
  }

  const head = headline ? fitted(headline, Math.round(unit * (center ? 0.105 : 0.082) * k), Math.round(unit * 0.05 * k), pair && m.brand.logoAssetId ? width - unit * 0.19 : width, pair ? 2 : story ? 4 : 3) : { size: 0, lines: [] };
  const small = Math.round(unit * 0.04 * k);
  const supportLines = support ? wrap(support, small, width, 2) : [];
  const offerSize = Math.round(unit * 0.046 * k);
  const offerLines = offer ? wrap(offer, offerSize, width - offerSize * 1.6, 2) : [];
  const ctaSize = Math.round(unit * 0.042 * k);
  const ctaLines = cta ? wrap(cta, ctaSize, width - ctaSize * 2.4, 1) : [];
  const areaLines = area ? wrap(area, Math.round(small * 0.86), width, 1) : [];
  const gap = Math.round(unit * 0.024 * k);
  const heights = [
    head.lines.length ? head.lines.length * head.size * 1.08 : 0,
    supportLines.length ? supportLines.length * small * 1.3 : 0,
    offerLines.length ? offerLines.length * offerSize * 1.25 + offerSize * 0.9 : 0,
    ctaLines.length ? ctaSize * 2.3 : 0,
    areaLines.length ? small * 1.2 : 0,
  ].filter(Boolean);
  const block = heights.reduce((sum, h) => sum + h, 0) + gap * Math.max(0, heights.length - 1);
  if (!block) return nodes;
  let y = center ? Math.round((H - block) / 2) : pair ? pairHeight(m) + Math.round(unit * 0.035) : Math.round(H - foot - block);
  if (!center && !pair) nodes.push({ t: "shade", x: 0, y: Math.max(0, y - Math.round(unit * 0.22)), w: W, h: H - Math.max(0, y - Math.round(unit * 0.22)) });
  y = Math.max(y, top);
  const logoTop = pair ? pairHeight(m) + Math.round(unit * 0.05) : top;
  const x = center ? W / 2 : pad;
  const anchor = center ? ("middle" as const) : ("start" as const);
  const left = (w: number) => (center ? Math.round((W - w) / 2) : pad);
  const lines = (list: string[], size: number, weight: number, step: number) => {
    for (const value of list) {
      nodes.push({ t: "text", x, y: Math.round(y + size * 0.86), size, weight, fill: ink, anchor, value });
      y += size * step;
    }
  };
  if (head.lines.length) {
    lines(head.lines, head.size, 700, 1.08);
    y += gap;
  }
  if (supportLines.length) {
    lines(supportLines, small, 500, 1.3);
    y += gap;
  }
  if (offerLines.length) {
    const w = Math.round(Math.max(...offerLines.map((line) => textWidth(line, offerSize))) + offerSize * 1.6);
    const h = Math.round(offerLines.length * offerSize * 1.25 + offerSize * 0.9);
    const fill = scene.kind === "card" ? m.brand.ink : m.brand.color;
    nodes.push({ t: "rect", x: left(w), y: Math.round(y), w, h, r: Math.round(offerSize * 0.5), fill });
    offerLines.forEach((value, index) => nodes.push({ t: "text", x: center ? W / 2 : pad + offerSize * 0.8, y: Math.round(y + offerSize * (1.32 + index * 1.25)), size: offerSize, weight: 700, fill: scene.kind === "card" ? m.brand.color : m.brand.ink, anchor, value }));
    y += h + gap;
  }
  if (ctaLines.length) {
    const w = Math.round(textWidth(ctaLines[0], ctaSize) + ctaSize * 2.4);
    const h = Math.round(ctaSize * 2.3);
    const fill = scene.kind === "card" ? m.brand.ink : "#ffffff";
    nodes.push({ t: "rect", x: left(w), y: Math.round(y), w, h, r: Math.round(h / 2), fill }, { t: "text", x: left(w) + w / 2, y: Math.round(y + ctaSize * 1.5), size: ctaSize, weight: 700, fill: scene.kind === "card" ? m.brand.color : "#170a46", anchor: "middle", value: ctaLines[0] });
    y += h + gap;
  }
  if (areaLines.length) lines(areaLines, Math.round(small * 0.86), 500, 1.2);
  if (m.brand.logoAssetId) {
    const box = Math.round(unit * 0.15);
    nodes.push({ t: "rect", x: W - pad - box, y: logoTop - Math.round(box * 0.1), w: box, h: box, r: Math.round(box * 0.2), fill: "#ffffff" }, { t: "image", assetId: m.brand.logoAssetId, x: W - pad - box + Math.round(box * 0.12), y: logoTop + Math.round(box * 0.02), w: Math.round(box * 0.76), h: Math.round(box * 0.76), focus: { x: -1, y: -1 } });
  }
  return nodes;
}

/** One caption, near the foot and clear of the words and the placement's own buttons. */
export function captionNodes(m: Manifest, text: string): Node[] {
  const unit = Math.min(m.width, m.height);
  const size = Math.round(unit * 0.045);
  const lines = wrap(text, size, m.width * 0.8 - size, 2);
  const w = Math.round(Math.max(...lines.map((line) => textWidth(line, size))) + size * 1.4);
  const h = Math.round(lines.length * size * 1.3 + size * 0.7);
  const y = Math.round(m.height * 0.25);
  return [{ t: "rect", x: Math.round((m.width - w) / 2), y, w, h, r: Math.round(size * 0.4), fill: "#170a46" }, ...lines.map((value, index): Node => ({ t: "text", x: m.width / 2, y: Math.round(y + size * (1.2 + index * 1.3)), size, weight: 600, fill: "#ffffff", anchor: "middle", value }))];
}

const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Drawing instructions as SVG. Pictures are left out: the worker places the real files itself, and the preview draws its
 * own <image>. Every word is escaped, so nothing a person types can become markup.
 */
export function svgOf(width: number, height: number, nodes: readonly Node[]): string {
  const body = nodes
    .map((node) => {
      if (node.t === "rect") return `<rect x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" rx="${node.r}" fill="${escape(node.fill)}"/>`;
      if (node.t === "shade") return `<rect x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" fill="url(#shade)"/>`;
      if (node.t === "text") return `<text x="${node.x}" y="${node.y}" font-family="Inter" font-size="${node.size}" font-weight="${node.weight}" fill="${escape(node.fill)}" text-anchor="${node.anchor}">${escape(node.value)}</text>`;
      return "";
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#170a46" stop-opacity="0"/><stop offset="0.45" stop-color="#170a46" stop-opacity="0.6"/><stop offset="1" stop-color="#170a46" stop-opacity="0.9"/></linearGradient></defs>${body}</svg>`;
}

/** The captions as a WebVTT file. */
export function vttOf(captions: readonly Caption[]): string {
  const at = (ms: number) => `${String(Math.floor(ms / 3_600_000)).padStart(2, "0")}:${String(Math.floor(ms / 60_000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}.${String(Math.floor(ms % 1000)).padStart(3, "0")}`;
  return `WEBVTT\n\n${captions.map((row, index) => `${index + 1}\n${at(row.startMs)} --> ${at(row.endMs)}\n${row.text.replace(/-->/g, "→")}\n`).join("\n")}`;
}
