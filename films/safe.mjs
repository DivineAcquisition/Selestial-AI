#!/usr/bin/env node
// Measures every piece of text and the logo against Meta's Reels margins (14% top, 35% bottom, 6% sides) five times a second.
// Text on its way in or out, and the role cards under the closing words, are picture and are skipped. node safe.mjs <folder> [words]
import { createRequire } from "node:module"; import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright");
const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1080, height: 1920 } });
await p.goto("file://" + fileURLToPath(new URL(process.argv[2] + "/index.html", import.meta.url)) + (process.argv[3] ? "?cut=words" : "")); await p.evaluate(() => window.ready);
const found = await p.evaluate(async () => {
  const S = { l: 64.8, r: 1015.2, t: 268.8, b: 1248 }, last = new Map(), out = new Map(); let n = 0, box = { l: 1e9, t: 1e9, r: 0, b: 0 };
  const walk = document.createTreeWalker(document.getElementById("stage"), NodeFilter.SHOW_TEXT), items = [];
  while (walk.nextNode()) if (walk.currentNode.data.trim() && !walk.currentNode.parentElement.closest(".role")) items.push(walk.currentNode);
  const marks = [...document.querySelectorAll("#stage svg path")].filter((e) => !e.closest(".role") && !e.closest("svg.i"));
  for (let t = 0; t < window.DURATION; t += .2) {
    await seek(t);
    for (const it of [...items, ...marks]) {
      const el = it.nodeType === 3 ? it.parentElement : it; let o = 1; for (let e = el; e && e.id !== "stage"; e = e.parentElement) { const c = getComputedStyle(e); o *= c.opacity; if (c.visibility === "hidden" || c.display === "none") o = 0; }
      if (o < .35) { last.delete(it); continue; }
      let r; if (it.nodeType === 3) { const g = document.createRange(); g.selectNodeContents(it); r = g.getBoundingClientRect(); } else r = it.getBoundingClientRect();
      const was = last.get(it); last.set(it, r); if (!r.width || !was || Math.abs(was.y - r.y) > 6 || Math.abs(was.x - r.x) > 6) continue; // still moving
      n++; box = { l: Math.min(box.l, r.left), t: Math.min(box.t, r.top), r: Math.max(box.r, r.right), b: Math.max(box.b, r.bottom) };
      if (r.left < S.l || r.right > S.r || r.top < S.t || r.bottom > S.b) out.set(it.data ?? "logo", [t.toFixed(1), ...[r.left, r.top, r.right, r.bottom].map((v) => v.toFixed(1))]);
    }
  }
  return { measured: n, box, outside: [...out] };
});
console.log(JSON.stringify(found, null, 1)); await b.close(); process.exitCode = found.outside.length ? 1 : 0;
