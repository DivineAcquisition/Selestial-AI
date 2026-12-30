/* "Hand it over", 30 s at 60 fps, for 9:16 (1080x1920, Instagram Reels) and, with ?format=feed, 4:5 (1080x1350, Facebook feed ads).
   Times are seconds on a 120 BPM grid (a bar is 2 s). One card stays on screen: a message, then an agent's work, then a finished row.
   The calendar is the product's own screen (../vsl/screens). Other records follow src/lib/marketing/scenarios.ts. */
const { set, to, from, hook, val, E: Ez, clamp, lerp } = TL;
const FEED = new URLSearchParams(location.search).get("format") === "feed";
/* One picture for both shapes. What has to be read sits between y 262 and y 1262, clear of what the apps draw over a 9:16 video.
   The 4:5 frame is a window onto the same picture, from CUT down. */
const DURATION = 30, W = 1080, H = 1920, CX = W / 2, CUT = FEED ? 206 : 0;
const stage = document.getElementById("stage");
document.body.style.cssText = `width:${W}px;height:${FEED ? 1350 : H}px;position:relative`; document.body.classList.add("reel");
stage.style.cssText = `inset:auto;left:0;top:${-CUT}px;width:${W}px;height:${H}px`;
const icon = (n) => `<svg class="i" viewBox="0 0 256 256">${ICONS[n]}</svg>`, av = (a) => `../../public/agents/${a}.webp`;
function add(html, parent = stage) { const t = document.createElement("template"); t.innerHTML = html.trim(); const el = t.content.firstElementChild; parent.appendChild(el); return el; }
const $ = (s, p = document) => p.querySelector(s), $$ = (s, p = document) => [...p.querySelectorAll(s)];
/** Rise in; optionally leave. */
function enter(el, t, { y = 46, x = 0, dur = .9, s = 1, r, ease = "expo" } = {}) { const p = { o: 0, y, x, s }, q = { y: 0, x: 0, s: 1 }; if (r !== undefined) { p.r = r; q.r = 0; } set(el, p); to(el, t, Math.min(.3, dur), { o: 1 }, "linear"); to(el, t, dur, q, ease); return el; }
const pop = (el, t, dur = .55, s = .5) => { set(el, { o: 0, s }); to(el, t, .12, { o: 1 }, "linear"); to(el, t, dur, { s: 1 }, "pop"); return el; };
const leave = (el, t, { y = -36, x = 0, dur = .4 } = {}) => { to(el, t, dur, { y, x }, "in"); to(el, t + dur * .35, dur * .65, { o: 0 }, "linear"); };

