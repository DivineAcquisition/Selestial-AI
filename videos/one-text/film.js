/* "One text", 60 s at 60 fps, for 9:16 (1080x1920) and, with ?format=feed, 4:5 (1080x1350). Times are seconds on a 120 BPM grid.
   One customer, from the first text to a regular booking: what Selestial does at each step. The inbox, the quote page and the calendar
   are the product's own screens (product.js). Every step is an action in convex/lib/permissionCatalog.ts. */
const { set, to, from, hook, val, E: Ez, clamp, lerp } = TL;
const FEED = new URLSearchParams(location.search).get("format") === "feed";
/* One picture for both shapes. What has to be read sits between y 262 and y 1262, clear of what the apps draw over a 9:16 video.
   The 4:5 frame is a window onto the same picture, from CUT down. */
const DURATION = 60, W = 1080, H = 1920, CX = W / 2, CUT = FEED ? 206 : 0;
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
const AT = [0, 5.5, 13.5, 21, 28.5, 35, 43, 50.5, 55]; // where each scene starts
const lookAt = AT.map((t, i) => [t, i % 2 ? "work" : "hand", 1.2]);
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
for (const t of AT.slice(1, -1)) { to(panel, t - .3, .3, { l: 62, w: 956, t: 654, rad: 88 }, "in"); to(panel, t + .02, .9, CARD, "glide"); }
to(panel, 54.7, .3, { l: 62, w: 956, t: 660, rad: 88 }, "in"); to(panel, 55.02, 1.0, LAST, "glide");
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
[inkL, whiteL].forEach((e) => { set(e, { x: 56, y: 262, s: .58 }); to(e, 54.95, 1.05, { x: CX - 177 * 1.12, y: 274, s: 1.12 }, "glide"); });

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

/* ---------- the customer, followed from the first text ---------- */
const pill = add(`<div class="pill abs"><span class="pn">NC</span><b>Nora</b><span class="chips">${["New text", "Quoted", "Booked", "Cleaner set", "Answered", "Checked", "Regular"].map((x, i) => `<span class="chip ${i ? "green" : "violet"}">${i ? icon("check") : ""}${x}</span>`).join("")}</span></div>`);
{ const times = [0, 11.0, 19.45, 26.0, 32.2, 41.2, 48.5], c = $$(".chip", pill); c.forEach((e, i) => { if (i) pop(e, times[i], .5, .5); else set(e, { o: 1 }); if (i < 6) to(e, times[i + 1] - .06, .06, { o: 0 }, "linear"); });
  const wide = () => c.map((e) => e.offsetWidth); let w; hook((t) => { w ??= wide(); let i = 6; while (t < times[i]) i--; const k = Ez.out(clamp((t - times[i]) / .35)); pill.style.width = 163 + lerp(w[Math.max(0, i - 1)], w[i], k) + "px"; }); set(pill, { o: 1, y: 0 }); to(pill, 54.6, .3, { o: 0, y: -30 }, "in"); }
const tag = add(`<div class="abs tagline">Example with fictional people</div>`); set(tag, { o: 0 }); to(tag, 5.7, .3, { o: 1 }, "linear"); to(tag, 54.6, .2, { o: 0 }, "linear");

/* ---------- headlines: what it does, one a scene ---------- */
const says = (i, a, b, second = .5, size = 126) => head(AT[i] + .05, AT[i + 1] - .35, { lines: ln(a) + ln(b, 1), size, at: [.08, second] });
head(0, 5.1, { eyebrow: "For cleaning companies with 3–15 cleaners", lines: ln("A new customer") + ln("just texted you.", 1), size: 122, top: 350, still: true });
says(1, "It sends", "your price."); says(2, "It books", "the job."); says(3, "It lines up", "a cleaner."); says(4, "It answers", "her question.", 2.3); says(5, "It checks", "the work."); says(6, "It brings", "her back."); says(7, "You set", "the limits.");

