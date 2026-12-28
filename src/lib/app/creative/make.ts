/**
 * Making a creative set's files in the browser: pictures as PNG, and videos as real, playable files
 * (docs/marketing/11-ad-creative-sets.md). Selestial's servers can't draw or encode video, and the footage is already here,
 * so nothing real is sent anywhere to be made. Every frame comes from ./draw.ts, the same code the preview uses.
 *
 * Videos are H.264 in MP4 at 30 frames a second. A browser that can't write that makes a WebM and says so. Sound is the
 * clip's own, only when the ad asks for it: no music is ever added.
 */
import type { InputVideoTrack } from "mediabunny";

import { SIZE_SPECS, type Size } from "../../../../convex/lib/marketing/creative/catalog";
import { sceneSeconds, videoSeconds, type Scene } from "../../../../convex/lib/marketing/creative/content";
import { InputNotice } from "../request-error";
import { drawMoment, drawStill, type Ad, type Picture } from "./draw";

export const FPS = 30;
/** Said to the person as it is. */
export class CantMake extends InputNotice {}
export class Stopped extends Error {}

export type Made = { files: { blob: Blob; width: number; height: number }[]; poster?: { blob: Blob; width: number; height: number }; seconds?: number; sound?: boolean; note?: string };

const files = new Map<string, Promise<Blob>>();
/** A stored file's bytes, read once for as long as the page is open. */
export function readFile(url: string): Promise<Blob> {
  let found = files.get(url);
  if (!found) {
    found = fetch(url).then((r) => {
      if (!r.ok) throw new CantMake("One of the files couldn't be read. Check your connection and try again.");
      return r.blob();
    });
    found.catch(() => files.delete(url));
    files.set(url, found);
  }
  return found;
}
export async function readPicture(url: string): Promise<Picture> {
  const image = await createImageBitmap(await readFile(url), { imageOrientation: "from-image" }).catch(() => {
    throw new CantMake("One of the photos couldn't be opened in this browser. Save it as a JPEG or PNG and add it again.");
  });
  return { image, width: image.width, height: image.height };
}

/** The app's own typeface, ready to draw with. */
export async function drawingFont(): Promise<string> {
  const family = getComputedStyle(document.body).fontFamily || "sans-serif";
  await Promise.all([500, 560, 620, 680, 740, 760].map((weight) => document.fonts.load(`${weight} 48px ${family}`))).catch(() => undefined);
  return family;
}

function canvasFor(size: Size) {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width: SIZE_SPECS[size].width, height: SIZE_SPECS[size].height });
  return { canvas, context: canvas.getContext("2d", { alpha: false })! };
}
const png = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new CantMake("This browser couldn't save the picture."))), "image/png"));
const tooLong = (names: string[], size: Size) => new CantMake(`${[...new Set(names)].join(", ")} ${names.length > 1 ? "don't" : "doesn't"} fit in the ${SIZE_SPECS[size].label.toLowerCase()} size. Shorten the words, or take that size out.`);

/** What an ad's words do at one size, without making anything: the parts that don't fit. */
export function misfits(ad: Ad): string[] {
  const { context } = canvasFor(ad.size);
  if (ad.style === "service_carousel" || (ad.style === "before_after" && ad.treatment === "cards")) return ad.content.cards.flatMap((_, i) => drawStill(context, ad, i));
  if (!ad.content.scenes.length) return drawStill(context, ad);
  return ad.content.scenes.flatMap((scene) => drawMoment(context, ad, scene, sceneSeconds(scene) * 0.98, sceneSeconds(scene), null));
}

export async function makeStills(ad: Ad, cards: number): Promise<Made> {
  const { canvas, context } = canvasFor(ad.size);
  const out: Made = { files: [] };
  for (let i = 0; i < cards; i += 1) {
    const over = drawStill(context, ad, i);
    if (over.length) throw tooLong(over, ad.size);
    out.files.push({ blob: await png(canvas), width: canvas.width, height: canvas.height });
  }
  return out;
}

