#!/usr/bin/env node
/**
 * Records one lesson in the real app, as sharp stills with their timing. The film page plays them back.
 *
 *   APP=http://localhost:3100 CDP=http://127.0.0.1:9333 node capture.mjs 01
 *
 * Every picture is the running app after a real click, keystroke or scroll. Waiting for the app to answer takes no
 * film time, so nothing is sped up and nothing is drawn. The pointer, rings and camera are not in the pictures:
 * their positions are written down here and film.js draws them. Writes build/<n>/footage/*.jpg and build/<n>/ops.json.
 */
import { createRequire } from "node:module";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const { chromium } = createRequire(process.env.PLAYWRIGHT ? process.env.PLAYWRIGHT + "/x.js" : import.meta.url)("playwright");

const n = process.argv[2], only = process.argv[3]?.split(",");
const { default: lesson } = await import(`./lesson-${n}.mjs`);
const dir = fileURLToPath(new URL(`build/${n}/`, import.meta.url));
if (!only) rmSync(dir + "footage", { recursive: true, force: true });
mkdirSync(dir + "footage", { recursive: true });
export const VIEW = { width: 1440, height: 810 };

const browser = await chromium.launch({ args: ["--force-device-scale-factor=2", "--force-color-profile=srgb", "--font-render-hinting=none", "--disable-lcd-text"], executablePath: process.env.CHROMIUM });
const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2, colorScheme: "light", timezoneId: lesson.timezone ?? "America/Chicago", locale: "en-US", reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(15000);
page.on("pageerror", (e) => console.log("PAGE ERROR", String(e.stack ?? e).slice(0, 1500)));
page.on("console", (m) => { if (m.type() === "error") console.log("console:", m.text().slice(0, 600)); });
const cdp = await context.newCDPSession(page);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
// Floating shortcuts that follow every screen and would sit on top of what is being taught. Each lesson names its own in `hide`; nothing else is hidden.
await page.addInitScript(() => addEventListener("DOMContentLoaded", () => {
  const style = document.createElement("style");
  style.textContent = "[data-lesson-hide],[data-lesson-hide] *{visibility:hidden!important} *{scroll-behavior:auto!important} ::-webkit-scrollbar{display:none}";
  document.head.append(style);
}));
// The first lesson opens by itself for a new Owner. Here it has already been closed.
await page.addInitScript(() => { const read = Storage.prototype.getItem; Storage.prototype.getItem = function (k) { return String(k).startsWith("selestial:welcome-tutorial:") ? "1" : read.call(this, k); }; });

