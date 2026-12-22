/* "What happens on the call", a 25 s retargeting ad for people who looked at the calendar and didn't book. 1080x1920 at 60 fps.
   Times are seconds on a 120 BPM grid. What it promises is what the booking page promises: BOOKING.session and BOOK_PAGE in
   src/lib/campaign/ai-team.ts, and the 30-minute event in CAL_COM. It never says "you opened the calendar": Meta bars ads that
   imply they know something about the viewer. Everything that has to be read sits inside SAFE, clear of Facebook's interface. */
const { set, to, from, hook, val, E: Ez, clamp, lerp } = TL;
const DURATION = 25, W = 1080, H = 1920, CX = W / 2, SAFE = { l: 65, r: 1015, t: 268, b: 1248 };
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
const panel = add(`<div id="panel"><canvas width="90" height="160"></canvas><div id="dust"></div><canvas id="grain" style="width:${W}px;height:${H + 8}px"></canvas><div id="edge"></div></div>`);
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
const lookAt = [[0, "hero"], [6, "sales", .9], [10, "hero", .9], [15, "team", .9], [19, "hero", 1]];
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
const CARD = rect(40, 624, 1000, 1500, 72), LOW = rect(40, 714, 1000, 1400, 72), FULL = rect(-4, -4, W + 8, H + 8, 0);
set(panel, LOW); to(panel, 5.98, .9, CARD, "expo"); // the card stays put while the headline changes, so the call reads as one thing
to(panel, 18.7, .34, rect(96, 730, 888, 1300, 110), "in"); to(panel, 19.04, .75, FULL, "expo");
/* soft lights adrift inside the full-frame violet scenes */
{
  let n = 11; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647, box = $("#dust");
  const L = Array.from({ length: 34 }, () => { const z = rnd(), d = z > .8 ? 90 + 190 * rnd() : 4 + 12 * z; return { el: add(`<i style="position:absolute;left:0;top:0;width:${d}px;height:${d}px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,${z > .8 ? .13 : .75}) 0,rgba(255,255,255,${z > .8 ? .07 : .3}) 45%,transparent 70%)"></i>`, box), x: rnd() * W, y: rnd() * H, v: 14 + 50 * z, a: rnd() * 6.28, z }; });
  hook((t) => {
    const on = Math.max(...[[19.4, 99]].map(([a, b]) => clamp((t - a) / .7) * (1 - clamp((t - b) / .4)))); box.style.opacity = on; box.style.visibility = on ? "inherit" : "hidden"; if (!on) return;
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
  to(e, 18.9, .85, { x: CX - 177 * 1.16, y: 276, s: 1.16 }, "glide");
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

/* ---------- the call: one card that stays on screen while its agenda moves on ---------- */
const STEPS = [6, 10, 15], OUT = 18.6;
const card = add(`<div class="win abs" style="left:75px;top:0;width:930px;height:486px;overflow:hidden;z-index:3">
  <div style="display:flex;align-items:center;gap:22px;height:124px;padding:0 32px"><span style="width:80px;height:80px;border-radius:24px;background:linear-gradient(140deg,#a78cff,#6438ea 55%,#3c1fa8);display:grid;place-items:center;flex:none"><svg width="31" height="54" viewBox="0 0 58 100"><path fill="#fff" d="${LOGO.mark}"/></svg></span><div><b class="t1" style="font-size:38px">Your call with Malik</b><span class="t2" style="font-size:28px;margin-top:3px">Founder, Selestial</span></div><span style="margin-left:auto">${chip("violet", "30 minutes", "", 29)}</span></div>
  <div style="display:flex;gap:12px;padding:0 32px">${[0, 1, 2].map(() => `<i class="bar" style="flex:1;height:10px;border-radius:5px;background:#e9e4f8;overflow:hidden;display:block"><i style="display:block;height:100%;border-radius:5px;background:linear-gradient(90deg,#8b66ff,#5a2fdc);transform-origin:0 50%"></i></i>`).join("")}</div></div>`);
set(card, { persp: 1800, o: 1, y: 752, rx: 0, r: 0 }); to(card, 5.98, .9, { y: 662 }, "expo"); to(card, OUT, .4, { y: 1900, r: 6 }, "in"); to(card, OUT + .4, .01, { o: 0 }, "linear"); breathe(card, 0, OUT, 1, .7); sweep(card, 3.4, "139,102,255", .22);
$$(".bar > i", card).forEach((b, i) => { set(b, { sx: 0 }); to(b, STEPS[i] + .1, [3.8, 4.8, 3.4][i], { sx: 1 }, "linear"); });
/** One page of the agenda, under the bars. */
const page = (html, a, b) => { const el = add(`<div class="abs" style="left:32px;right:32px;top:158px;height:304px">${html}</div>`, card); set(el, { o: 1 }); hook((t) => { el.style.display = t >= a - .05 && t < b + .4 ? "" : "none"; }); if (b < OUT) leave(el, b, { x: -60, y: 0, dur: .3 }); return el; };

/* ---------- 1 · 0–6 s: what this is ---------- */
head(0, 5.62, { eyebrow: "What happens on the call", lines: ln("Thinking about") + ln("booking a call?") + ln("Here’s the plan.", 1), size: 116, gap: 14, still: true });
{
  const p = page(`<div style="font-size:50px;font-weight:680;letter-spacing:-.04em;margin-top:30px;color:#16122a">Not a generic demo.</div><div style="font-size:37px;line-height:1.36;letter-spacing:-.026em;color:#55506a;margin-top:16px">We work through your company with you,<br>and map out your AI team.</div>`, 3.35, 5.72);
  enter(p.children[0], 3.5, { x: 70, y: 0, dur: .7 }); enter(p.children[1], 3.75, { x: 70, y: 0, dur: .7 });
  const plan = page("What takes<br>your time|Your first<br>hand-off|Getting<br>started".split("|").map((w, i) => `<div class="pl abs" style="left:${i * 293}px;top:0;width:280px;height:298px;border-radius:28px;background:#f6f3fe;padding:30px 26px"><span style="display:grid;place-items:center;width:84px;height:84px;border-radius:50%;font-size:44px;font-weight:720;color:#fff;background:linear-gradient(140deg,#9b7bff,#5a2fdc)">${i + 1}</span><b style="display:block;font-size:40px;font-weight:650;letter-spacing:-.04em;line-height:1.16;margin-top:36px;white-space:nowrap">${w}</b></div>`).join(""), 0, 3.3);
  $$(".pl", plan).forEach((e, i) => { const a = 2.1 + i * .22; set(e, { s: 1, y: 0 }); to(e, a, .14, { s: 1.06, y: -8 }, "out"); to(e, a + .14, .5, { s: 1, y: 0 }, "pop"); sweep(e, a, "139,102,255", .3); });
}

/* ---------- 2 · 6–10 s: what takes your time ---------- */
head(5.94, 9.62, { eyebrow: "First", lines: ln("What takes") + ln("your time?", 1), size: 122, gap: 14, at: [.05, .2] });
const JOBS = [["sales", "Price requests"], ["dispatch", "Call-outs"], ["customer-care", "Client messages"], ["recruiter", "Hiring"]];
{
  const p = page(JOBS.map(([id, w], i) => `<div class="job abs" style="left:${(i % 2) * 441}px;top:${Math.floor(i / 2) * 156}px;width:425px;height:142px;border-radius:28px;background:#f6f3fe;display:flex;align-items:center;gap:20px;padding:0 24px"><img src="${av(id)}" style="width:88px;height:88px;border-radius:50%"><b style="font-size:35px;font-weight:640;letter-spacing:-.035em;white-space:nowrap">${w}</b></div>`).join(""), 6, 9.7);
  $$(".job", p).forEach((j, i) => { pop(j, 6.35 + i * .22, .55, .6); const g = add(`<i class="abs" style="inset:0;border-radius:28px;border:5px solid #7c55f7"></i>`, j); set(g, { o: 0 }); if (i) { to(g, 7.5 + i * .3, .1, { o: 1 }, "linear"); to(g, 7.75 + i * .3, .15, { o: 0 }, "linear"); } else { to(g, 8.85, .12, { o: 1 }, "linear"); to(j, 8.85, .14, { s: 1.05 }, "out"); to(j, 9.0, .45, { s: 1 }, "pop"); } });
}

/* ---------- 3 · 10–15 s: what you hand off first, and the rules ---------- */
head(9.94, 14.62, { eyebrow: "Then", lines: ln("What you’d") + ln("hand off first.", 1), size: 122, gap: 14, at: [.05, .2] });
{
  const p = page([["Quote from your price list", "green", "On its own", "check"], ["Discount past your limit", "amber", "Asks you first", "hand-palm"]].map(([w, tone, c, ic]) => `<div class="rule" style="display:flex;align-items:center;height:142px;margin-bottom:14px;border-radius:28px;background:#f6f3fe;padding:0 28px;position:relative"><b style="font-size:36px;font-weight:620;letter-spacing:-.035em;white-space:nowrap">${w}</b><span class="chips">${chip(tone, c, ic, 28)}</span></div>`).join(""), 10, 14.7);
  $$(".rule", p).forEach((r, i) => { const a = 10.4 + i * 1.5; enter(r, a, { x: 80, y: 0, dur: .7 }); const c = $(".chip", r); pop(c, a + .55, .55, .3); if (!i) burst(c, a + .62, undefined, 16, 120); sweep(r, a + .65, i ? "240,182,74" : "70,197,150", .28); });
}
// the four agents wait underneath; the one you would start with steps forward
JOBS.forEach(([id], i) => {
  const f = add(`<div class="abs" style="left:${CX - 115}px;top:1330px;width:230px;height:230px;border-radius:50%;background:#fff;padding:8px;box-shadow:0 34px 64px -20px rgba(20,4,84,.6);z-index:${i ? 2 : 4}"><img src="${av(id)}" style="width:100%;height:100%;border-radius:50%;display:block"></div>`), x = (i - 1.5) * 246;
  set(f, { o: 1, x, y: 0, s: 1 }); // in place from the first frame
  to(f, 10.0, .9, i ? { x: [0, 20, 208, 396][i], y: 30, s: .74 } : { x: -270, y: 30, s: 1.6 }, "expo");
  to(f, 15.0, .9, { x, y: 0, s: 1 }, "expo"); to(f, 18.5 + i * .04, .42, { y: 900 }, "in"); to(f, 18.98, .01, { o: 0 }, "linear");
  hook((t) => { if (t < 19) f.style.translate = `0 ${(8 * Math.sin(t * 1.8 + i * .9)).toFixed(2)}px`; });
});

/* ---------- 4 · 15–19 s: getting started ---------- */
head(14.94, 18.5, { eyebrow: "And", lines: ln("What it takes") + ln("to get started.", 1), size: 122, gap: 14, at: [.05, .2] });
{
  const p = page(["What setup involves", "Moving over from other software", "Which plan fits, and what it costs"].map((w) => `<div class="it" style="display:flex;align-items:center;gap:22px;height:101px;font-size:38px;font-weight:600;letter-spacing:-.034em;border-bottom:1.5px solid #f0eef6;white-space:nowrap"><span class="tk" style="width:54px;height:54px;border-radius:50%;display:grid;place-items:center;font-size:32px;color:#fff;background:linear-gradient(140deg,#9b7bff,#5a2fdc)">${icon("check")}</span><span>${w}</span></div>`).join(""), 15, 99);
  $$(".it", p).forEach((r, i) => { const a = 15.35 + i * .7; enter(r, a, { x: 60, y: 0, dur: .6 }); pop($(".tk", r), a + .12, .5, .2); });
}

/* ---------- 5 · 19–25 s: pick a time ---------- */
{
  const q = add(`<div class="h white abs" style="left:0;right:0;top:456px;text-align:center;font-size:136px">${ln("Pick a time") + ln("that suits you.")}</div>`); set(q, { o: 1 }); $$(".ln > span", q).forEach((l, i) => from(l, 19.12 + i * .13, 1.0, { y: 190 }, "expo"));
  const c = add(`<div class="abs" style="left:0;right:0;top:812px;text-align:center;color:#fff"><b style="display:block;font-size:66px;font-weight:700;letter-spacing:-.045em;line-height:1.16">30 minutes with Malik.</b><span style="display:block;font-size:46px;font-weight:540;letter-spacing:-.035em;line-height:1.24;margin-top:14px">Bring the one job you’d<br>love to hand off.</span><span style="display:block;font-size:42px;font-weight:560;letter-spacing:-.03em;margin-top:26px;color:rgba(255,255,255,.82)">selestial.io</span></div>`), [a, b, u] = c.children; pop(a, 20.0, .7, .7); enter(b, 21.0, { y: 26, dur: .8 }); enter(u, 22.6, { y: 20, dur: .8 });
  const role = (id, n, sub, ch, words, tone) => add(`<div class="role abs"><div class="hd g-${tone}"></div><div class="bd"><h3>${n}</h3><div class="t2">${sub}</div><span class="chip violet">${ch}</span><p>${words}</p></div><div class="tl"><img src="${av(id)}"></div></div>`);
  [["dispatch", "Dispatch", "Operations · your schedule", "Call-outs", "Offers open visits to your cleaners in your order.", "amber"], ["sales", "Sales", "Growth · your inquiries", "Quotes", "Answers inquiries and quotes from the prices you publish.", "violet"],
    ["customer-care", "Care", "Operations · your clients", "Client texts", "Answers clients from their visits, plans and invoices.", "blue"], ["recruiter", "Recruiter", "Team · your hiring", "Hiring", "Screens applicants and books interviews into your open times.", "green"]].forEach((d, i) => {
    const e = role(...d), ey = [1300, 1262, 1262, 1300][i]; e.style.left = CX + (i - 1.5) * 206 - 200 + "px"; e.style.top = ey + "px";
    set(e, { o: 1, y: 900, r: [-16, -7, 7, 16][i] }); to(e, 19.2 + i * .1, 1.2, { y: 0, r: [-9, -3, 3, 9][i] }, "expo"); sweep(e, 21.2 + i * .14, "255,255,255", .5); sweep(e, 23.4 + i * .14, "255,255,255", .5);
    hook((t) => { if (t > 19) e.style.top = ey + 8 * Math.sin((t - 20) * 1.1 + i * 1.3) * clamp((t - 20.5) / 2) + "px"; });
  });
}

/* Captions: most people watch with the sound off. Words light up as they are spoken; lines already set as headlines are skipped. */
CAPTIONS.forEach((c) => {
  const el = add(`<div class="abs" style="left:0;right:0;top:1168px;display:flex;justify-content:center"><div class="cap">${c.words.map((w) => `<span>${w[0]}</span>`).join(" ")}</div></div>`), w = $$("span", el); el.style.zIndex = 6;
  set(el, { o: 0, y: 26, s: .94 }); to(el, c.a, .12, { o: 1 }, "linear"); to(el, c.a, .4, { y: 0, s: 1 }, "expo"); to(el, c.b - .06, .06, { o: 0 }, "linear");
  hook((t) => { if (t >= c.a - .1 && t <= c.b + .2) w.forEach((e, i) => { const k = clamp((t - c.words[i][1] + .05) / .1); e.style.opacity = lerp(.45, 1, k); }); });
});
window.DURATION = DURATION;
window.seek = (t) => TL.render(t);
window.ready = Promise.all([document.fonts.load("600 20px Inter"), ...[...document.images].map((i) => i.decode())]).then(() => TL.render(0));
if (location.hash === "#play") ready.then(() => { const s = performance.now(); (function f() { seek(((performance.now() - s) / 1000) % DURATION); requestAnimationFrame(f); })(); });
