// The cover: node cover.mjs <out.jpg> [second]   The opening frame without its caption, with the agent's card. All inside the grid's 3:4 crop.
import { createRequire } from "node:module"; import { fileURLToPath } from "node:url";
const { chromium } = createRequire(process.env.PW ?? import.meta.url)("playwright"), [out, t = "1.3"] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ["--allow-file-access-from-files"] }), p = await b.newPage({ viewport: { width: 1080, height: 1920 } });
await p.goto("file://" + fileURLToPath(new URL("index.html", import.meta.url))); await p.evaluate(() => window.ready); await p.evaluate((x) => window.seek(x), +t);
await p.evaluate(() => { document.querySelector("#cap").style.display = "none"; const a = document.querySelector(".who"); a.style.cssText += ";opacity:1;visibility:visible;transform:none;top:1150px"; a.lastElementChild.style.cssText += ";opacity:1;visibility:visible;transform:none"; });
await p.screenshot({ path: out, type: "jpeg", quality: 95 }); await b.close();
