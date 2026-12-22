/* Selestial intro film, 62 s. 1920x1080, or 1080x1920 with ?format=reel: same scenes, same clock, its own layout. Times are seconds on a 120 BPM grid (a bar is 2 s).
   Facts and fictional records follow src/lib/marketing (scenarios.ts, content.ts). */
const { set, to, from, hook, val, E: Ez, clamp, lerp } = TL;
const DURATION = 62;
const V = new URLSearchParams(location.search).get("format") === "reel", W = V ? 1080 : 1920, H = V ? 1920 : 1080, CX = W / 2;
document.body.style.cssText = `width:${W}px;height:${H}px`; if (V) document.body.classList.add("reel");
/** Reel only: put a window at l,t in frame pixels, z times its size, optionally with a new width or height. */
const vp = (el, l, t, z = 1, o = {}) => { if (V) { Object.assign(el.style, { zoom: z, left: l / z + "px", top: t / z + "px" }); for (const k in o) el.style[k] = o[k] + "px"; } return el; };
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
const leave = (el, t, { y = -36, x = 0, dur = 0.4, s } = {}) => { const p = { y, x }; if (s) p.s = s; to(el, t, dur, p, "in"); to(el, t + dur * 0.35, dur * 0.65, { o: 0 }, "linear"); };

/* ---------- the violet panel: one element that becomes every scene ---------- */
const paper = add(`<canvas style="left:0;top:0;width:${W}px;height:${H}px"></canvas>`); // a whisper of the same grain, so the off-white never bands
const panel = add(`<div id="panel"><canvas width="${V ? 90 : 160}" height="${V ? 160 : 90}"></canvas><div id="dust"></div><canvas id="grain" style="width:${W}px;height:${H + 8}px"></canvas><div id="edge"></div></div>`);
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
  chip: [[0, 0, "#c9b8ff", 1], [.5, .3, "#8b66ff", 1], [1, 1, "#4c25c4", 1], [.2, .9, "#6a3df0", 1], [.9, .1, "#8f6cff", .8], [.6, .7, "#5e33dc", 1]],
  hero: [[.05, .1, "#5e33e0", 1.1], [.5, .02, "#a78cff", 1], [.98, .1, "#7a50f5", 1], [.1, .95, "#3a1a9c", 1.1], [.62, .62, "#6c40ee", 1.1], [.95, .98, "#2a1272", 1.1]],
  team: [[.02, .25, "#5a2ddf", 1.2], [.42, .02, "#b39cff", 1.1], [.97, .08, "#ece5ff", 1.1], [.12, .95, "#8a78d8", .8], [.55, .85, "#4a2ab0", 1.1], [.98, .9, "#b7a6ee", .9]],
  sales: [[.03, .03, "#d9ccff", 1.1], [.5, .1, "#9d7dff", 1], [.98, .05, "#b49cff", 1], [.05, .7, "#7a50f5", 1], [.6, .6, "#6a3df0", 1], [.75, 1, "#2f1585", 1.2]],
  dispatch: [[.03, .05, "#7a50f5", 1], [.5, .02, "#a78cff", 1], [.98, .05, "#ebe3ff", 1.1], [.03, .95, "#33178e", 1.2], [.55, .6, "#7446f2", 1], [.98, .9, "#5a2fdc", 1]],
  hiring: [[.02, .05, "#ece6ff", 1.1], [.4, .05, "#b9a3ff", 1], [.98, .2, "#5a2ddf", 1.2], [.05, .9, "#8a63ff", 1], [.55, .7, "#6e44ee", 1], [.98, .95, "#4320b4", 1.1]],
  care: [[.02, .15, "#5a2ddf", 1.2], [.45, .02, "#a78cff", 1], [.98, .05, "#dcd0ff", 1.1], [.05, .95, "#4320b4", 1.1], [.6, .75, "#7a50f5", 1], [.98, .9, "#8f6cff", 1]],
  rules: [[.02, .05, "#23105f", 1.2], [.5, -.05, "#5a31d6", 1.1], [.98, .1, "#1d0d50", 1.2], [.05, .98, "#160a3f", 1.2], [.5, .62, "#3f1fa6", 1.1], [.98, .95, "#2a1272", 1.2]],
  setup: [[.03, .03, "#dcd0ff", 1.1], [.45, .05, "#9d7dff", 1], [.98, .08, "#b49cff", 1], [.05, .8, "#5a2fdc", 1], [.65, .55, "#7446f2", 1], [.6, 1, "#241062", 1.2]],
  weekly: [[.02, .03, "#ece6ff", 1.1], [.5, .04, "#bba6ff", 1], [.98, .25, "#5429d8", 1.2], [.03, .9, "#8f6cff", 1], [.55, .7, "#7a50f5", 1], [.98, .95, "#4320b4", 1.1]],
};
for (const k in LOOKS) LOOKS[k] = LOOKS[k].map(([x, y, c, w]) => [x, y, ...hex(c), w]);
const lookAt = [[0, "chip"], [8, "hero", .9], [12, "team", 1], [18, "sales", 1], [26, "dispatch", 1], [34, "hiring", 1], [38, "care", 1.1], [42, "rules", 1], [48, "setup", 1], [52, "weekly", 1.1], [56, "hero", 1]];
const pc = $("canvas", panel).getContext("2d"), [MW, MH] = V ? [90, 160] : [160, 90], pim = pc.createImageData(MW, MH);
hook((t) => {
  if (t < 7) return;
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
    for (const p of P) { const dx = (u - p[0]) * (V ? .8 : 1.25), dy = v - p[1], e = p[5] / Math.pow(dx * dx + dy * dy + 0.035, 1.7); r += p[2] * e; g += p[3] * e; b += p[4] * e; w += e; }
    d[q++] = 255 * Math.pow(r / w, 1 / 2.2); d[q++] = 255 * Math.pow(g / w, 1 / 2.2); d[q++] = 255 * Math.pow(b / w, 1 / 2.2); d[q++] = 255;
  }
  pc.putImageData(pim, 0, 0);
});
const rect = (l, tp, w, h, rad) => ({ l, t: tp, w, h, rad });
const CARD = rect(40, 604, 1000, 1500, 72); // the Reel keeps one panel under the headline; it squeezes and reopens on each cut
const FULL = rect(-4, -4, W + 8, H + 8, 0), WIDE = V ? CARD : rect(60, 430, 1800, 800, 72), RIGHT = V ? CARD : rect(800, 56, 1064, 968, 64), LEFT = V ? CARD : rect(56, 56, 1064, 968, 64);
const squeeze = (t) => { if (V) to(panel, t - .3, .34, rect(96, 700, 888, 1300, 110), "in"); };
set(panel, { ...rect(CX - 8, H / 2 - 8, 16, 16, 5), o: 0 });
to(panel, 7.2, .05, { o: 1 }, "linear");
to(panel, 7.2, .7, rect(CX - 60, H / 2 - 60, 120, 120, 34), "spring");
to(panel, 7.9, .5, FULL, "inOut");
to(panel, 12, 1.0, WIDE, "glide");
squeeze(18); to(panel, 18, 1.0, RIGHT, "glide");
squeeze(26); to(panel, 26, 1.0, LEFT, "glide");
squeeze(34); to(panel, 34, 1.0, WIDE, "glide");
if (V) { squeeze(38); to(panel, 38.05, .9, CARD, "glide"); }
to(panel, 42, .9, FULL, "glide");
to(panel, 48, 1.0, RIGHT, "glide");
if (V) { squeeze(52); to(panel, 52.05, .9, CARD, "glide"); }
to(panel, 56, .9, FULL, "glide");

