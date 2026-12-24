/* "Keep driving", 30 s, 1080x1920 at 60 fps. Times are seconds on a 120 BPM grid (a bar is 2 s). The look, the cards and the
   timeline engine come from the Selestial intro film; world.js draws the road.
   Facts and fictional records follow src/lib/marketing (scenarios.ts, content.ts). */
const { set, to, from, hook, val, E: Ez, clamp, lerp } = TL;
const DURATION = 30, W = 1080, H = 1920, CX = W / 2;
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
/** Put a window at l,t in frame pixels, z times its size. */
const vp = (el, l, t, z = 1) => { Object.assign(el.style, { zoom: z, left: l / z + "px", top: t / z + "px" }); return el; };
/** Rise in; optionally leave. */
function enter(el, t, { y = 46, x = 0, dur = 0.9, s = 1, r, ease = "expo", b = 0 } = {}) {
  const p = { o: 0, y, x, s }; if (b) p.b = b; if (r !== undefined) p.r = r;
  set(el, p); to(el, t, Math.min(0.35, dur), { o: 1 }, "linear");
  const q = { y: 0, x: 0, s: 1 }; if (b) q.b = 0; if (r !== undefined) q.r = 0;
  to(el, t, dur, q, ease); return el;
}
const pop = (el, t, dur = 0.55, s = 0.5) => { set(el, { o: 0, s }); to(el, t, 0.12, { o: 1 }, "linear"); to(el, t, dur, { s: 1 }, "pop"); return el; };
const leave = (el, t, { y = -36, x = 0, dur = 0.4 } = {}) => { to(el, t, dur, { y, x }, "in"); to(el, t + dur * 0.35, dur * 0.65, { o: 0 }, "linear"); };

/* ---------- the violet panel: one element that becomes every scene, and the window onto the road ---------- */
const paper = add(`<canvas style="left:0;top:0;width:${W}px;height:${H}px"></canvas>`);
const panel = add(`<div id="panel"><canvas width="90" height="160"></canvas><canvas id="road" width="${W}" height="${H}" style="inset:auto;width:${W}px;height:${H}px"></canvas><div id="dust"></div><canvas id="grain" style="width:${W}px;height:${H + 8}px"></canvas><div id="edge"></div></div>`);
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
  rules: [[.02, .05, "#23105f", 1.2], [.5, -.05, "#5a31d6", 1.1], [.98, .1, "#1d0d50", 1.2], [.05, .98, "#160a3f", 1.2], [.5, .62, "#3f1fa6", 1.1], [.98, .95, "#2a1272", 1.2]],
};
for (const k in LOOKS) LOOKS[k] = LOOKS[k].map(([x, y, c, w]) => [x, y, ...hex(c), w]);
const lookAt = [[0, "drive"], [6, "sales", .8], [14, "rules", .9], [18, "drive", .8], [24, "hero", 1]];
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
const CARD = rect(40, 604, 1000, 1500, 72), FULL = rect(-4, -4, W + 8, H + 8, 0);
const squeeze = (t) => to(panel, t - .3, .34, rect(96, 700, 888, 1300, 110), "in");
set(panel, CARD);
to(panel, 2.62, .36, rect(76, 668, 928, 1380, 96), "in"); to(panel, 2.98, .75, FULL, "expo"); // a breath in, then the road fills the frame
to(panel, 5.62, .4, rect(96, 700, 888, 1300, 110), "in"); to(panel, 6.02, 1.0, CARD, "glide");
squeeze(14); to(panel, 14.04, .9, FULL, "glide");
to(panel, 17.62, .42, rect(96, 700, 888, 1300, 110), "in"); to(panel, 18.04, 1.0, CARD, "glide");
squeeze(24); to(panel, 24.04, .9, FULL, "glide");

