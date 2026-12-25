/* The Selestial outreach film: Malik, in his own voice, to one cleaning company owner. 1920x1080, 86 seconds. Times are
   seconds on a 120 BPM grid. Who it is for is in prospects.js; index.html?to=<key> picks one. The middle runs on the
   product film's real screens and scenes (../vsl/film.js), re-timed to this voice; the first two scenes and the last are new. */
const DURATION = 86;
const WM = 354.47, lockup = (id, mk, wd, parent = stage) => add(`<div class="abs" style="left:0;top:0;transform-origin:0 0"><svg width="${WM}" height="116" viewBox="0 0 ${WM} 116" style="overflow:visible;display:block"><g class="mk" fill="${mk}"><path transform="translate(8 8)" d="${LOGO.mark}"/></g><g class="wd" fill="${wd}"><path d="${LOGO.word}"/></g></svg></div>`, parent);

/* ---------- the violet panel every scene lives in ---------- */
const paper = add(`<canvas style="left:0;top:0;width:${W}px;height:${H + 8}px"></canvas>`);
const s1 = add(`<div class="layer"></div>`);
const panel = add(`<div id="panel"><canvas width="160" height="90"></canvas><div id="dust"></div><canvas id="grain" style="width:${W}px;height:${H + 8}px"></canvas><div id="edge"></div><div id="room" class="abs" style="left:0;top:0;width:${W}px;height:${H}px"></div></div>`);
const room = $("#room"), over = add(`<div class="layer"></div>`);
{
  const g = $("#grain"), D = devicePixelRatio, [gw, gh] = [W * D, (H + 8) * D]; g.width = paper.width = gw; g.height = paper.height = gh;
  const c = g.getContext("2d"), im = c.createImageData(gw, gh); let s = 7;
  for (let i = 0; i < im.data.length; i += 4) { s = (s * 16807) % 2147483647; const v = (s / 2147483647) * 2 - 1; im.data[i] = im.data[i + 1] = im.data[i + 2] = v > 0 ? 255 : 0; im.data[i + 3] = Math.abs(v) * 10; }
  c.putImageData(im, 0, 0); for (let i = 3; i < im.data.length; i += 4) im.data[i] = Math.round(im.data[i] * .4); paper.getContext("2d").putImageData(im, 0, 0);
}
const hex = (h) => [1, 3, 5].map((i) => Math.pow(parseInt(h.slice(i, i + 2), 16) / 255, 2.2));
const LOOKS = {
  hero: [[.05, .1, "#5e33e0", 1.1], [.5, .02, "#a78cff", 1], [.98, .1, "#7a50f5", 1], [.1, .95, "#3a1a9c", 1.1], [.62, .62, "#6c40ee", 1.1], [.95, .98, "#2a1272", 1.1]],
  team: [[.02, .25, "#5a2ddf", 1.2], [.42, .02, "#b39cff", 1.1], [.97, .08, "#ece5ff", 1.1], [.12, .95, "#6a4fd0", .8], [.55, .85, "#4a2ab0", 1.1], [.98, .9, "#a792ea", .9]],
  sales: [[.03, .03, "#d9ccff", 1.1], [.5, .1, "#9d7dff", 1], [.98, .05, "#b49cff", 1], [.05, .7, "#7a50f5", 1], [.6, .6, "#6a3df0", 1], [.75, 1, "#2f1585", 1.2]],
  phone: [[.02, .05, "#5a2ddf", 1.2], [.45, .02, "#a78cff", 1], [.98, .05, "#dcd0ff", 1.1], [.05, .95, "#33178e", 1.2], [.6, .7, "#7446f2", 1], [.98, .9, "#5a2fdc", 1]],
  week: [[.02, .03, "#ece6ff", 1.1], [.5, .04, "#bba6ff", 1], [.98, .25, "#5429d8", 1.2], [.03, .9, "#8f6cff", 1], [.55, .7, "#7a50f5", 1], [.98, .95, "#4320b4", 1.1]],
  alert: [[.02, .05, "#4a22c4", 1.2], [.45, .02, "#8a63ff", 1], [.98, .05, "#e6cfff", 1], [.05, .95, "#241062", 1.2], [.6, .7, "#6433dd", 1], [.98, .9, "#b0468f", .55]],
  rose: [[.02, .05, "#6a30e2", 1.2], [.45, .02, "#c29dff", 1], [.98, .05, "#ffdcee", 1.1], [.05, .95, "#36178a", 1.2], [.6, .7, "#7f45f0", 1], [.98, .92, "#cf62ad", .6]],
  ember: [[.02, .05, "#5a2ddf", 1.2], [.45, .02, "#a78cff", 1], [.98, .05, "#ffe6d6", 1.1], [.05, .95, "#33178e", 1.2], [.6, .7, "#7446f2", 1], [.98, .92, "#e27f58", .55]],
  rules: [[.02, .05, "#23105f", 1.2], [.5, -.05, "#5a31d6", 1.1], [.98, .1, "#1d0d50", 1.2], [.05, .98, "#160a3f", 1.2], [.5, .62, "#3f1fa6", 1.1], [.98, .95, "#2a1272", 1.2]],
};
for (const k in LOOKS) LOOKS[k] = LOOKS[k].map(([x, y, c, w]) => [x, y, ...hex(c), w]);
const lookAt = [[0, "hero"], [7.6, "phone", 1], [15.4, "alert", 1.4], [19.6, "hero", .8], [22, "team", 1.5], [28, "sales", 1], [36, "phone", 1], [42, "week", 1], [47.6, "alert", 1.2], [55, "phone", 1.2], [60, "rules", 1], [70, "hero", 1]];
const pc = $("canvas", panel).getContext("2d"), MW = 160, MH = 90, pim = pc.createImageData(MW, MH);
hook((t) => {
  let i = lookAt.length - 1; while (t < lookAt[i][0]) i--;
  const cur = LOOKS[lookAt[i][1]], prev = LOOKS[(lookAt[i - 1] ?? lookAt[i])[1]], k = Ez.soft(clamp((t - lookAt[i][0]) / (lookAt[i][2] ?? 1))), via = hex("#6438ea"), hump = .85 * Math.sqrt(Math.max(0, Math.sin(Math.PI * k)));
  const Q = cur.map((c, n) => c.map((v, m) => { const x = lerp(prev[n][m], v, k); return m > 1 && m < 5 ? lerp(x, via[m - 2], hump) : x; }));
  Q.forEach((p, n) => { p[0] += .075 * Math.sin(t * .55 + n * 1.9); p[1] += .075 * Math.cos(t * .47 + n * 2.3); });
  const d = pim.data; let q = 0;
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
    let u = x / (MW - 1), v = y / (MH - 1); u += .05 * Math.sin(v * 4.2 + t * .4); v += .05 * Math.sin(u * 3.6 + t * .33);
    let r = 0, g = 0, b = 0, w = 0; for (const p of Q) { const dx = (u - p[0]) * 1.25, dy = v - p[1], e = p[5] / Math.pow(dx * dx + dy * dy + .035, 1.7); r += p[2] * e; g += p[3] * e; b += p[4] * e; w += e; }
    d[q++] = 255 * Math.pow(r / w, 1 / 2.2); d[q++] = 255 * Math.pow(g / w, 1 / 2.2); d[q++] = 255 * Math.pow(b / w, 1 / 2.2); d[q++] = 255;
  }
  pc.putImageData(pim, 0, 0);
});
const rect = (l, t, w, h, rad) => ({ l, t, w, h, rad });
const FULL = rect(-4, -4, W + 8, H + 8, 0), RIGHT = rect(800, 56, 1064, 968, 64), LEFT = rect(56, 56, 1064, 968, 64), WIDE = rect(60, 330, 1800, 820, 72);
set(panel, { ...FULL, o: 1 });
for (const [t, r, d] of [[7.45, RIGHT], [19.4, FULL, .7], [28, RIGHT], [36, LEFT], [42, WIDE], [55, RIGHT], [60, FULL]]) to(panel, t, d ?? 1, r, "glide");
hook((t) => { room.style.transform = `translate(${-val(panel, "l", t)}px,${-val(panel, "t", t)}px)`; }); // the room holds still while the panel moves over it
{
  let n = 11; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647, box = $("#dust");
  const L = Array.from({ length: 34 }, () => { const z = rnd(), d = z > .8 ? 90 + 190 * rnd() : 4 + 12 * z; return { el: add(`<i style="position:absolute;left:0;top:0;width:${d}px;height:${d}px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,${z > .8 ? .13 : .75}) 0,rgba(255,255,255,${z > .8 ? .07 : .3}) 45%,transparent 70%)"></i>`, box), x: rnd() * W, y: rnd() * H, v: 14 + 50 * z, a: rnd() * 6.28, z }; });
  hook((t) => { const on = Math.max(1 - clamp((t - 7.5) / .5), clamp((t - 20) / .6) * (1 - clamp((t - 27.7) / .4)), clamp((t - 60.4) / .6)); box.style.opacity = on; box.style.visibility = on ? "inherit" : "hidden"; if (!on) return; for (const p of L) { const y = (((p.y - t * p.v) % (H + 320)) + H + 320) % (H + 320) - 160; p.el.style.transform = `translate(${(p.x + 46 * Math.sin(t * .35 + p.a)).toFixed(2)}px,${y.toFixed(2)}px)`; p.el.style.opacity = .55 + .45 * Math.sin(t * 1.3 + p.a * 3); } });
}
const tag = add(`<div class="tag" style="z-index:30;right:64px;top:17px">Example with sample data</div>`); set(tag, { o: 0 }); to(tag, 8.6, .4, { o: 1 }, "linear"); to(tag, 69.7, .3, { o: 0 }, "linear");
hook((t) => { const k = clamp((40 - val(panel, "t", t)) / 30), on = [232, 232, 232]; tag.style.color = `rgb(${[122, 117, 146].map((v, i) => Math.round(lerp(v, on[i], k))).join()})`; }); // grey on paper, near white on the panel

