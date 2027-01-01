/**
 * Google display ads. `node videos/google-display/screens.mjs` first, then `node videos/google-display/render.mjs`. Writes out/.
 *  - out/responsive: the app on the brand's gradient, with no words or logo laid over it (Google adds the headline and logo itself).
 *  - out/logos: the two logo shapes Google asks for.
 *  - out/banners: finished ads at each banner's exact size, under 150 KB.
 * The gradients are ../feed-ads/carousels/gradients.py's, copied to k/. No Selestial price is ever shown.
 */
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
const R = new URL("../../", import.meta.url).pathname;
const HERE = import.meta.dirname;
const { chromium } = createRequire(R + "package.json")("playwright");
const data = (file, type) => `data:${type};base64,${readFileSync(file).toString("base64")}`;
const MARK = readFileSync(R + "src/components/brand/logo.tsx", "utf8").match(/MARK\s*=\s*\n?\s*"([^"]+)"/)[1];
const mark = (h, c) => `<svg viewBox="0.193 0.114 58.112 99.732" style="height:${h}px;width:${h * 0.5827}px;display:block;flex:none"><path d="${MARK}" fill="${c}"/></svg>`;
const LOGO = data(R + "public/brand/selestial-logo.svg", "image/svg+xml");
const FACE = Object.fromEntries(["sales", "dispatch", "customer-care", "recruiter", "retention", "quality", "marketing", "prospector"].map((id) => [id, data(`${R}public/agents/${id}.webp`, "image/webp")]));
const shot = (name) => data(`${HERE}/screens/${name}.png`, "image/png");
const grad = (name) => data(`${HERE}/k/${name}.jpg`, "image/jpeg");

const css = `@font-face{font-family:I;src:url(${data(R + "src/fonts/InterVariable.woff2", "font/woff2")});font-weight:100 900}
*{box-sizing:border-box;margin:0;padding:0}body{font-family:I;overflow:hidden;position:relative;color:#100b1f;-webkit-font-smoothing:antialiased;font-feature-settings:"cv11","ss03";background:#fcfbfd}
.bg{position:absolute;inset:0;background-size:cover;background-position:center}svg.ln{position:absolute;inset:0;width:100%;height:100%}
.win,.ph{position:absolute;overflow:hidden;background:#fff}.win img,.ph img,.f img{display:block;width:100%}
.win{box-shadow:0 0 0 1.5px rgba(255,255,255,.7),0 30px 60px -20px rgba(18,4,70,.55),0 60px 120px -40px rgba(18,4,70,.6)}
.ph{border:solid #fff;box-shadow:0 0 0 2px rgba(40,15,100,.1),0 30px 50px -16px rgba(18,4,70,.55),0 70px 110px -40px rgba(18,4,70,.7)}
.hl{font-weight:600;letter-spacing:-.045em;line-height:1.04}.hl b{font-weight:600;color:#5b2de0}
.cta{display:inline-flex;align-items:center;justify-content:center;border-radius:99px;background:linear-gradient(180deg,#6f43f0,#4f22cc);color:#fff;font-weight:560;letter-spacing:-.015em;white-space:nowrap}
.sub{color:#5b5470;letter-spacing:-.012em;line-height:1.3}.card{background:#fff;display:flex;align-items:center;box-shadow:0 0 0 1px rgba(40,15,100,.06),0 8px 18px -8px rgba(18,4,70,.5);white-space:nowrap}
.f{border-radius:50%;overflow:hidden;flex:none;background:#fff}.ok{color:#0b6a50;font-weight:560}`;

/** Eight lines, one per agent, running side by side along a path. */
const lines = (w, h, d, gap, weight) => `<svg class="ln" viewBox="0 0 ${w} ${h}" data-d="${d}" data-gap="${gap}" data-w="${weight}"></svg>`;
const draw = () => {
  for (const svg of document.querySelectorAll("svg.ln")) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", svg.dataset.d);
    const points = [];
    for (let at = 0; at <= path.getTotalLength(); at += 2) points.push(path.getPointAtLength(at));
    const rows = Array.from({ length: 8 }, () => []);
    points.forEach((p, i) => {
      const a = points[Math.max(0, i - 2)];
      const b = points[Math.min(points.length - 1, i + 2)];
      const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      rows.forEach((row, k) => row.push(`${(p.x - ((b.y - a.y) / l) * (k - 3.5) * svg.dataset.gap).toFixed(1)} ${(p.y + ((b.x - a.x) / l) * (k - 3.5) * svg.dataset.gap).toFixed(1)}`));
    });
    svg.innerHTML = rows.map((row) => `<path d="M${row.join("L")}" stroke="#fff" stroke-opacity=".85" stroke-width="${svg.dataset.w}" fill="none" stroke-linejoin="round"/>`).join("");
  }
};

