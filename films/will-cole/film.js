/* Will Cole's story, a 30 s retargeting ad, 1080x1920 at 60 fps. Times are seconds on a 120 BPM grid.
   The picture is Will's approved video: held on one frame for the opening, then playing in sync with his own voice, word for word.
   Two cuts share this timeline: the default opens on the approved result, and index.html?cut=words opens without any number and runs
   3 s shorter. Scene times are written for the first; X moves them for the second. Shared times are in times.py.
   Facts follow CASE_STUDY in src/lib/campaign/ai-team.ts. The disclosure (Will is a client and business partner of the founder)
   must stay readable for as long as he is speaking. Everything that has to be read sits inside SAFE: Meta's Reels ad guide asks for
   14% at the top, 35% at the bottom and 6% at each side to stay free. */
const WORDS = new URLSearchParams(location.search).get("cut") === "words", CAP = WORDS ? CAPTIONS.words : CAPTIONS.result;
const { set, E: Ez, clamp, lerp } = TL, X = WORDS ? -3 : 0, TEAM = 17.75, END = 23.75;
let Z = 0, now = 0, FRAME = "footage/0016.jpg"; // Z: how far the times being written are moved; FRAME: the picture of Will this moment needs
const to = (e, t, ...a) => TL.to(e, t + Z, ...a), from = (e, t, ...a) => TL.from(e, t + Z, ...a), val = (e, k, t) => TL.val(e, k, t + now);
const hook = (f) => { const z = Z; TL.hook((t) => { now = z; f(t - z); now = 0; }); };
const DURATION = 30 + X, W = 1080, H = 1920, CX = W / 2, SAFE = { l: 65, r: 1015, t: 271, b: 1248 };
document.body.style.cssText = `width:${W}px;height:${H}px`; document.body.classList.add("reel");
const stage = document.getElementById("stage");
const icon = (n) => `<svg class="i" viewBox="0 0 256 256">${ICONS[n]}</svg>`;
const av = (a) => `../../public/agents/${a}.webp`;
function add(html, parent = stage) {
  const t = document.createElement("template"); t.innerHTML = html.trim();
  const el = t.content.firstElementChild; parent.appendChild(el); return el;
}
const $ = (s, p = document) => p.querySelector(s);
const $$ = (s, p = document) => [...p.querySelectorAll(s)];
/** Rise in; optionally leave. */
function enter(el, t, { y = 46, x = 0, dur = 0.9, s = 1, r, ease = "expo", b = 0 } = {}) {
  const p = { o: 0, y, x, s }; if (b) p.b = b; if (r !== undefined) p.r = r;
  set(el, p); to(el, t, Math.min(0.35, dur), { o: 1 }, "linear");
  const q = { y: 0, x: 0, s: 1 }; if (b) q.b = 0; if (r !== undefined) q.r = 0;
  to(el, t, dur, q, ease); return el;
}
const pop = (el, t, dur = 0.55, s = 0.5) => { set(el, { o: 0, s }); to(el, t, 0.12, { o: 1 }, "linear"); to(el, t, dur, { s: 1 }, "pop"); return el; };
const leave = (el, t, { y = -36, x = 0, dur = 0.4 } = {}) => { to(el, t, dur, { y, x }, "in"); to(el, t + dur * 0.35, dur * 0.65, { o: 0 }, "linear"); };