/** Headline that rises line by line. The last line is violet, or lavender on dark. */
function head(t0, t1, { x = 96, y, size = 84, lines, eyebrow, sub, subAt, white, align = "left", w = 660, at: when = [] }) {
  const el = add(`<div class="abs" style="left:${x}px;top:${y}px;${align === "center" ? `width:${W - 2 * x}px;text-align:center` : ""}">${eyebrow ? `<div class="eyebrow" style="margin-bottom:26px;${align === "center" ? "justify-content:center" : ""}${white ? ";color:#fff" : ""}">${eyebrow[0] ? `<img src="${av(eyebrow[0])}">` : ""}<span>${eyebrow[1]}</span></div>` : ""}<div class="h ${white ? "white" : ""}" style="font-size:${size}px">${lines.map((l, i) => `<span class="ln"><span class="${i === lines.length - 1 && lines.length > 1 ? (white ? "lav" : "grad") : ""}">${l}</span></span>`).join("")}</div>${sub ? `<div class="sub" style="margin-top:30px;max-width:${w}px;${white ? "color:#d8ccff" : ""}">${sub}</div>` : ""}</div>`);
  if (eyebrow) { const e = $(".eyebrow", el); enter(e, t0, { y: 34, dur: .8 }); }
  $$(".ln > span", el).forEach((l, i) => { set(l, { y: size * 1.45 }); to(l, when[i] ?? t0 + .1 + i * .11, .95, { y: 0 }, "expo"); to(l, t1 + i * .04, .4, { y: -size * 1.5 }, "in"); });
  if (eyebrow) to($(".eyebrow", el), t1, .3, { o: 0 }, "linear"); if (sub) { enter($(".sub", el), subAt ?? t0 + .45, { y: 30 }); to($(".sub", el), t1, .3, { o: 0 }, "linear"); }
  set(el, { o: 1 }); to(el, t1 + .55, .01, { o: 0 }, "linear"); return el;
}

/* ---------- who it is for ---------- */
const { name: NAME, company: COMPANY } = TO, esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** The app's screens, as this company would see them: its name for the demo company's, and the owner's first name in the greeting. */
const tidyScreen = window.tidy;
window.tidy = (d) => {
  tidyScreen(d); const w = d.createTreeWalker(d.body, 4);
  for (let n; (n = w.nextNode()); ) { if (COMPANY) n.data = n.data.replace(/Juniper Cleaning( Co\.)?/g, COMPANY); n.data = n.data.replace("Good morning, Jordan.", NAME ? `Good morning, ${NAME}.` : "Good morning."); }
};
/** How loud the voice is at t, 0 to 1. */
const level = (t) => { const x = t * 60, i = Math.floor(x), a = LEVEL[i] ?? 0; return a + ((LEVEL[i + 1] ?? 0) - a) * (x - i); };

/* ---------- screens, loaded before anything is timed ---------- */
const win = appWindow(["home-morning", "inbox-draft", "inbox-sent"], 1440, 900, room, { fx: 720, fy: 450, z: .7, ay: 1500, rx: 48 });
const cal = appWindow(["calendar-booked", "team-before", "team-open"], 1440, 900, room, { fx: 846, fy: 64, z: 1.4, ax: 960, ay: 1250, rx: 24 }, { cx: 258, cy: 64, cw: 1176, ch: 836 });
const app5 = appWindow(["applicants"], 1440, 1400, room, { fx: 267, fy: 203, z: 1.5, ax: 110, ay: 1250, rx: 20, ry: 10 }, { cx: 267, cy: 203, cw: 1162, ch: 1180 });
const SKY = "linear-gradient(100deg,#d2c5fb 0,#d9cefb 45%,#e9e3fb 100%)";
const ph1 = phone([["quote-address-tall", 2560, SKY], ["quote-filled-tall", 2560, SKY], ["quote-booked", 792, SKY]], room), ph2 = phone([["offer-backup", 792, "#f9f9fe"], ["offer-accepted", 792, "#f9f9fe"]], room);
const agents = ["Sales", "Dispatch", "Recruiter", "Care", "Quality", "Retention", "Marketing", "Prospector"], wall = add(`<div class="layer"></div>`, room);
const agentCards = agents.map((a) => piece("agents-all", (d) => $$("main li", d).find((l) => l.offsetHeight > 200 && l.querySelector("span + div, h3, p") && new RegExp("^" + a).test(l.textContent.trim())), { h: 3000, width: 640, crop: 126, r: 14, z: 1.3, parent: wall, prep: (e) => { $("dl", e).style.display = $("button, a", e).parentElement.style.display = e.lastElementChild.style.display = "none"; e.style.height = "126px"; } }));
const price = piece("services", (d) => T(d, "Deep clean", "a"), { z: 1.3, r: 18, parent: over });
const price2 = piece("services", (d) => T(d, "Deep clean", "a"), { z: 1.3, r: 18, parent: over });
const booked = piece("quote-booked", (d) => T(d, "You’re booked", "section"), { w: 390, h: 800, z: 1.5, r: 24, parent: over });
const client = piece("inbox-booked", (d) => T(d, "Next visit", "section"), { z: 1.42, r: 14, parent: over });
const lost = piece("coverage-replacement", (d) => T(d, "Why the place reopened", "li"), { width: 640, z: 1.36, r: 14, parent: over });
const run = piece("coverage-next", (d) => T(d, "Dispatch’s run on this visit", "section"), { h: 1900, z: 1.2, r: 18, parent: over });
const rule = piece("perm-menu", (d) => $$("main li", d).find((l) => l.offsetHeight > 400), { h: 1500, width: 640, z: 1.6, r: 16, parent: over, prep: (e) => { // one action, without the small print around it
  $("dl", e).style.display = "none"; T(e.ownerDocument, "Pause", "button").parentElement.style.display = "none"; T(e.ownerDocument, "Lowering a level").style.display = "none"; $$("ul > li", e).slice(1).forEach((l) => (l.style.display = "none"));
  const li = $("ul > li", e); $$("span", li).find((x) => x.textContent.trim() === "Rule:").parentElement.style.display = "none"; T(e.ownerDocument, "Who decides, reports", "button").parentElement.style.display = "none"; T(e.ownerDocument, "The agent prepares this and waits").textContent = "The agent prepares this and waits for a decision.";
} });
const menu = piece("perm-menu", (d) => { const l = d.querySelector('[role="listbox"]'); return l.parentElement; }, { h: 1500, z: 1.6, r: 12, parent: over });
const board = piece("team-covered", (d) => $$("main .grid", d).find((r) => /Devon/.test(r.textContent) && r.offsetHeight === 57).parentElement, { width: 760, z: 1.34, r: 14, parent: over, prep: (e) => [...e.children].forEach((r, i) => { if (i && !/^(Ana Ruiz|Devon Clarke|Lena Okafor)/.test(r.textContent.trim())) r.style.display = "none"; if (!i) $$("span", r).forEach((x, n) => n % 2 && (x.style.display = "none")); }) });

// Seconds where something crosses the frame quickly: drawn with motion blur.
window.FAST = [[7.3, 8.9], [15.2, 16.6], [19.2, 21], ...[[9.7, 11.6], [12.6, 14.3], [15.4, 17.1], [18.5, 19], [19.4, 20.3], [21.6, 24], [24, 25.9], [25.9, 26.4], [26.9, 27.7], [28.1, 29.3], [29.6, 31.9], [33, 34.9], [35.2, 36.5], [37, 39.2], [39.5, 40.9], [42.7, 44.5], [44.7, 46.7], [47.5, 49.4]].map(([a, b]) => [a + 12, b + 12]), [61.6, 62.6], [63.4, 64.8], [68, 68.6], [69.3, 71.6], [74.6, 76.6], [79, 80.6]];
window.DURATION = DURATION; window.seek = (t) => TL.render(t);
window.ready = Promise.all([document.fonts.load("600 20px Inter"), ...loading]).then(() => { scenes(); return Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); }).then(() => TL.render(0));
if (location.hash === "#play") ready.then(() => { const s = performance.now(); (function f() { seek(((performance.now() - s) / 1000) % DURATION); requestAnimationFrame(f); })(); });

