/* What the Retention agent did for one client, told by the owner: a 57 s vertical reel. Times are seconds of the cut (words.js).
   The client and the number are his own account, so the picture says whose result it is. Everything else is the live app's and site's own
   screens, or a drawn example that says so. No price or discount appears: Retention never sets one (docs/retention/00-architecture.md). */
const DURATION = 57.2, O = { parent: over.el }, B = { parent: mid0 }, MIDDLE = { ...box(384, 400, 312, 700, 56), s: .6, x: 203, y: 250, drop: 0 };
Object.assign(REEL, { room: (t) => t < 8.45 || (t > 10.85 && t < 15.95) || (t > 22.2 && t < 33.3) || t > 41.95, me: (t) => t < 53.7, dark: (t) => (t > 3.72 && t < 7.3) || t > 22.75 && t < 32.75 });
violet($("#hue"), [[0, "phone"], [7, "hero", 1], [15, "phone", 1], [33, "hero", 1], [50, "phone", 1]], 0); dust($("#dust"), (t) => Math.max(clamp((t - 8.2) / .5) * (1 - clamp((t - 10.8) / .3)), clamp((t - 15.8) / .5) * (1 - clamp((t - 22) / .3)), clamp((t - 33.2) / .5) * (1 - clamp((t - 41.8) / .3)), clamp((t - 52.9) / .5)));
const quiet = block("site-retention", "Reconnects with the quiet ones", 1.98, { ...B, crop: 215 }), plan = piece("rplans", (d) => { let e = T(d, "Dana Whitfield"); while (!/12 Elm St/.test(e.textContent) || e.offsetWidth < 380) e = e.parentElement; return e; }, { w: 440, h: 1900, z: 1.98, r: 28, ...B });
window.FAST = [[0, .4], [3.5, 5.2], [7.1, 9.6], [10.7, 12], [14.1, 16.8], [18.6, 19.8], [22, 24.2], [26.7, 28.2], [28.8, 29.8], [32.5, 34], [35.7, 36.6], [36.7, 37.5], [37.9, 38.8], [40.7, 42.6], [45.4, 46.6], [48, 49.8], [50.6, 51.6], [52.4, 54.4]];
window.DURATION = DURATION;
window.ready = Promise.all([document.fonts.load("600 20px Geist"), document.fonts.load("500 20px Geist"), ...loading]).then(() => { scenes(); return Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); }).then(() => window.seek(0));

