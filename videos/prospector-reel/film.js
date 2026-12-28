/* Prospector, explained by the owner: a 69 s vertical reel. 1080x1920, times in seconds of the cut (words.js has every word's).
   The screens, the map and the drawn buildings are the live product's (capture/). Prospector finds businesses inside
   the service area, writes from the company's own mailbox after the owner approves the first email, and hands replies to Sales. The two scenes
   about new buildings and people already looking are drawn, not screens, and say "Coming soon": the product does not do them yet. */
const DURATION = 69;
const O = { parent: over.el }, M = { parent: mid0 }, BUBBLE = box(405, 1068, 270, 270, 135), small = { s: .47, x: 300, y: 850 };
Object.assign(REEL, { room: (t) => t < 10 || (t > 14.3 && t < 45.64) || (t > 50.7 && t < 59.8), me: (t) => t < 59.8, dark: (t) => t > 32.95 && t < 44.84 });
violet($("#hue"), [[0, "phone"], [44, "hero", 1], [51.5, "phone", 1]], 8); dust($("#dust"), (t) => Math.max(clamp((t - 9) / .6) * (1 - clamp((t - 14) / .4)), clamp((t - 45.04) / .6) * (1 - clamp((t - 50.6) / .2)), clamp((t - 59.2) / .6)));
const tile = (go) => piece("home", (d) => T(d, go, "section"), { w: 440, h: 1900, z: 1.95, r: 28, ...M }), tiles = ["Start calling", "See the route", "See who wrote back"].map(tile);
const map = piece("map-2", (d) => { let e = $$("*", d).find((x) => x.textContent.trim() === "Cedar Dental" && x.offsetWidth < 160 && x.offsetWidth > 60); return e.closest(".overflow-hidden"); }, { w: 440, h: 6000, z: 2.1, r: 30, crop: 296, ...O });
const found = piece("map-2", (d) => T(d, "Shows where it found it", "li"), { w: 440, h: 6000, z: 2.08, r: 28, ...O }), pace = piece("compose", (d) => $$("ul", d).find((u) => /a day/.test(u.textContent)), { w: 440, h: 1900, z: 1.86, r: 22, ...O });
const write1 = appWindow(["compose"], 440, 1900, over.el, { fx: 220, fy: 278, z: 1.95, ax: CX, ay: 640 }, { cx: 0, cy: 66, cw: 440, ch: 412 });
const hero = piece("replies", (d) => T(d, "3 people wrote back", "section"), { w: 440, h: 1900, z: 1.86, r: 28, ...O }), rows = piece("replies", (d) => { let e = T(d, "“Can you come Thursday"); while (!/Not right now/.test(e.textContent)) e = e.parentElement; while (e.offsetWidth < 410) e = e.parentElement; return e; }, { w: 440, h: 1900, z: 1.86, r: 28, ...O });
const agent = (who, y, name, sub, extra = "") => { const e = add(`<div class="who" style="top:${y}px"><img src="${av(who)}"><div><b>${name}</b>${sub}</div>${extra}</div>`, over.el); e.style.left = CX - e.offsetWidth / 2 + "px"; return e; };

window.FAST = [[2.8, 3.8], [4.2, 5.4], [7.5, 9.8], [10.3, 15.4], [19.3, 20.2], [26.2, 26.9], [27.6, 29.2], [31.1, 33.6], [36.6, 38.8], [40.9, 42.6], [44.5, 45.8], [47.8, 52], [53, 54.6], [57.3, 57.9], [58.9, 59.9], [60.2, 60.7], [61.2, 61.8], [62.8, 64], [66.4, 67.4]];
window.DURATION = DURATION;
window.ready = Promise.all([document.fonts.load("600 20px Geist"), document.fonts.load("500 20px Geist"), ...loading]).then(() => { scenes(); return Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); }).then(() => window.seek(0));
/** Mail leaving from behind him, from a to b seconds. */
function mail(a, b, n, seed = 0) { for (let i = 0; i < n; i++) { const t = a + (b - a) * i / n, side = i % 2 ? 1 : -1, k = ((i + seed) * 37) % 100 / 100, e = add(`<div class="env" style="left:${CX - 66}px;top:880px">${icon("envelope-simple")}</div>`, mid0); set(e, { o: 0, x: 0, y: 0, s: .4, r: 0 }); to(e, t, .06, { o: 1 }, "linear"); to(e, t, 1.25, { x: side * (250 + 380 * k), r: side * (14 + 40 * k), s: 1 }, "out"); to(e, t, 1.25, { y: -760 - 420 * (1 - k) }, "soft"); to(e, t + 1.05, .2, { o: 0 }, "linear"); } }

