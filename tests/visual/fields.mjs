/**
 * Every field's outline, measured: `node tests/visual/fields.mjs [screen ...]`. It opens the visual check's screens in a real
 * browser and reports each resting text field, select and search box whose edge stands out more than a soft line should
 * (docs/design-system/01-foundations.md). Focused, invalid and ticked controls are meant to be stronger and are left out.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { base, browser, close, root } from "./app-server.mjs";

const only = process.argv.slice(2);
const source = readFileSync(path.join(root, "tests/visual/app.mjs"), "utf8");
// The list names what app.mjs sets above it, so those lines come along.
const list = new Function("readFileSync", "path", "root", `${source.slice(source.indexOf("const SERVICES ="), source.indexOf("const SCREENS = ["))} return ${source.slice(source.indexOf("const SCREENS = [") + 16, source.indexOf("].filter(([name])") + 1)}`)(readFileSync, path, root);
const NOW = JSON.parse(readFileSync(path.join(root, "tests/fixtures/prospectorScreens.json"), "utf8")).recordedAt;
/** Softer than this against what is around it, and it reads as a soft line. */
const LIMIT = 2;
const jobs = list.filter(([name]) => !only.length || only.some((pick) => name.startsWith(pick))).flatMap(([name, address, screen, extra]) => ["light", "dark"].map((theme) => ({ name, address, screen, extra, theme })));
const found = new Map();
let fields = 0;

async function measure({ name, address, screen, extra, theme }) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme });
  await context.clock.install({ time: NOW });
  const page = await context.newPage();
  await page.addInitScript((value) => localStorage.setItem("selestial-theme", value), theme);
  await page.goto(`${base}${address}?screen=${screen}&theme=${theme}${extra ? `&${extra}` : ""}`, { waitUntil: "networkidle" }).catch(() => undefined);
  await page.evaluate((value) => document.documentElement.classList.toggle("dark", value === "dark"), theme);
  await page.waitForTimeout(250);
  const rows = await page.evaluate(() => {
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const over = (color, under) => { canvas.globalAlpha = 1; canvas.fillStyle = `rgb(${under.join(",")})`; canvas.fillRect(0, 0, 1, 1); canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1); return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const light = (rgb) => { const [r, g, b] = rgb.map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const behind = (node) => { const chain = []; for (let at = node; at; at = at.parentElement) chain.push(getComputedStyle(at).backgroundColor); return chain.reverse().reduce((under, color) => over(color, under), document.documentElement.classList.contains("dark") ? [0, 0, 0] : [255, 255, 255]); };
    const out = [];
    for (const node of document.querySelectorAll("input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=range]), textarea, select, [role=combobox], [aria-haspopup=listbox]")) {
      const box = node.getBoundingClientRect();
      if (box.width < 24 || box.height < 16 || node.matches(":focus, [aria-invalid=true]")) continue;
      let shell = node;
      for (let up = 0; up < 4 && shell; up++, shell = shell.parentElement) if (parseFloat(getComputedStyle(shell).borderTopWidth) > 0 && getComputedStyle(shell).borderTopStyle !== "none") break;
      if (!shell || shell.getBoundingClientRect().height > Math.max(90, box.height + 40)) { out.push({ ratio: 0 }); continue; }
      const fill = behind(shell);
      out.push({ ratio: ratio(over(getComputedStyle(shell).borderTopColor, fill), fill), color: getComputedStyle(shell).borderTopColor, words: node.getAttribute("aria-label") || node.getAttribute("placeholder") || node.textContent?.trim().slice(0, 40) || node.id, classes: String(shell.className).slice(0, 110) });
    }
    return out;
  });
  fields += rows.length;
  for (const row of rows) if (row.ratio > LIMIT) { const key = `${theme}  ${row.ratio.toFixed(1)}:1  ${row.color}  ${row.classes}`; const at = found.get(key) ?? { count: 0, where: new Set() }; at.count++; if (at.where.size < 4) at.where.add(`${name} (${row.words})`); found.set(key, at); }
  await context.close();
}

await Promise.all(Array.from({ length: Math.max(1, Number(process.env.VISUAL_WORKERS) || 4) }, async () => { for (let job = jobs.shift(); job; job = jobs.shift()) await measure(job); }));
await close();
for (const [key, at] of [...found].sort((a, b) => b[1].count - a[1].count)) console.log(`${String(at.count).padStart(4)}  ${key}\n        ${[...at.where].join(" · ")}`);
console.log(`${fields} fields measured, ${[...found.values()].reduce((sum, at) => sum + at.count, 0)} darker than a soft line.`);
if (found.size) process.exitCode = 1;