function scenes() {
captions(); set($("#alarm"), { o: 0 });
const go = (t, to_, dur = .8, ez = "glide") => to(me, t, dur, to_, ez), cutTo = (t, a, b, dur) => { to(me, t, .001, { ...FULL, drop: 0, ...a }, "linear"); to(me, t + .002, dur, b, "linear"); };
const up = (e, a, b, { from = 240, ez = "expo", out = "down" } = {}) => { set(e, { persp: 1600, o: 0, y: from, rx: -40, s: .84 }); to(e, a, .08, { o: 1 }, "linear"); to(e, a, .65, { y: 0, rx: 0, s: 1 }, ez); to(e, b, .32, { y: out === "down" ? 900 : -900 }, "in"); to(e, b + .34, .01, { o: 0 }, "linear"); };
const whose = (a, b, y = 1478) => { tag(a, b, y, "One client’s result. Yours will depend on your business.", 0); $$(".tag", over.el).at(-1).style.cssText += ";font-size:33px;color:#fff;text-shadow:0 2px 12px rgba(8,2,30,.85)"; };

/* ---------- 0–7.7 s: one client ---------- */
set(me, { ...FULL, ...at1, drop: 0 }); to(me, .01, 3.6, { s: 1.07, x: -36, y: -52 }, "linear");
say(-1, 3.38, "How one client added|*$70,000_a_year*", { y: 246, size: 104, step: 0 }); whose(.3, 3.4);
{ const e = add(`<div class="client"><img src="footage/maurisa.jpg" alt=""><div class="who"><div style="padding:0 10px"><b>Maurisa</b><span>Runs a cleaning business</span></div></div></div>`, mid0), t = word("maurisa") - .22, pic = $("img", e), who = $(".who", e);
  set(e, { persp: 1800, o: 0, y: 1500, rz: 7, s: .9 }); to(e, t, .06, { o: 1 }, "linear"); to(e, t, .75, { y: 0, rz: 0, s: 1 }, "expo"); to(e, 7.2, .34, { y: -1700, rz: -5 }, "in"); to(e, 7.56, .01, { o: 0 }, "linear");
  set(pic, { s: 1 }); to(pic, t, 3.8, { s: 1.07 }, "linear"); set(who, { o: 0, x: -500 }); to(who, t + .42, .06, { o: 1 }, "linear"); to(who, t + .42, .55, { x: 0 }, "expo");
  go(t - .1, { ...disc(846, 1186, 164), s: .52, x: 565, y: 800 }, .7, "expo"); const ring = add(`<div class="ring"></div>`, mid0); set(ring, { o: 0, s: .2 }); to(ring, t + .1, .05, { o: 1 }, "linear"); to(ring, t + .1, .5, { s: 1 }, "pop"); to(ring, 7.18, .2, { s: .2, o: 0 }, "in"); go(7.22, { ...FULL, s: 1, x: 0, y: 0 }, .5, "expo"); }
say(word("one") - .1, 7.15, "One of our *best_clients*", { y: 218, size: 94, dark: 1, parent: over.el, at: [word("one"), word("of"), word("our"), word("best")] });

/* ---------- 7.7–11 s: what it added ---------- */
set(ink, { ...disc(CX, 1000, 0), o: 1 }); to(ink, 7.74, .65, disc(CX, 960, 1240), "soft"); to(me, 8.42, .5, { y: 150 }, "soft"); to(me, 8.93, 1.85, { s: 1.02, x: -11, y: 140 }, "linear");
{ const t = word("$70000") - .05, v = document.createElement("i"), e = add(`<div class="say" style="left:0;width:${W}px;top:214px;text-align:center"><div style="font-size:252px;line-height:1;font-variant-numeric:tabular-nums"></div><div style="font-size:62px;font-weight:500;letter-spacing:-.04em">added in annual recurring revenue</div></div>`, mid0); set(v, { n: 0 }); to(v, t, 1.25, { n: 70000 }, "soft"); hook((n) => { if (n > 7.5 && n < 11.5) e.firstElementChild.textContent = "$" + (Math.round(val(v, "n", n) / 100) * 100).toLocaleString("en-US"); });
  set(e, { o: 0, y: 220, s: .7 }); to(e, t - .1, .1, { o: 1 }, "linear"); to(e, t - .1, .6, { y: 0, s: 1 }, "pop"); to(e, 10.75, .25, { o: 0, y: -240 }, "in");
  [["Every week", 0], ["Every 2 weeks", 1], ["Every month", 0], ["Every week", 1], ["Every 2 weeks", 0], ["Every week", 1]].forEach(([w, R], i) => { const q = add(`<div class="li" style="${R ? "right" : "left"}:26px;top:${600 + (i >> 1) * 128 + R * 44}px;height:100px;padding:0 26px 0 16px;gap:14px;font-size:38px"><em style="width:64px;height:64px;font-size:34px;background:#5a2fdc;color:#fff">${icon("calendar-blank")}</em>${w}</div>`, mid0); set(q, { o: 0, x: R ? 460 : -460 }); to(q, t + .25 + i * .13, .06, { o: 1 }, "linear"); to(q, t + .25 + i * .13, .6, { x: 0 }, "expo"); to(q, 10.7 + i * .02, .25, { x: R ? 460 : -460 }, "in"); to(q, 11.05, .01, { o: 0 }, "linear"); });
  whose(8.7, 10.7); }

/* ---------- 11–15.4 s: the agent ---------- */
to(ink, 10.95, .001, { o: 0 }, "linear"); cutTo(10.95, at1, { s: 1.09, x: -45, y: -66 }, 4.4); say(word("simply") - .02, 13.2, "Just by having|an *AI_agent*", { y: 236, size: 124, at: [word("simply"), word("by"), word("having"), word("an"), word("ai")] });
{ const one = word("retention"), w = add(`<div class="say" style="left:0;width:${W}px;top:262px;text-align:center;font-size:214px;line-height:1">Retention</div>`, mid0); set(w, { o: 0, y: 420, s: .9 }); to(w, one - .1, .1, { o: 1 }, "linear"); to(w, one - .1, .65, { y: 0, s: 1 }, "expo"); to(w, 15.35, .28, { y: -520 }, "in"); to(w, 15.66, .01, { o: 0 }, "linear");
  const c = add(`<div class="who" style="top:1096px"><img src="${av("retention")}"><div><b>Retention agent</b><span>Brings past clients back</span></div></div>`, over.el); c.style.left = CX - c.offsetWidth / 2 + "px"; up(c, one + .08, 15.3); }

/* ---------- 15.4–22.3 s: writing to people who already know you ---------- */
to(ink, 15.36, .001, { ...disc(CX, 1000, 0), o: 1 }, "linear"); go(15.34, { ...FULL, s: 1, x: 0, y: 0 }, .55, "expo"); to(ink, 15.37, .6, disc(CX, 960, 1240), "soft"); to(me, 15.92, .5, { y: 262 }, "soft"); to(me, 16.43, 5.6, { s: 1.03, x: -16, y: 246 }, "linear");
const top1 = (a, b, words) => { const j = add(`<div class="job"><img src="${av("retention")}">${words}</div>`, over.el); set(j, { o: 0, y: 40, s: .7 }); to(j, a, .06, { o: 1 }, "linear"); to(j, a, .45, { y: 0, s: 1 }, "pop"); to(j, b, .16, { o: 0, y: -40 }, "in"); }, sample = (a, b) => { tag(a, b, 1470, "Example, with made-up names", 0); $$(".tag", over.el).at(-1).style.cssText += ";font-size:32px;color:#fff;text-shadow:0 2px 12px rgba(8,2,30,.8)"; };
top1(15.95, 18.6, "Reaches out for you"); show(quiet, CX, 548, 16.1, 18.65, { to: "left" }); sample(16.2, 22.0);
top1(18.75, 22.05, "People who know your work"); [["J", "Joy", "14 cleans", "#ff9f7a"], ["E", "Erin", "22 cleans", "#7ab8ff"], ["S", "Sam", "9 cleans", "#5fce9c"]].forEach(([l, n, v, c], i) => { const e = add(`<div class="li" style="left:130px;top:${322 + i * 152}px;width:820px;height:134px;font-size:46px"><i class="ini" style="width:88px;height:88px;font-size:40px;background:${c}">${l}</i>${n}<span class="seen">${v}</span><em style="background:#5a2fdc;color:#fff">${icon("envelope-simple")}</em></div>`, mid0), t = word("people") - .1 + i * .3; set(e, { o: 0, x: 1000 }); to(e, t, .06, { o: 1 }, "linear"); to(e, t, .6, { x: 0 }, "expo"); pop($("em", e), word("worked", 1) + i * .28, .45, .2); to(e, 22.0 + i * .04, .3, { x: -1100 }, "in"); to(e, 22.45, .01, { o: 0 }, "linear"); });

/* ---------- 22.3–29 s: him between the two agents ---------- */
to(ink, 22.05, .3, { o: 0 }, "linear"); to(me, 22.1, .001, { s: 1, x: 0, y: 0 }, "linear"); go(22.15, MIDDLE);
{ const third = (who, name, sub, l, hue) => add(`<div class="third" style="left:${l}px;background:${hue}"><img src="${av(who)}"><b>${name}</b><span>${sub}</span></div>`, over.el), a = third("retention", "Retention", "Past clients", 48, "linear-gradient(160deg,#ffd9ee,#f59ad0)"), b = third("sales", "Sales", "New inquiries", 720, "linear-gradient(160deg,#ddd0ff,#a583ff)");
  show(a, 0, 0, word("this") - .1, 28.85, { from: "left", to: "left" }); show(b, 0, 0, word("sales") - .15, 28.85, { from: "right", to: "right" });
  say(word("hand") - .1, 28.75, "Hand in *hand*", { y: 236, size: 130, dark: 1, parent: over.el, at: [word("hand"), word("in", 1), word("hand", 1)] });
  const bub = (words, l, w, t, hue) => { const e = add(`<div class="msg2" style="left:${l}px;top:1140px;width:${w}px;background:${hue}">${words}</div>`, over.el); set(e, { o: 0, y: 90, s: .6 }); to(e, t, .06, { o: 1 }, "linear"); to(e, t, .5, { y: 0, s: 1 }, "pop"); to(e, 28.8, .25, { o: 0, y: 60 }, "in"); };
  bub("Your Friday spot is open", 48, 470, word("works"), "#8f1f63"); bub("How much for a 3 bed?", 562, 470, word("jobs") - .1, "#5a2fdc"); tag(23.2, 28.7, 1316, "Example messages"); }

/* ---------- 29–32.8 s: how long it has been ---------- */
go(28.95, RIGHT);
{ say(word("calculates") - .1, 32.55, "It keeps *count*", { y: 256, size: 126, dark: 1, parent: over.el }); const c = add(`<div class="cal"><u>Last clean, Joy</u><b>0</b><span>days ago</span><div>${"<i></i>".repeat(21)}</div></div>`, over.el), v = document.createElement("i"); set(v, { n: 0 }); to(v, word("how") - .05, 2.0, { n: 94 }, "soft"); hook((t) => { if (t < 28.5 || t > 33.2) return; const n = val(v, "n", t); $("b", c).textContent = Math.round(n); $$("div i", c).forEach((e, i) => e.classList.toggle("on", i < n / 94 * 21)); });
  set(c, { persp: 1800, o: 0, x: -560, s: .9 }); to(c, 29.25, .06, { o: 1 }, "linear"); to(c, 29.25, .65, { x: 0, s: 1 }, "expo"); to(c, 32.55, .32, { x: -700 }, "in"); to(c, 32.95, .01, { o: 0 }, "linear"); tag(29.8, 32.5, 1240, "An example"); }

/* ---------- 32.8–42.2 s: what it writes ---------- */
to(ink, 32.72, .001, { ...disc(CX, 1000, 0), o: 1 }, "linear"); go(32.7, { ...FULL, s: 1, x: 0, y: 0 }, .6, "expo"); to(ink, 32.76, .6, disc(CX, 960, 1240), "soft"); to(me, 33.34, .5, { y: 262 }, "soft"); to(me, 33.85, 7.9, { s: 1.04, x: -22, y: 244 }, "linear");
{ const T0 = [33.3, word("text") - .1, word("emails") - .1, word("specific", 1) - .1, word("reoccurring") - .2], bar = add(`<div class="tabs">${["Draft", "Text", "Email", "Offer", "Plan"].map((x) => `<i>${x}</i>`).join("")}</div>`, over.el); set(bar, { o: 0, y: -60 }); to(bar, 33.3, .1, { o: 1 }, "linear"); to(bar, 33.3, .5, { y: 0 }, "expo"); to(bar, 41.75, .25, { o: 0, y: -60 }, "in"); hook((t) => { if (t < 33 || t > 42.2) return; const k = T0.filter((x) => t >= x).length - 1; $$("i", bar).forEach((e, i) => e.classList.toggle("on", i === k)); });
  const c = (i, html, h) => { const e = add(`<div class="draft" style="top:${320}px;height:${h}px">${html}</div>`, mid0); show(e, 0, 0, T0[i] + .02, T0[i + 1] - .1, { from: i ? (i % 2 ? "right" : "left") : "down", to: i % 2 ? "right" : "left" }); return e; }, line1 = "Hi Joy! We’d love to have you back. Your old Friday spot is open.";
  const d = c(0, `<u>To Joy, from your company</u><p></p>`, 400), p = $("p", d); hook((t) => { if (t < 33 || t > 36.6) return; const n = Math.round(clamp((t - word("drafting") + .1) / 1.9) * line1.length); if (p.dataset.n !== String(n)) { p.dataset.n = n; p.innerHTML = line1.slice(0, n) + '<s></s>'; } });
  c(1, `<u>Text message</u><div class="out">${line1}</div>`, 400);
  c(2, `<u>Email</u><h4>Your old Friday spot is open</h4><p style="font-size:42px;margin-top:14px">Hi Joy,<br>it’s been a while. We’d love to have you back on Fridays.</p>`, 440);
  c(3, `<u>The offer you set</u><h4>Your old Friday spot</h4><div class="yes"><em>${icon("hand-palm")}</em>Waits for your yes</div>`, 400);
  show(plan, CX, 520, T0[4] + .02, 41.8, { from: "left", to: "up" }); sample(33.6, 41.7); }

/* ---------- 42.2–52.8 s: get one ---------- */
to(ink, 41.95, .3, { o: 0 }, "linear"); to(me, 41.95, .001, { ...FULL, ...at2 }, "linear"); to(me, 41.96, 4.4, { s: 1.17, x: -84, y: -122 }, "linear"); say(word("invest") - .1, 45.35, "Want one|*like_this?*", { y: 222, size: 122, at: [word("invest"), word("something"), word("like", 0) - .1] }); say(word("get", 1) - .1, 46.75, "Get it *built.*", { y: 262, size: 156 });
cutTo(46.42, at1, { s: 1.08, x: -40, y: -58 }, 6.2); say(word("use") + .1, 47.95, "Build your own", { y: 262, size: 130 }); say(word("tap") - .12, 52.55, "Or tap the|*link_in_bio*", { y: 222, size: 128, at: [word("tap") - .1, word("tap"), word("tap") + .1, word("link") - .1] });
{ const c = add(`<div class="who" style="top:1096px"><img src="${av("retention")}"><div><b>Retention agent</b><span>Included in Selestial Operate</span></div></div>`, over.el); c.style.left = CX - c.offsetWidth / 2 + "px"; up(c, word("access") - .15, 52.5); }

/* ---------- the card at the end ---------- */
to(ink, 52.72, .001, { ...disc(CX, 960, 0), o: 1 }, "linear"); to(ink, 52.74, .6, disc(CX, 960, 1240), "soft"); to(me, 53.22, .42, { drop: 1500 }, "in");
{ const L = lockup(over.el), z = 1.7; set(L, { x: CX - WM * z / 2, y: 980, s: z, o: 0 }); to(L, 53.35, .15, { o: 1 }, "linear"); to(L, 53.35, .8, { y: 720 }, "expo"); say(53.7, 99, "Meet *Retention*", { y: 990, size: 104, parent: over.el }); say(54.1, 99, "Link in bio", { y: 1144, size: 56, parent: over.el }); }
}