let count = 0, ops = [], last = null, mouse = [720, 620];
const loc = (target) => (typeof target === "string" ? page.locator(target).first() : typeof target === "function" ? target(page).first() : target);
const box = async (target) => {
  if (Array.isArray(target)) return { x: target[0], y: target[1], w: target[2], h: target[3] };
  const b = await loc(target).boundingBox();
  if (!b) throw new Error("Not on screen: " + target);
  return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) };
};
const cap = {
  page, sleep, loc, box,
  /** Fills the rest of a form off the clock. The next picture shows it filled: a cut, not a trick of speed. */
  async fill(list) { for (const [target, value] of list) await loc(target).fill(value); await sleep(250); await cap.shot(0.3, 0.35); },
  /** Waits for the app, off the clock. */
  async ready(target, ms = 350) { if (target) await loc(target).waitFor({ state: "visible", timeout: 45000 }); await sleep(ms); },
  /** A picture of the screen as it is now, held for `hold` seconds of film. */
  async shot(hold = 0, fade = 0.12) {
    await page.evaluate((all) => { const words = all.filter((w) => !/^(css|line):/.test(w)); for (const w of all) if (w.startsWith("line:")) for (const el of document.querySelectorAll("main *")) if (el.textContent.includes(w.slice(5)) && ![...el.children].some((c) => c.textContent.includes(w.slice(5)))) el.setAttribute("data-lesson-hide", ""); for (const w of all) if (w.startsWith("css:")) for (const el of document.querySelectorAll(w.slice(4))) el.setAttribute("data-lesson-hide", ""); for (const el of document.querySelectorAll("body *")) if (el.childElementCount < 6 && getComputedStyle(el).position === "fixed" && words.some((w) => (el.getAttribute("aria-label") || el.innerText || "").startsWith(w))) el.setAttribute("data-lesson-hide", ""); }, lesson.hide ?? []);
    const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 93, optimizeForSpeed: true });
    const buf = Buffer.from(data, "base64");
    if (last && last.equals(buf)) { if (hold) ops.push({ op: "wait", s: hold }); return; }
    last = buf;
    const file = `${String(++count).padStart(4, "0")}.jpg`;
    writeFileSync(`${dir}footage/${only ? only[0] + "-" : ""}${file}`, buf);
    ops.push({ op: "shot", file: `${only ? only[0] + "-" : ""}${file}`, fade });
    if (hold) ops.push({ op: "wait", s: hold });
  },
  wait(s) { ops.push({ op: "wait", s }); },
  /** Holds until sentence `i` of the narration starts. A sentence also waits for this moment, so words and picture meet. */
  say(i, offset = 0) { ops.push({ op: "say", i, offset }); },
  async look(target, { zoom, pad = 60, dur = 0.95, dx = 0, dy = 0 } = {}) {
    if (!target) { ops.push({ op: "look", x: VIEW.width / 2, y: VIEW.height / 2, z: 1, dur }); return; }
    const list = Array.isArray(target) && typeof target[0] !== "number" ? target : [target];
    const boxes = []; for (const one of list) boxes.push(await box(one));
    const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
    const r = Math.max(...boxes.map((b) => b.x + b.w)), d = Math.max(...boxes.map((b) => b.y + b.h));
    const z = zoom ?? Math.min(1.95, VIEW.width / (r - x + pad * 2), VIEW.height / (d - y + pad * 2));
    ops.push({ op: "look", x: (x + r) / 2 + dx, y: (y + d) / 2 + dy, z: Math.max(1, +z.toFixed(3)), dur });
  },
  async point(target, { at = [0.5, 0.5], dur } = {}) {
    const b = await box(target), x = b.x + b.w * at[0], y = b.y + b.h * at[1];
    const far = Math.hypot(x - mouse[0], y - mouse[1]);
    const s = dur ?? Math.min(0.95, 0.38 + far / 1500);
    await page.mouse.move(x, y, { steps: 4 });
    mouse = [x, y];
    ops.push({ op: "move", x, y, s });
    await sleep(160);
    await cap.shot(0, 0.08);
  },
  async click(target, { at, then, settle = 420, fade = 0.16, after = 0.35, dur } = {}) {
    await loc(target).scrollIntoViewIfNeeded().catch(() => {});
    await cap.point(target, { at, dur });
    ops.push({ op: "wait", s: 0.1 }, { op: "click", x: mouse[0], y: mouse[1] });
    await page.mouse.click(mouse[0], mouse[1]);
    if (then) await cap.ready(then, settle); else await sleep(settle);
    ops.push({ op: "wait", s: 0.1 });
    await cap.shot(after, fade);
  },
  async type(target, text, { rate = 0.05, clear = false, over } = {}) {
    await cap.click(target, { at: [clear || over ? 0.5 : 0.2, 0.5], after: 0.12 });
    if (over) { await loc(target).evaluate((e, [a, b]) => e.setSelectionRange(a, b), over); await cap.shot(0.35, 0.05); }
    if (clear) { await loc(target).fill(""); await cap.shot(0.15, 0.05); }
    for (const ch of text) {
      await page.keyboard.type(ch);
      await sleep(25);
      ops.push({ op: "key" });
      await cap.shot(rate * (ch === " " ? 1.5 : 0.8 + ((count * 7) % 5) / 10), 0);
    }
    ops.push({ op: "wait", s: 0.25 });
  },
  /** Scrolls smoothly: one picture for each film frame at 30 a second. */
  async scroll(by, { s = 0.9, over, within } = {}) {
    const el = within ? await loc(within).elementHandle() : null;
    const run = (d) => page.evaluate(([node, dy, at]) => {
      let box = node;
      if (!box) { box = document.elementFromPoint(at[0], at[1]); while (box && box !== document.documentElement && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement; }
      (box || document.scrollingElement).scrollTop += dy;
    }, [el, d, over ?? [620, 420]]);
    if (typeof by !== "number") { const b = await box(by.to); by = b.y - (by.top ?? 160); }
    const steps = Math.round(s * 30), ease = (k) => (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2);
    let done = 0;
    for (let i = 1; i <= steps; i++) {
      const to = Math.round(by * ease(i / steps) * 2) / 2;
      await run(to - done); done = to;
      await cap.shot(1 / 30, 0);
    }
    await sleep(200); await cap.shot(0.1, 0.1);
  },
  async ring(target, { pad = 8, label, side = "right", hold = 0, dim = false, radius = 14, keep = false } = {}) {
    const b = await box(target);
    const [px, py] = [pad].flat().concat(pad).flat();
    ops.push({ op: "ring", x: b.x - px, y: b.y - py, w: b.w + px * 2, h: b.h + py * 2, label, side, dim, radius, keep });
    if (hold) ops.push({ op: "wait", s: hold });
  },
  unring() { ops.push({ op: "unring" }); },
  /** The next picture replaces this one after a clean cut in time: the app was working, off the clock. */
  async cut(fade = 0.45) { await cap.shot(0, fade); },
  async goto(path) { await page.goto((process.env.APP ?? "http://localhost:3100") + path, { waitUntil: "domcontentloaded" }); },
};

const film = [];
try {
  await lesson.before?.(cap);
  ops = [];
  for (const beat of lesson.beats) {
    ops = [];
    if (beat.do) { await beat.do(cap); console.log(beat.id, count, "pictures"); }
    film.push({ id: beat.id, ops });
  }
} catch (error) {
  await page.screenshot({ path: dir + "failed.png" });
  console.error("Stopped:", error.message.slice(0, 900), "\nSee", dir + "failed.png");
  process.exitCode = 1;
}
writeFileSync(dir + "ops.json", JSON.stringify(film));
await browser.close();