/** What a video file is, read from the file itself. */
export async function lookAt(blob: Blob): Promise<{ seconds: number; width: number; height: number; sound: boolean; readable: boolean }> {
  const { ALL_FORMATS, BlobSource, Input } = await import("mediabunny");
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new CantMake("That file has no picture in it.");
    return { seconds: await input.computeDuration(), width: track.displayWidth, height: track.displayHeight, sound: (await input.getPrimaryAudioTrack()) !== null, readable: await track.canDecode() };
  } catch (error) {
    throw error instanceof CantMake ? error : new CantMake("That file couldn't be read as a video. Use MP4, MOV or WebM.");
  } finally {
    input.dispose();
  }
}
/** The same for a picture or a video, by its type. */
export async function measure(blob: Blob): Promise<{ width: number; height: number; seconds?: number }> {
  if (blob.type.startsWith("video/")) {
    const { width, height, seconds } = await lookAt(blob);
    return { width, height, seconds };
  }
  const image = await createImageBitmap(blob, { imageOrientation: "from-image" });
  return { width: image.width, height: image.height };
}

const usesClip = (s: Scene) => (s.kind === "person" || s.kind === "work") && Boolean(s.assetId);
/** Where in its clip a scene is, `at` seconds in. */
export const clipTime = (s: Scene, at: number) => (s.from ?? 0) + at * (s.speed ?? 1);

/**
 * One whole video: every frame drawn, encoded and written into a file that plays anywhere MP4 does. The file is opened
 * again before it is handed back, so a broken one is never kept.
 */
