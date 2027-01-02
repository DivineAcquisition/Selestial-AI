/**
 * The two vertical videos, frame by frame. Pure: frame 40 of a concept is always the same drawing, so a render that stops
 * can start again and give the same file. 1080 by 1920, silent, every word on screen as a caption inside the margins that
 * phones cover with their own buttons.
 *
 * How it moves comes from a style (FilmStyle). `FALLBACK_STYLE` is Selestial's own. When an operator has inspected a
 * reference video, its scene lengths, transitions and pace are kept as another version of the same shape
 * (convex/launchCreative.ts), and the company's own words, color and art are drawn to it.
 */
import { printedAddress, type Concept, type Scene } from "./concepts";
import { circle, group, line, path, paletteOf, rect, Sheet, tick, words, type Brand, type Palette } from "./draw";
import { drawable, fit } from "./type";

export const FILM_SIZE = { width: 1080, height: 1920 } as const;
/** Kept clear of words: the app's own bar above, its caption and buttons below and at the side. */
export const SAFE = { top: 250, bottom: 370, side: 90 } as const;

export type FilmStyle = {
  /** 0 is Selestial's own. A reference has its own number, and a finished video remembers which one it was made to. */
  version: number;
  label: string;
  fps: number;
  /** Seconds for each scene, in order. A concept with fewer scenes uses the first ones and the last. */
  seconds: number[];
  transition: "wipe" | "slide" | "cut";
  transitionSeconds: number;
  /** How long a line of words takes to arrive, and the wait between two of them. */
  enterSeconds: number;
  staggerSeconds: number;
};
export const FALLBACK_STYLE: FilmStyle = { version: 0, label: "Selestial's own style", fps: 24, seconds: [3.6, 4, 4, 3.4], transition: "wipe", transitionSeconds: 0.5, enterSeconds: 0.55, staggerSeconds: 0.28 };

export function styleProblems(style: FilmStyle): string[] {
  const out: string[] = [];
  if (style.fps !== 24 && style.fps !== 30) out.push("Frames per second must be 24 or 30.");
  if (style.seconds.length < 3 || style.seconds.length > 4) out.push("A style has 3 or 4 scenes.");
  if (style.seconds.some((s) => !(s >= 1.5 && s <= 8))) out.push("Each scene is 1.5 to 8 seconds.");
  const total = style.seconds.reduce((sum, s) => sum + s, 0);
  if (total < 6 || total > 30) out.push("A video is 6 to 30 seconds.");
  if (!(style.transitionSeconds >= 0 && style.transitionSeconds <= 1.2)) out.push("A transition is at most 1.2 seconds.");
  if (!(style.enterSeconds >= 0.1 && style.enterSeconds <= 1.5) || !(style.staggerSeconds >= 0 && style.staggerSeconds <= 1)) out.push("The words' timing is out of range.");
  return out;
}

const clamp = (t: number) => Math.max(0, Math.min(1, t));
const ease = (t: number) => 1 - (1 - clamp(t)) ** 3;
/** 0 to 1 as something arrives at `at`, over `over` seconds. */
const enter = (t: number, at: number, over: number) => ease((t - at) / over);
const shift = (inner: string, dx: number, dy: number, opacity = 1) => group(inner, `transform="translate(${Math.round(dx * 10) / 10} ${Math.round(dy * 10) / 10})"${opacity < 1 ? ` opacity="${Math.round(opacity * 100) / 100}"` : ""}`);

const W = FILM_SIZE.width;
const H = FILM_SIZE.height;
const X = SAFE.side;
const INNER = W - SAFE.side * 2;

type Tone = { back: string; ink: string; quiet: string; art: "dark" | "light" };
const toneOf = (scene: Scene, p: Palette): Tone =>
  scene.art === "clock" || scene.art === "building" ? { back: p.deep, ink: "#ffffff", quiet: p.soft, art: "dark" } : scene.art === "end" ? { back: p.brand, ink: p.onBrand, quiet: p.onBrand, art: p.onBrand === "#ffffff" ? "dark" : "light" } : { back: p.paper, ink: p.ink, quiet: p.mid, art: "light" };

