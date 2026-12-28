/**
 * Turning an ad's words and shots into a composition manifest, and a manifest into the worker's instructions. Pure.
 * A manifest that doesn't add up (a wrong size, a gap, a voice longer than the picture) is refused before a render starts.
 */
import { DIMENSIONS, isVideoFormat, LIMITS, type Format, type ItemContent, type Ratio, type Shot } from "./spec";
import { captionNodes, inkOn, pictureNodes, RENDERER, svgOf, wordNodes, type Brand, type Caption, type Manifest, type Scene, type SceneText } from "./scene";

export const DEFAULT_BRAND_COLOR = "#7a3cff";
const CENTER = { x: 0.5, y: 0.5 };
const TRANSITION_MS = 400;
const FPS = 30;
/** Held after the last word, so a voice never ends on the last frame. */
const TAIL_MS = 500;

export const brandOf = (input: { name: string; color?: string | null; logoAssetId?: string | null }): Brand => {
  const color = input.color && /^#[0-9a-f]{6}$/i.test(input.color) ? input.color : DEFAULT_BRAND_COLOR;
  return { name: input.name, color, ink: inkOn(color), logoAssetId: input.logoAssetId ?? null };
};

/** The asset a shot shows: the one chosen, or the one made for it from its current description. */
export function shotAsset(shot: Shot): string | null {
  if (shot.source.kind === "asset") return shot.source.assetId;
  if ((shot.source.kind === "image" || shot.source.kind === "clip") && shot.made?.prompt === shot.source.prompt) return shot.made.assetId;
  return null;
}

export type ManifestInput = {
  format: Format;
  content: ItemContent;
  ratio: Ratio;
  brand: Brand;
  /** What kind of file each asset is, so footage is played and a picture is shown. */
  kinds: ReadonlyMap<string, "image" | "video" | "logo" | "audio">;
  audio: { assetId: string; durationMs: number } | null;
  captions: Caption[];
};

export function buildManifest(input: ManifestInput): Manifest {
  const { format, content, ratio, brand } = input;
  const { width, height } = DIMENSIONS[ratio];
  const full: SceneText = { headline: content.headline, support: content.support, offer: content.offer, cta: content.cta, area: content.area };
  const sourceOf = (shot: Shot, label?: string) => {
    const assetId = shotAsset(shot);
    return assetId ? [{ assetId, focus: shot.focus ?? CENTER, ...(label ? { label } : {}) }] : [];
  };
  const shared = { version: 1 as const, renderer: RENDERER, ratio, width, height, fps: FPS, brand, captions: [], audio: null };
  if (format === "static") {
    const [shot] = content.shots;
    const scene: Scene = { key: shot.key, kind: shot.source.kind === "card" ? "card" : "still", sources: sourceOf(shot), startMs: 0, durationMs: 0, motion: "none", text: full, place: shot.source.kind === "card" ? "center" : "foot" };
    return { ...shared, kind: "still", durationMs: 0, transitionMs: 0, scenes: [scene] };
  }
  if (format === "before_after") {
    const [before, after] = content.shots;
    const scene: Scene = { key: "pair", kind: "pair", sources: [...sourceOf(before, "Before"), ...sourceOf(after, "After")], startMs: 0, durationMs: 0, motion: "none", text: full, place: "foot" };
    return { ...shared, kind: "still", durationMs: 0, transitionMs: 0, scenes: [scene] };
  }
  if (format === "carousel") {
    const scenes = content.shots.map((shot, index): Scene => {
      const last = index === content.shots.length - 1;
      const card = shot.source.kind === "card";
      return { key: shot.key, kind: card ? "card" : "still", sources: sourceOf(shot), startMs: 0, durationMs: 0, motion: "none", text: { headline: shot.text, ...(last ? { offer: shot.text === content.offer ? "" : content.offer, cta: content.cta, area: content.area } : {}) }, place: card ? "center" : "foot" };
    });
    return { ...shared, kind: "carousel", durationMs: 0, transitionMs: 0, scenes };
  }
  // Video. Shots run in order and overlap by one transition. The last one is held until the voice has finished.
  let at = 0;
  const scenes = content.shots.map((shot, index): Scene => {
    const card = shot.source.kind === "card";
    const assetId = shotAsset(shot);
    const moving = assetId !== null && input.kinds.get(assetId) === "video";
    const durationMs = Math.round(shot.seconds * 1000);
    const scene: Scene = { key: shot.key, kind: card ? "card" : moving ? "clip" : "still", sources: sourceOf(shot), startMs: at, durationMs, motion: card || moving ? "none" : "push_in", text: card ? { headline: shot.text || content.headline, offer: content.offer, cta: content.cta, area: content.area } : { headline: shot.text }, place: card ? "center" : "foot" };
    at += durationMs - (index < content.shots.length - 1 ? TRANSITION_MS : 0);
    return scene;
  });
  let durationMs = at;
  if (input.audio && input.audio.durationMs + TAIL_MS > durationMs) {
    const more = input.audio.durationMs + TAIL_MS - durationMs;
    scenes[scenes.length - 1].durationMs += more;
    durationMs += more;
  }
  return { ...shared, kind: "video", durationMs, transitionMs: scenes.length > 1 ? TRANSITION_MS : 0, scenes, captions: input.captions, audio: input.audio };
}