/* ---------- the violet panel: one element that becomes every scene, and the frame around the product ---------- */
const paper = add(`<canvas style="left:0;top:0;width:${W}px;height:${H + 8}px"></canvas>`);
const panel = add(`<div id="panel"><canvas width="90" height="160"></canvas><div id="dust"></div><canvas id="grain" style="width:${W}px;height:${H + 8}px"></canvas><div id="edge"></div></div>`);
{
  const g = $("#grain"), D = devicePixelRatio, [gw, gh] = [W * D, (H + 8) * D]; g.width = paper.width = gw; g.height = paper.height = gh;
  const c = g.getContext("2d"), im = c.createImageData(gw, gh); let s = 7;
  for (let i = 0; i < im.data.length; i += 4) { s = (s * 16807) % 2147483647; const v = (s / 2147483647) * 2 - 1; im.data[i] = im.data[i + 1] = im.data[i + 2] = v > 0 ? 255 : 0; im.data[i + 3] = Math.abs(v) * 10; }
  c.putImageData(im, 0, 0); for (let i = 3; i < im.data.length; i += 4) im.data[i] = Math.round(im.data[i] * .4); paper.getContext("2d").putImageData(im, 0, 0);
}
const hex = (h) => [1, 3, 5].map((i) => Math.pow(parseInt(h.slice(i, i + 2), 16) / 255, 2.2));
const LOOKS = { // each: colour points [x, y, colour, weight]
  hand: [[.03, .28, "#d9ccff", 1.1], [.5, .3, "#a284ff", 1], [.98, .28, "#b49cff", 1], [.05, .75, "#7446f2", 1], [.6, .7, "#6a3df0", 1.1], [.85, 1.02, "#3a1a9c", 1.1]],
  work: [[.05, .26, "#cfc0ff", 1.1], [.55, .28, "#8f6cff", 1], [.98, .3, "#c4b0ff", 1], [.02, .8, "#5f30e6", 1], [.6, .68, "#7446f2", 1.1], [.9, 1.0, "#3a1a9c", 1.1]],
};
for (const k in LOOKS) LOOKS[k] = LOOKS[k].map(([x, y, c, w]) => [x, y, ...hex(c), w]);
const lookAt = [[0, "hand"], [3.7, "work", 1.2], [9.8, "hand", 1.2], [15, "work", 1.2], [20, "hand", 1.2]];
const pc = $("canvas", panel).getContext("2d"), [MW, MH] = [90, 160], pim = pc.createImageData(MW, MH);
hook((t) => {
  let i = lookAt.length - 1; while (t < lookAt[i][0]) i--;
  const cur = LOOKS[lookAt[i][1]], prev = LOOKS[(lookAt[i - 1] ?? lookAt[i])[1]], k = Ez.soft(clamp((t - lookAt[i][0]) / (lookAt[i][2] ?? 1))), via = hex("#6438ea"), hump = .85 * Math.sqrt(Math.max(0, Math.sin(Math.PI * k))); // blend through brand violet, never through grey
  const Q = cur.map((c, n) => c.map((v, m) => { const x = lerp(prev[n][m], v, k); return m > 1 && m < 5 ? lerp(x, via[m - 2], hump) : x; })); Q.forEach((p, n) => { p[0] += .075 * Math.sin(t * .55 + n * 1.9); p[1] += .075 * Math.cos(t * .47 + n * 2.3); });
  const d = pim.data; let q = 0;
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
    let u = x / (MW - 1), v = y / (MH - 1); u += .05 * Math.sin(v * 4.2 + t * .4); v += .05 * Math.sin(u * 3.6 + t * .33);
    let r = 0, g = 0, b = 0, w = 0; for (const p of Q) { const dx = (u - p[0]) * .8, dy = v - p[1], e = p[5] / Math.pow(dx * dx + dy * dy + .035, 1.7); r += p[2] * e; g += p[3] * e; b += p[4] * e; w += e; }
    d[q++] = 255 * Math.pow(r / w, 1 / 2.2); d[q++] = 255 * Math.pow(g / w, 1 / 2.2); d[q++] = 255 * Math.pow(b / w, 1 / 2.2); d[q++] = 255;
  }
  pc.putImageData(pim, 0, 0);
});
const rect = (l, tp, w, h, rad) => ({ l, t: tp, w, h, rad });
const FIRST = rect(40, 672, 1000, 1500, 72), CARD = rect(40, 632, 1000, 1500, 72), LAST = rect(40, 1186, 1000, 1000, 72);
set(panel, FIRST);
to(panel, 3.55, .3, { l: 72, w: 936, t: 700, rad: 96 }, "in"); to(panel, 3.87, .95, CARD, "glide");
for (const t of [9.8, 14.9, 19.95]) { to(panel, t - .3, .3, { l: 62, w: 956, t: 654, rad: 88 }, "in"); to(panel, t + .02, .9, CARD, "glide"); }
to(panel, 23.7, .3, { l: 62, w: 956, t: 660, rad: 88 }, "in"); to(panel, 24.02, 1.0, LAST, "glide");
/** Things that live inside the panel and are cut off at its edge. */
const inside = add(`<div class="layer"></div>`);
hook((t) => { const q = (k) => val(panel, k, t), l = q("l"), a = q("t"); inside.style.clipPath = `inset(${a}px ${W - l - q("w")}px ${H - a - q("h")}px ${l}px round ${q("rad")}px)`; });
/** A band of light crosses a card once, when its job is done. */
function sweep(el, t, tint = "139,102,255", a = .2) {
  const w = add(`<div style="position:absolute;inset:0;border-radius:inherit;overflow:hidden;pointer-events:none"><div style="position:absolute;top:-30%;bottom:-30%;left:0;width:38%;background:linear-gradient(90deg,transparent,rgba(${tint},${a}),transparent)"></div></div>`, el), b = w.firstElementChild;
  set(b, { x: -400, r: 16, o: 0 }); to(b, t, .05, { o: 1 }, "linear"); to(b, t, .95, { x: 1250 }, "soft"); to(b, t + .95, .02, { o: 0 }, "linear");
}
/* ---------- the logo ---------- */
// The ink logo sits behind the panel and the white one is clipped to it, so the colour is right wherever the edge is.
const lockup = (mark, word, parent) => add(`<div class="abs" style="left:0;top:0;transform-origin:0 0"><svg width="354.47" height="116" viewBox="0 0 354.47 116" style="overflow:visible;display:block"><path transform="translate(8 8)" fill="${mark}" d="${LOGO.mark}"/><path fill="${word}" d="${LOGO.word}"/></svg></div>`, parent);
const inkL = lockup("#5e30e0", "#211a35", stage); stage.insertBefore(inkL, panel);
const whiteBox = add(`<div class="layer"></div>`), whiteL = lockup("#fff", "#fff", whiteBox);
hook((t) => { const q = (k) => val(panel, k, t), l = q("l"), a = q("t"); whiteBox.style.clipPath = `inset(${a}px ${W - l - q("w")}px ${H - a - q("h")}px ${l}px round ${q("rad")}px)`; });
[inkL, whiteL].forEach((e) => { set(e, { x: 56, y: 262, s: .58 }); to(e, 23.95, 1.05, { x: CX - 177 * 1.12, y: 274, s: 1.12 }, "glide"); });

