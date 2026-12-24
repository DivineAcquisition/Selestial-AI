/* "You need the work done": a 60 s ad for the whole platform, sold as a service. Two films from one file, each with its own positions:
   index.html is the 9:16 Reel (1080x1920) and index.html?format=feed the 4:5 feed ad (1080x1350). Times are seconds on a 120 BPM grid;
   inside scene(12, …) they count from 12 s.
   Every scene has its own staging (a wall of apps, an orbit, a split screen, a radar, a carousel, a board in space, a deck, a grid of
   tiles) and nothing is cut off by the frame. In the Reel, words stay inside Meta's margins: y 269 to 1248, x 65 to 1015.
   Claims follow src/lib/campaign/ai-team.ts (COMPARE, CONTROL, BOOKING, SETUP) and what the product film shows. */
const DURATION = 60, CX = W / 2, FEED = H < 1500, R = (reel, feed) => (FEED ? feed : reel), VIOLET = "linear-gradient(140deg,#9b7bff,#5a2fdc)";

/* ---------- paper, the ink, and the layers ---------- */
const paper = add(`<canvas style="left:0;top:0;width:${W}px;height:${H + 8}px"></canvas>`), back = add(`<div class="layer"></div>`);
const ink = add(`<div id="ink"><canvas id="hue" style="width:${W}px;height:${H}px"></canvas><div id="dust" class="abs" style="left:0;top:0;width:${W}px;height:${H}px"></div><canvas id="grain" style="width:${W}px;height:${H + 8}px"></canvas></div>`);
const mid1 = add(`<div class="layer"></div>`); over.el = add(`<div class="layer"></div>`); const words = add(`<div class="layer" style="z-index:30"></div>`);
grain(paper, 4); grain($("#grain"));
violet($("#hue"), [[0, "hero"], [12, "sky", 1], [17, "phone", 1], [21, "night", 1.2], [29, "phone", 1.2], [40, "night", 1], [47, "hero", 1]], 4.2);
dust($("#dust"), (t) => Math.max(clamp((t - 5.2) / .6) * (1 - clamp((t - 11.4) / .4)), clamp((t - 40.6) / .6) * (1 - clamp((t - 46.6) / .4)), clamp((t - 53.6) / .6)));
// The violet is not a panel. It is a drop that opens over the frame, half a screen, a radar, a band, a tile.
const box = (l, t, w, h, rad = 0) => ({ l, t, w, h, rad }), disc = (x, y, r) => box(x - r, y - r, 2 * r, 2 * r, r), ALL = Math.hypot(W, H) / 2 + 10, FULL = box(-6, -6, W + 12, H + 12, 0);
hook((t) => { const l = val(ink, "l", t), y = val(ink, "t", t); for (const c of ink.children) c.style.translate = `${-l}px ${-y}px`; });

/** Reads a track by the scene's own clock. */
const reader = () => { const t0 = T0; return (e, k, t) => val(e, k, t + t0); };
/** Words that come into focus one by one: say(second, second it leaves, "Plain words *marked*", …). A marked word gets a bar drawn behind it. */
function say(t0, t1, text, { x = 0, y, size = 88, align = "center", light, w = W, step = .09, at: when, parent = words } = {}) {
  const el = add(`<div class="say ${light ? "lt" : ""}" style="left:${x}px;top:${y}px;width:${w}px;text-align:${align};font-size:${size}px;isolation:isolate">${text.split("|").map((l) => `<div>${l.split(" ").map((q) => `<i${q[0] === "*" ? ' class="k"' : ""}>${q.replaceAll("*", "").replaceAll("_", "&nbsp;")}</i>`).join(" ")}</div>`).join("")}</div>`, parent), is = $$("i", el);
  is.forEach((e, i) => { const t = when?.[i] ?? t0 + i * step; set(e, { o: 0, y: size * .42, b: 16, s: 1.12 }); to(e, t, .22, { o: 1 }, "linear"); to(e, t, .6, { y: 0, b: 0, s: 1 }, "expo"); to(e, t1 + i * .02, .26, { o: 0, b: 14, s: .92 }, "in"); if (e.className) { const c = { t: t + .12 + T0 }; TL.hook((n) => e.style.setProperty("--k", Ez.expo(clamp((n - c.t) / .55)).toFixed(4))); } });
  set(el, { o: 1 }); to(el, t1 + .7, .01, { o: 0 }, "linear"); return el;
}
/** The word a scene ends on, in a white pill with a tick. */
function stamp(word, x, y, t0, t1, { size = 88, r = -4 } = {}) {
  const el = add(`<div class="stamp" style="font-size:${size}px;height:${size * 1.7}px;border-radius:${size}px"><span class="ok" style="width:${size * 1.12}px;height:${size * 1.12}px;font-size:${size * .62}px">${icon("check")}</span>${word}</div>`, words);
  el.style.left = x - el.offsetWidth / 2 + "px"; el.style.top = y - el.offsetHeight / 2 + "px"; set(el, { o: 0, s: 2.1, r: r * 4 }); to(el, t0, .08, { o: 1 }, "linear"); to(el, t0, .5, { s: 1, r }, "pop"); pop(el.firstElementChild, t0 + .14, .5, .1); to(el, t1, .3, { s: .5, o: 0 }, "in"); burst(x, y, t0 + .1, { n: 34, far: 430, parent: over.el }); return el;
}
for (const [a, b, dark] of [[12.4, 16.9, 0], [17.6, 20.5, 1], [21.5, 28.7, 0], [29.4, 34.7, 0], [35.4, 39.7, 0], [42, 46.6, 1], [49.9, 52.6, 0]]) { const e = add(`<div class="sample" style="top:${R(270, 34)}px;${dark ? "color:rgba(255,255,255,.75)" : ""}">Example company, sample data</div>`, words); set(e, { o: 0 }); to(e, a, .35, { o: 1 }, "linear"); to(e, b, .2, { o: 0 }, "linear"); if (a === 12.4) e.style.cssText += ";left:0;width:540px;right:auto"; }

