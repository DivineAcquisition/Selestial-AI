#!/usr/bin/env node
/**
 * Renders a lesson: frames in parallel, then sound.  node render.mjs 01 out.mp4 [--fps 60] [--from s --to s] [--draft] [--stills 3.5,10,42]
 */
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const { chromium } = createRequire(process.env.PLAYWRIGHT ? process.env.PLAYWRIGHT + "/x.js" : import.meta.url)("playwright");
const [n, out] = process.argv.slice(2), arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i < 0 ? d : process.argv[i + 1]; };
const draft = process.argv.includes("--draft"), FPS = Number(arg("fps", draft ? 15 : 60)), jobs = Number(arg("jobs", 4)), here = (f) => fileURLToPath(new URL(f, import.meta.url));
const open = async () => { const b = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ["--allow-file-access-from-files", "--font-render-hinting=none", "--disable-lcd-text", "--force-color-profile=srgb"] }); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } }); p.on("pageerror", (e) => { console.error(e); process.exit(1); }); await p.goto("file://" + here("index.html") + "?n=" + n); await p.evaluate(() => window.ready); return { b, p, cdp: await p.context().newCDPSession(p) }; };
const snap = async (s, t) => { await s.p.evaluate((t) => seek(t), t); return grab(s); };
const grab = async ({ cdp }) => Buffer.from((await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 95, optimizeForSpeed: true })).data, "base64");
const ff = (args, feed) => new Promise((ok, no) => { const c = spawn("ffmpeg", ["-y", "-v", "error", ...args], { stdio: [feed ? "pipe" : "ignore", "inherit", "inherit"] }); c.on("close", (e) => (e ? no(new Error("ffmpeg " + e)) : ok())); feed?.(c.stdin); });
const stills = arg("stills");
if (stills) { mkdirSync(out, { recursive: true }); const times = stills.split(","); await Promise.all(Array.from({ length: Math.min(jobs, times.length) }, async (_, w) => { const s = await open(); for (let i = w; i < times.length; i += jobs) writeFileSync(join(out, `${n}-${times[i].padStart(6, "0")}.jpg`), await snap(s, Number(times[i]))); await s.b.close(); })); process.exit(); }
const probe = await open(), D = await probe.p.evaluate(() => DURATION); await probe.b.close();
const F0 = Math.round(Number(arg("from", 0)) * FPS), F1 = Math.round(Math.min(D, Number(arg("to", D))) * FPS), dir = mkdtempSync(join(tmpdir(), "lesson-")), started = Date.now(), segs = [];
for (let f = F0; f < F1; f += FPS * 4) segs.push({ i: segs.length, f, e: Math.min(F1, f + FPS * 4) });
const queue = [...segs]; let done = 0; const colour = "scale=in_range=full:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709,format=yuv420p", tags = ["-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
await Promise.all(Array.from({ length: jobs }, async () => {
  const s = await open();
  for (let g; (g = queue.shift()); ) {
    let pipe; const enc = ff(["-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS), "-i", "-", "-vf", colour, "-c:v", "libx264", "-preset", "ultrafast", "-qp", "10", ...tags, join(dir, g.i + ".mkv")], (i) => (pipe = i));
    let pic, was = "";
    for (let f = g.f; f < g.e; f++) {
      const now = await s.p.evaluate((t) => seek(t).then(() => look(t)), f / FPS);
      if (!pic || !now || now !== was) pic = await grab(s);
      was = now;
      if (!pipe.write(pic)) await new Promise((r) => pipe.once("drain", r));
    }
    pipe.end(); await enc; if (++done % 6 === 0) console.log(`${Math.round((100 * done) / segs.length)}%  ${Math.round((Date.now() - started) / 1000)}s`);
  }
  await s.b.close();
}));
writeFileSync(join(dir, "list"), segs.map((g) => `file '${g.i}.mkv'`).join("\n"));
const mix = here(`build/${n}/mix.wav`), sound = existsSync(mix);
await ff(["-f", "concat", "-safe", "0", "-i", join(dir, "list"), ...(sound ? ["-ss", String(F0 / FPS), "-i", mix, "-c:a", "aac", "-b:a", "160k"] : []), "-c:v", "libx264", "-preset", draft ? "veryfast" : "medium", "-crf", String(arg("crf", draft ? 26 : 21)), "-pix_fmt", "yuv420p", "-profile:v", "high", ...tags, "-movflags", "+faststart", "-shortest", out]);
rmSync(dir, { recursive: true }); console.log(`${out}: ${F1 - F0} frames, ${Math.round((Date.now() - started) / 1000)}s`);