function scenes() {
captions(); set($("#alarm"), { o: 0 });
for (const [p, a, b] of [[map, 14, 20], [found, 32, 38]]) hook((t) => { if (t < a || t > b) return; const f = $("iframe", p.el), r = p.node.getBoundingClientRect(), k = -r.left + "px" + -r.top; if (f.dataset.k !== k) { f.dataset.k = k; f.style.left = -r.left + "px"; f.style.top = -r.top + "px"; } }); // the page can settle late, when its fonts arrive

/* ---------- 0–4.2 s: who this is for ---------- */
set(me, { ...FULL, ...at1, drop: 0 }); to(me, .01, 4.1, { s: 1.07, x: -36, y: -52 }, "linear");
say(-1, 3.95, "How to land|*commercial_accounts.*", { y: 262, size: 104, step: 0 });
[["office", 24, 470], ["dental", 150, 300], ["law", 846, 330], ["hotel", 700, 420], ["shop", 0, 240], ["warehouse", 872, 220]].forEach(([n, x, h], i) => { const e = add(`<img class="bd" src="art/${n}.svg" style="left:${x}px;bottom:${H - 1080}px;height:${h}px">`, mid0), t = 2.75 + i * .1; set(e, { o: 0, y: 420, s: .7 }); to(e, t, .06, { o: 1 }, "linear"); to(e, t, .7, { y: 0, s: 1 }, "pop"); to(e, 4.1 + i * .02, .3, { y: 700 }, "in"); to(e, 4.45, .01, { o: 0 }, "linear"); });

/* ---------- 4.2–11.8 s: of the ways to reach them, email ---------- */
to(me, 4.22, .001, at2, "linear"); to(me, 4.23, 3.2, { s: 1.16, x: -78, y: -112 }, "linear"); to(me, 7.5, .7, { s: 1.0, x: 0, y: 0 }, "expo"); to(me, 9.42, .6, { y: 112 }, "soft"); to(me, 10.03, 4.4, { s: 1.03, x: -16, y: 100 }, "linear");
{
  const inv = word("invest"), k = .56, [ca, vi, em] = tiles; at(em, CX, 392); at(ca, 262, 400); at(vi, 818, 400);
  [[em, 4.6, 0, -40], [ca, 4.95, -7, 0], [vi, 5.3, 7, 0]].forEach(([p, t, r, y]) => { set(p.el, { o: 0, y: 520, x: 0, s: k * .8, r: r * 3 }); to(p.el, t, .08, { o: 1 }, "linear"); to(p.el, t, .75, { y, s: k, r }, "expo"); });
  to(em.el, inv - .1, .7, { s: .9, y: 62, r: 0 }, "expo"); to(ca.el, inv - .1, .45, { x: -700, r: -20 }, "in"); to(vi.el, inv - .1, .45, { x: 700, r: 20 }, "in"); to(em.el, 9.3, .4, { y: -800 }, "in"); tiles.forEach((p) => during(p.el, 4.5, 9.8)); tag(5.2, 9.2, 204, "Example company, sample data", 0, mid0);
  set(ink, { ...disc(CX, 1150, 0), o: 1 }); to(ink, word("simple") - .15, .8, disc(CX, 1150, 1400), "soft");
  mail(word("outreach") - .1, 11.7, 14); say(9.6, 11.5, "AI email|*outreach*", { y: 232, size: 190, at: [9.62, word("email"), word("outreach")] });
}
/* ---------- 11.8–19.4 s: a system that reads the map ---------- */
say(11.85, 14.0, "Not just|*emails.*", { y: 232, size: 190, at: [11.85, 11.98, word("email", 1)] });
to(me, 14.3, .8, { ...LOWER, ...half }, "glide"); to(ink, 14.3, .8, LOWER, "glide"); to(ink, 14.95, .3, { o: 0 }, "linear");
{
  at(map, CX, 552); set(map.el, { persp: 1900, o: 0, y: 220, rx: 48, s: .8, x: 0 }); to(map.el, 14.75, .1, { o: 1 }, "linear"); to(map.el, 14.75, .95, { y: 0, rx: 0, s: 1 }, "expo"); to(map.el, 19.3, .45, { y: -900, r: -5 }, "in"); during(map.el, 14.7, 19.9);
  const pin = $$("*", map.node).filter((e) => { const s = getComputedStyle(e); return s.position === "absolute" && e.querySelector("svg") && e.offsetWidth < 130 && e.offsetWidth > 30 && !e.parentElement.closest("[data-pin]") && (e.dataset.pin = 1); }), at0 = [word("gathers"), word("intelligence"), word("buildings")];
  window.PINS = pin.length; pin.forEach((e, i) => { const w = add0(e); set(w, { o: 0, y: -90, s: .4 }); const t = at0[Math.min(i, 2)] + Math.max(0, i - 2) * .2; to(w, t, .06, { o: 1 }, "linear"); to(w, t, .5, { y: 0, s: 1 }, "pop"); });
  const ar = word("specific"), ring = add(`<i class="abs" style="left:${CX - 385}px;top:290px;width:770px;height:500px;border-radius:50%;border:8px dashed #5a2fdc;background:rgba(104,56,239,.1);z-index:22"></i>`, over.el); set(ring, { o: 0, s: .3, r: -30 }); to(ring, ar - .2, .1, { o: 1 }, "linear"); to(ring, ar - .2, .8, { s: 1, r: 0 }, "expo"); to(ring, 19.2, .2, { o: 0 }, "linear");
  tag(15.1, 19.2, 204, "Example, with made-up names");
}
/** Wraps a moving copy of the pin's place, so its own centring transform stays. */
function add0(e) { const s = e.ownerDocument.createElement("div"); s.style.cssText = "display:contents"; const k = [...e.children]; if (k.length === 1) return k[0]; const w = e.ownerDocument.createElement("div"); e.append(w); k.forEach((c) => w.append(c)); w.className = "flex flex-col items-center"; return w; }

/* ---------- 19.4–27.7 s: no reason not to ---------- */
to(me, 19.35, .8, { ...FULL, ...at1 }, "glide"); to(me, 20.2, 7.3, { s: 1.09, x: -44, y: -66 }, "linear");
say(word("ai", 1), 24.35, "AI is open to|*everyone.*", { y: 262, size: 110, at: [word("ai", 1), word("being"), word("so"), word("abundant"), word("everyone")] });
say(word("no"), 27.4, "No reason|*not_to.*", { y: 226, size: 138, at: [word("no"), word("reason"), word("don't")] });
{ const t = word("consistently"); at(pace, CX, 1190); set(pace.el, { persp: 1600, o: 0, y: 240, rx: -50, s: .8 }); to(pace.el, t, .1, { o: 1 }, "linear"); to(pace.el, t, .7, { y: 0, rx: 0, s: 1 }, "expo"); to(pace.el, 27.6, .3, { y: 500, o: 0 }, "in"); during(pace.el, t - .1, 28); $$("li", pace.node).forEach((e, i) => pop(e, t + .1 + i * .16, .45, .6)); }

/* ---------- 27.7–32.3 s: the team, then the one ---------- */
to(me, 27.7, .001, at2, "linear"); to(me, 27.71, 4.5, { s: 1.17, x: -84, y: -122 }, "linear");
{
  const all = ["sales", "dispatch", "recruiter", "prospector", "customer-care", "quality", "retention", "marketing"], t0 = word("agents") - .1, one = word("prospector");
  all.forEach((a, i) => { const A = Math.PI * (1.0 + i / 7), e = add(`<img src="${av(a)}" style="position:absolute;left:${CX - 72 + Math.cos(A) * 440}px;top:${650 - 72 + Math.sin(A) * 380}px;width:144px;height:144px;border-radius:50%;box-shadow:0 0 0 6px #fff,0 26px 44px -14px rgba(12,2,60,.7)">`, mid0); set(e, { o: 0, s: .2, y: 200, x: 0 }); to(e, t0 + i * .08, .06, { o: 1 }, "linear"); to(e, t0 + i * .08, .6, { s: 1, y: 0 }, "pop"); if (a === "prospector") { to(e, one - .75, .4, { s: 1.35 }, "pop"); to(e, one - .15, .3, { y: 300, s: .4, o: 0 }, "in"); } else to(e, one - .75 + i * .02, .35, { o: 0, s: .3, y: -160 }, "in"); });
  const w = add(`<div class="say" style="left:0;width:${W}px;top:246px;text-align:center;font-size:192px;line-height:1">Prospector</div>`, mid0); set(w, { o: 0, y: 420, s: .9 }); to(w, one - .1, .1, { o: 1 }, "linear"); to(w, one - .1, .7, { y: 0, s: 1 }, "expo"); to(w, 32.2, .3, { y: -500 }, "in"); to(w, 32.55, .01, { o: 0 }, "linear");
  const c = agent("prospector", 1096, "Prospector agent", "<span>Finds commercial accounts</span>"); set(c, { persp: 1600, o: 0, y: 260, rx: -50, s: .8 }); to(c, one + .1, .1, { o: 1 }, "linear"); to(c, one + .1, .6, { y: 0, rx: 0, s: 1 }, "expo"); to(c, 32.2, .3, { y: 500, o: 0 }, "in");
}

/* ---------- 32.3–40.5 s: what it finds, and what it writes ---------- */
to(me, 32.25, .8, { ...BUBBLE, ...small }, "glide");
{
  tag(33, 36.7, 180, "Example company, sample data");
  at(found, CX, 640); set(found.el, { persp: 1900, o: 0, y: 260, rx: 40, s: .85, x: 0 }); to(found.el, 32.75, .1, { o: 1 }, "linear"); to(found.el, 32.75, .85, { y: 0, rx: 0, s: 1 }, "expo"); $$("li", found.node).forEach((e, i) => enter(e, [word("gathers", 1), word("intelligence", 1), word("buildings", 1)][i] - .1, { y: 50, dur: .6 })); to(found.el, 36.62, .4, { x: -950, r: -8 }, "in"); during(found.el, 32.7, 37.3);
  during(write1.plane, 41.19, 45.19); write1.cam.go(40.74, .01, { ax: 1700, ry: -30 }, "linear"); write1.cam.go(41.21, .7, { ax: CX, ry: 0 }, "expo"); const s = word("sends"); write1.cam.go(s + .1, .75, { fy: 278 + 412 }, "inOut"); write1.crop(s + .1, .75, { cy: 478 }, "inOut"); write1.cam.go(44.59, .45, { ay: -900 }, "in");
  const d = write1.doc("compose"), b = $$("*", d).filter((e) => /^(Hi Avery|I'm getting in touch|Would it help)/.test(e.textContent.trim()) && !e.children.length); if (b.length) b.forEach((e, i) => write(e, s + .55 + i * .5, .5)); const cta = T(d, "Schedule a walkthrough"), cb = cta.closest("a,span,div,p"); set(cb, { s: 1 }); to(cb, word("behalf") - .25, .12, { s: 1.05 }, "out"); to(cb, word("behalf") - .13, .4, { s: 1 }, "pop");
}

/* ---------- 36.7–41.1 s: buildings on their way up (drawn: coming soon) ---------- */
/** "Coming soon", for what the product does not do yet. */
function soon(a, b, y, parent = over.el) { const e = add(`<div class="soon" style="top:${y}px">Coming soon to Prospector</div>`, parent); set(e, { o: 0, y: -30, s: .8 }); to(e, a, .1, { o: 1 }, "linear"); to(e, a, .5, { y: 0, s: 1 }, "pop"); to(e, b, .25, { o: 0, y: -40 }, "in"); }
{
  const a = 36.86, z = 41.05, site = add(`<div class="up" style="left:0;top:0;width:${W}px;height:${H}px"></div>`, over.el), G = 1016, floors = 6, t0 = word("new") - .1, t1 = word("up", 1) + .3;
  set(site, { o: 0, y: 160, x: 0 }); to(site, a, .1, { o: 1 }, "linear"); to(site, a, .7, { y: 0 }, "expo"); to(site, z, .4, { x: -1150 }, "in"); during(site, a - .05, z + .5);
  site.innerHTML = `<svg style="position:absolute;left:0;top:0" width="${W}" height="${H}" fill="none"><rect x="70" y="${G - 6}" width="940" height="12" rx="6" fill="#cfc4f2"/>
    <g stroke="#f0a020" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"><path d="M806 ${G - 8}V330M862 ${G - 8}V330M806 ${G - 20}l56-70-56-70 56-70-56-70 56-70-56-70 56-70-56-70 56-70"/><path d="M300 330H980M300 330l534-62 146 62M834 268v62"/></g><rect x="908" y="330" width="66" height="74" rx="10" fill="#1d1533"/><rect x="796" y="338" width="76" height="62" rx="12" fill="#ffc857"/>
    <g id="hoist"><path d="M0 334V470" stroke="#1d1533" stroke-width="6"/><rect x="-92" y="470" width="184" height="30" rx="8" fill="#8b63fb"/><path d="M0 440L-80 470M0 440L80 470" stroke="#1d1533" stroke-width="5"/></g></svg>
    <img src="art/office.svg" style="position:absolute;left:250px;bottom:${H - G}px;height:600px;opacity:.16"><img id="rise" src="art/office.svg" style="position:absolute;left:250px;bottom:${H - G}px;height:600px">
    <img src="art/shop.svg" style="position:absolute;left:84px;bottom:${H - G}px;height:190px">`;
  const rise = $("#rise", site), hoist = $("#hoist", site); hook((t) => { if (t < a - .1 || t > z + .5) return; const p = clamp((t - t0) / (t1 - t0)) * floors, n = Math.floor(p), f = Ez.out(clamp((p - n) * 1.6)), k = Math.min(1, .2 + .8 * (n + f) / floors); rise.style.clipPath = `inset(${(100 - 100 * k).toFixed(2)}% -10% -10% -10%)`; hoist.setAttribute("transform", `translate(${(620 - 175 * (n >= floors ? 0 : .5 + .5 * Math.sin((p - .25) * 2 * Math.PI))).toFixed(1)} ${n >= floors ? 0 : (30 * Math.sin(p * 2 * Math.PI)).toFixed(1)})`); hoist.style.opacity = clamp((t1 + .5 - t) / .3); });
  const l = add(`<div class="lab" style="left:396px;top:560px;background:linear-gradient(140deg,#7b4dff,#4a22c4);color:#fff;gap:14px"><span style="font-size:46px;display:flex">${icon("check")}</span>May need cleaning</div>`, site); set(l, { o: 0, s: .4, y: 60 }); to(l, word("cleaning", 3) - .25, .06, { o: 1 }, "linear"); to(l, word("cleaning", 3) - .25, .55, { s: 1, y: 0 }, "pop");
  soon(a + .25, z - .05, 178);
}

/* ---------- 44.8–50.7 s: how many a day ---------- */
to(ink, 44.44, .01, { ...disc(CX, 1226, 0), o: 1 }, "linear"); to(ink, 44.64, .8, disc(CX, 1226, 1500), "soft"); to(me, 44.69, .75, { ...FULL, s: 1.0, x: 0, y: 0 }, "expo"); to(me, 45.45, .7, { y: 150 }, "soft"); to(me, 46.16, 4.6, { s: 1.03, x: -16, y: 134 }, "linear");
{
  const a = word("24"), z = word("100"), n = add(`<div class="say" style="left:0;width:${W}px;top:216px;text-align:center"><div style="font-size:300px;line-height:.98"></div><div style="font-size:56px;font-weight:500;letter-spacing:-.035em">emails in a day</div></div>`, mid0), v = document.createElement("i"); set(v, { n: 24 }); to(v, word("depending") + .2, 1.0, { n: 40 }, "soft"); to(v, word("24", 1) + .1, z - word("24", 1) + .1, { n: 100 }, "soft"); set(n, { o: 0, y: 200, s: .7 }); to(n, a - .1, .1, { o: 1 }, "linear"); to(n, a - .1, .6, { y: 0, s: 1 }, "pop"); to(n, z + .1, .12, { s: 1.08 }, "out"); to(n, z + .22, .4, { s: 1 }, "pop"); to(n, 50.52, .25, { o: 0, y: -200 }, "in");
  const c = agent("prospector", 1140, "You set the pace", `<div class="lim"><i></i><u></u></div>`), [bar, kn] = $(".lim", c).children; set(c, { persp: 1600, o: 0, y: 260, rx: -50, s: .8 }); to(c, word("depending") - .1, .1, { o: 1 }, "linear"); to(c, word("depending") - .1, .7, { y: 0, rx: 0, s: 1 }, "expo"); to(c, 50.49, .3, { y: 500, o: 0 }, "in");
  hook((t) => { if (t < 44 || t > 51.2) return; const k = val(v, "n", t); n.firstElementChild.textContent = Math.round(k); const p = 12 + 82 * (k - 24) / 76; bar.style.width = p + "%"; kn.style.left = p + "%"; });
  mail(word("24", 1) - .2, 49.54, 20, 3); tag(a + .3, 50.44, 1470, "First emails and follow-ups together", 0); $$(".tag", over.el).at(-1).style.cssText += ";font-size:34px;color:#fff;text-shadow:0 2px 12px rgba(8,2,30,.8)";
}

/* ---------- 50.7–57.4 s: who is already looking (drawn: coming soon) ---------- */
to(me, 50.79, .001, { ...FULL, s: 1.0, x: 0, y: 0 }, "linear"); to(ink, 50.79, .001, { o: 0 }, "linear"); to(me, 50.8, 6.6, { s: 1.07, x: -36, y: -30 }, "linear");
{
  const z = 57.3, side = (n, x, h, label, lx, ly, t, from) => { const e = add(`<img class="bd" src="art/${n}.svg" style="left:${x}px;bottom:${H - 1090}px;height:${h}px">`, mid0), l = add(`<div class="lab" style="left:${lx}px;top:${ly}px">${label}</div>`, mid0); set(e, { o: 0, y: 460, s: .7 }); to(e, t, .06, { o: 1 }, "linear"); to(e, t, .7, { y: 0, s: 1 }, "pop"); set(l, { o: 0, s: .3, y: 60 }); to(l, t + .3, .06, { o: 1 }, "linear"); to(l, t + .3, .5, { s: 1, y: 0 }, "pop"); for (const q of [e, l]) { to(q, z, .3, { x: from * 600 }, "in"); to(q, z + .3, .01, { o: 0 }, "linear"); } };
  side("office", 14, 470, "New", 66, 520, word("new", 1) - .1, -1); side("hotel", 730, 470, "Existing", 800, 520, word("existing") - .1, 1);
  const q = "office cleaning near me", f = add(`<div class="find" style="top:300px"><svg viewBox="0 0 24 24" fill="none" stroke="#5a2fdc" stroke-width="2.6" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg><span></span></div>`, mid0), g = word("actively") - .15, span = f.lastElementChild; set(f, { persp: 1800, o: 0, y: -160, rx: 50, s: .85 }); to(f, g, .1, { o: 1 }, "linear"); to(f, g, .65, { y: 0, rx: 0, s: 1 }, "expo"); to(f, z, .3, { y: -500 }, "in"); to(f, z + .3, .01, { o: 0 }, "linear");
  hook((t) => { if (t < g - .1 || t > z + .4) return; const n = Math.round(clamp((t - g - .3) / 1.35) * q.length); if (span.dataset.n !== String(n)) { span.dataset.n = n; span.innerHTML = q.slice(0, n) + '<i style="display:inline-block;width:5px;height:56px;margin-left:5px;background:#5a2fdc;vertical-align:-10px"></i>'; } });
  soon(51.3, z - .05, 212, mid0);
}

/* ---------- 57.6–59 s: his ask ---------- */
to(me, 57.55, .001, { s: 1.12, x: -58, y: -84 }, "linear"); to(me, 57.56, 1.4, { s: 1.17, x: -84, y: -122 }, "linear"); say(word("invest", 1) - .1, 59.02, "Invest|*in_that.*", { y: 232, size: 146, at: [word("invest", 1), word("invest", 1) + .12] });

/* ---------- 59–66.6 s, added: how to start, and what comes back ---------- */
to(ink, 58.9, .01, { ...disc(CX, 960, 0), o: 1 }, "linear"); to(ink, 58.95, .65, disc(CX, 960, 1200), "soft"); to(me, 59.36, .42, { drop: 1500 }, "in");
say(59.3, 62.85, "Start *this_week*", { y: 330, size: 128, parent: over.el });
[["Pick one kind of building", "Dental offices, clinics or small offices", 59.7], ["Find who hires the cleaner", "Often the office or facilities manager", 60.6], ["Email, then follow up twice", "Ask for a short walkthrough", 61.5]].forEach(([b, s, t], i) => { const e = add(`<div class="stepc" style="top:${570 + i * 222}px"><em>${i + 1}</em><div><b>${b}</b><span>${s}</span></div></div>`, over.el); set(e, { persp: 1800, o: 0, y: 220, rx: 50, s: .9, x: 0 }); to(e, t, .08, { o: 1 }, "linear"); to(e, t, .65, { y: 0, rx: 0, s: 1 }, "expo"); to(e, 62.85 + i * .05, .4, { x: i % 2 ? 1100 : -1100 }, "in"); });
{
  tag(63.4, 66.4, 252, "Example company, sample data", 0); at(hero, CX, 596); at(rows, CX, 1166); set(hero.el, { persp: 1900, o: 0, y: 300, rx: 44, s: .85 }); to(hero.el, 63.05, .1, { o: 1 }, "linear"); to(hero.el, 63.05, .8, { y: 0, rx: 0, s: 1 }, "expo"); set(rows.el, { persp: 1900, o: 0, y: 300, rx: 30, s: .9 }); to(rows.el, 64.1, .1, { o: 1 }, "linear"); to(rows.el, 64.1, .8, { y: 0, rx: 0, s: 1 }, "expo"); for (const [p, i] of [[hero, 0], [rows, 1]]) { to(p.el, 66.35 + i * .05, .4, { y: i ? 1200 : -1100 }, "in"); during(p.el, 63, 66.95); }
  burst(CX, 760, 63.95, { n: 34, far: 480, parent: over.el });
}
/* ---------- the card at the end ---------- */
{ const L = lockup(over.el), z = 1.7; set(L, { x: CX - WM * z / 2, y: 900, s: z, o: 0 }); to(L, 66.75, .15, { o: 1 }, "linear"); to(L, 66.75, .8, { y: 720 }, "expo"); say(67.1, 90, "Meet *Prospector*", { y: 990, size: 100, parent: over.el }); say(67.4, 90, "Link in bio", { y: 1140, size: 56, parent: over.el }); }
}