type At = { s: Sheet; p: Palette; t: number; style: FilmStyle; concept: Concept; scene: Scene; tone: Tone };

/** The caption, rising into place line by line. Returns the y below it. */
function caption({ s, t, style, tone }: At, value: string, y: number, size = 104, maxLines = 4, at = 0.1): number {
  const fitted = fit(value, { width: INNER, maxLines, size, min: 56, weight: "heavy", leading: 1.1 });
  if (!fitted.fits) s.problems.push(`"${value.slice(0, 60)}" doesn't fit`);
  fitted.lines.forEach((row, i) => {
    const k = enter(t, at + i * style.staggerSeconds * 0.6, style.enterSeconds);
    if (k > 0) s.add(shift(words(row, X, y + fitted.size * 0.86 + i * fitted.size * 1.1, fitted.size, "heavy", tone.ink), 0, (1 - k) * 60, k));
  });
  return y + fitted.height;
}
function support({ s, t, style, tone }: At, value: string, y: number, at: number, size = 46): number {
  const fitted = fit(value, { width: INNER, maxLines: 3, size, min: 34, weight: "body", leading: 1.3 });
  if (!fitted.fits) s.problems.push(`"${value.slice(0, 60)}" doesn't fit`);
  const k = enter(t, at, style.enterSeconds);
  if (k > 0) s.add(shift(fitted.lines.map((row, i) => words(row, X, y + fitted.size * 0.86 + i * fitted.size * 1.3, fitted.size, "body", tone.quiet)).join(""), 0, (1 - k) * 36, k));
  return y + fitted.height;
}

function clock(a: At) {
  const { s, p, t } = a;
  const cx = W / 2;
  const cy = 1150;
  const r = 330;
  s.add(circle(cx, cy, r + 26, p.brand), circle(cx, cy, r, "#ffffff"));
  for (let i = 0; i < 12; i += 1) {
    const angle = (i / 12) * Math.PI * 2;
    s.add(line(cx + Math.sin(angle) * (r - 34), cy - Math.cos(angle) * (r - 34), cx + Math.sin(angle) * (r - (i % 3 ? 58 : 84)), cy - Math.cos(angle) * (r - (i % 3 ? 58 : 84)), p.mid, i % 3 ? 8 : 14));
  }
  // The morning goes by while the caption is read.
  const turn = Math.min(0.96, t * 0.25);
  const hand = (angle: number, length: number, width: number, color: string) => line(cx, cy, cx + Math.sin(angle) * length, cy - Math.cos(angle) * length, color, width);
  s.add(path(`M${cx} ${cy} L${cx} ${cy - 250} A250 250 0 ${turn > 0.5 ? 1 : 0} 1 ${cx + Math.sin(turn * Math.PI * 2 * 0.99) * 250} ${cy - Math.cos(turn * Math.PI * 2 * 0.99) * 250} Z`, p.accent, 'opacity="0.5"'));
  s.add(hand(turn * Math.PI * 2, 250, 16, p.deep), hand((9 / 12 + turn / 12) * Math.PI * 2, 160, 24, p.deep), circle(cx, cy, 24, p.accent));
}