/* ---------- headlines ---------- */
const ln = (a, g) => `<span class="ln"><span${g ? ' class="grad"' : ""}>${a}</span></span>`;
/** white: for the violet; otherwise ink, for paper. still: already in place at t0. at: when each line rises, after t0. */
function head(t0, t1, { eyebrow, lines, size, top = 350, white, still, centre, at = [.12, .25, .38] }) {
  const el = add(`<div class="abs" style="left:${centre ? 0 : 60}px;${centre ? "right:0;text-align:center;" : ""}top:${top}px">${eyebrow ? `<div class="eyebrow" style="font-size:35px;margin:0 0 14px 4px"><span class="tile"></span><span>${eyebrow}</span></div>` : ""}<div class="h${white ? " white" : ""}" style="font-size:${size}px">${lines}</div></div>`);
  set(el, { o: 1 }); if (!still) $$(".ln > span", el).forEach((l, i) => from(l, t0 + at[i], .95, { y: size * 1.25 }, "expo"));
  if (t1) leave(el, t1, { y: -44, dur: .34 }); return el;
}


const PARTY = ["#46c596", "#8b66ff", "#f0b64a", "#6296f3"];
/** Confetti from a point of the frame. */
function burst(x, y, t, n = 24, far = 170) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (i % 3) * .21, d = far * (.5 + .5 * ((i * 7) % 5) / 4), z = 9 + ((i * 5) % 4) * 3;
    const p = add(`<i style="left:${x - z / 2}px;top:${y - z / 2}px;width:${z}px;height:${i % 2 ? z : z * 1.9}px;border-radius:${i % 2 ? "50%" : "3px"};background:${PARTY[i % 4]};z-index:9"></i>`);
    set(p, { o: 0, x: 0, y: 0, s: .4, r: 0 }); to(p, t, .02, { o: 1 }, "linear"); to(p, t, 1, { x: Math.cos(a) * d, r: 240 * (i % 2 ? 1 : -1) }, "expo"); to(p, t, .42, { y: Math.sin(a) * d * .8, s: 1 }, "out"); to(p, t + .42, .62, { y: Math.sin(a) * d * .8 + 60, s: .3 }, "in"); to(p, t + .74, .3, { o: 0 }, "linear");
  }
}

