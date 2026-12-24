/**
 * Renders the film's frames with headless Chromium and pipes them to ffmpeg.
 *   node render.mjs still <out-dir> 3.2 15.4 ...      chosen moments, as PNG
 *   node render.mjs video <out.mkv> [scale] [workers] every frame, split across browsers, then joined
 *   node render.mjs cover <out.jpg> [scale]           the thumbnail, 1280x720 at scale 1
 * Add --tall to any of them for the 9:16 version, 1080x1920 at scale 1, and --film=<folder> for another film.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const film = process.argv.find((a) => a.startsWith("--film="))?.slice(7);
const here = film ? resolve(film) : dirname(fileURLToPath(import.meta.url));
const cues = JSON.parse(readFileSync(join(here, "cues.json"), "utf8"));
const captions = readFileSync(join(here, "captions.vtt"), "utf8");
const args = process.argv.slice(2), tall = args.includes("--tall"), [mode, out, ...rest] = args.filter((a) => !a.startsWith("--"));
const [width, height] = tall ? [1080, 1920] : [1920, 1080];

async function open(scale) {
  const browser = await chromium.launch({ args: ["--allow-file-access-from-files"] });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  page.on("pageerror", (e) => { console.error(e); process.exit(1); });
  await page.goto(`file://${join(here, "index.html")}${tall ? "?tall" : ""}`);
  await page.evaluate((x) => window.start(...x), [cues, captions]);
  const cdp = await page.context().newCDPSession(page);
  const shot = async (t, format = "jpeg") => {
    await page.evaluate((x) => { window.seek(x); return new Promise((r) => requestAnimationFrame(() => r())); }, t);
    const { data } = await cdp.send("Page.captureScreenshot", { format, ...(format === "jpeg" ? { quality: 96 } : {}), clip: { x: 0, y: 0, width, height, scale }, optimizeForSpeed: true });
    return Buffer.from(data, "base64");
  };
  return { browser, shot };
}
const run = async (args, feed) => {
  const p = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: ["pipe", "inherit", "inherit"] });
  const done = once(p, "close");
  if (feed) await feed(p.stdin);
  p.stdin.end();
  if ((await done)[0]) throw new Error("ffmpeg failed");
};

if (mode === "still") {
  mkdirSync(out, { recursive: true });
  const { browser, shot } = await open(1);
  for (const t of rest) writeFileSync(join(out, `${String(t).padStart(6, "0")}.png`), await shot(+t, "png"));
  await browser.close();
} else if (mode === "cover") {
  const browser = await chromium.launch({ args: ["--allow-file-access-from-files"] });
  const page = await browser.newPage({ viewport: tall ? { width, height } : { width: 1280, height: 720 }, deviceScaleFactor: +(rest[0] ?? 1) });
  await page.goto(`file://${join(here, "cover.html")}${tall ? "?tall" : ""}`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: out, type: "jpeg", quality: 95 });
  await browser.close();
} else {
  const scale = +(rest[0] ?? 1), workers = +(rest[1] ?? 4), total = Math.round(cues.duration * cues.fps), tmp = resolve(`${out}.parts`);
  mkdirSync(tmp, { recursive: true });
  // Short segments from one queue, so a slow scene doesn't leave the other browsers idle.
  const size = 120, jobs = Array.from({ length: Math.ceil(total / size) }, (_, i) => i), began = Date.now();
  let done = 0;
  await Promise.all(Array.from({ length: workers }, async () => {
    const { browser, shot } = await open(scale);
    for (let j; (j = jobs.shift()) !== undefined; ) {
      await run(["-f", "image2pipe", "-c:v", "mjpeg", "-r", String(cues.fps), "-i", "-", "-c:v", "libx264", "-preset", "ultrafast", "-qp", "8", "-pix_fmt", "yuv444p", join(tmp, `${String(j).padStart(4, "0")}.mkv`)], async (pipe) => {
        for (let i = j * size; i < Math.min(total, (j + 1) * size); i++) if (!pipe.write(await shot(i / cues.fps))) await once(pipe, "drain");
      });
      console.log(`${(++done * size)} / ${total} frames, ${((Date.now() - began) / 1000).toFixed(0)}s`);
    }
    await browser.close();
  }));
  writeFileSync(join(tmp, "list.txt"), Array.from({ length: Math.ceil(total / size) }, (_, i) => `file '${String(i).padStart(4, "0")}.mkv'`).join("\n"));
  await run(["-f", "concat", "-safe", "0", "-i", join(tmp, "list.txt"), "-c", "copy", out]);
  rmSync(tmp, { recursive: true });
}