/* ---------- shared pieces ---------- */
const PY = FEED ? 1450 : 1496, PS = FEED ? 300 : 372;
const portrait = (who, a, b, x = CX, size = PS, y = PY) => { const el = add(`<img class="pic abs" src="${av(who)}" style="left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px">`, inside); set(el, { o: 0, y: 420, s: .7 }); to(el, a, .12, { o: 1 }, "linear"); to(el, a, .8, { y: 0, s: 1 }, "pop"); to(el, b, .4, { y: 620 }, "in"); to(el, b + .42, .01, { o: 0 }, "linear"); hook((t) => { if (t > a - .1 && t < b + .5) el.style.translate = `0 ${(7 * Math.sin(t * 1.5 + x)).toFixed(2)}px`; }); return el; };
/** A card that swings up into place, holds with a little life, and drops away. */
const card = (html, l, t, w, h, a, b, { parent = stage, z = 5 } = {}) => { const el = add(`<div class="card abs" style="left:${l}px;top:${t}px;width:${w}px;height:${h}px;z-index:${z}">${html}</div>`, parent); set(el, { persp: 1800, o: 0, y: 620, rx: -24, ry: 0, s: .95 }); to(el, a, .16, { o: 1 }, "linear"); to(el, a, 1.05, { y: 0, rx: 0, s: 1 }, "expo"); to(el, a + 1.1, Math.max(.1, b - a - 1.15), { ry: 1.4 }, "soft"); to(el, b, .46, { y: 1350 }, "in"); to(el, b + .48, .01, { o: 0 }, "linear"); return el; };
const status = (who, l, t, w, a, b, rows) => { const el = card(`<div class="line" style="height:100%"><img src="${av(who)}"><div style="flex:1;position:relative;height:84px">${rows.map((r) => `<div class="two"><b>${r[1]}</b><i>${r[2]}</i></div>`).join("")}</div><span class="chips">${rows.map((r) => `<span class="chip big ${r[4]}">${r[4] === "green" ? icon("check") : ""}${r[3]}</span>`).join("")}</span></div>`, l, t, w, 138, a, b, { z: 7 }), two = $$(".two", el), chip = $$(".chip", el);
  rows.forEach((r, i) => { const n = rows[i + 1]?.[0]; if (i) { set(two[i], { o: 0, y: 30 }); to(two[i], r[0], .15, { o: 1 }, "linear"); to(two[i], r[0], .55, { y: 0 }, "expo"); pop(chip[i], r[0] + .12, .55, .4); } else { set(two[i], { o: 1, y: 0 }); set(chip[i], { o: 1 }); } if (n) { to(two[i], n - .12, .16, { o: 0, y: -24 }, "in"); to(chip[i], n, .1, { o: 0 }, "linear"); } }); return el; };
const agent = (who, name, what, chip = "") => `<div style="display:flex;align-items:center;gap:20px;height:122px;padding:0 34px;border-bottom:1.5px solid #eceef2"><img src="${av(who)}" style="width:80px;height:80px;border-radius:50%"><div style="flex:1"><div class="t1" style="font-size:36px;font-weight:660">${name}</div><div class="sub2">${what}</div></div>${chip}</div>`;

/* ---------- 1 · 0-5.5: a text ---------- */
const first = add(`<div class="card abs" style="left:98px;top:726px;width:884px;height:250px;padding:28px 34px;z-index:5"><div style="display:flex;align-items:center;gap:18px"><span class="pn" style="width:68px;height:68px;font-size:25px;background:#eee8ff;color:#5126c7">NC</span><span class="t1" style="font-size:34px;font-weight:660">Nora Castillo <span style="font-weight:460;color:#8b88a0">New customer</span></span><span class="ex">EXAMPLE</span></div><div class="ask" style="white-space:normal;font-size:43px">Hi, this is Nora. How much for a deep clean? 3 bedrooms, 2 bathrooms.</div></div>`);
set(first, { o: 1, r: -1.6, y: 0, s: 1 }); to(first, 0, .5, { s: 1.03 }, "out"); to(first, .5, 4.6, { r: 0, s: 1 }, "soft"); to(first, 5.15, .46, { y: 1350 }, "in"); to(first, 5.7, .01, { o: 0 }, "linear");
const here = add(`<div class="abs" style="left:98px;top:1046px"><div class="h white" style="font-size:88px">${ln("Here’s exactly what")}${ln("Selestial does.")}</div></div>`); set(here, { o: 1 }); $$(".ln > span", here).forEach((l, i) => from(l, 2.45 + i * .14, .95, { y: 120 }, "expo")); leave(here, 5.1, { dur: .34 });
const TEAM = [["sales", "Sales", "violet"], ["dispatch", "Dispatch", "amber"], ["customer-care", "Care", "blue"], ["quality", "Quality", "green"], ["retention", "Retention", "violet"]];
TEAM.forEach(([a], i) => portrait(a, 2.9 + i * .1, 5.05, CX + (i - 2) * 172, FEED ? 176 : 204, FEED ? 1440 : 1450));