/* ---------- headlines, one a scene ---------- */
head(0, 3.4, { eyebrow: "For cleaning companies with 3–15 cleaners", lines: ln("Don’t manage it."), size: 124, top: 346, still: true });
{ const el = add(`<div class="abs" style="left:60px;top:530px"><div class="h" style="font-size:124px">${ln("Hand it over.", 1)}</div></div>`), l = $(".ln > span", el); set(el, { o: 1 }); from(l, 1.85, .95, { y: 155 }, "expo"); leave(el, 3.4, { y: -44, dur: .34 }); }
head(3.85, 9.5, { lines: ln("Dispatch") + ln("has it.", 1), size: 126, at: [.08, .5] });
head(9.95, 14.6, { lines: ln("You see") + ln("every step.", 1), size: 126, at: [.08, .5] });
head(15.05, 19.65, { lines: ln("Your rules.") + ln("Your call.", 1), size: 126, at: [.08, .78] });
head(20.1, 23.55, { lines: ln("It comes back") + ln("done.", 1), size: 126, at: [.08, .72] });

/* ---------- the calendar: the product's own screen, before and after ---------- */
const loading = [], cal = add(`<div class="card abs" style="left:88px;top:694px;width:1240px;height:604px;overflow:hidden;border-radius:32px"><div class="abs" style="left:0;top:0;width:1440px;height:900px;transform-origin:0 0"></div></div>`, inside), plane = cal.firstElementChild, page = {};
for (const n of ["team-open", "team-covered"]) { const f = add(`<iframe src="../vsl/screens/${n}.html" width="1440" height="900" style="position:absolute;left:0;top:0;border:0;width:1440px;height:900px"></iframe>`, plane); page[n] = f; loading.push(new Promise((ok) => { f.onload = async () => { const d = f.contentDocument; await d.fonts.ready; tidy(d); ok(); }; })); }
/** Hides what isn't part of this story. Nothing is added to the product's screen. */
function tidy(d) {
  const css = d.createElement("style"); css.textContent = "*,*::before,*::after{animation:none!important;transition:none!important}::-webkit-scrollbar{display:none}html,body{overflow:hidden!important}"; d.head.append(css);
  const all = $$("body *", d); all.filter((e) => d.defaultView.getComputedStyle(e).position === "fixed" && /Your team/.test(e.textContent) && e.offsetWidth < 500).forEach((e) => (e.style.display = "none"));
  const note = $$("main *", d).find((e) => /^\d+ things? needs? attention/.test(e.textContent.trim()) && e.offsetWidth > 900); if (note) note.style.display = "none";
  const row = rowOf(d, "Jordan Reyes"); if (row) row.style.display = "none";
}
const T = (d, text) => $$("body *", d).filter((e) => e.offsetParent !== null && e.textContent.trim().startsWith(text)).at(-1), rowOf = (d, name) => T(d, name)?.closest(".grid");
function calendar() {
  const o = page["team-open"].contentDocument, c = page["team-covered"].contentDocument, job = (d) => $$("button", d).filter((e) => /Grant Okonkwo/.test(e.textContent) && e.offsetHeight > 20 && e.offsetHeight < 60).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  const [loose, offer] = job(o), done = job(c)[0], at = (d, n) => T(d, n).getBoundingClientRect().top - 10, short = T(o, "Not fully staffed").getBoundingClientRect().top - 10, names = ["Rosa Delgado", "Marcus Bell", "Priya Natarajan", "Ana Ruiz", "Devon Clarke"].map((n) => at(o, n));
  for (const [d, e] of [[o, loose], [c, done]]) { $$("main *", d).filter((x) => x.contains(e) && x !== e).forEach((x) => (x.style.overflow = "visible")); e.style.zIndex = 60; e.style.transformOrigin = "50% 50%"; }
  if (offer) offer.style.visibility = "hidden";
  set(page["team-covered"], { o: 0 }); to(page["team-covered"], 13.12, .01, { o: 1 }, "linear");
  set(loose, { y: 0, s: 1, r: 0 }); to(loose, 12.35, .3, { s: 1.16, r: -2 }, "out"); to(loose, 12.6, .52, { y: names[4] - short }, "inOut"); set(done, { s: 1.16, r: -2 }); to(done, 13.12, .5, { s: 1, r: 0 }, "pop");
  const scan = add(`<div class="abs" style="left:272px;top:0;width:1150px;height:57px;border-radius:10px;background:rgba(104,56,239,.11);box-shadow:0 0 0 2px rgba(104,56,239,.5)"></div>`, plane); set(scan, { o: 0, y: names[0] }); to(scan, 10.7, .15, { o: 1 }, "linear"); names.slice(1).forEach((y, i) => to(scan, 10.95 + i * .3, .24, { y }, "inOut")); to(scan, 14.2, .3, { o: 0 }, "linear");
  const Z = 1.1; set(plane, { x: -312, y: -72, s: 1.17 }); to(plane, 10.35, 1.0, { x: -262 * Z, y: -4 - short * Z, s: Z }, "inOut"); to(plane, 11.6, 3.2, { x: -262 * Z - 14, s: Z * 1.012 }, "soft"); // down to the rows, with the open visit and Devon both in view
  set(cal, { persp: 2200, o: 0, y: 900, rx: 24, ry: -5 }); to(cal, 9.85, .15, { o: 1 }, "linear"); to(cal, 9.85, 1.2, { y: 0, rx: 0, ry: 0 }, "expo"); to(cal, 14.62, .5, { y: 1300 }, "in"); to(cal, 15.15, .01, { o: 0 }, "linear");
}