function home(a: At) {
  const { s, p, t, scene } = a;
  const top = 1000;
  const x = 150;
  const w = W - 300;
  const each = 250;
  s.add(path(`M${x - 50} ${top} L${W / 2} ${top - 180} L${x + w + 50} ${top} Z`, p.deep));
  const cells = [[0, 0], [1, 0], [0, 1], [1, 1]] as const;
  cells.forEach(([cx, cy], i) => {
    const rx = x + (cx * w) / 2;
    const ry = top + cy * each;
    // Each room is wiped from dull to clean in turn.
    const k = enter(t, 0.7 + i * 0.55, 0.7);
    const room = (back: string, main: string, second: string) => {
      const base = ry + each - 14;
      const art = [
        rect(rx + 40, base - 92, 190, 92, main, 8) + rect(rx + 40, base - 106, 190, 14, second) + rect(rx + 262, base - 176, 80, 176, second, 8),
        rect(rx + 44, base - 78, 190, 78, main, 34) + rect(rx + 62, base - 150, 14, 80, second) + rect(rx + 268, base - 190, 74, 74, main, 37),
        rect(rx + 40, base - 70, 250, 70, main, 12) + rect(rx + 40, base - 126, 44, 126, second, 8) + rect(rx + 96, base - 96, 80, 34, second, 12),
        rect(rx + 40, base - 84, 260, 84, main, 26) + rect(rx + 62, base - 130, 216, 62, second, 22),
      ][i];
      return rect(rx, ry, w / 2, each, back) + art;
    };
    s.add(room("#d9d9d6", "#a8a8a3", "#8e8e89"));
    if (k > 0) s.add(`<clipPath id="room${i}"><rect x="${rx}" y="${ry}" width="${Math.max(0.1, (w / 2) * k)}" height="${each}"/></clipPath>`, group(room(i % 2 ? p.soft : "#ffffff", p.brand, p.mid), `clip-path="url(#room${i})"`));
    if (k > 0 && k < 1) s.add(rect(rx + (w / 2) * k - 7, ry, 14, each, p.accent));
    s.add(rect(rx, ry, w / 2, each, "none", 0, `stroke="${p.deep}" stroke-width="14"`));
  });
  void scene;
}

function building(a: At) {
  const { s, p, t } = a;
  const x = 210;
  const w = W - 420;
  const top = 850;
  const bottom = H - 190;
  s.add(rect(0, bottom, W, H - bottom, p.mid), rect(x, top, w, bottom - top, p.mid, 10), rect(x - 20, top - 26, w + 40, 26, p.brand, 6));
  const rows = 5;
  const cols = 4;
  for (let r = 0; r < rows; r += 1)
    for (let c = 0; c < cols; c += 1) {
      const order = (r * 7 + c * 5) % 11;
      const lit = enter(t, 0.5 + order * 0.16, 0.3);
      const wx = x + 44 + c * ((w - 88) / cols) + 14;
      const wy = top + 50 + r * 112;
      s.add(rect(wx, wy, (w - 88) / cols - 28, 78, p.deep, 6));
      if (lit > 0) s.add(rect(wx, wy, (w - 88) / cols - 28, 78, order % 3 ? p.soft : p.accent, 6, `opacity="${Math.round(lit * 100) / 100}"`));
    }
  const door = bottom - 190;
  s.add(rect(W / 2 - 130, door, 260, 190, p.accent, 8), rect(W / 2 - 112, door + 18, 104, 172, p.deep, 4), rect(W / 2 + 8, door + 18, 104, 172, p.deep, 4), rect(W / 2 - 24, door + 96, 10, 40, p.accent), rect(W / 2 + 14, door + 96, 10, 40, p.accent));
}

function list(a: At, y: number, kind: "numbers" | "ticks") {
  const { s, p, t, style, scene } = a;
  const rows = (scene.points ?? []).slice(0, 4).map((row) => ({ row, fitted: fit(row, { width: INNER - 200, maxLines: 2, size: 60, min: 38, weight: "heavy", leading: 1.14 }) }));
  let at = y;
  rows.forEach(({ row, fitted }, i) => {
    if (!fitted.fits) s.problems.push(`"${row.slice(0, 60)}" doesn't fit`);
    const h = Math.max(190, fitted.height + 90);
    const k = enter(t, 0.7 + i * style.staggerSeconds * 1.7, style.enterSeconds);
    if (k > 0) {
      const cy = at + h / 2;
      const badge = circle(X + 76, cy, 42, p.brand) + (kind === "numbers" ? words(String(i + 1), X + 76, cy + 17, 48, "heavy", p.onBrand, "middle") : tick(X + 54, cy - 22, 44, p.onBrand, 10));
      s.add(shift(rect(X, at, INNER, h, i % 2 ? p.soft : "#ffffff", 32) + badge + fitted.lines.map((value, l) => words(value, X + 150, cy - fitted.height / 2 + fitted.size * 0.86 + l * fitted.size * 1.14, fitted.size, "heavy", p.ink)).join(""), (1 - k) * 140, 0, k));
    }
    at += h + 30;
  });
  if (at > H - SAFE.bottom) s.problems.push("The list runs under the phone's own buttons");
}