/* ---------- the product's screens ---------- */
const box = (l, t, w, h) => { const el = add(`<div class="card abs" style="left:${l}px;top:${t}px;width:${w}px;height:${h}px;overflow:hidden;border-radius:34px"><div class="abs" style="left:0;top:0;width:1440px;height:900px;transform-origin:0 0"></div></div>`, inside); return { el, plane: el.firstElementChild }; };
const inbox = box(98, 690, 884, 566), week = box(88, 690, 904, 572), P = {};
for (const [n, where] of [["inbox-draft", inbox], ["inbox-sent", inbox], ["calendar-booked", week]]) { P[n] = frame(n, 1440, 900); P[n].style.position = "absolute"; where.plane.append(P[n]); }
const SKY = "linear-gradient(100deg,#d2c5fb 0,#d9cefb 45%,#e9e3fb 100%)", ph = phone([["quote-address-tall", 2560, SKY], ["quote-filled-tall", 2560, SKY], ["quote-booked", 792, SKY]], inside);
const price = piece("services", (d) => T(d, "Deep clean", "a"), { z: 1.34, r: 18, parent: inside });
const record = piece("inbox-booked", (d) => T(d, "Next visit", "section"), { z: 1.6, r: 18, parent: inside });
const doc = (n) => P[n].contentDocument, rise = (el, a, b) => { set(el, { persp: 2200, o: 0, y: 900, rx: 24, ry: -4 }); to(el, a, .15, { o: 1 }, "linear"); to(el, a, 1.15, { y: 0, rx: 0, ry: 0 }, "expo"); to(el, b, .48, { y: 1300 }, "in"); to(el, b + .5, .01, { o: 0 }, "linear"); };