/* ---------- pieces of the app, loaded before anything is timed ---------- */
const O = { parent: over.el }, SKY = "linear-gradient(100deg,#d2c5fb 0,#d9cefb 45%,#e9e3fb 100%)";
const ask = piece("inbox-draft", (d) => T(d, "Hi, this is Nora. How much", "li"), { width: 300, z: 1.48, r: 14, ...O });
const price = piece("services", (d) => T(d, "Deep clean", "a"), { width: 300, z: 1.48, r: 16, ...O });
const draft = piece("inbox-draft", (d) => T(d, "Sales agent drafted", "li"), { width: 300, z: 1.48, r: 14, ...O });
const sent = piece("inbox-sent", (d) => T(d, "Hi there, this is Juniper", "li"), { width: 300, z: 1.48, r: 14, ...O });
const ph = phone([["quote-address-tall", 2560, SKY], ["quote-filled-tall", 2560, SKY], ["quote-booked", 792, SKY]], over.el), ph2 = phone([["offer-backup", 792, PAGE], ["offer-accepted", 792, PAGE]], over.el);
const ruleOf = (name) => piece(name, (d) => T(d, "At least 2 after photos", "li"), { h: 1500, width: 600, z: 1.5, r: 14, ...O }), missing = ruleOf("review-missing"), met = ruleOf("review-met");
const iv = piece("interviews", (d) => T(d, "Brianna Scott", "li"), { width: 330, z: 2, r: 10, ...O });
const cards = [0, 1, 2].map((n) => piece("home-morning", (d) => $$("article", d)[n], { h: 1100, width: 400, z: 1.62, r: 14, ...O }));
const [t1, t2, t3] = ["Your prices", "Your rules", "Your clients"].map((n) => add(`<div class="tilec"><b>${n}</b></div>`, over.el)); // a frame reloads if it moves in the page, so the tiles come first
const p1 = piece("services", (d) => T(d, "Deep clean", "a"), { width: 300, z: 1.3, r: 14, parent: t1 }), p2 = piece("perm-menu", (d) => d.querySelector('[role="listbox"]').parentElement, { h: 1500, width: 290, z: 1.36, r: 12, parent: t2 }), p3 = piece("inbox-booked", (d) => T(d, "Next visit", "section"), { width: 300, z: 1.3, r: 14, parent: t3 });

window.FAST = [[2.2, 5.6], [8.9, 10], [11.7, 13], [13.6, 14.6], [15.7, 18], [18.6, 20], [20.6, 22], [25.8, 26.8], [27.3, 28.2], [28.6, 30.2], [31, 31.8], [32.6, 33.7], [34.6, 36.2], [36.5, 38.8], [39.6, 40.8], [41.7, 42.6], [43.2, 46.6], [46.8, 48], [49.5, 51.8], [52.7, 54.6]];
window.DURATION = DURATION; window.seek = (t) => TL.render(t);
window.ready = Promise.all([document.fonts.load("600 20px Geist"), document.fonts.load("500 20px Geist"), ...loading]).then(() => { scenes(); return Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); }).then(() => TL.render(0));
if (location.hash === "#play") window.ready.then(() => { const s = performance.now(); (function f() { window.seek(((performance.now() - s) / 1000) % DURATION); requestAnimationFrame(f); })(); });

