// node stills.mjs <out.jpg> <cols> <t…>  a contact sheet for review (ACT=1,2 loads only those acts, CUT=2 the second cut)
import { createRequire } from "node:module"; import { spawnSync } from "node:child_process"; import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { fileURLToPath } from "node:url";
const { chromium } = createRequire(process.env.PW ?? import.meta.url)("playwright"), [out, cols, ...ts] = process.argv.slice(2), d = mkdtempSync(tmpdir() + "/st-"), only = process.env.ACT?.split(",");
const b = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ["--allow-file-access-from-files"] }), p = await b.newPage({ viewport: { width: 1920, height: 1080 } }); p.on("pageerror", (e) => console.log("ERR", String(e.stack).slice(0, 500)));
await p.goto("file://" + fileURLToPath(new URL("index.html", import.meta.url)) + `?${only ? "acts=" + only : ""}${process.env.CUT ? "&cut=" + process.env.CUT : ""}`); await p.evaluate(() => window.ready); let i = 0;
for (const t of ts) { await p.evaluate((x) => seek(x), +t); await p.screenshot({ path: `${d}/${String(i++).padStart(3, "0")}.jpg`, type: "jpeg", quality: 85 }); } await b.close();
spawnSync("ffmpeg", ["-v", "error", "-y", "-i", d + "/%03d.jpg", "-vf", `scale=${process.env.SZ ?? 640}:-1,tile=${cols}x${Math.ceil(ts.length / cols)}:padding=6`, "-frames:v", "1", out], { stdio: "inherit" });
