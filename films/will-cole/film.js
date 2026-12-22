/* Will Cole's story, a 30 s retargeting ad, 1080x1920 at 60 fps. Times are seconds on a 120 BPM grid.
   The picture is one frame of Will's approved video, and the quote is Will's own recording, word for word. Two cuts share this
   timeline: the default opens on the approved result, and index.html?cut=words opens without any number.
   Facts follow CASE_STUDY in src/lib/campaign/ai-team.ts. The disclosure (Will is a client and business partner of the founder)
   must stay readable for as long as Will is speaking. Everything that has to be read sits inside SAFE, clear of Facebook's interface. */
const WORDS = new URLSearchParams(location.search).get("cut") === "words", CAP = WORDS ? CAPTIONS.words : CAPTIONS.result;
const { set, to, from, hook, val, E: Ez, clamp, lerp } = TL;
const DURATION = 30, W = 1080, H = 1920, CX = W / 2, SAFE = { l: 65, r: 1015, t: 268, b: 1248 };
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
const panel = add(`<div id="panel"><canvas width="90" height="160"></canvas><div id="photo" class="abs" style="left:0;top:0;width:0;height:0"><img src="will.jpg" style="position:absolute;width:720px;height:1280px;transform-origin:0 0"></div><div id="shade" class="abs" style="inset:0"></div><div id="dust"></div><canvas id="grain" style="width:${W}px;height:${H + 8}px"></canvas><div id="edge"></div></div>`);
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
const lookAt = [[0, "drive"], [17, "hero", .8], [23, "hero", 1]];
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
breath(6, rect(72, 716, 936, 1330, 96)); to(panel, 6.04, .8, FULL, "expo");
breath(17, rect(96, 760, 888, 1300, 110)); to(panel, 17.04, .8, CARD, "expo");
breath(23, rect(96, 730, 888, 1300, 110)); to(panel, 23.04, .75, FULL, "expo");
/* soft lights adrift inside the full-frame violet scenes */
{
  let n = 11; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647, box = $("#dust");
  const L = Array.from({ length: 34 }, () => { const z = rnd(), d = z > .8 ? 90 + 190 * rnd() : 4 + 12 * z; return { el: add(`<i style="position:absolute;left:0;top:0;width:${d}px;height:${d}px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,${z > .8 ? .13 : .75}) 0,rgba(255,255,255,${z > .8 ? .07 : .3}) 45%,transparent 70%)"></i>`, box), x: rnd() * W, y: rnd() * H, v: 14 + 50 * z, a: rnd() * 6.28, z }; });
  hook((t) => {
    const on = Math.max(...[[23.4, 99]].map(([a, b]) => clamp((t - a) / .7) * (1 - clamp((t - b) / .4)))); box.style.opacity = on; box.style.visibility = on ? "inherit" : "hidden"; if (!on) return;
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
  set(e, { x: 864, y: 266, s: .43, o: 1 }); 
  to(e, 22.9, .85, { x: CX - 177 * 1.16, y: 276, s: 1.16 }, "glide");
});
/* ---------- headlines ---------- */
const ln = (a, g) => `<span class="ln"><span${g ? ' class="grad"' : ""}>${a}</span></span>`;
/** white: for the violet; otherwise ink, for paper. still: already in place at t0. */
function head(t0, t1, { eyebrow, lines, size, who, top = SAFE.t, white, still, centre, at = [.12, .25, .38], gap = 22 }) {
  const el = add(`<div class="abs" style="left:${centre ? 0 : 64}px;${centre ? "right:0;text-align:center;" : ""}top:${top}px">${eyebrow ? `<div class="eyebrow"${white ? ' style="color:#fff"' : ""}>${who ? `<img src="${av(who)}" style="width:52px;height:52px;border-radius:50%">` : `<span class="tile"></span>`}<span>${eyebrow}</span></div>` : ""}<div class="h${white ? " white" : ""}" style="font-size:${size}px;margin-top:${gap}px">${lines}</div></div>`);
  if (eyebrow && !still) { const [ti, et] = $(".eyebrow", el).children; pop(ti, t0, .6, .1); enter(et, t0 + .08, { x: -26, y: 0, dur: .7 }); }
  set(el, { o: 1 });
  if (!still) $$(".ln > span", el).forEach((l, i) => from(l, t0 + at[i], .95, { y: size * 1.25 }, "expo"));
  if (t1) leave(el, t1, { y: -44, dur: .34 });
  return el;
}

/** A slow breath, so a held shot is never frozen. */
const breathe = (el, a, b, ph = 0, k = 1) => hook((t) => { if (t >= a && t <= b) el.style.translate = `${(3 * k * Math.sin(t * .8 + ph)).toFixed(3)}px ${(5 * k * Math.sin(t * 1.05 + ph * 1.4)).toFixed(3)}px`; });
const chip = (tone, words, ic, size = 27) => `<span class="chip ${tone}" style="font-size:${size}px;padding:${size * .4}px ${size * .72}px;border-radius:${size * .66}px;gap:${size * .35}px">${ic ? icon(ic) : ""}${words}</span>`;

/* ---------- Will: one still, moved like a camera shot ---------- */
{
  const img = $("#photo img"), shade = $("#shade"), FACE = [428, 318]; // where the face is in the 720x1280 frame
  const cam = add("<i></i>"); set(cam, { o: 1, x: 612, y: 984, s: 1.57 }); cam.style.display = "none";
  to(cam, 0, 6, { s: 1.47 }, "linear"); to(cam, 6.04, .9, { x: 648, y: 474, s: 1.62 }, "expo"); to(cam, 7.2, 9.8, { s: 1.74, y: 486 }, "soft");
  hook((t) => {
    const on = t < 17.05; img.style.visibility = shade.style.visibility = on ? "inherit" : "hidden"; if (!on) return;
    const s = val(cam, "s", t), x = val(cam, "x", t) - FACE[0] * s - val(panel, "l", t), y = val(cam, "y", t) - FACE[1] * s - val(panel, "t", t);
    img.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px) scale(${s.toFixed(4)})`; img.style.opacity = shade.style.opacity = 1 - clamp((t - 16.7) / .3);
    const k = clamp((t - 6) / .5), top = -val(panel, "t", t); // the words need a dark ground; the face stays as filmed
    shade.style.background = `linear-gradient(180deg,rgba(30,12,96,${.1 + .28 * k}) ${top}px,rgba(30,12,96,0) ${top + 330 + 400 * (1 - k)}px,rgba(52,22,150,0) ${top + lerp(1240, 590, k)}px,rgba(44,18,136,${lerp(.3, .86, k)}) ${top + lerp(1500, 850, k)}px,rgba(44,18,136,${lerp(.4, .84, k)}) ${top + lerp(1600, 1260, k)}px,rgba(60,28,168,${lerp(.7, .62, k)}) ${top + 1900}px)`;
  });
}
const pill = (words, y, size = 29) => add(`<div class="abs" style="left:0;right:0;top:${y}px;display:flex;justify-content:center;z-index:6"><span style="font-size:${size}px;line-height:1.28;font-weight:560;letter-spacing:-.015em;color:#fff;background:rgba(22,12,62,.8);padding:10px 24px 12px;border-radius:20px;text-align:center">${words}</span></div>`);

/* ---------- 1 · 0–6 s: the result, or the invitation ---------- */
if (WORDS) head(0, 5.62, { eyebrow: "Will Cole · Cleaning company owner", lines: ln("Don’t take our") + ln("word for it.") + ln("Take Will’s.", 1), size: 122, gap: 14, still: true });
else {
  const h = add(`<div class="abs" style="left:64px;top:${SAFE.t}px"><div class="eyebrow"><span class="tile"></span><span>Will Cole’s cleaning company</span></div><div class="h grad" id="big" style="font-size:252px;line-height:1.06;letter-spacing:-.065em;margin:2px 0 0 -10px;padding-right:20px;font-variant-numeric:tabular-nums">$16K</div><div class="h" style="font-size:60px;letter-spacing:-.045em;font-weight:680;line-height:1.16">in new monthly recurring revenue<br>in 42 days, using Selestial</div></div>`);
  set(h, { o: 1 }); leave(h, 5.62, { y: -44, dur: .34 });
  $("#big").style.transformOrigin = "0 70%"; set($("#big"), { s: 1 }); to($("#big"), .12, .14, { s: 1.07 }, "out"); to($("#big"), .26, .6, { s: 1 }, "pop"); // the true figure from the first frame: it may become the thumbnail
  const p = pill("One company’s result. Not typical or guaranteed.", 1188, 33); set(p, { o: 1 }); leave(p, 5.62, { y: 0, dur: .3 });
}

/* ---------- 2 · 6–17 s: Will's own words ---------- */
{
  const id = add(`<div class="abs" style="left:65px;top:716px;width:950px;display:flex;align-items:center;gap:24px;color:#fff;z-index:4"><div><b style="display:block;font-size:46px;font-weight:700;letter-spacing:-.04em">Will Cole</b><span style="font-size:32px;letter-spacing:-.02em;color:rgba(255,255,255,.88)">Owner, Mean Cleaning &amp; Restoration</span></div><div id="wave" style="margin-left:auto;display:flex;align-items:center;gap:7px;height:84px"></div></div>`);
  enter(id, 6.25, { y: 40, dur: .8 }); leave(id, 16.6, { y: 0, dur: .3 });
  const bars = Array.from({ length: 21 }, () => add(`<i style="width:7px;border-radius:4px;background:#fff"></i>`, $("#wave")));
  hook((t) => { if (t > 6 && t < 17) bars.forEach((b, i) => { const e = CAPTIONS.level[Math.round((t - Math.abs(i - 10) * .028) * 60)] || 0; b.style.height = 8 + 76 * e * (.45 + .55 * Math.abs(Math.sin(i * 2.4 + t * 5))) + "px"; b.style.opacity = .55 + .45 * e; }); });
  CAPTIONS.will.forEach((c) => {
    const el = add(`<div class="abs" style="left:65px;top:846px;width:950px;z-index:4;font-size:62px;font-weight:660;line-height:1.17;letter-spacing:-.038em;text-wrap:balance;color:#fff">${c.words.map((w) => `<span>${w[0]}</span>`).join(" ")}</div>`), w = $$("span", el);
    enter(el, c.a, { y: 36, dur: .7 }); leave(el, c.b, { y: -20, dur: .3 });
    hook((t) => { if (t > c.a - .1 && t < c.b + .4) w.forEach((e, i) => { e.style.opacity = lerp(.4, 1, clamp((t - c.words[i][1] + .05) / .12)); }); });
  });
  const d = pill("Will is a client and business partner of Selestial’s founder.", 1190, 31); enter(d, 6.3, { y: 16, dur: .5 }); leave(d, 16.6, { y: 0, dur: .3 });
}

/* ---------- 3 · 17–23 s: what Selestial is ---------- */
head(16.94, 22.62, { eyebrow: "Meet Selestial", lines: ln("An AI team for") + ln("cleaning companies.", 1), size: 108, gap: 14, at: [.05, .2] });
[["sales", "Quote from your price list"], ["dispatch", "Find cover for a call-out"], ["customer-care", "Answer a client’s question"], ["recruiter", "Book an interview"]].forEach(([id, w], i) => {
  const el = add(`<div class="win abs" style="left:75px;top:${662 + i * 124}px;width:930px;height:110px;display:flex;align-items:center;gap:22px;padding:0 28px;border-radius:32px"><img src="${av(id)}" style="width:80px;height:80px;border-radius:50%"><b style="font-size:36px;font-weight:620;letter-spacing:-.035em;white-space:nowrap">${w}</b><span class="chips">${chip("amber", "Asks you first", "hand-palm", 26)}${chip("green", "On its own", "check", 26)}</span></div>`), a = 17.3 + i * .22, [ask, own] = $$(".chip", el);
  set(el, { persp: 1600, o: 0, y: 300, rx: -40 }); to(el, a, .12, { o: 1 }, "linear"); to(el, a, .9, { y: 0, rx: 0 }, "expo"); pop(ask, a + .45, .5, .3); set(own, { o: 0 });
  if (i < 2) { const f = 20.95 + i * .5; to(ask, f, .1, { o: 0 }, "linear"); pop(own, f + .04, .55, .3); sweep(el, f + .1, "70,197,150", .3); burst(own, f + .1, undefined, 16, 130); } // you choose, one action at a time
  to(el, 22.55 + i * .03, .4, { y: 1400, r: i % 2 ? 5 : -5 }, "in"); to(el, 22.98, .01, { o: 0 }, "linear"); breathe(el, 17, 23, i * .6, .6);
});

/* ---------- 4 · 23–30 s: the question, and the call ---------- */
{
  const q = add(`<div class="h white abs" style="left:0;right:0;top:456px;text-align:center;font-size:136px">${ln("What would you") + ln("hand off first?")}</div>`); set(q, { o: 1 }); $$(".ln > span", q).forEach((l, i) => from(l, 23.12 + i * .13, 1.0, { y: 190 }, "expo"));
  const c = add(`<div class="abs" style="left:0;right:0;top:812px;text-align:center;color:#fff"><b style="display:block;font-size:86px;font-weight:720;letter-spacing:-.05em;line-height:1.1">Book a call.</b><span style="display:block;font-size:50px;font-weight:540;letter-spacing:-.035em;margin-top:10px">We’ll map out your AI team.</span><span style="display:block;font-size:42px;font-weight:560;letter-spacing:-.03em;margin-top:26px;color:rgba(255,255,255,.82)">selestial.io</span></div>`), [a, b, u] = c.children; pop(a, 26, .7, .7); enter(b, 26.7, { y: 26, dur: .8 }); enter(u, 27.6, { y: 20, dur: .8 });
  const role = (id, n, sub, ch, words, tone) => add(`<div class="role abs"><div class="hd g-${tone}"></div><div class="bd"><h3>${n}</h3><div class="t2">${sub}</div><span class="chip violet">${ch}</span><p>${words}</p></div><div class="tl"><img src="${av(id)}"></div></div>`);
  [["dispatch", "Dispatch", "Operations · your schedule", "Call-outs", "Offers open visits to your cleaners in your order.", "amber"], ["sales", "Sales", "Growth · your inquiries", "Quotes", "Answers inquiries and quotes from the prices you publish.", "violet"],
    ["customer-care", "Care", "Operations · your clients", "Client texts", "Answers clients from their visits, plans and invoices.", "blue"], ["recruiter", "Recruiter", "Team · your hiring", "Hiring", "Screens applicants and books interviews into your open times.", "green"]].forEach((d, i) => {
    const e = role(...d), ey = [1300, 1262, 1262, 1300][i]; e.style.left = CX + (i - 1.5) * 206 - 200 + "px"; e.style.top = ey + "px";
    set(e, { o: 1, y: 900, r: [-16, -7, 7, 16][i] }); to(e, 23.2 + i * .1, 1.2, { y: 0, r: [-9, -3, 3, 9][i] }, "expo"); sweep(e, 25.2 + i * .14, "255,255,255", .5); sweep(e, 28.4 + i * .14, "255,255,255", .5);
    hook((t) => { if (t > 23) e.style.top = ey + 8 * Math.sin((t - 24) * 1.1 + i * 1.3) * clamp((t - 24.5) / 2) + "px"; });
  });
}

/* Captions: most people watch with the sound off. Words light up as they are spoken; lines already set as headlines are skipped. */
CAP.forEach((c) => {
  const el = add(`<div class="abs" style="left:0;right:0;top:1168px;display:flex;justify-content:center"><div class="cap">${c.words.map((w) => `<span>${w[0]}</span>`).join(" ")}</div></div>`), w = $$("span", el); el.style.zIndex = 6;
  set(el, { o: 0, y: 26, s: .94 }); to(el, c.a, .12, { o: 1 }, "linear"); to(el, c.a, .4, { y: 0, s: 1 }, "expo"); to(el, c.b - .06, .06, { o: 0 }, "linear");
  hook((t) => { if (t >= c.a - .1 && t <= c.b + .2) w.forEach((e, i) => { const k = clamp((t - c.words[i][1] + .05) / .1); e.style.opacity = lerp(.45, 1, k); }); });
});
window.DURATION = DURATION;
window.seek = (t) => TL.render(t);
window.ready = Promise.all([document.fonts.load("600 20px Inter"), ...[...document.images].map((i) => i.decode())]).then(() => TL.render(0));
if (location.hash === "#play") ready.then(() => { const s = performance.now(); (function f() { seek(((performance.now() - s) / 1000) % DURATION); requestAnimationFrame(f); })(); });
