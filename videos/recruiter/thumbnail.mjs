#!/usr/bin/env node
/**
 * The film's thumbnail for the player, made from its own colours and screens.
 *   node thumbnail.mjs <out.jpg>
 * 2560x1440, under 2 MB. The middle stays free for the play button.
 */
import { createRequire } from "node:module"; import { fileURLToPath } from "node:url"; import { statSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright"), out = process.argv[2];

function paint() { // runs in the page, once the film has drawn
  const sky = $("canvas", panel), bg = document.createElement("canvas"); seek(68); bg.width = sky.width; bg.height = sky.height; bg.getContext("2d").drawImage(sky, 0, 0); bg.style.cssText = "width:1920px;height:1080px"; // the film's darkest violet, so the headline stands out
  seek(33); // her screening card, every requirement met
  const cover = add(`<div class="abs" style="left:0;top:0;width:1920px;height:1080px;z-index:20;overflow:hidden"></div>`, over.el); cover.append(bg); over.el.style.zIndex = 60; // her card stays where it is: a page that is moved loads again
  const mark = lockup(cover); mark.style.transform = `translate(${960 - WM * .36}px,44px) scale(.72)`;
  add(`<div class="h white abs" style="left:0;right:0;top:146px;text-align:center;font-size:150px;font-weight:740;letter-spacing:-.05em;white-space:nowrap">Hire without the chasing.</div>`, cover);
  scr.el.style.cssText += ";z-index:21;visibility:visible;opacity:1;translate:none;left:70px;top:0;transform-origin:0 0;transform:translate(0,430px) rotate(-4deg) scale(.86)";
  add(`<img src="${av("recruiter")}" class="abs" style="left:1290px;top:400px;width:420px;height:420px;border-radius:50%;box-shadow:0 0 0 12px rgba(255,255,255,.96),0 0 0 30px rgba(255,255,255,.15),0 60px 90px -24px rgba(12,2,60,.8)">`, cover);
  const tick = `<svg width="60" height="60" viewBox="0 0 92 92"><circle cx="46" cy="46" r="46" fill="#46c596"/><path d="M27 47.500l13 13 25-28" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const chip = (x, y, r, a, b) => add(`<div class="abs" style="left:${x}px;top:${y}px;transform:rotate(${r}deg);background:#fff;border-radius:30px;padding:24px 34px;display:flex;align-items:center;gap:22px;box-shadow:0 40px 70px -20px rgba(12,2,60,.75);white-space:nowrap">${tick}<div><div style="font-size:42px;font-weight:700;letter-spacing:-.04em;color:#120f24">${a}</div><div style="font-size:29px;font-weight:500;letter-spacing:-.02em;color:#6b6785">${b}</div></div></div>`, cover);
  chip(1440, 690, 4, "Offer accepted", "House Cleaner"); chip(1130, 880, -3, "Interview booked", "Wed, 10:00 AM");
  return Promise.all([...document.images].map((i) => i.decode()));
}

const b = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium", args: ["--allow-file-access-from-files", "--disable-lcd-text", "--force-color-profile=srgb"] });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 4 / 3 }); p.on("pageerror", (e) => { throw e; });
await p.goto("file://" + fileURLToPath(new URL("index.html", import.meta.url))); await p.evaluate(() => window.ready); await p.evaluate(paint);
await p.screenshot({ path: out, type: "jpeg", quality: 92 }); await b.close(); console.log(out, Math.round(statSync(out).size / 1024), "KB");
