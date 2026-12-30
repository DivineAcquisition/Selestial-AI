/* "Watch the game", 30 s at 60 fps, for 9:16 (1080x1920) and, with ?format=feed, 4:5 (1080x1350). Times are seconds on a
   120 BPM grid (a bar is 2 s). The look, the cards and the timeline engine are ../intro's; pitch.js draws the match.
   Facts and fictional records follow src/lib/marketing/scenarios.ts ("application"). */
const { set, to, from, hook, val, E: Ez, clamp, lerp } = TL;
const FEED = new URLSearchParams(location.search).get("format") === "feed";
/* One picture for both shapes. Everything that has to be read sits between y 268 and y 1248, clear of what Instagram, Facebook
   and TikTok draw over a 9:16 video. The 4:5 frame is a window onto the same picture, from CUT down. */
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

/* ---------- the violet panel: one element that becomes every scene, and the window onto the pitch ---------- */
const paper = add(`<canvas style="left:0;top:0;width:${W}px;height:${H + 8}px"></canvas>`);
const panel = add(`<div id="panel"><canvas width="90" height="160"></canvas><canvas id="pitch" style="inset:auto;width:${W}px;height:${H}px"></canvas><div id="dust"></div><canvas id="grain" style="width:${W}px;height:${H + 8}px"></canvas><div id="edge"></div></div>`);
{
  const g = $("#grain"), D = devicePixelRatio, [gw, gh] = [W * D, (H + 8) * D]; g.width = paper.width = gw; g.height = paper.height = gh;
  const c = g.getContext("2d"), im = c.createImageData(gw, gh); let s = 7;
  for (let i = 0; i < im.data.length; i += 4) { s = (s * 16807) % 2147483647; const v = (s / 2147483647) * 2 - 1; im.data[i] = im.data[i + 1] = im.data[i + 2] = v > 0 ? 255 : 0; im.data[i + 3] = Math.abs(v) * 10; }
  c.putImageData(im, 0, 0); for (let i = 3; i < im.data.length; i += 4) im.data[i] = Math.round(im.data[i] * .4); paper.getContext("2d").putImageData(im, 0, 0);
}
const hex = (h) => [1, 3, 5].map((i) => Math.pow(parseInt(h.slice(i, i + 2), 16) / 255, 2.2));
const LOOKS = { // each: colour points [x, y, colour, weight]
  hero: [[.05, .1, "#5e33e0", 1.1], [.5, .02, "#a78cff", 1], [.98, .1, "#7a50f5", 1], [.1, .95, "#3a1a9c", 1.1], [.62, .62, "#6c40ee", 1.1], [.95, .98, "#2a1272", 1.1]],
  game: [[.05, .05, "#5429d0", 1.2], [.5, .0, "#6a3df0", 1.1], [.98, .08, "#4a22c0", 1.2], [.05, .5, "#8b66ff", 1], [.6, .5, "#9d7dff", 1], [.98, .9, "#4320b4", 1.1]],
  recruit: [[.03, .03, "#cfc4ff", 1.1], [.5, .12, "#9d8bff", 1], [.98, .1, "#8fdcc4", .8], [.05, .7, "#7a50f5", 1], [.6, .6, "#5f45f0", 1], [.75, 1, "#2f1585", 1.2]],
  rules: [[.02, .05, "#23105f", 1.2], [.5, -.05, "#5a31d6", 1.1], [.98, .1, "#1d0d50", 1.2], [.05, .98, "#160a3f", 1.2], [.5, .62, "#3f1fa6", 1.1], [.98, .95, "#2a1272", 1.2]],
};
for (const k in LOOKS) LOOKS[k] = LOOKS[k].map(([x, y, c, w]) => [x, y, ...hex(c), w]);
const lookAt = [[0, "game"], [6, "recruit", .8], [14, "rules", .9], [18, "game", .8], [24, "hero", 1]];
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
const CARD = rect(40, 664, 1000, 1500, 72), LOW = rect(40, 632, 1000, 1500, 72), SMALL = rect(96, 740, 888, 1300, 110), FULL = rect(-4, -4, W + 8, H + 8, 0);
set(panel, CARD);
to(panel, 2.62, .36, rect(76, 720, 928, 1380, 96), "in"); to(panel, 2.98, .75, FULL, "expo"); // a breath in, then the pitch fills the frame
to(panel, 5.62, .4, SMALL, "in"); to(panel, 6.02, 1, LOW, "glide");
to(panel, 13.7, .34, SMALL, "in"); to(panel, 14.04, .9, FULL, "glide");
to(panel, 17.62, .42, SMALL, "in"); to(panel, 18.04, 1, LOW, "glide");
to(panel, 23.7, .34, SMALL, "in"); to(panel, 24.04, .9, FULL, "glide");