function scenes() {
[[win.plane, 24.8, 36.8], [cal.plane, 42, 55.8], [ph1.el, 36.1, 42.5], [ph2.el, 55, 60.5], [wall, 22, 25.5]].forEach(([e, a, b]) => during(e, a, b));
/* ---------- Malik: a photo that is never altered, with his voice moving around it ---------- */
const me = add(`<div class="me"><i class="ringv"></i><i class="ringv"></i><i class="ringv"></i><div class="disc"><img src="photos/malik.png"></div></div>`), rings = $$(".ringv", me);
hook((t) => rings.forEach((r, i) => { const v = level(t - i * .06); r.style.transform = `scale(${(1.05 + v * (.07 + .085 * i)).toFixed(4)})`; r.style.opacity = (.9 - .24 * i).toFixed(3); })); // the outer rings follow a moment later
/** Middle of the circle at x, y; s times its full 520 px. */
const spot = (x, y, s) => ({ x: x - 260, y: y - 260, s });
set(me, { ...spot(1400, 486, 1), o: 1 }); to(me, 0, 7, { s: 1.03 }, "linear");
for (const [t, d, p, e] of [[7.35, 1.05, spot(158, 926, .3), "glide"], [19.35, .45, { s: 0 }, "in"], [28.35, .6, { s: .3 }, "pop"], [35.95, 1, spot(1772, 926, .3), "glide"], [41.9, 1, spot(140, 170, .25), "glide"], [54.95, 1, spot(158, 926, .3), "glide"], [60, .9, spot(192, 896, .33), "glide"], [69.85, 1.15, spot(1400, 392, 1), "glide"], [78.95, 1.1, spot(1400, 456, 1.02), "glide"], [80.1, 5.9, { s: 1.045 }, "linear"]]) to(me, t, d, p, e);
to(me, 19.8, .01, { o: 0 }, "linear"); to(me, 28.34, .01, { o: 1 }, "linear");
/** Bars that move with the voice. */
const wave = (x, y, n, parent = stage) => { const w = add(`<div class="wave" style="left:${x}px;top:${y}px">${"<i></i>".repeat(n)}</div>`, parent); [...w.children].forEach((b, i) => { const mid = 1 - Math.abs(i - (n - 1) / 2) / (n / 2); hook((t) => { if (val(w, "o", t) < .01) return; const v = level(t - Math.abs(i - (n - 1) / 2) * .018); b.style.transform = `scaleY(${(.09 + v * (.25 + .65 * mid) * (.62 + .38 * Math.sin(i * 2.4 + t * 13))).toFixed(4)})`; }); }); return w; };
const plate = (x, y, b, s) => { const p = add(`<div class="plate" style="z-index:42;left:0;top:0"><b>${b}</b><span>${s}</span></div>`); p.style.left = x - p.offsetWidth / 2 + "px"; p.style.top = y + "px"; return p; };

/* ---------- 1 · 0–8 s: hello. All of it is there in the first frame, which is the thumbnail ---------- */
{
  const hey = NAME ? `Hey ${esc(NAME)},` : "Hey there,", big = Math.min(168, 168 * 9.5 / Math.max(9.5, hey.length));
  const el = add(`<div class="abs" style="left:120px;top:248px"><div class="pill">${`<svg viewBox="8 8 74 100" fill="#fff"><path transform="translate(8 8)" d="${LOGO.mark}"/></svg>`}<span>${COMPANY ? `Made for ${esc(COMPANY)}` : "For cleaning company owners"}</span></div>
    <div class="h white" style="margin-top:46px;font-size:${big}px"><span class="ln"><span>${hey}</span></span><span class="ln"><span class="lav">it’s Malik.</span></span></div></div>`), pill = $(".pill", el);
  const w = wave(124, 720, 27); set(w, { o: 1 }); const p = plate(1400, 766, "Malik Sannie", "Founder, Selestial");
  set(el, { x: 0, o: 1 }); set(pill, { s: 1 }); const at0 = CUE.company ?? 5.4; to(pill, at0, .16, { s: 1.07 }, "out"); to(pill, at0 + .16, .6, { s: 1 }, "pop"); sweep(pill, .5, "255,255,255", .3); sweep(pill, at0 + .02, "255,255,255", .55);
  $$(".ln > span", el).forEach((l, i) => { set(l, { y: 0 }); to(l, 7.25 + i * .05, .4, { y: -big * 1.5 }, "in"); }); to(pill, 7.25, .3, { o: 0 }, "linear"); to(w, 7.15, .3, { o: 0 }, "linear"); to(el, 7.8, .01, { o: 0 }, "linear");
  set(p, { s: 1, y: 0, o: 1 }); to(p, 7.2, .35, { y: 60, s: .8 }, "in"); to(p, 7.38, .17, { o: 0 }, "linear");
}

/* ---------- 2 · 8–20 s: a text, while you are on a job ---------- */
{
  head(8.1, 10.35, { y: 380, size: 92, lines: ["Quick question."] });
  head(9.0, 13.9, { y: 330, size: 92, lines: ["You’re on a job.", "Who answers?"], at: [10.9, 12.95] });
  head(14.25, 19.2, { y: 330, size: 92, lines: ["Tonight might", "be too late."], at: [15.3, 17.35] });
  const ph = add(`<div class="phone"><div class="scr"><div class="lock"><i class="day"></i><i class="night"></i><div class="d">Thursday, December 10</div><div class="c">2:14</div></div><div class="bar" style="color:#fff"><b></b>${BARS.replace(/#17122b/g, "#fff")}</div></div><div class="isl" style="top:28px"></div><div class="glare"></div></div>`, room), scr = $(".lock", ph), clock = $(".c", ph);
  const note = (y, ic, cls, who, text, when) => { const n = add(`<div class="lk" style="top:${y}px"><div class="ic" style="${cls}">${icon(ic)}</div><b>${who}</b><em>${when}</em><p>${text}</p></div>`, scr); return n; }, vi = "background:#efe9ff;color:#4a2bb0", am = "background:#fff0d4;color:#a35c08", bl = "background:#e2edff;color:#2b61c4";
  ph.style.left = 1332 - 211 + "px"; ph.style.top = 540 - 434 + "px"; set(ph, { persp: 2200, o: 1, y: 1150, rx: 24, ry: 30, r: -7, s: 1.06, x: 0 }); to(ph, 7.75, 1.15, { y: 0, rx: 2, ry: 8, r: 0, s: 1.04 }, "expo"); to(ph, 9, 5.2, { ry: -4, rx: 0 }, "soft"); to(ph, 14.4, 4.6, { ry: 5, s: 1.09 }, "soft");
  const a = note(248, "chat-circle-dots", vi, "New customer", "Hi! How much for a deep clean? 3 bedrooms, 2 baths.", "now"), when = $("em", a), CALL = CUE.text ?? 9.8;
  set(a, { o: 0, y: -60, s: .86 }); to(a, CALL, .1, { o: 1 }, "linear"); to(a, CALL, .6, { y: 0, s: 1 }, "pop"); for (let i = 0; i < 6; i++) to(ph, CALL + .02 + i * .05, .05, { x: (i % 2 ? -1 : 1) * (6 - i) }, "soft"); to(ph, CALL + .34, .06, { x: 0 }, "soft");
  // the rest of the day, around the phone
  const side = [["phone", bl, "Missed call", "(512) 555-0142", 948, 300, -5, 10.85], ["chat-circle-dots", am, "Your cleaner", "What’s the gate code?", 1700, 690, 4, 11.45], ["calendar-blank", vi, "Client", "Can we move Friday?", 946, 806, 3, 12.05]].map(([ic, st, who, text, x, y, r, t], i) => {
    const n = add(`<div class="nt sm abs" style="width:auto;white-space:nowrap;padding-right:28px;left:0;top:0"><div class="ic" style="${st}">${icon(ic)}</div><div><b>${who}</b><p>${text}</p></div></div>`, over); n.style.left = Math.min(x - n.offsetWidth / 2, 1890 - n.offsetWidth) + "px"; n.style.top = y - 52 + "px";
    set(n, { persp: 1500, o: 0, s: 1.7, rx: -24, r: r * 2, y: 70 }); to(n, t, .1, { o: 1 }, "linear"); to(n, t, .7, { s: 1, rx: 0, r, y: 0 }, "expo"); to(n, 14.35 + i * .07, .5, { y: 90, s: .8 }, "in"); to(n, 14.65 + i * .07, .2, { o: 0 }, "linear"); hook((now) => { if (now > 10 && now < 15.2) n.style.translate = `0 ${(5 * Math.sin(now * 1.4 + i * 2)).toFixed(2)}px`; }); return n;
  }); void side;
  // the afternoon goes by
  const night = $(".night", ph); set(night, { o: 0 }); to(night, 15.0, 1.5, { o: 1 }, "soft");
  hook((t) => { if (t < 7 || t > 21) return; const m = Math.round(lerp(14 * 60 + 14, 20 * 60 + 47, Ez.soft(clamp((t - 15.0) / 1.45)))), h = Math.floor(m / 60), v = `${h > 12 ? h - 12 : h}:${String(m % 60).padStart(2, "0")}`, ago = Math.floor((m - 854) / 60), w = ago ? `${ago}h ago` : t < CALL + 2 ? "now" : `${Math.min(4, Math.floor(t - CALL))}m ago`; if (clock.textContent !== v) clock.textContent = v; if (when.textContent !== w) when.textContent = w; });
  const b = note(248, "chat-circle-dots", vi, "New customer", "No worries, we found somebody for Friday. Thanks!", "now"), LOST = 18.2; b.style.zIndex = 3;
  to(a, LOST - .02, .5, { y: 122 }, "expo"); set(b, { o: 0, y: -60, s: .86 }); to(b, LOST, .1, { o: 1 }, "linear"); to(b, LOST, .6, { y: 0, s: 1 }, "pop");
  // it all falls into one point, which opens into Selestial
  to(ph, 19.3, .55, { s: .05, r: 14, x: -372 }, "in"); to(ph, 19.8, .06, { o: 0 }, "linear");
}

/* ---------- 3 · 20–28 s: the team, then the office they work in (from the product film, whose times it keeps) ---------- */
scene(12, () => {
  const L = lockup("a", "#fff", "#fff", room), m = $(".mk", L), w = $(".wd", L);
  set(L, { x: 960 - WM * 1.9 / 2, y: 540 - 58 * 1.9, s: 1.9, o: 0 }); to(L, 7.95, .1, { o: 1 }, "linear");
  m.style.transformBox = w.style.transformBox = "fill-box"; m.style.transformOrigin = "50% 50%"; set(m, { s: .2, r: -50 }); to(m, 7.95, .8, { s: 1, r: 0 }, "spring"); set(w, { x: -46, o: 0 }); to(w, 8.2, .3, { o: 1 }, "linear"); to(w, 8.2, .8, { x: 0 }, "expo");
  to(L, 9.75, .85, { x: 960 - WM * .82 / 2, y: 64, s: .82 }, "glide"); to(L, 12.75, .4, { y: -160 }, "in"); to(L, 13.2, .01, { o: 0 }, "linear");
  const h = head(9.95, 12.7, { x: 60, y: 168, size: 74, align: "center", white: true, lines: ["An AI office team, made just for cleaning companies."] }); room.append(h);
  agentCards.forEach((p, i) => {
    const c = i % 2, r = i >> 1, el = at(p, c ? 1394 : 526, 386 + r * 180), t = 10.25 + r * .16 + c * .08;
    set(el, { persp: 2200, o: 0, x: c ? 260 : -260, y: 520, s: .8, rx: 46, ry: c ? -24 : 24 }); to(el, t, .15, { o: 1 }, "linear"); to(el, t, 1.15, { x: 0, y: 0, s: 1, rx: 0, ry: c ? -5 : 5 }, "expo"); sweep(el, 11.4 + i * .09, "139,102,255", .2);
    to(el, 12.72 + (3 - r) * .035, .62, { y: -900 - r * 40, x: c ? 120 : -120, rx: -30, s: .82 }, "in"); to(el, 13.4, .01, { o: 0 }, "linear");
  });
  set(wall, { s: 1 }); to(wall, 10.2, 2.6, { s: 1.025 }, "linear");
  win.cam.go(12.95, 1.35, { ay: 560, z: 1.06, rx: 7, ry: -5 }, "expo"); win.cam.go(14.3, .95, { rx: 2, ry: 2 }, "soft");
  const d = win.doc("home-morning"); $$("article", d).forEach((a, i) => enter(a, 13.35 + i * .07, { y: 60, dur: .8 })); [T(d, "Daily briefing", "section"), T(d, "Agent activity", "section")].forEach((a, i) => enter(a, 13.45 + i * .12, { y: 60, dur: .8 }));
  $$("nav a, aside a", d).slice(0, 14).forEach((a, i) => enter(a, 13.2 + i * .028, { y: 0, x: -26, dur: .6 }));
  const c = pointer(win.plane, 420, 560, .95); c.show(14.35); c.go(14.4, .75, 74, 211); c.click(15.25); c.hide(15.6);
  const nav = T(d, "Inbox", "a"), glow = nav.style; hook((t) => { glow.background = t > 15.05 && t < 15.4 ? "rgba(124,85,247,.13)" : ""; });
});

/* ---------- 4 · 28–36 s: Sales ---------- */
scene(12, () => {
  win.page("inbox-draft", 15.3); win.cam.go(15.45, 1.35, { fx: 859.5, fy: 81, z: 1.6, ax: 1332, ay: 104, rx: 0, ry: -3 }, "glide"); win.crop(15.45, 1.35, { cx: 565, cy: 81, cw: 589, ch: 730 }); win.cam.go(16.85, 5, { ry: 2 }, "soft");
  head(16.35, 21.75, { y: 300, size: 66, eyebrow: ["sales", "Sales"], lines: ["They ask for a price.", "The quote’s written."], sub: "Priced from the rates you publish, not a guess." });
  const d = win.doc("inbox-draft"), q = T(d, "Hi, this is Nora. How much", "li"), dr = T(d, "Sales agent drafted", "li"), body = T(d, "Hi there, this is");
  pop(q, 16.75, .6, .72); q.style.transformOrigin = "0 100%"; dr.style.transformOrigin = "100% 0"; set(dr, { o: 0, y: 46, s: .94 }); to(dr, 18.55, .18, { o: 1 }, "linear"); to(dr, 18.55, .85, { y: 0, s: 1 }, "expo");
  const amt = mark(body, "$330.00", "border-radius:5px;padding:1px 3px;margin:0 -3px;"); write(body, 18.95, 1.75); hook((t) => { if (t > 16 && t < 24) { const k = clamp((t - 20.35) / .3); amt.style.background = `rgba(104,56,239,${.24 * k})`; amt.style.fontWeight = k > .02 ? 650 : 400; } });
  const chip = T(d, "Waiting for OK"); pop(chip, 20.9, .5, .4); chip.style.display = "inline-block"; const btns = T(d, "Approve and send", "div"); enter(btns, 20.75, { y: 16, dur: .6 });
  // the price list the quote came from
  at(price, 676, 828); float(price.el, 19.45, 21.7, { from: { x: -120 }, rest: { ry: 7, r: -2 }, out: { x: -240, y: 200 } });
  T(price.doc, "Not on a booking form").style.visibility = "hidden"; const from$ = T(price.doc, "From $220.00"), m2 = mark(from$, "From $220.00 per visit, by bedrooms", "background-image:linear-gradient(rgba(104,56,239,.22),rgba(104,56,239,.22));background-repeat:no-repeat;border-radius:4px;"); hook((t) => { if (t > 19 && t < 22.5) m2.style.backgroundSize = `${100 * Ez.soft(clamp((t - 20.05) / .55))}% 100%`; });
  // you approve
  win.cam.go(21.95, .95, { z: 1.7, ay: -46, ry: 0 }, "inOut"); win.cam.go(22.95, 1.0, { ry: -2 }, "soft"); const c = pointer(win.plane, 1010, 600, .8); c.show(22.05); c.go(22.1, .75, 712, 516); c.click(23.0); c.hide(23.35);
  const ok = T(d, "Approve and send", "button"); set(ok, { s: 1 }); to(ok, 22.92, .08, { s: .94 }, "out"); to(ok, 23.0, .3, { s: 1 }, "pop");
  head(22.05, 24.0, { y: 356, size: 92, lines: ["You tap approve.", "It’s sent."], at: [22.1, 23.1] });
  win.page("inbox-sent", 23.1); const s = win.doc("inbox-sent"), out = T(s, "Hi there, this is", "li"), card = T(s, "Quote sent", ".rounded-xl"); out.style.transformOrigin = "100% 100%"; set(out, { y: 60, s: .96 }); to(out, 23.1, .6, { y: 0, s: 1 }, "pop"); pop(card, 23.42, .55, .6);
  win.cam.go(24.0, .7, { ax: 2700, ry: -18 }, "in");
});

/* ---------- 5 · 36–42 s: the customer says yes, on a phone ---------- */
scene(12, () => {
  head(24.45, 29.75, { x: 1190, y: 330, size: 74, lines: ["They pick a time", "from their phone."], sub: "On a page with your name on it. No app, no login.", w: 600 });
  const el = ph1.el; el.style.left = 588 - 211 + "px"; el.style.top = 540 - 434 + "px"; set(el, { persp: 2200, o: 1, y: 1150, rx: 24, ry: -30, r: 7, s: 1.06 }); to(el, 24.2, 1.15, { y: 150, s: 1.34, rx: 2, ry: -9, r: 0 }, "expo"); to(el, 25.35, 1.0, { y: 0, s: 1.42, ry: -3, rx: 0 }, "inOut"); to(el, 26.9, .8, { y: -165, ry: 5 }, "inOut"); to(el, 28.1, .85, { y: 0, s: 1.02, ry: -7, x: -110 }, "expo"); to(el, 29.72, .6, { y: -1250, r: -6 }, "in"); to(el, 30.5, .01, { o: 0 }, "linear");
  const [a, b, k] = ["quote-address-tall", "quote-filled-tall", "quote-booked"], fa = ph1.f(a), fb = ph1.f(b);
  for (const f of [fa, fb]) { set(f, { y: 0 }); to(f, 25.35, 1.0, { y: -1290 }, "inOut"); to(f, 26.95, .75, { y: -1650 }, "inOut"); }
  ph1.page(b, 26.72); ph1.page(k, 28.12); tap(ph1.pg(a), 195, 44 + 1633 - 1290, 26.72); tap(ph1.pg(b), 195, 44 + 1633 - 1290, 26.74); tap(ph1.pg(b), 195, 44 + 2354 - 1650, 28.08);
  const big = $$("section", ph1.doc(k))[0]; pop(big, 28.14, .6, .8);
  at(booked, 850, 330); float(booked.el, 28.45, 29.68, { from: { x: -160, y: 60, s: .55, ry: 0, rx: 0 }, rest: { ry: -4, rx: 2, r: 1.6 }, out: { x: 60 }, dur: .9 }); burst(850, 330, 28.62, { n: 30, far: 340 });
});

/* ---------- 6 · 42–46 s: on the calendar ---------- */
scene(12, () => {
  head(30.3, 33.85, { x: 60, y: 118, size: 104, align: "center", lines: ["And it’s on your calendar."] });
  for (const n of ["calendar-booked", "team-before", "team-open"]) { const x = cal.doc(n), e = $$("main *", x).filter((q) => /^\d+ things? needs? attention/.test(q.textContent.trim()) && q.offsetWidth > 900)[0]; e.style.display = "none"; } // an unrelated applicant is waiting for an interview time
  cal.cam.go(30.05, 1.25, { ay: 378, rx: 3 }, "expo"); cal.cam.go(31.35, 3.4, { rx: 0 }, "soft"); const d = cal.doc("calendar-booked"), n = T(d, "Nora Castillo", "button"), lane = n.parentElement;
  [lane.closest("section") ?? lane].forEach((e) => (e.style.overflow = "visible")); n.style.zIndex = 40; n.style.transformOrigin = "50% 50%"; const bg = getComputedStyle(n).backgroundColor; n.style.background = `linear-gradient(${bg},${bg}),#fff`; const rn = n.getBoundingClientRect();
  const lit = add(`<div class="abs" style="left:${rn.left}px;top:${rn.top}px;width:${rn.width}px;height:${rn.height}px;border-radius:8px;box-shadow:0 0 0 2.5px #6838ef,0 18px 34px -8px rgba(60,20,190,.5)"></div>`, cal.plane); set(lit, { o: 0, s: 1 }); to(lit, 31.5, .15, { o: 1 }, "linear"); to(lit, 33.5, .3, { o: 0 }, "linear");
  set(n, { o: 0, y: -150, s: 1.45, r: -6 }); to(n, 30.95, .1, { o: 1 }, "linear"); to(n, 30.95, .6, { y: 0, s: 1, r: 0 }, "inOut"); set(cal.app, { y: 0 }); to(cal.app, 31.5, .08, { y: 5 }, "out"); to(cal.app, 31.58, .4, { y: 0 }, "pop");
  $$("main button.absolute, main button[class*='absolute flex']", d).filter((b) => b !== n).forEach((b, i) => { set(b, { o: 0, y: 14 }); to(b, 30.35 + (i % 9) * .035, .25, { o: 1 }, "linear"); to(b, 30.35 + (i % 9) * .035, .5, { y: 0 }, "expo"); });
  at(client, 508, 792); float(client.el, 31.75, 33.55, { from: { x: 160, y: 80 }, rest: { ry: 6, r: -1.5 }, out: { y: 420 }, ph: 2 });
  for (const [w, t] of [["Thu, Dec 10", 32.1], ["$330 a visit", 32.4]]) { const m = mark(client.node, w, "border-radius:4px;box-decoration-break:clone;"); hook((now) => { if (now > 31 && now < 34.5) m.style.background = `rgba(104,56,239,${.2 * clamp((now - t) / .25)})`; }); }
});

/* ---------- 7 · 46–60 s: Dispatch ---------- */
scene(12, () => {
  const c = pointer(cal.plane, 1180, 420, 1.0); c.show(32.95); c.go(33.0, .75, 1058, 137); c.click(33.9); c.go(34.15, .7, 1330, 330); c.hide(34.5);
  cal.page("team-before", 33.95); 
  head(34.35, 37.75, { x: 60, y: 118, size: 104, align: "center", lines: ["A cleaner calls out."] });
  const b = cal.doc("team-before"), o = cal.doc("team-open"), rowOf = (d, n) => T(d, n, ".grid.border-t, .grid");
  for (const d of [b]) { const r = rowOf(d, "Jordan Reyes"); r.style.display = "none"; $$("*", d).filter((e) => !e.children.length && e.textContent.trim() === "Hiring").forEach((e) => (e.parentElement.style.display = "none")); }
  $$("main .grid.border-t, main .grid", b).filter((r) => r.offsetHeight === 57).forEach((r, i) => { const e = $$("button", r); e.forEach((x) => enter(x, 34.1 + i * .05, { y: 0, x: -40, dur: .7 })); });
  // Lena's visit turns red, shakes loose and goes to the short list
  cal.page("team-open", 35.95); const [top, dev] = $$("button", o).filter((e) => /Grant Okonkwo/.test(e.textContent) && e.offsetHeight > 20 && e.offsetHeight < 50).sort((x, y) => x.getBoundingClientRect().top - y.getBoundingClientRect().top), dy = T(o, "Lena Okafor").getBoundingClientRect().top - T(o, "Not fully staffed").getBoundingClientRect().top;
  $$("main *", o).filter((e) => e.contains(top) && e !== top).forEach((e) => (e.style.overflow = "visible")); top.style.zIndex = 60; const os = mark(top, "Offer sent"), nf = T(o, "1 short a cleaner"); set(os, { o: 0 }); set(nf, { o: 0 }); to(nf, 38.1, .3, { o: 1 }, "linear"); to(os, 42.35, .3, { o: 1 }, "linear");
  set(top, { x: 0, y: dy, r: 0, s: 1 }); for (let i = 0; i < 6; i++) to(top, 35.98 + i * .07, .07, { x: (i % 2 ? -1 : 1) * (9 - i * 1.4) }, "soft"); to(top, 36.42, .06, { x: 0 }, "soft"); to(top, 37.0, .4, { s: 1.12, r: -2 }, "out"); to(top, 37.45, .7, { y: 0 }, "inOut"); to(top, 38.15, .35, { s: 1, r: 0 }, "pop");
  at(lost, 1380, 660); float(lost.el, 35.25, 37.3, { from: { x: 260 }, rest: { ry: -5, r: 1 }, out: { x: 700, y: 0 }, dur: 1.0 });
  const why = mark(lost.node, "My car broke down", "border-radius:4px;"); hook((t) => { if (t > 35 && t < 38.5) why.style.background = `rgba(240,166,58,${.34 * clamp((t - 35.9) / .3)})`; });
  // Dispatch works through the list
  head(38.15, 42.85, { x: 60, y: 118, size: 104, align: "center", lines: ["Dispatch goes to work."] });
  cal.cam.go(38.0, 1.1, { ax: 764, z: 1.13, ry: 4, rx: 2 }, "glide"); cal.cam.go(39.2, 3.6, { ry: 0 }, "soft"); at(run, 1480, 706); float(run.el, 38.2, 42.75, { from: { x: 420, y: 60 }, rest: { ry: -6, r: 0 }, out: { x: 700, y: 0 }, dur: 1.15, ph: 1 });
  const steps = $$("ol > li", run.node); $$("*", steps[1]).filter((e) => !e.children.length && /can take it/.test(e.textContent)).forEach((e) => (e.textContent = "Skills, area, hours and other visits.")); // what the check covers; the count on this copy was taken after the offer
  [38.55, 39.2, 41.0, 41.6, 42.1].forEach((t, i) => { const li = steps[i], ic = li.firstElementChild; enter(li, t - .12, { y: 22, dur: .6 }); pop(ic, t, .5, .2); }); set(steps[5], { o: .0 });
  const lanes = ["Rosa Delgado", "Marcus Bell", "Priya Natarajan", "Ana Ruiz", "Devon Clarke"].map((n) => T(o, n).getBoundingClientRect().top - 10);
  const scan = add(`<div class="abs" style="left:281px;top:0;width:1134px;height:56px;border-radius:10px;background:rgba(104,56,239,.13);box-shadow:0 0 0 2px rgba(104,56,239,.55),0 0 34px rgba(104,56,239,.3)"></div>`, cal.plane); set(scan, { o: 0, y: lanes[0] }); to(scan, 39.25, .15, { o: 1 }, "linear"); lanes.slice(1).forEach((y, i) => to(scan, 39.55 + i * .32, .24, { y }, "inOut")); to(scan, 43.0, .3, { o: 0 }, "linear");
  set(dev, { o: 0, s: .7 }); to(dev, 42.15, .1, { o: 1 }, "linear"); to(dev, 42.15, .5, { s: 1 }, "pop"); cal.cam.go(42.9, .75, { ay: 1350, rx: 12 }, "in");
  // one tap on the cleaner's phone
  head(43.35, 47.75, { y: 356, size: 92, lines: ["One tap.", "Covered."], sub: "Nobody had to call around.", subAt: 45.75, at: [43.4, 45.2], eyebrow: ["dispatch", "Dispatch"] });
  const el = ph2.el; el.style.left = 1332 - 211 + "px"; el.style.top = 540 - 434 + "px"; set(el, { persp: 2200, o: 1, y: 1150, rx: 24, ry: 30, r: -7, s: 1.06, x: 0 }); to(el, 43.1, 1.1, { y: 120, s: 1.28, rx: 2, ry: 8, r: 0 }, "expo"); to(el, 44.0, .5, { y: -105, ry: 3 }, "inOut"); to(el, 44.64, .85, { y: 0, s: 1, ry: -2 }, "expo"); to(el, 45.65, 2.0, { ry: -7, rx: 0 }, "soft"); to(el, 47.72, .6, { y: 1250, r: 6 }, "in"); to(el, 48.5, .01, { o: 0 }, "linear");
  tap(ph2.pg("offer-backup"), 287, 796, 44.62); ph2.page("offer-accepted", 44.68); $$("main > *", ph2.doc("offer-accepted")).forEach((e, i) => (i === 1 ? pop(e, 44.72, .6, .8) : enter(e, 44.7 + i * .06, { y: 24, dur: .6 })));
  // and the board fills in
  at(board, 1332, 772); float(board.el, 45.0, 47.66, { from: { y: 420, rx: 40, ry: 0 }, rest: { ry: 4, rx: 5 }, out: { y: 700, r: -3 }, dur: 1.0 }); const done = $$("button", board.node).find((e) => /Grant Okonkwo/.test(e.textContent)); $$("*", board.node).filter((e) => e.contains(done) && e !== done).forEach((e) => (e.style.overflow = "visible")); done.style.zIndex = 50;
  set(done, { o: 0, s: 1.8, y: -46 }); to(done, 45.5, .1, { o: 1 }, "linear"); to(done, 45.5, .48, { s: 1, y: 0 }, "inOut"); const r0 = done.getBoundingClientRect(), b0 = board.node.getBoundingClientRect(), bx = board.el.offsetLeft + (r0.left - b0.left + r0.width / 2) * board.z, by = board.el.offsetTop + (r0.top - b0.top + 28) * board.z;
  burst(bx, by, 45.96, { n: 32, far: 300 }); sweep(board.el, 46.0, "70,197,150", .2);
});

/* ---------- 8 · 60–70 s: you are in charge ---------- */
scene(4, () => {
  head(56.4, 65.7, { x: 104, y: 330, size: 112, white: true, lines: ["You’re always", "in charge."], sub: "Anything a customer or cleaner would see starts on Ask me first.", w: 590 });
  const X = 1330, Y = 122, d = rule.doc, z = rule.z, box = d.querySelector('[role="combobox"]'), rb = box.getBoundingClientRect(), rl = rule.node.getBoundingClientRect(), px = (x) => X - rule.w / 2 + (rb.left - rl.left + x) * z, py = (y) => Y + (rb.top - rl.top + y) * z; // px, py: measured from the menu's button
  rule.el.style.left = X - rule.w / 2 + "px"; rule.el.style.top = Y + "px"; menu.el.style.left = px(-4) + "px"; menu.el.style.top = py(46) + "px"; menu.el.style.zIndex = 6; rule.el.style.zIndex = 5;
  set(rule.el, { persp: 2200, o: 0, y: 900, rx: 34, ry: -14, s: .9 }); to(rule.el, 56.35, .15, { o: 1 }, "linear"); to(rule.el, 56.35, 1.25, { y: 0, rx: 0, ry: 0, s: 1 }, "expo"); sweep(rule.el, 57.4);
  const label = $$("*", box).filter((e) => !e.children.length && e.textContent.trim() === "Ask me first").at(-1), chip = T(d, "Approval required"), says = T(d, "The agent prepares this and waits"); set(box, { s: 1 }); to(box, 60.28, .07, { s: .97 }, "out"); to(box, 60.35, .3, { s: 1 }, "pop");
  hook((t) => { const on = t >= 64.3; if (label.dataset.on === String(on)) return; label.dataset.on = on; label.textContent = on ? "Act and notify me" : "Ask me first"; chip.textContent = on ? "Ready" : "Approval required"; chip.classList.toggle("bg-info/8", !on); chip.classList.toggle("text-info-foreground", !on); chip.classList.toggle("bg-success/8", on); chip.classList.toggle("text-success-foreground", on); says.textContent = on ? "It does this without asking and emails a report each time." : "The agent prepares this and waits for a decision."; }); // the product's own words for each level
  set(chip, { s: 1 }); to(chip, 64.3, .01, { s: .5 }, "linear"); to(chip, 64.32, .5, { s: 1 }, "pop"); set(says, { o: 1 }); to(says, 64.3, .01, { o: 0 }, "linear"); to(says, 64.36, .35, { o: 1 }, "linear");
  menu.el.style.transformOrigin = "30% 0"; set(menu.el, { o: 0, s: .9, y: -14 }); to(menu.el, 60.36, .1, { o: 1 }, "linear"); to(menu.el, 60.36, .4, { s: 1, y: 0 }, "expo"); to(menu.el, 64.32, .16, { o: 0, s: .96 }, "in"); during(rule.el, 56.2, 66.5); during(menu.el, 60.2, 64.7);
  const opts = $$('[role="option"]', menu.doc), tick = $$("svg", opts[1])[0]; opts.forEach((o, i) => { enter(o, 60.42 + i * .07, { y: 18, dur: .5 }); o.removeAttribute("data-highlighted"); });
  hook((t) => { if (t < 56 || t > 66) return; const on = t < 61.0 ? -1 : t < 63.4 ? 1 : 2; opts.forEach((o, i) => (o.style.background = on === i ? "rgba(104,56,239,.11)" : "transparent")); tick.style.transform = t >= 64.1 ? `translateY(${opts[2].offsetTop - opts[1].offsetTop}px)` : ""; });
  const c = pointer(over, 1500, 1060, 1.5); c.show(59.3); c.go(59.35, .85, px(150), py(24)); c.click(60.35); c.go(60.6, .5, px(196), py(46 + 74)); c.go(63.05, .55, px(204), py(46 + 130)); c.click(64.1); c.go(64.7, .7, px(420), py(150)); c.hide(65.1);
  to(rule.el, 64.55, .9, { y: 150, s: 1.03 }, "glide"); to(rule.el, 65.68, .55, { y: -1100, r: -4 }, "in"); to(rule.el, 66.4, .01, { o: 0 }, "linear");
  // “You set the prices”
  at(price2, 1330, 838); float(price2.el, 57.75, 60.1, { from: { x: 200, y: 160 }, rest: { ry: -5, r: 1 }, out: { x: 260, y: 260 } }); T(price2.doc, "Not on a booking form").style.visibility = "hidden";
});

/* ---------- 9 · 70–86 s: one ask ---------- */
{
  const line = (t0, t1, lines, size, when) => head(t0, t1, { x: 120, y: 300, size, white: true, lines, at: when });
  line(70.2, 72.0, [NAME ? `${esc(NAME)},` : "So,", "here’s my ask."], 132, [70.35, 70.75]);
  line(72.1, 78.95, ["30 minutes.", "One real job."], 150, [CUE.c2 ?? 72.25, CUE.c3 ?? 73.75]);
  const w = wave(124, 690, 27); set(w, { o: 0 }); to(w, 70.6, .3, { o: 1 }, "linear"); to(w, 78.9, .25, { o: 0 }, "linear");
  // any of these would do; then the agent who would take it steps in
  const T1 = CUE.show ?? 76.6;
  [["receipt", "#fff0d4;color:#a35c08", "A quote that never went out", "Sales writes it and follows up", "sales", 1240, 748, -2.5, 74.75], ["user-plus", "#e2edff;color:#2b61c4", "A cleaner who called out", "Dispatch finds someone free", "dispatch", 1580, 868, 2, 75.2], ["chat-circle-dots", "#efe9ff;color:#4a2bb0", "A client still waiting", "Care answers from the record", "customer-care", 1222, 984, -1.5, 75.65]].forEach(([ic, st, b, s, who, x, y, r, t], i) => {
    const j = add(`<div class="job"><div class="swap"><div class="ic" style="background:${st}">${icon(ic)}</div><img src="${av(who)}"></div><div><b>${b}</b><small>${s}</small></div></div>`), [ico, face] = $(".swap", j).children, sm = $("small", j); j.style.left = x - j.offsetWidth / 2 + "px"; j.style.top = y - 56 + "px";
    set(j, { persp: 1700, o: 0, x: 220, y: 160, s: .8, rx: 26, r: r * 3 }); to(j, t, .12, { o: 1 }, "linear"); to(j, t, .95, { x: 0, y: 0, s: 1, rx: 0, r }, "expo"); const h = T1 + .35 + i * .34;
    const nm = $("b", j); set(nm, { y: 15 }); to(nm, h, .45, { y: 0 }, "expo"); set(sm, { o: 0, y: 14 }); to(sm, h + .08, .25, { o: 1 }, "linear"); to(sm, h + .08, .5, { y: 0 }, "expo"); set(ico, { s: 1, o: 1 }); to(ico, h, .16, { s: .2 }, "in"); to(ico, h + .14, .04, { o: 0 }, "linear"); set(face, { s: .2, o: 0 }); to(face, h + .14, .04, { o: 1 }, "linear"); to(face, h + .14, .55, { s: 1 }, "pop"); sweep(j, h + .1, "139,102,255", .24);
    hook((now) => { if (now > 74 && now < 80.5) j.style.translate = `0 ${(5 * Math.sin(now * 1.2 + i * 2.1)).toFixed(2)}px`; }); to(j, 78.95 + i * .06, .5, { x: 200, y: 260 }, "in"); to(j, 79.4 + i * .06, .12, { o: 0 }, "linear");
  });
  // the link is with the video
  const L = lockup("z", "#fff", "#fff"); set(L, { x: 120, y: 280, s: .82, o: 0 }); to(L, 79.35, .25, { o: 1 }, "linear"); to(L, 79.35, .8, { y: 236 }, "expo");
  head(79.3, 99, { x: 120, y: 366, size: 118, white: true, lines: ["Bring one job.", "I’ll show you."], at: [79.4, 79.55] });
  const cta = add(`<div class="abs" style="left:120px;top:690px;display:flex;gap:34px;align-items:center"><span class="btn" style="position:relative;background:#fff;color:#4320b4;padding:0 46px;height:104px;border-radius:32px;font-size:40px;font-weight:650;display:flex;gap:16px;box-shadow:0 28px 60px -16px rgba(12,2,60,.65)">Book 30 minutes ${icon("arrow-right")}</span><span style="color:#fff;font-size:38px;font-weight:540;letter-spacing:-.03em">selestial.io</span></div>`), btn = cta.children[0];
  pop(btn, 79.85, .7, .6); enter(cta.children[1], 80.15, { x: -30, y: 0 }); sweep(btn, 81.0, "139,102,255", .32); sweep(btn, 83.6, "139,102,255", .32);
  const p = plate(1400, 742, "Talk soon,", "Malik"); set(p, { o: 0, s: .5 }); const bye = CUE.c5 ?? 81.8; to(p, bye, .1, { o: 1 }, "linear"); to(p, bye, .6, { s: 1 }, "pop");
}
}
