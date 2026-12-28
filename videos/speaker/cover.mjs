// The cover: node cover.mjs <film folder> <out.jpg> [second] [card to show, or none]   The opening frame without its caption, with the agent's card. All inside the grid's 3:4 crop.
import { createRequire } from "node:module"; import { resolve } from "node:path";
const { chromium } = createRequire(process.env.PW ?? import.meta.url)("playwright"), [film, out, t = "1.3", card = ".who"] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ["--allow-file-access-from-files"] }), p = await b.newPage({ viewport: { width: 1080, height: 1920 } });
await p.goto("file://" + resolve(film, "index.html")); await p.evaluate(() => window.ready); await p.evaluate((x) => window.seek(x), +t);
await p.evaluate((q) => { document.querySelector("#cap").style.display = "none"; if (q === "none") return; const a = document.querySelector(q); a.style.cssText += ";opacity:1;visibility:visible;transform:none;top:1150px"; a.lastElementChild.style.cssText += ";opacity:1;visibility:visible;transform:none"; }, card);
await p.screenshot({ path: out, type: "jpeg", quality: 95 }); await b.close();