function scenes() {
  /* ---------- 2 · 5.5-13.5: the quote ---------- */
  {
    const d = doc("inbox-draft"), s = doc("inbox-sent"), Z = 1.6; rise(inbox.el, 5.55, 13.1);
    for (const x of [d, s]) x.body.style.background = "#fff";
    const ask = T(d, "Hi, this is Nora. How much", "li"), top = ask.getBoundingClientRect().top - 16, draft = T(d, "Sales agent drafted", "li"), body = T(d, "Hi there, this is Juniper"), go = T(d, "Approve and send", "button"), sent = T(s, "Hi there, this is Juniper", "li"), shift = T(s, "Hi, this is Nora. How much", "li").getBoundingClientRect().top - ask.getBoundingClientRect().top;
    P["inbox-sent"].style.top = -shift + "px"; set(inbox.plane, { x: -584 * Z, y: -(top + 8) * Z, s: Z });
    draft.style.transformOrigin = "100% 0"; set(draft, { o: 0, y: 46, s: .95 }); to(draft, 6.7, .18, { o: 1 }, "linear"); to(draft, 6.7, .85, { y: 0, s: 1 }, "expo");
    const amount = mark(body, "$330.00", "border-radius:5px;padding:1px 3px;margin:0 -3px;"); write(body, 7.0, 1.6); hook((t) => { if (t > 5 && t < 14) { const k = clamp((t - 8.6) / .3); amount.style.background = `rgba(104,56,239,${.24 * k})`; amount.style.fontWeight = k > .02 ? 650 : 400; } });
    pop(T(d, "Waiting for OK"), 8.8, .5, .4); enter(T(d, "Approve and send", "div"), 8.7, { y: 16, dur: .6 });
    set(P["inbox-sent"], { o: 0 }); to(P["inbox-sent"], 10.82, .01, { o: 1 }, "linear"); const g = go.getBoundingClientRect(); tap(inbox.plane, g.left + g.width / 2, g.top + g.height / 2, 10.75, 30); sent.style.transformOrigin = "100% 100%"; set(sent, { y: 40, s: .97 }); to(sent, 10.82, .6, { y: 0, s: 1 }, "pop"); pop(T(s, "Quote sent", ".rounded-xl"), 11.1, .55, .6);
    T(price.doc, "Not on a booking form").style.visibility = "hidden"; at(price, 602, FEED ? 1400 : 1420); price.el.style.zIndex = 6; set(price.el, { o: 0, x: -760, r: -8 }); to(price.el, 7.2, .15, { o: 1 }, "linear"); to(price.el, 7.2, 1, { x: 0, r: -1.6 }, "expo"); to(price.el, 9.75, .45, { x: 980, r: 6 }, "in"); to(price.el, 10.2, .01, { o: 0 }, "linear");
    const rate = mark(T(price.doc, "From $220.00"), "From $220.00 per visit, by bedrooms", "background-image:linear-gradient(rgba(104,56,239,.22),rgba(104,56,239,.22));background-repeat:no-repeat;border-radius:4px;"); hook((t) => { if (t > 7 && t < 10.5) rate.style.backgroundSize = `${100 * Ez.soft(clamp((t - 7.9) / .55))}% 100%`; });
    const mode = add(`<div class="card abs" style="left:150px;top:${FEED ? 1316 : 1330}px;width:780px;height:150px;border-radius:36px;display:flex;align-items:center;gap:16px;padding:0 24px;z-index:6"><span class="lvl" id="m1">Ask me first</span><span class="lvl" id="m2">Act automatically</span></div>`, inside); set(mode, { o: 0, y: 260 }); to(mode, 10.15, .15, { o: 1 }, "linear"); to(mode, 10.15, .85, { y: 0 }, "expo"); to(mode, 13.05, .42, { y: 620 }, "in"); to(mode, 13.5, .01, { o: 0 }, "linear"); hook((t) => { if (t < 10 || t > 13.6) return; const on = t > 11.55; $("#m1").classList.toggle("on", !on); $("#m2").classList.toggle("on", on); }); set($("#m2"), { s: 1 }); to($("#m2"), 11.5, .07, { s: .96 }, "out"); to($("#m2"), 11.57, .4, { s: 1 }, "pop");
  }
  /* ---------- 3 · 13.5-21: the booking ---------- */
  {
    const a = "quote-address-tall", b = "quote-filled-tall", k = "quote-booked", el = ph.el, K = 1.45; el.style.left = CX - 211 + "px"; el.style.top = 704 + 434 * (K - 1) + "px"; el.style.zIndex = 4;
    set(el, { persp: 2200, o: 0, y: 1300, rx: 20, ry: -22, r: 5, s: K }); to(el, 13.55, .1, { o: 1 }, "linear"); to(el, 13.55, 1.2, { y: 0, rx: 0, ry: -5, r: 0 }, "expo"); to(el, 14.8, 5.4, { ry: 5 }, "soft"); to(el, 20.6, .5, { y: 1400, r: 4 }, "in"); to(el, 21.12, .01, { o: 0 }, "linear");
    for (const n of [a, b, k]) { const d = ph.doc(n); for (const w of ["Payment", "Changes and cancellation", "Where is the service?"]) { const e = $$("body *", d).find((x) => !x.children.length && x.textContent.trim() === w); if (e) (w.startsWith("Where") ? e : e.parentElement).style.display = "none"; } }
    const da = ph.doc(a), pickAt = T(da, "Thursday, December 10, 8:00 AM").getBoundingClientRect(), goAt = T(ph.doc(b), "Accept the quote", "button").getBoundingClientRect(), y1 = 225 - pickAt.top, y2 = 255 - goAt.top;
    for (const f of [ph.f(a), ph.f(b)]) { set(f, { y: 0 }); to(f, 16.35, 1.05, { y: y1 }, "inOut"); to(f, 18.05, .75, { y: y2 }, "inOut"); }
    ph.page(b, 17.74); ph.page(k, 19.24); const row = 44 + 225 + pickAt.height / 2; tap(ph.pg(a), 195, row, 17.72); tap(ph.pg(b), 195, row, 17.74); tap(ph.pg(b), 195, 44 + 255 + goAt.height / 2, 19.2);
    pop($$("section", ph.doc(k))[0], 19.26, .6, .8); burst(CX, 900, 19.4, 34, 330);
    status("sales", 150, FEED ? 1090 : 1100, 780, 13.95, 15.95, [[0, "No reply yet?", "Nora’s quote, $330", "Waiting", "violet"], [14.75, "Sales follows up", "Nora’s quote, $330", "Sent", "green"]]);
  }
  /* ---------- 4 · 21-28.5: the calendar, and who does the job ---------- */
  {
    const d = doc("calendar-booked"), Z = 1.5; const note = $$("main *", d).find((e) => /^\d+ things? needs? attention/.test(e.textContent.trim()) && e.offsetWidth > 900); if (note) note.style.display = "none";
    const n = T(d, "Nora Castillo", "button"), q = n.getBoundingClientRect(), day = $$("main *", d).filter((e) => !e.children.length && e.textContent.trim() === "Thu").map((e) => e.getBoundingClientRect())[0]; rise(week.el, 21.05, 28.1);
    set(week.plane, { x: 380 - (q.left + q.width / 2) * Z, y: 24 - day.top * Z, s: Z }); const N = 2.35; to(week.plane, 22.75, 1.3, { x: 452 - (q.left + q.width / 2) * N, y: 34 - q.top * N, s: N }, "inOut"); to(week.plane, 24.1, 4, { s: N * 1.015 }, "soft"); // then in on her visit
    $$("main *", d).filter((e) => e.contains(n) && e !== n).forEach((e) => (e.style.overflow = "visible")); n.style.zIndex = 60; n.style.transformOrigin = "50% 50%"; const bg = d.defaultView.getComputedStyle(n).backgroundColor; n.style.background = `linear-gradient(${bg},${bg}),#fff`;
    set(n, { o: 0, y: -170, s: 1.4, r: -6 }); to(n, 21.95, .1, { o: 1 }, "linear"); to(n, 21.95, .6, { y: 0, s: 1, r: 0 }, "inOut");
    const lit = add(`<div class="abs" style="left:${q.left}px;top:${q.top}px;width:${q.width}px;height:${q.height}px;border-radius:8px;box-shadow:0 0 0 2.5px #6838ef,0 18px 34px -8px rgba(60,20,190,.5)"></div>`, week.plane); set(lit, { o: 0 }); to(lit, 22.5, .15, { o: 1 }, "linear");
    $$("*", n).filter((e) => !e.children.length && /Lena|Fully/.test(e.textContent)).forEach((e) => { set(e, { o: 0 }); to(e, 25.95, .3, { o: 1 }, "linear"); }); // who does it shows once she says yes
    status("dispatch", 150, 1104, 780, 23.4, 28.05, [[0, "Dispatch texts Lena", "Thursday, 8 AM", "Asked", "violet"], [25.85, "Lena said yes", "Thursday, 8 AM", "Covered", "green"]]); burst(822, 1173, 26.0); portrait("dispatch", 23.5, 28.05);
  }
  /* ---------- 5 · 28.5-35: the question ---------- */
  {
    const c = card(`${agent("customer-care", "Care", "AI agent for client messages")}<div class="msg in1" id="k1">What time will you be here?</div><div class="msg ag" id="k2">Hi Nora! We’ll arrive Thursday between 8 and 9 AM. Lena has accepted the visit.</div>`, 98, 690, 884, 440, 28.6, 34.6); const drift = (el, k) => hook((t) => { if (t > 28.4 && t < 35.2) el.style.translate = `${(4 * Math.sin(t * 1.1 + k)).toFixed(2)}px ${(9 * Math.sin(t * 1.5 + k * 1.7)).toFixed(2)}px`; }); drift(c, 0); drift(record.el, 2.2); pop($("#k1"), 29.05, .55, .7); pop($("#k2"), 31.05, .6, .7);
    at(record, CX, FEED ? 1330 : 1340); record.el.style.zIndex = 4; set(record.el, { persp: 1800, o: 0, y: 420, rx: 24, r: 0 }); to(record.el, 30.15, .15, { o: 1 }, "linear"); to(record.el, 30.15, 1, { y: 0, rx: 0, r: -1.2 }, "expo"); to(record.el, 34.62, .45, { y: 900 }, "in"); to(record.el, 35.1, .01, { o: 0 }, "linear");
    const when = mark(record.node, "Thu, Dec 10", "border-radius:4px;"); hook((t) => { if (t > 29 && t < 35.5) when.style.background = `rgba(104,56,239,${.24 * clamp((t - 30.8) / .3)})`; });
  }
  void 0;
}
/* ---------- 6 · 35-43: the work is checked ---------- */
const KITCHEN = `<svg viewBox="0 0 360 190" preserveAspectRatio="xMidYMid slice"><rect width="360" height="190" fill="#e9e1ff"/><rect x="116" y="18" width="128" height="72" rx="8" fill="#fff"/><path d="M180 18v72M116 54h128" stroke="#cdbcff" stroke-width="5"/><rect y="118" width="360" height="14" fill="#fff"/><rect y="132" width="360" height="58" fill="#8b66ff"/><path d="M90 132v58M180 132v58M270 132v58" stroke="#7446f2" stroke-width="4"/><path d="M168 118V98a14 14 0 0 1 28 0v4" fill="none" stroke="#5126c7" stroke-width="7" stroke-linecap="round"/><rect x="288" y="84" width="34" height="34" rx="6" fill="#f0b64a"/><rect x="30" y="72" width="22" height="46" rx="6" fill="#46c596"/></svg>`;
const BATH = `<svg viewBox="0 0 360 190" preserveAspectRatio="xMidYMid slice"><rect width="360" height="190" fill="#e6f0ff"/><path d="M0 48h360M0 96h360M60 0v132M120 0v132M180 0v132M240 0v132M300 0v132" stroke="#fff" stroke-width="4"/><rect y="150" width="360" height="40" fill="#b9d2fb"/><path d="M60 92h240v26a44 44 0 0 1-44 44H104a44 44 0 0 1-44-44Z" fill="#fff"/><rect x="46" y="84" width="268" height="15" rx="7" fill="#6838ef"/><path d="M276 84V52a14 14 0 0 1 28 0" fill="none" stroke="#5126c7" stroke-width="7" stroke-linecap="round"/></svg>`;
{
  card(`${agent("quality", "Quality", "AI agent for finished cleans", `<span class="chips"><span class="chip violet big" id="u1">Checking</span><span class="chip green big" id="u2">${icon("check")}Complete</span></span>`)}<div class="lab"><span>Checklist</span><span id="u3">0 of 12</span></div><div class="barr"><i id="u4"></i></div><div class="shots"><div class="shot" id="v1">${KITCHEN}<b>Kitchen</b><span class="tk">${icon("check")}</span></div><div class="shot" id="v2"><div class="none">Photo missing</div><div class="got">${BATH}</div><b>Bathroom</b><span class="tk">${icon("check")}</span></div></div>`, 98, 690, 884, 560, 35.1, 42.6);
  set($("#u1"), { o: 1 }); to($("#u1"), 41.15, .1, { o: 0 }, "linear"); pop($("#u2"), 41.2, .55, .4); burst(840, 751, 41.28, 20, 140); set($("#u4"), { sx: 0 }); to($("#u4"), 36.2, 1.2, { sx: 1 }, "soft"); hook((t) => { if (t > 35 && t < 43.2) $("#u3").textContent = Math.round(12 * Ez.soft(clamp((t - 36.2) / 1.2))) + " of 12"; });
  enter($("#v1"), 37.3, { y: 40, dur: .7 }); enter($("#v2"), 37.5, { y: 40, dur: .7 }); pop($("#v1 .tk"), 38.0, .5, .1); set($("#v2 .got"), { o: 0, s: 1.12 }); to($("#v2 .got"), 40.75, .25, { o: 1 }, "linear"); to($("#v2 .got"), 40.75, .7, { s: 1 }, "expo"); pop($("#v2 .tk"), 41.0, .5, .1);
  status("quality", 170, FEED ? 1284 : 1290, 740, 39.05, 42.62, [[0, "Quality asks Lena", "One photo is missing", "Asked", "violet"], [40.7, "Photo received", "Ready for your OK", "Got it", "green"]]);
  portrait("quality", 35.6, 38.9);
}
/* ---------- 7 · 43-50.5: she comes back ---------- */
{
  const talk = card(`<div class="msg ag" id="r1">Hi Nora! How did the clean go?</div><div class="msg in1" id="r2">Loved it. Spotless!</div><div class="msg ag" id="r3">Would you like us every two weeks?</div><div class="msg in1" id="r4">Yes please!</div><div class="line" id="r5" style="position:absolute;left:30px;right:30px;bottom:22px;height:112px;border-radius:26px;background:#e7f5ef;padding:0 26px 0 24px"><span class="tk" style="width:66px;height:66px;font-size:38px;background:#fff">${icon("calendar-blank")}</span><div style="flex:1;position:relative;height:84px"><div class="two"><b>Every two weeks</b><i style="color:#2f6d56">Thursdays at 8 AM</i></div></div><span class="chip big" style="background:#087653;color:#fff">Regular client</span></div>`, 98, 690, 884, 562, 43.1, 50.1); set(talk, { h: 128 }); [[44.6, 236], [45.4, 344], [47.8, 452], [48.25, 598]].forEach(([t, h]) => to(talk, t, .5, { h }, "expo")); talk.style.overflow = "hidden";
  [43.55, 44.75, 45.55, 47.95].forEach((t, i) => pop($("#r" + (i + 1)), t, .55, .7)); enter($("#r5"), 48.35, { y: 50, dur: .7 }); burst(800, 1210, 48.65, 32, 240); portrait("retention", 43.5, 50.05);
}
/* ---------- 8 · 50.5-55: the owner's limits ---------- */
{
  const c = card([["sales", "Quote from your price list", "On its own", "green"], ["dispatch", "Text a job to your cleaners", "On its own", "green"], ["sales", "Discount past your limit", "Asks you first", "amber"]].map(([a, x, y, k]) => `<div class="line row4"><img src="${av(a)}"><div style="flex:1" class="lim">${x}</div><span class="chip big ${k}">${k === "amber" ? icon("hand-palm") : icon("check")}${y}</span></div>`).join(""), 80, 690, 920, 420, 50.6, 54.6); $(".row4", c).style.borderTop = 0;
  $$(".row4", c).forEach((e, i) => { enter(e, [50.95, 51.2, 52.95][i], { y: 50, dur: .7 }); pop($(".chip", e), [51.35, 51.6, 53.3][i], .5, .3); }); TEAM.forEach(([a], i) => portrait(a, 51.0 + i * .08, 54.55, CX + (i - 2) * 172, FEED ? 188 : 212, FEED ? 1330 : 1360));
}
/* ---------- 9 · 55-60: what it adds up to ---------- */
const end = add(`<div class="abs" style="left:0;right:0;top:0;text-align:center"><div class="h" style="position:absolute;left:0;right:0;top:480px;font-size:122px">${ln("One text.")}${ln("One regular client.", 1)}</div><div class="abs" id="e1" style="left:0;right:0;top:772px;font-size:41px;letter-spacing:-.025em;color:#505766">AI agents for cleaning companies</div><div class="abs h" id="e2" style="left:0;right:0;top:890px;font-size:90px">Book a call.</div><div class="abs" id="e3" style="left:0;right:0;top:1022px;font-size:47px;font-weight:620;letter-spacing:-.03em;color:#6838ef">selestial.io</div></div>`);
$$(".ln > span", end).forEach((l, i) => from(l, [55.3, 56.05][i], 1, { y: 175 }, "expo")); enter($("#e1"), 56.5, { y: 26 }); enter($("#e2"), 57.7, { y: 44 }); enter($("#e3"), 58.05, { y: 30 });
TEAM.forEach(([a, n, g], i) => { const el = add(`<div class="face abs" style="left:${48 + i * 196}px;top:${[1262, 1240, 1230, 1240, 1262][i]}px"><div class="g-${g}"></div><img src="${av(a)}"><b>${n}</b></div>`, inside), r = [-5, -2.5, 0, 2.5, 5][i]; set(el, { o: 0, y: 560, r: r * 3 }); to(el, 55.2 + i * .08, .02, { o: 1 }, "linear"); to(el, 55.2 + i * .08, 1.2, { y: 0, r }, "expo"); sweep(el, 57.3 + i * .12, "139,102,255", .2); hook((t) => { if (t > 55) el.style.translate = `0 ${(6 * Math.sin(t * 1.2 + i * 1.3)).toFixed(2)}px`; }); });

// Seconds where something crosses the frame quickly: drawn with motion blur.
window.FAST = [[2.4, 3.9], [5, 8.2], [9.7, 11.7], [13, 15], [15.8, 19.9], [20.6, 22.6], [23.3, 24.6], [25.8, 26.6], [28, 29.6], [30.1, 31.6], [34.5, 36.2], [37.2, 38.4], [38.8, 40.1], [40.7, 41.8], [42.5, 44.6], [45.5, 46], [47.9, 49.3], [50, 52.2], [52.9, 53.7], [54.5, 57.1], [57.7, 58.6]];
window.DURATION = DURATION; window.seek = (t) => TL.render(t);
window.ready = Promise.all([document.fonts.load("600 20px Inter"), ...loading]).then(() => { scenes(); return Promise.all([...document.images].map((i) => i.decode())); }).then(() => TL.render(0));
if (location.hash === "#play") ready.then(() => { const s = performance.now(); (function f() { seek(((performance.now() - s) / 1000) % DURATION); requestAnimationFrame(f); })(); });