function end(a: At) {
  const { s, p, t, style, concept, scene, tone } = a;
  const k = enter(t, 0.05, style.enterSeconds);
  // A street along the bottom, where the phone's own buttons sit: nothing there needs reading.
  const ground = H - 150;
  const street = concept.line === "commercial" ? [[-20, 270], [170, 380], [390, 230], [600, 410], [830, 310]] : [[-30, 190], [190, 230], [420, 180], [640, 250], [860, 200]];
  s.add(shift(rect(-20, ground, W + 40, 190, p.deep) + street.map(([sx, sh], i) => (concept.line === "commercial" ? rect(sx, ground - sh, 190, sh + 2, p.deep) + [0, 1, 2].map((r) => [0, 1].map((c) => rect(sx + 36 + c * 70, ground - sh + 40 + r * 70, 42, 36, (r + c + i) % 3 ? p.mid : p.accent, 4)).join("")).join("") : path(`M${sx - 14} ${ground - sh + 80} L${sx + 95} ${ground - sh} L${sx + 204} ${ground - sh + 80} Z`, p.deep) + rect(sx, ground - sh + 78, 190, sh - 76, p.deep) + rect(sx + 30, ground - sh + 108, 44, 44, i % 2 ? p.accent : p.mid, 4) + rect(sx + 114, ground - 84, 46, 86, p.mid, 4))).join(""), 0, (1 - k) * 120));
  const mark = new Sheet(W, H, p, s.brand);
  mark.mark(X, 300, 170, tone.art === "dark", INNER);
  s.problems.push(...mark.problems);
  s.add(shift(mark.parts.join(""), 0, (1 - k) * 50, k));
  let y = caption(a, scene.caption, 640, 150, 3, 0.35);
  if (scene.detail) y = support(a, scene.detail, y + 34, 0.8, 54);
  const address = printedAddress(concept.destination);
  const b = enter(t, 1.1, style.enterSeconds);
  if (address && b > 0) {
    const fitted = fit(address, { width: INNER - 90, maxLines: 2, size: 44, min: 26, weight: "heavy", leading: 1.2 });
    if (!fitted.fits) {
      // A web address has no spaces to break at, so it is broken after the company's own part of it.
      const cut = address.lastIndexOf("/") + 1;
      const parts = [address.slice(0, cut), address.slice(cut)].map((part) => fit(part, { width: INNER - 90, maxLines: 1, size: 44, min: 24, weight: "heavy" }));
      if (parts.some((part) => !part.fits)) s.problems.push("The web address doesn't fit");
      const size = Math.min(...parts.map((part) => part.size));
      s.add(shift(rect(X, y + 70, INNER, 170, p.accent, 36) + parts.map((part, i) => words(part.lines[0], X + 45, y + 70 + 68 + i * size * 1.3, size, "heavy", p.onAccent)).join(""), 0, (1 - b) * 50, b));
    } else {
      const h = fitted.height + 76;
      s.add(shift(rect(X, y + 70, INNER, h, p.accent, 36) + fitted.lines.map((row, i) => words(row, X + 45, y + 70 + 38 + fitted.size * 0.86 + i * fitted.size * 1.2, fitted.size, "heavy", p.onAccent)).join(""), 0, (1 - b) * 50, b));
    }
    y += 310;
  }
  if (y > H - SAFE.bottom + 60) s.problems.push("The end card runs under the phone's own buttons");
}

