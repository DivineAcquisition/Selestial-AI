/* The Selestial outreach film: Malik, in his own voice, to one cleaning company owner. 1920x1080, 84 seconds. Times are
   seconds on a 120 BPM grid. Who it is for is in prospects.js; index.html?to=<key> picks one. What it says: Selestial is not
   another platform to manage. It takes the work and finishes it (README.md). */
const DURATION = 84;
const WM = 354.47, lockup = (id, mk, wd, parent = stage) => add(`<div class="abs" style="left:0;top:0;transform-origin:0 0"><svg width="${WM}" height="116" viewBox="0 0 ${WM} 116" style="overflow:visible;display:block"><g class="mk" fill="${mk}"><path transform="translate(8 8)" d="${LOGO.mark}"/></g><g class="wd" fill="${wd}"><path d="${LOGO.word}"/></g></svg></div>`, parent);

/* ---------- the violet panel every scene lives in ---------- */
const paper = add(`<canvas style="left:0;top:0;width:${W}px;height:${H + 8}px"></canvas>`);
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
const lookAt = [[0, "hero"], [21, "phone", 1], [32, "hero", 1], [39.6, "sales", 1], [47, "phone", 2], [55.8, "team", 1], [61.6, "rules", 1], [69.6, "hero", 1]];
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
const FULL = rect(-4, -4, W + 8, H + 8, 0), WIDE = rect(56, 168, 1808, 856, 56), HALF = rect(976, 168, 888, 856, 56), RIGHT = rect(800, 56, 1064, 968, 64);
set(panel, { ...FULL, o: 1 });
for (const [t, r, d] of [[9.4, WIDE, .9], [20.9, HALF, .4], [29.05, WIDE, .9], [31.9, FULL, .9], [39.5, RIGHT], [55.4, FULL, .9]]) to(panel, t, d ?? 1, r, "glide");
hook((t) => { room.style.transform = `translate(${-val(panel, "l", t)}px,${-val(panel, "t", t)}px)`; }); // the room holds still while the panel moves over it
{
  let n = 11; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647, box = $("#dust");
  const L = Array.from({ length: 34 }, () => { const z = rnd(), d = z > .8 ? 90 + 190 * rnd() : 4 + 12 * z; return { el: add(`<i style="position:absolute;left:0;top:0;width:${d}px;height:${d}px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,${z > .8 ? .13 : .75}) 0,rgba(255,255,255,${z > .8 ? .07 : .3}) 45%,transparent 70%)"></i>`, box), x: rnd() * W, y: rnd() * H, v: 14 + 50 * z, a: rnd() * 6.28, z }; });
  hook((t) => { const on = Math.max(1 - clamp((t - 9.3) / .4), clamp((t - 32.6) / .5) * (1 - clamp((t - 39.3) / .3)), clamp((t - 56) / .5)); box.style.opacity = on; box.style.visibility = on ? "inherit" : "hidden"; if (!on) return; for (const p of L) { const y = (((p.y - t * p.v) % (H + 320)) + H + 320) % (H + 320) - 160; p.el.style.transform = `translate(${(p.x + 46 * Math.sin(t * .35 + p.a)).toFixed(2)}px,${y.toFixed(2)}px)`; p.el.style.opacity = .55 + .45 * Math.sin(t * 1.3 + p.a * 3); } });
}
const tag = add(`<div class="tag" style="z-index:30;right:64px;top:17px">Example with sample data</div>`); set(tag, { o: 0 }); to(tag, 11, .4, { o: 1 }, "linear"); to(tag, 69.4, .3, { o: 0 }, "linear");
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
const price = piece("services", (d) => T(d, "Deep clean", "a"), { z: 1.3, r: 18, parent: over });
const rule = piece("perm-menu", (d) => $$("main li", d).find((l) => l.offsetHeight > 400), { h: 1500, width: 640, z: 1.6, r: 16, parent: over, prep: (e) => { // one action, without the small print around it
  $("dl", e).style.display = "none"; T(e.ownerDocument, "Pause", "button").parentElement.style.display = "none"; T(e.ownerDocument, "Lowering a level").style.display = "none"; $$("ul > li", e).slice(1).forEach((l) => (l.style.display = "none"));
  const li = $("ul > li", e); $$("span", li).find((x) => x.textContent.trim() === "Rule:").parentElement.style.display = "none"; T(e.ownerDocument, "Who decides, reports", "button").parentElement.style.display = "none"; T(e.ownerDocument, "The agent prepares this and waits").textContent = "The agent prepares this and waits for a decision.";
} });
const board = piece("team-covered", (d) => $$("main .grid", d).find((r) => /Devon/.test(r.textContent) && r.offsetHeight === 57).parentElement, { width: 760, z: 1.34, r: 14, parent: over, prep: (e) => [...e.children].forEach((r, i) => { if (i && !/^(Ana Ruiz|Devon Clarke|Lena Okafor)/.test(r.textContent.trim())) r.style.display = "none"; if (!i) $$("span", r).forEach((x, n) => n % 2 && (x.style.display = "none")); }) });