/* soft lights adrift inside the full-frame violet scenes */
{
  let n = 11; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647, box = $("#dust");
  const L = Array.from({ length: 34 }, () => { const z = rnd(), d = z > .8 ? 90 + 190 * rnd() : 4 + 12 * z; return { el: add(`<i style="position:absolute;left:0;top:0;width:${d}px;height:${d}px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,${z > .8 ? .13 : .75}) 0,rgba(255,255,255,${z > .8 ? .07 : .3}) 45%,transparent 70%)"></i>`, box), x: rnd() * W, y: rnd() * H, v: 14 + 50 * z, a: rnd() * 6.28, z }; });
  hook((t) => { const on = Math.max(clamp((t - 14.4) / .6) * (1 - clamp((t - 17.5) / .4)), clamp((t - 24.4) / .8)); box.style.opacity = on; box.style.visibility = on ? "inherit" : "hidden"; if (!on) return; for (const p of L) { const y = (((p.y - t * p.v) % (H + 320)) + H + 320) % (H + 320) - 160; p.el.style.transform = `translate(${(p.x + 46 * Math.sin(t * .35 + p.a)).toFixed(2)}px,${y.toFixed(2)}px)`; p.el.style.opacity = .55 + .45 * Math.sin(t * 1.3 + p.a * 3); } });
}
/** A band of light crosses a card once, when its job is done. */
function sweep(el, t, tint = "139,102,255", a = .2) {
  const w = add(`<div style="position:absolute;inset:0;border-radius:inherit;overflow:hidden;pointer-events:none"><div style="position:absolute;top:-30%;bottom:-30%;left:0;width:38%;background:linear-gradient(90deg,transparent,rgba(${tint},${a}),transparent)"></div></div>`, el), b = w.firstElementChild;
  set(b, { x: -400, r: 16, o: 0 }); to(b, t, .05, { o: 1 }, "linear"); to(b, t, .95, { x: 1250 }, "soft"); to(b, t + .95, .02, { o: 0 }, "linear");
}
const PARTY = ["#46c596", "#8b66ff", "#f0b64a", "#6296f3"];
/** Confetti from the middle of a chip. */
function burst(chip, t, n = 22, far = 160) {
  const box = chip.parentElement; box.style.position = box.style.position || "relative"; chip.style.position = "relative"; chip.style.zIndex = 1;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (i % 3) * .21, d = far * (.55 + .45 * ((i * 7) % 5) / 4), z = 8 + ((i * 5) % 4) * 2.6;
    const p = add(`<i style="position:absolute;left:50%;top:50%;margin:${-z / 2}px;width:${z}px;height:${i % 2 ? z : z * 2}px;border-radius:${i % 2 ? "50%" : "3px"};background:${PARTY[i % 4]}"></i>`, box);
    set(p, { o: 0, x: 0, y: 0, s: .4, r: 0 }); to(p, t, .02, { o: 1 }, "linear"); to(p, t, .95, { x: Math.cos(a) * d, r: 220 * (i % 2 ? 1 : -1) }, "expo"); to(p, t, .4, { y: Math.sin(a) * d * .8, s: 1 }, "out"); to(p, t + .4, .6, { y: Math.sin(a) * d * .8 + 46, s: .3 }, "in"); to(p, t + .7, .3, { o: 0 }, "linear");
  }
}
/** Swing a card up out of depth, then let it keep turning a little so held shots have parallax. */
const tilt = (el, t, end, { rx = 26, ry = -7, rest = 2 } = {}) => { set(el, { persp: 2000, rx, ry }); to(el, t, 1.25, { rx: 0, ry: -rest }, "expo"); to(el, t + 1.25, end - t - 1.25, { ry: rest }, "soft"); };

