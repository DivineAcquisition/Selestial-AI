/** Every cover: node covers.mjs <out folder> [brand.html]   1080x1920; the words stay inside the profile grid's 3:4 crop. */
import { createRequire } from "node:module"; const { chromium } = createRequire(process.env.PW ?? import.meta.url)("playwright"), out = process.argv[2];
const b = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ["--allow-file-access-from-files"] }), p = await b.newPage({ viewport: { width: 1080, height: 1920 } }); p.on("requestfailed", (r) => console.log("missing", r.url()));
await p.goto(new URL(process.argv[3] ?? "covers.html", import.meta.url).href); await p.evaluate(() => document.fonts.load("700 40px Geist").then(() => Promise.all([...document.images].map((i) => i.decode()))));
for (const c of await p.$$(".c")) await c.screenshot({ path: `${out}/${await c.getAttribute("id")}.jpg`, type: "jpeg", quality: 94 }); await b.close();