/* ---------- the violet panel: one element that becomes every scene, and the window onto the map ---------- */
const paper = add(`<canvas style="left:0;top:0;width:${W}px;height:${H}px"></canvas>`);
const panel = add(`<div id="panel"><canvas width="90" height="160"></canvas><div id="photo" class="abs" style="left:0;top:0;width:0;height:0"><img src="footage/0016.jpg" style="position:absolute;width:720px;height:1280px;transform-origin:0 0"></div><div id="shade" class="abs" style="inset:0"></div><div id="dust"></div><canvas id="grain" style="width:${W}px;height:${H + 8}px"></canvas><div id="edge"></div></div>`);
{
  const g = $("#grain"), D = devicePixelRatio, [gw, gh] = [W * D, (H + 8) * D]; g.width = paper.width = gw; g.height = paper.height = gh; paper.style.height = H + 8 + "px";
  const c = g.getContext("2d"), im = c.createImageData(gw, gh); let s = 7;
  for (let i = 0; i < im.data.length; i += 4) { s = (s * 16807) % 2147483647; const v = (s / 2147483647) * 2 - 1; im.data[i] = im.data[i + 1] = im.data[i + 2] = v > 0 ? 255 : 0; im.data[i + 3] = Math.abs(v) * 10; }
  c.putImageData(im, 0, 0);
  for (let i = 3; i < im.data.length; i += 4) im.data[i] = Math.round(im.data[i] * .4);
  paper.getContext("2d").putImageData(im, 0, 0);
}
const hex = (h) => [1, 3, 5].map((i) => Math.pow(parseInt(h.slice(i, i + 2), 16) / 255, 2.2));
// Each look: colour points [x, y, colour, weight].
const LOOKS = {
  hero: [[.05, .1, "#5e33e0", 1.1], [.5, .02, "#a78cff", 1], [.98, .1, "#7a50f5", 1], [.1, .95, "#3a1a9c", 1.1], [.62, .62, "#6c40ee", 1.1], [.95, .98, "#2a1272", 1.1]],
  drive: [[.05, .05, "#5429d0", 1.2], [.5, .0, "#6a3df0", 1.1], [.98, .08, "#4a22c0", 1.2], [.05, .5, "#8b66ff", 1], [.6, .5, "#9d7dff", 1], [.98, .9, "#4320b4", 1.1]],
  sales: [[.03, .03, "#d9ccff", 1.1], [.5, .1, "#9d7dff", 1], [.98, .05, "#b49cff", 1], [.05, .7, "#7a50f5", 1], [.6, .6, "#6a3df0", 1], [.75, 1, "#2f1585", 1.2]],
  care: [[.03, .03, "#ecd2ff", 1.1], [.5, .1, "#b98aff", 1], [.98, .05, "#d3adff", 1], [.05, .7, "#8a55f5", 1], [.6, .6, "#7a45ee", 1], [.75, 1, "#3a1788", 1.2]],
  team: [[.03, .03, "#cdd6ff", 1.1], [.5, .1, "#8f93ff", 1], [.98, .05, "#a9b4ff", 1], [.05, .7, "#5f55f0", 1], [.6, .6, "#5a40ea", 1], [.75, 1, "#23157c", 1.2]],
  rules: [[.02, .05, "#23105f", 1.2], [.5, -.05, "#5a31d6", 1.1], [.98, .1, "#1d0d50", 1.2], [.05, .98, "#160a3f", 1.2], [.5, .62, "#3f1fa6", 1.1], [.98, .95, "#2a1272", 1.2]],
};
for (const k in LOOKS) LOOKS[k] = LOOKS[k].map(([x, y, c, w]) => [x, y, ...hex(c), w]);
const lookAt = [[0, "drive"], [TEAM + X, "hero", .8], [END + X, "hero", 1]];
const pc = $("canvas", panel).getContext("2d"), [MW, MH] = [90, 160], pim = pc.createImageData(MW, MH);
hook((t) => {
  let i = lookAt.length - 1; while (t < lookAt[i][0]) i--;
  const cur = LOOKS[lookAt[i][1]], prev = LOOKS[(lookAt[i - 1] ?? lookAt[i])[1]], k = Ez.soft(clamp((t - lookAt[i][0]) / (lookAt[i][2] ?? 1)));
  const via = hex("#6438ea"), hump = 0.85 * Math.sqrt(Math.max(0, Math.sin(Math.PI * k))); // blend through brand violet, never through grey
  const P = cur.map((c, n) => c.map((v, m) => { const x = lerp(prev[n][m], v, k); return m > 1 && m < 5 ? lerp(x, via[m - 2], hump) : x; }));
  P.forEach((p, n) => { p[0] += 0.075 * Math.sin(t * 0.55 + n * 1.9); p[1] += 0.075 * Math.cos(t * 0.47 + n * 2.3); });
  const d = pim.data; let q = 0;
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
    let u = x / (MW - 1), v = y / (MH - 1);
    u += 0.05 * Math.sin(v * 4.2 + t * 0.4); v += 0.05 * Math.sin(u * 3.6 + t * 0.33);
    let r = 0, g = 0, b = 0, w = 0;
    for (const p of P) { const dx = (u - p[0]) * .8, dy = v - p[1], e = p[5] / Math.pow(dx * dx + dy * dy + 0.035, 1.7); r += p[2] * e; g += p[3] * e; b += p[4] * e; w += e; }
    d[q++] = 255 * Math.pow(r / w, 1 / 2.2); d[q++] = 255 * Math.pow(g / w, 1 / 2.2); d[q++] = 255 * Math.pow(b / w, 1 / 2.2); d[q++] = 255;
  }
  pc.putImageData(pim, 0, 0);
});
const rect = (l, tp, w, h, rad) => ({ l, t: tp, w, h, rad });
const CARD = rect(40, 624, 1000, 1500, 72), LOW = rect(40, 730, 1000, 1400, 72), FULL = rect(-4, -4, W + 8, H + 8, 0);
const breath = (t, to_) => to(panel, t - .3, .34, to_, "in"); // the panel gathers itself before every change of scene
set(panel, LOW);
Z = X; breath(6, rect(72, 716, 936, 1330, 96)); to(panel, 6.04, .8, FULL, "expo");
breath(TEAM, rect(96, 760, 888, 1300, 110)); to(panel, TEAM + .04, .8, CARD, "expo");
breath(END, rect(96, 730, 888, 1300, 110)); to(panel, END + .04, .75, FULL, "expo"); Z = 0;
const panelAt = (k, t) => val(panel, k, t);
/* soft lights adrift inside the full-frame violet scenes */
{
  let n = 11; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647, box = $("#dust");
  const L = Array.from({ length: 34 }, () => { const z = rnd(), d = z > .8 ? 90 + 190 * rnd() : 4 + 12 * z; return { el: add(`<i style="position:absolute;left:0;top:0;width:${d}px;height:${d}px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,${z > .8 ? .13 : .75}) 0,rgba(255,255,255,${z > .8 ? .07 : .3}) 45%,transparent 70%)"></i>`, box), x: rnd() * W, y: rnd() * H, v: 14 + 50 * z, a: rnd() * 6.28, z }; });
  hook((t) => {
    const on = Math.max(...[[END + X + .4, 99]].map(([a, b]) => clamp((t - a) / .7) * (1 - clamp((t - b) / .4)))); box.style.opacity = on; box.style.visibility = on ? "inherit" : "hidden"; if (!on) return;
    for (const p of L) { const y = (((p.y - t * p.v) % (H + 320)) + H + 320) % (H + 320) - 160; p.el.style.transform = `translate(${(p.x + 46 * Math.sin(t * .35 + p.a)).toFixed(2)}px,${y.toFixed(2)}px)`; p.el.style.opacity = .55 + .45 * Math.sin(t * 1.3 + p.a * 3); }
  });
}
/** A band of light crosses a window once, when its job is done. */
function sweep(el, t, tint = "139,102,255", a = .2) {
  const w = add(`<div style="position:absolute;inset:0;border-radius:inherit;overflow:hidden;pointer-events:none"><div style="position:absolute;top:-30%;bottom:-30%;left:0;width:38%;background:linear-gradient(90deg,transparent,rgba(${tint},${a}),transparent)"></div></div>`, el), b = w.firstElementChild;
  set(b, { x: -400, r: 16, o: 0 }); to(b, t, .05, { o: 1 }, "linear"); to(b, t, .95, { x: 1250 }, "soft"); to(b, t + .95, .02, { o: 0 }, "linear");
}
/** Confetti from the middle of a chip. */
function burst(chip, t, colours = ["#46c596", "#8b66ff", "#f0b64a", "#6296f3"], n = 18, far = 120) {
  const box = chip.parentElement; if (getComputedStyle(box).position === "static") box.style.position = "relative"; chip.style.position = "relative"; chip.style.zIndex = 1;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (i % 3) * .21, d = far * (.55 + .45 * ((i * 7) % 5) / 4), z = 7 + ((i * 5) % 4) * 2.4;
    const p = add(`<i style="position:absolute;left:50%;top:50%;margin:${-z / 2}px;width:${z}px;height:${i % 2 ? z : z * 2}px;border-radius:${i % 2 ? "50%" : "3px"};background:${colours[i % colours.length]}"></i>`, box);
    set(p, { o: 0, x: 0, y: 0, s: .4, r: 0 }); to(p, t, .02, { o: 1 }, "linear"); to(p, t, .95, { x: Math.cos(a) * d, r: 220 * (i % 2 ? 1 : -1) }, "expo"); to(p, t, .4, { y: Math.sin(a) * d * .8, s: 1 }, "out"); to(p, t + .4, .6, { y: Math.sin(a) * d * .8 + 46, s: .3 }, "in"); to(p, t + .7, .3, { o: 0 }, "linear");
  }
}
/* ---------- the logo in the corner, then on the end card ---------- */
// The ink lockup sits behind the panel and the white one is clipped to it, so the colour is right wherever the edge is.
const lockup = (mark, word, parent) => add(`<div class="abs" style="left:0;top:0;transform-origin:0 0"><svg width="354.47" height="116" viewBox="0 0 354.47 116" style="overflow:visible;display:block"><path transform="translate(8 8)" fill="${mark}" d="${LOGO.mark}"/><path fill="${word}" d="${LOGO.word}"/></svg></div>`, parent);
const inkL = lockup("#5e30e0", "#211a35", stage); stage.insertBefore(inkL, panel);
const whiteBox = add(`<div class="layer"></div>`), whiteL = lockup("#fff", "#fff", whiteBox);
hook((t) => { const q = (k) => val(panel, k, t), l = q("l"), a = q("t"); whiteBox.style.clipPath = `inset(${a}px ${W - l - q("w")}px ${H - a - q("h")}px ${l}px round ${q("rad")}px)`; });
[inkL, whiteL].forEach((e) => {
  set(e, { x: 860, y: 269, s: .43, o: 1 }); 
  to(e, END + X - .1, .85, { x: CX - 177 * 1.16, y: 276, s: 1.16 }, "glide");
});
/* ---------- headlines ---------- */
const ln = (a, g) => `<span class="ln"><span${g ? ' class="grad"' : ""}>${a}</span></span>`;
/** white: for the violet; otherwise ink, for paper. still: already in place at t0. */
function head(t0, t1, { eyebrow, lines, size, who, top = SAFE.t, white, still, centre, at = [.12, .25, .38], gap = 22 }) {
  const el = add(`<div class="abs" style="left:${centre ? 0 : 66}px;${centre ? "right:0;text-align:center;" : ""}top:${top}px">${eyebrow ? `<div class="eyebrow"${white ? ' style="color:#fff"' : ""}>${who ? `<img src="${av(who)}" style="width:52px;height:52px;border-radius:50%">` : `<span class="tile"></span>`}<span>${eyebrow}</span></div>` : ""}<div class="h${white ? " white" : ""}" style="font-size:${size}px;margin-top:${gap}px">${lines}</div></div>`);
  if (eyebrow && !still) { const [ti, et] = $(".eyebrow", el).children; pop(ti, t0, .6, .1); enter(et, t0 + .08, { x: -26, y: 0, dur: .7 }); }
  set(el, { o: 1 });
  if (!still) $$(".ln > span", el).forEach((l, i) => from(l, t0 + at[i], .95, { y: size * 1.25 }, "expo"));
  if (t1) leave(el, t1, { y: -44, dur: .34 });
  return el;
}