/* ---------- the agents' portraits, below the cards ---------- */
const PY = FEED ? 1450 : 1496, PS = FEED ? 300 : 372;
const portrait = (who, a, b) => { const el = add(`<img class="pic abs" src="${av(who)}" style="left:${CX - PS / 2}px;top:${PY - PS / 2}px;width:${PS}px;height:${PS}px">`, inside); set(el, { o: 0, y: 420, s: .7 }); to(el, a, .12, { o: 1 }, "linear"); to(el, a, .8, { y: 0, s: 1 }, "pop"); to(el, b, .4, { y: 620 }, "in"); to(el, b + .42, .01, { o: 0 }, "linear"); hook((t) => { if (t > a - .1 && t < b + .5) el.style.translate = `0 ${(7 * Math.sin(t * 1.5)).toFixed(2)}px`; });
  for (let i = 0; i < 2; i++) { const r = add(`<i class="abs" style="left:${CX - PS / 2}px;top:${PY - PS / 2}px;width:${PS}px;height:${PS}px;border-radius:50%;border:5px solid rgba(255,255,255,.75)"></i>`, inside); set(r, { o: 0, s: 1 }); to(r, a + .3 + i * .16, .02, { o: .8 }, "linear"); to(r, a + .32 + i * .16, 1.0, { s: 1.45 + i * .28, o: 0 }, "out"); } return el; };
portrait("dispatch", 3.95, 14.55); portrait("sales", 15.35, 19.55);

/* ---------- the four messages ---------- */
const slip = (x, y, r, w, ini, bg, fg, who, role, msg) => add(`<div class="card abs" style="left:${x}px;top:${y}px;width:${w}px;height:188px;padding:24px 32px">${words(ini, bg, fg, who, role, msg)}</div>`);
const words = (ini, bg, fg, who, role, msg) => `<div style="display:flex;align-items:center;gap:18px"><span class="pn" style="width:66px;height:66px;font-size:25px;background:${bg};color:${fg}">${ini}</span><span class="t1" style="font-size:33px;font-weight:660">${who} <span style="font-weight:460;color:#8b88a0">${role}</span></span></div><div class="ask">${msg}</div>`;
[[134, 946, 1.8, 830, "EL", "#e2edff", "#2b61c4", "Erin L.", "New customer", "How much for a three-bedroom home?"], [104, 1166, -1.5, 836, "DR", "#eee8ff", "#5126c7", "Dana R.", "Client", "Can we move Friday to Monday?"], [140, 1386, 2, 820, "TM", "#ddf6ea", "#0c7a4d", "Tasha M.", "Applicant", "I’d like to apply."]].forEach((a, i) => {
  const el = slip(...a), t = [-1, .3, .75][i]; set(el, { persp: 1600, o: 0, y: 320, r: a[2] * 5, rx: -28, s: .92 }); to(el, t, .14, { o: 1 }, "linear"); to(el, t, .85, { y: 0, r: a[2], rx: 0, s: 1 }, "expo"); to(el, 3.42 + i * .05, .5, { y: 1000, r: a[2] * 4 }, "in"); to(el, 3.98 + i * .05, .01, { o: 0 }, "linear"); hook((n) => { if (n > t && n < 3.4) el.style.translate = `0 ${(5 * Math.sin(n * 1.7 + i * 1.9)).toFixed(2)}px`; });
});