function drawScene(concept: Concept, scene: Scene, brand: Brand, p: Palette, style: FilmStyle, t: number): { inner: string; back: string; problems: string[] } {
  const s = new Sheet(W, H, p, brand);
  const tone = toneOf(scene, p);
  const a: At = { s, p, t, style, concept, scene, tone };
  if (scene.art === "end") end(a);
  else {
    if (scene.art === "clock") clock(a);
    if (scene.art === "home") home(a);
    if (scene.art === "building") building(a);
    let y = caption(a, scene.caption, SAFE.top + 20, scene.art === "building" ? 88 : 104, 4);
    if (scene.detail) y = support(a, scene.detail, y + 26, 0.8);
    if (scene.art === "steps" || scene.art === "checks") list(a, Math.max(y + 70, 640), scene.art === "steps" ? "numbers" : "ticks");
    if (scene.art === "home" && y > 790) s.problems.push("The caption runs into the picture");
    if (scene.art === "clock" && y > 790) s.problems.push("The caption runs into the picture");
    if (scene.art === "building" && y > 830) s.problems.push("The caption runs into the picture");
  }
  return { inner: s.parts.join(""), back: tone.back, problems: s.problems };
}

export type Film = { width: number; height: number; fps: number; frames: number; seconds: number; frame: (index: number) => string; problems: string[] };

export function drawFilm(concept: Concept, input: Brand, style: FilmStyle = FALLBACK_STYLE): Film {
  const brand = { ...input, company: drawable(input.company) || "Your company" };
  const p = paletteOf(brand);
  // The first scenes and always the last one, whatever the style's count.
  const scenes = concept.scenes.length <= style.seconds.length ? concept.scenes : [...concept.scenes.slice(0, style.seconds.length - 1), concept.scenes.at(-1)!];
  const lengths = scenes.map((_, i) => (i === scenes.length - 1 ? style.seconds.at(-1)! : style.seconds[i]));
  const starts = lengths.map((_, i) => lengths.slice(0, i).reduce((sum, value) => sum + value, 0));
  const seconds = lengths.reduce((sum, value) => sum + value, 0);
  const frames = Math.round(seconds * style.fps);
  const wrap = (inner: string, back: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${rect(0, 0, W, H, back)}${inner}</svg>`;
  const frame = (index: number) => {
    const t = Math.min(index / style.fps, seconds - 1e-6);
    let at = scenes.length - 1;
    while (at > 0 && t < starts[at]) at -= 1;
    const now = drawScene(concept, scenes[at], brand, p, style, t - starts[at]);
    const into = t - starts[at];
    if (at === 0 || style.transition === "cut" || into >= style.transitionSeconds) return wrap(now.inner, now.back);
    // The scene before, held at its last moment, gives way to this one.
    const before = drawScene(concept, scenes[at - 1], brand, p, style, lengths[at - 1]);
    const k = ease(into / style.transitionSeconds);
    if (style.transition === "slide") return wrap(shift(rect(0, 0, W, H, before.back) + before.inner, -W * k, 0) + shift(rect(0, 0, W, H, now.back) + now.inner, W * (1 - k), 0), before.back);
    const edge = H * (1 - k);
    return wrap(before.inner + `<clipPath id="wipe"><rect x="0" y="${Math.round(edge)}" width="${W}" height="${Math.round(H - edge)}"/></clipPath>` + group(rect(0, 0, W, H, now.back) + now.inner, 'clip-path="url(#wipe)"') + rect(0, edge - 16, W, 16, p.accent), before.back);
  };
  // Every scene is checked once it has fully arrived, when all its words are on screen.
  const problems = [...styleProblems(style), ...scenes.flatMap((scene, i) => drawScene(concept, scene, brand, p, style, lengths[i]).problems)];
  return { width: W, height: H, fps: style.fps, frames, seconds, frame, problems };
}