/** The working part of the desktop screen: its side menu is left out, so what is on it can be read in a small ad. */
const MENU = 254 / 1240;
const win = (name, x, y, w, r) => `<div class="win" style="left:${x}px;top:${y}px;width:${w}px;border-radius:${r}px"><img src="${shot(`${name}-desk`)}" style="width:${w / (1 - MENU)}px;margin-left:${(-w * MENU) / (1 - MENU)}px"></div>`;
const phone = (name, x, y, w) => `<div class="ph" style="left:${x}px;top:${y}px;width:${w}px;border-width:${w * 0.026}px;border-radius:${w * 0.13}px"><img src="${shot(`${name}-phone`)}" style="border-radius:${w * 0.104}px"></div>`;

const APPS = [["home", "a1"], ["approvals", "b1"], ["dispatch", "c1"], ["sales", "a2"], ["prospector", "b3"], ["recruiter", "a4"]];
const jobs = [];
for (const [index, [name, g]] of APPS.entries()) {
  const n = `${index + 1}-${name}`;
  const bg = `<div class="bg" style="background-image:url(${grad(g)})"></div>`;
  jobs.push({ file: `responsive/${n}-landscape-1200x628`, w: 1200, h: 628, html: `${bg}${lines(1200, 628, "M-40 560 H60 C260 560 180 60 420 60 H860 C1080 60 980 520 1260 520", 13, 3.5)}${win(name, 100, 74, 1000, 24)}` });
  jobs.push({ file: `responsive/${n}-square-1200x1200`, w: 1200, h: 1200, html: `${bg}${lines(1200, 1200, "M-40 1090 H160 C420 1090 300 120 620 120 H700 C980 120 900 900 1260 900", 18, 5)}${win(name, 80, 172, 1040, 30)}` });
  jobs.push({ file: `responsive/${n}-portrait-960x1200`, w: 960, h: 1200, html: `${bg}${lines(960, 1200, "M-40 1040 H40 C260 1040 40 90 380 90 H580 C920 90 700 1040 920 1040 H1000", 18, 5)}${phone(name, 180, 110, 600)}` });
}
jobs.push({ file: "logos/logo-square-1200x1200", w: 1200, h: 1200, png: true, html: `<div class="bg" style="background:#fff"></div><div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center">${mark(760, "#5b2de0")}</div>` });
jobs.push({ file: "logos/logo-wide-1200x300", w: 1200, h: 300, png: true, html: `<div class="bg" style="background:#fff"></div><div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center"><img src="${LOGO}" style="height:236px"></div>` });

