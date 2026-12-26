// Does everything fit?  node fit.mjs   At each settled moment, in both formats: every component is whole inside the frame, and in the
// Reel every word of ours is inside Meta's margins (14% top, 35% bottom, 6% sides).
import { createRequire } from "node:module"; import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright"), at = [0, 1.8, 4, 7.6, 8.6, 11, 11.4, 14, 15.4, 16.5, 18.2, 18.9, 20.2, 22.4, 24.3, 25.7, 26.8, 28.2, 30.3, 31.3, 32.2, 33.4, 34.2, 37, 38.9, 39.3, 41.4, 42.8, 44.2, 46.2, 49, 50.6, 52.2, 55, 57, 59.9];
const b = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ["--allow-file-access-from-files"] }); let bad = 0;
await Promise.all([["reel", 1920], ["feed", 1350]].map(async ([format, H]) => {
  const p = await b.newPage({ viewport: { width: 1080, height: H } }); await p.goto("file://" + fileURLToPath(new URL("index.html", import.meta.url)) + "?format=" + format); await p.evaluate(() => window.ready);
  for (const t of at) { const out = await p.evaluate(([t, H, reel]) => {
    window.seek(t); const seen = (e) => { for (let x = e; x && x !== document.body; x = x.parentElement) { const s = getComputedStyle(x); if (s.visibility === "hidden" || +s.opacity < .5) return false; } return true; }, r = [];
    for (const [q, text] of [[".say i, .step, .stamp, .pill, .sample, .led b, .led span, .tilec > b, .whl", 1], [".piece, .phone, .tilec, .job, .nd > b, .face, .appic, .ap, .none", 0]]) for (const e of document.querySelectorAll(q)) { if (!e.textContent && text) continue; let c = e.getBoundingClientRect(); if (q.startsWith(".say") && (e.className === "whl" || e.className.includes("sample"))) { const g = document.createRange(); g.selectNodeContents(e); c = g.getBoundingClientRect(); } if (!c.width || !seen(e) || c.left > 1080 || c.right < 0) continue;
      const m = text && reel ? [63, 1017, 267, 1250] : [8, 1072, 8, H - 8]; if (c.left < m[0] || c.right > m[1] || c.top < m[2] || c.bottom > m[3]) r.push(`${e.className.toString().split(" ")[0] || e.tagName} "${e.textContent.slice(0, 18)}" ${[c.left, c.top, c.right, c.bottom].map(Math.round)}`); }
    return r; }, [t, H, format === "reel"]); bad += out.length; if (out.length) console.log(format, t, out.join(" | ")); }
}));
console.log(bad ? `${bad} outside` : `everything fits: ${at.length} moments, both formats`); await b.close();