export async function makeVideo(ad: Ad, clips: ReadonlyMap<string, Blob>, options: { onProgress?: (share: number) => void; signal?: AbortSignal } = {}): Promise<Made> {
  const media = await import("mediabunny").catch(() => {
    throw new CantMake("The video maker didn't load. Check your connection and try again.");
  });
  const { scenes } = ad.content;
  const total = videoSeconds(scenes);
  const { canvas, context } = canvasFor(ad.size);
  const { width, height } = canvas;
  const bitrate = 6_000_000;
  const mp4 = await media.canEncodeVideo("avc", { width, height, bitrate }).catch(() => false);
  const webm = mp4 ? null : (await media.canEncodeVideo("vp9", { width, height, bitrate }).catch(() => false)) ? ("vp9" as const) : (await media.canEncodeVideo("vp8", { width, height, bitrate }).catch(() => false)) ? ("vp8" as const) : null;
  if (!mp4 && !webm) throw new CantMake("This browser can't make video files. Use the latest Chrome, Edge or Safari. Your ads are saved.");
  const stop = () => {
    if (options.signal?.aborted) throw new Stopped("Stopped.");
  };
  const notes: string[] = [];
  const inputs = new Map<string, InstanceType<typeof media.Input>>();
  const tracks = new Map<string, InputVideoTrack>();
  let output: InstanceType<typeof media.Output> | null = null;
  try {
    for (const scene of scenes) {
      if (!usesClip(scene) || inputs.has(scene.assetId!)) continue;
      const blob = clips.get(scene.assetId!);
      if (!blob) throw new CantMake("One of the clips couldn't be read. Try again.");
      const input = new media.Input({ source: new media.BlobSource(blob), formats: media.ALL_FORMATS });
      inputs.set(scene.assetId!, input);
      const track = await input.getPrimaryVideoTrack();
      if (!track || !(await track.canDecode())) throw new CantMake("This browser can't open one of the clips. Save it as an MP4 (H.264) and add it again. On an iPhone: Settings, Camera, Formats, Most Compatible.");
      tracks.set(scene.assetId!, track);
    }
    const audio = ad.content.sound ? await clipSound(media, scenes, inputs, total, options.signal) : null;
    const codec = audio ? (mp4 ? ((await media.canEncodeAudio("aac", { numberOfChannels: 2, sampleRate: 48_000, bitrate: 128_000 }).catch(() => false)) ? ("aac" as const) : null) : ("opus" as const)) : null;
    if (audio && !codec) notes.push("This browser can't write sound into an MP4, so it is silent with captions. Make it in Chrome or Edge on Windows or a Mac, or in Safari, to keep the sound.");
    if (!mp4) notes.push("This browser made a WebM, which Meta may not take. Make it again in Chrome, Edge or Safari for an MP4.");

    const target = new media.BufferTarget();
    output = new media.Output({ format: mp4 ? new media.Mp4OutputFormat({ fastStart: "in-memory" }) : new media.WebMOutputFormat(), target });
    const video = new media.CanvasSource(canvas, { codec: mp4 ? "avc" : webm!, bitrate, keyFrameInterval: 2 });
    output.addVideoTrack(video, { frameRate: FPS });
    const sound = codec ? new media.AudioBufferSource({ codec, bitrate: 128_000 }) : null;
    if (sound) output.addAudioTrack(sound);
    await output.start();
    if (sound && audio) await sound.add(audio);
    sound?.close();

    let poster: Blob | undefined;
    let n = 0;
    const frames = Math.round(total * FPS);
    let begins = 0;
    for (const [index, scene] of scenes.entries()) {
      const length = sceneSeconds(scene);
      // Counted from the start of the video, so rounding never adds up and words stay with their picture.
      const last = index === scenes.length - 1 ? frames : Math.round((begins + length) * FPS);
      const times = Array.from({ length: Math.max(0, last - n) }, (_, i) => (n + i) / FPS - begins);
      const track = usesClip(scene) ? tracks.get(scene.assetId!)! : null;
      const from = track ? await track.getFirstTimestamp() : 0;
      const shots = track ? new media.CanvasSink(track, { poolSize: 2 }).canvasesAtTimestamps(times.map((t) => Math.max(from, clipTime(scene, Math.max(0, t))))) : null;
      let clip: Picture | null = null;
      for (const at of times) {
        stop();
        if (shots) {
          const shot = (await shots.next()).value;
          // Past the clip's last frame, that frame stays.
          if (shot) clip = { image: shot.canvas, width: shot.canvas.width, height: shot.canvas.height };
          if (!clip) throw new CantMake("One of the clips has no picture where it starts. Choose a later start.");
        }
        const over = drawMoment(context, ad, scene, Math.max(0, at), length, clip);
        if (over.length) throw tooLong(over, ad.size);
        await video.add(n / FPS, 1 / FPS);
        n += 1;
        // The cover is the first scene once its words are all there.
        if (!poster && index === 0 && at >= length * 0.7) poster = await png(canvas);
        if (n % 6 === 0) {
          options.onProgress?.(n / frames);
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }
      await shots?.return?.();
      begins += length;
    }
    video.close();
    await output.finalize();
    output = null;
    const blob = new Blob([target.buffer!], { type: mp4 ? "video/mp4" : "video/webm" });
    const seen = await lookAt(blob);
    if (!seen.readable || seen.width !== width || seen.height !== height || Math.abs(seen.seconds - total) > 0.5) throw new CantMake("The video didn't come out whole. Try again.");
    options.onProgress?.(1);
    return { files: [{ blob, width, height }], ...(poster ? { poster: { blob: poster, width, height } } : {}), seconds: Math.round(seen.seconds * 10) / 10, sound: codec !== null, ...(notes.length ? { note: notes.join(" ") } : {}) };
  } catch (error) {
    if (output) await output.cancel().catch(() => undefined);
    throw error;
  } finally {
    for (const input of inputs.values()) input.dispose();
  }
}

/** The clips' own sound, each where its scene is. A clip played faster than it was filmed is silent. */
async function clipSound(media: typeof import("mediabunny"), scenes: readonly Scene[], inputs: ReadonlyMap<string, InstanceType<typeof media.Input>>, total: number, signal?: AbortSignal): Promise<AudioBuffer | null> {
  const mixer = new OfflineAudioContext(2, Math.ceil(total * 48_000), 48_000);
  let any = false;
  let begins = 0;
  for (const scene of scenes) {
    const length = sceneSeconds(scene);
    const track = usesClip(scene) && (scene.speed ?? 1) === 1 ? await inputs.get(scene.assetId!)!.getPrimaryAudioTrack() : null;
    if (track && (await track.canDecode())) {
      const start = scene.from ?? 0;
      for await (const { buffer, timestamp } of new media.AudioBufferSink(track).buffers(start, start + length)) {
        if (signal?.aborted) throw new Stopped("Stopped.");
        const node = mixer.createBufferSource();
        node.buffer = buffer;
        node.connect(mixer.destination);
        const at = timestamp - start;
        const skip = Math.max(0, -at);
        const left = length - Math.max(0, at);
        if (left > 0 && skip < buffer.duration) node.start(begins + Math.max(0, at), skip, left);
        any = true;
      }
    }
    begins += length;
  }
  return any ? mixer.startRendering() : null;
}