/* soft lights adrift inside the full-frame violet scenes */
{
  let n = 11; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647, box = $("#dust");
  const L = Array.from({ length: 34 }, () => { const z = rnd(), d = z > .8 ? 90 + 190 * rnd() : 4 + 12 * z; return { el: add(`<i style="position:absolute;left:0;top:0;width:${d}px;height:${d}px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,${z > .8 ? .13 : .75}) 0,rgba(255,255,255,${z > .8 ? .07 : .3}) 45%,transparent 70%)"></i>`, box), x: rnd() * W, y: rnd() * H, v: 14 + 50 * z, a: rnd() * 6.28, z }; });
  hook((t) => {
    const on = Math.max(clamp((t - 8.3) / .6) * (1 - clamp((t - 11.7) / .4)), clamp((t - 42.4) / .6) * (1 - clamp((t - 47.6) / .4)), clamp((t - 56.3) / .8)); box.style.opacity = on; box.style.visibility = on ? "inherit" : "hidden"; if (!on) return;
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
  const at = chip.parentElement; at.style.position = at.style.position || "relative"; chip.style.position = "relative"; chip.style.zIndex = 1;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (i % 3) * .21, d = far * (.55 + .45 * ((i * 7) % 5) / 4), z = 7 + ((i * 5) % 4) * 2.4;
    const p = add(`<i style="position:absolute;left:50%;top:50%;margin:${-z / 2}px;width:${z}px;height:${i % 2 ? z : z * 2}px;border-radius:${i % 2 ? "50%" : "3px"};background:${colours[i % colours.length]}"></i>`, at);
    set(p, { o: 0, x: 0, y: 0, s: .4, r: 0 }); to(p, t, .02, { o: 1 }, "linear"); to(p, t, .95, { x: Math.cos(a) * d, r: 220 * (i % 2 ? 1 : -1) }, "expo"); to(p, t, .4, { y: Math.sin(a) * d * .8, s: 1 }, "out"); to(p, t + .4, .6, { y: Math.sin(a) * d * .8 + 46, s: .3 }, "in"); to(p, t + .7, .3, { o: 0 }, "linear");
  }
}
/** Swing a window up out of depth, then let it keep turning a little so held shots have parallax. */
const tilt = (el, t, end, { rx = 26, ry = -7, rest = 2.2 } = {}) => { set(el, { persp: 2000, rx, ry }); to(el, t, 1.25, { rx: 0, ry: -rest }, "expo"); to(el, t + 1.25, end - t - 1.25, { ry: rest }, "soft"); };

/* ---------- 1 · 0–8 s: it all lands on you ---------- */
const s1 = add(`<div class="layer"></div>`);
const clock = add(`<div class="abs" style="left:0;right:0;top:${V ? 236 : 62}px"><div class="eyebrow" style="justify-content:center;font-size:${V ? 40 : 34}px"><span class="tile"></span><span>For cleaning company owners</span></div><div class="h" style="text-align:center;font-size:${V ? 138 : 104}px;margin-top:${V ? 26 : 10}px;font-variant-numeric:tabular-nums">Wednesday,${V ? "<br>" : " "}<span class="grad" id="hm" style="padding:0 .06em .1em 0">6:42 PM</span></div></div>`, s1);
set(clock, { o: 1, s: 1, y: 0 }); to(clock, 0, 5.3, { s: 1.035 }, "linear"); leave(clock, 5.3, { y: -60, dur: .35 }); // on screen from the first frame: the poster and the hook
hook((t) => { if (t < 8) $("#hm").textContent = `6:${t < 2.2 ? 42 : t < 3.85 ? 44 : 47} PM`; });
const note = (ic, bg, fg, who, text, sm, when = "now") => add(`<div class="nt abs ${sm ? "sm" : ""}"><div class="ic" style="background:${bg};color:${fg}">${icon(ic)}</div><div><b>${who}</b><p>${text}</p></div><em>${when}</em></div>`, s1);
const N = [
  [note("chat-circle-dots", "#fff0d4", "#a35c08", "Jo T. · cleaner", "So sorry, I can’t make Thursday at 9."), .75],
  [note("envelope-simple", "#efe9ff", "#4a2bb0", "Erin L. · new customer", "How much for a three-bedroom home?"), 2.3],
  [note("calendar-blank", "#e2edff", "#2b61c4", "Dana R. · client", "Can we move Friday’s clean to Monday?"), 3.9],
];
const spots = V ? [[-205, -470, -5], [195, -285, 4], [-185, 375, 3.5]] : [[-520, -300, -5], [520, -322, 4], [-560, 290, 3.5]], Y0 = V ? 90 : 118;
N.forEach(([el, t], i) => {
  set(el, { persp: 1500, o: 0, y: 330, s: .86, rx: -38, x: 0, r: 0 });
  to(el, t, .18, { o: 1 }, "linear"); to(el, t, 1.0, { y: Y0, s: 1.42, rx: 0 }, "expo");
  for (let j = i + 1; j < 3; j++) { const d = j - i; to(el, N[j][1], .9, { y: Y0 - (V ? 150 : 124) * d, s: 1.42 - .1 * d }, "expo"); }
  to(el, 5.35, .85, { x: spots[i][0], y: spots[i][1], r: spots[i][2], s: .86 }, "expo");
});
$$("#stage .nt").slice(0, 3).forEach((e, i) => { e.style.zIndex = 5 + i; });
const small = [
  ["user-plus", "#ddf6ea", "#0c7a4d", "Hiring inbox", "New applicant waiting", 600, 300, -4],
  ["phone", "#efe9ff", "#4a2bb0", "Missed call", "(512) 555-0142", 0, -418, -2],
  ["receipt", "#fff0d4", "#a35c08", "Quote, two days old", "Still no reply", -690, -60, 5],
  ["chat-circle-dots", "#e2edff", "#2b61c4", "Maria · client", "Any discount for weekly?", 705, -80, -5],
  ["note", "#ffe5ea", "#b52d4e", "Voicemail", "Is someone coming today?", 30, 395, 2],
  ["broom", "#efe9ff", "#4a2bb0", "Luis R. · cleaner", "What’s the gate code?", 730, 145, 6],
  ["envelope-simple", "#ddf6ea", "#0c7a4d", "New inquiry", "Do you clean offices?", -735, 135, -6],
].map(([ic, bg, fg, w, tx, x, y, r], i) => {
  if (V) [x, y] = [[255, 500], [235, -610], [-300, -650], [-275, -165], [275, 262], [-270, 540], [30, 640]][i];
  const el = note(ic, bg, fg, w, tx, true), t = 5.5 + i * .125;
  set(el, { o: 0, s: .3, x: x * .72, y: y * .72, r: r * 3 }); to(el, t, .1, { o: 1 }, "linear"); to(el, t, .7, { s: 1, x, y, r }, "expo"); return el;
});
[...N.map((n) => n[0]), ...small].forEach((el, i) => {
  const t = 7.12 + (i % 5) * .035; to(el, t, .62, { x: 0, y: 0, s: .04, r: (i % 2 ? 1 : -1) * 34 }, "in"); to(el, t + .5, .1, { o: 0 }, "linear");
});
const pile = add(`<div class="h abs" style="left:0;right:0;top:${V ? 850 : 438}px;text-align:center;font-size:${V ? 132 : 106}px"><span class="ln" style="display:inline-block"><span>And all of it</span></span><br><span class="ln" style="display:inline-block"><span class="grad">lands on you.</span></span></div>`, s1);
{ const [a, b] = $$(".ln > span", pile); from(a, 5.55, .8, { y: V ? 180 : 140 }, "expo"); from(b, 5.85, .8, { y: V ? 180 : 140 }, "expo"); set(pile, { s: 1, o: 0 }); to(pile, 5.5, .02, { o: 1 }, "linear"); to(pile, 5.5, 1.48, { s: 1.03 }, "linear"); to(pile, 6.98, .3, { s: .16 }, "in"); to(pile, 7.14, .13, { o: 0 }, "linear"); }
to(s1, 8, .01, { o: 0 }, "linear");

/* ---------- the logo: one lockup, from reveal to header to end card ---------- */
// The ink lockup sits behind the panel and the white one is clipped to it, so the colour is right wherever the edge is.
const lockup = (k, mark, word, parent) => add(`<div class="abs" style="left:0;top:0;transform-origin:0 0"><svg width="354.47" height="116" viewBox="0 0 354.47 116" style="overflow:visible;display:block"><defs><clipPath id="wm${k}"><rect class="wmr" x="80" y="-10" width="300" height="136"/></clipPath></defs><g class="mk" fill="${mark}"><path transform="translate(8 8)" d="${LOGO.mark}"/></g><g clip-path="url(#wm${k})"><path class="wd" fill="${word}" d="${LOGO.word}"/></g></svg></div>`, parent);
const inkL = lockup("i", "#5e30e0", "#211a35", stage); stage.insertBefore(inkL, panel);
const whiteBox = add(`<div class="layer"></div>`), whiteL = lockup("w", "#fff", "#fff", whiteBox);
hook((t) => { const q = (k) => val(panel, k, t), l = q("l"), a = q("t"); whiteBox.style.clipPath = `inset(${a}px ${W - l - q("w")}px ${H - a - q("h")}px ${l}px round ${q("rad")}px)`; });
const setL = (p) => [inkL, whiteL].forEach((e) => set(e, p)), toL = (...a) => [inkL, whiteL].forEach((e) => to(e, ...a));
// mx, my, ms, spin: the mark; wx: the word sliding out from behind it
const ld = document.createElement("i"); set(ld, { mx: 141, my: -760, ms: 1.25, wx: -141, spin: -14 });
const S0 = V ? 2.3 : 1.75, LY = V ? 640 : 330; // reveal size and height
setL({ x: CX - 177 * S0, y: LY, s: S0, o: 0 });
toL(8.12, .05, { o: 1 }, "linear");
to(ld, 8.12, .5, { my: 0, spin: 0 }, "in"); to(ld, 8.62, .5, { ms: 1 }, "spring");
to(ld, 8.95, .8, { mx: 0, wx: 0 }, "inOut");
hook((t) => {
  const v = (k) => val(ld, k, t);
  for (const e of [inkL, whiteL]) {
    $(".mk", e).setAttribute("transform", `translate(${v("mx")} ${v("my")}) rotate(${v("spin")} 37 58) translate(37 58) scale(${v("ms")}) translate(-37 -58)`);
    $(".wd", e).setAttribute("transform", `translate(${v("wx")} 0)`); $(".wmr", e).setAttribute("x", 70 + v("mx"));
  }
});
const HEAD = V ? { x: 56, y: 138, s: .62 } : { x: 98, y: 46, s: .62 };
/* the star's light trail and landing rings */
const trail = add(`<div class="abs" style="left:${CX - 6}px;top:${LY - 530 + (V ? 30 : 0)}px;width:12px;height:640px;border-radius:9px;background:linear-gradient(transparent,rgba(255,255,255,.85));transform-origin:50% 100%"></div>`);
set(trail, { o: 0, y: -1330, sx: 1 }); to(trail, 8.12, .1, { o: .9 }, "linear"); to(trail, 8.12, .5, { y: 0 }, "in"); to(trail, 8.62, .45, { sx: .1 }, "out"); to(trail, 8.62, .45, { o: 0 }, "out");
[0, .1, .22].forEach((d, i) => { const r = add(`<div class="abs" style="left:${CX - 400}px;top:${LY - 298 + (V ? 32 : 0)}px;width:800px;height:800px;border-radius:50%;border:${3 - i}px solid rgba(255,255,255,.7)"></div>`); set(r, { s: .1, o: 0 }); to(r, 8.6 + d, .02, { o: .8 - i * .2 }, "linear"); to(r, 8.62 + d, 1.3, { s: 1.5 + i * .3 }, "expo"); to(r, 8.7 + d, .8, { o: 0 }, "out"); });

/* ---------- 2 · 8–12 s: meet Selestial ---------- */
const tag = add(`<div class="h white abs" style="left:0;right:0;top:${V ? 950 : 570}px;text-align:center;font-size:${V ? 82 : 66}px;letter-spacing:-.045em${V ? ";white-space:normal;padding:0 60px;line-height:1.14" : ""}">${"The AI office team for cleaning companies.".split(" ").map((w) => `<span style="display:inline-block;margin:0 .115em">${w}</span>`).join("")}</div>`);
$$("span", tag).forEach((w, i) => enter(w, 9.55 + i * .13, { y: 44, dur: .8, b: 10 }));
set(tag, {}); to(tag, 11.75, .35, { y: -50 }, "in"); to(tag, 11.85, .25, { o: 0 }, "linear");

/* ---------- headers of the light scenes ---------- */
function head(t0, t1, { x, y, eyebrow, lines, size, sub, w = 660, gap = 26, who, vs = 110 }) {
  if (V) { x = 64; y = 238; size = vs; sub = ""; gap = 20; }
  const el = add(`<div class="abs" style="left:${x}px;top:${y}px;width:1500px"><div class="eyebrow">${V && who ? `<img src="${av(who)}" style="width:62px;height:62px;border-radius:50%">` : `<span class="tile"></span>`}<span>${eyebrow}</span></div><div class="h" style="font-size:${size}px;margin-top:${gap}px">${lines}</div>${sub ? `<div class="sub" style="margin-top:${gap + 4}px;width:${w}px">${sub}</div>` : ""}</div>`);
  const [ti, et] = $(".eyebrow", el).children;
  pop(ti, t0, .6, .1); enter(et, t0 + .08, { x: -26, y: 0, dur: .7 });
  $$(".ln > span", el).forEach((l, i) => { from(l, t0 + .12 + i * .13, .95, { y: size * 1.25 }, "expo"); });
  if (sub) enter($(".sub", el), t0 + .5, { y: 28 });
  if (t1) { set(el, { o: 1 }); leave(el, t1, { y: -44, dur: .38 }); }
  return el;
}
const ln = (a, g) => `<span class="ln"><span${g ? ' class="grad"' : ""}>${a}</span></span>`;
const one = (a, b) => V ? ln(a) + ln(b, 1) : `<span class="ln" style="display:inline-block"><span>${a}</span></span><span class="ln" style="display:inline-block"><span class="grad">${b}</span></span>`;

/* ---------- 3 · 12–18 s: hire the whole back office ---------- */
toL(11.95, .95, HEAD, "glide");
head(12.4, 17.75, { x: 110, y: 152, eyebrow: "Your AI office team", lines: one("Hire the whole", "back office."), vs: 124, size: 136, gap: 18 });
const url = add(`<div class="abs" style="right:${V ? 64 : 110}px;top:${V ? 154 : 62}px;font-size:32px;font-weight:530;letter-spacing:-.03em;color:#35304a">selestial.io</div>`);
enter(url, 12.6, { y: -20 }); leave(url, 17.7, { y: -20 });
const ROLES = {
  sales: ["Sales", "Growth · your inquiries", "Leads", "Answers every inquiry and quotes from the prices you publish.", "Act and notify me", "violet"],
  dispatch: ["Dispatch", "Operations · your schedule", "Call-outs", "Offers open visits to your cleaners in your order.", "Ask me first", "amber"],
  recruiter: ["Recruiter", "Team · your hiring", "Hiring", "Screens every applicant and books interviews into your open times.", "Ask me first", "green"],
  "customer-care": ["Care", "Operations · your clients", "Client texts", "Answers from the visit and invoice record. Every change waits for you.", "Ask me first", "blue"],
};
const roleLayer = add(`<div class="layer"></div>`);
const role = (id, parent = roleLayer) => { const [n, s, c, d, w, g] = ROLES[id]; return add(`<div class="role abs"><div class="body"><div class="hd g-${g}"></div><div class="bd"><h3>${n}</h3><div class="t2">${s}</div><span class="chip violet">${c}</span><p>${d}</p><div class="wk">Works at: ${w}</div></div></div><div class="tl"><img src="${av(id)}"></div></div>`, parent); };
const R = {};
Object.keys(ROLES).forEach((id, i) => {
  const c = (R[id] = role(id)), body = $(".body", c), tl = $(".tl", c), cx = V ? [334, 746][i % 2] : [330, 750, 1170, 1590][i], top = V ? [640, 1142][i >> 1] : 566 + [26, 0, 0, 26][i];
  c.style.cssText += "left:0;top:0;background:none;box-shadow:none"; body.style.cssText = "position:absolute;inset:0;border-radius:36px;background:#fff;box-shadow:0 0 0 1.5px rgba(255,255,255,.65),0 44px 80px -22px rgba(30,12,96,.45),0 12px 28px -10px rgba(30,12,96,.2)";
  // Seconds 10.5–12 the avatars stand in a row; at 12 the row fans out and each card opens around its avatar.
  const s0 = V ? 1.2 : 1, rx = CX + (i - 1.5) * (V ? 200 : 168) - 200, ry = (V ? 1330 : 792) - 286 + 138 * s0;
  set(c, { x: rx, y: ry, r: 0, s: s0, o: 1 });
  pop(tl, 10.35 + i * .125, .6, .2); set(body, { o: 0, s: .22 });
  body.style.transformOrigin = "200px 148px";
  const t = 12.05 + i * .06;
  to(c, t, 1.15, { x: cx - 200, y: top, s: 1, r: V ? [-2.2, 1.6, 1.6, -2.2][i] : [-4, -1.4, 1.4, 4][i] }, "glide");
  to(body, t + .1, .14, { o: 1 }, "linear"); to(body, t + .1, .95, { s: 1 }, "expo");
});
[["sales", 14.28], ["dispatch", 14.82], ["recruiter", 15.42], ["customer-care", 16.15]].forEach(([id, t]) => { // each stands up as it is named
  const c = R[id], y = val(c, "y", 14), r = val(c, "r", 14); to(c, t, .5, { y: y - (V ? 26 : 72), r: 0, s: 1.05 }, "out"); to(c, t + .62, .7, { y: y - (V ? 0 : 14), r: r * .7, s: 1 }, "soft"); sweep($(".body", c), t + .1, "255,255,255", .55);
});
(V ? Object.keys(ROLES) : ["dispatch", "recruiter", "customer-care"]).forEach((id, i) => { to(R[id], 17.72 + i * .05, .55, { y: H + 120, r: [8, 12, 16, 10][i] }, "in"); to(R[id], 18.6, .01, { o: 0 }, "linear"); });

/* the team, ticking off one at a time through the four job scenes */
{
  const ids = Object.keys(ROLES), hand = [18.5, 26.6, 34.5, 38.4, 41.6];
  const tr = add(`<div class="abs" style="left:0;top:0;display:flex;gap:16px;padding:12px;border-radius:44px;background:rgba(255,255,255,.86);box-shadow:0 0 0 1.5px rgba(38,20,102,.07),0 18px 40px -18px rgba(52,28,140,.35)"><i class="abs" style="left:7px;top:7px;width:66px;height:66px;border-radius:50%;border:4px solid #7c55f7"></i>${ids.map((id) => `<span style="position:relative;display:block"><img class="av" src="${av(id)}"><b class="abs" style="right:-5px;bottom:-4px;width:25px;height:25px;border-radius:50%;background:#1fa971;border:3px solid #fff;color:#fff;display:grid;place-items:center;font-size:14px">${icon("check")}</b></span>`).join("")}</div>`);
  const ring = tr.firstElementChild, at = V ? [[716, 138]] : [[110, 880], [1180, 880], [1510, 48]];
  set(tr, { x: at[0][0], y: at[0][1], o: 0, s: .8 }); to(tr, 18.9, .3, { o: 1 }, "linear"); to(tr, 18.9, .7, { s: 1 }, "pop");
  if (!V) [[25.7, 26.9, 1], [33.6, 34.7, 2]].forEach(([a, b, i]) => { to(tr, a, .25, { o: 0 }, "linear"); to(tr, a + .3, .01, { x: at[i][0], y: at[i][1] }, "linear"); to(tr, b, .35, { o: 1 }, "linear"); });
  to(tr, 41.6, .3, { o: 0 }, "linear");
  set(ring, { x: 0 }); [1, 2, 3].forEach((i) => to(ring, hand[i], .6, { x: 72 * i }, "inOut"));
  $$("span", tr).forEach((e, i) => { const [img, tick] = e.children; pop(tick, [24.3, 31.3, 36.9, 41.2][i], .5, .2); hook((t) => { if (t > 18 && t < 42) img.style.opacity = lerp(.42, 1, clamp((t - hand[i]) / .4)); }); });
}

/* ---------- 4 · 18–26 s: Sales ---------- */
head(18.35, 25.75, { x: 110, y: 330, who: "sales", eyebrow: "Sales · your inquiries", lines: ln("Every inquiry") + ln("gets an answer.", 1), size: 92, sub: "Quoted from the prices you publish, and followed up until they reply." , w: 600 });
if (!V) to(R.sales, 17.95, .95, { x: 1436, y: 420, r: 3.5, s: .9 }, "glide");
const chat = add(`<div class="win abs" style="left:852px;top:128px;width:604px;height:824px"><div class="wh"><span class="pn" style="width:50px;height:50px;background:#e2edff;color:#2b61c4;font-size:20px">EL</span><span>Erin L.</span><span class="t2" style="margin:3px 0 0">New customer</span><span class="ex">EXAMPLE</span></div>
<div class="bub in" id="c1" style="left:30px;top:122px;width:470px">Hi! How much for a three-bedroom, two-bath home? Friday would be great.</div>
<div class="bub outb dots" id="c2" style="right:30px;top:270px"><i></i><i></i><i></i></div>
<div class="bub outb" id="c3" style="right:30px;top:270px;width:500px">Hi Erin! A standard clean for your home is <b>$185</b> a visit. Friday has two times open:</div>
<div id="c4" class="abs" style="right:30px;top:400px;display:flex;gap:12px"><span class="chip violet" id="c4a" style="font-size:23px;padding:12px 20px;border-radius:17px">Fri, 9 AM</span><span class="chip violet" style="font-size:23px;padding:12px 20px;border-radius:17px">Fri, 1 PM</span></div>
<div class="bub in" id="c5" style="left:30px;top:486px">9 AM is perfect!</div>
<div class="row" id="c6" style="position:absolute;left:30px;right:30px;bottom:140px"><div class="ic" style="background:#e3f7ed;color:#0c7a4d">${icon("calendar-blank")}</div><div><b>Friday, 9 AM</b><small>Handed to Dispatch</small></div><div class="chips"><span class="chip green">${icon("check")}Booked</span></div></div>
<div class="abs" style="left:30px;right:30px;bottom:32px;height:70px;border-radius:22px;background:#f7f5fc;border:1.5px solid #ebe8f4;display:flex;align-items:center;padding:0 24px;font-size:21px;color:#8b88a0;letter-spacing:-.01em">Sales is handling this conversation</div></div>`);
vp(chat, 113, 646, 1.22, { width: 700, height: 690 });
if (V) { chat.lastElementChild.style.display = "none"; $("#c6").style.bottom = "34px"; $("#c1").style.width = $("#c3").style.width = "540px"; }
enter(chat, 18.15, { y: V ? 900 : 560, dur: 1.1, r: -3 }); tilt(chat, 18.15, 25.5); sweep(chat, 24.0, "70,197,150", .22);
pop($("#c1"), 18.75, .5, .6);
const c2 = $("#c2"); pop(c2, 19.8, .4, .5); to(c2, 20.62, .08, { o: 0 }, "linear");
const dotsAt = (el, a, b) => hook((t) => { if (t > a && t < b) $$("i", el).forEach((d, i) => (d.style.transform = `translateY(${-6 * Math.max(0, Math.sin((t * 2.2 - i * .16) * Math.PI * 2))}px)`)); });
dotsAt(c2, 19.7, 20.8);
pop($("#c3"), 20.65, .5, .7); pop($("#c4"), 21.15, .5, .7); pop($("#c5"), 22.5, .5, .6);
const c4a = $("#c4a"); set(c4a, { s: 1 }); to(c4a, 22.6, .12, { s: .92 }, "out"); to(c4a, 22.72, .4, { s: 1 }, "pop");
hook((t) => { const on = t > 22.66; c4a.style.background = on ? "#6838ef" : ""; c4a.style.color = on ? "#fff" : ""; });
enter($("#c6"), 23.5, { y: 40, dur: .8 }); pop($("#c6 .chip"), 23.95, .5, .3); burst($("#c6 .chip"), 24.02);
/* the quote builds itself; the role card tucks in behind it */
if (!V) to(R.sales, 19.95, .8, { x: 1475, y: 120, r: 5, s: .74 }, "glide");
const quote = add(`<div class="win abs" style="left:1464px;top:462px;width:376px;height:424px"><div class="wh" style="height:82px;font-size:27px;padding:0 28px">${icon("receipt")}<span>Quote</span><span class="ex" style="font-size:15px">EXAMPLE</span></div>
<div style="padding:12px 28px">${[["Standard clean", "$120"], ["2 extra bedrooms", "$40"], ["1 extra bathroom", "$25"]].map(([a, b]) => `<div class="qr" style="display:flex;justify-content:space-between;font-size:23px;letter-spacing:-.02em;padding:15px 0;color:#55506a;border-bottom:1.5px solid #f0eef6"><span>${a}</span><b style="color:#16122a;font-weight:600">${b}</b></div>`).join("")}
<div style="display:flex;justify-content:space-between;align-items:baseline;padding-top:20px"><span style="font-size:24px;font-weight:600;letter-spacing:-.02em">Per visit</span><b id="tot" class="grad" style="font-size:62px;letter-spacing:-.05em;font-weight:720;font-variant-numeric:tabular-nums;padding-right:4px">$0</b></div></div></div>`);
vp(quote, 84, 1086, 1.08);
set(quote, { o: 0, x: V ? -520 : 420, y: 60, r: V ? -12 : 12 }); to(quote, 19.75, .2, { o: 1 }, "linear"); to(quote, 19.75, 1, { x: 0, y: 0, r: V ? -2.4 : 2.4 }, "expo"); sweep(quote, 21.0);
$$(".qr", quote).forEach((q, i) => enter(q, 20.05 + i * .14, { y: 0, x: 40, dur: .6 }));
hook((t) => { if (t > 18 && t < 27) { const a = [[20.1, 120], [20.24, 40], [20.38, 25]]; $("#tot").textContent = "$" + Math.round(a.reduce((s, [q, v]) => s + v * Ez.out(clamp((t - q) / .6)), 0)); } });
to(chat, 25.6, .5, { y: V ? 1150 : -1050, r: -4 }, "in"); if (V) to(quote, 22.05, .45, { y: 800, r: -14 }, "in"); else to(quote, 25.66, .5, { y: -1100, r: 10 }, "in"); to(R.sales, 25.7, .5, { y: V ? 2600 : -800, r: 12 }, "in");
to(R.sales, 26.3, .01, { o: 0 }, "linear"); to(chat, 26.3, .01, { o: 0 }, "linear"); to(quote, 26.3, .01, { o: 0 }, "linear");

/* ---------- 5 · 26–34 s: Dispatch ---------- */
if (!V) { toL(25.65, .3, { o: 0 }, "linear"); toL(26.1, .01, { x: 1168 }, "linear"); toL(26.5, .4, { o: 1 }, "linear"); }
head(26.4, 33.75, { x: 1180, y: 330, who: "dispatch", eyebrow: "Dispatch · your schedule", lines: ln("Jo calls out.") + ln("The job’s covered.", 1), size: 80, sub: "Dispatch texts your available cleaners, in your order. They accept from the text.", w: 600 });
const OK = V ? 31.3 : 30.95; // the moment the job is covered; the Reel lets the phone clear first
const visit = add(`<div class="win abs" style="left:112px;top:128px;width:616px;height:824px"><div class="wh">${icon("calendar-blank")}<span>Thursday, 9 AM</span><span class="ex">EXAMPLE</span></div>
<div style="position:absolute;left:30px;right:30px;top:118px;height:136px;border-radius:26px;overflow:hidden" id="vb"><div class="g-amber" style="position:absolute;inset:0"></div><div class="g-green" id="vg" style="position:absolute;inset:0"></div><div style="position:absolute;left:28px;top:30px"><b class="t1" style="font-size:30px">Standard clean</b><span class="t2" style="color:#4b4468;font-size:22px">214 Oak Street</span></div><div class="chips" style="position:absolute;right:26px;top:46px"><span class="chip amber" id="v1">Uncovered</span><span class="chip violet" id="v2">Offer sent</span><span class="chip green" id="v3">${icon("check")}Covered</span></div></div>
<div class="t2 abs" style="left:34px;top:282px;font-weight:560;color:#8b88a0">Your offer order</div>
<div id="cr" class="abs" style="left:30px;right:30px;top:324px;display:grid;gap:14px">
${[["PS", "#efe9ff", "#4a2bb0", "Priya S.", "Free Thursday morning"], ["LR", "#e2edff", "#2b61c4", "Luis R.", "Free from 9 AM"], ["SW", "#f1f0f6", "#77738b", "Sam W.", "Not enough time between jobs"]].map(([a, b, c, n, d], i) => `<div class="row"><span class="pn" style="background:${b};color:${c}">${a}</span><div><b>${n}</b><small>${d}</small></div><div class="chips">${i === 0 ? `<span class="chip violet">Offered</span><span class="chip green">${icon("check")}Accepted</span>` : `<span class="chip gray">${i === 1 ? "Next" : "Ruled out"}</span>`}</div></div>`).join("")}</div>
<div class="abs" id="vl" style="left:30px;right:30px;bottom:32px;height:88px;border-radius:24px;background:#f7f5fc;border:1.5px solid #ebe8f4;display:flex;align-items:center;gap:18px;padding:0 20px"><img class="av" src="${av("dispatch")}" style="width:54px;height:54px"><div class="chips" style="margin:0;justify-items:start;font-size:22px;color:#4d4962;letter-spacing:-.018em"><span id="l1">Jo is out. Checking who’s free.</span><span id="l2">Texted Priya. Luis is next.</span><span id="l3">Covered. Customer’s time unchanged.</span></div></div></div>`);
vp(visit, 113, 646, 1.22, { width: 700, height: 690 }); if (V) { $("#vl").style.display = "none"; $("#cr").style.gap = "12px"; }
set(visit, { o: 1, x: 300, y: V ? 1250 : 1050, r: 3 }); tilt(visit, 26.32, 33.5, { ry: 7 }); sweep(visit, OK + .1, "70,197,150", .24); to(visit, 26.32, 1.05, { x: 0, y: 0, r: 0 }, "expo");
$$("#cr .row").forEach((r, i) => enter(r, 26.85 + i * .11, { y: 50, dur: .8 }));
pop($("#v1"), 26.9, .5, .4); to($("#v1"), 28.4, .12, { o: 0 }, "linear"); pop($("#v2"), 28.45, .45, .6); to($("#v2"), OK, .12, { o: 0 }, "linear"); pop($("#v3"), OK + .05, .6, .4);
set($("#vg"), { o: 0 }); to($("#vg"), OK, .6, { o: 1 }, "soft");
$$("#cr .row").forEach((r, i) => { const c = $$(".chip", r); if (i === 0) { pop(c[0], 28.45, .45, .4); to(c[0], OK - .05, .1, { o: 0 }, "linear"); pop(c[1], OK, .55, .4); burst(c[1], OK + .07, undefined, 20, 150); } else pop(c[0], 27.5 + i * .12, .45, .4); });
[["#l1", 27.1, 28.35], ["#l2", 28.45, 30.9], ["#l3", 31, 0]].forEach(([q, a, b]) => { enter($(q), a, { y: 22, dur: .5 }); if (b) { to($(q), b, .16, { o: 0, y: -14 }, "linear"); } });
hook((t) => { if (t > 26 && t < 35) { const r = $("#cr .row"), k = clamp((t - 28.4) / .3) , g = clamp((t - OK) / .3); r.style.borderColor = g > .5 ? "#9fdcc0" : k > .5 ? "#bca6ff" : ""; r.style.boxShadow = `0 0 0 ${5 * k}px rgba(${g > .5 ? "70,197,150" : "124,85,247"},.13)`; } });
const phone = add(`<div class="abs" style="left:742px;top:200px;width:340px;height:696px;border-radius:62px;background:#120d26;box-shadow:0 60px 100px -26px rgba(18,6,70,.65),0 0 0 2px #342a5c;padding:12px"><div style="position:relative;width:100%;height:100%;border-radius:51px;background:#fff;overflow:hidden">
<div style="position:absolute;left:50%;top:14px;width:96px;height:27px;margin-left:-48px;border-radius:20px;background:#120d26"></div>
<div style="position:absolute;top:62px;left:0;right:0;text-align:center;border-bottom:1.5px solid #efedf5;padding-bottom:16px"><span class="pn" style="background:linear-gradient(140deg,#c9b8ff,#7a50f5 45%,#4c25c4);margin:0 auto;width:52px;height:52px"><svg width="22" height="38" viewBox="0 0 58 100"><path fill="#fff" d="${LOGO.mark}"/></svg></span><div style="font-size:18px;font-weight:600;letter-spacing:-.02em;margin-top:8px">Your cleaning company</div></div>
<div class="bub in" id="p1" style="left:16px;right:26px;top:192px;font-size:20.5px;padding:16px 19px;border-radius:23px;border-bottom-left-radius:8px">Hi Priya, can you take Thursday at 9 AM? Standard clean, 214 Oak Street.<div class="btn prim" id="pb" style="height:58px;font-size:21px;border-radius:16px;margin-top:15px">Accept visit</div></div>
<div class="bub outb" id="p2" style="right:16px;top:424px;font-size:20.5px;padding:15px 20px;border-radius:23px;border-bottom-right-radius:8px;background:linear-gradient(135deg,#2fb583,#138a5c)">Accepted</div>
<div class="bub in" id="p3" style="left:16px;top:496px;width:240px;font-size:20.5px;padding:16px 19px;border-radius:23px;border-bottom-left-radius:8px">You’re confirmed for Thursday, 9 AM.</div></div></div>`);
vp(phone, 302, 666, 1.4, { height: 588 });
set(phone, { o: 0, x: V ? 0 : 380, y: V ? 800 : 160, r: 16 }); to(phone, 28.3, .15, { o: 1 }, "linear"); to(phone, 28.3, 1.0, { x: 0, y: 0, r: V ? 2 : 4 }, "expo"); sweep($("#p1"), 29.3, "139,102,255", .16);
pop($("#p1"), 28.85, .5, .6); pop($("#p2"), V ? 30.58 : 30.75, .5, .5); if (V) $("#p3").remove(); else pop($("#p3"), 31.35, .5, .6);
const pb = $("#pb"); set(pb, { s: 1 }); to(pb, 30.4, .1, { s: .93 }, "out"); to(pb, 30.52, .4, { s: 1 }, "pop");
const tap = add(`<div class="abs" style="left:858px;top:556px;width:92px;height:92px;border-radius:50%;background:rgba(18,13,38,.3);border:3px solid rgba(255,255,255,.9)"></div>`);
vp(tap, 490, 1096);
set(tap, { o: 0, x: 170, y: 240, s: 1.25 }); to(tap, 29.75, .2, { o: 1 }, "linear"); to(tap, 29.75, .6, { x: 0, y: 0 }, "inOut"); to(tap, 30.36, .1, { s: .74 }, "out"); to(tap, 30.48, .5, { s: 1.9 }, "out"); to(tap, 30.48, .3, { o: 0 }, "linear");
/* covered: a ring leaves the visit block */
for (let i = 0; i < 2; i++) { const r = add(`<div class="abs" style="left:142px;top:246px;width:556px;height:136px;border-radius:26px;border:4px solid #46c596"></div>`); vp(r, 149, 790, 1, { width: 781, height: 166 }); set(r, { o: 0, s: 1 }); to(r, OK + .05 + i * .12, .02, { o: .9 }, "linear"); to(r, OK + .07 + i * .12, .8, { s: 1.16 + i * .06, o: 0 }, "out"); }
to(visit, 33.6, .5, { y: 1100, r: -5 }, "in"); if (V) to(phone, 30.86, .48, { y: 1050, r: 12 }, "in"); else to(phone, 33.66, .5, { y: 1150, r: 18 }, "in"); to(visit, 34.3, .01, { o: 0 }, "linear"); to(phone, 34.3, .01, { o: 0 }, "linear");

/* ---------- 6 · 34–42 s: Recruiter, then Care ---------- */
if (!V) { toL(33.65, .25, { o: 0 }, "linear"); toL(34, .01, { x: HEAD.x }, "linear"); toL(34.3, .4, { o: 1 }, "linear"); }
head(34.35, 37.7, { x: 110, y: 152, who: "recruiter", vs: 100, eyebrow: "Recruiter · your hiring", lines: one("Applicants screened.", "Interviews booked."), size: 100, gap: 30 });
head(38.2, 41.7, { x: 110, y: 152, who: "customer-care", eyebrow: "Care · your clients", lines: one("Every client text,", "answered."), size: 100, gap: 30 });
const s6 = add(`<div class="layer"></div>`);
const hire = add(`<div class="win abs" style="left:130px;top:504px;width:700px;height:640px"><div class="wh">${icon("user-plus")}<span>Hiring inbox</span><span class="ex">EXAMPLE</span></div><div style="padding:26px 30px;display:grid;gap:14px">
${[["NK", "#ddf6ea", "#0c7a4d", "Nia K.", "Three years, residential", "Meets requirements", "green"], ["TB", "#efe9ff", "#4a2bb0", "Theo B.", "Own transport, weekdays", "Meets requirements", "green"], ["AM", "#fff0d4", "#a35c08", "Ana M.", "Application unfinished", "Reminder sent", "violet"], ["CV", "#e2edff", "#2b61c4", "Cole V.", "Mornings only", "Screening", "gray"]].map(([a, b, c, n, d, s, k]) => `<div class="row"><span class="pn" style="background:${b};color:${c}">${a}</span><div><b>${n}</b><small>${d}</small></div><div class="chips"><span class="chip ${k}">${k === "green" ? icon("check") : ""}${s}</span></div></div>`).join("")}</div></div>`, s6);
vp(hire, 113, 650, 1.22, { height: 606 }); const UP = V ? 1150 : 760, SIDE = V ? 1300 : 2000; tilt(hire, 34.25, 37.7);
set(hire, { y: UP, r: -2, o: 1, x: 0 }); to(hire, 34.25, 1.05, { y: 0, r: 0 }, "expo");
$$(".row", hire).forEach((r, i) => { enter(r, 34.7 + i * .1, { y: 50, dur: .8 }); pop($(".chip", r), 35.1 + i * .25, .5, .35); });
const cal = add(`<div class="win abs" style="left:884px;top:560px;width:520px;height:600px"><div class="wh">${icon("calendar-blank")}<span>Your open times</span></div><div style="padding:26px 28px;display:grid;gap:14px">
${[["Thursday, 2:00", "Nia K."], ["Friday, 10:00", "Theo B."], ["Friday, 11:30", ""], ["Monday, 9:00", ""]].map(([a, b]) => `<div class="row" style="padding:0 22px"><div><b>${a}</b><small>Interview</small></div><div class="chips"><span class="chip gray">Open</span>${b ? `<span class="chip green">${icon("check")}${b}</span>` : ""}</div></div>`).join("")}</div></div>`, s6);
vp(cal, 356, 1062, 1.18, { height: 354 }); if (V) $$(".row", cal).slice(2).forEach((r) => r.remove());
set(cal, { y: UP, r: 6, o: 1, x: 0 }); to(cal, V ? 35.75 : 34.4, 1.1, { y: 0, r: 1.6 }, "expo"); sweep(cal, 36.6, "70,197,150", .2);
$$(".row", cal).forEach((r, i) => { const c = $$(".chip", r); if (c[1]) { set(c[0], { o: 1 }); to(c[0], 36.1 + i * .4, .1, { o: 0 }, "linear"); pop(c[1], 36.15 + i * .4, .55, .3); burst(c[1], 36.2 + i * .4, undefined, 12, 90); } });
R.r2 = role("recruiter", s6); R.r2.style.cssText += "left:1418px;top:500px"; if (V) R.r2.style.display = "none"; set(R.r2, { y: 800, r: 14, o: 1, x: 0 }); to(R.r2, 34.5, 1.1, { y: 0, r: 4 }, "expo");
[hire, cal, R.r2].forEach((e, i) => { to(e, 37.75 + i * .05, .85, { x: -SIDE }, "inOut"); });
const cw = add(`<div class="win abs" style="left:130px;top:504px;width:700px;height:640px"><div class="wh"><span class="pn" style="width:50px;height:50px;background:#ffe5ea;color:#b52d4e;font-size:20px">DR</span><span>Dana R.</span><span class="t2" style="margin:3px 0 0">Client</span><span class="ex">EXAMPLE</span></div>
<div class="bub in" id="d1" style="left:30px;top:124px;width:470px">Can we move Friday’s clean to Monday morning?</div>
<div class="bub outb dots" id="d2" style="right:30px;top:246px"><i></i><i></i><i></i></div>
<div class="bub outb" id="d3" style="right:30px;top:246px;width:480px;background:#f7f3ff;color:#3c219c;box-shadow:inset 0 0 0 2px #cbb9ff">Hi Dana! Monday at 10 AM works, same price and no change fee.</div>
<div class="row" id="d4" style="position:absolute;left:30px;right:30px;top:388px"><div class="ic">${icon("calendar-blank")}</div><div><b>Move to Monday, 10 AM</b><small>Reply drafted. Nothing sent yet.</small></div><div class="chips"><span class="chip amber">${icon("hand-palm")}Needs you</span></div></div></div>`, s6);
const rec = add(`<div class="win abs" style="left:884px;top:560px;width:520px;height:600px"><div class="wh">${icon("clipboard-text")}<span>Visit record</span></div><div style="padding:14px 30px">${[["Service", "Standard clean"], ["Repeats", "Every 2 weeks"], ["Booked", "Friday, 11 AM"], ["Change notice", "24 hours"], ["Price", "$185"]].map(([a, b]) => `<div class="rr" style="display:flex;justify-content:space-between;font-size:24.5px;letter-spacing:-.02em;padding:19px 10px;border-bottom:1.5px solid #f0eef6;border-radius:12px"><span style="color:#77738b">${a}</span><b style="font-weight:600">${b}</b></div>`).join("")}</div></div>`, s6);
R.c2 = role("customer-care", s6); R.c2.style.cssText += "left:1418px;top:500px";
if (V) R.c2.style.display = "none"; vp(cw, 113, 690, 1.22, { height: 526 }); vp(rec, 380, 1090, 1.16, { width: 540, height: 336 }); if (V) $$(".rr", rec).slice(0, 2).forEach((r) => r.remove());
[[cw, 0], [rec, 1.6], [R.c2, 4]].forEach(([e, r], i) => { set(e, { x: SIDE, r, o: 1, y: 0, s: 1 }); to(e, V && i ? 38.75 : 37.8 + i * .06, .95, { x: 0 }, V && i ? "expo" : "inOut"); });
if (V) to(rec, 40.02, .45, { y: 900, r: 9 }, "in"); sweep(cw, 41.0, "240,182,74", .2);
pop($("#d1"), 38.75, .5, .6); pop($("#d2"), 39.2, .4, .5); to($("#d2"), 40.05, .08, { o: 0 }, "linear"); dotsAt($("#d2"), 39, 40.2); pop($("#d3"), 40.1, .5, .7); enter($("#d4"), 40.6, { y: 40, dur: .8 }); pop($("#d4 .chip"), 40.95, .55, .3);
hook((t) => { if (t > 38 && t < 43) $$(".rr", rec).forEach((r, i) => { const a = 39.2 + i * .2, k = clamp((t - a) / .15) * (1 - clamp((t - a - .35) / .3)); r.style.background = `rgba(124,85,247,${.13 * k})`; }); });
[cw, rec, R.c2].forEach((e, i) => { to(e, 41.65 + i * .04, .5, { y: UP, r: [-4, 8, 14][i] }, "in"); }); to(s6, 42.3, .01, { o: 0 }, "linear");

hook((t) => { s6.style.clipPath = t > 37.6 && t < 39 ? V ? (t < 37.7 || t > 38.95 ? "none" : `inset(0 ${W - val(panel, "l", t) - val(panel, "w", t)}px -200px ${val(panel, "l", t)}px)`) : "inset(430px 60px -200px 60px round 72px)" : "none"; });

/* ---------- 7 · 42–48 s: you set the rules ---------- */

const s7 = add(`<div class="layer"></div>`);
const rt = add(`<div class="h white abs" style="left:0;right:0;top:${V ? 262 : 150}px;text-align:center;font-size:${V ? 156 : 128}px">${(V ? ["You set", "the rules."] : ["You set the rules."]).map((l) => `<span class="ln" style="display:${V ? "block" : "inline-block"}"><span>${l}</span></span>`).join("")}</div>`, s7);
$$(".ln > span", rt).forEach((l, i) => from(l, 42.35 + i * .1, .95, { y: 210 }, "expo"));
const LV = ["Off", "Ask me first", "Act and notify me", "Act automatically"], LX = [[0, 210], [210, 290], [500, 360], [860, 340]];
const dial = add(`<div class="abs" style="left:350px;top:352px;width:1220px;height:104px;border-radius:32px;background:rgba(255,255,255,.1);box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.18)"><div id="kn" class="abs" style="top:10px;height:84px;border-radius:24px;background:#fff;box-shadow:0 14px 34px -8px rgba(0,0,0,.5);left:10px"></div>${LV.map((l, i) => `<span class="lv abs" style="left:${10 + LX[i][0]}px;width:${LX[i][1]}px;top:10px;line-height:84px;text-align:center;font-size:31px;font-weight:600;letter-spacing:-.03em">${l}</span>`).join("")}</div>`, s7);
if (V) { dial.style.cssText = "left:150px;top:628px;width:780px;height:392px;border-radius:44px;background:rgba(255,255,255,.1);box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.18)"; $$(".lv", dial).forEach((l, i) => (l.style.cssText = `left:12px;width:756px;top:${12 + 92 * i}px;line-height:92px;text-align:center;font-size:41px;font-weight:600;letter-spacing:-.03em`)); $("#kn").style.cssText += ";left:12px;top:12px;width:756px;height:92px;border-radius:33px"; }
enter(dial, 42.7, { y: 70, dur: .9 });
const kn = $("#kn"); set(kn, V ? { y: 0 } : { x: 0, w: 210 }); [[43.0, 1], [43.5, 2], [44.0, 1]].forEach(([t, i]) => to(kn, t, .42, V ? { y: 92 * i } : { x: LX[i][0], w: LX[i][1] }, "inOut"));
hook((t) => { if (t > 42 && t < 49) { const x = V ? 0 : val(kn, "x", t), w = V ? 0 : val(kn, "w", t), y = V ? val(kn, "y", t) : 0; $$(".lv", dial).forEach((l, i) => { const c = LX[i][0] + LX[i][1] / 2, k = V ? clamp(1.2 - Math.abs(92 * i - y) / 70) : clamp(1.25 - Math.abs(c - x - w / 2) / 150); l.style.color = `rgb(${[255, 255, 255].map((v, n) => Math.round(lerp(v, [64, 30, 168][n], k))).join()})`; l.style.opacity = lerp(.72, 1, k); }); } });
const ask = add(`<div class="win abs" style="left:540px;top:536px;width:840px;height:404px"><div style="position:absolute;left:36px;top:32px;right:36px;display:flex;align-items:center;gap:20px"><img class="av" src="${av("sales")}" style="width:72px;height:72px"><div><b class="t1" style="font-size:29px">Maria asked for 20% off</b><span class="t2" style="font-size:23px">Your limit is 10%, so Sales is asking you.</span></div><div class="chips"><span class="chip amber" id="a1">Needs you</span><span class="chip green" id="a2">${icon("check")}Approved</span></div></div>
<div class="abs" style="left:36px;right:36px;top:158px"><div style="height:22px;border-radius:11px;background:#f0eef7;position:relative"><div id="bar" class="abs" style="left:0;top:0;height:22px;border-radius:11px;background:linear-gradient(90deg,#9b7bff,#6838ef)"></div><div class="abs" style="left:50%;top:-10px;width:4px;margin-left:-2px;height:42px;border-radius:2px;background:#16122a"></div></div><div style="position:relative;height:34px;font-size:21px;color:#77738b;margin-top:20px;letter-spacing:-.01em"><span class="abs" style="left:0">0%</span><span class="abs" style="left:50%;transform:translateX(-50%);color:#16122a;font-weight:600">Your limit, 10%</span><span class="abs" style="right:0">20%</span></div></div>
<div class="abs" style="left:36px;right:36px;bottom:36px;display:grid;grid-template-columns:1fr 1fr;gap:18px"><div class="btn prim" id="ok" style="height:84px;font-size:28px">Offer 10%</div><div class="btn sec" style="height:84px;font-size:28px">Keep my price</div></div></div>`, s7);
vp(ask, 90, 1052, 1.07);
set(ask, { persp: 1600, o: 0, y: 420, rx: -30, s: .92 }); to(ask, 43.5, .2, { o: 1 }, "linear"); to(ask, 43.5, 1.1, { y: 0, rx: 0, s: 1 }, "expo");
const bar = $("#bar"); set(bar, { w: 0 }); to(bar, 44.35, .8, { w: 768 }, "inOut"); to(bar, 46.1, .6, { w: 384 }, "expo");
hook((t) => { if (t > 42 && t < 49) { const over = clamp((val(bar, "w", t) - 384) / 120); bar.style.background = over > .02 ? `linear-gradient(90deg,#9b7bff,#6838ef ${lerp(100, 48, over)}%,#f0a63a ${lerp(101, 52, over)}%)` : "linear-gradient(90deg,#9b7bff,#6838ef)"; } });
pop($("#a1"), 45.0, .5, .3); to($("#a1"), 46.05, .1, { o: 0 }, "linear"); pop($("#a2"), 46.12, .6, .3); burst($("#a2"), 46.18, ["#46c596", "#c9b8ff", "#ffffff", "#f0b64a"], 22, 170); sweep(ask, 46.2, "70,197,150", .22); to(ask, 44.7, 1.6, { ry: 2.4 }, "soft"); to(ask, 46.3, 1.3, { ry: -1.5 }, "soft");
const ok = $("#ok"); set(ok, { s: 1 }); to(ok, 46.0, .09, { s: .95 }, "out"); to(ok, 46.1, .4, { s: 1 }, "pop");
const cur = add(`<svg class="abs" style="left:700px;top:852px;filter:drop-shadow(0 8px 12px rgba(20,8,70,.45))" width="58" height="62" viewBox="0 0 28 30"><path d="M4 2.5v20.3c0 .9 1.1 1.3 1.7.7l4.9-5.2 3.5 8c.2.5.8.8 1.3.5l2.6-1.1c.5-.2.8-.8.5-1.3l-3.5-7.9h7c.9 0 1.3-1.1.7-1.7L5.700 1.800C5.100 1.200 4 1.600 4 2.500z" fill="#120d26" stroke="#fff" stroke-width="1.800" stroke-linejoin="round"/></svg>`, s7);
vp(cur, 330, 1402);
set(cur, { o: 0, x: 620, y: 220, s: 1 }); to(cur, 45.05, .2, { o: 1 }, "linear"); to(cur, 45.05, .85, { x: 0, y: 0 }, "inOut"); to(cur, 45.99, .09, { s: .86 }, "out"); to(cur, 46.1, .3, { s: 1 }, "out"); to(cur, 46.7, .7, { x: 260, y: 200 }, "soft"); to(cur, 46.9, .4, { o: 0 }, "linear");
leave(rt, 47.6, { y: -90 }); leave(dial, 47.64, { y: -90 }); to(ask, 47.62, .5, { y: V ? 1000 : 640, r: 5 }, "in"); to(s7, 48.25, .01, { o: 0 }, "linear");

/* ---------- 8 · 48–56 s: we set it up, and your team reports back ---------- */

head(48.35, 51.7, { x: 110, y: 330, eyebrow: "Setup", lines: ln("We set it up.") + ln("You approve it.", 1), size: 96, sub: "Our team connects your tools and loads your prices, cleaners and rules.", w: 600 });
head(52.3, 55.7, { x: 110, y: 330, eyebrow: "Every Monday", lines: ln("Your team") + ln("reports back.", 1), size: 104, sub: "What got handled last week, and what’s waiting for you.", w: 560 });
const row = (ic, a, b, chips) => `<div class="row">${ic}<div><b>${a}</b><small>${b}</small></div><div class="chips">${chips}</div></div>`;
const st = add(`<div class="win abs" style="left:848px;top:150px;width:606px;height:600px"><div class="wh">${icon("plug")}<span>Your setup</span><span class="ex">EXAMPLE</span></div><div style="padding:24px 28px;display:grid;gap:14px">${[["envelope-simple", "Gmail", "Inquiries and hiring email", "Connected"], ["phone", "Quo", "Your business texting", "Connected"], ["calendar-blank", "Google Calendar", "Your open times", "Connected"], ["table", "Services and prices", "What Sales quotes from", "Loaded"]].map(([i, a, b, c]) => row(`<div class="ic">${icon(i)}</div>`, a, b, `<span class="chip green">${icon("check")}${c}</span>`)).join("")}</div></div>`);
vp(st, 113, 646, 1.4, { width: 610 });
tilt(st, 48.15, 51.7); sweep(st, 51.0, "70,197,150", .2);
set(st, { o: 1, y: 1000, r: -3 }); to(st, 48.15, 1.1, { y: 0, r: 0 }, "expo");
$$(".row", st).forEach((r, i) => { enter(r, 48.6 + i * .08, { y: 40, dur: .7 }); pop($(".chip", r), 49.0 + i * .5, .5, .3); });
const sc = add(`<div class="win abs" style="left:1436px;top:396px;width:392px;height:560px"><div class="wh">${icon("clipboard-text")}<span>Setup call</span></div><div style="position:absolute;left:47px;top:140px;width:3px;height:330px;background:#e6e1f7"><div id="tline" style="width:3px;background:#7c55f7;height:0"></div></div>${[["Tools connected", "By our team"], ["Prices loaded", "From what you send us"], ["Dispatch order set", "Your rules"], ["You pick each level", "Off to Act automatically"]].map(([a, b], i) => `<div class="st abs" style="left:34px;top:${124 + i * 102}px;display:flex;gap:22px"><span style="width:30px;height:30px;border-radius:50%;background:#fff;border:4px solid #7c55f7;flex:none;margin-top:3px;position:relative"><i class="dt" style="position:absolute;inset:-4px;border-radius:50%;background:#7c55f7"></i></span><div><b class="t1" style="font-size:25px">${a}</b><span class="t2" style="font-size:20.5px">${b}</span></div></div>`).join("")}</div>`);
if (V) sc.style.display = "none"; tilt(sc, 48.4, 51.7, { ry: 7 });
set(sc, { o: 1, y: 900, x: 60, r: 12 }); to(sc, 48.4, 1.1, { y: 0, x: 0, r: 3 }, "expo");
$$(".dt", sc).forEach((d, i) => pop(d, 49.1 + i * .5, .45, .1)); $$(".st", sc).forEach((d, i) => enter(d, 48.8 + i * .08, { y: 30, dur: .7 }));
const tl = $("#tline"); set(tl, { h: 0 }); to(tl, 49.1, 1.5, { h: 306 }, "linear");
to(st, 51.75, V ? .45 : .6, { y: V ? 1000 : -1000, r: 3 }, "in"); to(sc, 51.8, .6, { y: -1100, r: 9 }, "in"); to(st, 52.5, .01, { o: 0 }, "linear"); to(sc, 52.5, .01, { o: 0 }, "linear");
const wk = add(`<div class="win abs" style="left:880px;top:196px;width:760px;height:606px"><div class="wh">${icon("envelope-simple")}<span>Your weekly summary</span><span class="ex">EXAMPLE</span></div><div style="padding:25px 28px;display:grid;gap:14px">${[["sales", "Sales", "Inquiries answered and quoted", 1], ["dispatch", "Dispatch", "Call-outs offered in your order", 1], ["recruiter", "Recruiter", "Applicants screened, interviews booked", 1], ["customer-care", "Care", "A reschedule reply drafted", 0]].map(([i, a, b, d]) => row(`<img class="av" src="${av(i)}">`, a, b, d ? `<span class="chip green">${icon("check")}Done</span>` : `<span class="chip amber">Needs you</span>`)).join("")}</div></div>`);
vp(wk, 92, 650, 1.18);
tilt(wk, 52.15, 55.5); sweep(wk, 54.05, "240,182,74", .2);
set(wk, { o: 1, y: V ? 1350 : 1000, r: 3 }); to(wk, 52.15, 1.1, { y: 0, r: 0 }, "expo");
$$(".row", wk).forEach((r, i) => { enter(r, 52.55 + i * .1, { y: 46, dur: .75 }); pop($(".chip", r), 53.0 + i * .25, .5, .3); });
const mail = add(`<div class="win abs" style="left:1380px;top:838px;width:430px;height:116px;border-radius:30px;display:flex;align-items:center;gap:18px;padding:0 24px"><div class="ic" style="background:linear-gradient(140deg,#c9b8ff,#7a50f5 45%,#4c25c4);width:64px;height:64px;border-radius:19px"><svg width="22" height="38" viewBox="0 0 58 100"><path fill="#fff" d="${LOGO.mark}"/></svg></div><div><b class="t1" style="font-size:24px">Monday, 7:30 AM</b><span class="t2" style="font-size:20.5px">One thing is waiting for you</span></div></div>`);
vp(mail, 420, 1336, 1.3);
set(mail, { o: 0, y: 160, x: 60, r: 10, s: .8 }); to(mail, 53.9, .15, { o: 1 }, "linear"); to(mail, 53.9, .9, { y: 0, x: 0, r: -3, s: 1 }, "expo");
to(wk, 55.62, .5, { y: 1050, r: -4 }, "in"); to(mail, 55.6, .45, { y: 500, r: 14 }, "in"); to(wk, 56.3, .01, { o: 0 }, "linear"); to(mail, 56.2, .01, { o: 0 }, "linear");

/* ---------- 9 · 56–62 s: end card ---------- */
 toL(55.95, 1.05, V ? { x: CX - 177 * 1.5, y: 262, s: 1.5 } : { x: CX - 177 * 1.02, y: 128, s: 1.02 }, "glide");
const end = add(`<div class="h white abs" style="left:0;right:0;top:${V ? 500 : 300}px;text-align:center;font-size:${V ? 146 : 138}px">${(V ? ["Hire the whole", "back office."] : ["Hire the whole back office."]).map((l) => `<span class="ln" style="display:${V ? "block" : "inline-block"}"><span>${l}</span></span>`).join("")}</div>`);
$$(".ln > span", end).forEach((l, i) => from(l, 57.0 + i * .12, 1.0, { y: 190 }, "expo"));
const cta = add(`<div class="abs" style="left:0;right:0;top:${V ? 700 : 512}px;zoom:${V ? 1.25 : 1};display:flex;justify-content:center;gap:30px;align-items:center"><span class="btn" style="background:#fff;color:#4320b4;padding:0 42px;height:92px;border-radius:28px;font-size:35px;font-weight:650;display:flex;gap:14px;box-shadow:0 24px 50px -16px rgba(12,2,60,.6)">Book a call ${icon("arrow-right")}</span><span style="color:#fff;font-size:37px;font-weight:540;letter-spacing:-.03em">selestial.io</span></div>`);
pop(cta.children[0], 59.0, .65, .6); enter(cta.children[1], 59.2, { y: 0, x: -30 }); cta.children[0].style.position = "relative"; sweep(cta.children[0], 60.0, "139,102,255", .3);
const endL = add(`<div class="layer"></div>`);
Object.keys(ROLES).forEach((id, i) => { const c = role(id, endL); const ey = V ? [1140, 1104, 1104, 1140][i] : [754, 716, 716, 754][i]; c.style.cssText += `left:${V ? 540 + (i - 1.5) * 206 - 200 : [210, 606, 1002, 1398][i] - 45}px;top:${ey}px`; set(c, { o: 1, y: 900, r: [-16, -7, 7, 16][i] }); to(c, 56.45 + i * .1, 1.3, { y: 0, r: V ? [-9, -3, 3, 9][i] : [-4, -1.4, 1.4, 4][i] }, "expo"); sweep($(".body", c), 58.3 + i * .16, "255,255,255", .5); hook((t) => { if (t > 56) c.style.top = ey + 7 * Math.sin((t - 57) * 1.1 + i * 1.3) * clamp((t - 57.5) / 2) + "px"; }); });

/* a slow breath on the big windows, so held shots are never frozen */
[...N.map(([el], i) => [el, i * 1.4, 0, 8]), ...small.map((el, i) => [el, i * 1.1, 0, 8]), [chat, 0, 18, 26], [quote, 2, 19, 26], [visit, 1, 26, 34], [phone, 3, 28, 34], [st, 0, 48, 53], [sc, 2, 48, 53], [wk, 1, 52, 57], [mail, 3, 53, 57], [ask, 0, 43, 48], [hire, 0, 34, 39], [cal, 2, 34, 39], [R.r2, 4, 34, 39], [cw, 0, 37, 43], [rec, 2, 37, 43], [R.c2, 4, 37, 43], [R.sales, 0, 10, 26], [R.dispatch, 1.3, 10, 18.6], [R.recruiter, 2.6, 10, 18.6], [R["customer-care"], 3.9, 10, 18.6]].forEach(([el, ph, a, b]) => {
  hook((t) => { if (t >= a - .1 && t <= b) el.style.translate = `${(3 * Math.sin(t * .8 + ph)).toFixed(3)}px ${(6 * Math.sin(t * 1.05 + ph * 1.4)).toFixed(3)}px`; });
});

/* Reel captions: most people watch with the sound off. Words light up as they are spoken; lines already set as headlines are skipped. */
if (V) CAPTIONS.forEach((c) => {
  const el = add(`<div class="abs" style="left:0;right:0;top:1520px;display:flex;justify-content:center"><div class="cap">${c.words.map((w) => `<span>${w[0]}</span>`).join(" ")}</div></div>`), w = $$("span", el);
  set(el, { o: 0, y: 26, s: .94 }); to(el, c.a, .12, { o: 1 }, "linear"); to(el, c.a, .4, { y: 0, s: 1 }, "expo"); to(el, c.b - .06, .06, { o: 0 }, "linear");
  hook((t) => { if (t >= c.a - .1 && t <= c.b + .2) w.forEach((e, i) => { const k = clamp((t - c.words[i][1] + .05) / .1); e.style.opacity = lerp(.45, 1, k); }); });
});

window.DURATION = DURATION;
window.seek = (t) => TL.render(t);
window.ready = Promise.all([document.fonts.load("600 20px Inter"), ...[...document.images].map((i) => i.decode())]).then(() => TL.render(0));
if (location.hash === "#play") ready.then(() => { const s = performance.now(); (function f() { seek(((performance.now() - s) / 1000) % DURATION); requestAnimationFrame(f); })(); });