/** What is wrong with a manifest, in words. Empty when it can be rendered. */
export function manifestProblems(m: Manifest, maxSeconds: number = LIMITS.maxVideoSeconds): string[] {
  const out: string[] = [];
  const size = DIMENSIONS[m.ratio as Ratio];
  if (!size || size.width !== m.width || size.height !== m.height) out.push("The size doesn't match the shape.");
  if (!m.scenes.length || m.scenes.length > LIMITS.shots) out.push(`An ad has one to ${LIMITS.shots} shots.`);
  for (const scene of m.scenes) {
    const want = scene.kind === "card" ? 0 : scene.kind === "pair" ? 2 : 1;
    if (scene.sources.length !== want) out.push(scene.kind === "pair" ? "A before and after needs both photos." : "A shot has no picture yet.");
    if (scene.sources.some(({ focus }) => !(focus.x >= 0 && focus.x <= 1 && focus.y >= 0 && focus.y <= 1))) out.push("A crop point is outside the picture.");
  }
  if (m.kind !== "video") return [...new Set(out)];
  if (m.durationMs > maxSeconds * 1000) out.push(`The video runs ${Math.ceil(m.durationMs / 1000)} seconds. This kind of ad can be at most ${maxSeconds}.`);
  let end = 0;
  for (const [index, scene] of m.scenes.entries()) {
    if (scene.durationMs < LIMITS.minShotSeconds * 1000) out.push(`Each shot is at least ${LIMITS.minShotSeconds} seconds.`);
    if (scene.startMs !== (index === 0 ? 0 : end - m.transitionMs)) out.push("The shots don't line up.");
    end = scene.startMs + scene.durationMs;
  }
  if (end !== m.durationMs) out.push("The length doesn't match the shots.");
  if (m.audio && m.audio.durationMs > m.durationMs) out.push("The voice is longer than the video.");
  let said = 0;
  for (const caption of m.captions) {
    if (caption.startMs < said || caption.endMs <= caption.startMs || caption.endMs > m.durationMs) out.push("The captions don't line up with the voice.");
    said = caption.endMs;
  }
  return [...new Set(out)];
}

/** Captions from the voice's own timing: short lines that break at the end of a sentence or after about six words. */
export function captionsFrom(alignment: { characters: string[]; starts: number[]; ends: number[] }): Caption[] {
  const words: { text: string; startMs: number; endMs: number }[] = [];
  let word: (typeof words)[number] | null = null;
  alignment.characters.forEach((char, index) => {
    if (/\s/.test(char)) {
      if (word) words.push(word);
      word = null;
      return;
    }
    const startMs = Math.round(alignment.starts[index] * 1000);
    const endMs = Math.round(alignment.ends[index] * 1000);
    word = word ? { text: word.text + char, startMs: word.startMs, endMs } : { text: char, startMs, endMs };
  });
  if (word) words.push(word);
  const out: Caption[] = [];
  let line: typeof words = [];
  const close = () => {
    if (line.length) out.push({ startMs: line[0].startMs, endMs: Math.max(line[line.length - 1].endMs, line[0].startMs + 1), text: line.map((w) => w.text).join(" ") });
    line = [];
  };
  for (const w of words) {
    line.push(w);
    if (line.length >= 6 || /[.!?]$/.test(w.text)) close();
  }
  close();
  // Never overlapping, however the voice's own numbers round.
  return out.map((row, index) => ({ ...row, endMs: out[index + 1] ? Math.min(row.endMs, Math.max(row.startMs + 1, out[index + 1].startMs)) : row.endMs }));
}

/** The worker's instructions: sizes, times and drawings. It never sees a company, a person or a web address. */
export type RenderPlan = {
  renderer: string;
  name: string;
  kind: Manifest["kind"];
  width: number;
  height: number;
  fps: number;
  durationMs: number;
  transitionMs: number;
  frames: { kind: Scene["kind"]; durationMs: number; motion: Scene["motion"]; background: string; images: { file: string; x: number; y: number; w: number; h: number; focusX: number; focusY: number; contain?: boolean }[]; words: string }[];
  captions: { startMs: number; endMs: number; svg: string }[];
  audio: string | null;
};

export function renderPlan(m: Manifest, name: string): RenderPlan {
  const files = (nodes: ReturnType<typeof pictureNodes>) => nodes.flatMap((node) => (node.t === "image" ? [{ file: node.assetId, x: node.x, y: node.y, w: node.w, h: node.h, focusX: Math.max(0, node.focus.x), focusY: Math.max(0, node.focus.y), ...(node.focus.x < 0 ? { contain: true } : {}) }] : []));
  return {
    renderer: m.renderer,
    name,
    kind: m.kind,
    width: m.width,
    height: m.height,
    fps: m.fps,
    durationMs: m.durationMs,
    transitionMs: m.transitionMs,
    frames: m.scenes.map((scene) => {
      const pictures = pictureNodes(m, scene);
      const words = wordNodes(m, scene);
      const background = pictures.find((node) => node.t === "rect");
      return { kind: scene.kind, durationMs: scene.durationMs, motion: scene.motion, background: background?.t === "rect" ? background.fill : "#000000", images: [...files(pictures), ...files(words)], words: svgOf(m.width, m.height, words) };
    }),
    captions: m.captions.map((caption) => ({ startMs: caption.startMs, endMs: caption.endMs, svg: svgOf(m.width, m.height, captionNodes(m, caption.text)) })),
    audio: m.audio?.assetId ?? null,
  };
}

/** Every asset a manifest shows or plays, once each. */
export const assetsIn = (m: Manifest): string[] => [...new Set([...m.scenes.flatMap((scene) => scene.sources.map((source) => source.assetId)), ...(m.brand.logoAssetId ? [m.brand.logoAssetId] : []), ...(m.audio ? [m.audio.assetId] : [])])];

/** The longest an ad's own shots run, before any voice stretches the last one. */
export function plannedSeconds(format: Format, content: ItemContent): number {
  if (!isVideoFormat(format)) return 0;
  return content.shots.reduce((sum, shot) => sum + shot.seconds, 0) - (Math.max(0, content.shots.length - 1) * TRANSITION_MS) / 1000;
}