/* ---------- the top line: the logo, and the score ---------- */
// The ink logo sits behind the panel and the white one is clipped to it, so the colour is right wherever the edge is.
const lockup = (mark, word, parent) => add(`<div class="abs" style="left:0;top:0;transform-origin:0 0"><svg width="354.47" height="116" viewBox="0 0 354.47 116" style="overflow:visible;display:block"><path transform="translate(8 8)" fill="${mark}" d="${LOGO.mark}"/><path fill="${word}" d="${LOGO.word}"/></svg></div>`, parent);
const inkL = lockup("#5e30e0", "#211a35", stage); stage.insertBefore(inkL, panel);
const whiteBox = add(`<div class="layer"></div>`), whiteL = lockup("#fff", "#fff", whiteBox);
hook((t) => { const q = (k) => val(panel, k, t), l = q("l"), a = q("t"); whiteBox.style.clipPath = `inset(${a}px ${W - l - q("w")}px ${H - a - q("h")}px ${l}px round ${q("rad")}px)`; });
[inkL, whiteL].forEach((e) => { set(e, { x: 56, y: 262, s: .58 }); to(e, 23.95, 1.05, { x: CX - 177 * 1.16, y: 272, s: 1.16 }, "glide"); });
const BALL = "M128 24a104 104 0 1 0 0 208 104 104 0 0 0 0-208Zm0 16 24 17v24l-24 18-24-18V57ZM45 100l23-7 24 17-9 28-24 3-17-20c0-7 1-14 3-21Zm39 107-10-24 15-22h30l9 26-20 22c-9 0-17 0-24-2Zm88 0c-8 2-15 2-24 2l-20-22 9-26h30l15 22Zm42-86-17 20-24-3-9-28 24-17 23 7c2 7 3 14 3 21Z";
const score = add(`<div class="abs" style="left:0;top:0;transform-origin:100% 50%;height:72px;border-radius:36px;background:rgba(255,255,255,.96);box-shadow:0 0 0 1.5px rgba(38,20,102,.07),0 20px 40px -18px rgba(30,12,96,.5);display:flex;align-items:center;gap:15px;padding:0 26px 0 10px;white-space:nowrap;font-variant-numeric:tabular-nums"><span id="sb" style="width:52px;height:52px;border-radius:50%;display:grid;place-items:center;color:#fff"><svg width="40" height="40" viewBox="0 0 256 256" fill="currentColor"><path fill-rule="evenodd" d="${BALL}"/></svg></span><span style="display:flex;gap:9px;font-size:33px;font-weight:690;letter-spacing:-.03em"><span id="sn" style="display:inline-block">1</span><span style="color:#a29db5">–</span><span>1</span></span><span id="sm" style="font-size:28px;font-weight:520;letter-spacing:-.02em;color:#77738b"></span></div>`);
set(score, { x: 1016 - 226, y: 262, o: 1, s: 1 }); to(score, 20.5, .12, { s: 1.16 }, "out"); to(score, 20.62, .6, { s: 1 }, "spring"); to(score, 23.6, .3, { o: 0, y: 230 }, "in");
hook((t) => { const goal = t >= 20.5; $("#sn").textContent = goal ? "2" : "1"; $("#sm").textContent = `${Math.min(58, 51 + Math.floor(t * 7.4 / 20.5))}′`; const b = $("#sb"); b.style.background = goal ? "linear-gradient(140deg,#7fdcb5,#1fa971 60%,#0c7a4d)" : "linear-gradient(140deg,#a78cff,#7a50f5 45%,#4c25c4)"; b.firstElementChild.style.transform = `rotate(${(t * 70).toFixed(2)}deg)`; });

/* ---------- headlines ---------- */
const ln = (a, g) => `<span class="ln"><span${g ? ' class="grad"' : ""}>${a}</span></span>`;
/** white: for the violet; otherwise ink, for paper. still: already in place at t0. at: when each line rises, after t0. */
function head(t0, t1, { eyebrow, lines, size, top = 350, white, still, centre, at = [.12, .25, .38] }) {
  const el = add(`<div class="abs" style="left:${centre ? 0 : 60}px;${centre ? "right:0;text-align:center;" : ""}top:${top}px">${eyebrow ? `<div class="eyebrow" style="font-size:35px;margin:0 0 14px 4px"><span class="tile"></span><span>${eyebrow}</span></div>` : ""}<div class="h${white ? " white" : ""}" style="font-size:${size}px">${lines}</div></div>`);
  set(el, { o: 1 }); if (!still) $$(".ln > span", el).forEach((l, i) => from(l, t0 + at[i], .95, { y: size * 1.25 }, "expo"));
  if (t1) leave(el, t1, { y: -44, dur: .34 }); return el;
}

