#!/usr/bin/env node
/**
 * The YouTube thumbnail and the Reel cover, on the film's own violet panel.
 *   node covers.mjs <out dir>
 * thumbnail 2560x1440 (YouTube asks for 16:9 under 2 MB); cover 1080x1920 with everything inside the middle 3:4,
 * which is what the profile grid shows. The thumbnail keeps its bottom-right corner free for the running time.
 */
import { createRequire } from "node:module"; import { fileURLToPath } from "node:url"; import { join } from "node:path"; import { statSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright"), dir = process.argv[2];
const page = (q) => "file://" + fileURLToPath(new URL("index.html", import.meta.url)) + q;

function paint({ reel }) { // runs in the page: keep the panel, clear the scene, set the poster
  seek(57.05); document.querySelectorAll("#stage > *").forEach((e) => { if (e !== panel && e !== paper) e.remove(); });
  $("#dust").remove();
  const css = document.createElement("style");
  css.textContent = `
    .big { color: #fff; font-weight: 740; letter-spacing: -.044em; line-height: .98; white-space: nowrap; text-shadow: 0 10px 50px rgba(30,8,110,.35); }
    .face { border-radius: 60px; background: #fff; overflow: hidden; box-shadow: 0 60px 90px -30px rgba(16,3,72,.72), 0 14px 34px -10px rgba(16,3,72,.35); }
    .face .top { position: absolute; inset: 0 0 auto; height: 74%; }
    .face .ph { position: absolute; left: 50%; border-radius: 50%; background: #fff; box-shadow: 0 18px 40px -12px rgba(30,12,96,.45); }
    .face .ph img { width: 100%; height: 100%; border-radius: 50%; display: block; }
    .face b { position: absolute; left: 0; right: 0; bottom: 0; height: 26%; display: grid; place-items: center; font-weight: 720; letter-spacing: -.045em; color: #120f24; }
    .who { color: #fff; font-weight: 600; letter-spacing: -.03em; white-space: nowrap; }`;
  document.head.append(css);
  const face = ([id, name, tone], x, y, w, h, r) => { const p = Math.round(Math.min(w * .72, h * .74 - 22)); return add(`<div class="face" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;transform:rotate(${r}deg)"><div class="top g-${tone}"></div><div class="ph" style="width:${p}px;height:${p}px;margin-left:${-p / 2}px;top:${h * .74 - p - h * .025}px;padding:${w * .022}px"><img src="${av(id)}"></div><b style="font-size:${Math.min(w * .165, h * .19)}px">${name}</b></div>`); };
  const F = [["sales", "Sales", "violet"], ["dispatch", "Dispatch", "amber"], ["recruiter", "Recruiter", "green"], ["customer-care", "Care", "blue"]];
  const logo = (x, y, s) => add(`<svg style="left:${x}px;top:${y}px;overflow:visible" width="${354.47 * s}" height="${116 * s}" viewBox="0 0 354.47 116" fill="#fff"><path transform="translate(8 8)" d="${LOGO.mark}"/><path d="${LOGO.word}"/></svg>`);
  if (reel) {
    logo(540 - 177 * 1.2, 272, 1.2);
    add(`<div class="big" style="left:0;right:0;top:434px;text-align:center;font-size:170px">Hire the<br>whole back<br>office.</div>`);
    add(`<div class="who" style="left:0;right:0;top:956px;text-align:center;font-size:50px">AI office team for cleaning companies</div>`);
    face(F[0], 112, 1056, 414, 292, -2.5); face(F[1], 554, 1048, 414, 292, 2); face(F[2], 112, 1372, 414, 292, 2); face(F[3], 554, 1366, 414, 292, -2.5);
  } else {
    logo(92, 78, 1.12);
    add(`<div class="big" style="left:90px;top:268px;font-size:204px">Hire the<br>whole back<br>office.</div>`);
    add(`<div class="who" style="left:98px;top:908px;font-size:55px">AI office team for cleaning companies</div>`);
    face(F[0], 1172, 62, 350, 440, -4); face(F[1], 1546, 44, 350, 440, 3); face(F[2], 1160, 548, 350, 440, 3); face(F[3], 1540, 520, 350, 440, -3);
  }
  return Promise.all([...document.images].map((i) => i.decode()));
}

for (const [name, reel, scale, quality] of [["youtube-thumbnail", false, 4 / 3, 93], ["reel-cover", true, 1, 96]]) {
  const b = await chromium.launch({ args: ["--force-color-profile=srgb"] });
  const p = await b.newPage({ viewport: reel ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 }, deviceScaleFactor: scale }); p.on("pageerror", (e) => { throw e; });
  await p.goto(page(reel ? "?format=reel" : "")); await p.evaluate(() => window.ready); await p.evaluate(paint, { reel });
  const f = join(dir, name + ".jpg"); await p.screenshot({ path: f, type: "jpeg", quality }); await b.close(); console.log(f, Math.round(statSync(f).size / 1024), "KB");
}
