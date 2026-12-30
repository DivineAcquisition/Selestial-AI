#!/usr/bin/env node
/**
 * Renders a film. Frames are pure functions of time, so workers draw short segments in parallel.
 *   node render.mjs <out.mp4> [--film ../vsl] [--scale 1|2] [--jobs 4] [--from s --to s] [--draft] [--reel|--feed|--size 1080x1350] [--query "?to=…"] [--audio audio/mix.wav] [--crf 16] [--resume <folder>]
 * --film is the folder of the film, from here: its page may set window.DURATION and window.FAST. The default is this one.
 * --resume takes the film-* folder a stopped render left in the temp folder and draws only what is missing (same options, unchanged film).
 * --reel is 1080x1920 and --feed 1080x1350: the page gets ?format=reel or ?format=feed.
 * --size draws at any other size and tells the page nothing. --query is added to the film's address, for a page with versions or acts,
 * and --audio is its sound, from the film's folder.
 * Fast passages are drawn at SUB samples a frame over a half-frame shutter and averaged: real motion blur.
 */
import { createRequire } from "node:module"; import { spawn, spawnSync } from "node:child_process"; import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const { chromium } = createRequire(process.env.PW ?? import.meta.url)("playwright");
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i < 0 ? d : Number(process.argv[i + 1]); };
const word = (k, d) => { const i = process.argv.indexOf("--" + k); return i < 0 ? d : process.argv[i + 1]; };
const out = process.argv[2], scale = arg("scale", 1), jobs = arg("jobs", 4), FPS = 60, draft = process.argv.includes("--draft"), format = ["reel", "feed"].find((f) => process.argv.includes("--" + f));
const film = process.argv.includes("--film") ? process.argv[process.argv.indexOf("--film") + 1] + "/" : "", here = (f) => fileURLToPath(new URL(film + f, import.meta.url)), url = "file://" + here("index.html") + (word("query", "") || (format ? `?format=${format}` : ""));
const [wide, high] = word("size", "1920x1080").split("x").map(Number);
const launch = () => chromium.launch({ executablePath: process.env.CHROMIUM, args: ["--allow-file-access-from-files", "--font-render-hinting=none", "--disable-lcd-text", "--force-color-profile=srgb", `--force-device-scale-factor=${scale}`] }); // raw captures follow this flag, not deviceScaleFactor alone
const about = await launch().then(async (b) => { const p = await b.newPage(); await p.goto(url); const a = await p.evaluate(() => ({ d: window.DURATION, fast: window.FAST })); await b.close(); return a; });
const F0 = Math.round(arg("from", 0) * FPS), F1 = Math.round(arg("to", about.d) * FPS), SUB = draft ? 1 : 4;
// Seconds where something crosses the frame quickly.
const FAST = about.fast ?? [[.7, 1.4], [2.3, 2.9], [3.9, 4.5], [5.3, 9.8], [11.7, 13.1], [14.2, 14.7], [17.7, 19], [19.7, 20.4], [22, 22.5], [24, 24.6], [25.4, 27.1], [28.2, 29.1], [29.7, 30.4], [30.9, 31.6], [33.5, 35.4], [35.7, 36.7], [37.6, 39.4], [40, 40.5], [41.6, 43.1], [43.4, 44.3], [45, 45.9], [46.1, 46.8], [47.5, 49.2], [51.6, 53], [53.8, 54.5], [55.5, 58.7]];
const subs = (f) => (FAST.some(([a, b]) => f / FPS >= a && f / FPS < b) ? SUB : 1);
const segs = []; for (let f = F0; f < F1; ) { const s = subs(f); let e = f + 1; while (e < F1 && e - f < (s > 1 ? 24 : 60) && subs(e) === s) e++; segs.push({ f, e, s, i: segs.length }); f = e; }
const resume = process.argv.includes("--resume") ? process.argv[process.argv.indexOf("--resume") + 1] : null;
const dir = resume ?? mkdtempSync(join(tmpdir(), "film-")), started = Date.now(); let done = 0, shots = 0;
const drawn = (g) => Number(spawnSync("ffprobe", ["-v", "error", "-count_packets", "-select_streams", "v", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", join(dir, `${g.i}.mkv`)]).stdout) === g.e - g.f;
const left = resume ? segs.filter((g) => !drawn(g)) : segs, total = left.reduce((n, g) => n + (g.e - g.f) * g.s, 0);
if (resume) console.log(`${left.length} of ${segs.length} segments left`);
const queue = [...left].sort((a, b) => (b.e - b.f) * b.s - (a.e - a.f) * a.s);
const ff = (args, input) => new Promise((ok, no) => { const p = spawn("ffmpeg", ["-y", "-v", "error", ...args], { stdio: [input ? "pipe" : "ignore", "inherit", "inherit"] }); p.on("close", (c) => (c ? no(new Error("ffmpeg " + c)) : ok())); if (input) input(p.stdin); });
async function worker() {
  const b = await launch();
  const p = await b.newPage({ viewport: { reel: { width: 1080, height: 1920 }, feed: { width: 1080, height: 1350 } }[format] ?? { width: wide, height: high }, deviceScaleFactor: scale }); p.on("pageerror", (e) => { throw e; });
  await p.goto(url); await p.evaluate(() => window.ready); const cdp = await p.context().newCDPSession(p);
  for (let g; (g = queue.shift()); ) {
    let pipe; // Screenshots are full-range BT.601 JPEGs; the film is limited-range BT.709. Say so once, here, or whites turn grey.
    const colour = "scale=in_range=full:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709,format=yuv444p";
    const vf = ["-vf", (g.s > 1 ? `tmix=frames=${g.s},select='eq(mod(n\\,${g.s})\\,${g.s - 1})',setpts=N/${FPS}/TB,` : "") + colour];
    const enc = ff(["-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS * g.s), "-i", "-", ...vf, "-r", String(FPS), "-frames:v", String(g.e - g.f), "-c:v", "libx264", "-preset", "ultrafast", "-qp", "6", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", join(dir, `${g.i}.mkv`)], (s) => (pipe = s));
    for (let f = g.f; f < g.e; f++) for (let s = 0; s < g.s; s++) {
      await p.evaluate((t) => { seek(t); }, f / FPS + s / (g.s * 2 * FPS));
      const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 97, optimizeForSpeed: true }); shots++;
      if (!pipe.write(Buffer.from(data, "base64"))) await new Promise((r) => pipe.once("drain", r));
    }
    pipe.end(); await enc; done++;
    if (done % 12 === 0) console.log(`${Math.round((100 * shots) / total)}%  ${Math.round((Date.now() - started) / 1000)}s`);
  }
  await b.close();
}
await Promise.all(Array.from({ length: jobs }, worker));
writeFileSync(join(dir, "list"), segs.map((g) => `file '${g.i}.mkv'`).join("\n"));
const whole = F0 === 0;
await ff(["-f", "concat", "-safe", "0", "-i", join(dir, "list"), ...(whole ? ["-i", here(word("audio", "audio/mix.wav")), "-c:a", "aac", "-b:a", "256k"] : []), "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", draft ? "veryfast" : scale > 1 ? "medium" : "slow", "-crf", String(arg("crf", 16)), "-profile:v", "high", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-movflags", "+faststart", "-shortest", out]);
rmSync(dir, { recursive: true }); console.log(`${out}: ${segs.length} segments, ${shots} drawings, ${Math.round((Date.now() - started) / 1000)}s`);
