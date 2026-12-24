/* "You need the work done": a 60 s ad for the whole platform, sold as a service. 1080x1920, times in seconds on a 120 BPM grid; inside
   scene(12, …) they count from 12 s. The layout is the product film's, turned upright: light paper, one violet panel that takes a new
   place for every scene, the app's real screens tilted in space, and single components that break out of the panel.
   Every spoken point is also a headline, so it reads with the sound off. Words sit inside Meta's Reels margins: y 269 to 1248, x 65 to 1015.
   The 4:5 feed cut keeps y 240 to 1590, so nothing that matters sits outside that either.
   Claims follow src/lib/campaign/ai-team.ts (COMPARE, CONTROL, BOOKING, SETUP) and what the product film shows. */
const DURATION = 60, CX = W / 2;

/* ---------- paper, the panel, and the layers ---------- */
const paper = add(`<canvas style="left:0;top:0;width:${W}px;height:${H + 8}px"></canvas>`), s1 = add(`<div class="layer"></div>`);
const panel = add(`<div id="panel"><canvas id="hue"></canvas><div id="dust"></div><canvas id="grain" style="width:${W}px;height:${H + 8}px"></canvas><div id="edge"></div><div id="room" class="abs" style="left:0;top:0;width:${W}px;height:${H}px"></div></div>`), room = $("#room");
over.el = add(`<div class="layer"></div>`); const words = add(`<div class="layer" style="z-index:12"></div>`);
grain(paper, 4); grain($("#grain"));
violet($("#hue"), [[0, "hero"], [12, "sky", 1], [17, "phone", 1], [21, "ember", 1.2], [29, "mint", 1.2], [35, "sky", 1], [40, "night", 1], [47, "phone", 1], [53, "hero", 1]], 4.6);
dust($("#dust"), (t) => Math.max(clamp((t - 5.6) / .6) * (1 - clamp((t - 11.6) / .4)), clamp((t - 40.6) / .6) * (1 - clamp((t - 46.6) / .4)), clamp((t - 53.4) / .6)));
const rect = (l, t, w, h, rad) => ({ l, t, w, h, rad });
const FULL = rect(-4, -4, W + 8, H + 8, 0), LOW = rect(36, 612, 1008, 1360, 64), HIGH = rect(36, -60, 1008, 952, 64), SIDE = rect(470, 36, 574, 1848, 64);
set(panel, { ...rect(532, 972, 16, 16, 5), o: 0 }); to(panel, 4.75, .05, { o: 1 }, "linear"); to(panel, 4.75, .5, rect(460, 890, 160, 160, 46), "spring"); to(panel, 5.2, .5, FULL, "inOut");
for (const [t, r] of [[12, LOW], [17, SIDE], [21, HIGH], [29, LOW], [35, HIGH], [40, FULL], [47, LOW], [53, FULL]]) to(panel, t, 1, r, "glide");
hook((t) => { room.style.transform = `translate(${-val(panel, "l", t)}px,${-val(panel, "t", t)}px)`; }); // the room holds still while the panel moves over it