/* ---------- the card that stays ---------- */
const hero = add(`<div class="card abs" style="overflow:hidden;z-index:5"></div>`), layer = (html, css = "") => add(`<div class="abs" style="left:0;right:0;top:0;${css}">${html}</div>`, hero);
const A = rect(110, 722, 848, 188, 38), B = rect(96, 686, 888, 524, 40), C = rect(150, 1112, 780, 138, 36), D = rect(170, 1132, 740, 122, 34), E1 = rect(88, 686, 904, 532, 40);
set(hero, { ...A, r: -2.2, o: 1, s: 1, x: 0, y: 0 });
to(hero, .0, 3.3, { r: -1.6 }, "soft"); to(hero, 3.62, .22, { s: 1.04, r: 0 }, "out"); to(hero, 3.86, .9, { ...rect(B.l, B.t, B.w, 188, 40), s: 1 }, "glide"); to(hero, 4.86, .8, { h: B.h }, "expo");
to(hero, 9.62, .16, { h: 440 }, "in"); to(hero, 9.78, .85, C, "glide"); to(hero, 14.8, .9, D, "glide"); to(hero, 19.85, .95, E1, "glide"); to(hero, 23.5, .6, { y: 1350, r: 3 }, "in"); to(hero, 24.15, .01, { o: 0 }, "linear");
// first: the message
const L1 = layer(words("LO", "#fdf3e3", "#995800", "Lena O.", "Cleaner", "I can’t make tomorrow at 1 PM."), "padding:24px 32px"); set(L1, { o: 1 }); to(L1, 9.7, .12, { o: 0 }, "linear");
// then: the agent's work on it
const L2 = layer(`<div style="height:1.5px;background:#eceef2;margin:0 34px"></div><div style="display:flex;align-items:center;gap:20px;height:112px;padding:0 34px"><img id="who" src="${av("dispatch")}" style="width:78px;height:78px;border-radius:50%"><div style="flex:1"><div class="t1" style="font-size:35px;font-weight:660">Dispatch</div><div class="sub2">AI agent for coverage</div></div><span class="chip violet big" id="wk">Working</span></div><div style="padding:0 38px">${["Read tomorrow’s schedule", "Checked who’s free and cleared", "Texted Devon, next in your order"].map((x) => `<div class="step"><span class="tk">${icon("check")}</span><span>${x}</span></div>`).join("")}</div>`, "top:192px"); set(L2, { o: 0 }); to(L2, 4.9, .2, { o: 1 }, "linear"); to(L2, 9.62, .12, { o: 0 }, "linear");
pop($("#who"), 5.0, .6, .2); pop($("#wk"), 5.15, .5, .3); hook((t) => { if (t > 4.8 && t < 9.8) $("#wk").style.boxShadow = `0 0 0 ${(3 + 3 * Math.sin(t * 6)).toFixed(2)}px rgba(104,56,239,.12)`; });
$$(".step", L2).forEach((e, i) => { const t = [5.55, 6.85, 8.0][i]; enter(e, t, { y: 26, dur: .7 }); pop($(".tk", e), t + .55, .5, .1); }); sweep(hero, 8.75, "139,102,255", .16);
// then: one line that says where it stands
const L3 = layer(`<div class="line"><img src="${av("dispatch")}"><div style="flex:1;position:relative;height:84px"><div class="two" id="s1"><b>Waiting on Devon</b><i>Tomorrow, 1 PM</i></div><div class="two" id="s2"><b>Devon said yes</b><i>Tomorrow, 1 PM</i></div><div class="two" id="s3"><b>Tomorrow, 1 PM</b><i>Devon is on it</i></div></div><span class="chips"><span class="chip violet big" id="c1">Texted</span><span class="chip green big" id="c2">${icon("check")}Covered</span></span></div>`); set(L3, { o: 0 }); to(L3, 9.8, .14, { o: 1 }, "linear");
set($("#s1"), { o: 1, y: 0 }); to($("#s1"), 12.32, .2, { o: 0, y: -26 }, "in"); set($("#s2"), { o: 0, y: 30 }); to($("#s2"), 12.45, .15, { o: 1 }, "linear"); to($("#s2"), 12.45, .55, { y: 0 }, "expo"); to($("#s2"), 20.0, .2, { o: 0, y: -26 }, "in"); set($("#s3"), { o: 0, y: 30 }); to($("#s3"), 20.15, .15, { o: 1 }, "linear"); to($("#s3"), 20.15, .55, { y: 0 }, "expo");
set($("#c1"), { o: 1 }); to($("#c1"), 13.2, .1, { o: 0 }, "linear"); pop($("#c2"), 13.24, .55, .4); burst(822, 1181, 13.3); sweep(hero, 13.35, "70,197,150", .24);
// last: the first row of a finished list
const L4 = layer([["sales", "Erin, three-bedroom home", "$185, Friday at 9", "Booked"], ["customer-care", "Dana’s Friday clean", "Now Monday at 10", "Moved"], ["recruiter", "Tasha’s interview", "Thursday, 2 PM", "Booked"]].map(([a, b, s, c]) => `<div class="line row4"><img src="${av(a)}"><div style="flex:1;position:relative;height:84px"><div class="two"><b>${b}</b><i>${s}</i></div></div><span class="chip green big">${icon("check")}${c}</span></div>`).join(""), "top:134px"); set(L4, { o: 0 }); to(L4, 20.1, .1, { o: 1 }, "linear");
$$(".row4", L4).forEach((e, i) => { enter(e, 20.45 + i * .26, { y: 60, dur: .8 }); pop($(".chip", e), 20.9 + i * .26, .5, .3); }); sweep(hero, 21.9, "70,197,150", .2);