// Seconds where something crosses the frame quickly: drawn with motion blur.
window.FAST = [[3.5, 9], [9.3, 10.8], [11.8, 13.8], [14.6, 16.3], [17.9, 19], [21.6, 23.4], [28.9, 33.2], [35.9, 36.9], [39.2, 42.1], [42.7, 43.8], [45, 46], [47.4, 48.3], [50, 51], [52.2, 53.6], [54.3, 58.4], [61.3, 63.3], [63.9, 67.4], [69.3, 71.9], [72, 74.8], [77.4, 80]];
window.DURATION = DURATION; window.seek = (t) => TL.render(t);
window.ready = Promise.all([document.fonts.load("600 20px Inter"), ...loading]).then(() => { scenes(); return Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); }).then(() => TL.render(0));
if (location.hash === "#play") ready.then(() => { const s = performance.now(); (function f() { seek(((performance.now() - s) / 1000) % DURATION); requestAnimationFrame(f); })(); });

function scenes() {
/* ---------- Malik: a photo that is never altered, with his voice moving around it ---------- */
const me = add(`<div class="me"><i class="ringv"></i><i class="ringv"></i><i class="ringv"></i><div class="disc"><img src="photos/malik.png"></div></div>`), rings = $$(".ringv", me);
hook((t) => rings.forEach((r, i) => { const v = level(t - i * .06); r.style.transform = `scale(${(1.05 + v * (.07 + .085 * i)).toFixed(4)})`; r.style.opacity = (.9 - .24 * i).toFixed(3); })); // the outer rings follow a moment later
/** Middle of the circle at x, y; s times its full 520 px. */
const spot = (x, y, s) => ({ x: x - 260, y: y - 260, s });
set(me, { ...spot(1400, 486, 1), o: 1 }); to(me, 0, 9, { s: 1.03 }, "linear");
for (const [t, d, p] of [[9.4, 1, spot(128, 88, .21)], [31.95, 1.1, spot(1400, 520, 1.05)], [39.4, 1, spot(158, 926, .3)], [55.5, 1, spot(128, 118, .24)], [61.5, 1, spot(178, 910, .3)], [69.6, 1.15, spot(1400, 400, 1)], [78.2, 1.1, spot(1400, 456, 1.02)]]) to(me, t, d, p, "glide");
/** Bars that move with the voice. */
const wave = (x, y, n, parent = stage) => { const w = add(`<div class="wave" style="left:${x}px;top:${y}px">${"<i></i>".repeat(n)}</div>`, parent); [...w.children].forEach((b, i) => { const mid = 1 - Math.abs(i - (n - 1) / 2) / (n / 2); hook((t) => { if (val(w, "o", t) < .01) return; const v = level(t - Math.abs(i - (n - 1) / 2) * .018); b.style.transform = `scaleY(${(.09 + v * (.25 + .65 * mid) * (.62 + .38 * Math.sin(i * 2.4 + t * 13))).toFixed(4)})`; }); }); return w; };
const plate = (x, y, b, s) => { const p = add(`<div class="plate" style="z-index:42;left:0;top:0"><b>${b}</b><span>${s}</span></div>`); p.style.left = x - p.offsetWidth / 2 + "px"; p.style.top = y + "px"; return p; };
const put = (el, x, y) => { el.style.left = x - el.offsetWidth / 2 + "px"; el.style.top = y - el.offsetHeight / 2 + "px"; return el; };
const US = COMPANY ? esc(COMPANY) : "Your cleaning company", tick = `<i class="tk">${icon("check")}</i>`;

/* ---------- 1 · 0–10 s: hello. All of it is there in the first frame, which is the thumbnail ---------- */
{
  const hey = NAME ? `Hey ${esc(NAME)},` : "Hey there,", big = Math.min(168, 168 * 9.5 / Math.max(9.5, hey.length)), OUT = CUE.pitched ?? 4.1, NOT = CUE.not ?? 7.1;
  const el = add(`<div class="abs" style="left:120px;top:248px"><div class="pill">${`<svg viewBox="8 8 74 100" fill="#fff"><path transform="translate(8 8)" d="${LOGO.mark}"/></svg>`}<span>${COMPANY ? `Made for ${esc(COMPANY)}` : "For cleaning company owners"}</span></div>
    <div class="h white" style="margin-top:46px;font-size:${big}px"><span class="ln"><span>${hey}</span></span><span class="ln"><span class="lav">it’s Malik.</span></span></div></div>`), pill = $(".pill", el);
  const w = wave(124, 720, 27); set(w, { o: 1 }); const p = plate(1400, 766, "Malik Sannie", "Founder, Selestial"); sweep(pill, .6, "255,255,255", .4);
  set(el, { o: 1 }); set(pill, { o: 1 }); $$(".ln > span", el).forEach((l, i) => { set(l, { y: 0 }); to(l, OUT - .4 + i * .05, .4, { y: -big * 1.5 }, "in"); }); to(pill, OUT - .4, .3, { o: 0 }, "linear"); to(w, OUT - .4, .3, { o: 0 }, "linear"); to(el, OUT + .1, .01, { o: 0 }, "linear");
  set(p, { s: 1, y: 0, o: 1 }); to(p, 9.3, .35, { y: 60, s: .8 }, "in"); to(p, 9.46, .17, { o: 0 }, "linear");
  // all the other software, arriving one window after another
  const bar = (a, h = 14) => `<u style="width:${a}%;height:${h}px"></u>`, body = [`<div class="g3"><u></u><u></u><u></u></div>${bar(92)}${bar(70)}${bar(84)}`, `<div class="gb">${[40, 66, 52, 84, 60, 96].map((h) => `<u style="height:${h}%"></u>`).join("")}</div>`, `${[88, 74, 92, 66, 80].map((a) => `<div class="gr"><u class="sq"></u>${bar(a - 18, 16)}</div>`).join("")}`];
  [["Dashboard", 0, 330, 330, -5], ["Alerts", 2, 720, 260, 4, "38"], ["Reports", 1, 480, 610, 3], ["Tasks", 2, 860, 660, -4, "112"], ["Pipeline", 0, 270, 800, 5], ["Inbox", 2, 640, 440, -2, "56"], ["Settings", 0, 905, 400, 6], ["Schedule", 1, 380, 520, -3]].forEach(([n, b, x, y, r, count], i) => {
    const g = put(add(`<div class="gen"><header><i></i><i></i><i></i><b>${n}</b>${count ? `<em>${count}</em>` : ""}</header><section>${body[b]}</section></div>`), x, y), t = OUT + (NOT - .75 - OUT) * (i / 8) ** .85; g.style.zIndex = 10 + i;
    set(g, { persp: 1700, o: 0, y: 420, x: -160, rx: 34, r: r * 3, s: .8 }); to(g, t, .1, { o: 1 }, "linear"); to(g, t, .75, { y: 0, x: 0, rx: 0, r, s: 1 }, "expo"); to(g, NOT - .1 + (7 - i) * .02, .5, { x: -1500, y: -120 + 60 * (i % 3), r: r * 5 - 14 }, "in"); to(g, NOT + .6, .01, { o: 0 }, "linear");
  });
  head(NOT + .1, 9.15, { x: 120, y: 330, size: 150, white: true, lines: ["This isn’t", "that."], at: [NOT + .14, NOT + .5] });
}

/* ---------- 2 and 3 · 10–32 s: the same call-out, twice ---------- */
const list = (cls, title, sub, chip, rows, total) => add(`<div class="todo ${cls}"><header>${title}<div><b>${sub}</b><small>Lena called out · Wednesday, 1:00 PM</small></div>${chip}</header>${rows.map(([ic, a, b]) => `<div class="it"><div class="ic">${icon(ic)}</div><div><b>${a}</b><small>${b}</small></div><span class="who"></span></div>`).join("")}<footer><span>Done by you</span><strong>${total}</strong></footer></div>`, over);
{
  // the color drains: a grey room over the violet one
  const drab = add(`<div id="drab"></div>`); stage.insertBefore(drab, over); set(drab, { l: 56, t: 168, w: 1808, h: 856, rad: 56, o: 0 }); to(drab, 9.55, .5, { o: 1 }, "linear"); to(drab, 21.95, .95, { w: 890 }, "glide"); to(drab, 29.2, .7, { l: -960 }, "in"); to(drab, 30, .01, { o: 0 }, "linear");
  const H1 = { x: 200, y: 40, size: 84, align: "center" };
  head(9.95, 11.2, { ...H1, lines: ["A cleaner calls out."] }); head(11.4, 14.35, { ...H1, lines: ["A platform sends you an alert."] });
  const sorry = put(add(`<div class="sorry"><b>Lena</b>So sorry, I can’t make it Wednesday.</div>`, over), 960, 596); set(sorry, { o: 0, s: .5, y: 40 }); to(sorry, 10.2, .1, { o: 1 }, "linear"); to(sorry, 10.2, .6, { s: 1, y: 0 }, "pop"); to(sorry, 11.7, .4, { x: -460, s: .4 }, "in"); to(sorry, 11.95, .15, { o: 0 }, "linear"); head(14.6, 18.35, { ...H1, lines: ["The rest is on you."] }); head(18.6, 21.75, { ...H1, lines: ["You still did the work."], at: [20.35] }); head(18.55, 20.1, { ...H1, lines: ["The software got organized."] });
  const al = put(add(`<div class="alert"><div class="ic">${icon("bell-ringing")}</div><b>Cleaner unavailable</b><p>1 visit needs attention.<br>Wednesday, 1:00 PM</p><div class="ab">View alert</div></div>`, over), 500, 596);
  set(al, { persp: 1800, o: 0, y: 260, rx: 26, s: .84, x: 0 }); to(al, 11.9, .12, { o: 1 }, "linear"); to(al, 11.9, .8, { y: 0, rx: 0, s: 1 }, "expo"); for (let i = 0; i < 8; i++) to($(".ic", al), 12.35 + i * .07, .07, { r: (i % 2 ? -1 : 1) * (15 - i * 1.7) }, "soft"); to($(".ic", al), 12.92, .1, { r: 0 }, "soft"); to(al, 14.4, .4, { s: .8, o: 0 }, "in");
  const A = list("drab", `<div class="ic">${icon("sliders-horizontal")}</div>`, "A typical platform", `<em class="clk">6:12 AM</em>`, [["calendar-blank", "Check the schedule", "Who’s free? Who’s trained?"], ["chat-circle-dots", "Text five people", "One at a time"], ["clock", "Wait", "For somebody to say yes"], ["table", "Fix the calendar", "And tell the client"]], 0); put(A, 1330, 596);
  set(A, { persp: 2200, o: 0, x: 0, y: 700, rx: 24, s: 1 }); to(A, 12.75, .12, { o: 1 }, "linear"); to(A, 12.75, 1, { y: 0, rx: 0 }, "expo"); to(A, 21.95, .95, { x: 500 - 1330, s: .94 }, "glide"); to(A, 29.2, .7, { x: 500 - 1330 - 1016 }, "in"); to(A, 29.95, .01, { o: 0 }, "linear");
  const T = [13.3, 14.7, 16.1, 17.0], D = [14.5, 15.85, 16.95, 18.0], rows = $$(".it", A), n = $("strong", A), clk = $(".clk", A);
  rows.forEach((r, i) => { enter(r, T[i] - .08, { y: 34, dur: .6 }); const w = $(".who", r); w.innerHTML = "You"; pop(w, D[i], .45, .4); });
  const wait = add(`<div class="dots3"><i></i><i></i><i></i></div>`, rows[2]); hook((t) => { wait.style.opacity = t > 16.1 && t < D[2] ? 1 : 0; [...wait.children].forEach((d, i) => (d.style.transform = `translateY(${(-7 * Math.max(0, Math.sin(t * 9 - i * .9))).toFixed(2)}px)`)); });
  hook((t) => { if (t < 9 || t > 33) return; const v = D.filter((d) => t >= d).length; if (n.textContent !== String(v)) n.textContent = v; const m = 372 + Math.round(96 * Ez.soft(clamp((t - 13.3) / 4.7))), c = `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} AM`; if (clk.textContent !== c) clk.textContent = c; }); // 6:12 to 7:48
  set($("footer", A), { s: 1 }); to($("footer", A), 21.1, .14, { s: 1.045 }, "out"); to($("footer", A), 21.24, .5, { s: 1 }, "pop");
  // five texts, one after another
  ["Ana", "Marcus", "Priya", "Sam", "Devon"].forEach((w, i) => { const b = put(add(`<div class="ask">Hey ${w}, can you cover Wed at 1?</div>`, over), 480 + (i % 2) * 90, 330 + i * 124), t = 14.8 + i * .2; set(b, { o: 0, x: 420, s: .7 }); to(b, t, .08, { o: 1 }, "linear"); to(b, t, .5, { x: 0, s: 1 }, "expo"); to(b, 18.0 + i * .04, .4, { x: -160 }, "in"); to(b, 18.25 + i * .04, .15, { o: 0 }, "linear"); });
  // and now the software is tidy
  const cells = Array.from({ length: 28 }, (_, i) => `<u class="${[1, 3, 8, 9, 12, 17, 18, 20, 24, 26].includes(i) ? "on" : ""}"></u>`).join(""), sch = put(add(`<div class="gen big"><header><i></i><i></i><i></i><b>Schedule</b><em>Up to date</em></header><section><div class="cells">${cells}</div></section></div>`, over), 505, 596);
  set(sch, { persp: 1800, o: 0, y: 300, rx: 26, s: .86, x: 0 }); to(sch, 18.35, .12, { o: 1 }, "linear"); to(sch, 18.35, .85, { y: 0, rx: 0, s: 1 }, "expo"); to(sch, 21.6, .55, { x: -960 }, "in"); to(sch, 22.2, .01, { o: 0 }, "linear");

  // the same four jobs, done
  head(22.1, 29.15, { ...H1, lines: ["Same call-out, with Selestial."] });
  const B = list("viol", `<img src="${av("dispatch")}">`, US, `<em class="live"><i></i>Selestial</em>`, [["calendar-blank", "Finds who’s free and trained", "Skills, area and hours checked"], ["chat-circle-dots", "Sends the offer", "Texted to Devon"], ["hand-palm", "Gets the yes", "Devon accepted"], ["table", "Updates the schedule", "The client’s time hasn’t changed"]], 0); put(B, 1420, 596);
  const go = [CUE.b2 ?? 24.2, 0, 0, 0].map((v, i, a) => a[0] + [.25, 2.05, 3.0, 4.15][i]), ro = $$(".it", B), hb = $("header b", B); if (US.length > 24) hb.style.fontSize = Math.max(18, 27 * 24 / US.length) + "px";
  set(B, { persp: 2200, o: 0, x: 0, y: 700, rx: 24, s: .94 }); to(B, 22.35, .12, { o: 1 }, "linear"); to(B, 22.35, 1, { y: 0, rx: 0 }, "expo"); to(B, 29.4, .5, { s: .86 }, "in"); to(B, 29.55, .35, { o: 0 }, "linear");
  ro.forEach((r, i) => { set(r, { o: .42 }); to(r, go[i] - .05, .3, { o: 1 }, "linear"); const w = $(".who", r); w.innerHTML = tick; w.className = "who ok"; pop(w, go[i] + .4, .5, .2); sweep(r, go[i] + .35, "70,197,150", .2); });

  // one message
  head(29.5, 31.85, { ...H1, lines: ["You get one message."] });
  at(board, 960, 800); const bz = board.el; set(bz, { persp: 2200, o: 0, y: 420, rx: 34, s: 1 }); to(bz, 29.6, .15, { o: 1 }, "linear"); to(bz, 29.6, .95, { y: 0, rx: 4 }, "expo"); to(bz, 31.8, .5, { y: 700 }, "in"); during(bz, 29, 32.6);
  const done = $$("button", board.node).find((e) => /Grant Okonkwo/.test(e.textContent)); $$("*", board.node).filter((e) => e.contains(done) && e !== done).forEach((e) => (e.style.overflow = "visible")); done.style.zIndex = 50; set(done, { o: 0, s: 1.8, y: -46 }); to(done, 30.25, .1, { o: 1 }, "linear"); to(done, 30.25, .48, { s: 1, y: 0 }, "inOut");
  const M = put(add(`<div class="msg"><img src="${av("dispatch")}"><div><b>Selestial</b><p><span>Covered.</span> Devon has Wednesday at 1:00 PM.</p></div><em>now</em></div>`, over), 960, 430), OK = CUE.covered ?? 31.05;
  set(M, { persp: 1600, o: 0, y: -260, rx: -20, s: .8 }); to(M, 30.05, .1, { o: 1 }, "linear"); to(M, 30.05, .75, { y: 0, rx: 0, s: 1 }, "pop"); to(M, OK, .12, { s: 1.05 }, "out"); to(M, OK + .12, .6, { s: 1 }, "pop"); to(M, 31.9, .45, { y: -560 }, "in"); to(M, 32.4, .01, { o: 0 }, "linear");
  const cov = $("span", M); hook((t) => { if (t > 29 && t < 33) cov.style.backgroundSize = `${100 * Ez.soft(clamp((t - OK) / .4))}% 100%`; }); burst(960, 430, OK + .05, { n: 34, far: 460 });
}

/* ---------- 4 · 32–40 s: the difference ---------- */
{
  head(32.55, 33.75, { x: 120, y: 356, size: 112, white: true, lines: ["That’s the", "difference."] });
  head(32.75, 36.25, { x: 120, y: 356, size: 112, white: true, lines: ["Not a tool to", "run your office."], at: [34.05, 34.95] });
  head(36.4, 39.35, { x: 120, y: 356, size: 112, white: true, lines: ["We take the work.", "And we finish it."], at: [36.6, 37.7] });
  const w = wave(124, 690, 27); set(w, { o: 0 }); to(w, 32.6, .3, { o: 1 }, "linear"); to(w, 39.2, .25, { o: 0 }, "linear");
}

/* ---------- 5 · 40–56 s: one morning ---------- */
{
  head(40.1, 52.35, { x: 96, y: 96, size: 84, lines: ["One morning.", "You’re on a job."], at: [40.25, 41.5] });
  head(52.4, 55.45, { x: 96, y: 96, size: 84, lines: ["Four things,", "done."], at: [52.5, 53.1] });
  // your phone, face down the whole time
  const ph = add(`<div class="back"><div class="cam"><i></i><i></i><i></i></div><svg viewBox="8 8 74 100"><path transform="translate(8 8)" d="${LOGO.mark}"/></svg></div>`, over); put(ph, 470, 742);
  set(ph, { persp: 2200, o: 0, y: 700, r: -30, s: .93, rx: 0 }); to(ph, 41.1, .1, { o: 1 }, "linear"); to(ph, 41.1, .95, { y: 0, r: -9 }, "expo"); to(ph, 42.2, 13, { r: -7 }, "linear"); to(ph, 55.5, .5, { y: 800, r: -24 }, "in"); to(ph, 56.1, .01, { o: 0 }, "linear");
  const J = [["sales", "A new customer", "Asked for a price", "Deep clean, $330. Thursday, 8:00 AM", "Booked", 42.8, 44.35], ["sales", "A quote that went quiet", "No reply for two days", "Followed up, with the quote attached", "Followed up", 45.1, 46.55], ["customer-care", "A client’s Friday", "Needs a different day", "Now Monday at 9:00 AM, and covered", "Moved", 47.45, 49.25], ["recruiter", "A new applicant", "Waiting to hear back", "Answered, and checked against your list", "Screened", 50.1, 51.5]];
  J.forEach(([who, a, b0, b1, chip, t, d], i) => {
    const c = add(`<div class="card4"><img src="${av(who)}"><div><b>${a}</b><small>${b0}</small><small class="af">${b1}</small></div><span class="spin"></span><span class="okc">${icon("check")}${chip}</span></div>`, over); c.style.left = "880px"; c.style.top = 124 + i * 213 + "px"; const [s0, s1] = $$("small", c), sp = $(".spin", c), ok = $(".okc", c);
    set(c, { persp: 2000, o: 0, y: 300, x: 120, rx: 30, s: .9 }); to(c, t, .12, { o: 1 }, "linear"); to(c, t, .85, { y: 0, x: 0, rx: 0, s: 1 }, "expo"); to(c, 55.4 + i * .05, .5, { x: 1200 }, "in"); to(c, 56.1, .01, { o: 0 }, "linear");
    set(s0, { o: 1, y: 0 }); to(s0, d - .06, .2, { o: 0, y: -14 }, "in"); set(s1, { o: 0, y: 16 }); to(s1, d + .1, .25, { o: 1 }, "linear"); to(s1, d + .1, .5, { y: 0 }, "expo"); set(sp, { o: 1 }); to(sp, d - .04, .1, { o: 0 }, "linear"); hook((x) => { if (x > t && x < d + .2) sp.style.rotate = `${((x * 420) % 360).toFixed(1)}deg`; }); pop(ok, d, .5, .3); sweep(c, d + .05, "70,197,150", .22);
  });
  // the count
  const C = add(`<div class="score"><div><strong>0</strong><span>Done</span></div><div class="z"><strong>0</strong><span>By you</span></div></div>`, over); C.style.left = "250px"; C.style.top = "610px"; const [dn, by] = $$(".score > div", C), num = $("strong", dn), AT = [44.35, 46.55, 49.25, 51.5];
  set(C, { o: 0, y: 60, s: .7 }); to(C, 43.6, .15, { o: 1 }, "linear"); to(C, 43.6, .6, { y: 0, s: 1 }, "pop"); to(C, 55.4, .45, { y: 700 }, "in"); to(C, 55.9, .01, { o: 0 }, "linear");
  hook((t) => { if (t < 40 || t > 57) return; const v = String(AT.filter((a) => t >= a).length); if (num.textContent !== v) num.textContent = v; }); set(dn, { s: 1 }); set(by, { s: 1 }); for (const a of AT) { to(dn, a, .1, { s: 1.12 }, "out"); to(dn, a + .1, .4, { s: 1 }, "pop"); } to(by, 54.35, .14, { s: 1.2 }, "out"); to(by, 54.49, .6, { s: 1 }, "pop"); burst(580, 700, 54.4, { n: 26, far: 260 });
  const nt = add(`<div class="foot">Each of these runs by itself once you turn it on.</div>`, over); nt.style.left = "880px"; nt.style.top = "984px"; set(nt, { o: 0 }); to(nt, 43.4, .4, { o: 1 }, "linear"); to(nt, 55.3, .25, { o: 0 }, "linear");
}

/* ---------- 6 · 56–62 s: a lever ---------- */
{
  head(56.2, 57.75, { x: 60, y: 110, size: 150, align: "center", white: true, lines: ["That’s leverage."] });
  head(57.85, 61.55, { x: 60, y: 96, size: 96, align: "center", white: true, lines: ["An office’s worth of work.", "Without being the office."], at: [57.9, 59.45] });
  const PX = 1230, PY = 852, rig = add(`<div class="abs" style="left:0;top:0;width:${W}px;height:${H}px"></div>`), beam = add(`<div class="beam" style="left:290px;top:${PY - 13}px;width:1340px;transform-origin:${PX - 290}px 13px"></div>`, rig);
  add(`<svg class="abs" style="left:${PX - 80}px;top:${PY + 10}px" width="160" height="132" viewBox="0 0 160 132"><path d="M80 4 152 124a6 6 0 0 1-5 6H13a6 6 0 0 1-5-6Z" fill="#fff"/><path transform="translate(57 48) scale(.62)" d="${LOGO.mark}" fill="#6838ef"/></svg>`, rig);
  // on the short end, everything an office does; on the long end, you
  const pile = add(`<div class="pile">${[["receipt", "Quotes"], ["chat-circle-dots", "Client texts"], ["bell-ringing", "Follow-ups"], ["calendar-blank", "Schedule"], ["user-plus", "Hiring"], ["hand-palm", "Call-outs"]].map(([ic, n]) => `<div><i>${icon(ic)}</i>${n}</div>`).join("")}</div>`, beam), you = add(`<div class="you">${NAME ? esc(NAME) : "You"}</div>`, beam);
  const A0 = 10.5, A1 = -6.5; set(rig, { y: 760, o: 1 }); to(rig, 55.95, 1, { y: 0 }, "expo"); to(rig, 61.5, .5, { y: 800 }, "in"); to(rig, 62.05, .01, { o: 0 }, "linear"); set(beam, { r: A0 }); to(beam, 57.15, .16, { r: A0 + .9 }, "out"); to(beam, 57.31, 1.15, { r: A1 }, "spring"); to(beam, 58.6, 3, { r: A1 - .8 }, "soft");
  [...pile.children].forEach((c, i) => { set(c, { o: 0, y: -200, s: .8 }); to(c, 56.15 + i * .07, .1, { o: 1 }, "linear"); to(c, 56.15 + i * .07, .5, { y: 0, s: 1 }, "pop"); }); set(you, { y: -240, o: 0 }); to(you, 56.75, .1, { o: 1 }, "linear"); to(you, 56.75, .42, { y: 0 }, "in");
}

/* ---------- 7 · 62–70 s: your rules ---------- */
{
  head(62.2, 65.95, { x: 104, y: 330, size: 112, white: true, lines: ["It runs on", "your rules."], at: [62.35, 62.9], sub: "Your prices. Your limits.", subAt: 64.0, w: 590 });
  head(66.1, 69.55, { x: 104, y: 330, size: 112, white: true, lines: ["You get the", "real calls."], at: [66.2, 67.9], sub: "Nothing else.", subAt: 68.6, w: 590 });
  const d = rule.doc, X = 1330; rule.el.style.left = X - rule.w / 2 + "px"; rule.el.style.top = "122px"; $$("*", d.querySelector('[role="combobox"]')).filter((e) => !e.children.length && e.textContent.trim() === "Ask me first").at(-1).textContent = "Act and notify me"; const chip = T(d, "Approval required"); chip.textContent = "Ready"; chip.classList.remove("bg-info/8", "text-info-foreground"); chip.classList.add("bg-success/8", "text-success-foreground"); T(d, "The agent prepares this and waits").textContent = "It does this without asking and emails a report each time.";
  set(rule.el, { persp: 2200, o: 0, y: 900, rx: 34, ry: -14, s: .9 }); to(rule.el, 62.15, .15, { o: 1 }, "linear"); to(rule.el, 62.15, 1.15, { y: 0, rx: 0, ry: 0, s: 1 }, "expo"); sweep(rule.el, 63.2); to(rule.el, 65.85, .5, { y: -1000, r: -4 }, "in"); to(rule.el, 66.5, .01, { o: 0 }, "linear"); during(rule.el, 62, 66.6);
  at(price, 1130, 830); float(price.el, 63.95, 65.85, { from: { x: -160, y: 200 }, rest: { ry: 5, r: -1.5 }, out: { y: 500 }, dur: .9 }); T(price.doc, "Not on a booking form").style.visibility = "hidden";
  const lim = put(add(`<div class="lim"><span>Discount limit</span><strong>10%</strong></div>`), 1600, 830); set(lim, { persp: 1700, o: 0, y: 260, rx: 26, r: 6, s: .85 }); to(lim, 64.85, .1, { o: 1 }, "linear"); to(lim, 64.85, .8, { y: 0, rx: 0, r: 2, s: 1 }, "expo"); to(lim, 65.85, .5, { y: 600 }, "in"); to(lim, 66.4, .01, { o: 0 }, "linear");
  const c = put(add(`<div class="call"><header><img src="${av("sales")}"><b>Sales</b><em>Needs you</em></header><h4>Maria asked for 20% off a regular clean.</h4><p>Your limit is 10%.</p><div><span class="btn prim">Offer 10%</span><span class="btn sec">Keep my price</span></div></div>`), X, 520);
  set(c, { persp: 2200, o: 0, y: 800, rx: 32, ry: -12, s: .9 }); to(c, 66.3, .12, { o: 1 }, "linear"); to(c, 66.3, 1, { y: 0, rx: 0, ry: 0, s: 1 }, "expo"); to(c, 67.4, 2, { ry: 3, rx: 1 }, "soft"); to(c, 69.5, .5, { y: -1000, r: -4 }, "in"); to(c, 70.1, .01, { o: 0 }, "linear");
  const b = $(".prim", c), P = pointer(over, 1600, 1040, 1.6), px = X - c.offsetWidth / 2 + b.offsetLeft + b.offsetWidth * .62, py = 520 - c.offsetHeight / 2 + b.offsetTop + b.offsetHeight * .6; P.show(67.6); P.go(67.65, .85, px, py); P.click(68.75); P.hide(69.35); set(b, { s: 1 }); to(b, 68.67, .08, { s: .94 }, "out"); to(b, 68.75, .35, { s: 1 }, "pop");
}

/* ---------- 8 · 70–84 s: one ask ---------- */
{
  const Z2 = CUE.z2 ?? 71.1, Z3 = CUE.z3 ?? 74.7, DONE = CUE.done ?? 77.6;
  head(70.2, Z3 - .55, { x: 120, y: 290, size: 128, white: true, lines: ["Bring me one", "thing."], at: [70.4, Z2 + .45], sub: "Something you’re tired of doing yourself.", subAt: Z2 + 1.1, w: 800 });
  head(Z3 - .1, 78.25, { x: 120, y: 290, size: 150, white: true, lines: ["30 minutes.", "Just done."], at: [Z3, DONE - .15] });
  const w = wave(124, 730, 27); set(w, { o: 0 }); to(w, 70.4, .3, { o: 1 }, "linear"); to(w, 78.15, .25, { o: 0 }, "linear");
  // any of these would do
  [["receipt", "#fff0d4;color:#a35c08", "Chasing quotes", "sales", 1236, 748, -2.5], ["user-plus", "#e2edff;color:#2b61c4", "Covering call-outs", "dispatch", 1580, 868, 2], ["chat-circle-dots", "#efe9ff;color:#4a2bb0", "Answering clients", "customer-care", 1240, 984, -1.5]].forEach(([ic, st, b, who, x, y, r], i) => {
    const j = put(add(`<div class="job"><div class="swap"><div class="ic" style="background:${st}">${icon(ic)}</div><img src="${av(who)}"></div><b>${b}</b><span class="who ok">${tick}</span></div>`), x, y), [ico, face] = $(".swap", j).children, t = Z2 + 1.15 + i * .4, h = DONE + i * .16;
    set(j, { persp: 1700, o: 0, x: 220, y: 160, s: .8, rx: 26, r: r * 3 }); to(j, t, .12, { o: 1 }, "linear"); to(j, t, .95, { x: 0, y: 0, s: 1, rx: 0, r }, "expo"); set(ico, { s: 1, o: 1 }); to(ico, h - .14, .16, { s: .2 }, "in"); to(ico, h, .04, { o: 0 }, "linear"); set(face, { s: .2, o: 0 }); to(face, h, .04, { o: 1 }, "linear"); to(face, h, .55, { s: 1 }, "pop"); pop($(".who", j), h + .06, .5, .2); sweep(j, h, "70,197,150", .24);
    hook((now) => { if (now > 71 && now < 80) j.style.translate = `0 ${(5 * Math.sin(now * 1.2 + i * 2.1)).toFixed(2)}px`; }); to(j, 78.3 + i * .06, .5, { x: 200, y: 260 }, "in"); to(j, 78.75 + i * .06, .12, { o: 0 }, "linear");
  });
  // the link is with the video
  const L = lockup("z", "#fff", "#fff"); set(L, { x: 120, y: 280, s: .82, o: 0 }); to(L, 78.65, .25, { o: 1 }, "linear"); to(L, 78.65, .8, { y: 236 }, "expo");
  head(78.6, 99, { x: 120, y: 366, size: 118, white: true, lines: ["Bring one thing.", "See it done."], at: [78.7, 78.85] });
  const cta = add(`<div class="abs" style="left:120px;top:690px;display:flex;gap:34px;align-items:center"><span class="btn" style="position:relative;background:#fff;color:#4320b4;padding:0 46px;height:104px;border-radius:32px;font-size:40px;font-weight:650;display:flex;gap:16px;box-shadow:0 28px 60px -16px rgba(12,2,60,.65)">Book 30 minutes ${icon("arrow-right")}</span><span style="color:#fff;font-size:38px;font-weight:540;letter-spacing:-.03em">selestial.io</span></div>`), btn = cta.children[0];
  pop(btn, 79.1, .7, .6); enter(cta.children[1], 79.4, { x: -30, y: 0 }); sweep(btn, 80.2, "139,102,255", .32); sweep(btn, 82.2, "139,102,255", .32);
  const p = plate(1400, 742, "Malik Sannie", "Founder, Selestial"); set(p, { o: 0, s: .5 }); to(p, 79.6, .1, { o: 1 }, "linear"); to(p, 79.6, .6, { s: 1 }, "pop");
}
}