/** A headline, with who is at work above it and a plain line below. */
function title(t0, t1, { x = 66, y = 271, size = 100, lines, who, sub, white, violet: alone, centre, at: when = [], w = 940 }) {
  const el = add(`<div class="abs" style="left:${centre ? 0 : x}px;top:${y}px;${centre ? `width:${W}px;text-align:center` : ""}">${who ? `<div class="who" style="margin-bottom:22px;${centre ? "justify-content:center;" : ""}${white ? "color:#fff" : ""}"><img src="${av(who[0])}"><span>${who[1]}</span></div>` : ""}<div class="h ${white ? "white" : ""}" style="font-size:${size}px">${lines.map((l, i) => `<span class="ln"><span class="${i === lines.length - 1 && (lines.length > 1 || alone) ? (white ? "lav" : "grad") : ""}">${l}</span></span>`).join("")}</div>${sub ? `<div class="sub" style="margin-top:22px;max-width:${w}px;${centre ? "margin-left:auto;margin-right:auto;" : ""}${white ? "color:#e2d9ff" : ""}">${sub}</div>` : ""}</div>`, words);
  if (who) { const e = $(".who", el); enter(e, t0, { y: 34, dur: .8 }); to(e, t1, .3, { o: 0 }, "linear"); } if (sub) { const e = $(".sub", el); enter(e, t0 + .5, { y: 30 }); to(e, t1, .3, { o: 0 }, "linear"); }
  $$(".ln > span", el).forEach((l, i) => { set(l, { y: size * 1.45 }); to(l, when[i] ?? t0 + .1 + i * .11, .95, { y: 0 }, "expo"); to(l, t1 + i * .04, .4, { y: -size * 1.5 }, "in"); });
  set(el, { o: 1 }); to(el, t1 + .55, .01, { o: 0 }, "linear"); return el;
}
// "Example company" stays on screen while its records do, in the place each layout leaves free: [from, to, x from the right or null for the middle, y, on dark]
for (const [a, b, right, y, dark] of [[9.9, 11.7, null, 1206, 1], [12.3, 16.7, 66, 293, 0], [17.4, 20.6, 0, 0, 0], [21.4, 28.7, 66, 948, 0], [29.3, 34.6, 66, 293, 0], [35.4, 39.7, 66, 948, 0], [40.5, 46.6, 66, 293, 1], [49.6, 52.6, 66, 293, 0]]) {
  const e = add(`<div class="abs sample" style="${right === null ? "left:0;right:0;text-align:center" : y ? `right:${right}px` : "left:66px"};top:${y || 300}px;color:${dark ? "rgba(255,255,255,.82)" : "#7a7592"}">${y ? "Example company, sample data" : "Example company,<br>sample data"}</div>`, words); set(e, { o: 0 }); to(e, a, .4, { o: 1 }, "linear"); to(e, b, .25, { o: 0 }, "linear");
}

/* ---------- screens, loaded before anything is timed ---------- */
const win = appWindow(["home-morning", "inbox-draft", "inbox-sent"], 1440, 900, room, { fx: 720, fy: 450, z: .5, ax: CX, ay: 2300, rx: 48 });
const cal = appWindow(["team-before", "team-open"], 1440, 900, room, { fx: 640, fy: 64, z: 1.25, ax: CX, ay: -900, rx: 20 }, { cx: 258, cy: 64, cw: 800, ch: 620 });
const rev = appWindow(["review-missing", "review-met"], 1440, 1500, room, { fx: 1056.5, fy: 0, z: 1.26, ax: CX, ay: 2100, rx: 20 }, { cx: 673, cy: 0, cw: 767, ch: 760 });
const hire = appWindow(["applicants"], 1440, 1400, room, { fx: 612, fy: 330, z: 1.32, ax: CX, ay: -1100, rx: 20 }, { cx: 267, cy: 203, cw: 700, ch: 900 });
const SKY = "linear-gradient(100deg,#d2c5fb 0,#d9cefb 45%,#e9e3fb 100%)", ph = phone([["quote-address-tall", 2560, SKY], ["quote-filled-tall", 2560, SKY], ["quote-booked", 792, SKY]], room);
const O = { parent: over.el }, AGENTS = ["Sales", "Dispatch", "Recruiter", "Care", "Quality", "Retention", "Marketing", "Prospector"], wall = add(`<div class="layer"></div>`, room);
const team = AGENTS.map((a) => piece("agents-all", (d) => $$("main li", d).find((l) => l.offsetHeight > 200 && l.querySelector("span + div, h3, p") && new RegExp("^" + a).test(l.textContent.trim())), { h: 3000, width: 640, crop: 118, r: 14, z: 1.24, parent: wall, prep: (e) => { $("dl", e).style.display = $("button, a", e).parentElement.style.display = e.lastElementChild.style.display = "none"; e.style.height = "118px"; } }));
const price = piece("services", (d) => T(d, "Deep clean", "a"), { z: 1.5, r: 18, ...O }), price2 = piece("services", (d) => T(d, "Deep clean", "a"), { z: 1.3, r: 18, ...O });
const booked = piece("quote-booked", (d) => T(d, "You’re booked", "section"), { w: 390, h: 800, z: 1.5, r: 24, ...O });
const ph2 = phone([["offer-backup", 792, "#f9f9fe"], ["offer-accepted", 792, "#f9f9fe"]], over.el), ph3 = phone([["../recruiter/screens/form-3a", 1000, PAGE], ["../recruiter/screens/form-sent", 1000, PAGE]], over.el);
const lost = piece("coverage-replacement", (d) => T(d, "Why the place reopened", "li"), { width: 600, z: 1.46, r: 14, ...O });
const run = piece("coverage-next", (d) => T(d, "Dispatch’s run on this visit", "section"), { h: 1900, width: 470, z: 1.72, r: 18, ...O });
const board = piece("team-covered", (d) => $$("main .grid", d).find((r) => /Devon/.test(r.textContent) && r.offsetHeight === 57).parentElement, { width: 700, z: 1.4, r: 14, ...O, prep: (e) => [...e.children].forEach((r, i) => { if (i && !/^(Ana Ruiz|Devon Clarke|Lena Okafor)/.test(r.textContent.trim())) r.style.display = "none"; if (!i) $$("span", r).forEach((x, n) => n % 2 && (x.style.display = "none")); }) });
const iv = piece("interviews", (d) => T(d, "Brianna Scott", "li"), { width: 330, z: 2.1, r: 9, ...O });
const onlyRule = (e) => { // one action, without the small print around it (as in the product film)
  $("dl", e).style.display = "none"; T(e.ownerDocument, "Pause", "button").parentElement.style.display = "none"; T(e.ownerDocument, "Lowering a level").style.display = "none"; $$("ul > li", e).slice(1).forEach((l) => (l.style.display = "none"));
  const li = $("ul > li", e); $$("span", li).find((x) => x.textContent.trim() === "Rule:").parentElement.style.display = "none"; T(e.ownerDocument, "Who decides, reports", "button").parentElement.style.display = "none"; T(e.ownerDocument, "The agent prepares this and waits").textContent = "The agent prepares this and waits for a decision.";
};
const theRule = (d) => $$("main li", d).find((l) => l.offsetHeight > 400);
const rule = piece("perm-menu", theRule, { h: 1500, width: 600, z: 1.56, r: 16, ...O, prep: onlyRule }), menu = piece("perm-menu", (d) => d.querySelector('[role="listbox"]').parentElement, { h: 1500, z: 1.56, r: 12, ...O });
const client = piece("inbox-booked", (d) => T(d, "Next visit", "section"), { z: 1.7, r: 14, ...O });
const shot = (n) => `../vsl/photos/${n}.svg`; // the demo company has no photos of a real home, so these are drawn

// Seconds where something crosses the frame quickly: drawn with motion blur.
window.FAST = [[2.3, 3.9], [4.3, 6.4], [6.9, 8], [9.1, 10.6], [11.6, 13.2], [14, 14.6], [16.4, 18.2], [18.9, 20], [20.5, 22.4], [23.2, 24.4], [26.8, 28.4], [28.5, 30.4], [32.6, 33.8], [34.5, 36.4], [37.2, 38.2], [39.4, 41.4], [46.3, 48.2], [49.7, 51.9], [52.5, 54.4], [55, 56.4]];
window.DURATION = DURATION; window.seek = (t) => TL.render(t);
window.ready = Promise.all([document.fonts.load("600 20px Geist"), ...loading]).then(() => { scenes(); return Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); }).then(() => TL.render(0));
if (location.hash === "#play") window.ready.then(() => { const s = performance.now(); (function f() { window.seek(((performance.now() - s) / 1000) % DURATION); requestAnimationFrame(f); })(); });