// ── Finished banners ─────────────────────────────────────────────────────────────────────────────
const ADS = {
  backup: { hl: ["Stop being the", "backup cleaner."], g: "a1", who: ["dispatch"], t: "9:00 AM visit", s: "Covered", app: ["home", 386], rows: [["dispatch", "9:00 AM", "Covered"], ["dispatch", "11:00 AM", "Covered"], ["dispatch", "1:00 PM", "Covered"]] },
  replied: { hl: ["Be the one", "who replied."], g: "b1", who: ["sales"], t: "Erin’s quote", s: "Sent", app: ["approvals", 262], rows: [["sales", "Erin", "Quote sent"], ["customer-care", "Maria", "Answered"], ["sales", "Dan", "Booked"]] },
  office: { hl: ["Run the company.", "Not the office."], g: "c1", who: ["sales", "dispatch", "recruiter", "marketing"], t: "Your AI team", s: "At work", app: ["home", 72], rows: [["sales", "Sales", "Quote sent"], ["dispatch", "Dispatch", "Covered"], ["recruiter", "Recruiter", "Invited"]] },
};
const chip = (who, t, s, k, width) => {
  const f = 34 * k;
  return `<div class="card" style="padding:${7 * k}px ${14 * k}px ${7 * k}px ${8 * k}px;border-radius:${14 * k}px;gap:${8 * k}px;${width ? `width:${width}px` : ""}"><span style="display:flex">${who.map((id, i) => `<span class="f" style="width:${f}px;height:${f}px;${i ? `margin-left:${-f * 0.36}px;` : ""}box-shadow:0 0 0 ${1.6 * k}px #fff"><img src="${FACE[id]}"></span>`).join("")}</span><span style="font-size:${12.5 * k}px;line-height:1.28;letter-spacing:-.015em"><span style="font-weight:580;display:block">${t}</span><span class="ok">✓ ${s}</span></span></div>`;
};
const card = (ad, k) => chip(ad.who, ad.t, ad.s, k);
/** One thing each: what is done, down the line. */
const stack = (ad, k, width, gap) => `<div style="display:grid;gap:${gap}px">${ad.rows.map(([who, t, s]) => chip([who], t, s, k, width)).join("")}</div>`;
/** The app itself on a phone, from `top` CSS pixels down its screen, running off the foot of the picture. */
const app = (ad, x, y, w) => `<div class="ph" style="left:${x}px;top:${y}px;width:${w}px;border-width:${w * 0.028}px ${w * 0.028}px 0;border-radius:${w * 0.12}px ${w * 0.12}px 0 0"><div style="overflow:hidden;border-radius:${w * 0.09}px ${w * 0.09}px 0 0"><img src="${shot(`${ad.app[0]}-phone`)}" style="margin-top:${(-ad.app[1] * w * 0.944) / 390}px"></div></div>`;
const logo = (h) => `<img src="${LOGO}" style="height:${h}px;display:block;align-self:flex-start">`;
const hl = (ad, size, one) => `<p class="hl" style="font-size:${size}px">${ad.hl[0]}${one ? " " : "<br>"}<b>${ad.hl[1]}</b></p>`;
const cta = (h, size, pad) => `<span class="cta" style="height:${h}px;padding:0 ${pad}px;font-size:${size}px">See how it works</span>`;
const sub = (size) => `<p class="sub" style="font-size:${size}px">AI agents for cleaning companies</p>`;
/** The gradient part, with the lines and the card on it. */
const art = (ad, x, y, w, h, r, d, gap, weight, k, inner) => `<div style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;border-radius:${r}px;overflow:hidden"><div class="bg" style="background-image:url(${grad(ad.g)})"></div>${lines(w, h, d, gap, weight)}${typeof inner === "string" ? inner : `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center">${inner ? inner() : card(ad, k)}</div>`}</div>`;
const column = (x, y, w, h, gap, inner, extra = "") => `<div style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;display:flex;flex-direction:column;gap:${gap}px;${extra}">${inner}</div>`;
const wave = (w, h) => `M-20 ${h * 0.8} H${w * 0.1} C${w * 0.45} ${h * 0.8} ${w * 0.45} ${h * 0.2} ${w * 0.8} ${h * 0.2} H${w + 20}`;
const rowAt = (h, inner, pad, gap) => `<div style="position:absolute;inset:0;display:flex;align-items:center;gap:${gap}px;padding:0 ${pad}px;height:${h}px">${inner}</div>`;
/** The button, in the middle of a strip along the foot. */
const foot = (h, inner) => `<div style="position:absolute;left:0;right:0;bottom:0;height:${h}px;display:flex;align-items:center;justify-content:center">${inner}</div>`;
const SIZES = {
  "300x250": (ad) => `${column(16, 14, 268, 90, 8, `${logo(18)}${hl(ad, 27)}`)}${art(ad, 0, 106, 300, 92, 0, wave(300, 92), 5, 1.5, 1.05)}${foot(52, cta(34, 13.5, 20))}`,
  "336x280": (ad) => `${column(18, 16, 300, 100, 9, `${logo(20)}${hl(ad, 31)}`)}${art(ad, 0, 120, 336, 102, 0, wave(336, 102), 5.5, 1.6, 1.15)}${foot(58, cta(38, 15, 23))}`,
  "160x600": (ad) => `${column(14, 18, 134, 250, 14, `${logo(19)}<p class="hl" style="font-size:25px">${ad.hl[0]} <b>${ad.hl[1]}</b></p>${sub(13)}`)}${art(ad, 0, 222, 160, 312, 0, "M80 -20 V60 C80 170 80 150 80 332", 8, 1.8, 0, () => stack(ad, 0.94, 132, 26))}${foot(66, cta(36, 13, 15))}`,
  "300x600": (ad) => `${column(22, 24, 260, 230, 14, `${logo(24)}${hl(ad, 34)}${sub(16)}`)}${art(ad, 0, 196, 300, 322, 0, wave(300, 322), 10, 2.4, 0, app(ad, 38, 26, 224))}${foot(82, cta(48, 17, 30))}`,
  "728x90": (ad) => `${rowAt(90, `<span>${logo(23)}</span><div>${hl(ad, 23, false)}</div>`, 18, 24)}${art(ad, 352, 0, 220, 90, 0, wave(220, 90), 5, 1.4, 0.98)}<div style="position:absolute;right:14px;top:0;height:90px;display:flex;align-items:center">${cta(38, 13.5, 14)}</div>`,
  "970x90": (ad) => `${rowAt(90, `<span>${logo(26)}</span>${hl(ad, 26, false)}`, 24, 34)}${art(ad, 450, 0, 316, 90, 0, wave(316, 90), 5.5, 1.5, 1.08)}<div style="position:absolute;right:24px;top:0;height:90px;display:flex;align-items:center">${cta(44, 16, 20)}</div>`,
  "970x250": (ad) => `${column(40, 0, 500, 250, 15, `${logo(28)}${hl(ad, 46)}<div style="display:flex;align-items:center;gap:18px;margin-top:2px">${cta(44, 16, 24)}${sub(15.5)}</div>`, "justify-content:center")}${art(ad, 545, 0, 425, 250, 0, wave(425, 250), 11, 2.6, 0, app(ad, 87, 26, 250))}`,
  "320x100": (ad) => `${column(13, 0, 190, 100, 8, `${logo(17)}${hl(ad, 22)}`, "justify-content:center")}${art(ad, 192, 0, 128, 100, 0, wave(128, 100), 5, 1.4, 0, () => chip([ad.rows[0][0]], ad.rows[0][1], ad.rows[0][2], 0.86))}`,
  "320x50": (ad) => `${rowAt(50, `${mark(29, "#5b2de0")}${hl(ad, 17)}`, 11, 10)}<div style="position:absolute;right:9px;top:0;height:50px;display:flex;align-items:center">${cta(31, 12, 12)}</div>`,
};
for (const [key, ad] of Object.entries(ADS)) for (const [size, html] of Object.entries(SIZES)) {
  const [w, h] = size.split("x").map(Number);
  // A thin edge, so a banner on a white page is clearly one thing.
  jobs.push({ file: `banners/${key}-${size}`, w, h, png: true, banner: true, html: `${html(ad)}<div style="position:absolute;inset:0;box-shadow:inset 0 0 0 1px #e3ddf2"></div>` });
}

for (const folder of ["responsive", "logos", "banners"]) mkdirSync(`${HERE}/out/${folder}`, { recursive: true });
const only = process.argv[2];
const queue = jobs.filter((job) => !only || job.file.includes(only));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium" });
await Promise.all([0, 1, 2].map(async () => {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const page = await browser.newPage({ viewport: { width: job.w, height: job.h } });
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>${css}</style><body style="width:${job.w}px;height:${job.h}px">${job.html}`, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(draw);
    const spill = job.banner ? await page.evaluate(() => [...document.querySelectorAll(".hl,.sub,.cta,.card,.f")].filter((el) => { const b = el.getBoundingClientRect(); return b.left < -0.5 || b.top < -0.5 || b.right > innerWidth + 0.5 || b.bottom > innerHeight + 0.5; }).map((el) => el.className || el.tagName)) : [];
    const path = `${HERE}/out/${job.file}.${job.png ? "png" : "jpg"}`;
    await page.screenshot(job.png ? { path } : { path, type: "jpeg", quality: 93 });
    const kb = Math.round(statSync(path).size / 1024);
    if (spill.length || (job.banner && kb > 150)) console.log("CHECK", job.file, kb, "KB", spill.join(" "));
    await page.close();
  }
}));
await browser.close();