/* ---------- the owner decides ---------- */
const ask = add(`<div class="card abs" style="left:96px;top:686px;width:888px;height:400px;border-radius:40px;z-index:6"><div style="display:flex;align-items:center;gap:20px;padding:30px 36px 0"><img src="${av("sales")}" style="width:84px;height:84px;border-radius:50%"><div style="flex:1"><div class="t1" style="font-size:35px;font-weight:660">Sales is asking you</div><div class="sub2">Nothing has been sent</div></div><span class="chips"><span class="chip amber big" id="q1">${icon("hand-palm")}Needs you</span><span class="chip green big" id="q2">${icon("check")}You approved</span></span></div><div class="ask" style="padding:0 38px;font-size:49px;font-weight:650;margin-top:22px">Maria wants 20% off.</div><div class="sub2" style="padding:0 38px;font-size:33px;margin-top:4px">Your limit is 10%.</div><div class="band" id="q3"><b>Suggests 10%.</b> Approve it, change it or skip it.</div></div>`);
set(ask, { persp: 1700, o: 0, y: 520, rx: -28, s: .94, ry: 0 }); to(ask, 15.1, .16, { o: 1 }, "linear"); to(ask, 15.1, 1.05, { y: 0, rx: 0, s: 1 }, "expo"); to(ask, 16.2, 3.3, { ry: 1.8 }, "soft"); to(ask, 19.5, .42, { x: -1180, ry: 0 }, "in"); to(ask, 19.95, .01, { o: 0 }, "linear");
set($("#q1"), { o: 0, s: .3 }); to($("#q1"), 15.85, .12, { o: 1 }, "linear"); to($("#q1"), 15.85, .55, { s: 1 }, "pop"); to($("#q1"), 18.72, .1, { o: 0 }, "linear"); enter($("#q3"), 17.0, { y: 34, dur: .7 }); pop($("#q2"), 18.76, .55, .4); sweep(ask, 18.85, "70,197,150", .22); burst(822, 760, 18.82, 18, 130);