function scenes() {
[[wall, 6, 9.9], [win.plane, 9.2, 17.6], [ph.el, 17, 21.5], [cal.plane, 21, 29.6], [rev.plane, 29, 35.6], [hire.plane, 35, 40.6]].forEach(([e, a, b]) => during(e, a, b));

/* ---------- 1 · 0–5 s: not another app ---------- */
{
  const eb = add(`<div class="who abs" style="left:66px;top:275px"><span class="tile"></span><span>For cleaning company owners</span></div>`, s1); set(eb, { o: 1 }); to(eb, 4.3, .3, { o: 0 }, "linear");
  const say = (lines) => add(`<div class="h abs" style="left:66px;top:346px;font-size:128px">${lines.map((l, i) => `<span class="ln"><span class="${i ? "grad" : ""}">${l}</span></span>`).join("")}</div>`, s1), a = say(["You don’t need", "another app."]), b = say(["You need the", "work done."]);
  $$(".ln > span", a).forEach((l, i) => { set(l, { y: 0 }); to(l, 2.35 + i * .05, .36, { y: -200 }, "in"); }); $$(".ln > span", b).forEach((l, i) => { set(l, { y: 200 }); to(l, 2.62 + i * .13, .9, { y: 0 }, "expo"); to(l, 4.35 + i * .04, .36, { y: -200 }, "in"); });
  // what an app leaves you to do, and who does it instead
  const X = [66, 214, 96, 234, 76, 204];
  [["receipt", "Track your estimates", "sales", "Quotes, followed up"], ["calendar-blank", "Organize your calendar", "dispatch", "Call-outs, handled"], ["user-plus", "Manage your applicants", "recruiter", "Applicants, answered"], ["table", "Store customer information", "customer-care", "Clients, looked after"], ["clipboard-text", "File your job photos", "quality", "Visits, checked"], ["envelope-simple", "Build your campaigns", "marketing", "Ads, written"]].forEach(([ic, old, who, now], i) => {
    const Y = 676 + i * 178, el = add(`<div class="job" style="left:${X[i]}px;top:${Y}px"><div class="old"><i>${icon(ic)}</i>${old}</div><div class="new"><img src="${av(who)}">${now}</div></div>`, s1), [o, n] = el.children, r = [-2, 1.6, -1.4, 2, -1.8, 1.4][i], f = 3.0 + i * .19;
    if (i < 3) set(el, { persp: 1500, o: 1, x: 0, y: 0, r, rx: 0, ry: 0, s: 1 }); else { set(el, { persp: 1500, o: 0, x: 0, y: 160, r: r * 4, rx: -20, ry: 0, s: 1 }); to(el, .25 + (i - 3) * .28, .1, { o: 1 }, "linear"); to(el, .25 + (i - 3) * .28, .75, { y: 0, r, rx: 0 }, "expo"); }
    set(n, { o: 0 }); to(el, f, .15, { rx: 90 }, "in"); to(el, f + .15, .001, { rx: -90 }, "linear"); to(o, f + .15, .001, { o: 0 }, "linear"); to(n, f + .15, .001, { o: 1 }, "linear"); to(el, f + .152, .4, { rx: 0 }, "pop"); sweep(n, f + .25, "139,102,255", .3);
    hook((t) => { if (t < 5) el.style.translate = `0 ${(6 * Math.sin(t * 1.4 + i)).toFixed(2)}px`; });
    to(el, 4.45 + i * .025, .45, { x: CX - X[i] - 390, y: 980 - Y - 68, s: .08, r: 40 * (i % 2 ? 1 : -1) }, "in"); to(el, 4.9, .06, { o: 0 }, "linear");
  });
  set(s1, { o: 1 }); to(s1, 5.2, .01, { o: 0 }, "linear");
}

/* ---------- 2 · 5–12 s: the team, then the office they work in ---------- */
{
  const L = lockup(room), [m, w] = $$("path", L); set(L, { x: CX - WM * 1.8 / 2, y: 960 - 58 * 1.8, s: 1.8, o: 0 }); to(L, 5.45, .1, { o: 1 }, "linear");
  for (const e of [m, w]) e.style.transformBox = "fill-box"; m.style.transformOrigin = "50% 50%"; to(L, 6.35, .85, { x: CX - WM * .72 / 2, y: 268, s: .72 }, "glide"); to(L, 11.6, .35, { o: 0 }, "linear"); void w;
  title(6.55, 9.1, { y: 388, size: 88, white: true, centre: true, lines: ["Your AI office team,", "built for cleaning."] });
  team.forEach((p, i) => {
    const el = at(p, CX + (i % 2 ? 40 : -40), 700 + i * 142), t = 6.8 + i * .09, d = i % 2 ? 1 : -1;
    set(el, { persp: 2200, o: 0, x: d * 320, y: 560, s: .8, rx: 46, ry: d * -24, r: 0 }); to(el, t, .15, { o: 1 }, "linear"); to(el, t, 1.1, { x: 0, y: 0, s: 1, rx: 0, ry: d * -5 }, "expo"); sweep(el, 7.9 + i * .07, "139,102,255", .22);
    to(el, 9.0 + i * .03, .5, { x: d * 1250, ry: d * -30, s: .9 }, "in"); to(el, 9.75, .01, { o: 0 }, "linear");
  });
  set(wall, { s: 1 }); to(wall, 7, 2.4, { s: 1.025 }, "linear");
  title(9.45, 11.6, { y: 388, size: 88, white: true, centre: true, lines: ["It does the work.", "You run the company."], at: [9.5, 10.4] });
  win.cam.go(9.4, 1.2, { ay: 900, z: .6, rx: 10, ry: -10 }, "expo"); win.cam.go(10.6, 1.3, { rx: 3, ry: 5, z: .63 }, "soft"); const d = win.doc("home-morning"); $$("article", d).forEach((a, i) => enter(a, 9.75 + i * .06, { y: 60, dur: .8 })); $$("nav a, aside a", d).slice(0, 14).forEach((a, i) => enter(a, 9.65 + i * .025, { y: 0, x: -26, dur: .6 }));
}

/* ---------- 3 · 12–17 s: Sales ---------- */
{
  win.page("inbox-draft", 11.85); win.crop(11.85, 1.3, { cx: 565, cy: 81, cw: 589, ch: 730 }); win.cam.go(11.85, 1.3, { fx: 859.5, fy: 81, z: 1.6, ax: CX, ay: 664, rx: 0, ry: -3 }, "glide"); win.cam.go(13.2, 3, { ry: 2 }, "soft");
  title(12.25, 16.5, { who: ["sales", "Sales"], lines: ["They ask for a price.", "They get a quote."], size: 100, at: [12.35, 13.9] });
  const d = win.doc("inbox-draft"), q = T(d, "Hi, this is Nora. How much", "li"), dr = T(d, "Sales agent drafted", "li"), body = T(d, "Hi there, this is Juniper"), btns = T(d, "Approve and send", "div"), ok = T(d, "Approve and send", "button");
  pop(q, 12.75, .6, .72); q.style.transformOrigin = "0 100%"; set(dr, { o: 0, y: 46, s: .94 }); to(dr, 13.6, .18, { o: 1 }, "linear"); to(dr, 13.6, .85, { y: 0, s: 1 }, "expo"); const amt = mark(body, "$330.00", "border-radius:5px;padding:1px 3px;margin:0 -3px;"); write(body, 13.8, 1.1); hook((t) => { if (t > 12 && t < 18) { const k = clamp((t - 14.7) / .3); amt.style.background = `rgba(104,56,239,${.24 * k})`; amt.style.fontWeight = k > .02 ? 650 : 400; } });
  enter(btns, 14.6, { y: 16, dur: .5 }); win.cam.go(14.6, .9, { ay: 470 }, "inOut");
  // the price list the quote came from
  at(price, 340, 1330); float(price.el, 13.75, 15.1, { from: { x: -260 }, rest: { ry: 7, r: -3 }, out: { x: -300, y: 260 } }); T(price.doc, "Not on a booking form").style.visibility = "hidden";
  const c = pointer(win.plane, 1010, 640, 1.3); c.show(14.95); c.go(15.0, .7, 712, 516); c.click(15.8); c.hide(16.2); set(ok, { s: 1 }); to(ok, 15.72, .08, { s: .94 }, "out"); to(ok, 15.8, .3, { s: 1 }, "pop");
  win.page("inbox-sent", 15.9); const s = win.doc("inbox-sent"), out = T(s, "Hi there, this is Juniper", "li"); out.style.transformOrigin = "100% 100%"; set(out, { y: 60, s: .96 }); to(out, 15.9, .6, { y: 0, s: 1 }, "pop"); win.cam.go(16.55, .7, { ax: -900, ry: 18 }, "in");
}

/* ---------- 4 · 17–21 s: the customer, on a phone ---------- */
{
  title(17.25, 20.5, { y: 430, size: 88, lines: ["Nora", "books it", "from her", "phone."], sub: "No app.<br>No login.", w: 380 });
  const el = ph.el; el.style.left = 757 - 211 + "px"; el.style.top = 420 + "px"; set(el, { persp: 2200, o: 1, y: 1700, rx: 24, ry: -30, r: 7, s: 1.1 }); to(el, 17.1, 1.0, { y: 40, s: 1.26, rx: 2, ry: -9, r: 0 }, "expo"); to(el, 18.1, .8, { y: 0, s: 1.34, ry: 4 }, "inOut"); to(el, 19.15, .8, { y: 20, s: 1.24, ry: -5 }, "expo"); to(el, 20.5, .6, { y: -2100, r: -6 }, "in"); to(el, 21.3, .01, { o: 0 }, "linear");
  const [a, b, k] = ["quote-address-tall", "quote-filled-tall", "quote-booked"], fa = ph.f(a), fb = ph.f(b); for (const f of [fa, fb]) { set(f, { y: 0 }); to(f, 17.85, .75, { y: -1290 }, "inOut"); to(f, 18.75, .4, { y: -1650 }, "inOut"); }
  ph.page(b, 18.66); ph.page(k, 19.2); tap(ph.pg(a), 195, 44 + 1633 - 1290, 18.66); tap(ph.pg(b), 195, 44 + 1633 - 1290, 18.68); tap(ph.pg(b), 195, 44 + 2354 - 1650, 19.18); const big = $$("section", ph.doc(k))[0]; pop(big, 19.22, .6, .8);
  at(booked, 470, 1120); float(booked.el, 19.4, 20.45, { from: { x: 200, y: 60, s: .55, ry: 0, rx: 0 }, rest: { ry: -4, rx: 2, r: -2 }, out: { x: -200 }, dur: .8 }); burst(620, 1080, 19.5, { n: 34, far: 460, parent: over.el });
}

/* ---------- 5 · 21–29 s: Dispatch ---------- */
{
  title(21.25, 28.55, { y: 926, who: ["dispatch", "Dispatch"], lines: [] }); title(21.3, 23.35, { y: 1010, lines: ["A cleaner", "calls out."] }); title(23.55, 27.05, { y: 1010, lines: ["Dispatch texts", "who can cover."] }); title(27.35, 28.55, { y: 1010, lines: ["Covered."], size: 128, violet: true });
  for (const n of ["team-before", "team-open"]) { const x = cal.doc(n), e = $$("main *", x).filter((q) => /^\d+ things? needs? attention/.test(q.textContent.trim()) && q.offsetWidth > 900)[0]; if (e) e.style.display = "none"; }
  cal.cam.go(21.05, 1.2, { ay: 120, rx: 4, ry: -4 }, "expo"); cal.cam.go(22.3, 5, { ry: 4, rx: 1 }, "soft"); cal.cam.go(28.5, .6, { ay: -1000 }, "in"); cal.page("team-open", 22.0); set(cal.app, { o: 1 }); to(cal.app, 21.9, .6, { o: .3 }, "linear");
  at(lost, CX, 560); float(lost.el, 21.9, 23.5, { from: { x: 300 }, rest: { ry: -4, r: 1.4 }, out: { x: 900, y: 0 }, dur: .9 }); const why = mark(lost.node, "My car broke down", "border-radius:4px;"); hook((t) => { if (t > 21 && t < 25) why.style.background = `rgba(240,166,58,${.34 * clamp((t - 22.5) / .3)})`; });
  at(run, CX, 500); float(run.el, 23.55, 27.05, { from: { x: -420, y: 60 }, rest: { ry: 5, r: -1 }, out: { x: -900, y: 0 }, dur: 1.0, ph: 1 });
  const steps = $$("ol > li", run.node); $$("*", steps[1]).filter((e) => !e.children.length && /can take it/.test(e.textContent)).forEach((e) => (e.textContent = "Skills, area, hours and other visits.")); [23.9, 24.5, 25.2, 25.8, 26.3].forEach((t, i) => { enter(steps[i], t - .12, { y: 22, dur: .6 }); pop(steps[i].firstElementChild, t, .5, .2); }); set(steps[5], { o: 0 });
  // the offer, on a cleaner's phone, from below
  { const el = ph2.el; el.style.left = CX - 211 + "px"; el.style.top = "1010px"; set(el, { persp: 2200, o: 1, y: 1500, rx: 20, ry: 16, r: -4, s: 1.5 }); to(el, 23.75, 1.0, { y: 480, rx: 4, ry: 5, r: 0 }, "expo"); to(el, 24.8, 3.6, { ry: -5 }, "soft"); to(el, 28.5, .5, { y: 1600 }, "in"); during(el, 23.6, 29.1); ph2.page("offer-accepted", 27.3); $$("main > *", ph2.doc("offer-accepted")).forEach((e, i) => (i === 1 ? pop(e, 27.34, .6, .8) : enter(e, 27.32 + i * .06, { y: 24, dur: .6 }))); }
  at(board, CX, 520); float(board.el, 27.1, 28.5, { from: { y: 520, rx: 40, ry: 0 }, rest: { ry: 3, rx: 4 }, out: { y: -1100, r: -3 }, dur: .9 }); const done = $$("button", board.node).find((e) => /Grant Okonkwo/.test(e.textContent)); $$("*", board.node).filter((e) => e.contains(done) && e !== done).forEach((e) => (e.style.overflow = "visible")); done.style.zIndex = 50;
  set(done, { o: 0, s: 1.8, y: -46 }); to(done, 27.45, .1, { o: 1 }, "linear"); to(done, 27.45, .4, { s: 1, y: 0 }, "inOut"); const [bx, by] = on(board, done); burst(board.el.offsetLeft + bx, board.el.offsetTop + by, 27.85, { n: 36, far: 420, parent: over.el }); sweep(board.el, 27.9, "70,197,150", .2);
}

/* ---------- 6 · 29–35 s: Quality ---------- */
scene(29, () => {
  title(.25, 5.55, { who: ["quality", "Quality"], lines: ["Every visit, held", "to your standard."] });
  const [bad, good] = ["review-missing", "review-met"].map((n) => rev.doc(n)), rows = {}, photos = (d) => $$("img", d).filter((i) => /photo$/.test(i.alt));
  for (const d of [bad, good]) { let sum = T(d, "What I checked"); while (sum.offsetWidth < 600) sum = sum.parentElement; sum.style.display = "none"; rows[d === bad ? "bad" : "good"] = ["At least 2 after photos", "Every checklist item is marked done"].map((x) => T(d, x, "li")); photos(d).forEach((im, i) => (im.src = new URL(shot(["before", "kitchen", "bathroom"][i]), location.href).href)); T(d, "Close", "button")?.style.setProperty("visibility", "hidden"); }
  rev.cam.go(.1, 1.1, { ay: 668, rx: 0, ry: -3 }, "expo"); rev.cam.go(1.25, 4, { ry: 2 }, "soft"); rev.cam.go(1.5, 1.2, { fy: 60 }, "soft"); rev.cam.go(5.5, .6, { ay: 2100, rx: 10 }, "in");
  const ic = (r) => $("svg", r), [miss, met] = rows.bad; enter(met, .6, { y: 40, dur: .7 }); enter(miss, .75, { y: 40, dur: .7 }); photos(bad).forEach((im, i) => enter(im.parentElement, .85 + i * .08, { y: 50, dur: .8 })); pop(ic(met), 1.35, .5, .3); pop(ic(miss), 1.7, .5, .3);
  const tint = (e, rgb, t, a = .16) => hook((now) => { if (now > -1 && now < 7) e.style.background = `rgba(${rgb},${a * clamp((now - t) / .25)})`; }); tint(miss, "240,166,58", 1.7); tint(rows.good[0], "70,197,150", 4.0, .15);
  // the missing photo arrives and takes its place
  const slot = photos(good)[2], sr = slot.getBoundingClientRect(), z = 1.26, X = CX + (sr.left + sr.width / 2 - 1056.5) * z, Y = 668 + (sr.top + sr.height / 2 - 60) * z, w = sr.width * z;
  const fly = add(`<img src="${shot("bathroom")}" style="position:absolute;left:${X - w / 2}px;top:${Y - w / 2}px;width:${w}px;height:${w}px;object-fit:cover;border-radius:12px;box-shadow:0 0 0 6px #fff,0 40px 60px -14px rgba(24,8,90,.55);z-index:25">`, over.el);
  set(fly, { o: 0, x: 900, y: 420, s: 1.6, r: 24 }); to(fly, 3.3, .08, { o: 1 }, "linear"); to(fly, 3.3, .8, { x: 0, y: 0, s: 1, r: 0 }, "glide"); to(fly, 4.5, .2, { o: 0 }, "linear"); rev.page("review-met", 4.0); slot.parentElement.style.visibility = "visible"; set(slot, { o: 0 }); to(slot, 4.3, .01, { o: 1 }, "linear"); pop(ic(rows.good[0]), 4.15, .5, .3); const chip = T(good, "Reviewed"); chip.style.display = "inline-flex"; pop(chip, 4.3, .5, .4); burst(X, Y, 4.12, { n: 30, far: 320, parent: over.el }); sweep(rev.app, 4.4, "70,197,150", .2);
});

/* ---------- 7 · 35–40 s: Recruiter ---------- */
scene(35, () => {
  title(.25, 4.55, { y: 926, who: ["recruiter", "Recruiter"], lines: ["Applicants answered.", "Interviews booked."] });
  hire.cam.go(.05, 1.15, { ay: 150, rx: 2, ry: 5 }, "expo"); hire.cam.go(1.25, 3.2, { ry: -3, rx: 0, ay: 110 }, "soft"); hire.cam.go(4.5, .6, { ay: -1300 }, "in");
  $$("main li", hire.doc("applicants")).filter((l) => l.offsetHeight >= 80).forEach((r, i) => enter(r, .5 + i * .09, { y: 60, dur: .75 }));
  { const el = ph3.el; el.style.left = CX - 211 + "px"; el.style.top = "1010px"; set(el, { persp: 2200, o: 1, y: 1500, rx: 20, ry: -16, r: 4, s: 1.5 }); to(el, .35, 1.1, { y: 480, rx: 4, ry: -5, r: 0 }, "expo"); to(el, 1.5, 3, { ry: 5 }, "soft"); to(el, 4.5, .5, { y: 1600 }, "in"); during(el, .2, 5.1); }
  at(iv, 640, 780); float(iv.el, 2.3, 4.5, { from: { x: 300 }, rest: { ry: -6, r: -2 }, out: { x: 700, y: 0 }, ph: 3 }); const lab = add(`<div class="abs" style="right:14px;top:14px"><span class="chip green" style="font-size:20px;padding:7px 13px;font-weight:600">${icon("check")}Interview booked</span></div>`, iv.el); pop(lab, 2.9, .5, .4); burst(820, 740, 2.95, { n: 26, far: 300, parent: over.el });
});

/* ---------- 8 · 40–47 s: you are in charge ---------- */
scene(40, () => {
  title(.25, 6.5, { size: 100, white: true, lines: ["You’re always", "in charge."], sub: "Anything a customer or cleaner would see waits for your OK, until you say otherwise." });
  const Y = 640, d = rule.doc, z = rule.z, box = d.querySelector('[role="combobox"]'), rb = box.getBoundingClientRect(), rl = rule.node.getBoundingClientRect(), px = (x) => CX - rule.w / 2 + (rb.left - rl.left + x) * z, py = (y) => Y + (rb.top - rl.top + y) * z;
  rule.el.style.left = CX - rule.w / 2 + "px"; rule.el.style.top = Y + "px"; menu.el.style.left = px(-4) + "px"; menu.el.style.top = py(46) + "px"; menu.el.style.zIndex = 6; rule.el.style.zIndex = 5;
  set(rule.el, { persp: 2200, o: 0, y: 1300, rx: 34, ry: -14, s: .9, r: 0 }); to(rule.el, .3, .15, { o: 1 }, "linear"); to(rule.el, .3, 1.15, { y: 0, rx: 0, ry: 0, s: 1 }, "expo"); sweep(rule.el, 1.4);
  const label = $$("*", box).filter((e) => !e.children.length && e.textContent.trim() === "Ask me first").at(-1), chip = T(d, "Approval required"), says = T(d, "The agent prepares this and waits"); set(box, { s: 1 }); to(box, 2.13, .07, { s: .97 }, "out"); to(box, 2.2, .3, { s: 1 }, "pop");
  hook((t) => { const on = t >= 5.3; if (label.dataset.on === String(on)) return; label.dataset.on = on; label.textContent = on ? "Act and notify me" : "Ask me first"; chip.textContent = on ? "Ready" : "Approval required"; for (const [c, v] of [["bg-info/8", !on], ["text-info-foreground", !on], ["bg-success/8", on], ["text-success-foreground", on]]) chip.classList.toggle(c, v); says.textContent = on ? "It does this without asking and emails a report each time." : "The agent prepares this and waits for a decision."; }); // the product's own words for each level
  set(chip, { s: 1 }); to(chip, 5.3, .01, { s: .5 }, "linear"); to(chip, 5.32, .5, { s: 1 }, "pop");
  menu.el.style.transformOrigin = "30% 0"; set(menu.el, { o: 0, s: .9, y: -14 }); to(menu.el, 2.21, .1, { o: 1 }, "linear"); to(menu.el, 2.21, .4, { s: 1, y: 0 }, "expo"); to(menu.el, 5.32, .16, { o: 0, s: .96 }, "in"); during(rule.el, .2, 7.3); during(menu.el, 2.1, 5.7);
  const opts = $$('[role="option"]', menu.doc), tick = $$("svg", opts[1])[0]; opts.forEach((o, i) => { enter(o, 2.27 + i * .07, { y: 18, dur: .5 }); o.removeAttribute("data-highlighted"); }); hook((t) => { if (t < 0 || t > 7) return; const n = t < 2.7 ? -1 : t < 4.5 ? 1 : 2; opts.forEach((o, i) => (o.style.background = n === i ? "rgba(104,56,239,.11)" : "transparent")); tick.style.transform = t >= 5.1 ? `translateY(${opts[2].offsetTop - opts[1].offsetTop}px)` : ""; });
  const c = pointer(over.el, 980, 1560, 2.1); c.show(1.2); c.go(1.25, .8, px(150), py(24)); c.click(2.2); c.go(2.4, .45, px(196), py(46 + 74)); c.go(4.3, .5, px(204), py(46 + 130)); c.click(5.1); c.go(5.6, .6, px(330), py(190)); c.hide(6.1);
  to(rule.el, 6.45, .55, { y: -1700, r: -4 }, "in");
});

/* ---------- 9 · 47–53 s: a service, not a sign-up ---------- */
scene(47, () => {
  title(.25, 5.6, { lines: ["We plan it", "with you."], sub: "On a call, before anything is switched on.", size: 100 });
  // what the call and setup go through (SETUP and BOOKING in ai-team.ts)
  const steps = [["sliders-horizontal", "Your prices and rules", 2.95], ["table", "Your clients, brought over", 4.1], ["plug", "The tools you already use", 1.5], ["lightning", "Which agent starts first", 1.85]], c = add(`<div class="win abs" style="left:96px;top:690px;width:888px;padding:14px 34px">${steps.map(([ic, w], i) => `<div class="st" style="display:flex;align-items:center;gap:26px;height:122px;${i < 3 ? "border-bottom:2px solid #efedf6;" : ""}font-size:40px;font-weight:600;letter-spacing:-.035em;color:#16122a"><span style="width:72px;height:72px;border-radius:22px;background:#efe9ff;color:#4a2bb0;display:grid;place-items:center;font-size:38px">${icon(ic)}</span>${w}<span class="tk" style="margin-left:auto;width:52px;height:52px;border-radius:50%;background:linear-gradient(140deg,#6fd8ae,#14a067);color:#fff;display:grid;place-items:center;font-size:30px">${icon("check")}</span></div>`).join("")}</div>`, over.el);
  set(c, { persp: 2200, o: 0, y: 1100, rx: 32, ry: -10, s: 1 }); to(c, .15, .12, { o: 1 }, "linear"); to(c, .15, 1.1, { y: 0, rx: 2, ry: -4 }, "expo"); to(c, 1.3, 4, { ry: 4, rx: 0 }, "soft"); to(c, 5.55, .5, { y: -1500, r: -4 }, "in"); during(c, 0, 6.2);
  $$(".st", c).forEach((e, i) => { enter(e, .22 + i * .08, { y: 40, dur: .7 }); pop($(".tk", e), .95 + i * .3, .5, .2); });
  T(price2.doc, "Not on a booking form").style.visibility = "hidden";
  for (const [p, x, y, t, r, ry] of [[price2, 330, 1380, 2.7, -4, 8], [client, 730, 1470, 3.95, 3, -8]]) { at(p, x, y); float(p.el, t, 5.55, { from: { x: x < CX ? -500 : 500, y: 200 }, rest: { ry, r }, out: { x: x < CX ? -700 : 700, y: 0 }, dur: .9, ph: x }); }
});

/* ---------- 10 · 53–60 s: the ask ---------- */
scene(53, () => {
  const L = lockup(room); set(L, { x: CX - WM * .72 / 2, y: 120, s: .72, o: 0 }); to(L, .5, .15, { o: 1 }, "linear"); to(L, .5, .9, { y: 280 }, "expo");
  const b = add(`<div class="h white abs" style="left:0;right:0;top:470px;text-align:center;font-size:128px"><span class="ln"><span>Stop being</span></span><span class="ln"><span class="lav">the office.</span></span></div>`, words); $$(".ln > span", b).forEach((l, i) => { set(l, { y: 200 }); to(l, .3 + i * .14, .95, { y: 0 }, "expo"); }); set(b, { o: 1 });
  const c = add(`<div class="abs" style="left:0;right:0;top:800px;text-align:center;color:#fff"><b style="display:block;font-size:88px;font-weight:600;letter-spacing:-.05em">Book a call.</b><span style="display:block;margin-top:14px;font-size:40px;font-weight:500;letter-spacing:-.035em">We’ll map out your AI team.</span><span style="display:block;margin-top:22px;font-size:40px;font-weight:500;letter-spacing:-.035em;color:#d8ccff">selestial.io</span></div>`, words), [x, y, z] = c.children; pop(x, 2.4, .7, .7); enter(y, 2.9, { y: 26 }); enter(z, 3.4, { y: 20 });
  const ring = add(`<div class="abs" style="left:170px;right:170px;top:1296px;display:grid;grid-template-columns:repeat(4,1fr);gap:26px 0;justify-items:center">${["sales", "dispatch", "recruiter", "customer-care", "quality", "retention", "marketing", "prospector"].map((r) => `<img src="${av(r)}" style="width:126px;height:126px;border-radius:50%;box-shadow:0 0 0 6px rgba(255,255,255,.94),0 30px 50px -16px rgba(12,2,60,.65)">`).join("")}</div>`, room);
  [...ring.children].forEach((e, i) => { set(e, { o: 0, y: 420, s: .6 }); to(e, 1.0 + i * .07, .1, { o: 1 }, "linear"); to(e, 1.0 + i * .07, .8, { y: 0, s: 1 }, "pop"); hook((t) => { if (t > 0) e.style.translate = `0 ${(8 * Math.sin(t * 1.5 + i * .8)).toFixed(3)}px`; }); });
});
}
