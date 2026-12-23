/* Selestial product film, 2 minutes at 1920x1080. Times are seconds on a 120 BPM grid (a bar is 2 s).
   One day at Juniper Cleaning Co., the product's own fictional demo company, on the product's own screens. */
const DURATION = 120;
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
const lookAt = [[0, "hero"], [10, "team", 1.5], [16, "sales", 1], [24, "phone", 1], [30, "week", 1], [35.6, "alert", 1.2], [43, "phone", 1.2], [48, "team", 1], [52, "week", 1], [62, "rose", 1.2], [72, "sales", 1], [77, "team", 1], [82, "ember", 1.2], [92, "rules", 1], [100, "week", 1], [108, "hero", 1]];
const pc = $("canvas", panel).getContext("2d"), MW = 160, MH = 90, pim = pc.createImageData(MW, MH);
hook((t) => {
  if (t < 6.8) return;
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
set(panel, { ...rect(952, 532, 16, 16, 5), o: 0 }); to(panel, 6.95, .05, { o: 1 }, "linear");
to(panel, 6.95, .6, rect(890, 470, 140, 140, 40), "spring"); to(panel, 7.55, .5, FULL, "inOut");
for (const [t, r] of [[16, RIGHT], [24, LEFT], [30, WIDE], [43, RIGHT], [48, LEFT], [52, RIGHT], [62, LEFT], [72, RIGHT], [77, LEFT], [82, RIGHT], [92, FULL], [100, WIDE], [108, FULL]]) to(panel, t, 1, r, "glide");
hook((t) => { room.style.transform = `translate(${-val(panel, "l", t)}px,${-val(panel, "t", t)}px)`; }); // the room holds still while the panel moves over it
{
  let n = 11; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647, box = $("#dust");
  const L = Array.from({ length: 34 }, () => { const z = rnd(), d = z > .8 ? 90 + 190 * rnd() : 4 + 12 * z; return { el: add(`<i style="position:absolute;left:0;top:0;width:${d}px;height:${d}px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,${z > .8 ? .13 : .75}) 0,rgba(255,255,255,${z > .8 ? .07 : .3}) 45%,transparent 70%)"></i>`, box), x: rnd() * W, y: rnd() * H, v: 14 + 50 * z, a: rnd() * 6.28, z }; });
  hook((t) => { const on = Math.max(clamp((t - 8) / .6) * (1 - clamp((t - 15.7) / .4)), clamp((t - 92.4) / .6) * (1 - clamp((t - 99.7) / .4)), clamp((t - 108.4) / .8)); box.style.opacity = on; box.style.visibility = on ? "inherit" : "hidden"; if (!on) return; for (const p of L) { const y = (((p.y - t * p.v) % (H + 320)) + H + 320) % (H + 320) - 160; p.el.style.transform = `translate(${(p.x + 46 * Math.sin(t * .35 + p.a)).toFixed(2)}px,${y.toFixed(2)}px)`; p.el.style.opacity = .55 + .45 * Math.sin(t * 1.3 + p.a * 3); } });
}
const tag = add(`<div class="tag" style="z-index:30;right:64px;top:17px">Example company, sample data</div>`); set(tag, { o: 0 }); to(tag, 13.4, .4, { o: 1 }, "linear"); to(tag, 107.8, .3, { o: 0 }, "linear");
hook((t) => { const k = clamp((40 - val(panel, "t", t)) / 30); const on = t < 30 ? [58, 30, 140] : [232, 232, 232]; tag.style.color = `rgb(${[122, 117, 146].map((v, i) => Math.round(lerp(v, on[i], k))).join()})`; }); // grey on paper; on the full panel, what reads on its corner

/** Headline that rises line by line. The last line is violet, or lavender on dark. */
function head(t0, t1, { x = 96, y, size = 84, lines, eyebrow, sub, subAt, white, align = "left", w = 660, at: when = [] }) {
  const el = add(`<div class="abs" style="left:${x}px;top:${y}px;${align === "center" ? `width:${W - 2 * x}px;text-align:center` : ""}">${eyebrow ? `<div class="eyebrow" style="margin-bottom:26px;${align === "center" ? "justify-content:center" : ""}${white ? ";color:#fff" : ""}">${eyebrow[0] ? `<img src="${av(eyebrow[0])}">` : ""}<span>${eyebrow[1]}</span></div>` : ""}<div class="h ${white ? "white" : ""}" style="font-size:${size}px">${lines.map((l, i) => `<span class="ln"><span class="${i === lines.length - 1 && lines.length > 1 ? (white ? "lav" : "grad") : ""}">${l}</span></span>`).join("")}</div>${sub ? `<div class="sub" style="margin-top:30px;max-width:${w}px;${white ? "color:#d8ccff" : ""}">${sub}</div>` : ""}</div>`);
  if (eyebrow) { const e = $(".eyebrow", el); enter(e, t0, { y: 34, dur: .8 }); }
  $$(".ln > span", el).forEach((l, i) => { set(l, { y: size * 1.45 }); to(l, when[i] ?? t0 + .1 + i * .11, .95, { y: 0 }, "expo"); to(l, t1 + i * .04, .4, { y: -size * 1.5 }, "in"); });
  if (eyebrow) to($(".eyebrow", el), t1, .3, { o: 0 }, "linear"); if (sub) { enter($(".sub", el), subAt ?? t0 + .45, { y: 30 }); to($(".sub", el), t1, .3, { o: 0 }, "linear"); }
  set(el, { o: 1 }); to(el, t1 + .55, .01, { o: 0 }, "linear"); return el;
}

/* ---------- screens, loaded before anything is timed ---------- */
const win = appWindow(["home-morning", "inbox-draft", "inbox-sent"], 1440, 900, room, { fx: 720, fy: 450, z: .7, ay: 1500, rx: 48 });
const cal = appWindow(["calendar-booked", "team-before", "team-open"], 1440, 900, room, { fx: 846, fy: 64, z: 1.4, ax: 960, ay: 1250, rx: 24 }, { cx: 258, cy: 64, cw: 1176, ch: 836 });
const app5 = appWindow(["applicants"], 1440, 1400, room, { fx: 267, fy: 203, z: 1.5, ax: 110, ay: 1250, rx: 20, ry: 10 }, { cx: 267, cy: 203, cw: 1162, ch: 1180 });
const care = appWindow(["inbox-care"], 1440, 900, room, { fx: 859.5, fy: 81, z: 1.6, ax: 1332, ay: 1250, rx: 20, ry: -10 }, { cx: 565, cy: 81, cw: 589, ch: 730 });
const rev = appWindow(["review-missing", "review-met"], 1440, 1500, room, { fx: 1056.5, fy: 0, z: 1.3, ax: 1332, ay: 1250, rx: 20, ry: -10 }, { cx: 673, cy: 0, cw: 767, ch: 700 });
const SKY = "linear-gradient(100deg,#d2c5fb 0,#d9cefb 45%,#e9e3fb 100%)";
const ph1 = phone([["quote-address-tall", 2560, SKY], ["quote-filled-tall", 2560, SKY], ["quote-booked", 792, SKY]], room), ph2 = phone([["offer-backup", 792, "#f9f9fe"], ["offer-accepted", 792, "#f9f9fe"]], room);
const ph3 = phone(["job-0", "job-1", "job-2", "job-3", "job-done"].map((n) => [n, 2600, "#f8f9fe"]), room), ph4 = phone(["feedback-0", "feedback-5"].map((n) => [n, 900, "#f8f9fe"]), room);
const agents = ["Sales", "Dispatch", "Recruiter", "Care", "Quality", "Retention", "Marketing", "Prospector"], wall = add(`<div class="layer"></div>`, room);
const agentCards = agents.map((a) => piece("agents-all", (d) => $$("main li", d).find((l) => l.offsetHeight > 200 && l.querySelector("span + div, h3, p") && new RegExp("^" + a).test(l.textContent.trim())), { h: 3000, width: 640, crop: 126, r: 14, z: 1.3, parent: wall, prep: (e) => { $("dl", e).style.display = $("button, a", e).parentElement.style.display = e.lastElementChild.style.display = "none"; e.style.height = "126px"; } }));
const price = piece("services", (d) => T(d, "Deep clean", "a"), { z: 1.3, r: 18, parent: over });
const booked = piece("quote-booked", (d) => T(d, "You’re booked", "section"), { w: 390, h: 800, z: 1.5, r: 24, parent: over });
const client = piece("inbox-booked", (d) => T(d, "Next visit", "section"), { z: 1.42, r: 14, parent: over });
const lost = piece("coverage-replacement", (d) => T(d, "Why the place reopened", "li"), { width: 640, z: 1.36, r: 14, parent: over });
const run = piece("coverage-next", (d) => T(d, "Dispatch’s run on this visit", "section"), { h: 1900, z: 1.2, r: 18, parent: over });
const iv = piece("interviews", (d) => T(d, "Brianna Scott", "li"), { width: 330, z: 1.8, r: 9, parent: over });
const rec = piece("inbox-care", (d) => T(d, "Visit and service questions", "section"), { z: 1.72, r: 16, parent: over });
const rule = piece("perm-menu", (d) => $$("main li", d).find((l) => l.offsetHeight > 400), { h: 1500, width: 640, z: 1.6, r: 16, parent: over, prep: (e) => { // one action, without the small print around it
  $("dl", e).style.display = "none"; T(e.ownerDocument, "Pause", "button").parentElement.style.display = "none"; T(e.ownerDocument, "Lowering a level").style.display = "none"; $$("ul > li", e).slice(1).forEach((l) => (l.style.display = "none"));
  const li = $("ul > li", e); $$("span", li).find((x) => x.textContent.trim() === "Rule:").parentElement.style.display = "none"; T(e.ownerDocument, "Who decides, reports", "button").parentElement.style.display = "none"; T(e.ownerDocument, "The agent prepares this and waits").textContent = "The agent prepares this and waits for a decision.";
} });
const menu = piece("perm-menu", (d) => { const l = d.querySelector('[role="listbox"]'); return l.parentElement; }, { h: 1500, z: 1.6, r: 12, parent: over });
const chart = piece("reports", (d) => $$("main section", d)[1], { h: 1500, crop: 346, z: 1.36, r: 16, parent: over, prep: (e) => { $$("ul li", e)[1].style.display = "none"; mark($("header", e), " against Oct 9 – Nov 7, 2026").textContent = ""; } });
const bars = piece("reports", (d) => $$("main section", d)[3], { h: 1500, crop: 296, z: 1.24, r: 16, parent: over, prep: (e) => $$("td", e).forEach((c) => (c.style.display = "none")) });
const total = piece("reports", (d) => $$("main section", d)[0].querySelector(".relative"), { h: 1500, crop: 142, z: 1.42, r: 16, parent: over, prep: (e) => { const v = T(e.ownerDocument, "vs Oct 9"); v.closest(".mt-1\\.5").style.display = "none"; } });
const board = piece("team-covered", (d) => $$("main .grid", d).find((r) => /Devon/.test(r.textContent) && r.offsetHeight === 57).parentElement, { width: 760, z: 1.34, r: 14, parent: over, prep: (e) => [...e.children].forEach((r, i) => { if (i && !/^(Ana Ruiz|Devon Clarke|Lena Okafor)/.test(r.textContent.trim())) r.style.display = "none"; if (!i) $$("span", r).forEach((x, n) => n % 2 && (x.style.display = "none")); }) });

const card = (d, text) => { let e = T(d, text); while (!(e.offsetHeight > 40 && getComputedStyle(e).borderTopWidth !== "0px")) e = e.parentElement; return e; }; // the bordered box around a text
const ask = piece("evidence-ask", (d) => card(d, "Photos asked for"), { w: 390, h: 900, z: 1.5, r: 24, parent: over });
const plan = piece("retention-plan", (d) => card(d, "Ava Sinclair"), { h: 1200, width: 620, z: 1.4, r: 14, parent: over });
const steps = piece("campaign-goal", (d) => card(d, "Marketing is drafting this campaign"), { h: 1700, width: 560, crop: 222, z: 1.68, r: 14, parent: over });
const ads = piece("campaign-ads", (d) => { let e = T(d, "Creative and destination", "h1, h2, h3"); while (!(e.offsetWidth > 700 && getComputedStyle(e).borderTopWidth !== "0px")) e = e.parentElement; return e; }, { h: 1700, width: 760, crop: 408, z: 1.3, r: 16, parent: over, prep: (e) => ["What will people see and read?", "Version 2, drafted by Marketing", "Nothing in this stage stops approval."].forEach((x) => (T(e.ownerDocument, x).closest("p, div").style.display = "none")) });
const okay = piece("campaign-review", (d) => card(d, "Approving makes the launch package"), { h: 1700, width: 690, z: 1.36, r: 14, parent: over });
const okayed = piece("campaign-approved", (d) => card(d, "Version 2 is approved"), { h: 1700, width: 690, z: 1.36, r: 14, parent: over });
const shot = (n) => `photos/${n}.svg`; // the demo company has no photos of a real home, so these are drawn

// Seconds where something crosses the frame quickly: drawn with motion blur.
const late = (by, list) => list.map(([a, b]) => [a + by, b + by]);
window.FAST = [...[[2.05, 3.7], [3.75, 9.3], [9.7, 11.6], [12.6, 14.3], [15.4, 17.1], [18.5, 19], [19.4, 20.3], [21.6, 24], [24, 25.9], [25.9, 26.4], [26.9, 27.7], [28.1, 29.3], [29.6, 31.9], [33, 34.9], [35.2, 36.5], [37, 39.2], [39.5, 40.9], [42.7, 44.5], [44.7, 46.7]],
  ...late(48, [[-.4, 1.1], [2.4, 3.1], [3.6, 5.3]]), ...late(52, [[4.2, 5], [5.6, 6.9], [9.5, 11.2]]), ...late(62, [[3.5, 4], [5.3, 6.9], [9.5, 10]]),
  ...late(19, [[52.6, 54.4], [54.7, 55.2], [55.7, 56.5]]), ...late(29, [[47.6, 49.6], [50.3, 51.2]]),
  ...late(82, [[-.4, 1.4], [2.8, 3.8], [5.8, 6.9], [7.5, 8], [9.4, 10]]), ...late(34, [[57.6, 59.6], [60.3, 60.8], [64.4, 67.6], [73.6, 75.5], [76.3, 77.9], [78.9, 80.3], [81.9, 82.6]])];
window.DURATION = DURATION; window.seek = (t) => TL.render(t);
window.ready = Promise.all([document.fonts.load("600 20px Inter"), ...loading]).then(() => { scenes(); return Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); }).then(() => TL.render(0));
if (location.hash === "#play") ready.then(() => { const s = performance.now(); (function f() { seek(((performance.now() - s) / 1000) % DURATION); requestAnimationFrame(f); })(); });

function scenes() {
[[win.plane, 12.8, 24.8], [cal.plane, 30, 43.8], [ph1.el, 24.1, 30.5], [ph2.el, 43, 48.5], [ph3.el, 48, 52.6], [rev.plane, 52, 62.6], [ph4.el, 62, 72.6], [care.plane, 72, 77.4], [app5.plane, 77, 82.5], [wall, 10, 13.5]].forEach(([e, a, b]) => during(e, a, b));
/* ---------- 1 · 0–8 s: you became the office ---------- */
{
  const h1 = add(`<div class="h abs" style="left:0;right:0;top:360px;text-align:center;font-size:150px"><span class="ln"><span>You started a</span></span><span class="ln"><span class="grad">cleaning company.</span></span></div>`, s1);
  const h2 = add(`<div class="h abs" style="left:0;right:0;top:360px;text-align:center;font-size:150px"><span class="ln"><span>Somehow, you became</span></span><span class="ln"><span class="grad">the whole office.</span></span></div>`, s1);
  const eb = add(`<div class="abs" style="left:0;right:0;top:262px"><div class="eyebrow" style="justify-content:center;font-size:34px"><span class="tile"></span><span>For cleaning company owners</span></div></div>`, s1);
  $$(".ln > span", h1).forEach((l, i) => { set(l, { y: 0 }); to(l, 2.1 + i * .05, .36, { y: -230 }, "in"); }); // on screen from the first frame: it is the poster
  $$(".ln > span", h2).forEach((l, i) => { set(l, { y: 230 }); to(l, 2.42 + i * .55, .9, { y: 0 }, "expo"); });
  set(s1, { s: 1 }); to(s1, 0, 6.6, { s: 1.03 }, "linear"); set(eb, { o: 1 }); set(h2, { s: 1, o: 1 }); to(h2, 6.3, .62, { s: .12 }, "in"); to(h2, 6.75, .17, { o: 0 }, "linear"); to(eb, 6.2, .3, { o: 0 }, "linear");
  const note = (ic, bg, fg, who, text) => add(`<div class="nt sm abs" style="width:auto;white-space:nowrap;padding-right:30px"><div class="ic" style="background:${bg};color:${fg}">${icon(ic)}</div><div><b>${who}</b><p>${text}</p></div></div>`, s1);
  const am = ["#fff0d4", "#a35c08"], vi = ["#efe9ff", "#4a2bb0"], bl = ["#e2edff", "#2b61c4"], gr = ["#ddf6ea", "#0c7a4d"];
  [
    ["chat-circle-dots", vi, "New text", "How much for a deep clean?", -600, -330, -5, 1.3], ["chat-circle-dots", am, "Your cleaner", "I can’t make it tomorrow", 590, -300, 4, 1.35], ["phone", bl, "Missed call", "(512) 555-0142", -640, 60, 4, 1.15],
    ["calendar-blank", bl, "Client", "Can we move Friday to Monday?", 600, 330, -4, 1.35], ["user-plus", gr, "Hiring inbox", "New applicant waiting", -560, 350, 5, 1.3], ["receipt", am, "Quote, two days old", "Still no reply", 700, 40, -5, 1.1],
    ["envelope-simple", vi, "New email", "Do you clean offices?", 40, -430, 2, 1.1], ["chat-circle-dots", bl, "Client", "What time is the crew coming?", 30, 440, -3, 1.25], ["phone", am, "Voicemail", "0:42", -330, -130, -7, 1.25],
    ["chat-circle-dots", gr, "Your cleaner", "What’s the gate code?", 380, 170, 6, 1.35], ["calendar-blank", vi, "Thursday, 9:00 AM", "Nobody assigned", -250, 220, -4, 1.4], ["chat-circle-dots", am, "Client", "Any openings this week?", 290, -190, 5, 1.4], ["user-plus", bl, "Interview", "Which day works for you?", 20, 30, -2, 1.55],
  ].forEach(([ic, [bg, fg], who, text, x, y, r, s], i) => {
    const el = note(ic, bg, fg, who, text), t = [2.95, 3.4, 3.8, 4.15, 4.45, 4.72, 4.96, 5.17, 5.36, 5.53, 5.68, 5.82, 5.95][i]; el.style.left = 960 - el.offsetWidth / 2 + "px"; el.style.zIndex = 5 + i;
    set(el, { persp: 1500, o: 0, x: x * 1.35, y: y * 1.35 + 60, z: 0, s: s * 1.9, rx: -28, ry: x / 30, r: r * 2.2 }); to(el, t, .1, { o: 1 }, "linear"); to(el, t, .75, { x, y, s, rx: 0, ry: 0, r }, "expo");
    to(el, 6.22 + i * .016, .68, { x: 0, y: 0, s: .1, r: r + 70 * (i % 2 ? 1 : -1) }, "in"); to(el, 6.82, .1, { o: 0 }, "linear");
  });
  to(s1, 7.6, .01, { o: 0 }, "linear");
}

/* ---------- 2 · 8–16 s: the team, then the office they work in ---------- */
{
  const L = lockup("a", "#fff", "#fff", room), m = $(".mk", L), w = $(".wd", L);
  set(L, { x: 960 - WM * 1.9 / 2, y: 540 - 58 * 1.9, s: 1.9, o: 0 }); to(L, 7.95, .1, { o: 1 }, "linear");
  m.style.transformBox = w.style.transformBox = "fill-box"; m.style.transformOrigin = "50% 50%"; set(m, { s: .2, r: -50 }); to(m, 7.95, .8, { s: 1, r: 0 }, "spring"); set(w, { x: -46, o: 0 }); to(w, 8.2, .3, { o: 1 }, "linear"); to(w, 8.2, .8, { x: 0 }, "expo");
  to(L, 9.75, .85, { x: 960 - WM * .82 / 2, y: 64, s: .82 }, "glide"); to(L, 12.75, .4, { y: -160 }, "in"); to(L, 13.2, .01, { o: 0 }, "linear");
  const h = head(9.95, 12.7, { x: 60, y: 168, size: 78, align: "center", white: true, lines: ["An AI office team, built for cleaning companies."] }); room.append(h);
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
}

/* ---------- 3 · 16–24 s: Sales ---------- */
{
  win.page("inbox-draft", 15.3); win.cam.go(15.45, 1.35, { fx: 859.5, fy: 81, z: 1.6, ax: 1332, ay: 104, rx: 0, ry: -3 }, "glide"); win.crop(15.45, 1.35, { cx: 565, cy: 81, cw: 589, ch: 730 }); win.cam.go(16.85, 5, { ry: 2 }, "soft");
  head(16.35, 21.75, { y: 300, size: 80, eyebrow: ["sales", "Sales"], lines: ["A text comes in.", "A quote goes out."], sub: "Priced from the rates you publish, not a guess." });
  const d = win.doc("inbox-draft"), q = T(d, "Hi, this is Nora. How much", "li"), dr = T(d, "Sales agent drafted", "li"), body = T(d, "Hi there, this is Juniper");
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
  win.page("inbox-sent", 23.1); const s = win.doc("inbox-sent"), out = T(s, "Hi there, this is Juniper", "li"), card = T(s, "Quote sent", ".rounded-xl"); out.style.transformOrigin = "100% 100%"; set(out, { y: 60, s: .96 }); to(out, 23.1, .6, { y: 0, s: 1 }, "pop"); pop(card, 23.42, .55, .6);
  win.cam.go(24.0, .7, { ax: 2700, ry: -18 }, "in");
}

/* ---------- 4 · 24–30 s: the customer says yes, on a phone ---------- */
{
  head(24.45, 29.75, { x: 1190, y: 330, size: 82, lines: ["Nora says yes", "from her phone."], sub: "On a page with your name on it. No app, no login.", w: 600 });
  const el = ph1.el; el.style.left = 588 - 211 + "px"; el.style.top = 540 - 434 + "px"; set(el, { persp: 2200, o: 1, y: 1150, rx: 24, ry: -30, r: 7, s: 1.06 }); to(el, 24.2, 1.15, { y: 150, s: 1.34, rx: 2, ry: -9, r: 0 }, "expo"); to(el, 25.35, 1.0, { y: 0, s: 1.42, ry: -3, rx: 0 }, "inOut"); to(el, 26.9, .8, { y: -165, ry: 5 }, "inOut"); to(el, 28.1, .85, { y: 0, s: 1.02, ry: -7, x: -110 }, "expo"); to(el, 29.72, .6, { y: -1250, r: -6 }, "in"); to(el, 30.5, .01, { o: 0 }, "linear");
  const [a, b, k] = ["quote-address-tall", "quote-filled-tall", "quote-booked"], fa = ph1.f(a), fb = ph1.f(b);
  for (const f of [fa, fb]) { set(f, { y: 0 }); to(f, 25.35, 1.0, { y: -1290 }, "inOut"); to(f, 26.95, .75, { y: -1650 }, "inOut"); }
  ph1.page(b, 26.72); ph1.page(k, 28.12); tap(ph1.pg(a), 195, 44 + 1633 - 1290, 26.72); tap(ph1.pg(b), 195, 44 + 1633 - 1290, 26.74); tap(ph1.pg(b), 195, 44 + 2354 - 1650, 28.08);
  const big = $$("section", ph1.doc(k))[0]; pop(big, 28.14, .6, .8);
  at(booked, 850, 330); float(booked.el, 28.45, 29.68, { from: { x: -160, y: 60, s: .55, ry: 0, rx: 0 }, rest: { ry: -4, rx: 2, r: 1.6 }, out: { x: 60 }, dur: .9 }); burst(850, 330, 28.62, { n: 30, far: 340 });
}

/* ---------- 5 · 30–35 s: on the calendar ---------- */
{
  head(30.3, 33.85, { x: 60, y: 118, size: 104, align: "center", lines: ["And it’s on your calendar."] });
  for (const n of ["calendar-booked", "team-before", "team-open"]) { const x = cal.doc(n), e = $$("main *", x).filter((q) => /^\d+ things? needs? attention/.test(q.textContent.trim()) && q.offsetWidth > 900)[0]; e.style.display = "none"; } // an unrelated applicant is waiting for an interview time
  cal.cam.go(30.05, 1.25, { ay: 378, rx: 3 }, "expo"); cal.cam.go(31.35, 3.4, { rx: 0 }, "soft"); const d = cal.doc("calendar-booked"), n = T(d, "Nora Castillo", "button"), lane = n.parentElement;
  [lane.closest("section") ?? lane].forEach((e) => (e.style.overflow = "visible")); n.style.zIndex = 40; n.style.transformOrigin = "50% 50%"; const bg = getComputedStyle(n).backgroundColor; n.style.background = `linear-gradient(${bg},${bg}),#fff`; const rn = n.getBoundingClientRect();
  const lit = add(`<div class="abs" style="left:${rn.left}px;top:${rn.top}px;width:${rn.width}px;height:${rn.height}px;border-radius:8px;box-shadow:0 0 0 2.5px #6838ef,0 18px 34px -8px rgba(60,20,190,.5)"></div>`, cal.plane); set(lit, { o: 0, s: 1 }); to(lit, 31.5, .15, { o: 1 }, "linear"); to(lit, 33.5, .3, { o: 0 }, "linear");
  set(n, { o: 0, y: -150, s: 1.45, r: -6 }); to(n, 30.95, .1, { o: 1 }, "linear"); to(n, 30.95, .6, { y: 0, s: 1, r: 0 }, "inOut"); set(cal.app, { y: 0 }); to(cal.app, 31.5, .08, { y: 5 }, "out"); to(cal.app, 31.58, .4, { y: 0 }, "pop");
  $$("main button.absolute, main button[class*='absolute flex']", d).filter((b) => b !== n).forEach((b, i) => { set(b, { o: 0, y: 14 }); to(b, 30.35 + (i % 9) * .035, .25, { o: 1 }, "linear"); to(b, 30.35 + (i % 9) * .035, .5, { y: 0 }, "expo"); });
  at(client, 508, 792); float(client.el, 31.75, 33.55, { from: { x: 160, y: 80 }, rest: { ry: 6, r: -1.5 }, out: { y: 420 }, ph: 2 });
  for (const [w, t] of [["Thu, Dec 10", 32.1], ["$330 a visit", 32.4]]) { const m = mark(client.node, w, "border-radius:4px;box-decoration-break:clone;"); hook((now) => { if (now > 31 && now < 34.5) m.style.background = `rgba(104,56,239,${.2 * clamp((now - t) / .25)})`; }); }
}

/* ---------- 6 · 34–48 s: Dispatch ---------- */
{
  const c = pointer(cal.plane, 1180, 420, 1.0); c.show(32.95); c.go(33.0, .75, 1058, 137); c.click(33.9); c.go(34.15, .7, 1330, 330); c.hide(34.5);
  cal.page("team-before", 33.95); 
  head(34.35, 37.75, { x: 60, y: 118, size: 104, align: "center", lines: ["Tomorrow’s cleaner can’t make it."] });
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
}

/* ---------- 7 · 48–52 s: the visit, on the cleaner's phone ---------- */
scene(48, () => {
  head(.3, 3.85, { x: 1190, y: 330, size: 86, lines: ["Every room,", "checked off."], sub: "From a link in a text. No app to install.", w: 600 });
  const el = ph3.el, names = ["job-0", "job-1", "job-2", "job-3"], y0 = 728; el.style.left = 588 - 211 + "px"; el.style.top = 540 - 434 + "px";
  set(el, { persp: 2200, o: 1, y: 1150, rx: 24, ry: -30, r: 7, s: 1.06 }); to(el, .05, .95, { y: 20, s: 1.3, rx: 2, ry: -8, r: 0 }, "expo"); to(el, 1.0, 2.6, { ry: 3, s: 1.33 }, "soft"); to(el, 3.72, .55, { y: -1300, r: -6 }, "in"); to(el, 4.4, .01, { o: 0 }, "linear");
  names.forEach((n) => (ph3.f(n).style.transform = `translateY(${-y0}px)`));
  // three taps, each on the first “Done” still to press
  [1.2, 1.65, 2.1].forEach((t, i) => { const b = $$("button", ph3.doc(names[i])).find((x) => x.textContent.trim() === "Done"), r = b.getBoundingClientRect(); tap(ph3.pg(names[i]), r.left + r.width / 2, 44 - y0 + r.top + r.height / 2, t, 30); ph3.page(names[i + 1], t + .02); const said = $$("*", ph3.doc(names[i + 1])).filter((x) => !x.children.length && x.textContent.trim() === "Done by Ana").at(i); if (said) pop(said, t + .04, .4, .7); });
  // then the photos
  const d = ph3.doc("job-done"), f = ph3.f("job-done"), box = (text) => { let e = T(d, text); while (getComputedStyle(e).borderTopWidth === "0px") e = e.parentElement; return e.getBoundingClientRect().top; }, list = T(ph3.doc("job-3"), "Checklist").getBoundingClientRect().top; ph3.page("job-done", 2.5);
  const [before, after] = $$("img", d); before.src = new URL(shot("before"), location.href).href; after.src = new URL(shot("kitchen"), location.href).href; T(d, "Remove", "button").style.visibility = "hidden";
  set(f, { y: -(y0 + T(d, "Checklist").getBoundingClientRect().top - list) }); to(f, 2.5, .55, { y: -(box("After photos") - 430) }, "inOut"); pop(after.parentElement, 2.8, .5, .6); after.parentElement.style.zIndex = 3;
});

/* ---------- 8 · 52–62 s: Quality ---------- */
scene(52, () => {
  head(.4, 9.6, { y: 262, size: 74, eyebrow: ["quality", "Quality"], lines: ["Every visit, held", "to your standard."], sub: "It asks the cleaner for what’s missing. You close the visit." });
  const [bad, good] = ["review-missing", "review-met"].map((n) => rev.doc(n)), rows = {}, photos = (d) => $$("img", d).filter((i) => /photo$/.test(i.alt));
  for (const d of [bad, good]) { // the summary boxes and the small print under the photos are left out, so the standard and the photos share one view
    let sum = T(d, "What I checked"); while (sum.offsetWidth < 600) sum = sum.parentElement; sum.style.display = "none";
    rows[d === bad ? "bad" : "good"] = ["At least 2 after photos", "Every checklist item is marked done"].map((x) => T(d, x, "li"));
    photos(d).forEach((im, i) => (im.src = new URL(shot(["before", "kitchen", "bathroom"][i]), location.href).href)); T(d, "Close", "button")?.style.setProperty("visibility", "hidden");
  }
  rev.cam.go(.1, 1.2, { ay: 128, rx: 0, ry: -3 }, "expo"); rev.cam.go(1.35, 8, { ry: 2 }, "soft"); rev.cam.go(7.0, 2.6, { z: 1.34, fy: 22 }, "soft"); rev.cam.go(9.7, .6, { ay: 1300, rx: 10 }, "in");
  const icon0 = (r) => $("svg", r), [miss, met] = rows.bad; enter(met, .85, { y: 40, dur: .7 }); enter(miss, 1.0, { y: 40, dur: .7 }); photos(bad).forEach((im, i) => enter(im.parentElement, 1.1 + i * .08, { y: 50, dur: .8 }));
  pop(icon0(met), 1.75, .5, .3); pop(icon0(miss), 2.15, .5, .3);
  const tint = (e, rgb, t, a = .16) => hook((now) => { if (now > -1 && now < 11) e.style.background = `rgba(${rgb},${a * clamp((now - t) / .25)})`; }); tint(miss, "240,166,58", 2.15); tint(rows.good[0], "70,197,150", 6.2, .15);
  // it asks for the one thing that is missing
  at(ask, 520, 842); float(ask.el, 4.25, 6.55, { from: { x: -200, y: 120, ry: 14 }, rest: { ry: 7, r: -2 }, out: { x: -260, y: 260 }, ph: 1 });
  const add0 = T(ask.doc, "Add photos", "button, label"), ar = add0.getBoundingClientRect(), nr = ask.node.getBoundingClientRect(); tap(ask.el, (ar.left - nr.left + ar.width / 2) * ask.z, (ar.top - nr.top + ar.height / 2) * ask.z, 5.62, 40); const n0 = T(ask.doc, "0 added"); hook((t) => { const x = t > 5.8 ? "1 added" : "0 added"; if (n0.textContent !== x) n0.textContent = x; });
  // the photo crosses to its place in the review
  const slot = photos(good)[2], sr = slot.getBoundingClientRect(), z = 1.3, X = 1332 + (sr.left + sr.width / 2 - 1056.5) * z, Y = 128 + (sr.top + sr.height / 2) * z, w = sr.width * z;
  const fly = add(`<img src="${shot("bathroom")}" style="position:absolute;left:${X - w / 2}px;top:${Y - w / 2}px;width:${w}px;height:${w}px;object-fit:cover;border-radius:12px;box-shadow:0 0 0 5px #fff,0 40px 60px -14px rgba(24,8,90,.55);z-index:25">`, over);
  set(fly, { o: 0, x: 560 - X, y: 842 - Y, s: .5, r: -14 }); to(fly, 5.68, .08, { o: 1 }, "linear"); to(fly, 5.68, .3, { s: 1.4, y: 800 - Y }, "out"); to(fly, 5.98, .45, { x: 0, y: 0, s: 1, r: 0 }, "inOut"); to(fly, 6.6, .2, { o: 0 }, "linear"); rev.page("review-met", 6.2);
  slot.parentElement.style.visibility = "visible"; set(slot, { o: 0 }); to(slot, 6.45, .01, { o: 1 }, "linear"); pop(icon0(rows.good[0]), 6.45, .5, .3); const chip = T(good, "Reviewed"); chip.style.display = "inline-flex"; pop(chip, 6.6, .5, .4); burst(X, Y, 6.43, { n: 28, far: 260 }); sweep(rev.app, 6.7, "70,197,150", .2);
});

/* ---------- 9 · 62–72 s: Retention ---------- */
scene(62, () => {
  head(.4, 9.6, { x: 1190, y: 226, size: 76, eyebrow: ["retention", "Retention"], lines: ["A first clean,", "then a regular."], sub: "It asks how it went, then hands Sales the plan to offer.", w: 580 });
  const el = ph4.el, [a, b] = ["feedback-0", "feedback-5"], five = (n) => $$("*", ph4.doc(n)).filter((e) => !e.children.length && e.textContent.trim() === "5").at(-1), spot = (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, 44 + r.top + r.height / 2]; }; el.style.left = 588 - 211 + "px"; el.style.top = 540 - 434 + "px";
  set(el, { persp: 2200, o: 1, y: 1150, rx: 24, ry: -30, r: 7, s: 1.04, x: 0 }); to(el, .1, 1.15, { y: 60, s: 1.12, rx: 2, ry: -8, r: 0 }, "expo"); to(el, 1.3, 1.9, { ry: 2, y: 90, s: 1.2 }, "soft"); to(el, 5.5, .9, { y: 0, s: 1, x: -130, ry: -6 }, "expo"); to(el, 6.5, 3.0, { ry: 2 }, "soft"); to(el, 9.68, .55, { y: -1250, r: -6 }, "in"); to(el, 10.4, .01, { o: 0 }, "linear");
  tap(ph4.pg(a), ...spot(five(a)), 3.55, 30); ph4.page(b, 3.57); const box = (() => { let e = five(b); while (e.offsetWidth < 40) e = e.parentElement; return e; })(); pop(box, 3.58, .5, .7);
  const area = $("textarea", ph4.doc(b)), said = area.value.split(" "); hook((t) => { const v = said.slice(0, Math.round(said.length * clamp((t - 3.95) / 1.05))).join(" "); if (area.value !== v) area.value = v; }); tap(ph4.pg(b), ...spot(T(ph4.doc(b), "Send", "button")), 5.42);
  // five stars, for the five she tapped
  const stars = add(`<div class="abs" style="left:745px;top:196px;display:flex;gap:10px;padding:20px 28px;border-radius:34px;background:#fff;box-shadow:0 34px 60px -18px rgba(24,8,90,.5)">${`<svg width="50" height="50" viewBox="0 0 24 24"><path fill="#f5b13d" d="M12 1.800l3.100 6.500 7.100.9-5.200 4.900 1.300 7.100L12 17.700l-6.300 3.500L7 14.100 1.800 9.200l7.100-.9z"/></svg>`.repeat(5)}</div>`, over);
  pop(stars, 3.6, .5, .6); [...stars.children].forEach((e, i) => { set(e, { o: 0, s: .2, r: -40 }); to(e, 3.68 + i * .08, .08, { o: 1 }, "linear"); to(e, 3.68 + i * .08, .5, { s: 1, r: 0 }, "pop"); }); to(stars, 5.5, .35, { y: -90, s: .8 }, "in"); to(stars, 5.62, .2, { o: 0 }, "linear"); burst(908, 240, 4.08, { n: 24, far: 260, colours: ["#f5b13d", "#8b66ff", "#ef7fb4", "#ffffff"] });
  // and the plan is with Sales
  at(plan, 1300, 822); float(plan.el, 5.9, 9.62, { from: { x: 300, y: 160 }, rest: { ry: -5, r: 1 }, out: { x: 300, y: 300 }, ph: 3 });
  const m = mark(plan.node, "Offer Ava Sinclair a recurring plan", "border-radius:4px;box-decoration-break:clone;-webkit-box-decoration-break:clone"); hook((t) => { if (t > 5 && t < 10.5) m.style.background = `rgba(104,56,239,${.2 * clamp((t - 7.1) / .3)})`; });
});

/* The scenes from here on were cut for the first, 86-second film and keep its times: scene() moves each to its place in this one. */

/* ---------- 10 · 72–77 s: Care ---------- */
scene(19, () => {
  head(53.4, 57.75, { y: 330, size: 84, eyebrow: ["customer-care", "Care"], lines: ["Care answers", "from the record."], sub: "Real visit times and names, not a made-up reply." });
  care.cam.go(53.1, 1.2, { ay: 110, rx: 0, ry: -3 }, "expo"); care.cam.go(54.35, 3.3, { ry: 1, z: 1.64, ay: 90 }, "soft"); care.cam.go(57.75, .55, { ay: 1300, rx: 10 }, "in");
  const e = care.doc("inbox-care"), q = T(e, "Quick question", "li"), a = T(e, "Hi Riverside, this is", "li"), txt = T(e, "Hi Riverside, this is Juniper"); q.style.transformOrigin = "0 100%"; a.style.transformOrigin = "100% 100%";
  pop(q, 53.75, .6, .72); pop(a, 54.75, .6, .8); write(txt, 54.9, .95); $$("section", e).filter((s) => s.offsetWidth === 260).forEach((s, i) => enter(s, 53.5 + i * .07, { y: 0, x: 40, dur: .7 }));
  at(rec, 724, 836); float(rec.el, 55.75, 57.65, { from: { x: 300, y: 60 }, rest: { ry: 6, r: -2 }, out: { x: -300, y: 220 }, ph: 2 }); const m = mark(rec.node, "Answered from the visit record.", "border-radius:4px;box-decoration-break:clone;-webkit-box-decoration-break:clone"); hook((t) => { if (t > 55 && t < 58.5) m.style.background = `rgba(104,56,239,${.2 * clamp((t - 56.2) / .3)})`; });
});

/* ---------- 11 · 77–82 s: Recruiter ---------- */
scene(29, () => {
  head(48.4, 52.8, { x: 1186, y: 312, size: 70, eyebrow: ["recruiter", "Recruiter"], lines: ["Applicants answered.", "Interviews scheduled."], sub: "It screens and schedules. You decide who to hire.", w: 600 });
  app5.cam.go(48.1, 1.2, { ay: 110, rx: 0, ry: 3 }, "expo"); app5.cam.go(49.35, 3.3, { ry: -1, z: 1.54 }, "soft"); app5.cam.go(52.75, .6, { ay: -1900 }, "in");
  const d = app5.doc("applicants"), li = $$("main li", d), stages = li.filter((l) => l.offsetHeight < 70 && l.offsetTop < 400), rows = li.filter((l) => l.offsetHeight >= 80);
  stages.forEach((s, i) => { const n = $$("*", s).filter((e) => !e.children.length && /^\d+$/.test(e.textContent.trim())).at(-1), v = +n.textContent; enter(s, 48.4 + i * .05, { y: 20, dur: .6 }); hook((t) => { if (t > 48 && t < 53) n.textContent = Math.round(v * clamp((t - 48.8 - i * .06) / .6)); }); });
  rows.forEach((r, i) => enter(r, 48.6 + i * .09, { y: 60, dur: .75 }));
  at(iv, 1130, 868); float(iv.el, 50.35, 52.7, { from: { x: 160 }, rest: { ry: -6, r: -2 }, out: { x: 300, y: 200 }, ph: 3 }); const lab = add(`<div class="abs" style="right:14px;top:14px"><span class="chip green" style="font-size:18px;padding:6px 12px">${icon("check")}Interview booked</span></div>`, iv.el); pop(lab, 50.95, .5, .4);
});

/* ---------- 12 · 82–92 s: Marketing ---------- */
scene(82, () => {
  head(.4, 9.6, { y: 292, size: 76, eyebrow: ["marketing", "Marketing"], lines: ["Open days to fill?", "The ad’s written."], sub: "From your services and prices. Nothing runs until you approve it." });
  // it works through the draft
  at(steps, 1332, 540); const st = steps.el; set(st, { persp: 2200, o: 0, y: 900, rx: 34, ry: -12, s: 1 }); to(st, .15, .15, { o: 1 }, "linear"); to(st, .15, 1.2, { y: 0, rx: 0, ry: -2 }, "expo"); to(st, 1.4, 1.4, { ry: 1 }, "soft"); to(st, 2.85, .55, { y: -900, rx: -20 }, "in"); during(st, .05, 3.5);
  const done = T(steps.doc, "Done"); done.style.display = "inline-flex"; pop(done, 2.75, .5, .4); $$("li", steps.node).forEach((li, i) => { enter(li, .75 + i * .06, { y: 26, dur: .6 }); pop($("svg", li), 1.2 + i * .36, .45, .2); });
  // the ads, line by line
  at(ads, 1332, 476); const a = ads.el; set(a, { persp: 2200, o: 0, y: 960, rx: 30, ry: 8, s: 1 }); to(a, 2.95, .12, { o: 1 }, "linear"); to(a, 2.95, 1.15, { y: 50, rx: 0, ry: 2 }, "expo"); to(a, 5.85, .8, { y: 0, ry: 0 }, "glide"); to(a, 9.55, .5, { y: -1200 }, "in"); during(a, 2.8, 10.3);
  $$("textarea", ads.node).slice(0, 3).forEach((x, i) => { const all = x.value.split(/(?<=\n)|(?= )/), t0 = 3.35 + i * .45; x.style.resize = "none"; hook((t) => { if (t < 2 || t > 10.5) return; const v = all.slice(0, Math.round(all.length * clamp((t - t0) / 1.5))).join(""); if (x.value !== v) { x.value = v; x.scrollTop = 0; } }); });
  // you approve
  for (const [p, t0, t1] of [[okay, 5.95, 7.72], [okayed, 7.68, 9.6]]) { at(p, 1332, 886); p.el.style.zIndex = 8; set(p.el, { persp: 2000, o: 0, y: p === okay ? 300 : 0, rx: p === okay ? 24 : 0, s: p === okay ? .92 : .97 }); to(p.el, t0, p === okay ? .15 : .02, { o: 1 }, "linear"); to(p.el, t0, p === okay ? .8 : .45, { y: 0, rx: 0, s: 1 }, p === okay ? "expo" : "pop"); if (p === okay) to(p.el, t1, .02, { o: 0 }, "linear"); else to(p.el, 9.58, .5, { y: 700 }, "in"); during(p.el, t0 - .1, p === okay ? t1 + .1 : 10.3); }
  const go = T(okay.doc, "Approve version", "button"), gr = go.getBoundingClientRect(), or = okay.node.getBoundingClientRect(), gx = 1332 - okay.w / 2 + (gr.left - or.left + gr.width / 2) * okay.z, gy = 886 - okay.h / 2 + (gr.top - or.top + gr.height / 2) * okay.z;
  set(go, { s: 1 }); to(go, 7.52, .08, { s: .94 }, "out"); to(go, 7.6, .3, { s: 1 }, "pop");
  const c = pointer(over, 1700, 1010, 1.5); c.show(6.5); c.go(6.55, .85, gx + 20, gy + 8); c.click(7.6); c.go(8.2, .8, gx + 420, gy - 190); c.hide(8.9); burst(1332, 886, 7.72, { n: 30, far: 380 }); sweep(okayed.el, 7.9, "70,197,150", .25);
});

/* ---------- 13 · 92–100 s: you are in charge ---------- */
scene(34, () => {
  head(58.4, 65.7, { x: 104, y: 330, size: 112, white: true, lines: ["You’re always", "in charge."], sub: "Anything a customer or cleaner would see starts on Ask me first. You loosen it when you’re ready.", w: 590 });
  const X = 1330, Y = 122, d = rule.doc, z = rule.z, box = d.querySelector('[role="combobox"]'), rb = box.getBoundingClientRect(), rl = rule.node.getBoundingClientRect(), px = (x) => X - rule.w / 2 + (rb.left - rl.left + x) * z, py = (y) => Y + (rb.top - rl.top + y) * z; // px, py: measured from the menu's button
  rule.el.style.left = X - rule.w / 2 + "px"; rule.el.style.top = Y + "px"; menu.el.style.left = px(-4) + "px"; menu.el.style.top = py(46) + "px"; menu.el.style.zIndex = 6; rule.el.style.zIndex = 5;
  set(rule.el, { persp: 2200, o: 0, y: 900, rx: 34, ry: -14, s: .9 }); to(rule.el, 58.35, .15, { o: 1 }, "linear"); to(rule.el, 58.35, 1.25, { y: 0, rx: 0, ry: 0, s: 1 }, "expo"); sweep(rule.el, 59.5);
  const label = $$("*", box).filter((e) => !e.children.length && e.textContent.trim() === "Ask me first").at(-1), chip = T(d, "Approval required"), says = T(d, "The agent prepares this and waits"); set(box, { s: 1 }); to(box, 60.28, .07, { s: .97 }, "out"); to(box, 60.35, .3, { s: 1 }, "pop");
  hook((t) => { const on = t >= 64.3; if (label.dataset.on === String(on)) return; label.dataset.on = on; label.textContent = on ? "Act and notify me" : "Ask me first"; chip.textContent = on ? "Ready" : "Approval required"; chip.classList.toggle("bg-info/8", !on); chip.classList.toggle("text-info-foreground", !on); chip.classList.toggle("bg-success/8", on); chip.classList.toggle("text-success-foreground", on); says.textContent = on ? "It does this without asking and emails a report each time." : "The agent prepares this and waits for a decision."; }); // the product's own words for each level
  set(chip, { s: 1 }); to(chip, 64.3, .01, { s: .5 }, "linear"); to(chip, 64.32, .5, { s: 1 }, "pop"); set(says, { o: 1 }); to(says, 64.3, .01, { o: 0 }, "linear"); to(says, 64.36, .35, { o: 1 }, "linear");
  menu.el.style.transformOrigin = "30% 0"; set(menu.el, { o: 0, s: .9, y: -14 }); to(menu.el, 60.36, .1, { o: 1 }, "linear"); to(menu.el, 60.36, .4, { s: 1, y: 0 }, "expo"); to(menu.el, 64.32, .16, { o: 0, s: .96 }, "in"); during(rule.el, 58.2, 66.5); during(menu.el, 60.2, 64.7);
  const opts = $$('[role="option"]', menu.doc), tick = $$("svg", opts[1])[0]; opts.forEach((o, i) => { enter(o, 60.42 + i * .07, { y: 18, dur: .5 }); o.removeAttribute("data-highlighted"); });
  hook((t) => { if (t < 58 || t > 66) return; const on = t < 61.0 ? -1 : t < 63.4 ? 1 : 2; opts.forEach((o, i) => (o.style.background = on === i ? "rgba(104,56,239,.11)" : "transparent")); tick.style.transform = t >= 64.1 ? `translateY(${opts[2].offsetTop - opts[1].offsetTop}px)` : ""; });
  const c = pointer(over, 1500, 1060, 1.5); c.show(59.35); c.go(59.4, .85, px(150), py(24)); c.click(60.35); c.go(60.6, .5, px(196), py(46 + 74)); c.go(63.05, .55, px(204), py(46 + 130)); c.click(64.1); c.go(64.7, .7, px(420), py(150)); c.hide(65.1);
  to(rule.el, 64.55, .9, { y: 150, s: 1.03 }, "glide"); to(rule.el, 65.68, .55, { y: -1100, r: -4 }, "in"); to(rule.el, 66.4, .01, { o: 0 }, "linear");
});

/* ---------- 14 · 100–108 s: the month ---------- */
scene(34, () => {
  head(66.35, 73.7, { x: 60, y: 118, size: 104, align: "center", lines: ["The whole month, on one page."] });
  at(chart, 592, 716); at(bars, 1440, 806); at(total, 1330, 474); float(chart.el, 66.3, 73.7, { rest: { ry: 5, rx: 3 }, out: { y: 800 }, dur: 1.2 }); float(bars.el, 66.5, 73.75, { rest: { ry: -6, rx: 3 }, out: { y: 800 }, dur: 1.2, ph: 2 }); float(total.el, 66.7, 73.72, { rest: { ry: -4, rx: 4, r: 1 }, out: { y: 900 }, dur: 1.2, ph: 4 }); total.el.style.zIndex = 3;
  const sum = T(total.doc, "$15,590"); hook((t) => { if (t > 66 && t < 74.5) sum.textContent = "$" + Math.round(15590 * Ez.soft(clamp((t - 67.2) / 2.3))).toLocaleString("en-US"); });
  const lines = $$("svg path, svg polyline, svg line", chart.node).filter((p) => p.getTotalLength && p.getTotalLength() > 300 && /none/.test(p.getAttribute("fill") ?? getComputedStyle(p).fill)); window.__lines = lines.length;
  lines.forEach((p) => { const n = p.getTotalLength(), dash = p.getAttribute("stroke-dasharray"); if (dash && dash !== "none") { p.style.display = "none"; return; } p.style.strokeDasharray = n; hook((t) => { if (t > 66 && t < 74.5) p.style.strokeDashoffset = n * (1 - Ez.soft(clamp((t - 67.2) / 2.3))); }); });
  $$("svg circle", chart.node).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).forEach((c, i) => { if (i) return (c.style.display = "none"); set(c, { o: 0 }); to(c, 69.4, .2, { o: 1 }, "linear"); });
  const fills = $$("*", bars.node).filter((e) => { const s = e.getBoundingClientRect(), bg = getComputedStyle(e).backgroundColor; return !e.children.length && s.height > 3 && s.height < 14 && s.width > 8 && bg !== "rgba(0, 0, 0, 0)" && e.style.width; }); window.__fills = fills.length;
  fills.forEach((e, i) => { e.style.transformOrigin = "0 50%"; set(e, { sx: 0 }); to(e, 67.6 + i * .22, 1.1, { sx: 1 }, "expo"); });
  $$("*", bars.node).filter((e) => !e.children.length && /^\$[\d,]+$/.test(e.textContent.trim())).forEach((e, i) => { const v = +e.textContent.replace(/\D/g, ""); hook((t) => { if (t > 66 && t < 74.5) e.textContent = "$" + Math.round(v * Ez.out(clamp((t - 67.6 - i * .22) / 1.0))).toLocaleString("en-US"); }); });
});

/* ---------- 15 · 108–120 s: the ask ---------- */
scene(34, () => {
  const a = add(`<div class="h white abs" style="left:0;right:0;top:400px;text-align:center;font-size:176px"><span class="ln"><span>Stop being the office.</span></span></div>`), b = add(`<div class="h white abs" style="left:0;right:0;top:300px;text-align:center;font-size:138px"><span class="ln"><span>Get back to running</span></span><span class="ln"><span class="lav">your company.</span></span></div>`);
  $$(".ln > span", a).forEach((l) => { set(l, { y: 270 }); to(l, 74.55, .95, { y: 0 }, "expo"); to(l, 76.35, .36, { y: -270 }, "in"); }); $$(".ln > span", b).forEach((l, i) => { set(l, { y: 215 }); to(l, 76.7 + i * .14, .95, { y: 0 }, "expo"); }); set(b, { o: 1, y: 0, s: 1 }); to(b, 79.1, .85, { y: -6, s: .97 }, "glide");
  const L = lockup("z", "#fff", "#fff"); set(L, { x: 960 - WM * .86 / 2, y: -160, s: .86, o: 0 }); to(L, 79.0, .1, { o: 1 }, "linear"); to(L, 79.0, 1.0, { y: 118 }, "expo");
  const cta = add(`<div class="abs" style="left:0;right:0;top:650px;display:flex;justify-content:center;gap:34px;align-items:center"><span class="btn" style="position:relative;background:#fff;color:#4320b4;padding:0 50px;height:108px;border-radius:32px;font-size:42px;font-weight:650;display:flex;gap:16px;box-shadow:0 28px 60px -16px rgba(12,2,60,.65)">Book a call ${icon("arrow-right")}</span><span style="color:#fff;font-size:42px;font-weight:540;letter-spacing:-.03em">selestial.io</span></div>`), btn = cta.children[0];
  pop(btn, 79.45, .7, .6); enter(cta.children[1], 79.7, { x: -30, y: 0 }); sweep(btn, 80.4, "139,102,255", .32); to(btn, 81.95, .09, { s: .95 }, "out"); to(btn, 82.04, .5, { s: 1 }, "pop");
  const c = pointer(stage, 1500, 1000, 1.9); c.show(80.7); c.go(80.75, 1.1, 1010, 716); c.click(82.04); c.go(83.0, 1.0, 1240, 850); c.hide(83.6);
  const ring = add(`<div class="abs" style="left:0;right:0;top:850px;display:flex;justify-content:center;gap:26px">${["sales", "dispatch", "recruiter", "customer-care", "quality", "retention", "marketing", "prospector"].map((r) => `<img src="${av(r)}" style="width:96px;height:96px;border-radius:50%;box-shadow:0 0 0 5px rgba(255,255,255,.92),0 24px 40px -14px rgba(12,2,60,.6)">`).join("")}</div>`);
  [...ring.children].forEach((e, i) => { set(e, { o: 0, y: 260, s: .6 }); to(e, 77.4 + i * .07, .1, { o: 1 }, "linear"); to(e, 77.4 + i * .07, .8, { y: 0, s: 1 }, "pop"); hook((t) => { if (t > 77) e.style.translate = `0 ${(7 * Math.sin(t * 1.5 + i * .8)).toFixed(3)}px`; }); });
});
}
