#!/usr/bin/env node
/**
 * Renders both Reels cuts, or the feed variation. Frames are pure functions of time, so workers draw short segments in parallel.
 *   node render.mjs <result.mp4> <words.mp4> [--jobs 4] [--draft] [--crf 17]
 *   node render.mjs feed <feed.mp4> [the same options]
 * From the moment Will's video starts the two cuts are the same, 3 s apart, so that part is drawn once and used in both.
 * Fast passages are drawn at SUB samples a frame over a half-frame shutter and averaged: real motion blur.
 */
import { createRequire } from "node:module"; import { spawn, execFileSync } from "node:child_process"; import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i < 0 ? d : Number(process.argv[i + 1]); };
const [outResult, outWords] = process.argv.slice(2), jobs = arg("jobs", 4), FPS = 60, draft = process.argv.includes("--draft"), SUB = draft ? 1 : 4, FEED = outResult === "feed", HEIGHT = FEED ? 1350 : 1920;
// Meta's guide recommends 1440x2560 for Reels ads and 1440x1800 for the feed; the pages are laid out 1080 wide.
const SCALE = draft ? 1 : 4 / 3, SIZE = `${1080 * SCALE}x${HEIGHT * SCALE}`;
const here = (f) => fileURLToPath(new URL(f, import.meta.url));
// Seconds where something crosses the frame quickly, in the first cut's time.
const FAST = [[5.6, 7.2], [17.35, 19.45], [21.65, 22.85], [23.25, 25.5]];
const dir = mkdtempSync(join(tmpdir(), "film-")), started = Date.now(); let done = 0, shots = 0;
/** Splits frames a..b of a cut into segments. shift: how much earlier this cut runs than the first. */
function split(a, b, cut, shift) {
  const subs = (f) => (FAST.some(([x, y]) => f / FPS + shift >= x && f / FPS + shift < y) ? SUB : 1), out = [];
  for (let f = a; f < b; ) { const s = subs(f); let e = f + 1; while (e < b && e - f < (s > 1 ? 24 : 60) && subs(e) === s) e++; out.push({ f, e, s, cut, file: join(dir, `${cut}-${f}.mkv`) }); f = e; }
  return out;
}
const opening = split(0, 6 * FPS, "result", 0), shared = split(6 * FPS, 30 * FPS, "result", 0), short = split(0, 3 * FPS, "words", 3), feed = split(0, Math.floor(20.58 * FPS), "feed", 9.42), all = FEED ? feed : [...opening, ...shared, ...short];
const total = all.reduce((n, g) => n + (g.e - g.f) * g.s, 0), queue = [...all].sort((a, b) => (b.e - b.f) * b.s - (a.e - a.f) * a.s);
const ff = (args, input) => new Promise((ok, no) => { const p = spawn("ffmpeg", ["-y", "-v", "error", ...args], { stdio: [input ? "pipe" : "ignore", "inherit", "inherit"] }); p.on("close", (c) => (c ? no(new Error("ffmpeg " + c)) : ok())); if (input) input(p.stdin); });
const TAGS = ["-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
// The feed guide asks for files without edit lists. Without one the encoder's 1024 samples of lead-in are heard, so the sound starts that much sooner.
const NO_EDITS = ["-use_editlist", "0", "-bf", "0", "-af", "atrim=start_sample=1024,asetpts=PTS-STARTPTS"];
async function worker() {
  const b = await chromium.launch({ args: ["--font-render-hinting=none", "--disable-lcd-text", "--force-color-profile=srgb"] }), pages = {};
  const open = async (cut) => {
    const p = await b.newPage({ viewport: { width: 1080, height: HEIGHT }, deviceScaleFactor: SCALE }); p.on("pageerror", (e) => { throw e; });
    await p.goto("file://" + here(FEED ? "feed.html" : "index.html") + (cut === "words" ? "?cut=words" : "")); await p.evaluate(() => window.ready); return { p, cdp: await p.context().newCDPSession(p) };
  };
  for (let g; (g = queue.shift()); ) {
    const { p, cdp } = (pages[g.cut] ??= await open(g.cut)); await p.bringToFront();
    let pipe; // Screenshots are full-range BT.601 JPEGs; the film is limited-range BT.709. Say so once, here, or whites turn grey.
    const colour = "scale=in_range=full:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709,format=yuv444p";
    const vf = ["-vf", (g.s > 1 ? `tmix=frames=${g.s},select='eq(mod(n\\,${g.s})\\,${g.s - 1})',setpts=N/${FPS}/TB,` : "") + colour];
    const enc = ff(["-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS * g.s), "-i", "-", ...vf, "-r", String(FPS), "-frames:v", String(g.e - g.f), "-c:v", "libx264", "-preset", "ultrafast", "-qp", "6", ...TAGS, g.file], (s) => (pipe = s));
    for (let f = g.f; f < g.e; f++) for (let s = 0; s < g.s; s++) {
      await p.evaluate((t) => seek(t), f / FPS + s / (g.s * 2 * FPS));
      // The clip carries the scale: without it the picture comes back at the page's size, whatever the device scale is.
      const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 97, optimizeForSpeed: true, clip: { x: 0, y: 0, width: 1080, height: HEIGHT, scale: SCALE } }); shots++;
      if (!pipe.write(Buffer.from(data, "base64"))) await new Promise((r) => pipe.once("drain", r));
    }
    pipe.end(); await enc; done++;
    if (done % 8 === 0) console.log(`${Math.round((100 * shots) / total)}%  ${Math.round((Date.now() - started) / 1000)}s`);
  }
  await b.close();
}
await Promise.all(Array.from({ length: jobs }, worker));
for (const [out, segs, mix] of FEED ? [[outWords, feed, "audio/mix-feed.wav"]] : [[outResult, [...opening, ...shared], "audio/mix.wav"], [outWords, [...short, ...shared], "audio/mix-words.wav"]]) {
  const list = out.replace(/[^a-z0-9]/gi, "_") + ".txt"; writeFileSync(join(dir, list), segs.map((g) => `file '${g.file}'`).join("\n"));
  await ff(["-f", "concat", "-safe", "0", "-i", join(dir, list), "-i", here(mix), ...(FEED ? NO_EDITS : []), "-c:a", "aac", "-b:a", "256k", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", String(arg("crf", 17)), "-profile:v", "high", ...TAGS, "-movflags", "+faststart", "-shortest", out]);
  const size = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0:s=x", out]).toString().trim();
  if (size !== SIZE) throw new Error(`${out} is ${size}, not ${SIZE}`);
  console.log(`${out}: ${size}, ${Math.round((Date.now() - started) / 1000)}s`);
}
rmSync(dir, { recursive: true });
