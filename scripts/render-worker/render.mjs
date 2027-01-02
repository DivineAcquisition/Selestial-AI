/**
 * Draws one ad from a plan and its files (convex/lib/creative/manifest.ts RenderPlan). Pictures and words are laid out with
 * sharp; video is put together with FFmpeg in one pass. A picture is scaled and cropped, never retouched.
 *
 * Every number that reaches FFmpeg is checked here first and passed as an argument list, never through a shell, so
 * nothing in a plan can become a command.
 */
import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";

import sharp from "sharp";

const MAX_SECONDS = 60;
const SIZES = new Set(["1080x1080", "1080x1350", "1080x1920"]);
const FILE = /^[a-z0-9]{10,64}$/i;
const COLOR = /^#[0-9a-f]{6}$/i;

const whole = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;
const share = (value) => typeof value === "number" && value >= 0 && value <= 1;

/** Why a plan can't be drawn, or null. The worker trusts nothing it is handed. */
export function planProblem(plan) {
  if (!plan || typeof plan !== "object") return "no plan";
  if (!/^r\d{1,2}$/.test(plan.name ?? "")) return "name";
  if (!["still", "carousel", "video"].includes(plan.kind)) return "kind";
  if (!SIZES.has(`${plan.width}x${plan.height}`)) return "size";
  if (!Array.isArray(plan.frames) || plan.frames.length < 1 || plan.frames.length > 8) return "frames";
  if (plan.kind === "still" && plan.frames.length !== 1) return "frames";
  for (const frame of plan.frames) {
    if (!COLOR.test(frame.background ?? "")) return "background";
    if (!["still", "clip", "pair", "card"].includes(frame.kind)) return "frame kind";
    if (typeof frame.words !== "string" || frame.words.length > 60_000 || !frame.words.startsWith("<svg ")) return "words";
    // Only shapes and letters: nothing that could load a file or run.
    if (/<(?!\/?(?:svg|defs|linearGradient|stop|rect|text)\b)/.test(frame.words) || /href|url\((?!#shade\))|<!|javascript/i.test(frame.words)) return "words";
    if (!Array.isArray(frame.images) || frame.images.length > 4) return "images";
    for (const image of frame.images) if (!FILE.test(image.file ?? "") || !whole(image.x, 0, 4000) || !whole(image.y, 0, 4000) || !whole(image.w, 1, 4000) || !whole(image.h, 1, 4000) || !share(image.focusX) || !share(image.focusY)) return "image";
    if (plan.kind === "video" && !whole(frame.durationMs, 500, MAX_SECONDS * 1000)) return "frame length";
  }
  if (plan.kind !== "video") return null;
  if (!whole(plan.durationMs, 500, MAX_SECONDS * 1000) || !whole(plan.transitionMs, 0, 2000) || !whole(plan.fps, 15, 60)) return "timing";
  const total = plan.frames.reduce((sum, frame) => sum + frame.durationMs, 0) - plan.transitionMs * (plan.frames.length - 1);
  if (total !== plan.durationMs) return "length";
  if (plan.audio !== null && !FILE.test(plan.audio ?? "")) return "audio";
  if (!Array.isArray(plan.captions) || plan.captions.length > 200) return "captions";
  for (const caption of plan.captions) if (!whole(caption.startMs, 0, plan.durationMs) || !whole(caption.endMs, 1, plan.durationMs) || caption.endMs <= caption.startMs || typeof caption.svg !== "string" || /<(?!\/?(?:svg|defs|linearGradient|stop|rect|text)\b)/.test(caption.svg) || /href|<!/i.test(caption.svg)) return "caption";
  return null;
}

/** Every file a plan needs, once each. */
export const filesIn = (plans) => [...new Set(plans.flatMap((plan) => [...plan.frames.flatMap((frame) => frame.images.map((image) => image.file)), ...(plan.audio ? [plan.audio] : [])]))];

/** A picture cropped to fill a box around its focus, turned the way its own camera data says. */
async function fill(file, image) {
  const upright = await sharp(file, { limitInputPixels: 100_000_000 }).rotate().toBuffer({ resolveWithObject: true });
  const { width, height } = upright.info;
  if (image.contain) return sharp(upright.data).resize(image.w, image.h, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  const scale = Math.max(image.w / width, image.h / height);
  const w = Math.min(width, Math.round(image.w / scale));
  const h = Math.min(height, Math.round(image.h / scale));
  const left = Math.round((width - w) * image.focusX);
  const top = Math.round((height - h) * image.focusY);
  return sharp(upright.data).extract({ left, top, width: w, height: h }).resize(image.w, image.h, { fit: "fill" }).png().toBuffer();
}

const placed = async (frame, dir, which) => Promise.all(frame.images.filter(which).map(async (image) => ({ input: await fill(path.join(dir, image.file), image), left: image.x, top: image.y })));
const blank = (plan, background) => sharp({ create: { width: plan.width, height: plan.height, channels: 4, background } });
const isMark = (image) => image.contain === true;

/** One finished picture: background, photos, words, then the logo on top. */
async function still(plan, frame, dir) {
  const photos = await placed(frame, dir, (image) => !isMark(image));
  const marks = await placed(frame, dir, isMark);
  return blank(plan, frame.background).composite([...photos, { input: Buffer.from(frame.words) }, ...marks]).flatten({ background: frame.background }).png({ compressionLevel: 8 }).toBuffer();
}

/** The words and logo alone, on nothing, to lay over moving footage. */
async function overlay(plan, frame, dir) {
  return blank(plan, { r: 0, g: 0, b: 0, alpha: 0 }).composite([{ input: Buffer.from(frame.words) }, ...(await placed(frame, dir, isMark))]).png().toBuffer();
}

export function run(command, args, { timeoutMs = 600_000, signal } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], signal });
    const out = [];
    let tail = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (part) => out.push(part));
    child.stderr.on("data", (part) => (tail = (tail + part).slice(-2000)));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(out).toString("utf8"));
      else reject(Object.assign(new Error(`${command} stopped with ${code}`), { tail }));
    });
  });
}

