#!/usr/bin/env node
/**
 * The film's thumbnail for the player, made from its own panel and screens.
 *   node thumbnail.mjs <out.jpg>
 * 2560x1440, under 2 MB. The middle stays free for the play button, and names stay above the controls on a phone.
 */
import { createRequire } from "node:module"; import { fileURLToPath } from "node:url"; import { statSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright"), out = process.argv[2];

function paint() { // runs in the page, after the film has drawn its opening app scene
  seek(62); const deep = document.createElement("canvas"), sky = $("canvas", panel); deep.width = sky.width; deep.height = sky.height; deep.getContext("2d").drawImage(sky, 0, 0); // the film's darkest violet, so the headline stands out
  seek(14.6); sky.getContext("2d").drawImage(deep, 0, 0);
  const hide = (e) => (e.style.visibility = "hidden");
  const show = (el, css) => { el.style.cssText += `;visibility:visible;opacity:1;translate:none;${css}`; return el; };
  $$("#room > .plane > svg").forEach(hide); $$("#stage > .layer .piece").forEach(hide); // the pointer, and the parts other scenes use
  show(win.plane, "transform:translate(960px,336px) perspective(2600px) rotateX(17deg) scale(1.16) translate(-720px,0)");
  show(tag, "color:rgba(255,255,255,.7);right:44px;top:26px;font-size:20px");
  add(`<svg style="left:${960 - 177 * .72}px;top:38px;overflow:visible;z-index:20" width="${354.47 * .72}" height="${116 * .72}" viewBox="0 0 354.47 116" fill="#fff"><path transform="translate(8 8)" d="${LOGO.mark}"/><path d="${LOGO.word}"/></svg>`);
  add(`<div class="h white abs" style="left:0;right:0;top:134px;text-align:center;font-size:146px;font-weight:740;letter-spacing:-.05em;white-space:nowrap;z-index:20;text-shadow:0 10px 50px rgba(30,8,110,.35)">Your office, on one screen.</div>`);
  const css = document.createElement("style");
  css.textContent = `
    .face { position: absolute; border-radius: 44px; background: #fff; overflow: hidden; z-index: 15; box-shadow: 0 50px 80px -26px rgba(12,2,60,.8), 0 14px 34px -10px rgba(12,2,60,.45); }
    .face .top { position: absolute; inset: 0 0 auto; height: 74%; }
    .face .ph { position: absolute; left: 50%; width: 208px; height: 208px; margin-left: -104px; top: 28px; padding: 6px; border-radius: 50%; background: #fff; box-shadow: 0 16px 34px -12px rgba(30,12,96,.45); }
    .face .ph img { width: 100%; height: 100%; border-radius: 50%; display: block; }
    .face b { position: absolute; left: 0; right: 0; bottom: 0; height: 26%; display: grid; place-items: center; font-size: 47px; font-weight: 720; letter-spacing: -.045em; color: #120f24; }`;
  document.head.append(css);
  for (const [id, name, tone, x, y, r] of [["dispatch", "Dispatch", "amber", 318, 528, 4], ["sales", "Sales", "violet", 46, 424, -5], ["recruiter", "Recruiter", "green", 1322, 528, -4], ["customer-care", "Care", "blue", 1594, 424, 5]])
    add(`<div class="face" style="left:${x}px;top:${y}px;width:280px;height:334px;transform:rotate(${r}deg)"><div class="top g-${tone}"></div><div class="ph"><img src="${av(id)}"></div><b>${name}</b></div>`);
  return Promise.all([...document.images].map((i) => i.decode()));
}

const b = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium", args: ["--allow-file-access-from-files", "--disable-lcd-text", "--force-color-profile=srgb"] });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 4 / 3 }); p.on("pageerror", (e) => { throw e; });
await p.goto("file://" + fileURLToPath(new URL("index.html", import.meta.url))); await p.evaluate(() => window.ready); await p.evaluate(paint);
await p.screenshot({ path: out, type: "jpeg", quality: 92 }); await b.close(); console.log(out, Math.round(statSync(out).size / 1024), "KB");
