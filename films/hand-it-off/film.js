/* "Hand it off", a 60 s ad, 1080x1920 at 60 fps. Times are seconds on a 120 BPM grid (a bar is 2 s). The look, the cards and the
   timeline engine come from the Selestial intro film; world.js draws the map.
   Facebook and Instagram lay their own interface over a vertical ad: the top 14%, the bottom 35% and 6% at each side. Everything that
   has to be read sits inside SAFE; what is below it is picture. Meta's rules also bar lookalike buttons and notifications, so the
   messages are plain speech bubbles and the call to action is text.
   Facts and fictional records follow src/lib/marketing (scenarios.ts, content.ts) and src/lib/campaign/ai-team.ts. */
const { set, to, from, hook, val, E: Ez, clamp, lerp } = TL;
const DURATION = 60, W = 1080, H = 1920, CX = W / 2, SAFE = { l: 65, r: 1015, t: 268, b: 1248 };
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
  care: [[.03, .03, "#ecd2ff", 1.1], [.5, .1, "#b98aff", 1], [.98, .05, "#d3adff", 1], [.05, .7, "#8a55f5", 1], [.6, .6, "#7a45ee", 1], [.75, 1, "#3a1788", 1.2]],
  team: [[.03, .03, "#cdd6ff", 1.1], [.5, .1, "#8f93ff", 1], [.98, .05, "#a9b4ff", 1], [.05, .7, "#5f55f0", 1], [.6, .6, "#5a40ea", 1], [.75, 1, "#23157c", 1.2]],
  rules: [[.02, .05, "#23105f", 1.2], [.5, -.05, "#5a31d6", 1.1], [.98, .1, "#1d0d50", 1.2], [.05, .98, "#160a3f", 1.2], [.5, .62, "#3f1fa6", 1.1], [.98, .95, "#2a1272", 1.2]],
};
for (const k in LOOKS) LOOKS[k] = LOOKS[k].map(([x, y, c, w]) => [x, y, ...hex(c), w]);
const lookAt = [[0, "drive"], [4, "hero", 1], [22, "sales", .8], [28, "care", .8], [34, "team", .8], [40, "rules", .9], [46, "drive", .8], [52, "hero", 1]];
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
const CARD = rect(40, 624, 1000, 1500, 72), LOW = rect(40, 712, 1000, 1500, 72), FULL = rect(-4, -4, W + 8, H + 8, 0), TILE = rect(400, 286, 280, 280, 74);
const breath = (t, to_ = rect(96, 730, 888, 1300, 110)) => to(panel, t - .3, .34, to_, "in"); // the panel gathers itself before every change of scene
set(panel, LOW);
breath(4, rect(76, 760, 928, 1380, 96)); to(panel, 4.04, .8, FULL, "expo");
to(panel, 7.55, .42, rect(330, 260, 420, 420, 110), "in"); to(panel, 7.98, .7, TILE, "pop");
to(panel, 11.7, .3, rect(430, 316, 220, 220, 60), "in"); to(panel, 11.98, .85, CARD, "expo");
for (const t of [22, 28, 34]) { breath(t); to(panel, t + .02, .8, CARD, "expo"); }
breath(40); to(panel, 40.0, .75, FULL, "expo");
breath(46); to(panel, 46.02, .8, CARD, "expo");
breath(52); to(panel, 52.0, .75, FULL, "expo");
/* soft lights adrift inside the full-frame violet scenes */
{
  let n = 11; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647, box = $("#dust");
  const L = Array.from({ length: 34 }, () => { const z = rnd(), d = z > .8 ? 90 + 190 * rnd() : 4 + 12 * z; return { el: add(`<i style="position:absolute;left:0;top:0;width:${d}px;height:${d}px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,${z > .8 ? .13 : .75}) 0,rgba(255,255,255,${z > .8 ? .07 : .3}) 45%,transparent 70%)"></i>`, box), x: rnd() * W, y: rnd() * H, v: 14 + 50 * z, a: rnd() * 6.28, z }; });
  hook((t) => {
    const on = Math.max(...[[4.3, 7.4], [40.3, 45.5], [52.4, 99]].map(([a, b]) => clamp((t - a) / .7) * (1 - clamp((t - b) / .4)))); box.style.opacity = on; box.style.visibility = on ? "inherit" : "hidden"; if (!on) return;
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
  set(e, { x: 864, y: 266, s: .43, o: 1 }); to(e, 7.4, .25, { o: 0 }, "linear"); to(e, 12.5, .3, { o: 1 }, "linear");
  to(e, 51.9, .85, { x: CX - 177 * 1.16, y: 276, s: 1.16 }, "glide");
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

const pn = (who, c, px) => `<span class="pn" style="width:${px}px;height:${px}px;font-size:${px * .37}px;background:${c[0]};color:${c[1]}">${who}</span>`;
const BLUE = ["#e2edff", "#2b61c4"], AMB = ["#fff0d4", "#a35c08"], GRN = ["#dff6ea", "#0c7a4d"], PNK = ["#fbe3f0", "#a32a6d"], VIO = ["#ece5ff", "#5a2fdc"];
/** Someone's message, as a speech bubble. */
const says = (who, c, name, role, text, w = 850) => add(`<div class="msg abs" style="width:${w}px;left:0;top:0">${pn(who, c, 78)}<div><b>${name}<i>${role}</i></b><p>${text}</p></div></div>`);
/** A buzz: a short shake that dies away. */
const shake = (el, times, amp = 9) => hook((t) => { let k = 0; for (const a of times) if (t > a && t < a + .8) k += amp * Math.exp(-(t - a) * 6) * Math.sin((t - a) * 62); el.style.translate = `${k.toFixed(2)}px 0`; });
/** A slow breath, so a held shot is never frozen. */
const breathe = (el, a, b, ph = 0, k = 1) => hook((t) => { if (t >= a && t <= b) el.style.translate = `${(3 * k * Math.sin(t * .8 + ph)).toFixed(3)}px ${(5 * k * Math.sin(t * 1.05 + ph * 1.4)).toFixed(3)}px`; });
/** The agent whose turn it is, under its work. */
function agent(id, a, b) {
  const el = add(`<div class="abs" style="left:${CX - 200}px;top:1296px;width:400px;height:400px;border-radius:50%;background:#fff;padding:11px;box-shadow:0 50px 90px -24px rgba(20,4,84,.62)"><img src="${av(id)}" style="width:100%;height:100%;border-radius:50%;display:block"></div>`); el.style.zIndex = 3;
  set(el, { o: 0, y: 620, s: .8, r: -14 }); to(el, a, .05, { o: 1 }, "linear"); to(el, a, 1.15, { y: 0, s: 1, r: 0 }, "expo"); to(el, b, .42, { y: 760, r: 10 }, "in"); to(el, b + .42, .01, { o: 0 }, "linear");
  hook((t) => { if (t > a && t < b + .5) el.style.translate = `0 ${(9 * Math.sin((t - a) * 1.7)).toFixed(2)}px`; }); return el;
}
const chip = (tone, words, ic, size = 27) => `<span class="chip ${tone}" style="font-size:${size}px;padding:${size * .4}px ${size * .72}px;border-radius:${size * .66}px;gap:${size * .35}px">${ic ? icon(ic) : ""}${words}</span>`;
const EX = `<span class="ex" style="margin:0">EXAMPLE</span>`;

/* ---------- 1 · 0–4 s: it all lands on you ---------- */
head(0, 3.62, { eyebrow: "For cleaning companies with 3–15 cleaners", lines: ln("You run a") + ln("cleaning company.") + ln("Your phone runs you.", 1), size: 108, gap: 14, still: true });
const FOUR = [["JT", AMB, "Jo T.", "Cleaner", "I can’t make Thursday’s 9 AM."], ["EL", BLUE, "Erin L.", "New customer", "How much for a three-bedroom home?"], ["DR", PNK, "Dana R.", "Client", "Can we move Friday’s clean to Monday?"], ["TM", GRN, "Tasha M.", "Applicant", "I’d like to apply for the cleaner job."]];
const REST = [["SP", VIO, "Sam P.", "Client", "Is anyone coming today?"], ["LR", AMB, "Luis R.", "Cleaner", "The lockbox code isn’t working."], ["KB", BLUE, "Kim B.", "New customer", "Do you do move-outs?"], ["AW", PNK, "Ana W.", "Client", "Can you resend my invoice?"], ["PS", AMB, "Priya S.", "Cleaner", "What time is my first job?"],
  ["GN", VIO, "Glen N.", "New customer", "Hi, did you get my message?"], ["MO", GRN, "Mo O.", "Applicant", "Are you still hiring?"], ["CV", BLUE, "Cora V.", "Client", "Can I add the oven this time?"]];
const pile = [];
[...FOUR, ...REST].forEach((m, i) => {
  const el = says(...m), four = i < 4, row = i < 9 ? i : [1.5, 3.4, 5.5][i - 9], at = i < 4 ? [-1, -1, .4, .85][i] : 1.2 + (i - 4) * .17;
  const x = i < 9 ? [66, 160, 82, 150, 70, 168, 96, 140, 60][i] : [120, 40, 190][i - 9], y = 742 + row * 131, r = i < 9 ? [-.8, .9, -.6, .7, -1.2, 1, -.5, 1.3, -1][i] : [3.4, -4.2, 4][i - 9];
  el.style.zIndex = 2 + (i > 8); set(el, { o: at < 0 ? 1 : 0, x, y: at < 0 ? y : y - 190, r: at < 0 ? r : r * 7, s: at < 0 ? 1 : 1.12 });
  if (at >= 0) { to(el, at, .07, { o: 1 }, "linear"); to(el, at, .5, { y, r, s: 1 }, "pop"); }
  if (!four) { to(el, 3.72 + (i - 4) * .025, .55, { y: y + 1300, r: r + (i % 2 ? 26 : -26) }, "in"); to(el, 4.6, .01, { o: 0 }, "linear"); }
  pile.push(el);
});
shake(stage, [.4, .85, 1.2, 1.54, 1.88, 2.22, 2.56], 5);

/* ---------- 2 · 4–8 s: hand it off ---------- */
head(3.98, 7.35, { lines: ln("Hand it") + ln("off."), size: 214, gap: 0, white: true, at: [.12, .27] });
const TEAM4 = ["dispatch", "sales", "customer-care", "recruiter"], NAMES = ["Dispatch", "Sales", "Care", "Recruiter"], JOBS = ["Covers<br>call-outs", "Sends<br>quotes", "Answers<br>clients", "Books<br>interviews"];
const faces = TEAM4.map((id) => { const f = add(`<div class="abs" style="left:-95px;top:-95px;width:190px;height:190px;border-radius:50%;background:#fff;padding:7px;box-shadow:0 26px 50px -16px rgba(30,8,100,.55)"><img src="${av(id)}" style="width:100%;height:100%;border-radius:50%;display:block"></div>`); f.style.zIndex = 5; return f; });
[0, 1, 2, 3].forEach((i) => {
  const el = pile[i], y = 754 + i * 124, g = 5.5 + i * .5; // each is picked up on the beat
  to(el, 4.0 + i * .05, .85, { x: 118, y, r: 0, s: .86 }, "expo"); to(el, g, .12, { x: 134, s: .84 }, "out"); to(el, g + .12, .5, { x: 118, s: .86 }, "pop");
  const f = faces[i], fy = y + 59; set(f, { o: 0, x: -140, y: fy, s: .62, r: -40 }); to(f, g - .3, .02, { o: 1 }, "linear"); to(f, g - .3, .55, { x: 128, r: 0 }, "pop");
  const tag = add(`<span class="abs" style="right:26px;top:18px">${chip("violet", NAMES[i] + " has it", "", 24)}</span>`, el); pop(tag, g + .05, .5, .4); sweep(el, g + .05, "139,102,255", .32);
  hook((t) => { const k = clamp((t - g) / .2); $(".pn", el).style.opacity = 1 - k; });
  for (let n = 0; n < 2; n++) { const r = add(`<i class="abs" style="left:-6px;top:-6px;width:202px;height:202px;border-radius:50%;border:7px solid #fff"></i>`, f); set(r, { o: 0, s: 1 }); to(r, g + n * .13, .02, { o: .8 }, "linear"); to(r, g + .02 + n * .13, .7, { s: 1.55 + n * .3, o: 0 }, "out"); }
  to(el, 7.5 + i * .03, .42, { x: 115, y: 380, s: .1 }, "in"); to(el, 7.9, .06, { o: 0 }, "linear");
  /* ---------- 3 · 8–12 s: meet Selestial ---------- */
  const cx = CX + (i - 1.5) * 238; to(f, 7.62 + i * .05, .95, { x: cx, y: 960, s: 1 }, "glide");
  const nm = add(`<div class="abs" style="left:${cx - 119}px;top:1076px;width:238px;text-align:center"><b style="font-size:38px;font-weight:680;letter-spacing:-.04em">${NAMES[i]}</b><div style="font-size:28px;line-height:1.24;letter-spacing:-.02em;color:#5b5670;margin-top:7px">${JOBS[i]}</div></div>`);
  enter(nm, 8.75 + i * .25, { y: 30, dur: .7 }); leave(nm, 11.55 + i * .03, { y: 40, dur: .3 });
  to(f, 8.7 + i * .25, .12, { s: 1.1 }, "out"); to(f, 8.82 + i * .25, .45, { s: 1 }, "pop");
  to(f, 11.55 + i * .04, .4, { y: 2100, r: 30 }, "in"); to(f, 12, .01, { o: 0 }, "linear");
  hook((t) => { if (t > 8) f.style.translate = `0 ${(7 * Math.sin((t - 8) * 2 + i * .9) * clamp((t - 9) / .8)).toFixed(2)}px`; });
});
{
  const m = add(`<svg class="abs" style="left:${CX - 58}px;top:326px;z-index:4" width="116" height="200" viewBox="0 0 58 100"><path fill="#fff" d="${LOGO.mark}"/></svg>`); pop(m, 7.98, .7, .2); leave(m, 11.62, { y: 0, dur: .25 }); sweep(panel, 9.0, "255,255,255", .5);
  const h = add(`<div class="abs" style="left:0;right:0;top:596px;text-align:center"><div class="h" style="font-size:124px">${ln("Meet Selestial.")}</div><div class="h" style="font-size:58px;letter-spacing:-.045em;margin-top:14px;font-weight:660">${ln("An AI team for cleaning companies.", 1)}</div></div>`);
  set(h, { o: 1 }); const [a, b] = $$(".ln > span", h); from(a, 8.12, .9, { y: 160 }, "expo"); from(b, 8.95, .9, { y: 90 }, "expo"); leave(h, 11.55, { y: -40, dur: .3 });
}

/* ---------- 4 · 12–22 s: Dispatch, over the map ---------- */
head(11.95, 21.62, { who: "dispatch", eyebrow: "Dispatch · AI agent for coverage", lines: ln("Call-out?") + ln("Dispatch finds cover.", 1), size: 100, at: [.05, 2.0] });
const road = $("#road"), rc = road.getContext("2d");
const GO = 19.35, ARRIVE = 21.35, S0 = WORLD.STOP - 52, home = { x: WORLD.HOME.x, z: WORLD.HOME.z }, PRI = { x: 100.5, z: 5 * WORLD.G + 13.5 }, LUI = { x: 86.5, z: 5 * WORLD.G + 29 };
const pinOn = (html, z = 2) => { const o = add(`<div class="abs" style="left:0;top:0;width:0;height:0">${html}</div>`); o.style.zIndex = z; return o; };
const jobPin = pinOn(`<div class="tag abs" style="left:-215px;top:-150px;width:430px"><div class="ic" style="width:70px;height:70px;border-radius:21px;font-size:40px">${icon("calendar-blank")}</div><div><b>Thursday, 9 AM</b><small>214 Oak Street</small></div><i></i></div>`, 3);
const stateChip = add(`<span class="chips abs" style="right:8px;top:-34px">${chip("amber", "Uncovered", "", 25)}${chip("green", "Covered", "check", 27)}</span>`, jobPin.firstElementChild);
const [unc, cov] = stateChip.children;
const person = (who, n) => pinOn(`<div class="abs" style="left:-56px;top:-128px;width:112px;height:112px;border-radius:50%;background:#fff;display:grid;place-items:center;box-shadow:0 20px 34px -10px rgba(20,4,84,.6)">${pn(who, AMB, 94)}<span class="abs" style="right:-22px;bottom:-10px;background:#5a2fdc;color:#fff;border:4px solid #fff;border-radius:22px;font-size:25px;font-weight:700;letter-spacing:-.03em;padding:4px 12px">${n}</span></div>`);
const priya = person("PS", "1st"), luis = person("LR", "2nd");
enter(jobPin.firstElementChild, 12.4, { y: -60, dur: .8, s: .7, ease: "pop" }); pop(unc, 12.95, .55, .3); shake(jobPin.firstElementChild, [12.95], 8);
[priya, luis].forEach((p, i) => pop(p.firstElementChild, 14.5 + i * .3, .6, .2));
to(unc, 19.2, .12, { o: 0 }, "linear"); pop(cov, 19.25, .6, .3); burst(cov, 19.32, undefined, 24, 190); sweep(jobPin.firstElementChild, 19.4, "70,197,150", .3);
leave(jobPin.firstElementChild, 21.6, { y: -60, dur: .3 }); leave(priya.firstElementChild, 21.6, { y: 0, dur: .3 }); leave(luis.firstElementChild, 18.75, { y: 0, dur: .4 });
const ask = add(`<div class="bub outb abs" style="left:0;top:0;font-size:33px;padding:20px 28px;white-space:nowrap;box-shadow:0 24px 44px -16px rgba(20,4,84,.6);border-bottom-right-radius:28px;border-bottom-left-radius:9px;transform-origin:0 100%">Can you cover Thursday, 9 AM?</div>`), yes = add(`<div class="bub abs" style="left:0;top:0;background:#fff;color:#16122a;font-weight:600;font-size:36px;padding:20px 30px;white-space:nowrap;box-shadow:0 24px 44px -16px rgba(20,4,84,.6);border-bottom-left-radius:9px;transform-origin:0 100%">Yes, I’ve got it!</div>`);
ask.style.zIndex = yes.style.zIndex = 4; pop(ask, 15.65, .55, .4); to(ask, 18.45, .15, { o: 0 }, "linear"); pop(yes, 18.6, .55, .4); leave(yes, 20.0, { y: 0, dur: .3 });
const dots = Array.from({ length: 9 }, () => { const d = add(`<i class="abs" style="left:-11px;top:-11px;width:22px;height:22px;border-radius:50%;background:#fff;box-shadow:0 0 24px 6px rgba(220,205,255,.95)"></i>`); d.style.zIndex = 3; return d; });
hook((t) => {
  const on = t > 11.9 && t < 22.1; road.style.visibility = on ? "inherit" : "hidden"; for (const e of [jobPin, priya, luis]) e.style.visibility = on ? "inherit" : "hidden";
  dots.forEach((d) => (d.style.visibility = "hidden")); if (!on) return;
  road.style.left = -val(panel, "l", t) + "px"; road.style.top = -val(panel, "t", t) + "px"; road.style.opacity = clamp((t - 12.05) / .4) * (1 - clamp((t - 21.65) / .3));
  const k = Ez.soft(clamp((t - GO) / (ARRIVE - GO))), s = lerp(S0, WORLD.STOP, k), d = t - 12, push = Ez.out(clamp(d / 1.6));
  const at = drawWorld(rc, { W, H, s, t, side: WORLD.LANE + 1.6 * Ez.soft(clamp((t - ARRIVE + .7) / .7)), end: WORLD.STOP, eye: { x: 111.5 + d * .42, z: 217 - 34 * (1 - push) + d * .5, y: 84 + 40 * (1 - push), look: .06 - .012 * d }, pitch: .72, f: 1500, cy: 900, size: 1.9, speed: clamp((t - GO) * 3) * (1 - clamp((t - ARRIVE + .3) / .3)), brake: clamp((t - ARRIVE + .8) / .2), route: clamp((t - 19.0) / .35) });
  const place = (el, x, y, z, dx = 0, dy = 0) => { const [a, b] = at(x, y, z); el.style.transform = `translate(${(a + dx).toFixed(2)}px,${(b + dy).toFixed(2)}px)`; return [a, b]; };
  place(jobPin, home.x, 9, home.z); place(priya, PRI.x, 7, PRI.z); place(luis, LUI.x, 7, LUI.z);
  const [px, py] = at(PRI.x, 7, PRI.z); ask.style.left = yes.style.left = px + 70 + "px"; ask.style.top = yes.style.top = py - 34 + "px";
  if (t > 14.9 && t < 16.0) dots.forEach((e, i) => { const q = (t - 14.95 - i * .035) / .7; if (q <= 0 || q >= 1) return; const u = Ez.soft(q), mx = 380, my = 1040; e.style.visibility = "inherit"; const x = (1 - u) ** 2 * CX + 2 * u * (1 - u) * mx + u * u * px, y = (1 - u) ** 2 * 1330 + 2 * u * (1 - u) * my + u * u * (py - 72); e.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${(1 - i * .08).toFixed(2)})`; e.style.opacity = 1 - i * .09; });
});
agent("dispatch", 12.1, 21.68);

/* ---------- 5 · 22–28 s: Sales ---------- */
head(21.92, 27.62, { who: "sales", eyebrow: "Sales · AI agent for quotes", lines: ln("Price request?") + ln("Sales sends it.", 1), size: 112, at: [.05, 1.85] });
const inMsg = (i, a, b) => { const m = says(...FOUR[i], 880); m.style.zIndex = 3; set(m, { o: 0, x: 70, y: 560, r: -7, s: .8 }); to(m, a, .08, { o: 1 }, "linear"); to(m, a, .75, { y: 660, r: 0, s: 1 }, "pop"); to(m, b, .4, { y: 1500, r: -8 }, "in"); to(m, b + .4, .01, { o: 0 }, "linear"); return m; };
inMsg(1, 22.0, 27.62);
const quote = add(`<div class="win abs" style="left:75px;top:806px;width:930px;height:348px"><div class="abs" style="left:34px;top:18px;width:500px">${[["Standard clean", "$120"], ["2 extra bedrooms", "$40"], ["1 extra bathroom", "$25"]].map(([a, b]) => `<div class="qr" style="display:flex;justify-content:space-between;font-size:34px;letter-spacing:-.025em;padding:13px 14px;margin:0 -14px;border-radius:14px;color:#55506a;border-bottom:1.5px solid #f0eef6"><span>${a}</span><b style="color:#16122a;font-weight:620">${b}</b></div>`).join("")}</div>
<div class="abs" style="right:34px;top:26px;width:320px;text-align:right"><span style="font-size:27px;font-weight:560;color:#77738b;letter-spacing:-.02em">From your price list</span><b id="tot" class="grad" style="display:block;font-size:118px;line-height:1.25;letter-spacing:-.06em;font-weight:740;font-variant-numeric:tabular-nums;padding-right:6px">$0</b></div>
<div class="row" id="bk" style="position:absolute;left:24px;right:24px;bottom:22px;height:92px"><div class="ic" style="background:#e3f7ed;color:#0c7a4d">${icon("calendar-blank")}</div><b style="font-size:33px">Friday, 9 AM</b><div style="position:absolute;right:170px">${EX}</div><div class="chips">${chip("green", "Booked", "check", 25)}</div></div></div>`);
set(quote, { persp: 1800, o: 0, y: 460, rx: -34, r: 0 }); to(quote, 23.7, .12, { o: 1 }, "linear"); to(quote, 23.7, 1.0, { y: 0, rx: 0 }, "expo"); to(quote, 27.55, .42, { y: 1300, r: 6 }, "in"); to(quote, 27.98, .01, { o: 0 }, "linear"); breathe(quote, 23.7, 28, 1);
$$(".qr", quote).forEach((q, i) => { enter(q, 24.1 + i * .26, { y: 0, x: 60, dur: .6 }); hook((t) => { if (t > 23.5 && t < 27) { const a = 24.2 + i * .26, k = clamp((t - a) / .12) * (1 - clamp((t - a - .3) / .4)); q.style.background = `rgba(124,85,247,${.15 * k})`; } }); });
hook((t) => { if (t > 23 && t < 28) $("#tot").textContent = "$" + Math.round([120, 40, 25].reduce((s, v, i) => s + v * Ez.out(clamp((t - 24.2 - i * .26) / .5)), 0)); });
enter($("#bk"), 25.55, { y: 40, dur: .6 }); pop($("#bk .chip"), 26.35, .55, .3); burst($("#bk .chip"), 26.42, undefined, 24, 190); sweep(quote, 26.5, "70,197,150", .24);
agent("sales", 21.95, 27.68);

/* ---------- 6 · 28–34 s: Care ---------- */
head(27.92, 33.62, { who: "customer-care", eyebrow: "Care · AI agent for clients", lines: ln("Schedule change?") + ln("Care handles it.", 1), size: 110, at: [.05, 2.3] });
inMsg(2, 28.0, 33.62);
const cal = add(`<div class="win abs" style="left:75px;top:806px;width:930px;height:348px">${["Fri", "Sat", "Sun", "Mon"].map((d, i) => `<div class="abs" style="left:${24 + i * 222}px;top:22px;width:216px;bottom:22px;border-radius:24px;background:${i % 3 ? "#f8f7fc" : "#f3efff"};text-align:center;padding-top:15px;font-size:31px;font-weight:640;letter-spacing:-.03em;color:${i % 3 ? "#a5a2b6" : "#2a1b63"}">${d}</div>`).join("")}
<div class="abs" id="gh" style="left:36px;top:96px;width:192px;height:214px;border-radius:22px;border:3px dashed #c9bcf3"></div>
<div class="abs outb" id="vs" style="left:36px;top:96px;width:192px;height:214px;border-radius:22px;padding:22px 20px;text-align:left;box-shadow:0 22px 40px -14px rgba(60,20,170,.6)"><b style="display:block;font-size:42px;letter-spacing:-.045em;white-space:nowrap;position:relative;height:50px"><span id="h1" style="position:absolute">11 AM</span><span id="h2" style="position:absolute">10 AM</span></b><span style="font-size:27px;letter-spacing:-.02em;line-height:1.25;display:block;margin-top:8px;opacity:.92">Dana R.<br>Standard</span></div>
<div class="abs" style="left:371px;top:180px;width:190px;text-align:center">${EX}</div><span class="abs chips" id="mv" style="right:26px;bottom:14px">${chip("green", "Moved", "check", 26)}</span></div>`);
set(cal, { persp: 1800, o: 0, y: 460, rx: -34 }); to(cal, 29.0, .12, { o: 1 }, "linear"); to(cal, 29.0, 1.0, { y: 0, rx: 0 }, "expo"); to(cal, 33.55, .42, { y: 1300, r: -6 }, "in"); to(cal, 33.98, .01, { o: 0 }, "linear"); breathe(cal, 29, 34, 2);
{
  const v = $("#vs"), M = 31.55; set(v, { x: 0, y: 0, r: 0, s: 1 }); to(v, M - .3, .28, { s: 1.08, r: -4 }, "out"); to(v, M, .72, { x: 666 }, "soft"); to(v, M, .36, { y: -120, r: 5 }, "out"); to(v, M + .36, .36, { y: 0 }, "in"); to(v, M + .7, .45, { s: 1, r: 0 }, "pop"); v.style.zIndex = 2;
  set($("#gh"), { o: 0 }); to($("#gh"), M, .2, { o: 1 }, "linear"); set($("#h2"), { o: 0 }); to($("#h1"), M + .3, .12, { o: 0 }, "linear"); to($("#h2"), M + .34, .12, { o: 1 }, "linear");
  const c = $("#mv"); c.style.zIndex = 3; pop(c.firstElementChild, 32.4, .55, .3); burst(c.firstElementChild, 32.47, undefined, 24, 190); sweep(cal, 32.5, "70,197,150", .24);
}
agent("customer-care", 27.95, 33.68);

/* ---------- 7 · 34–40 s: Recruiter ---------- */
head(33.92, 39.62, { who: "recruiter", eyebrow: "Recruiter · AI agent for hiring", lines: ln("New applicant?") + ln("Recruiter books them.", 1), size: 100, at: [.05, 1.6] });
const app = add(`<div class="win abs" style="left:75px;top:660px;width:930px;height:494px"><div style="display:flex;align-items:center;gap:22px;height:116px;padding:0 32px;border-bottom:1.5px solid #ecebf3">${pn("TM", GRN, 76)}<div><b class="t1" style="font-size:36px">Tasha M.</b><span class="t2" style="font-size:26px;margin-top:3px">Residential cleaner</span></div><span style="margin-left:auto">${EX}</span></div>
${[["Application complete"], ["Meets your requirements"], ["Interview booked", "Thu, 2 PM"], ["You make the hire", "Your call"]].map(([a, b], i) => `<div class="st" style="display:flex;align-items:center;gap:22px;height:90px;padding:0 32px;font-size:35px;font-weight:590;letter-spacing:-.03em;color:#1b172d;${i < 3 ? "border-bottom:1.5px solid #f1eff7" : "background:#fff8e8;border-radius:0 0 33px 33px"}"><span class="tk" style="width:50px;height:50px;border-radius:50%;display:grid;place-items:center;font-size:30px;color:#fff;background:${i < 3 ? "linear-gradient(140deg,#6fd8ae,#14a067)" : "linear-gradient(140deg,#ffd27a,#e59a1c)"}">${icon(i < 3 ? "check" : "hand-palm")}</span><span>${a}</span>${b ? `<span style="margin-left:auto">${chip(i < 3 ? "green" : "amber", b, "", 26)}</span>` : ""}</div>`).join("")}</div>`);
set(app, { persp: 1800, o: 0, y: 560, rx: -34 }); to(app, 34.0, .12, { o: 1 }, "linear"); to(app, 34.0, 1.0, { y: 0, rx: 0 }, "expo"); to(app, 39.55, .42, { y: 1400, r: 6 }, "in"); to(app, 39.98, .01, { o: 0 }, "linear"); breathe(app, 34.0, 40, 3);
$$(".st", app).forEach((s, i) => { const a = [34.7, 35.95, 37.1, 38.3][i]; enter(s, a - .15, { y: 0, x: 50, dur: .55 }); pop($(".tk", s), a, .5, .2); const c = $(".chip", s); if (c) pop(c, a + .2, .5, .4); });
burst($$(".st .chip", app)[0], 37.35, undefined, 20, 170); sweep(app, 38.4, "240,182,74", .26);
agent("recruiter", 33.95, 39.6);

/* ---------- 8 · 40–46 s: your rules ---------- */
head(40.05, 45.6, { eyebrow: "Your rules", lines: ln("You choose what") + ln("they do alone."), size: 118, gap: 14, white: true, at: [.04, .16] });
const rules = [["sales", "Quote from your price list", "green", "On its own"], ["dispatch", "Find cover for a call-out", "green", "On its own"], ["sales", "Discount past your limit", "amber", "Asks you first"]].map(([id, w, tone, c], i) => {
  const el = add(`<div class="win abs" style="left:75px;top:${640 + i * 168}px;width:930px;height:148px;display:flex;align-items:center;gap:26px;padding:0 32px"><img src="${av(id)}" style="width:92px;height:92px;border-radius:50%"><b style="font-size:37px;font-weight:620;letter-spacing:-.035em;white-space:nowrap">${w}</b><span class="chips">${chip(tone, c, i < 2 ? "check" : "hand-palm", 28)}</span></div>`);
  const a = [40.45, 41.0, 42.4][i]; set(el, { persp: 1600, o: 0, y: 260, rx: -40, x: 0 }); to(el, a, .12, { o: 1 }, "linear"); to(el, a, .9, { y: 0, rx: 0 }, "expo"); pop($(".chip", el), a + .4, .55, .3); sweep(el, a + .5, i < 2 ? "70,197,150" : "240,182,74", .24);
  to(el, 45.45 + i * .05, .42, { y: -300, x: 0, rx: 30 }, "in"); to(el, 45.7 + i * .05, .15, { o: 0 }, "linear"); breathe(el, 40, 46, i, .7); return el;
});
{ const g = rules[2]; const r = add(`<i class="abs" style="inset:-6px;border-radius:40px;border:5px solid #ffc860"></i>`, g); set(r, { o: 0, s: 1 }); for (const a of [42.9, 43.9]) { to(r, a, .15, { o: 1 }, "linear"); to(r, a + .3, .6, { o: 0 }, "linear"); } }
// the rest of the team drifts past underneath
{
  const all = ["marketing", "quality", "prospector", "dispatch", "retention", "sales", "recruiter", "customer-care"], band = add(`<div class="abs" style="left:0;top:1340px;display:flex;gap:34px">${[...all, ...all].map((a) => `<img src="${av(a)}" style="width:176px;height:176px;border-radius:50%;border:6px solid rgba(255,255,255,.9)">`).join("")}</div>`);
  set(band, { o: 0, y: 160 }); to(band, 41.0, .4, { o: 1 }, "linear"); to(band, 41.0, 1.1, { y: 0 }, "expo"); to(band, 45.4, .4, { y: 300 }, "in"); to(band, 45.6, .2, { o: 0 }, "linear"); hook((t) => { band.style.left = -60 - (t - 41) * 62 + "px"; });
}

/* ---------- 9 · 46–52 s: what is left for you ---------- */
head(45.92, 51.62, { eyebrow: "The same four messages", lines: ln("Four handled.") + ln("One needs you.", 1), size: 122, at: [.05, 2.95] });
[["dispatch", "Priya covers Thursday, 9 AM", "Covered"], ["sales", "Erin, Friday, 9 AM · $185", "Booked"], ["customer-care", "Dana, Monday, 10 AM", "Moved"], ["recruiter", "Tasha, Thursday, 2 PM", "Interview"]].forEach(([id, w, c], i) => {
  const y = 650 + i * 104, f = 46.75 + i * .5, m = add(`<div class="win abs" style="left:75px;top:${y}px;width:930px;height:94px;border-radius:28px"></div>`);
  const a = add(`<div class="abs" style="inset:0;display:flex;align-items:center;gap:20px;padding:0 24px">${pn(FOUR[i][0], FOUR[i][1], 62)}<span style="font-size:33px;letter-spacing:-.03em;color:#4d4962;white-space:nowrap">${FOUR[i][4]}</span></div>`, m), b = add(`<div class="abs" style="inset:0;display:flex;align-items:center;gap:20px;padding:0 24px"><img src="${av(id)}" style="width:66px;height:66px;border-radius:50%"><b style="font-size:34px;font-weight:620;letter-spacing:-.035em;white-space:nowrap">${w}</b><span class="chips">${chip("green", c, "check", 25)}</span></div>`, m);
  set(m, { persp: 1400, o: 0, y: 200, rx: 0 }); to(m, 46.1 + i * .06, .1, { o: 1 }, "linear"); to(m, 46.1 + i * .06, .6, { y: 0 }, "expo");
  to(m, f, .16, { rx: 90 }, "in"); to(m, f + .16, .001, { rx: -90 }, "linear"); to(m, f + .165, .45, { rx: 0 }, "pop"); // a flip: the message becomes its result
  set(b, { o: 0 }); to(a, f + .16, .001, { o: 0 }, "linear"); to(b, f + .16, .001, { o: 1 }, "linear"); sweep(m, f + .3, "70,197,150", .3);
  to(m, 51.55, .4, { y: 1500 - i * 60, r: i % 2 ? 5 : -5 }, "in"); to(m, 51.96, .01, { o: 0 }, "linear"); breathe(m, 47, 52, i * .5, .5);
});
{
  const n = add(`<div class="msg abs" style="left:0;top:0;width:930px;height:172px;gap:24px;padding:0 30px;background:linear-gradient(#fffdf7,#fff6e0)"><span style="position:relative">${pn("MB", PNK, 96)}</span><div><b style="font-size:30px">Maria B.<i>Client</i></b><p style="font-size:39px;font-weight:620;color:#16122a">20% off if I go weekly?</p><p style="font-size:29px;color:#77738b;margin-top:4px">Your limit is 10%.</p></div><span class="chips" style="margin-left:auto">${chip("amber", "Needs you", "hand-palm", 29)}</span></div>`);
  n.style.zIndex = 4; set(n, { persp: 1500, o: 0, x: 75, y: 1500, rx: -30, s: .9 }); to(n, 48.85, .1, { o: 1 }, "linear"); to(n, 48.85, .95, { y: 1072, rx: 0, s: 1 }, "expo"); pop($(".chip", n), 49.3, .6, .3); sweep(n, 49.6, "240,182,74", .3); shake(n, [48.95], 6);
  to(n, 51.55, .42, { y: 2100, r: 5 }, "in"); to(n, 51.98, .01, { o: 0 }, "linear");
  const e = add(`<div class="abs" style="left:0;right:0;top:1272px;text-align:center;font-size:28px;font-weight:540;letter-spacing:-.015em;color:rgba(255,255,255,.88)">Examples with fictional people</div>`); enter(e, 46.6, { y: 16 }); leave(e, 51.5, { dur: .2 });
}
/* the same small print while the opening messages are up */
{ const e = add(`<div class="abs" style="left:0;right:0;top:1268px;display:flex;justify-content:center;z-index:7"><span style="font-size:27px;font-weight:560;letter-spacing:-.015em;color:#fff;background:rgba(22,12,62,.72);padding:8px 20px 10px;border-radius:18px">Examples with fictional people</span></div>`); set(e, { o: 1 }); to(e, 3.6, .2, { o: 0 }, "linear"); to(e, 4.6, .3, { o: 1 }, "linear"); to(e, 7.3, .2, { o: 0 }, "linear"); }

/* ---------- 10 · 52–60 s: the question, and the call ---------- */
{
  const q = add(`<div class="h white abs" style="left:0;right:0;top:456px;text-align:center;font-size:136px">${ln("What would you") + ln("hand off first?")}</div>`); set(q, { o: 1 }); $$(".ln > span", q).forEach((l, i) => from(l, 52.12 + i * .13, 1.0, { y: 190 }, "expo"));
  const c = add(`<div class="abs" style="left:0;right:0;top:812px;text-align:center;color:#fff"><b style="display:block;font-size:86px;font-weight:720;letter-spacing:-.05em;line-height:1.1">Book a call.</b><span style="display:block;font-size:50px;font-weight:540;letter-spacing:-.035em;margin-top:10px">We’ll map out your AI team.</span><span style="display:block;font-size:42px;font-weight:560;letter-spacing:-.03em;margin-top:26px;color:rgba(255,255,255,.82)">selestial.io</span></div>`), [a, b, u] = c.children; pop(a, 55.0, .7, .7); enter(b, 55.7, { y: 26, dur: .8 }); enter(u, 56.6, { y: 20, dur: .8 });
  const role = (id, n, sub, ch, words, tone) => add(`<div class="role abs"><div class="hd g-${tone}"></div><div class="bd"><h3>${n}</h3><div class="t2">${sub}</div><span class="chip violet">${ch}</span><p>${words}</p></div><div class="tl"><img src="${av(id)}"></div></div>`);
  [["dispatch", "Dispatch", "Operations · your schedule", "Call-outs", "Offers open visits to your cleaners in your order.", "amber"], ["sales", "Sales", "Growth · your inquiries", "Quotes", "Answers inquiries and quotes from the prices you publish.", "violet"],
    ["customer-care", "Care", "Operations · your clients", "Client texts", "Answers clients from their visits, plans and invoices.", "blue"], ["recruiter", "Recruiter", "Team · your hiring", "Hiring", "Screens applicants and books interviews into your open times.", "green"]].forEach((d, i) => {
    const e = role(...d), ey = [1300, 1262, 1262, 1300][i]; e.style.left = CX + (i - 1.5) * 206 - 200 + "px"; e.style.top = ey + "px";
    set(e, { o: 1, y: 900, r: [-16, -7, 7, 16][i] }); to(e, 52.2 + i * .1, 1.2, { y: 0, r: [-9, -3, 3, 9][i] }, "expo"); sweep(e, 54.2 + i * .14, "255,255,255", .5); sweep(e, 57.4 + i * .14, "255,255,255", .5);
    hook((t) => { if (t > 52) e.style.top = ey + 8 * Math.sin((t - 53) * 1.1 + i * 1.3) * clamp((t - 53.5) / 2) + "px"; });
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
