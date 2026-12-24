/*
 * Renders film.html frame by frame, then joins the picture and the score.
 *
 *   node videos/intro-9pm/render.mjs                        the film (score.py must have written build/score.wav)
 *   node videos/intro-9pm/render.mjs --stills 1,5.5,12      single frames, into build/stills
 *   node videos/intro-9pm/render.mjs --sound                a new score.wav on the finished film, without drawing it again
 *   add --tall to any of these                          the 9:16 cut for Reels and TikTok
 *   node videos/intro-9pm/render.mjs --cues                 only build/cues.json, which score.py reads
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, renameSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");

const here = path.dirname(fileURLToPath(import.meta.url));
const build = path.join(here, "build");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : (process.argv[i + 1] ?? true);
};
const TALL = process.argv.includes("--tall");
const [WIDTH, HEIGHT] = TALL ? [1080, 1920] : [1920, 1080];
const FPS = Number(arg("fps", 60));
// Full-range JPEG to video-range BT.709, once only: a second pass turns white grey.
const TO_VIDEO = "scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv444p";
const BT709 = ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv"];
mkdirSync(build, { recursive: true });

const score = path.join(build, "score.wav");
const out = path.join(here, "dist", TALL ? "selestial-intro-vertical.mp4" : "selestial-intro.mp4");
const AAC = ["-c:a", "aac", "-b:a", "256k"];

if (process.argv.includes("--sound")) {
  const next = path.join(build, "with-sound.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", out, "-i", score, "-map", "0:v", "-map", "1:a", "-c:v", "copy", ...AAC, "-movflags", "+faststart", next], { stdio: "inherit" });
  renameSync(next, out);
  console.log(out);
  process.exit(0);
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--allow-file-access-from-files", "--force-color-profile=srgb"] });

async function open() {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
  page.on("pageerror", (error) => {
    console.error(error);
    process.exit(1);
  });
  await page.goto(pathToFileURL(path.join(here, "film.html")).href + (TALL ? "?tall" : ""));
  await page.evaluate(async () => {
    await document.fonts.load("600 40px Inter");
    await document.fonts.ready;
    await Promise.all([...document.images].map((img) => img.decode()));
  });
  const cdp = await page.context().newCDPSession(page);
  const shoot = async (t, format = "jpeg") => {
    await page.evaluate((time) => window.FILM.seek(time), t);
    const { data } = await cdp.send("Page.captureScreenshot", { format, ...(format === "jpeg" ? { quality: 97 } : {}) });
    return Buffer.from(data, "base64");
  };
  return { page, shoot };
}

const first = await open();
const { duration, cues } = await first.page.evaluate(() => ({ duration: window.FILM.duration, cues: window.FILM.cues }));
writeFileSync(path.join(build, "cues.json"), JSON.stringify({ duration, cues: cues.sort((a, b) => a.at - b.at) }, null, 1));

if (process.argv.includes("--cues")) {
  await browser.close();
} else if (arg("stills")) {
  const dir = path.join(build, "stills");
  mkdirSync(dir, { recursive: true });
  for (const t of String(arg("stills")).split(",").map(Number)) writeFileSync(path.join(dir, `${t.toFixed(2).padStart(5, "0")}.jpg`), await first.shoot(t));
  await browser.close();
} else {
  // Each worker encodes its own stretch without loss; the stretches are then joined and encoded once.
  const workers = Number(arg("workers", availableParallelism()));
  const total = Math.round(duration * FPS);
  const parts = Array.from({ length: workers }, (_, i) => [Math.round((i * total) / workers), Math.round(((i + 1) * total) / workers)]);
  let made = 0;
  const started = Date.now();
  await Promise.all(
    parts.map(async ([from, to], i) => {
      const { shoot } = i === 0 ? first : await open();
      const file = path.join(build, `part-${i}.mkv`);
      const enc = spawn("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS), "-i", "-", "-vf", TO_VIDEO, "-c:v", "libx264", "-preset", "ultrafast", "-qp", "4", ...BT709, file], { stdio: ["pipe", "inherit", "inherit"] });
      const closed = new Promise((resolve, reject) => enc.on("close", (code) => (code ? reject(new Error(`ffmpeg ${code}`)) : resolve())));
      for (let f = from; f < to; f += 1) {
        const frame = await shoot(f / FPS);
        if (!enc.stdin.write(frame)) await new Promise((resolve) => enc.stdin.once("drain", resolve));
        made += 1;
        if (made % 300 === 0) console.log(`${made}/${total} frames, ${((Date.now() - started) / 1000).toFixed(0)}s`);
      }
      enc.stdin.end();
      await closed;
    }),
  );
  await browser.close();
  writeFileSync(path.join(build, "parts.txt"), parts.map((_, i) => `file 'part-${i}.mkv'`).join("\n"));
  const sound = existsSync(score);
  mkdirSync(path.dirname(out), { recursive: true });
  execFileSync(
    "ffmpeg",
    ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", path.join(build, "parts.txt"), ...(sound ? ["-i", score] : []), "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", String(arg("crf", 17)), "-profile:v", "high", ...BT709, ...(sound ? AAC : []), "-t", String(duration), "-movflags", "+faststart", out],
    { stdio: "inherit" },
  );
  execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", "62", "-i", out, "-frames:v", "1", "-q:v", "2", path.join(here, "dist", TALL ? "poster-vertical.jpg" : "poster.jpg")]);
  parts.forEach((_, i) => rmSync(path.join(build, `part-${i}.mkv`)));
  console.log(`${out}${sound ? "" : " (silent: run score.py first)"}`);
}
