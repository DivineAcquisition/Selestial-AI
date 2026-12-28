/**
 * Pictures, clips and a voice for the creative set demonstration, drawn and spoken on this machine with sharp and FFmpeg.
 * They stand in for what a provider would send back, so the finished files are real files that can be opened and measured.
 * The rooms are drawings of nowhere, and the voice is FFmpeg's own test voice.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { request } from "node:http";
import sharp from "sharp";

const WALLS = ["#f3e9dc", "#e3ecef", "#eae4f2", "#e6efe2", "#f6e7e1", "#e9e6da"];
const SOFAS = ["#7a8fa6", "#a68a7a", "#6f8f7c", "#8c7aa6", "#b08968", "#5f7f93"];

/** A drawn room. `mess` puts things on the floor, for a "before". */
function room(seed: number, width: number, height: number, mess = false) {
  const wall = mess ? "#d9cfc0" : WALLS[seed % WALLS.length];
  const sofa = SOFAS[seed % SOFAS.length];
  const x = (share: number) => Math.round(share * width);
  const y = (share: number) => Math.round(share * height);
  const clutter = mess ? Array.from({ length: 14 }, (_, i) => `<rect x="${x(((i * 37 + seed * 11) % 90) / 100)}" y="${y(0.68 + ((i * 13) % 26) / 100)}" width="${x(0.05 + (i % 4) / 60)}" height="${y(0.02 + (i % 3) / 80)}" fill="${["#8b5e3c", "#4d6a8a", "#b84d4d", "#5c5c5c"][i % 4]}" transform="rotate(${(i * 29) % 50} ${x(0.5)} ${y(0.8)})"/>`).join("") : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${wall}"/><rect y="${y(0.62)}" width="100%" height="${y(0.38)}" fill="${mess ? "#a48c72" : "#c9a47c"}"/><rect x="${x(0.58)}" y="${y(0.1)}" width="${x(0.3)}" height="${y(0.3)}" fill="#cfe6f5" stroke="#fff" stroke-width="${x(0.012)}"/><line x1="${x(0.73)}" y1="${y(0.1)}" x2="${x(0.73)}" y2="${y(0.4)}" stroke="#fff" stroke-width="${x(0.008)}"/><rect x="${x(0.1)}" y="${y(0.45)}" width="${x(0.46)}" height="${y(0.1)}" rx="${x(0.03)}" fill="${sofa}"/><rect x="${x(0.07)}" y="${y(0.52)}" width="${x(0.52)}" height="${y(0.13)}" rx="${x(0.025)}" fill="${sofa}" opacity=".88"/><ellipse cx="${x(0.42)}" cy="${y(0.82)}" rx="${x(0.32)}" ry="${y(0.06)}" fill="${mess ? "#8d7b69" : "#f4efe6"}"/><rect x="${x(0.78)}" y="${y(0.5)}" width="${x(0.05)}" height="${y(0.12)}" fill="#a26b43"/><circle cx="${x(0.805)}" cy="${y(0.44)}" r="${x(0.06)}" fill="${mess ? "#7f8a5a" : "#5d9c6b"}"/>${clutter}</svg>`;
}

const png = (svg: string) => sharp(Buffer.from(svg)).png().toBuffer().then((bytes) => new Uint8Array(bytes));
export const illustration = (seed: number) => png(room(seed, 1024, seed % 2 ? 1024 : 1536));
/** Odd seeds are a before, even ones the after of the same room. */
export const jobPhoto = (seed: number) => (seed === 99 ? png(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><circle cx="200" cy="200" r="170" fill="#2f6f4f"/><path d="M200 90c60 40 60 140 0 220c-60-80-60-180 0-220z" fill="#fff"/></svg>`) : png(room(Math.ceil(seed / 2) + 1, 1600, 1200, seed % 2 === 1)));

const dir = mkdtempSync(path.join(os.tmpdir(), "creative-media-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
function ffmpeg(name: string, args: string[]): Uint8Array {
  const file = path.join(dir, name);
  const done = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args, file]);
  if (done.status !== 0) throw new Error(done.stderr.toString());
  return new Uint8Array(readFileSync(file));
}
/** Six seconds of a drawn room with a slow move, as a generated clip would be. */
export async function clip(seed: number): Promise<Uint8Array> {
  const still = path.join(dir, `clip-${seed}.png`);
  await sharp(Buffer.from(room(seed, 720, 1280))).png().toFile(still);
  return ffmpeg(`clip-${seed}.mp4`, ["-loop", "1", "-i", still, "-vf", "zoompan=z='1+0.0006*on':d=1:s=720x1280:fps=24:x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2'", "-t", "6", "-pix_fmt", "yuv420p", "-preset", "ultrafast"]);
}
/** A tone that rises and falls like speech, as long as the words take. */
export const voice = (seconds: number) => ffmpeg(`voice-${Math.round(seconds * 100)}.mp3`, ["-f", "lavfi", "-i", `sine=f=180:d=${seconds.toFixed(2)}`, "-af", "tremolo=f=4:d=0.8,volume=0.5"]);
export const measure = (bytes: Uint8Array, name: string) => {
  const file = path.join(dir, name);
  spawnSync("tee", [file], { input: bytes });
  return JSON.parse(spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height:format=duration", "-of", "json", file]).stdout.toString()) as { streams: { codec_type: string; codec_name: string; width?: number; height?: number }[]; format: { duration: string } };
};

/** Reaches the ad renderer on this machine, and only it: the test suite's guard refuses every other address. */
export const localFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  if (url.hostname !== "127.0.0.1") throw new Error(`Only this machine: ${url.href}`);
  const body = init?.body instanceof Blob ? Buffer.from(await init.body.arrayBuffer()) : typeof init?.body === "string" ? Buffer.from(init.body) : undefined;
  return new Promise<Response>((resolve, reject) => {
    const req = request(url, { method: init?.method ?? "GET", headers: Object.fromEntries(new Headers(init?.headers)) }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (part: Buffer) => parts.push(part));
      res.on("end", () => resolve(new Response(res.statusCode === 204 ? null : new Uint8Array(Buffer.concat(parts)), { status: res.statusCode, headers: { "content-type": String(res.headers["content-type"] ?? "") } })));
    });
    req.on("error", reject);
    req.end(body);
  });
}) as typeof fetch;