/** What a finished video really is, read from the file. */
export async function probe(file) {
  const info = JSON.parse(await run("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height,duration:format=duration", "-of", "json", file], { timeoutMs: 30_000 }));
  const video = info.streams.find((stream) => stream.codec_type === "video");
  const audio = info.streams.find((stream) => stream.codec_type === "audio");
  return { width: video?.width ?? 0, height: video?.height ?? 0, codec: video?.codec_name ?? null, audio: audio?.codec_name ?? null, audioSeconds: audio ? Number(audio.duration ?? info.format.duration) : 0, durationMs: Math.round(Number(info.format.duration) * 1000) };
}
const hasSound = async (file) => (await run("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=index", "-of", "csv=p=0", file], { timeoutMs: 30_000 })).trim() !== "";

async function video(plan, dir, signal) {
  const { width: W, height: H, fps, durationMs, transitionMs } = plan;
  const inputs = [];
  const filters = [];
  let count = 0;
  const input = (...args) => {
    inputs.push(...args);
    return count++;
  };
  const seconds = (ms) => (ms / 1000).toFixed(3);
  const sounds = [];
  let at = 0;
  for (const [index, frame] of plan.frames.entries()) {
    const long = seconds(frame.durationMs);
    const photo = frame.images.find((image) => !isMark(image));
    if (frame.kind === "clip" && photo) {
      const file = path.join(dir, photo.file);
      const base = input("-i", file);
      const words = path.join(dir, `${plan.name}-w${index}.png`);
      await writeFile(words, await overlay(plan, frame, dir));
      const top = input("-loop", "1", "-t", long, "-i", words);
      // Footage shorter than its shot holds on its last frame; longer footage is cut.
      filters.push(`[${base}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}:(iw-ow)*${photo.focusX.toFixed(4)}:(ih-oh)*${photo.focusY.toFixed(4)},fps=${fps},tpad=stop_mode=clone:stop_duration=${long},trim=duration=${long},setpts=PTS-STARTPTS,setsar=1[b${index}]`);
      filters.push(`[${top}:v]fps=${fps},format=rgba,fade=t=in:st=0:d=0.35:alpha=1[w${index}]`, `[b${index}][w${index}]overlay=0:0:shortest=1,format=yuv420p[s${index}]`);
      // The person's own voice is kept only when there is no narration over it.
      if (!plan.audio && (await hasSound(file))) sounds.push({ source: `${base}:a`, at, long: frame.durationMs });
    } else {
      const picture = path.join(dir, `${plan.name}-p${index}.png`);
      const words = path.join(dir, `${plan.name}-w${index}.png`);
      const photos = await placed(frame, dir, (image) => !isMark(image));
      await writeFile(picture, await blank(plan, frame.background).composite(photos).flatten({ background: frame.background }).png().toBuffer());
      await writeFile(words, await overlay(plan, frame, dir));
      const base = input("-loop", "1", "-framerate", String(fps), "-t", long, "-i", picture);
      const top = input("-loop", "1", "-framerate", String(fps), "-t", long, "-i", words);
      const frames = Math.round((frame.durationMs / 1000) * fps);
      // A slow push in, drawn from a picture twice the size so it moves smoothly.
      const move = frame.motion === "push_in" ? `scale=${W * 2}:${H * 2},zoompan=z='1+0.06*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=${fps}` : `fps=${fps}`;
      filters.push(`[${base}:v]${move},setsar=1[b${index}]`, `[${top}:v]format=rgba,fade=t=in:st=0:d=0.35:alpha=1[w${index}]`, `[b${index}][w${index}]overlay=0:0:shortest=1,trim=duration=${long},setpts=PTS-STARTPTS,format=yuv420p[s${index}]`);
    }
    at += frame.durationMs - transitionMs;
  }
  let joined = "s0";
  let offset = plan.frames[0].durationMs - transitionMs;
  for (let index = 1; index < plan.frames.length; index += 1) {
    const next = `x${index}`;
    filters.push(transitionMs ? `[${joined}][s${index}]xfade=transition=fade:duration=${seconds(transitionMs)}:offset=${seconds(offset)}[${next}]` : `[${joined}][s${index}]concat=n=2:v=1:a=0[${next}]`);
    joined = next;
    offset += plan.frames[index].durationMs - transitionMs;
  }
  for (const [index, caption] of plan.captions.entries()) {
    const file = path.join(dir, `${plan.name}-c${index}.png`);
    await writeFile(file, await sharp(Buffer.from(caption.svg)).png().toBuffer());
    const over = input("-i", file);
    filters.push(`[${joined}][${over}:v]overlay=0:0:enable='between(t,${seconds(caption.startMs)},${seconds(caption.endMs)})'[k${index}]`);
    joined = `k${index}`;
  }
  const whole = seconds(durationMs);
  const audio = [];
  if (plan.audio) {
    const voice = input("-i", path.join(dir, plan.audio));
    filters.push(`[${voice}:a]aresample=48000,apad,atrim=duration=${whole}[sound]`);
    audio.push("-map", "[sound]");
  } else if (sounds.length) {
    sounds.forEach((sound, index) => filters.push(`[${sound.source}]aresample=48000,atrim=duration=${seconds(sound.long)},asetpts=PTS-STARTPTS,adelay=${sound.at}:all=1[a${index}]`));
    filters.push(`${sounds.map((_, index) => `[a${index}]`).join("")}amix=inputs=${sounds.length}:normalize=0,apad,atrim=duration=${whole}[sound]`);
    audio.push("-map", "[sound]");
  } else {
    // A silent track: some ad placements refuse a video with none.
    const quiet = input("-f", "lavfi", "-t", whole, "-i", "anullsrc=r=48000:cl=stereo");
    audio.push("-map", `${quiet}:a`);
  }
  const file = path.join(dir, `${plan.name}.mp4`);
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-protocol_whitelist", "file,pipe", ...inputs, "-filter_complex", filters.join(";"), "-map", `[${joined}]`, ...audio, "-t", whole, "-r", String(fps), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-movflags", "+faststart", "-map_metadata", "-1", file], { signal });
  const made = await probe(file);
  if (made.width !== W || made.height !== H || Math.abs(made.durationMs - durationMs) > 300) throw new Error(`The video came out ${made.width}x${made.height} and ${made.durationMs}ms`);
  return { name: `${plan.name}.mp4`, file, contentType: "video/mp4", width: W, height: H, durationMs: made.durationMs };
}

/** Draws a plan into `dir`, where its files already are. */
export async function draw(plan, dir, { signal } = {}) {
  const problem = planProblem(plan);
  if (problem) throw new Error(`The plan is wrong: ${problem}`);
  if (plan.kind === "video") return [await video(plan, dir, signal)];
  const out = [];
  for (const [index, frame] of plan.frames.entries()) {
    const name = plan.kind === "carousel" ? `${plan.name}-${index}.png` : `${plan.name}.png`;
    const file = path.join(dir, name);
    await writeFile(file, await still(plan, frame, dir));
    out.push({ name, file, contentType: "image/png", width: plan.width, height: plan.height, durationMs: 0 });
  }
  return out;
}