/* soft lights adrift inside the full-frame violet scenes */
{
  let n = 11; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647, box = $("#dust");
  const L = Array.from({ length: 34 }, () => { const z = rnd(), d = z > .8 ? 90 + 190 * rnd() : 4 + 12 * z; return { el: add(`<i style="position:absolute;left:0;top:0;width:${d}px;height:${d}px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,${z > .8 ? .13 : .75}) 0,rgba(255,255,255,${z > .8 ? .07 : .3}) 45%,transparent 70%)"></i>`, box), x: rnd() * W, y: rnd() * H, v: 14 + 50 * z, a: rnd() * 6.28, z }; });
  hook((t) => {
    const on = Math.max(clamp((t - 14.4) / .6) * (1 - clamp((t - 17.5) / .4)), clamp((t - 24.4) / .8)); box.style.opacity = on; box.style.visibility = on ? "inherit" : "hidden"; if (!on) return;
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
  const box = chip.parentElement; box.style.position = box.style.position || "relative"; chip.style.position = "relative"; chip.style.zIndex = 1;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (i % 3) * .21, d = far * (.55 + .45 * ((i * 7) % 5) / 4), z = 7 + ((i * 5) % 4) * 2.4;
    const p = add(`<i style="position:absolute;left:50%;top:50%;margin:${-z / 2}px;width:${z}px;height:${i % 2 ? z : z * 2}px;border-radius:${i % 2 ? "50%" : "3px"};background:${colours[i % colours.length]}"></i>`, box);
    set(p, { o: 0, x: 0, y: 0, s: .4, r: 0 }); to(p, t, .02, { o: 1 }, "linear"); to(p, t, .95, { x: Math.cos(a) * d, r: 220 * (i % 2 ? 1 : -1) }, "expo"); to(p, t, .4, { y: Math.sin(a) * d * .8, s: 1 }, "out"); to(p, t + .4, .6, { y: Math.sin(a) * d * .8 + 46, s: .3 }, "in"); to(p, t + .7, .3, { o: 0 }, "linear");
  }
}
/** Swing a window up out of depth, then let it keep turning a little so held shots have parallax. */
const tilt = (el, t, end, { rx = 26, ry = -7, rest = 2.2 } = {}) => { set(el, { persp: 2000, rx, ry }); to(el, t, 1.25, { rx: 0, ry: -rest }, "expo"); to(el, t + 1.25, end - t - 1.25, { ry: rest }, "soft"); };

/* ---------- the logo in the corner, then on the end card ---------- */
// The ink lockup sits behind the panel and the white one is clipped to it, so the colour is right wherever the edge is.
const lockup = (mark, word, parent) => add(`<div class="abs" style="left:0;top:0;transform-origin:0 0"><svg width="354.47" height="116" viewBox="0 0 354.47 116" style="overflow:visible;display:block"><path transform="translate(8 8)" fill="${mark}" d="${LOGO.mark}"/><path fill="${word}" d="${LOGO.word}"/></svg></div>`, parent);
const inkL = lockup("#5e30e0", "#211a35", stage); stage.insertBefore(inkL, panel);
const whiteBox = add(`<div class="layer"></div>`), whiteL = lockup("#fff", "#fff", whiteBox);
hook((t) => { const q = (k) => val(panel, k, t), l = q("l"), a = q("t"); whiteBox.style.clipPath = `inset(${a}px ${W - l - q("w")}px ${H - a - q("h")}px ${l}px round ${q("rad")}px)`; });
[inkL, whiteL].forEach((e) => { set(e, { x: 56, y: 138, s: .62 }); to(e, 23.95, 1.05, { x: CX - 177 * 1.4, y: 236, s: 1.4 }, "glide"); });

/* ---------- headlines ---------- */
const ln = (a, g) => `<span class="ln"><span${g ? ' class="grad"' : ""}>${a}</span></span>`;
/** white: for the violet; otherwise ink, for paper. still: already in place at t0. */
function head(t0, t1, { eyebrow, lines, size, who, top = 238, white, still, centre, at = [.12, .25, .38] }) {
  const el = add(`<div class="abs" style="left:${centre ? 0 : 64}px;${centre ? "right:0;text-align:center;" : ""}top:${top}px">${eyebrow ? `<div class="eyebrow">${who ? `<img src="${av(who)}" style="width:62px;height:62px;border-radius:50%">` : `<span class="tile"></span>`}<span>${eyebrow}</span></div>` : ""}<div class="h${white ? " white" : ""}" style="font-size:${size}px;margin-top:20px">${lines}</div></div>`);
  if (eyebrow && !still) { const [ti, et] = $(".eyebrow", el).children; pop(ti, t0, .6, .1); enter(et, t0 + .08, { x: -26, y: 0, dur: .7 }); }
  set(el, { o: 1 });
  if (!still) $$(".ln > span", el).forEach((l, i) => from(l, t0 + at[i], .95, { y: size * 1.25 }, "expo"));
  if (t1) leave(el, t1, { y: -44, dur: .34 });
  return el;
}

/* ---------- the road, seen through the panel ---------- */
const road = $("#road"), rc = road.getContext("2d");
// seconds → metres along the route, as [until, speed at the end], speed changing evenly between
const LEG = (() => { const go = [[2.7, 15], [3.3, 30], [6.4, 30]], out = []; let s = 134, v = 15, t = 0; for (const [e, w] of go) { out.push([t, e, s, v, w]); s += ((v + w) / 2) * (e - t); v = w; t = e; } return out; })();
const legAt = (t) => { const [a, b, s, v, w] = LEG.find((l) => t < l[1]) ?? LEG.at(-1), k = (t - a) / (b - a); return { s: s + (v + (w - v) * k / 2) * (t - a), v: lerp(v, w, k) }; };
const STOP_T = 20.5, BRAKE = 2.9, V0 = 25;
const parkAt = (t) => { const k = clamp((t - (STOP_T - BRAKE)) / BRAKE), v = V0 * (1 - k); const run = (V0 * BRAKE / 2) * (1 - (1 - k) ** 2); return { s: WORLD.STOP - V0 * BRAKE / 2 + run - Math.max(0, STOP_T - BRAKE - t) * V0, v }; };
let pinAt = [-999, -999, 0];
hook((t) => {
  const a = t < 6.4, b = t > 17.6 && t < 24.7, on = a || b; road.style.visibility = on ? "inherit" : "hidden"; if (!on) return;
  road.style.left = -val(panel, "l", t) + "px"; road.style.top = -val(panel, "t", t) + "px";
  road.style.opacity = a ? 1 - clamp((t - 5.85) / .35) : clamp((t - 17.75) / .35) * (1 - clamp((t - 23.95) / .5));
  const { s, v } = a ? legAt(t) : parkAt(t), go = Ez.soft(clamp((t - 2.7) / .9)), turn = b ? Ez.soft(clamp((t - 18.5) / 2.5)) : 0;
  const settle = b ? clamp((t - STOP_T) / .9) : 0, nod = settle > 0 && settle < 1 ? .012 * Math.sin(settle * 12) * (1 - settle) ** 2 : 0;
  pinAt = drawWorld(rc, {
    W, H, s, t, side: WORLD.LANE + 1.1 * Ez.soft(clamp(b ? (t - 18.9) / 1.5 : 0)), end: WORLD.STOP,
    yaw: b ? .62 * turn + .03 * Math.max(0, t - 21) : .02 * Math.sin(t * .9), dist: a ? 14 + 2.4 * go : 14.5 + 3.5 * turn, high: (a ? 7.4 - .9 * go : 7.4 + 1.9 * turn), pitch: .2 + nod + (b ? .012 * turn : 0),
    f: a ? 1250 - 150 * go : 1250, cy: a ? 1170 - 20 * go : 1190, size: 1.25, speed: clamp(v / 26), brake: b ? clamp((t - 18.0) / .2) * (1 - clamp((t - 21.1) / .3)) : 0, rush: a && !window.STILL ? go * (1 - clamp((t - 5.4) / .5)) : 0, route: a ? 1 : 1 - clamp((t - 20) / .5),
  }).pin;
});
// the doorstep: a pin drops on the house as the van pulls in
const NAV = "M128 26c5 0 9 3 11 8l70 172c5 12-7 23-18 17l-57-30c-4-2-8-2-12 0l-57 30c-11 6-23-5-18-17l70-172c2-5 6-8 11-8Z", HOUSE = "M128 34 226 118a10 10 0 0 1-6.500 17.600H204V206a14 14 0 0 1-14 14h-36v-52a10 10 0 0 0-10-10h-32a10 10 0 0 0-10 10v52H66a14 14 0 0 1-14-14v-70.400H36.500A10 10 0 0 1 30 118Z";
const glyph = (d, px) => `<svg width="${px}" height="${px}" viewBox="0 0 256 256" style="display:block" fill="currentColor"><path d="${d}"/></svg>`;
const pinBox = add(`<div class="abs" style="left:0;top:0;width:0;height:0"><div class="abs" style="left:-62px;top:-168px;width:124px;height:168px;transform-origin:50% 100%"><svg width="124" height="168" viewBox="0 0 124 168" style="overflow:visible;filter:drop-shadow(0 22px 22px rgba(24,6,92,.45))"><path fill="#fff" d="M62 0a62 62 0 0 1 62 62c0 40-34 66-62 104C34 128 0 102 0 62A62 62 0 0 1 62 0Z"/></svg><div class="abs" style="left:18px;top:18px;width:88px;height:88px;border-radius:50%;background:linear-gradient(140deg,#c9b8ff,#7a50f5 45%,#4c25c4);color:#fff;display:grid;place-items:center">${glyph(HOUSE, 50)}</div></div></div>`);
{
  const p = pinBox.firstElementChild; set(p, { o: 0, y: -420, sy: 1, s: 1 }); to(p, 19.5, .12, { o: 1 }, "linear"); to(p, 19.5, .42, { y: 0 }, "in"); to(p, 19.92, .1, { sy: .8 }, "out"); to(p, 20.02, .5, { sy: 1 }, "pop"); to(p, 20.7, .3, { s: 0 }, "in"); to(p, 21.0, .02, { o: 0 }, "linear");
  hook((t) => { pinBox.style.transform = `translate(${Math.min(pinAt[0], 930).toFixed(2)}px,${(pinAt[1] + 5 * Math.sin(t * 2.6)).toFixed(2)}px)`; });
}

/* the trip: how far the drive has got, on screen while the agent works */
const trip = add(`<div class="abs" style="left:0;top:0;height:84px;border-radius:42px;background:rgba(255,255,255,.95);box-shadow:0 0 0 1.5px rgba(38,20,102,.07),0 22px 44px -18px rgba(30,12,96,.5);display:flex;align-items:center;gap:18px;padding:0 30px 0 12px;white-space:nowrap"><span style="width:60px;height:60px;border-radius:50%;display:grid;place-items:center;color:#fff;background:linear-gradient(140deg,#a78cff,#7a50f5 45%,#4c25c4)" id="tn">${glyph(NAV, 34)}</span><span id="tm" style="font-size:33px;font-weight:650;letter-spacing:-.035em;width:108px;font-variant-numeric:tabular-nums"></span><span style="position:relative;width:150px;height:10px;border-radius:5px;background:#e6e0f7"><i id="tb" class="abs" style="left:0;top:0;height:10px;border-radius:5px;background:linear-gradient(90deg,#9b7bff,#6838ef)"></i><i id="td" class="abs" style="top:-8px;width:26px;height:26px;margin-left:-13px;border-radius:50%;background:#fff;box-shadow:0 0 0 5px #6838ef,0 6px 12px rgba(40,16,120,.4)"></i></span></div>`);
{
    trip.style.transformOrigin = "0 0"; set(trip, { x: 640, y: 122, s: .9, o: 1 }); to(trip, 23.6, .3, { o: 0, y: 90 }, "in");
  const far = (t) => clamp(.03 + t * .97 / 20.5);
  hook((t) => {
    const k = far(t), m = Math.max(1, Math.ceil(12 * (1 - k) + .3)), there = t >= 20.5;
    $("#tm").textContent = there ? "Parked" : m + " min"; $("#tb").style.width = 150 * k + "px"; $("#td").style.left = 150 * k + "px";
    $("#tn").style.background = there ? "linear-gradient(140deg,#7fdcb5,#1fa971 60%,#0c7a4d)" : ""; if (!there) $("#tn").style.background = "linear-gradient(140deg,#a78cff,#7a50f5 45%,#4c25c4)";
    $("#tn").firstElementChild.style.transform = there ? "none" : `rotate(${(6 * Math.sin(t * 1.7)).toFixed(2)}deg)`;
  });
}

/* ---------- 1 · 0–3 s: a price, right now ---------- */
head(0, 2.6, { eyebrow: "For cleaning company owners", lines: ln("A new customer") + ln("wants a price.", 1), size: 122, still: true });
const note = add(`<div class="nt abs"><div class="ic" style="background:#efe9ff;color:#4a2bb0">${icon("envelope-simple")}</div><div><b>Erin L. · new customer</b><p id="np">How much for a three-bedroom home?</p></div><em id="nn">now</em></div>`);
note.style.zIndex = 4;
set(note, { persp: 1500, o: 0, y: 40, s: .86, rx: -38, r: 0, x: 0 });
to(note, .3, .16, { o: 1 }, "linear"); to(note, .3, .95, { y: -204, s: 1.42, rx: 0 }, "expo");
hook((t) => { const k = t > .32 && t < 1.1 ? 9 * Math.exp(-(t - .32) * 5) * Math.sin((t - .32) * 62) : 0; note.style.translate = `${k.toFixed(2)}px 0`; });

/* ---------- 2 · 3–6 s: keep driving ---------- */
head(2.86, 5.55, { lines: ln("Keep") + ln("driving."), size: 212, top: 216, white: true });
to(note, 2.98, .7, { y: -72, s: 1.3 }, "expo");
// the agent's face lands on the message
const face = add(`<span class="abs" style="left:26px;top:31px;width:86px;height:86px;border-radius:50%;background:#fff;padding:4px;box-shadow:0 8px 18px -6px rgba(30,12,96,.5)"><img src="${av("sales")}" style="width:100%;height:100%;border-radius:50%;display:block"></span>`, note);
pop(face, 4.45, .6, .2);
const on = add(`<span class="chip violet abs" style="right:24px;top:20px;font-size:20px;padding:7px 14px">Sales has it</span>`, note); pop(on, 4.6, .5, .4);
hook((t) => { $("#nn").style.opacity = t < 4.55 ? 1 : 0; }); sweep(note, 4.6, "139,102,255", .3);
for (let i = 0; i < 2; i++) { const r = add(`<i class="abs" style="left:26px;top:31px;width:86px;height:86px;border-radius:50%;border:4px solid #8b66ff"></i>`, note); set(r, { o: 0, s: 1 }); to(r, 4.5 + i * .14, .02, { o: .9 }, "linear"); to(r, 4.52 + i * .14, .8, { s: 2.1 + i * .5, o: 0 }, "out"); }
to(note, 5.6, .5, { y: 90, s: 1.52 }, "in"); to(note, 5.92, .2, { o: 0 }, "linear");

/* ---------- 3 · 6–14 s: Sales ---------- */
head(6.3, 13.62, { who: "sales", eyebrow: "Sales · Selestial’s AI agent for quotes", lines: ln("Erin asked.") + ln("Sales answered.", 1), size: 120 });
const slot = (s, id = "") => `<span class="chip violet"${id && ` id="${id}"`} style="font-size:23px;padding:12px 20px;border-radius:17px">${s}</span>`;
const chat = add(`<div class="win abs" style="width:700px;height:690px"><div class="wh"><span class="pn" style="width:50px;height:50px;background:#e2edff;color:#2b61c4;font-size:20px">EL</span><span>Erin L.</span><span class="t2" style="margin:3px 0 0">New customer</span><span class="ex">EXAMPLE</span></div>
<div class="bub in" id="c1" style="left:30px;top:122px;width:540px">Hi! How much for a three-bedroom, two-bath home? Friday would be great.</div>
<div class="bub outb dots" id="c2" style="right:30px;top:248px"><i></i><i></i><i></i></div>
<div class="bub outb" id="c3" style="right:30px;top:248px;width:540px">Hi Erin! A standard clean for your home is <b>$185</b> a visit. Friday has two times open:</div>
<div id="c4" class="abs" style="right:30px;top:372px;display:flex;gap:12px">${slot("Fri, 9 AM", "c4a")}${slot("Fri, 1 PM")}</div>
<div class="bub in" id="c5" style="left:30px;top:452px">9 AM is perfect!</div>
<div class="row" id="c6" style="position:absolute;left:30px;right:30px;bottom:34px"><div class="ic" style="background:#e3f7ed;color:#0c7a4d">${icon("calendar-blank")}</div><div><b>Friday, 9 AM</b><small>Standard clean · $185</small></div><div class="chips"><span class="chip green">${icon("check")}Booked</span></div></div></div>`);
vp(chat, 113, 650, 1.22); enter(chat, 5.95, { y: 900, dur: 1.1, r: -3 }); tilt(chat, 5.95, 13.4); sweep(chat, 12.85, "70,197,150", .22);
pop($("#c1"), 6.3, .5, .6);
const c2 = $("#c2"); pop(c2, 7.0, .4, .5); to(c2, 8.12, .08, { o: 0 }, "linear");
hook((t) => { if (t > 6.9 && t < 8.3) $$("i", c2).forEach((d, i) => (d.style.transform = `translateY(${-6 * Math.max(0, Math.sin((t * 2.2 - i * .16) * Math.PI * 2))}px)`)); });
pop($("#c3"), 8.15, .5, .7); pop($("#c4"), 10.35, .5, .7); pop($("#c5"), 11.35, .5, .6);
const c4a = $("#c4a"); set(c4a, { s: 1 }); to(c4a, 11.42, .1, { s: .92 }, "out"); to(c4a, 11.52, .4, { s: 1 }, "pop");
hook((t) => { const y = t > 11.48; c4a.style.background = y ? "#6838ef" : ""; c4a.style.color = y ? "#fff" : ""; });
enter($("#c6"), 11.95, { y: 40, dur: .7 }); pop($("#c6 .chip"), 12.68, .55, .3); burst($("#c6 .chip"), 12.75, undefined, 22, 160);
/* the quote builds itself from the published prices */
const quote = add(`<div class="win abs" style="width:470px;height:384px"><div class="wh" style="height:78px;font-size:27px;padding:0 28px">${icon("receipt")}<span>From your price list</span><span class="ex" style="font-size:15px">EXAMPLE</span></div>
<div style="padding:8px 28px">${[["Standard clean", "$120"], ["2 extra bedrooms", "$40"], ["1 extra bathroom", "$25"]].map(([a, b]) => `<div class="qr" style="display:flex;justify-content:space-between;font-size:25px;letter-spacing:-.02em;padding:11px 10px;margin:0 -10px;border-radius:12px;color:#55506a;border-bottom:1.5px solid #f0eef6"><span>${a}</span><b style="color:#16122a;font-weight:600">${b}</b></div>`).join("")}
<div style="display:flex;justify-content:space-between;align-items:baseline;padding-top:12px"><span style="font-size:25px;font-weight:600;letter-spacing:-.02em">Per visit</span><b id="tot" class="grad" style="font-size:66px;letter-spacing:-.05em;font-weight:720;font-variant-numeric:tabular-nums;padding-right:4px">$0</b></div></div></div>`);
vp(quote, 72, 1092, 1.1);
set(quote, { o: 0, x: -640, y: 60, r: -12 }); to(quote, 8.25, .2, { o: 1 }, "linear"); to(quote, 8.25, 1, { x: 0, y: 0, r: -2.4 }, "expo"); sweep(quote, 9.7);
$$(".qr", quote).forEach((q, i) => { enter(q, 8.6 + i * .24, { y: 0, x: 40, dur: .6 }); hook((t) => { if (t > 8 && t < 11) { const a = 8.7 + i * .24, k = clamp((t - a) / .12) * (1 - clamp((t - a - .3) / .4)); q.style.background = `rgba(124,85,247,${.14 * k})`; } }); });
hook((t) => { if (t > 8 && t < 11) $("#tot").textContent = "$" + Math.round([120, 40, 25].reduce((s, v, i) => s + v * Ez.out(clamp((t - 8.7 - i * .24) / .5)), 0)); });
to(quote, 10.7, .5, { y: 900, r: -14 }, "in"); to(quote, 11.2, .01, { o: 0 }, "linear");
to(chat, 13.6, .5, { y: 1150, r: -4 }, "in"); to(chat, 14.2, .01, { o: 0 }, "linear");

/* ---------- 4 · 14–18 s: the custom ones wait ---------- */
head(14.25, 17.5, { lines: ln("Custom job?") + ln("It asks you first."), size: 126, top: 300, white: true, centre: true });
const ask = add(`<div class="win abs" style="width:820px;height:560px"><div class="wh"><span class="pn" style="width:50px;height:50px;background:#fff0d4;color:#a35c08;font-size:20px">MT</span><span>Marcus T.</span><span class="t2" style="margin:3px 0 0">New inquiry</span><span class="ex">EXAMPLE</span></div>
<div class="bub in" id="a0" style="left:32px;top:122px;width:560px;font-size:27px">Can you clean our office twice a week? It’s about 4,000 sq ft.</div>
<div class="abs" id="a1" style="left:32px;right:32px;top:258px;height:264px;border-radius:30px;background:#fcfbff;border:1.5px solid #e9e7f3;padding:28px 30px"><div style="display:flex;align-items:center;gap:22px"><img class="av" src="${av("sales")}" style="width:78px;height:78px"><div><b class="t1" style="font-size:31px">No set price for offices</b><span class="t2" style="font-size:25px">So Sales is asking you.</span></div></div>
<div style="display:flex;align-items:center;justify-content:space-between;margin-top:30px;border-top:1.5px solid #edeaf6;padding-top:28px"><span style="display:flex;align-items:center;gap:14px;font-size:27px;font-weight:560;letter-spacing:-.025em;color:#4d4962"><span style="color:#8b88a0;font-size:32px">${icon("clock")}</span>Nothing sent yet</span><span class="chips"><span class="chip amber" id="a2" style="font-size:26px;padding:12px 22px;border-radius:17px">${icon("hand-palm")}Needs you</span></span></div></div></div>`);
vp(ask, 90, 770, 1.0975);
set(ask, { persp: 1600, o: 0, y: 420, rx: -30, s: .92, ry: 0 }); to(ask, 14.55, .2, { o: 1 }, "linear"); to(ask, 14.55, 1.1, { y: 0, rx: 0, s: 1 }, "expo"); to(ask, 15.6, 1.9, { ry: 2.4 }, "soft");
pop($("#a0"), 14.95, .5, .6); enter($("#a1"), 15.25, { y: 50, dur: .8 }); pop($("#a2"), 15.75, .6, .3); sweep(ask, 16.1, "240,182,74", .22);
to(ask, 17.5, .5, { y: 1300, r: 5 }, "in"); to(ask, 18.05, .01, { o: 0 }, "linear");

/* ---------- 5 · 18–24 s: parked, and booked ---------- */
head(18.3, 23.62, { eyebrow: "12 minutes later", lines: ln("When you park,") + ln("it’s already booked.", 1), size: 108, at: [.12, 2.05] });
const done = add(`<div class="nt abs"><div class="ic" style="background:linear-gradient(140deg,#c9b8ff,#7a50f5 45%,#4c25c4)"><svg width="27" height="46" viewBox="0 0 58 100"><path fill="#fff" d="${LOGO.mark}"/></svg></div><div><b>Selestial</b><p style="font-weight:560;color:#16122a">Erin L. booked Friday, 9 AM</p></div><span class="chips abs" style="right:26px;top:22px"><span class="chip green" style="font-size:19px;padding:7px 14px">${icon("check")}$185</span></span></div>`);
done.style.zIndex = 4;
set(done, { persp: 1500, o: 0, y: 40, s: .86, rx: -38, r: 0 }); to(done, 20.9, .16, { o: 1 }, "linear"); to(done, 20.9, .95, { y: -190, s: 1.42, rx: 0 }, "expo");
pop($(".chip", done), 21.35, .55, .3); burst($(".chip", done), 21.42, undefined, 24, 190); sweep(done, 21.5, "70,197,150", .26);
to(done, 23.55, .42, { y: -900, s: 1.2 }, "in"); to(done, 24, .01, { o: 0 }, "linear");
[[0, 5.6, 1], [18.2, 23.6, 0]].forEach(([a, b, there]) => { const e = add(`<div class="abs" style="left:66px;top:1412px;padding:9px 16px 11px;border-radius:16px;background:rgba(22,12,62,.42);font-size:27px;line-height:1.22;font-weight:560;letter-spacing:-.015em;color:rgba(255,255,255,.92)">Example with<br>fictional records</div>`); set(e, { o: there }); if (!there) to(e, a, .3, { o: 1 }, "linear"); to(e, b, .2, { o: 0 }, "linear"); });

/* ---------- 6 · 24–30 s: end card ---------- */
const role = (id, n, sub, chip, words, tone) => add(`<div class="role abs"><div class="hd g-${tone}"></div><div class="bd"><h3>${n}</h3><div class="t2">${sub}</div><span class="chip violet">${chip}</span><p>${words}</p></div><div class="tl"><img src="${av(id)}"></div></div>`);
const end = add(`<div class="h white abs" style="left:0;right:0;top:500px;text-align:center;font-size:138px">${["What’s the first", "thing you’d", "hand off?"].map((l) => `<span class="ln"><span>${l}</span></span>`).join("")}</div>`);
$$(".ln > span", end).forEach((l, i) => from(l, 24.55 + i * .13, 1.0, { y: 190 }, "expo"));
const what = add(`<div class="abs" style="left:0;right:0;top:416px;text-align:center;font-size:42px;font-weight:540;letter-spacing:-.03em;color:rgba(255,255,255,.88)">AI agents for cleaning companies</div>`); enter(what, 25.0, { y: 26 });
const cta = add(`<div class="abs" style="left:0;right:0;top:784px;zoom:1.25;display:flex;justify-content:center;gap:30px;align-items:center"><span class="btn" style="background:#fff;color:#4320b4;padding:0 42px;height:92px;border-radius:28px;font-size:35px;font-weight:650;display:flex;gap:14px;box-shadow:0 24px 50px -16px rgba(12,2,60,.6)">Book a call ${icon("arrow-right")}</span><span style="color:#fff;font-size:37px;font-weight:540;letter-spacing:-.03em">selestial.io</span></div>`);
pop(cta.children[0], 27.0, .65, .6); enter(cta.children[1], 27.2, { y: 0, x: -30 }); cta.children[0].style.position = "relative"; sweep(cta.children[0], 28.0, "139,102,255", .3);
[["sales", "Sales", "Growth · your inquiries", "Quotes", "Answers every inquiry and quotes from the prices you publish.", "violet"],
  ["dispatch", "Dispatch", "Operations · your schedule", "Call-outs", "Offers open visits to your cleaners in your order.", "amber"],
  ["recruiter", "Recruiter", "Team · your hiring", "Hiring", "Screens every applicant and books interviews into your open times.", "green"],
  ["customer-care", "Care", "Operations · your clients", "Client texts", "Answers from the visit and invoice record. Every change waits for you.", "blue"]].forEach((a, i) => {
  const c = role(...a), ey = [1230, 1194, 1194, 1230][i]; c.style.left = CX + (i - 1.5) * 206 - 200 + "px"; c.style.top = ey + "px";
  set(c, { o: 1, y: 900, r: [-16, -7, 7, 16][i] }); to(c, 24.6 + i * .1, 1.3, { y: 0, r: [-9, -3, 3, 9][i] }, "expo"); sweep(c, 26.4 + i * .16, "255,255,255", .5);
  hook((t) => { if (t > 24) c.style.top = ey + 7 * Math.sin((t - 25) * 1.1 + i * 1.3) * clamp((t - 25.5) / 2) + "px"; });
});

/* a slow breath on the big windows, so held shots are never frozen */
[[chat, 0, 5, 15], [quote, 2, 8, 12], [ask, 1, 14, 18.4], [done, 0, 20, 24.2]].forEach(([el, ph, a, b]) => hook((t) => { if (t >= a && t <= b) el.style.translate = `${(3 * Math.sin(t * .8 + ph)).toFixed(3)}px ${(6 * Math.sin(t * 1.05 + ph * 1.4)).toFixed(3)}px`; }));

/* Captions: most people watch with the sound off. Words light up as they are spoken; lines already set as headlines are skipped. */
CAPTIONS.forEach((c) => {
  const el = add(`<div class="abs" style="left:0;right:0;top:1520px;display:flex;justify-content:center"><div class="cap">${c.words.map((w) => `<span>${w[0]}</span>`).join(" ")}</div></div>`), w = $$("span", el); el.style.zIndex = 6;
  set(el, { o: 0, y: 26, s: .94 }); to(el, c.a, .12, { o: 1 }, "linear"); to(el, c.a, .4, { y: 0, s: 1 }, "expo"); to(el, c.b - .06, .06, { o: 0 }, "linear");
  hook((t) => { if (t >= c.a - .1 && t <= c.b + .2) w.forEach((e, i) => { const k = clamp((t - c.words[i][1] + .05) / .1); e.style.opacity = lerp(.45, 1, k); }); });
});

window.DURATION = DURATION;
window.seek = (t) => TL.render(t);
window.ready = Promise.all([document.fonts.load("600 20px Inter"), ...[...document.images].map((i) => i.decode())]).then(() => TL.render(0));
if (location.hash === "#play") ready.then(() => { const s = performance.now(); (function f() { seek(((performance.now() - s) / 1000) % DURATION); requestAnimationFrame(f); })(); });
