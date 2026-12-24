/* "Who's answering?", the Facebook Feed variation of "Hand it off": 1080x1350 (4:5), 26 s at 60 fps, on a 120 BPM grid.
   Same story, new opening line, less than half the length, told as one shot: a list of four messages that agents take, finish, and
   close up to leave the one decision that is the owner's. The point is on screen in words from the first frame, because the feed
   starts videos without sound. Facts and fictional records follow src/lib/marketing (scenarios.ts, content.ts) and hand-it-off. */
const { set, E: Ez, clamp, lerp } = TL, CAP = CAPTIONS, END = 20;
let Z = 0, now = 0; // Z: how far the times being written are moved
const to = (e, t, ...a) => TL.to(e, t + Z, ...a), from = (e, t, ...a) => TL.from(e, t + Z, ...a), val = (e, k, t) => TL.val(e, k, t + now);
const hook = (f) => { const z = Z; TL.hook((t) => { now = z; f(t - z); now = 0; }); };
const DURATION = 26, W = 1080, H = 1350, CX = W / 2, SAFE = { l: 56, r: 1024, t: 56, b: 1294 };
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
const panel = add(`<div id="panel"><canvas width="90" height="112"></canvas><div id="dust"></div><canvas id="grain" style="width:${W}px;height:${H + 8}px"></canvas><div id="edge"></div></div>`);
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
const lookAt = [[0, "drive"], [4, "hero", .9], [8, "sales", .9], [16, "team", .9], [20, "hero", 1]];
const pc = $("canvas", panel).getContext("2d"), [MW, MH] = [90, 112], pim = pc.createImageData(MW, MH);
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
const CARD = rect(40, 344, 1000, 966, 64), FULL = rect(-4, -4, W + 8, H + 8, 0);
const breath = (t, to_) => to(panel, t - .3, .34, to_, "in"); // the panel gathers itself before every change of scene
set(panel, CARD); // the list stays put while the headline changes, so the ad reads as one shot
for (const t of [4, 8, 16]) { to(panel, t - .3, .3, rect(52, 356, 976, 942, 72), "in"); to(panel, t, .7, CARD, "expo"); }
breath(END, rect(84, 404, 912, 846, 96)); to(panel, END + .04, .75, FULL, "expo");
/* soft lights adrift inside the full-frame violet scenes */
{
  let n = 11; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647, box = $("#dust");
  const L = Array.from({ length: 34 }, () => { const z = rnd(), d = z > .8 ? 90 + 190 * rnd() : 4 + 12 * z; return { el: add(`<i style="position:absolute;left:0;top:0;width:${d}px;height:${d}px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,${z > .8 ? .13 : .75}) 0,rgba(255,255,255,${z > .8 ? .07 : .3}) 45%,transparent 70%)"></i>`, box), x: rnd() * W, y: rnd() * H, v: 14 + 50 * z, a: rnd() * 6.28, z }; });
  hook((t) => {
    const on = Math.max(...[[END + .4, 99]].map(([a, b]) => clamp((t - a) / .7) * (1 - clamp((t - b) / .4)))); box.style.opacity = on; box.style.visibility = on ? "inherit" : "hidden"; if (!on) return;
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
  set(e, { x: 866, y: 54, s: .43, o: 1 }); 
  to(e, END - .1, .85, { x: CX - 177 * 1.05, y: 74, s: 1.05 }, "glide");
});
/* ---------- headlines ---------- */
const ln = (a, g) => `<span class="ln"><span${g ? ' class="grad"' : ""}>${a}</span></span>`;
/** white: for the violet; otherwise ink, for paper. still: already in place at t0. */
function head(t0, t1, { eyebrow, lines, size, who, top = SAFE.t, white, still, centre, at = [.12, .25, .38], gap = 22 }) {
  const el = add(`<div class="abs" style="left:${centre ? 0 : 56}px;${centre ? "right:0;text-align:center;" : ""}top:${top}px">${eyebrow ? `<div class="eyebrow"${white ? ' style="color:#fff"' : ""}>${who ? `<img src="${av(who)}" style="width:52px;height:52px;border-radius:50%">` : `<span class="tile"></span>`}<span>${eyebrow}</span></div>` : ""}<div class="h${white ? " white" : ""}" style="font-size:${size}px;margin-top:${gap}px">${lines}</div></div>`);
  if (eyebrow && !still) { const [ti, et] = $(".eyebrow", el).children; pop(ti, t0, .6, .1); enter(et, t0 + .08, { x: -26, y: 0, dur: .7 }); }
  set(el, { o: 1 });
  if (!still) $$(".ln > span", el).forEach((l, i) => from(l, t0 + at[i], .95, { y: size * 1.25 }, "expo"));
  if (t1) leave(el, t1, { y: -44, dur: .34 });
  return el;
}

/** A slow breath, so a held shot is never frozen. */
const breathe = (el, a, b, ph = 0, k = 1) => hook((t) => { if (t >= a && t <= b) el.style.translate = `${(3 * k * Math.sin(t * .8 + ph)).toFixed(3)}px ${(5 * k * Math.sin(t * 1.05 + ph * 1.4)).toFixed(3)}px`; });
const chip = (tone, words, ic, size = 28) => `<span class="chip ${tone}" style="font-size:${size}px;padding:${size * .4}px ${size * .72}px;border-radius:${size * .66}px;gap:${size * .35}px">${ic ? icon(ic) : ""}${words}</span>`;


/* ---------- one list, start to finish: four messages, four agents, four results, and one decision ---------- */
const pn = (who, c, px) => `<span class="pn" style="width:${px}px;height:${px}px;font-size:${px * .37}px;background:${c[0]};color:${c[1]}">${who}</span>`;
const BLUE = ["#e2edff", "#2b61c4"], AMB = ["#fff0d4", "#a35c08"], GRN = ["#dff6ea", "#0c7a4d"], PNK = ["#fbe3f0", "#a32a6d"];
const shake = (el, times, amp = 9) => hook((t) => { let k = 0; for (const a of times) if (t > a && t < a + .8) k += amp * Math.exp(-(t - a) * 6) * Math.sin((t - a) * 62); el.style.rotate = `${(k * .06).toFixed(3)}deg`; });
head(0, 3.62, { eyebrow: "For cleaning companies with 3–15 cleaners", lines: ln("Your phone won’t stop.") + ln("Who’s answering?", 1), size: 88, gap: 12, still: true });
head(3.94, 7.62, { eyebrow: "Meet Selestial", lines: ln("Hand it off to") + ln("your AI team.", 1), size: 88, gap: 12, at: [.05, .2] });
head(7.94, 14.05, { eyebrow: "Working within your rules", lines: ln("Your AI team") + ln("is on it.", 1), size: 88, gap: 12, at: [.05, .2] });
head(14.38, 15.62, { eyebrow: "Working within your rules", lines: ln("Four messages.") + ln("Four handled.", 1), size: 88, gap: 12, at: [.02, .14] });
head(15.94, 19.62, { eyebrow: "Your rules", lines: ln("One needs you.") + ln("You decide.", 1), size: 88, gap: 12, at: [.05, .9] });
const ROWS = [["JT", AMB, "Jo T.", "Cleaner", "I can’t make Thursday’s 9 AM.", "dispatch", "Dispatch", "Priya covers Thursday, 9 AM", "Your cleaner said yes", "Covered"],
  ["EL", BLUE, "Erin L.", "New customer", "How much for a three-bedroom home?", "sales", "Sales", "$185 quote sent to Erin", "From your price list", "Quoted"],
  ["DR", PNK, "Dana R.", "Client", "Can we move Friday’s clean to Monday?", "customer-care", "Care", "Dana, Monday, 10 AM", "Changed from Friday", "Moved"],
  ["TM", GRN, "Tasha M.", "Applicant", "I’d like to apply for the cleaner job.", "recruiter", "Recruiter", "Tasha, Thursday, 2 PM", "Interview, then you decide", "Booked"]];
const FLIP = [9.0, 10.75, 12.45, 14.1]; // on the word that says what happened
ROWS.forEach(([who, c, name, role, text, id, agent, done, sub, state], i) => {
  const y = 382 + i * 178, m = add(`<div class="win abs" style="left:75px;width:930px;border-radius:40px"></div>`), at = [-1, -1, .5, 1.1][i], g = 4.7 + i * .5, f = FLIP[i];
  const face = `<div style="min-width:0"><b class="t1" style="font-size:28px;font-weight:600;letter-spacing:-.02em">`;
  const a = add(`<div class="abs" style="inset:0;display:flex;align-items:center;gap:24px;padding:0 28px">${`<span class="who" style="position:relative;width:96px;height:96px;flex:none"></span>`}${face}${name}<span style="font-weight:400;color:#8a869c;margin-left:12px">${role}</span></b><span style="display:block;font-size:36px;letter-spacing:-.035em;color:#1b172d;margin-top:6px;white-space:nowrap">${text}</span></div></div>`, m);
  const b = add(`<div class="abs" style="inset:0;display:flex;align-items:center;gap:24px;padding:0 28px"><img src="${av(id)}" style="width:96px;height:96px;border-radius:50%;flex:none"><div><b class="t1" style="font-size:36px;font-weight:600;letter-spacing:-.035em">${done}</b><span class="t2" style="font-size:28px;letter-spacing:-.02em;margin-top:6px">${sub}</span></div><span class="chips">${chip("green", state, "check", 28)}</span></div>`, m);
  const slot = $(".who", a), ini = add(`<span class="abs" style="inset:0">${pn(who, c, 96)}</span>`, slot), ag = add(`<img class="abs" src="${av(id)}" style="inset:0;width:96px;height:96px;border-radius:50%">`, slot), tag = add(`<span class="abs" style="right:24px;top:18px">${chip("violet", agent + " has it", "", 24)}</span>`, a);
  set(m, { persp: 1500, o: at < 0 ? 1 : 0, y: at < 0 ? 0 : -90, r: at < 0 ? 0 : -4, s: 1, rx: 0, t: y, h: 158 }); if (at >= 0) { to(m, at, .08, { o: 1 }, "linear"); to(m, at, .55, { y: 0, r: 0 }, "pop"); }
  shake(m, [[.25, 2.3], [.8, 2.6], [1.5, 2.9], [2.0, 3.2]][i]);
  // an agent takes it
  set(ini, { o: 1 }); to(ini, g, .1, { o: 0 }, "linear"); pop(ag, g, .6, .3); pop(tag, g + .08, .5, .4); to(m, g, .12, { s: .97 }, "out"); to(m, g + .12, .5, { s: 1 }, "pop"); sweep(m, g + .05, "139,102,255", .32);
  const ring = add(`<i class="abs" style="left:28px;top:31px;width:96px;height:96px;border-radius:50%;border:6px solid #7c55f7"></i>`, m); set(ring, { o: 0, s: 1 }); to(ring, g, .02, { o: .8 }, "linear"); to(ring, g + .02, .7, { s: 1.7, o: 0 }, "out");
  // the message becomes its result
  to(m, f, .16, { rx: 90 }, "in"); to(m, f + .16, .001, { rx: -90 }, "linear"); to(m, f + .165, .45, { rx: 0 }, "pop"); set(b, { o: 0 }); to(a, f + .16, .001, { o: 0 }, "linear"); to(b, f + .16, .001, { o: 1 }, "linear"); sweep(m, f + .3, "70,197,150", .3); burst($(".chip", b), f + .3, undefined, 16, 130);
  // the list closes up to make room for the one that is yours
  to(m, 15.75 + i * .04, .7, { t: 370 + i * 122, h: 110 }, "expo"); to(m, 19.55 + i * .03, .4, { y: 1400, r: i % 2 ? 5 : -5 }, "in"); to(m, 19.98, .01, { o: 0 }, "linear"); breathe(m, 0, 20, i * .6, .5);
});
{
  const n = add(`<div class="msg abs" style="left:75px;top:0;width:930px;height:184px;gap:24px;padding:0 28px;background:linear-gradient(#fffdf7,#fff6e0);border-radius:40px">${pn("MB", PNK, 96)}<div><b style="font-size:28px">Maria B.<i>Client</i></b><p style="font-size:40px;font-weight:600;letter-spacing:-.035em;color:#16122a">20% off if I go weekly?</p><p style="font-size:28px;letter-spacing:-.02em;color:#77738b;margin-top:4px">Your limit is 10%.</p></div><span class="chips" style="margin-left:auto">${chip("amber", "Needs you", "hand-palm", 28)}</span></div>`);
  n.style.zIndex = 4; set(n, { persp: 1500, o: 0, y: 1330, rx: -30, s: .9 }); to(n, 16.2, .1, { o: 1 }, "linear"); to(n, 16.2, .9, { y: 872, rx: 0, s: 1 }, "expo"); pop($(".chip", n), 16.75, .6, .3); sweep(n, 17.1, "240,182,74", .3);
  const r = add(`<i class="abs" style="inset:-6px;border-radius:46px;border:5px solid #ffc860"></i>`, n); set(r, { o: 0 }); for (const a of [17.3, 18.3]) { to(r, a, .15, { o: 1 }, "linear"); to(r, a + .3, .6, { o: 0 }, "linear"); }
  to(n, 19.55, .42, { y: 1900, r: 5 }, "in"); to(n, 19.98, .01, { o: 0 }, "linear");
  const e = add(`<div class="abs" style="left:0;right:0;top:1246px;text-align:center;font-size:28px;font-weight:500;letter-spacing:-.02em;color:rgba(255,255,255,.88);z-index:5">Examples with fictional people</div>`); set(e, { o: 1 }); leave(e, 19.5, { y: 0, dur: .2 });
}
Z = -3; // the closing card was timed for 23
/* ---------- 4 · the question, and the call ---------- */
{
  const q = add(`<div class="h white abs" style="left:0;right:0;top:226px;text-align:center;font-size:128px">${ln("What would you") + ln("hand off first?")}</div>`); set(q, { o: 1 }); $$(".ln > span", q).forEach((l, i) => from(l, 23.12 + i * .13, 1.0, { y: 190 }, "expo"));
  const c = add(`<div class="abs" style="left:0;right:0;top:560px;text-align:center;color:#fff"><b style="display:block;font-size:88px;font-weight:600;letter-spacing:-.05em;line-height:1.1">Book a call.</b><span style="display:block;font-size:48px;font-weight:500;letter-spacing:-.05em;margin-top:10px">We’ll map out your AI team.</span><span style="display:block;font-size:40px;font-weight:500;letter-spacing:-.035em;margin-top:26px;color:rgba(255,255,255,.82)">selestial.io</span></div>`), [a, b, u] = c.children; pop(a, 25.55, .7, .7); enter(b, 26.25, { y: 26, dur: .8 }); enter(u, 27.0, { y: 20, dur: .8 });
  const role = (id, n, sub, ch, words, tone) => add(`<div class="role abs"><div class="hd g-${tone}"></div><div class="bd"><h3>${n}</h3><div class="t2">${sub}</div><span class="chip violet">${ch}</span><p>${words}</p></div><div class="tl"><img src="${av(id)}"></div></div>`);
  [["dispatch", "Dispatch", "Operations · your schedule", "Call-outs", "Offers open visits to your cleaners in your order.", "amber"], ["sales", "Sales", "Growth · your inquiries", "Quotes", "Answers inquiries and quotes from the prices you publish.", "violet"],
    ["customer-care", "Care", "Operations · your clients", "Client texts", "Answers clients from their visits, plans and invoices.", "blue"], ["recruiter", "Recruiter", "Team · your hiring", "Hiring", "Screens applicants and books interviews into your open times.", "green"]].forEach((d, i) => {
    const e = role(...d), ey = [976, 938, 938, 976][i]; e.style.left = CX + (i - 1.5) * 206 - 200 + "px"; e.style.top = ey + "px";
    set(e, { o: 1, y: 900, r: [-16, -7, 7, 16][i] }); to(e, 23.2 + i * .1, 1.2, { y: 0, r: [-9, -3, 3, 9][i] }, "expo"); sweep(e, 25.2 + i * .14, "255,255,255", .5); 
    hook((t) => { if (t > 23) e.style.top = ey + 8 * Math.sin((t - 24) * 1.1 + i * 1.3) * clamp((t - 24.5) / 2) + "px"; });
  });
}

Z = 0;
/* Captions: most people watch with the sound off. Words light up as they are spoken; lines already set as headlines are skipped. */
CAP.forEach((c) => {
  const el = add(`<div class="abs" style="left:0;right:0;top:${c.y}px;display:flex;justify-content:center"><div class="cap">${c.words.map((w) => `<span>${w[0]}</span>`).join(" ")}</div></div>`), w = $$("span", el); el.style.zIndex = 6;
  set(el, { o: 0, y: 26, s: .94 }); to(el, c.a, .12, { o: 1 }, "linear"); to(el, c.a, .4, { y: 0, s: 1 }, "expo"); to(el, c.b - .06, .06, { o: 0 }, "linear");
  hook((t) => { if (t >= c.a - .1 && t <= c.b + .2) w.forEach((e, i) => { const k = clamp((t - c.words[i][1] + .05) / .1); e.style.opacity = lerp(.45, 1, k); }); });
});
window.DURATION = DURATION;
window.seek = (t) => TL.render(t);
window.ready = Promise.all([document.fonts.load("600 20px Geist"), ...[...document.images].map((i) => i.decode())]).then(() => TL.render(0));
if (location.hash === "#play") ready.then(() => { const s = performance.now(); (function f() { seek(((performance.now() - s) / 1000) % DURATION); requestAnimationFrame(f); })(); });