/* ---------- the match, seen through the panel ---------- */
const pitch = $("#pitch"), rc = pitch.getContext("2d"); pitch.width = W * devicePixelRatio; pitch.height = H * devicePixelRatio; rc.scale(devicePixelRatio, devicePixelRatio);
const SHOT = 19.9, NET = 20.5, AIM = { x: 1.72, y: 1.62, z: .95 };
const travel = (legs) => (t) => { let z = legs[0][2]; for (const [a, b, , v, w] of legs) { const d = b - a, k = clamp(t - a, 0, d); if (t < a) break; z += v * k + ((w - v) * k * k) / (2 * d); } return z; };
const runA = travel([[0, 2.7, -45, 3.6, 3.8], [2.7, 3.4, 0, 3.8, 6.4], [3.4, 6.5, 0, 6.4, 6.4]]), runM = travel([[5.8, 17.8, -50, 3.45, 3.45]]), runB = travel([[17.4, 19.6, -17.6, 4.3, 4.1], [19.6, 20.2, 0, 4.1, .6], [20.2, 21, 0, .6, 0]]);
const roll = (s) => -s / .165, S7 = { num: "7", numCol: "#5a2fdc", skin: 0, hair: 2, long: true, size: 1.14 };
hook((t) => {
  const m = t >= 6.02 && t <= 17.62, a = t < 6.02 || m, b = t > 17.62 && t < 24.7; pitch.style.visibility = a || b ? "inherit" : "hidden"; if (!a && !b) return;
  pitch.style.left = -val(panel, "l", t) + "px"; pitch.style.top = -val(panel, "t", t) + "px";
  pitch.style.maskImage = m ? "linear-gradient(transparent 1130px, #000 1330px)" : ""; // while the agent works, the match goes on below
  pitch.style.opacity = m ? Math.min(clamp((t - 6.05) / .5), 1 - clamp((t - 17.3) / .3)) * lerp(1, .5, Ez.soft(clamp((t - 13.8) / .6))) : a ? 1 - clamp((t - 5.7) / .3) : clamp((t - 17.75) / .35) * (1 - clamp((t - 23.95) / .5));
  if (a) {
    const z = m ? runM(t) : runA(t), go = m ? .25 : Ez.soft(clamp((t - 2.7) / .9)), ph = z * 2.55 + 1.4, x = .3 * Math.sin(z * .42) + .2, dash = Math.sin(ph) * .13;
    const foe = (z0, v, x0, dodge, num, skin, hair, n) => { const q = z0 - v * (m ? t - 6 : t), near = clamp((z + 5 - q) / 5); return { x: x0 + dodge * Ez.soft(near), z: q, a: Math.PI + .25 * Math.sign(-x0) * (1 - near) - .8 * Math.sign(x0) * near, run: .85, ph: t * 9.5 + n, kit: KIT.away, num, skin, hair, size: 1.16 }; };
    drawPitch(rc, {
      t, W, H, f: 1250 - 120 * go, cy: m ? (FEED ? 1452 : 1492) : 1262 - 10 * go, cheer: .12 + .5 * go, rush: m ? 0 : go * (1 - clamp((t - 5.4) / .5)), hit: null,
      cam: { x: x * .55 + .55 + .12 * Math.sin(t * .9), y: 2.15 - .25 * go, z: z - 4.55 - .25 * go - (m && FEED ? 2.1 : 0), yaw: -.07 + .025 * Math.sin(t * 1.1), pitch: .215 - .03 * go, roll: .012 * Math.sin(t * 1.3) * go },
      players: [{ ...S7, kit: KIT.home, x, z, a: .16 * Math.cos(z * .42), run: .8 + .2 * go, ph }, foe(-33, .5, -2.5, -.5, "4", 2, 0, 0), foe(-21, 1.1, 2.7, .8, "8", 3, 3, 2), foe(-13, .2, -1.7, -1.1, "5", 4, 4, 4),
        { kit: KIT.home, num: "9", numCol: "#5a2fdc", skin: 1, hair: 3, size: 1.12, x: 4.1, z: z + 4.6 + .5 * Math.sin(t), a: -.06, run: .9, ph: ph * .97 + 2 }, { kit: KIT.keeper, skin: 3, hair: 1, size: 1.24, x: .5 * Math.sin(t * 1.4), z: -.8, a: Math.PI, run: .12, ph: t * 7 }],
      ball: { x: x + .34, y: .165, z: z + .92 + dash, roll: roll(z + dash) },
    });
  } else {
    const z = runB(t), ph = z * 2.55 + .9, kick = clamp((t - (SHOT - .3)) / .62), party = Ez.soft(clamp((t - 20.52) / .4)), turn = Ez.soft(clamp((t - 20.85) / .6)), bx = .62, fly = clamp((t - SHOT) / (NET - SHOT)), x0 = .95, z0 = runB(SHOT) + .75;
    const after = Math.max(0, t - NET), drop = Math.max(.165, AIM.y - 4.6 * Math.max(0, after - .09) ** 2), bounce = after > .65 ? .34 * Math.abs(Math.sin((after - .65) * 7)) * Math.exp(-(after - .65) * 3.4) : 0;
    const bz = t < SHOT ? runB(t) + .92 + Math.sin(ph) * .1 * (1 - kick) - .17 * kick : after ? lerp(1.5, .95, clamp(after / .7)) : lerp(z0, 1.35, fly), hop = party * Math.abs(Math.sin((t - 20.7) * 6.1)) * .24 * Math.exp(-Math.max(0, t - 22.6));
    const hit = after ? { x: AIM.x, y: Math.max(.3, drop), a: .62 * Math.exp(-after * 2.6) * Math.cos(after * 9) + .22 * Math.exp(-after * 1.2), wide: 1 } : null, push = Ez.soft(clamp((t - SHOT) / .8)), back = Ez.soft(clamp((t - 20.95) / 2.6));
    const dive = Ez.out(clamp((t - 20.12) / .5));
    drawPitch(rc, {
      t, W, H, f: 1250, cy: 1262, cheer: lerp(.35, 1, clamp((t - NET) / .25)), rush: 0, hit,
      cam: { x: bx * .5 + .9 + .55 * push - .52 * back, y: 2.15 - .35 * push, z: runB(t) - 4.7 + 1.0 * push + .35 * back, yaw: -.07 + .03 * push - .05 * back, pitch: .215 - .075 * push + .03 * back, roll: after ? .02 * Math.exp(-after * 5) * Math.sin(after * 38) : 0 },
      players: [{ ...S7, kit: KIT.home, x: bx, z: z - .3 * back, a: lerp(.08, -Math.PI - .12, turn), run: (1 - clamp((t - SHOT + .3) / .3)) * .85 + party * .1, ph, kick: kick < 1 ? kick : 0, up: party, y: hop },
        { kit: KIT.keeper, skin: 3, hair: 1, size: 1.24, x: -.25 + 1.15 * dive, z: -.7, y: .55 * Math.sin(dive * Math.PI) * (dive < 1 ? 1 : 0) + .12 * dive, a: Math.PI, run: .1, ph: t * 7, lean: -1.32 * dive, up: dive },
        { kit: KIT.away, num: "5", skin: 4, hair: 4, size: 1.16, x: -2.15, z: Math.min(-6.4, z + 1.2), a: .5 + .4 * push, run: .8 * (1 - clamp((t - 20.2) / .5)), ph: t * 9 },
        { kit: KIT.home, num: "9", numCol: "#5a2fdc", skin: 1, hair: 3, size: 1.12, x: 4.3 - .5 * back, z: lerp(-9.5, -3.6, clamp((t - 17.6) / 3)), a: lerp(-.1, -1.2, turn), run: .85 * (1 - .6 * clamp((t - 22.2) / .6)), ph: t * 10.5, up: party }],
      ball: { x: t < SHOT ? bx + .33 : after ? AIM.x + .1 * clamp(after) : lerp(x0, AIM.x, fly), y: t < SHOT ? .165 : after ? drop + bounce : lerp(.165, AIM.y, fly) + .55 * Math.sin(fly * Math.PI) * .8, z: bz, roll: roll(bz) + (t > SHOT ? (t - SHOT) * 6 * Math.exp(-after * 1.5) : 0), spin: t > SHOT ? (Math.min(t, 21.4) - SHOT) * 5 : 0 },
    });
  }
});
/* paper in the air when it goes in, drawn over the pitch and under the cards */
{
  const box = add(`<div class="abs" style="left:0;top:0;width:${W}px;height:${H}px"></div>`, panel); panel.insertBefore(box, $("#grain")); hook((t) => { box.style.left = -val(panel, "l", t) + "px"; box.style.top = -val(panel, "t", t) + "px"; box.style.visibility = t > 20.4 && t < 24.2 ? "inherit" : "hidden"; });
  let n = 5; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647;
  const bits = Array.from({ length: 90 }, (_, i) => { const z = 9 + 15 * rnd(); return { el: add(`<i style="position:absolute;left:0;top:0;width:${z}px;height:${i % 3 ? z * 1.7 : z}px;border-radius:${i % 3 ? 4 : z}px;background:${["#ffffff", ...PARTY, "#d9ccff"][i % 6]}"></i>`, box), m: i % 2 ? 1 : -1, vx: 260 + 620 * rnd(), vy: 900 + 950 * rnd(), r: rnd() * 360, w: (rnd() - .5) * 900, f: 3 + 5 * rnd(), d: rnd() * .22 }; });
  hook((t) => { if (t < 20.45 || t > 24.2) return; for (const b of bits) { const q = Math.max(0, t - 20.52 - b.d), drag = (1 - Math.exp(-q * 1.7)) / 1.7, x = (b.m > 0 ? -30 : W + 30) + b.m * b.vx * drag + 24 * Math.sin(q * b.f), y = 1420 - b.vy * drag + 250 * q * q * .62; b.el.style.opacity = q > 0 ? 1 - clamp((q - 2.2) / .9) : 0; b.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) rotate(${(b.r + b.w * q).toFixed(1)}deg) scaleX(${Math.cos(q * b.f * 1.7).toFixed(3)})`; } });
}

/* ---------- 1 · 0–3 s: you need another cleaner ---------- */
head(0, 2.6, { eyebrow: "For cleaning companies with 3–15 cleaners", lines: ln("You need") + ln("another cleaner.", 1), size: 122, still: true });
const bar = (id) => `<div class="steps" id="${id}">${Array.from({ length: 6 }, () => `<span><i></i></span>`).join("")}</div>`;
const pn = (s) => `<span class="pn" id="dk" style="width:${s}px;height:${s}px;background:#ddf6ea;color:#0c7a4d;font-size:${s * .38}px">DK</span>`;
const lead = add(`<div class="msg abs" style="left:88px;top:712px;width:904px;height:164px;padding:0 34px 0 28px">${pn(96)}<div style="flex:1"><b>Dana K.<i>Applicant</i></b><div style="display:flex;align-items:center;gap:22px;margin-top:14px"><div style="width:300px">${bar("sa")}</div><p style="margin:0">Stopped halfway</p></div></div></div>`);
lead.style.zIndex = 4; $$("#sa i").forEach((e, i) => { if (i > 2) return (e.style.opacity = 0); set(e, { sx: 0 }); to(e, .62 + i * .14, .4, { sx: 1 }, "expo"); });
set(lead, { persp: 1500, o: 0, y: 90, s: .9, rx: -34, r: 0 }); to(lead, .3, .16, { o: 1 }, "linear"); to(lead, .3, .95, { y: 0, s: 1, rx: 0 }, "expo");
const tag = (a, b, side) => { const e = add(`<div class="note abs" style="${side}:64px;top:1166px;line-height:1.22">Example with<br>fictional people</div>`); set(e, { o: a ? 0 : 1 }); if (a) to(e, a, .3, { o: 1 }, "linear"); to(e, b, .2, { o: 0 }, "linear"); };
tag(0, 5.55, "left"); tag(18.3, 23.6, "right");

/* ---------- 2 · 3–6 s: watch the game ---------- */
head(2.86, 5.55, { lines: ln("Watch") + ln("the game."), size: 200, top: 336, white: true });
to(lead, 2.98, .7, { y: 86 }, "expo");
const face = add(`<span class="abs" style="left:28px;top:34px;width:96px;height:96px;border-radius:50%;background:#fff;padding:4px;box-shadow:0 8px 18px -6px rgba(30,12,96,.5)"><img src="${av("recruiter")}" style="width:100%;height:100%;border-radius:50%;display:block"></span>`, lead); pop(face, 4.3, .6, .2);
const has = add(`<span class="chip violet big abs" style="right:26px;top:22px;font-size:25px!important">Recruiter has it</span>`, lead); pop(has, 4.45, .5, .4); sweep(lead, 4.45, "139,102,255", .3);
for (let i = 0; i < 2; i++) { const r = add(`<i class="abs" style="left:28px;top:34px;width:96px;height:96px;border-radius:50%;border:4px solid #8b66ff"></i>`, lead); set(r, { o: 0, s: 1 }); to(r, 4.35 + i * .14, .02, { o: .9 }, "linear"); to(r, 4.37 + i * .14, .8, { s: 2.1 + i * .5, o: 0 }, "out"); }
to(lead, 5.6, .5, { y: 260, s: 1.06 }, "in"); to(lead, 5.92, .2, { o: 0 }, "linear");

/* ---------- 3 · 6–14 s: Recruiter follows it through ---------- */
head(6.2, 13.62, { lines: ln("Dana went quiet.") + ln("Recruiter didn’t.", 1), size: 120, at: [.12, 1.05] });
const work = add(`<div class="win abs" style="left:92px;top:684px;width:896px;height:470px"><div class="wh">${pn(54)}<span>Dana K.</span><span class="t2">Applicant</span><span class="ex">EXAMPLE</span></div>
<div class="abs" style="left:34px;right:34px;top:106px"><div class="lab"><span>Application</span><span class="chips"><span id="w0" style="font-weight:500;color:#77738b">3 of 6</span><span class="chip green" id="w1">${icon("check")}Complete</span></span></div><div style="height:8px"></div>${bar("sb6")}</div>
<div class="abs" id="w2" style="left:34px;right:34px;top:208px;display:flex;align-items:flex-end;justify-content:flex-end;gap:16px"><div class="bub outb" style="position:static;font-size:29px;padding:20px 28px;width:640px">Hi Dana! You’re halfway through your application. Here’s your link to finish it.</div><img src="${av("recruiter")}" style="width:62px;height:62px;border-radius:50%"></div>
<div class="abs" id="w3" style="left:34px;top:206px;right:34px"><div class="lab" style="height:40px">Pick an interview time</div><div style="display:flex;gap:14px;margin-top:10px"><span class="chip violet big" id="w3a">Thu, 2 PM</span><span class="chip violet big">Fri, 10 AM</span></div></div>
<div class="row abs" id="w4" style="position:absolute;left:34px;right:34px;bottom:26px;height:108px"><div class="ic" style="background:#e3f7ed;color:#0c7a4d;width:64px;height:64px;font-size:35px">${icon("calendar-blank")}</div><div><b style="font-size:31px">Interview, Thursday 2 PM</b><small style="font-size:25px">On your calendar</small></div><div class="chips" style="margin-left:36px"><span class="chip green big">${icon("check")}Booked</span></div></div></div>`);
enter(work, 5.95, { y: 900, dur: 1.1, r: -3 }); tilt(work, 5.95, 13.4); sweep(work, 13.0, "70,197,150", .22);
$$("#sb6 i").forEach((e, i) => { set(e, { sx: i < 3 ? 1 : 0 }); if (i > 2) to(e, 8.75 + (i - 3) * .24, .34, { sx: 1 }, "out"); });
hook((t) => { if (t > 5 && t < 14.5) $("#w0").textContent = `${3 + [8.9, 9.14, 9.38].filter((x) => t >= x).length} of 6`; });
set($("#w0"), { o: 1 }); to($("#w0"), 9.56, .08, { o: 0 }, "linear"); pop($("#w1"), 9.6, .5, .3);
pop($("#w2"), 7.3, .55, .7); $("#w2").style.transformOrigin = "100% 100%"; to($("#w2"), 11.0, .3, { o: 0 }, "linear"); to($("#w2"), 11.0, .34, { y: -30 }, "in");
/* the check: what the owner asked for, and nothing else */
const need = add(`<div class="win abs" style="left:58px;top:846px;width:560px;height:322px"><div class="wh" style="height:80px;font-size:29px;padding:0 30px">${icon("clipboard-text")}<span>What you require</span></div><div style="padding:14px 30px">${["Residential experience", "Own transport", "Weekday mornings"].map((x) => `<div class="need"><span class="tick">${icon("check")}</span>${x}</div>`).join("")}</div></div>`);
set(need, { o: 0, x: -700, y: 60, r: -12 }); to(need, 9.55, .2, { o: 1 }, "linear"); to(need, 9.55, 1, { x: 0, y: 0, r: -2.4 }, "expo");
$$(".tick", need).forEach((k, i) => pop(k, 10.1 + i * .24, .5, .1)); sweep(need, 10.85, "70,197,150", .24); to(need, 11.2, .5, { y: 1000, r: -14 }, "in"); to(need, 11.7, .01, { o: 0 }, "linear");
enter($("#w3"), 11.4, { y: 34, dur: .7 }); const pick = $("#w3a"); set(pick, { s: 1 }); to(pick, 12.02, .1, { s: .92 }, "out"); to(pick, 12.12, .4, { s: 1 }, "pop"); hook((t) => { const y = t > 12.08; pick.style.background = y ? "#6838ef" : ""; pick.style.color = y ? "#fff" : ""; });
enter($("#w4"), 12.35, { y: 40, dur: .7 }); pop($("#w4 .chip"), 12.85, .55, .3); burst($("#w4 .chip"), 12.92);
to(work, 13.6, .5, { y: 1250, r: -4 }, "in"); to(work, 14.2, .01, { o: 0 }, "linear");

/* ---------- 4 · 14–18 s: hiring stays with you ---------- */
head(14.2, 17.5, { lines: ln("Who gets hired?") + ln("That’s your call."), size: 126, top: 352, white: true, centre: true, at: [.12, 1.05] });
const ask = add(`<div class="win abs" style="left:110px;top:694px;width:860px;height:476px"><div class="wh">${pn(54)}<span>Dana K.</span><span class="t2">Applicant</span><span class="ex">EXAMPLE</span></div><div style="padding:18px 34px 0">${["Application complete", "Meets your requirements", "Interview booked, Thursday 2 PM"].map((x) => `<div class="need" style="height:70px;font-size:31px"><span class="tick">${icon("check")}</span>${x}</div>`).join("")}</div>
<div class="abs" id="a1" style="left:22px;right:22px;bottom:22px;height:112px;border-radius:26px;background:#fff8e8;border:1.5px solid #f7dca0;display:flex;align-items:center;gap:18px;padding:0 26px 0 14px;font-size:34px;font-weight:640;letter-spacing:-.032em"><span class="tick wait" style="width:56px;height:56px;font-size:32px">${icon("hand-palm")}</span>Hire Dana?<span class="chips"><span class="chip amber big" id="a2">You decide</span></span></div></div>`);
set(ask, { persp: 1600, o: 0, y: 420, rx: -30, s: .92, ry: 0 }); to(ask, 14.4, .2, { o: 1 }, "linear"); to(ask, 14.4, 1.1, { y: 0, rx: 0, s: 1 }, "expo"); to(ask, 15.5, 2.0, { ry: 2.4 }, "soft");
$$(".need", ask).forEach((e, i) => { enter(e, 14.65 + i * .16, { y: 0, x: 40, dur: .6 }); pop($(".tick", e), 14.8 + i * .16, .5, .1); }); enter($("#a1"), 15.5, { y: 50, dur: .7 }); pop($("#a2"), 15.85, .6, .3); sweep(ask, 16.2, "240,182,74", .24);
to(ask, 17.5, .5, { y: 1300, r: 5 }, "in"); to(ask, 18.05, .01, { o: 0 }, "linear");

/* ---------- 5 · 18–24 s: the goal ---------- */
head(18.2, 23.62, { lines: ln("And you?") + ln("You saw the goal.", 1), size: 124, top: 342, at: [.12, 2.4] });
const done = add(`<div class="msg abs" style="left:88px;top:680px;width:904px;height:148px;padding:0 28px"><img src="${av("recruiter")}" style="width:92px;height:92px;border-radius:50%"><div style="flex:1"><b>Dana’s interview is booked</b><p>Thursday, 2 PM</p></div><span class="chips"><span class="chip green big">${icon("check")}Done</span></span></div>`);
done.style.zIndex = 4; set(done, { persp: 1500, o: 0, y: 90, s: .88, rx: -36 }); to(done, 21.7, .16, { o: 1 }, "linear"); to(done, 21.7, .95, { y: 0, s: 1, rx: 0 }, "expo"); pop($(".chip", done), 22.15, .55, .3); burst($(".chip", done), 22.22, 20, 150); sweep(done, 22.3, "70,197,150", .26);
to(done, 23.55, .42, { y: -900, s: 1.1 }, "in"); to(done, 24, .01, { o: 0 }, "linear");

/* ---------- 6 · 24–30 s: end card ---------- */
const role = (id, n, sub, chip, words, tone) => add(`<div class="role abs"><div class="hd g-${tone}"></div><div class="bd"><h3>${n}</h3><div class="t2">${sub}</div><span class="chip violet">${chip}</span><p>${words}</p></div><div class="tl"><img src="${av(id)}"></div></div>`);
const what = add(`<div class="abs" style="left:0;right:0;top:432px;text-align:center;font-size:40px;font-weight:540;letter-spacing:-.03em;color:rgba(255,255,255,.88)">An AI team for cleaning companies</div>`); enter(what, 24.75, { y: 26 });
const end = add(`<div class="h white abs" style="left:0;right:0;top:512px;text-align:center;font-size:136px">${["What would you", "hand off first?"].map((l) => `<span class="ln"><span>${l}</span></span>`).join("")}</div>`); $$(".ln > span", end).forEach((l, i) => from(l, 24.5 + i * .13, 1, { y: 190 }, "expo"));
const cta = add(`<div class="abs white" style="left:0;right:0;top:848px;text-align:center"><div class="h white" style="font-size:88px">Book a call.</div><div style="font-size:42px;font-weight:520;letter-spacing:-.03em;margin-top:16px;color:rgba(255,255,255,.92)">We’ll map out your AI team.</div><div style="font-size:42px;font-weight:660;letter-spacing:-.03em;margin-top:18px">selestial.io</div></div>`); [...cta.children].forEach((e, i) => enter(e, 26.6 + [0, .7, 1.5][i], { y: 44 }));
[["sales", "Sales", "Growth · your inquiries", "Quotes", "Answers inquiries and quotes from the prices you publish.", "violet"], ["dispatch", "Dispatch", "Operations · your schedule", "Call-outs", "Offers open visits to your cleaners in your order.", "amber"], ["customer-care", "Care", "Operations · your clients", "Client texts", "Answers from the visit and invoice record.", "blue"], ["recruiter", "Recruiter", "Team · your hiring", "Hiring", "Screens applicants and books interviews into your open times.", "green"]].forEach((a, i) => {
  const c = role(...a), ey = [1210, 1174, 1174, 1210][i]; c.style.left = CX + (i - 1.5) * 206 - 200 + "px";
  set(c, { o: 0, y: 900, r: [-16, -7, 7, 16][i] }); to(c, 24.5, .02, { o: 1 }, "linear"); to(c, 24.6 + i * .1, 1.3, { y: 0, r: [-9, -3, 3, 9][i] }, "expo"); sweep(c, 26.4 + i * .16, "255,255,255", .5); hook((t) => { if (t > 24) c.style.top = ey + 7 * Math.sin((t - 25) * 1.1 + i * 1.3) * clamp((t - 25.5) / 2) + "px"; });
});

/* a slow breath on the big cards, so held shots are never frozen */
[[lead, 0, 0, 6], [work, 0, 5, 15], [need, 2, 9, 12], [ask, 1, 14, 18.4], [done, 0, 21, 24.2]].forEach(([el, ph, a, b]) => hook((t) => { if (t >= a && t <= b) el.style.translate = `${(3 * Math.sin(t * .8 + ph)).toFixed(3)}px ${(6 * Math.sin(t * 1.05 + ph * 1.4)).toFixed(3)}px`; }));

/* Most people watch with the sound off. Words light up as they are spoken; lines already set as headlines are skipped. */
CAPTIONS.forEach((c) => {
  const el = add(`<div class="abs" style="left:0;right:0;top:${c.a < 5.5 ? 992 : 1174}px;display:flex;justify-content:center"><div class="cap">${c.words.map((w) => `<span>${w[0]}</span>`).join(" ")}</div></div>`), w = $$("span", el); el.style.zIndex = 6;
  set(el, { o: 0, y: 26, s: .94 }); to(el, c.a, .12, { o: 1 }, "linear"); to(el, c.a, .4, { y: 0, s: 1 }, "expo"); to(el, c.b - .06, .06, { o: 0 }, "linear"); hook((t) => { if (t >= c.a - .1 && t <= c.b + .2) w.forEach((e, i) => { e.style.opacity = lerp(.45, 1, clamp((t - c.words[i][1] + .05) / .1)); }); });
});

// Seconds where something crosses the frame quickly: drawn with motion blur.
window.FAST = [[0, 6.9], [7.2, 7.8], [9.5, 10.6], [11.1, 12], [12.3, 13.3], [13.5, 15.6], [17.4, 23], [23.4, 26.2], [26.5, 27.4]];
window.DURATION = DURATION; window.seek = (t) => TL.render(t);
window.ready = Promise.all([document.fonts.load("600 20px Inter"), document.fonts.load("800 20px Inter"), ...[...document.images].map((i) => i.decode())]).then(() => TL.render(0));
if (location.hash === "#play") ready.then(() => { const s = performance.now(); (function f() { seek(((performance.now() - s) / 1000) % DURATION); requestAnimationFrame(f); })(); });