/** A slow breath, so a held shot is never frozen. */
const breathe = (el, a, b, ph = 0, k = 1) => hook((t) => { if (t >= a && t <= b) el.style.translate = `${(3 * k * Math.sin(t * .8 + ph)).toFixed(3)}px ${(5 * k * Math.sin(t * 1.05 + ph * 1.4)).toFixed(3)}px`; });
const chip = (tone, words, ic, size = 27) => `<span class="chip ${tone}" style="font-size:${size}px;padding:${size * .4}px ${size * .72}px;border-radius:${size * .66}px;gap:${size * .35}px">${ic ? icon(ic) : ""}${words}</span>`;

Z = X;
/* ---------- Will: his own video, held on one frame until he speaks ---------- */
/** The second of his video that is on screen at t. */
const source = (t) => (t < 6 ? .55 : t < 9.42 ? .55 + t - 6 : Math.min(10.72 + t - 9.42, 19));
{
  const img = $("#photo img"), shade = $("#shade"), FACE = [408, 304]; // where his face is in the 720x1280 frame
  const cam = add("<i></i>"); set(cam, { o: 1, x: 600, y: 976, s: 1.57 }); cam.style.display = "none";
  to(cam, -X, 6 + X, { s: 1.49 }, "linear"); to(cam, 6.04, .9, { x: 640, y: 484, s: 1.62 }, "expo"); to(cam, 7, 2.4, { s: 1.66 }, "linear");
  to(cam, 9.42, .001, { x: 628, y: 520, s: 1.84 }, "linear"); to(cam, 9.43, 8.3, { s: 1.94, y: 532 }, "linear"); // closer for what he says about Selestial
  hook((t) => {
    const on = t < 17.8; img.style.visibility = shade.style.visibility = on ? "inherit" : "hidden"; if (!on) return;
    const s = val(cam, "s", t), x = val(cam, "x", t) - FACE[0] * s - panelAt("l", t), y = val(cam, "y", t) - FACE[1] * s - panelAt("t", t);
    img.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px) scale(${s.toFixed(4)})`; img.style.opacity = shade.style.opacity = 1 - clamp((t - 17.45) / .3);
    const k = clamp((t - 6) / .5), top = -panelAt("t", t); // only the words get a darker ground; he stays as filmed
    shade.style.background = `linear-gradient(180deg,rgba(24,8,80,${.05 + .2 * k}) ${top}px,rgba(24,8,80,0) ${top + 340}px,rgba(44,18,136,0) ${top + lerp(1240, 760, k)}px,rgba(36,14,118,${lerp(.3, .66, k)}) ${top + lerp(1500, 960, k)}px,rgba(36,14,118,${lerp(.4, .66, k)}) ${top + lerp(1600, 1260, k)}px,rgba(60,28,168,${lerp(.7, .5, k)}) ${top + 1900}px)`;
    FRAME = `footage/${String(Math.floor(source(t) * 30 + 1e-4)).padStart(4, "0")}.jpg`;
  });
}
const pill = (words, y, size = 29) => add(`<div class="abs" style="left:0;right:0;top:${y}px;display:flex;justify-content:center;z-index:6"><span style="font-size:${size}px;line-height:1.28;font-weight:560;letter-spacing:-.015em;color:#fff;background:rgba(22,12,62,.8);padding:10px 24px 12px;border-radius:20px;text-align:center">${words}</span></div>`);

Z = 0;
/* ---------- 1 · the result, or the invitation ---------- */
if (WORDS) head(0, 2.62, { eyebrow: "Will Cole · Cleaning company owner", lines: ln("Don’t take our") + ln("word for it.") + ln("Take Will’s.", 1), size: 122, gap: 14, still: true });
else {
  const h = add(`<div class="abs" style="left:66px;top:${SAFE.t}px"><div class="eyebrow"><span class="tile"></span><span>Will Cole’s cleaning company</span></div><div class="h grad" id="big" style="font-size:252px;line-height:1.06;letter-spacing:-.065em;margin:2px 0 0;padding-right:20px;font-variant-numeric:tabular-nums">$16K</div><div class="h" style="font-size:60px;letter-spacing:-.045em;font-weight:680;line-height:1.16">in new monthly recurring revenue<br>in 42 days, using Selestial</div></div>`);
  set(h, { o: 1 }); leave(h, 5.62, { y: -44, dur: .34 });
  $("#big").style.transformOrigin = "0 70%"; set($("#big"), { s: 1 }); to($("#big"), .12, .14, { s: 1.07 }, "out"); to($("#big"), .26, .6, { s: 1 }, "pop"); // the true figure from the first frame: it may become the thumbnail
  const p = pill("One company’s result. Not typical or guaranteed.", 1188, 33); set(p, { o: 1 }); leave(p, 5.62, { y: 0, dur: .3 });
}

Z = X;
/* ---------- 2 · Will's own words ---------- */
{
  const id = add(`<div class="abs" style="left:66px;top:838px;color:#fff;z-index:4;text-shadow:0 2px 18px rgba(20,4,84,.55)"><b style="display:block;font-size:42px;font-weight:700;letter-spacing:-.04em">Will Cole</b><span style="font-size:31px;letter-spacing:-.02em;color:rgba(255,255,255,.92)">Owner, Mean Cleaning &amp; Restoration</span></div>`);
  enter(id, 6.25, { y: 40, dur: .8 }); leave(id, 17.35, { y: 0, dur: .25 });
  const d = pill("Will is a client and business partner of Selestial’s founder.", 1180, 31); enter(d, 6.3, { y: 16, dur: .5 }); leave(d, 17.35, { y: 0, dur: .25 });
}
Z = X + .75; // the last two scenes were timed for 17 and 23
/* ---------- 3 · what Selestial is ---------- */
head(16.94, 22.62, { eyebrow: "Meet Selestial", lines: ln("An AI team for") + ln("cleaning companies.", 1), size: 108, gap: 14, at: [.05, .2] });
[["sales", "Quote from your price list"], ["dispatch", "Find cover for a call-out"], ["customer-care", "Answer a client’s question"], ["recruiter", "Book an interview"]].forEach(([id, w], i) => {
  const el = add(`<div class="win abs" style="left:75px;top:${662 + i * 124}px;width:930px;height:110px;display:flex;align-items:center;gap:22px;padding:0 28px;border-radius:32px"><img src="${av(id)}" style="width:80px;height:80px;border-radius:50%"><b style="font-size:36px;font-weight:620;letter-spacing:-.035em;white-space:nowrap">${w}</b><span class="chips">${chip("amber", "Asks you first", "hand-palm", 26)}${chip("green", "On its own", "check", 26)}</span></div>`), a = 17.3 + i * .22, [ask, own] = $$(".chip", el);
  set(el, { persp: 1600, o: 0, y: 300, rx: -40 }); to(el, a, .12, { o: 1 }, "linear"); to(el, a, .9, { y: 0, rx: 0 }, "expo"); pop(ask, a + .45, .5, .3); set(own, { o: 0 });
  if (i < 2) { const f = 20.95 + i * .5; to(ask, f, .1, { o: 0 }, "linear"); pop(own, f + .04, .55, .3); sweep(el, f + .1, "70,197,150", .3); burst(own, f + .1, undefined, 16, 130); } // you choose, one action at a time
  to(el, 22.55 + i * .03, .4, { y: 1400, r: i % 2 ? 5 : -5 }, "in"); to(el, 22.98, .01, { o: 0 }, "linear"); breathe(el, 17, 23, i * .6, .6);
});

/* ---------- 4 · the question, and the call ---------- */
{
  const q = add(`<div class="h white abs" style="left:0;right:0;top:456px;text-align:center;font-size:136px">${ln("What would you") + ln("hand off first?")}</div>`); set(q, { o: 1 }); $$(".ln > span", q).forEach((l, i) => from(l, 23.12 + i * .13, 1.0, { y: 190 }, "expo"));
  const c = add(`<div class="abs" style="left:0;right:0;top:812px;text-align:center;color:#fff"><b style="display:block;font-size:86px;font-weight:720;letter-spacing:-.05em;line-height:1.1">Book a call.</b><span style="display:block;font-size:50px;font-weight:540;letter-spacing:-.035em;margin-top:10px">We’ll map out your AI team.</span><span style="display:block;font-size:42px;font-weight:560;letter-spacing:-.03em;margin-top:26px;color:rgba(255,255,255,.82)">selestial.io</span></div>`), [a, b, u] = c.children; pop(a, 25.55, .7, .7); enter(b, 26.25, { y: 26, dur: .8 }); enter(u, 27.0, { y: 20, dur: .8 });
  const role = (id, n, sub, ch, words, tone) => add(`<div class="role abs"><div class="hd g-${tone}"></div><div class="bd"><h3>${n}</h3><div class="t2">${sub}</div><span class="chip violet">${ch}</span><p>${words}</p></div><div class="tl"><img src="${av(id)}"></div></div>`);
  [["dispatch", "Dispatch", "Operations · your schedule", "Call-outs", "Offers open visits to your cleaners in your order.", "amber"], ["sales", "Sales", "Growth · your inquiries", "Quotes", "Answers inquiries and quotes from the prices you publish.", "violet"],
    ["customer-care", "Care", "Operations · your clients", "Client texts", "Answers clients from their visits, plans and invoices.", "blue"], ["recruiter", "Recruiter", "Team · your hiring", "Hiring", "Screens applicants and books interviews into your open times.", "green"]].forEach((d, i) => {
    const e = role(...d), ey = [1300, 1262, 1262, 1300][i]; e.style.left = CX + (i - 1.5) * 206 - 200 + "px"; e.style.top = ey + "px";
    set(e, { o: 1, y: 900, r: [-16, -7, 7, 16][i] }); to(e, 23.2 + i * .1, 1.2, { y: 0, r: [-9, -3, 3, 9][i] }, "expo"); sweep(e, 25.2 + i * .14, "255,255,255", .5); 
    hook((t) => { if (t > 23) e.style.top = ey + 8 * Math.sin((t - 24) * 1.1 + i * 1.3) * clamp((t - 24.5) / 2) + "px"; });
  });
}

Z = 0;
/* Captions: most people watch with the sound off. Words light up as they are spoken; lines already set as headlines are skipped. */
CAP.forEach((c) => {
  const el = add(`<div class="abs" style="left:0;right:0;top:${c.will ? 940 : 1168}px;display:flex;justify-content:${c.will ? "flex-start" : "center"}"><div class="${c.will ? "say" : "cap"}">${c.words.map((w) => `<span>${w[0]}</span>`).join(" ")}</div></div>`), w = $$("span", el); el.style.zIndex = 6;
  set(el, { o: 0, y: 26, s: .94 }); to(el, c.a, .12, { o: 1 }, "linear"); to(el, c.a, .4, { y: 0, s: 1 }, "expo"); to(el, c.b - .06, .06, { o: 0 }, "linear");
  hook((t) => { if (t >= c.a - .1 && t <= c.b + .2) w.forEach((e, i) => { const k = clamp((t - c.words[i][1] + .05) / .1); e.style.opacity = lerp(.45, 1, k); }); });
});
window.DURATION = DURATION;
const will = $("#photo img");
/** Draws one moment. Wait for it: the frame of Will has to be decoded before a picture is taken. */
window.seek = async (t) => { TL.render(t); if (!will.src.endsWith(FRAME)) { will.src = FRAME; await will.decode(); } };
window.ready = Promise.all([document.fonts.load("600 20px Inter"), ...[...document.images].map((i) => i.decode())]).then(() => seek(0));
if (location.hash === "#play") ready.then(() => { const s = performance.now(); (function f() { seek(((performance.now() - s) / 1000) % DURATION); requestAnimationFrame(f); })(); });
