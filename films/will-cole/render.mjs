#!/usr/bin/env node
/**
 * Renders the film. Frames are pure functions of time, so workers draw short segments in parallel.
 *   node render.mjs <out.mp4> [--words] [--jobs 4] [--from s --to s] [--draft] [--crf 16]
 * Fast passages are drawn at SUB samples a frame over a half-frame shutter and averaged: real motion blur.
 */
import { createRequire } from "node:module"; import { spawn } from "node:child_process"; import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i < 0 ? d : Number(process.argv[i + 1]); };
const out = process.argv[2], jobs = arg("jobs", 4), FPS = 60, draft = process.argv.includes("--draft"), words = process.argv.includes("--words");
const here = (f) => fileURLToPath(new URL(f, import.meta.url));
// 1440x2560 is what Meta's guide recommends for Reels ads; the page is laid out at 1080x1920.
const F0 = Math.round(arg("from", 0) * FPS), F1 = Math.round(arg("to", words ? 27 : 30) * FPS), SUB = draft ? 1 : 4;
// Seconds where something crosses the frame quickly.
const FAST = [[5.6, 7.2], [17.35, 19.45], [21.65, 22.85], [23.25, 25.5]].map((r) => r.map((t) => t - (words ? 3 : 0)));
const subs = (f) => (FAST.some(([a, b]) => f / FPS >= a && f / FPS < b) ? SUB : 1);
const segs = []; for (let f = F0; f < F1; ) { const s = subs(f); let e = f + 1; while (e < F1 && e - f < (s > 1 ? 24 : 60) && subs(e) === s) e++; segs.push({ f, e, s, i: segs.length }); f = e; }
const dir = mkdtempSync(join(tmpdir(), "film-")), started = Date.now(); let done = 0, shots = 0; const total = segs.reduce((n, g) => n + (g.e - g.f) * g.s, 0);
const queue = [...segs].sort((a, b) => (b.e - b.f) * b.s - (a.e - a.f) * a.s);
const ff = (args, input) => new Promise((ok, no) => { const p = spawn("ffmpeg", ["-y", "-v", "error", ...args], { stdio: [input ? "pipe" : "ignore", "inherit", "inherit"] }); p.on("close", (c) => (c ? no(new Error("ffmpeg " + c)) : ok())); if (input) input(p.stdin); });
async function worker() {
  const b = await chromium.launch({ args: ["--font-render-hinting=none", "--disable-lcd-text", "--force-color-profile=srgb"] });
  const p = await b.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: draft ? 1 : 4 / 3 }); p.on("pageerror", (e) => { throw e; });
  await p.goto("file://" + here("index.html") + (words ? "?cut=words" : "")); await p.evaluate(() => window.ready); const cdp = await p.context().newCDPSession(p);
  for (let g; (g = queue.shift()); ) {
    let pipe; // Screenshots are full-range BT.601 JPEGs; the film is limited-range BT.709. Say so once, here, or whites turn grey.
    const colour = "scale=in_range=full:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709,format=yuv444p";
    const vf = ["-vf", (g.s > 1 ? `tmix=frames=${g.s},select='eq(mod(n\\,${g.s})\\,${g.s - 1})',setpts=N/${FPS}/TB,` : "") + colour];
    const enc = ff(["-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS * g.s), "-i", "-", ...vf, "-r", String(FPS), "-frames:v", String(g.e - g.f), "-c:v", "libx264", "-preset", "ultrafast", "-qp", "6", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", join(dir, `${g.i}.mkv`)], (s) => (pipe = s));
    for (let f = g.f; f < g.e; f++) for (let s = 0; s < g.s; s++) {
      await p.evaluate((t) => seek(t), f / FPS + s / (g.s * 2 * FPS));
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
await ff(["-f", "concat", "-safe", "0", "-i", join(dir, "list"), ...(whole ? ["-i", here(words ? "audio/mix-words.wav" : "audio/mix.wav"), "-c:a", "aac", "-b:a", "256k"] : []), "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", String(arg("crf", 16)), "-profile:v", "high", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-movflags", "+faststart", "-shortest", out]);
rmSync(dir, { recursive: true }); console.log(`${out}: ${segs.length} segments, ${shots} drawings, ${Math.round((Date.now() - started) / 1000)}s`);