/* ---------- the four of them, then the close ---------- */
const FS = FEED ? 188 : 224, FY = FEED ? 1400 : 1470;
["dispatch", "sales", "customer-care", "recruiter"].forEach((a, i) => { const el = add(`<img class="pic abs" src="${av(a)}" style="left:${CX + (i - 1.5) * FS * .82 - FS / 2}px;top:${FY - FS / 2}px;width:${FS}px;height:${FS}px">`, inside); set(el, { o: 0, y: 360, s: .6 }); to(el, 20.5 + i * .1, .1, { o: 1 }, "linear"); to(el, 20.5 + i * .1, .8, { y: 0, s: 1 }, "pop"); to(el, 23.45 + i * .04, .45, { y: 640 }, "in"); to(el, 24.0, .01, { o: 0 }, "linear"); hook((t) => { if (t > 20.4 && t < 24) el.style.translate = `0 ${(7 * Math.sin(t * 1.6 + i)).toFixed(2)}px`; }); });
const end = add(`<div class="abs" style="left:0;right:0;top:0;text-align:center"><div class="h" style="position:absolute;left:0;right:0;top:474px;font-size:136px">${ln("Your office work,")}${ln("as a service.", 1)}</div><div class="abs" id="e1" style="left:0;right:0;top:790px;font-size:40px;letter-spacing:-.025em;color:#505766">AI agents for cleaning companies, set up with you.</div><div class="abs h" id="e2" style="left:0;right:0;top:906px;font-size:88px">Book a call.</div><div class="abs" id="e3" style="left:0;right:0;top:1034px;font-size:46px;font-weight:620;letter-spacing:-.03em;color:#6838ef">selestial.io</div></div>`);
$$(".ln > span", end).forEach((l, i) => from(l, 24.45 + i * .5, 1, { y: 190 }, "expo")); enter($("#e1"), 25.9, { y: 26 }); enter($("#e2"), 27.2, { y: 44 }); enter($("#e3"), 27.6, { y: 30 });
[["sales", "Sales", "violet"], ["dispatch", "Dispatch", "amber"], ["recruiter", "Recruiter", "green"], ["customer-care", "Care", "blue"]].forEach(([a, n, g], i) => { const el = add(`<div class="face abs" style="left:${70 + i * 230}px;top:${[1262, 1234, 1234, 1262][i]}px"><div class="g-${g}"></div><img src="${av(a)}"><b>${n}</b></div>`, inside), r = [-5, -1.6, 1.6, 5][i]; set(el, { o: 0, y: 560, r: r * 3 }); to(el, 24.2 + i * .09, .02, { o: 1 }, "linear"); to(el, 24.2 + i * .09, 1.2, { y: 0, r }, "expo"); sweep(el, 26.6 + i * .14, "139,102,255", .2); hook((t) => { if (t > 24.4) el.style.translate = `0 ${(6 * Math.sin(t * 1.2 + i * 1.3)).toFixed(2)}px`; }); });

const tag = add(`<div class="abs" style="right:60px;top:283px;font-size:25px;font-weight:500;letter-spacing:-.012em;color:#77738b;z-index:3">Example with fictional people</div>`); set(tag, { o: 1 }); to(tag, 23.5, .2, { o: 0 }, "linear");

// Seconds where something crosses the frame quickly: drawn with motion blur.
window.FAST = [[.4, 2.4], [3.3, 6.1], [6.8, 7.4], [8, 8.5], [9.4, 12.2], [12.3, 13.9], [14.5, 16.3], [17, 17.5], [18.7, 19.3], [19.4, 21.8], [23.4, 26.1], [27.1, 27.9]];
window.DURATION = DURATION; window.seek = (t) => TL.render(t);
window.ready = Promise.all([document.fonts.load("600 20px Inter"), ...loading]).then(() => { calendar(); return Promise.all([...document.images].map((i) => i.decode())); }).then(() => TL.render(0));
if (location.hash === "#play") ready.then(() => { const s = performance.now(); (function f() { seek(((performance.now() - s) / 1000) % DURATION); requestAnimationFrame(f); })(); });