function scenes() {
/* ---------- 1 · 0–5 s: a wall of apps falls away ---------- */
{
  const ics = ["calendar-blank", "envelope-simple", "table", "phone", "receipt", "chat-circle-dots", "map-pin", "clipboard-text", "user-plus", "star", "sliders-horizontal", "clock", "note", "bell-ringing", "shield-check", "broom", "plug", "lightning", "envelope-simple", "table", ...R(["phone", "note", "map-pin", "receipt", "clock", "chat-circle-dots", "star", "calendar-blank", "user-plus", "sliders-horizontal"], [])], ys = R([90, 285, 480, 1000, 1195, 1390], [66, 256, 944, 1134]);
  ics.forEach((n, i) => {
    const c = i % 5, r = Math.floor(i / 5), el = add(`<div class="appic" style="left:${66 + c * 199.5}px;top:${ys[r]}px">${icon(n)}</div>`, back), t = 2.3 + (ys.length - r) * .04 + ((i * 7) % 5) * .05;
    set(el, { o: 1, x: 0, y: 0, r: 0, s: 1 }); to(el, 1.15 + ((i * 3) % 7) * .012, .1, { s: .9 }, "out"); to(el, 1.3, .4, { s: 1 }, "spring"); // another one lands
    to(el, t, 1.15, { y: H + 300 - ys[r], r: (c - 2) * 38 + (i % 2 ? 40 : -40) }, "in"); to(el, t, 1.15, { x: (c - 2) * 70 }, "linear"); to(el, t + 1.16, .01, { o: 0 }, "linear"); hook((n2) => { if (n2 < 2.3) el.style.translate = `0 ${(4 * Math.sin(n2 * 2 + i)).toFixed(2)}px`; });
  });
  const a = say(-1, 2.2, "You don’t need|another *app.*", { y: R(690, 520), size: 128, step: 0 }); void a;
  say(2.62, 4.45, "You need|the work|*done.*", { y: R(500, 440), size: 200, step: .16, at: [2.62, 2.74, 2.86, 2.98, 3.25] });
}

/* ---------- 2 · 5–12 s: the team in orbit, then on one list ---------- */
{
  const cy = R(690, 540), who = [["sales", "Sales", "Leads and quotes"], ["dispatch", "Dispatch", "Visits and call-outs"], ["recruiter", "Recruiter", "Applicants and interviews"], ["customer-care", "Care", "Client messages"], ["quality", "Quality", "Visit checks"], ["retention", "Retention", "Feedback and follow-up"], ["marketing", "Marketing", "Campaigns and ads"], ["prospector", "Prospector", "Commercial accounts"]];
  set(ink, { ...disc(CX, R(960, 675), 0), o: 1 }); to(ink, 4.5, .85, disc(CX, R(960, 675), ALL), "soft"); to(ink, 5.4, .01, FULL, "linear");
  for (const [a, b, r] of [[430, 285, -14], [262, 172, -14]]) { const g = add(`<div class="abs" style="left:${CX - a}px;top:${cy - b}px;width:${2 * a}px;height:${2 * b}px;border-radius:50%;border:2.5px solid rgba(255,255,255,.26)"></div>`, mid1); set(g, { o: 0, s: .3, r }); to(g, 5.15, .2, { o: 1 }, "linear"); to(g, 5.15, 1.1, { s: 1 }, "expo"); to(g, 9.0, .4, { s: 1.4, o: 0 }, "in"); }
  const L = lockup(mid1), z = .86; set(L, { x: CX - WM * z / 2, y: cy - 58 * z, s: z, o: 0 }); to(L, 5.05, .2, { o: 1 }, "linear"); to(L, 9.0, .3, { o: 0 }, "linear");
  const top = R(290, 62), gap = R(98, 118);
  who.forEach(([a, n, job], i) => {
    const el = add(`<div class="abs" style="left:-62px;top:-62px;width:124px;height:124px;z-index:20"><img class="face" src="${av(a)}" style="width:124px;height:124px"><span class="nm">${n}</span></div>`, mid1), A = i < 4 ? [430, 285, -14] : [262, 172, -14], ph0 = (i % 4) * 1.571 + (i < 4 ? .4 : 1.2), tag = $(".nm", el);
    const row = add(`<div class="led" style="left:76px;top:${top + i * gap}px;width:940px;height:84px;padding-left:116px"><b>${n}</b><span>${job}</span></div>`, mid1); enter(row, 9.35 + i * .07, { x: 90, y: 0, dur: .7 }); to(row, 11.65 + i * .02, .3, { o: 0, x: -60 }, "in"); set(el, { o: 0 }); to(el, 5.25 + i * .05, .2, { o: 1 }, "linear"); to(el, 11.65 + i * .02, .3, { o: 0 }, "in");
    hook((t) => { if (t < 5 || t > 12.2) return; // on the ring, then down to its line
      const k = Ez.expo(clamp((t - 5.25 - i * .05) / 1.2)), p = ph0 + (t - 5) * .62 + (1 - k) * 2, c = A[2] * Math.PI / 180, u = Math.cos(p) * A[0] * k, v = Math.sin(p) * A[1] * k, near = Math.sin(p) * .5 + .5, m = Ez.inOut(clamp((t - 9.0 - i * .05) / .75));
      const X = lerp(CX + u * Math.cos(c) - v * Math.sin(c), 124, m), Y = lerp(cy + u * Math.sin(c) + v * Math.cos(c), top + 42 + i * gap, m); el.style.transform = `translate(${X.toFixed(2)}px,${Y.toFixed(2)}px) scale(${lerp(lerp(.7, 1, near) * (.3 + .7 * k), .64, m).toFixed(4)})`; el.style.zIndex = Math.round(10 + near * 20); tag.style.opacity = (1 - clamp(m * 4)) * clamp((near - .25) / .3) * k; });
  });
  say(6.55, 8.85, "Your AI office team,|built for *cleaning.*", { y: R(1110, 1000), size: R(64, 88), light: 1 });
  say(9.6, 11.6, "It does the work.|*You* run the company.", { y: R(1098, 1108), size: 64, light: 1, at: [9.6, 9.75, 9.9, 10.0, 10.55, 10.75, 10.85, 10.95] });
}

/* ---------- 3 · 12–17 s: two sides of one conversation ---------- */
{
  to(ink, 11.85, .95, box(540, -6, 546, H + 12, 0), "inOut"); const L = 281, Q = 801, Y = R(0, -205);
  say(12.35, 16.55, "They ask.", { x: 0, w: 540, y: R(334, 90), size: 64, step: .14 }); say(13.85, 16.55, "Sales replies.", { x: 540, w: 540, y: R(334, 90), size: 64, light: 1, step: .14 });
  const sf = add(`<img class="face abs" src="${av("sales")}" style="left:${Q - 60}px;top:${R(440, 196)}px;width:120px;height:120px;z-index:12">`, over.el), nf = add(`<div class="abs face" style="left:${L - 60}px;top:${R(440, 196)}px;width:120px;height:120px;background:#ffe3ec;color:#b02a5b;display:grid;place-items:center;font-size:48px;font-weight:600;letter-spacing:-.05em;z-index:12">N</div>`, over.el); pop(nf, 12.3, .5, .3); pop(sf, 13.5, .5, .3); for (const e of [sf, nf]) to(e, 16.6, .3, { o: 0, s: .4 }, "in");
  at(ask, L, R(690, 460)); set(ask.el, { o: 0, s: .5, r: -8 }); ask.el.style.transformOrigin = "20% 0"; to(ask.el, 12.55, .1, { o: 1 }, "linear"); to(ask.el, 12.55, .6, { s: 1, r: -2 }, "pop");
  // the question crosses the line
  const dot = add(`<i class="abs" style="left:-17px;top:-17px;width:34px;height:34px;border-radius:50%;background:#8b66ff;box-shadow:0 0 0 10px rgba(139,102,255,.25);z-index:14"></i>`, over.el); set(dot, { o: 0 }); hook((t) => { const a = clamp((t - 13.1) / .5), b = clamp((t - 15.75) / .45), on1 = a > 0 && a < 1, on2 = b > 0 && b < 1; dot.style.opacity = on1 || on2 ? 1 : 0; dot.style.visibility = on1 || on2 ? "visible" : "hidden"; const k = Ez.soft(on2 ? 1 - b : a); dot.style.transform = `translate(${lerp(L + 180, Q - 180, k)}px,${(on2 ? R(1010, 800) : R(690, 460)) - 130 * Math.sin(Math.PI * k)}px)`; });
  at(price, Q, R(690, 470)); T(price.doc, "Not on a booking form").style.visibility = "hidden"; set(price.el, { o: 0, y: -60, s: .8, persp: 1600, ry: 70 }); to(price.el, 13.6, .12, { o: 1 }, "linear"); to(price.el, 13.6, .7, { y: 0, s: 1, ry: 0 }, "expo");
  at(draft, Q, R(690, 470) + price.h / 2 + 34 + draft.h / 2); set(draft.el, { o: 0, y: 90, s: .9 }); to(draft.el, 14.05, .15, { o: 1 }, "linear"); to(draft.el, 14.05, .6, { y: 0, s: 1 }, "expo"); const body = T(draft.doc, "Hi there, this is Juniper"), amt = mark(body, "$330.00", "border-radius:5px;padding:1px 3px;margin:0 -3px;"); write(body, 14.2, .9); hook((t) => { if (t > 13 && t < 18) { const k = clamp((t - 15) / .25); amt.style.background = `rgba(104,56,239,${.24 * k})`; amt.style.fontWeight = k > .02 ? 650 : 400; } });
  const ok = T(draft.doc, "Approve and send", "button"), [ox, oy] = on(draft, ok), c = pointer(draft.el, draft.w * .9, draft.h * .55, 1.7); c.show(14.9); c.go(14.95, .6, ox, oy + 4); c.click(15.65); c.hide(16.1); set(ok, { s: 1 }); to(ok, 15.57, .08, { s: .92 }, "out"); to(ok, 15.65, .3, { s: 1 }, "pop"); void Y;
  at(sent, L, R(690, 460) + ask.h / 2 + 40 + sent.h / 2); set(sent.el, { o: 0, s: .5, r: 7 }); to(sent.el, 16.05, .1, { o: 1 }, "linear"); to(sent.el, 16.05, .5, { s: 1, r: 1.5 }, "pop");
  [ask, sent].forEach((p, i) => { to(p.el, 16.75 + i * .04, .4, { x: -620, r: -14 }, "in"); during(p.el, 12, 17.4); }); [price, draft].forEach((p, i) => { if (!i) set(p.el, { ...{} }); to(p.el, 16.75 + i * .04, .4, { x: 620 }, "in"); during(p.el, 13, 17.4); });
}

/* ---------- 4 · 17–21 s: the phone in the middle, three taps around it ---------- */
{
  const cy = R(850, 690), s = R(1.16, 1.2), half = 211 * s; to(ink, 16.95, .9, box(CX - half - 26, -6, 2 * half + 52, H + 12, 0), "inOut");
  const el = ph.el; el.style.left = CX - 211 + "px"; el.style.top = cy - 434 + "px"; set(el, { persp: 2400, o: 1, y: 0, s: .2, ry: -200, r: 0 }); to(el, 17.05, 1.05, { s, ry: 0 }, "expo"); to(el, 20.55, .5, { s: .3, ry: 160 }, "in"); during(el, 17.05, 21.04);
  const [a, b, k] = ["quote-address-tall", "quote-filled-tall", "quote-booked"], fa = ph.f(a), fb = ph.f(b); for (const f of [fa, fb]) { set(f, { y: 0 }); to(f, 17.85, .75, { y: -1290 }, "inOut"); to(f, 18.75, .4, { y: -1650 }, "inOut"); }
  ph.page(b, 18.66); ph.page(k, 19.2); tap(ph.pg(a), 195, 44 + 1633 - 1290, 18.66); tap(ph.pg(b), 195, 44 + 1633 - 1290, 18.68); tap(ph.pg(b), 195, 44 + 2354 - 1650, 19.18); pop($$("section", ph.doc(k))[0], 19.22, .6, .8);
  const room = CX - half - 65 - 46; [["Opens her quote", 0, -330, 17.5], ["Picks a time", 1, -130, 18.35], ["Says yes", 0, 70, 19.0]].forEach(([w, side, dy, t], i) => { const e = add(`<div class="step" style="width:${room}px;top:${cy + dy}px;font-size:36px;${side ? `left:${CX + half + 44}px` : "left:65px"}"><em>${i + 1}</em>${w}</div>`, words); set(e, { o: 0, x: side ? -90 : 90, s: .7 }); to(e, t, .15, { o: 1 }, "linear"); to(e, t, .55, { x: 0, s: 1 }, "pop"); to(e, 20.45, .25, { o: 0 }, "linear"); });
  stamp("Booked.", CX, cy + R(300, 380), 19.35, 20.5);
}

/* ---------- 5 · 21–29 s: a radar for who can cover ---------- */
scene(21, () => {
  const cy = R(935, 760), r = 470; to(ink, .0, .8, disc(CX, cy, r), "inOut");
  say(.3, 2.0, "A cleaner *calls_out.*", { y: R(330, 100), size: 88 });
  const g = add(`<div class="abs" style="left:${CX - r}px;top:${cy - r}px;width:${2 * r}px;height:${2 * r}px;border-radius:50%;overflow:hidden">${[1, .7, .4].map((q) => `<i class="abs" style="inset:${(1 - q) * r}px;border-radius:50%;border:2.5px solid rgba(255,255,255,.2)"></i>`).join("")}<i id="beam" class="abs" style="inset:0;border-radius:50%;background:conic-gradient(from 0deg,transparent 0 78%,rgba(170,140,255,.05) 78%,rgba(190,165,255,.62) 100%)"></i></div>`, mid1), beam = $("#beam", g); set(g, { o: 0 }); to(g, .7, .4, { o: 1 }, "linear"); to(g, 7.5, .3, { o: 0 }, "linear"); hook((t) => { if (t > 0 && t < 8.2) { beam.style.transform = `rotate(${(t * 150).toFixed(2)}deg)`; beam.style.opacity = clamp((t - 1.6) / .3) * (1 - clamp((t - 4.8) / .4)); } });
  const chips = add(`<div class="abs" style="left:0;right:0;top:${R(334, 104)}px;display:flex;justify-content:center;gap:18px">${["Free", "Trained", "In the area"].map((x) => `<span class="pill"><span class="ok" style="width:56px;height:56px;font-size:32px">${icon("check")}</span>${x}</span>`).join("")}</div>`, words); [2.75, 3.25, 3.8].forEach((t, i) => { const e = chips.children[i]; enter(e, 2.25 + i * .07, { y: 40, dur: .5 }); pop(e.firstElementChild, t, .45, .1); to(e, 7.45, .25, { o: 0 }, "linear"); });
  // names from the demo company's calendar; each check leaves fewer
  const pl = [["Rosa Delgado", "RD", "#ffe3ec", "#b02a5b", 2.75], ["Marcus Bell", "MB", "#e2edff", "#2b61c4", 3.25], ["Devon Clarke", "DC", "#ddf6ea", "#0c7a4d", 0], ["Ana Ruiz", "AR", "#fff0d4", "#a35c08", 3.8], ["Sam Whitaker", "SW", "#efe9ff", "#4a2bb0", 2.75], ["Lena Okafor", "LO", "#ffe6dc", "#b3461b", 3.25], ["Mei Chen", "MC", "#dff4fb", "#0f6f8f", 3.8]], q = r * .715;
  pl.forEach(([n, ini, bg, fg, out], i) => { const A = -Math.PI / 2 + i * 2 * Math.PI / pl.length - .45, X = CX + Math.cos(A) * q, Y = cy - 14 + Math.sin(A) * q, e = add(`<div class="nd" style="left:${X}px;top:${Y}px"><b style="background:${bg};color:${fg}">${ini}</b><span>${n}</span></div>`, mid1); set(e, { o: 0, s: .2 }); to(e, .8 + i * .07, .1, { o: 1 }, "linear"); to(e, .8 + i * .07, .55, { s: 1 }, "pop"); if (out) to(e, out, .4, { o: .2, s: .78 }, "out"); else { to(e, 4.1, .4, { s: 1.22 }, "pop"); pl.win = [X, Y]; } to(e, 5.0, .3, { o: 0 }, "linear"); });
  const [wx, wy] = pl.win, d = Math.hypot(wx - CX, wy - cy), line = add(`<i class="abs" style="left:${CX}px;top:${cy - 3}px;width:${d}px;height:7px;border-radius:4px;background:linear-gradient(90deg,#fff,#6fd8ae);transform-origin:0 50%;rotate:${Math.atan2(wy - cy, wx - CX)}rad"></i>`, mid1); set(line, { sx: 0 }); to(line, 4.2, .45, { sx: 1 }, "expo"); to(line, 5, .25, { o: 0 }, "linear"); hook((t) => { line.style.visibility = t > 4.2 && t < 5.3 ? "visible" : "hidden"; });
  const job = add(`<div class="job" style="left:${CX - 165}px;top:${cy - 88}px"><b>Grant Okonkwo</b><span>Tomorrow, 1:00 PM</span><u>Short a cleaner</u></div>`, mid1); set(job, { o: 0, s: 1.7 }); to(job, .55, .12, { o: 1 }, "linear"); to(job, .55, .55, { s: 1 }, "pop"); for (let i = 0; i < 6; i++) to(job, 1.15 + i * .05, .05, { x: i % 2 ? -9 : i === 5 ? 0 : 9 }, "linear"); to(job, 1.46, .05, { x: 0 }, "linear"); to(job, 4.9, .3, { s: .5, o: 0 }, "in");
  // the offer, on the cleaner's own phone
  const s = .98, el = ph2.el; el.style.left = CX - 211 + "px"; el.style.top = cy - 434 + "px"; set(el, { persp: 2200, o: 0, x: wx - CX, y: wy - cy, s: .1, r: 24 }); to(el, 4.95, .1, { o: 1 }, "linear"); to(el, 4.95, .75, { x: 0, y: 0, s, r: 0 }, "expo"); to(el, 7.5, .4, { s: .2, o: 0 }, "in"); during(el, 4.9, 8); ph2.page("offer-accepted", 6.35); $$("main > *", ph2.doc("offer-accepted")).forEach((e, i) => enter(e, 6.37 + i * .06, { y: 24, dur: .5 })); say(4.95, 4.96, "", { y: 0 }); stamp("Covered.", CX, cy + R(215, 300), 6.5, 7.5, { r: 4 });
});

/* ---------- 6 · 29–35 s: a carousel of photos on a band ---------- */
scene(29, () => {
  const top = R(560, 236), hgt = R(850, 800), py = top + R(315, 285), z = R(470, 440); to(ink, -.35, .55, box(-6, top + hgt / 2 - 5, W + 12, 10, 0), "inOut"); to(ink, .22, .8, box(-6, top, W + 12, hgt, 0), "expo");
  say(.35, 5.45, "Quality *checks*", { x: 66, w: 948, align: "left", y: R(322, 100), size: 100 }); say(2.35, 5.45, "every visit.", { x: 66, w: 948, align: "right", y: R(434, 1066), size: R(100, 128) });
  const src = ["before", "kitchen", "bathroom"], S = src.map((n, i) => add(`<div class="shot" style="left:${CX - z / 2}px;top:${py - z / 2}px;width:${z}px;height:${z}px"><img src="../vsl/photos/${n}.svg"></div>`, over.el)), gap = add(`<div class="none" style="left:${CX - z / 2}px;top:${py - z / 2}px;width:${z}px;height:${z}px">Photo<br>missing</div>`, over.el);
  const turn = document.createElement("i"); set(turn, { v: -1.2 }); to(turn, .35, 1.0, { v: 0 }, "expo"); to(turn, 1.45, .7, { v: 1 }, "inOut"); to(turn, 2.45, .7, { v: 2 }, "inOut"); to(turn, 5.4, .5, { v: 4.4 }, "in");
  const now = reader(), place = (e, i, t) => { const d = i - now(turn, "v", t), a = clamp(d, -1.6, 1.6); e.style.transform = `perspective(1800px) translate3d(${(a * R(262, 268)).toFixed(2)}px,0,${(-Math.abs(a) * 520).toFixed(2)}px) rotateY(${(-a * 46).toFixed(3)}deg)`; e.style.zIndex = 20 - Math.round(Math.abs(d) * 4); const o = clamp(2 - Math.abs(d) * 1.15); e.style.opacity = o; return o; };
  for (const e of [...S, gap]) during(e, .2, 5.95); hook((t) => { if (t < 0 || t > 6.2) return; S.forEach((e, i) => { if (i < 2) place(e, i, t); }); const o = place(gap, 2, t), k = Ez.glide(clamp((t - 3.35) / .7)); place(S[2], 2, t); S[2].style.zIndex = 26; if (t < 3.35) S[2].style.opacity = 0; else if (k < 1) { S[2].style.opacity = 1; S[2].style.transform = `translate(${(1 - k) * 520}px,${-(1 - k) * 760}px) rotate(${(1 - k) * 34}deg) scale(${1 + (1 - k) * .3})`; } gap.style.opacity = k > .9 ? 0 : o; });
  // a line of light reads each photo
  [[.95, 0], [2.0, 1], [4.05, 2]].forEach(([t, i]) => { const l = add(`<i class="abs" style="left:0;right:0;top:0;height:90px;background:linear-gradient(transparent,rgba(139,102,255,.55));border-bottom:5px solid #fff"></i>`, S[i]); set(l, { o: 0, y: -90 }); to(l, t, .05, { o: 1 }, "linear"); to(l, t, .42, { y: z }, "soft"); to(l, t + .42, .05, { o: 0 }, "linear"); const k = add(`<span class="ok abs" style="right:20px;top:20px;width:84px;height:84px;font-size:46px;box-shadow:0 0 0 6px #fff">${icon("check")}</span>`, S[i]); pop(k, t + .42, .45, .1); });
  const ry = top + hgt - R(130, 118); for (const p of [missing, met]) at(p, CX, ry); set(missing.el, { o: 0, y: 120, s: 1 }); to(missing.el, 2.75, .12, { o: 1 }, "linear"); to(missing.el, 2.75, .6, { y: 0 }, "expo"); to(missing.el, 4.2, .15, { rx: 90 }, "in"); set(met.el, { o: 0, rx: -90, s: 1 }); to(met.el, 4.35, .01, { o: 1 }, "linear"); to(met.el, 4.35, .45, { rx: 0 }, "pop"); to(met.el, 5.4, .3, { y: 130, o: 0 }, "in"); during(missing.el, 2.7, 4.36); during(met.el, 4.35, 5.9); burst(CX, py, 4.5, { n: 30, far: 380, parent: over.el });
});

/* ---------- 7 · 35–40 s: a board in space ---------- */
scene(35, () => {
  to(ink, -.4, .5, box(-6, R(780, 640), W + 12, 0, 0), "in"); to(ink, .15, .01, { o: 0 }, "linear");
  const cy = R(850, 580), bw = 900, bh = 640, b = add(`<div class="iso" style="left:${CX - bw / 2}px;top:${cy - bh / 2}px;width:${bw}px;height:${bh}px"><div class="abs" style="inset:0;border-radius:52px;background:#2f1585;transform:translateZ(-46px);box-shadow:0 0 90px 20px rgba(70,34,190,.35)"></div>${Array.from({ length: 9 }, (_, i) => `<div class="abs" style="inset:0;border-radius:52px;background:#40209f;transform:translateZ(${-42 + i * 5}px)"></div>`).join("")}<div class="abs" style="inset:0;border-radius:52px;background:linear-gradient(120deg,#8b66ff,#5a2fdc 60%,#4a25c0)"></div>${["Applied", "Answered", "Interview"].map((n, i) => `<div class="col" style="left:${24 + i * 288}px;top:24px;width:276px;height:${bh - 48}px">${n}</div>`).join("")}</div>`, mid1);
  const v = document.createElement("i"); set(v, { rx: 0, rz: 0, s: .2, y: 700 }); to(v, 0, 1.15, { rx: 50, rz: -34, s: R(.92, .92), y: 0 }, "expo"); to(v, 1.2, 3.2, { rz: -26, rx: 46 }, "soft"); to(v, 4.5, .5, { s: .2, rz: 60, y: -900 }, "in"); during(b, 0, 5.05); const now = reader(); hook((t) => { if (t >= 0 && t < 5.1) b.style.transform = `perspective(2600px) translateY(${now(v, "y", t)}px) rotateX(${now(v, "rx", t)}deg) rotateZ(${now(v, "rz", t)}deg) scale(${now(v, "s", t)})`; });
  // people from the demo company's list, moving up the board
  const TN = [["#ffe6dc", "#b3461b"], ["#dff4fb", "#0f6f8f"], ["#fff0d4", "#a35c08"], ["#ddf6ea", "#0c7a4d"]], slot = (c, r) => [40 + c * 288, 118 + r * 123];
  [["Hannah", "Lowe", 0, [[1.5, 1, 0]]], ["Diego", "Alvarez", 1, [[1.75, 1, 1], [2.75, 2, 1]]], ["Jordan", "Blake", 2, [[2.0, 1, 2]]], ["Brianna", "Scott", 3, [[1.3, 1, 3], [2.4, 2, 0]]]].forEach(([f, l, r, hops], i) => { const [x0, y0] = slot(0, r), e = add(`<div class="ap" style="left:0;top:0"><i style="background:${TN[i][0]};color:${TN[i][1]}">${f[0]}${l[0]}</i><span>${f}<br>${l}</span></div>`, b), sh = add(`<div class="abs" style="left:0;top:0;width:244px;height:112px;border-radius:26px;background:rgba(20,6,80,.4)"></div>`, b); b.insertBefore(sh, e); set(e, { x: x0, y: y0, z: 420, o: 0 }); set(sh, { x: x0, y: y0, z: 1, o: 0 }); to(e, .55 + i * .1, .1, { o: 1 }, "linear"); to(e, .55 + i * .1, .5, { z: 14 }, "out"); to(sh, .8 + i * .1, .2, { o: 1 }, "linear"); for (const [t, c, rr] of hops) { const [x, y] = slot(c, rr); to(e, t, .26, { z: 170 }, "out"); to(e, t + .26, .26, { z: 14 }, "in"); to(e, t, .52, { x, y }, "soft"); to(sh, t, .52, { x, y }, "soft"); } });
  const Y = R(1290, 960); at(iv, CX, Y); set(iv.el, { persp: 1800, o: 0, x: 150, y: -330, s: .35, rx: 46, r: -26 }); to(iv.el, 3.0, .1, { o: 1 }, "linear"); to(iv.el, 3.0, .7, { x: 0, y: 0, s: 1, rx: 0, r: -2 }, "expo"); to(iv.el, 4.45, .3, { o: 0, s: .6 }, "in"); during(iv.el, 2.9, 4.9); const tk = add(`<span class="ok abs" style="right:22px;top:50%;margin-top:-34px;width:68px;height:68px;font-size:38px">${icon("check")}</span>`, iv.el); pop(tk, 3.45, .5, .1); burst(CX, Y, 3.45, { n: 28, far: 380, parent: over.el });
  say(.35, 4.4, "Applicants answered.|Interviews *booked.*", { y: R(322, 1062), size: 88, at: [1.0, 1.2, 2.5, 2.8] }); 
});

/* ---------- 8 · 40–47 s: a deck that waits for you, then a dial ---------- */
scene(40, () => {
  to(ink, -.3, .01, { ...disc(CX, R(760, 675), 0), o: 1 }, "linear"); to(ink, -.28, .85, disc(CX, R(760, 675), ALL + 200), "soft"); to(ink, .6, .01, FULL, "linear");
  say(.25, 1.58, "You’re|always|*in_charge.*", { y: R(520, 400), size: 160 - 32, light: 1, step: .16 });
  say(2.1, 4.6, "It waits for *your_OK*", { y: R(330, 96), size: 64, light: 1 });
  const cy = R(860, 670), k = R(1.2, 1.2); cards.forEach((p) => { p.k = Math.min(1, R(780, 780) / p.h, 760 / p.w) * (p.h * k < R(700, 900) ? k : 1); });
  cards.forEach((p, i) => { const el = at(p, CX, cy); el.style.zIndex = 20 - i; set(el, { persp: 2000, o: 0, x: 0, y: 900, s: p.k, r: 12 - i * 9 }); to(el, 1.95 + i * .08, .1, { o: 1 }, "linear"); to(el, 1.95 + i * .08, .65, { y: i * 34, s: p.k * (1 - i * .06), r: [-2, 3, -4][i] }, "expo"); during(el, 1.9, 5.1); });
  const verdict = (p, w, good, t) => { const e = add(`<div class="abs" style="left:50%;top:50%;z-index:9"><div style="translate:-50% -50%;padding:14px 34px 18px;border-radius:26px;border:7px solid ${good ? "#14a067" : "#6d6980"};color:${good ? "#0c7a4d" : "#55506a"};background:rgba(255,255,255,.94);font-size:64px;font-weight:600;letter-spacing:-.05em;white-space:nowrap">${w}</div></div>`, p.el); set(e, { o: 0, s: 2, r: good ? -12 : 10 }); to(e, t, .06, { o: 1 }, "linear"); to(e, t, .35, { s: 1 }, "pop"); };
  verdict(cards[0], "Approved", 1, 2.85); to(cards[0].el, 3.35, .5, { x: 1150, r: 26 }, "in"); to(cards[1].el, 3.4, .5, { y: 0, s: cards[1].k, r: 0 }, "expo"); to(cards[2].el, 3.4, .5, { y: 34, s: cards[2].k * .94 }, "expo");
  verdict(cards[1], "Skipped", 0, 3.95); to(cards[1].el, 4.4, .45, { x: -1150, r: -26 }, "in"); to(cards[2].el, 4.4, .28, { y: 0, s: cards[2].k * .4, o: 0 }, "in");
  // the four levels the product offers, on a wheel
  const lv = ["Off", "Ask me first", "Act and notify me", "Act automatically"], wh = add(`<div class="layer" style="z-index:20"></div>`, over.el), wy = R(820, 690), bar = add(`<div class="abs" style="left:96px;top:${wy - 84}px;width:888px;height:168px;border-radius:84px;background:#fff;box-shadow:0 40px 80px -20px rgba(8,0,40,.6)"></div>`, wh), rows = lv.map((n) => add(`<div class="whl" style="top:${wy - 44}px">${n}</div>`, wh)), sp = document.createElement("i"); set(sp, { v: -2 }); to(sp, 4.7, .75, { v: 1 }, "expo"); to(sp, 5.55, .55, { v: 2 }, "spring"); set(wh, { o: 0 }); to(wh, 4.7, .2, { o: 1 }, "linear"); to(wh, 6.6, .25, { o: 0 }, "linear"); const now = reader(); void bar;
  hook((t) => { if (t < 4.5 || t > 7) return; rows.forEach((e, i) => { const d = i - now(sp, "v", t), a = d * 34, on1 = clamp(1 - Math.abs(d) * 2); e.style.transform = `perspective(1500px) rotateX(${(-a).toFixed(3)}deg) translateZ(270px) scale(.84)`; e.style.transformOrigin = "50% 50% -0px"; e.style.translate = `0 ${(Math.sin(a * Math.PI / 180) * 300).toFixed(2)}px`; e.style.opacity = clamp(1.5 - Math.abs(d)) * clamp(1.3 - Math.abs(d) * .5); e.style.visibility = Math.abs(d) > 1.5 ? "hidden" : "visible"; e.style.color = `rgb(${lerp(255, 74, on1)},${lerp(255, 37, on1)},${lerp(255, 192, on1)})`; }); });
  say(4.95, 6.55, "Until *you* say so.", { y: R(330, 96), size: 64, light: 1 });
});

/* ---------- 9 · 47–53 s: a call, then a grid of what is yours ---------- */
scene(47, () => {
  const t = R(318, 80), g = 22, w2 = (950 - g) / 2, h0 = R(1130, 1190), h1 = R(370, 420), y2 = t + h1 + g, hr = t + h0 - y2, hp = Math.round((hr - g) / 2);
  to(ink, -.15, .85, box(65, t, 950, h0, 56), "inOut"); to(ink, 2.5, .7, box(65, t, 950, h1, 44), "expo");
  const call = add(`<div class="layer"></div>`, mid1), me = add(`<div class="abs" style="left:0;top:0;width:200px;height:200px;margin:-100px;border-radius:50%;background:#fff;color:#5a2fdc;display:grid;place-items:center;font-size:64px;font-weight:600;letter-spacing:-.05em;box-shadow:0 30px 60px -20px rgba(12,2,60,.7)">You</div>`, call), us = add(`<div class="abs" style="left:0;top:0;width:200px;height:200px;margin:-100px;border-radius:50%;background:${VIOLET};box-shadow:0 0 0 6px #fff,0 30px 60px -20px rgba(12,2,60,.7);display:grid;place-items:center"><svg width="92" height="112" viewBox="0 0 84 100" fill="#fff" style="overflow:visible"><path d="${LOGO.mark}"/></svg></div>`, call);
  const c1 = t + h0 * .36, c2 = t + h1 * .5; [[me, -150, 1], [us, 150, 0]].forEach(([e, dx, i]) => { set(e, { x: CX + dx * 3, y: c1, s: .3, o: 0 }); to(e, .3, .15, { o: 1 }, "linear"); to(e, .3, .8, { x: CX + dx, s: 1 }, "expo"); to(e, 2.5, .7, { x: i ? 790 : 915, y: c2, s: .62 }, "expo"); to(e, 5.55, .3, { o: 0, s: .3 }, "in"); });
  const wave = add(`<div class="bar5" style="left:${CX - 40}px;top:${c1 - 30}px">${"<i></i>".repeat(5)}</div>`, call); enter(wave, 1.0, { y: 0, s: .2, dur: .5 }); to(wave, 2.4, .15, { o: 0 }, "linear"); hook((n) => { if (n > 0 && n < 3) [...wave.children].forEach((b, i) => (b.style.height = 16 + 40 * Math.abs(Math.sin(n * 9 + i * 1.1)) + "px")); });
  say(.75, 2.35, "We plan it|*with_you,*|on a call.", { y: t + h0 * R(.51, .54), size: 100, light: 1, at: [.75, .9, 1.0, 1.15, 1.6, 1.7, 1.8] }); say(2.75, 5.5, "Built around|*your* business.", { x: 105, w: 700, align: "left", y: c2 - 68, size: 64, light: 1 });
  [[t1, 65, y2, w2, hp, p1, 2.95], [t2, 65 + w2 + g, y2, w2, hr, p2, 3.6], [t3, 65, y2 + hp + g, w2, hr - hp - g, p3, 4.25]].forEach(([e, x, y, w, h, p, at0], i) => {
    Object.assign(e.style, { left: x + "px", top: y + "px", width: w + "px", height: h + "px" }); const fit = Math.min((w - 56) / p.w, (h - 118) / p.h); p.el.style.left = (w - p.w) / 2 + "px"; p.el.style.top = 92 + (i === 1 ? 0 : (h - 118 - p.h) / 2) + "px"; if (i === 1) { p.el.style.transformOrigin = "50% 0"; add(`<div class="abs" style="left:32px;right:32px;top:${92 + p.h * fit + 26}px;font-size:28px;font-weight:500;letter-spacing:-.02em;line-height:1.25;color:#5b5670">You choose the level,<br>action by action.</div>`, e); } if (i === 0) T(p.doc, "Not on a booking form").style.visibility = "hidden";
    set(p.el, { s: fit * .8, o: 0 }); to(p.el, at0 + .15, .15, { o: 1 }, "linear"); to(p.el, at0 + .15, .5, { s: fit }, "pop"); e.style.transformOrigin = i === 1 ? "50% 0" : i ? "50% 100%" : "0 50%"; set(e, { persp: 1800, o: 0, ry: i === 0 ? 95 : 0, rx: i === 0 ? 0 : i === 1 ? -95 : 95 }); to(e, at0, .06, { o: 1 }, "linear"); to(e, at0, .7, { ry: 0, rx: 0 }, "expo"); to(e, 5.5 + i * .05, .35, { o: 0, s: .7 }, "in"); during(e, at0 - .02, 6.1);
  });
});

/* ---------- 10 · 53–60 s: the ask, with the team circling it ---------- */
scene(53, () => {
  to(ink, -.2, .85, FULL, "inOut"); const l = 128, r = W - 128, t = R(340, 118), b = R(1420, 1232), rad = 150, w = r - l, h = b - t, d = `M${l + rad},${t}H${r - rad}A${rad},${rad} 0 0 1 ${r},${t + rad}V${b - rad}A${rad},${rad} 0 0 1 ${r - rad},${b}H${l + rad}A${rad},${rad} 0 0 1 ${l},${b - rad}V${t + rad}A${rad},${rad} 0 0 1 ${l + rad},${t}Z`; void w; void h;
  const sv = add(`<svg class="abs" style="left:0;top:0" width="${W}" height="${H}" fill="none"><path d="${d}" stroke="rgba(255,255,255,.3)" stroke-width="3"/></svg>`, mid1), path = $("path", sv), len = path.getTotalLength(); path.style.strokeDasharray = len; hook((n) => { sv.style.visibility = n > .4 ? "visible" : "hidden"; if (n > .3) path.style.strokeDashoffset = len * (1 - Ez.soft(clamp((n - .5) / 1.3))); });
  ["sales", "dispatch", "recruiter", "customer-care", "quality", "retention", "marketing", "prospector"].forEach((a, i) => { const e = add(`<img class="face abs" src="${av(a)}" style="left:-54px;top:-54px;width:108px;height:108px">`, mid1); hook((n) => { const k = Ez.pop(clamp((n - .8 - i * .08) / .5)); e.style.visibility = n > .8 + i * .08 ? "visible" : "hidden"; if (n < .7) return; const p = path.getPointAtLength((((i / 8 + n * .026) % 1) + 1) % 1 * len); e.style.transform = `translate(${p.x.toFixed(2)}px,${p.y.toFixed(2)}px) scale(${Math.max(0, k).toFixed(4)})`; }); });
  const my = R(840, 675), L = lockup(words); set(L, { x: CX - WM * .8 / 2, y: my - 330, s: .8, o: 0 }); to(L, .4, .3, { o: 1 }, "linear"); L.style.zIndex = 2;
  say(.3, 9, "Stop being|the office.", { y: my - 190, size: 128, light: 1, step: .12 }); say(2.5, 9, "*Book_a_call.*", { y: my + 122, size: 88, light: 1 }); say(3.2, 9, "selestial.io", { y: my + 252, size: 48, light: 1 });
});
}
