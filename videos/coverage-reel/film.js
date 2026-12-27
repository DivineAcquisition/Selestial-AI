/* How AI agents keep a cleaning business covered, told by the owner: an 86 s vertical reel. Times are seconds of the cut (words.js).
   Dispatch and Recruiter are shown on the live app's and site's own screens (../prospector-reel/capture/ has the way), with sample data. */
const DURATION = 86.4, O = { parent: over.el };
Object.assign(REEL, { room: (t) => t < 27.7 || (t > 38.3 && t < 77), me: (t) => t < 82.75, dark: (t) => (t > 14.55 && t < 27.3) || (t > 39.35 && t < 69.35) || (t > 72.85 && t < 76.5) });
violet($("#hue"), [[0, "phone"], [27, "hero", 1], [70, "phone", 1], [77, "hero", 1]], 8); dust($("#dust"), (t) => Math.max(clamp((t - 27.6) / .6) * (1 - clamp((t - 38.2) / .3)), clamp((t - 77) / .6)));
const cover = piece("dboard", (d) => T(d, "Five places to fill today", "section") ?? T(d, "Five places to fill today").parentElement, { w: 440, h: 1900, z: 2.1, r: 28, ...O }), jobs = piece("dboard", (d) => { let e = $$("body *", d).find((x) => x.offsetParent && x.textContent.trim() === "Okafor household"); while (!/Northshore/.test(e.textContent)) e = e.parentElement; return e; }, { w: 440, h: 1900, z: 2.1, r: 24, crop: 238, ...O });
const gap = block("site-dispatch", "Finds the gap early"), dana = piece("applicants", (d) => { let e = T(d, "Dana fits what"); while (!/See everything/.test(e.textContent)) e = e.parentElement; return e; }, { w: 440, h: 1900, z: 1.72, r: 28, crop: 442, ...O });
const inbox = block("site-recruiter", "Sorts your inbox by who fits"), ready = block("site-recruiter", "Gets them ready"), first = block("site-dispatch", "Asks the right cleaner first");
const GOLD = "linear-gradient(160deg,#ffe9b0,#ffc263)", MINT = "linear-gradient(160deg,#c9f7dd,#79ddb4)";
window.FAST = [[0, 1], [4.6, 5.6], [9.7, 11], [14.2, 15.4], [22, 24.6], [25.3, 28.6], [34.3, 36], [38.2, 39.9], [41.1, 42.2], [43.9, 45], [46.6, 48], [49.2, 50.2], [53.4, 54.6], [56.4, 57.6], [64.4, 65.4], [69.1, 71.6], [72.6, 73.8], [76.4, 78], [82, 83.6]];
window.DURATION = DURATION;
window.ready = Promise.all([document.fonts.load("600 20px Geist"), document.fonts.load("500 20px Geist"), ...loading]).then(() => { scenes(); return Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); }).then(() => window.seek(0));

function scenes() {
captions(); set($("#alarm"), { o: 0 });
const go = (t, to_, dur = .8, ez = "glide") => to(me, t, dur, to_, ez), cutTo = (t, a, b, dur) => { to(me, t, .001, { ...FULL, drop: 0, ...a }, "linear"); to(me, t + .002, dur, b, "linear"); };

/* ---------- 0–4.9 s: how much gets done ---------- */
set(me, { ...FULL, ...at1, drop: 0 }); to(me, .01, 4.8, { s: 1.08, x: -40, y: -58 }, "linear");
say(-1, 4.6, "AI agents running your|*cleaning_business.*", { y: 250, size: 98, step: 0 });
[["sales", "Quote sent to Erin", "Sales, 9:02 AM", "surprised"], ["dispatch", "Tomorrow’s 9 AM is covered", "Dispatch, 4:19 PM", "stuff"], ["recruiter", "Dana’s application is in", "Recruiter, 9:10 PM", "done"]].forEach(([a, b, s, w], i) => {
  const e = add(`<div class="note" style="top:1010px"><img src="${av(a)}"><div><b>${b}</b><span>${s}</span></div><em>${icon("check")}</em></div>`, over.el), t = word(w) - .05; set(e, { o: 0, y: 260, s: .8 }); to(e, t, .08, { o: 1 }, "linear"); to(e, t, .55, { y: 204, s: 1 }, "pop");
  for (let k = i + 1; k < 3; k++) to(e, word(["surprised", "stuff", "done"][k]) - .05, .45, k - i > 1 ? { y: -60, s: .85, o: 0 } : { y: 52 }, "expo"); to(e, 4.45 + i * .05, .35, { y: 900 }, "in"); to(e, 4.95, .01, { o: 0 }, "linear"); });
tag(.6, 4.4, 1480, "An example, with made-up names", 0);

/* ---------- 4.9–9.9 s: the era of AI ---------- */
cutTo(4.86, at2, { s: 1.18, x: -90, y: -128 }, 4.9);
{ const e = add(`<div class="ai" style="top:290px"><i style="left:0;width:470px">A</i><i style="right:0;width:330px">I</i></div>`, mid0), t = word("era") - .15; set(e, { o: 0, y: 700, s: .8 }); to(e, t, .1, { o: 1 }, "linear"); to(e, t, .9, { y: 0, s: 1 }, "expo"); to(e, t + .9, 2, { s: 1.05 }, "linear"); to(e, 8.75, .35, { y: -1100 }, "in"); to(e, 9.12, .01, { o: 0 }, "linear"); say(word("right") - .15, 9.72, "the *right_way*", { y: 262, size: 158 }); }

/* ---------- 9.9–14.4 s: who is talking ---------- */
cutTo(9.9, at1, { s: 1.09, x: -45, y: -66 }, 4.5);
{ const e = add(`<div class="who" style="top:1100px"><div style="padding:0 8px"><b style="font-size:64px;line-height:1">Malik</b><span style="font-size:36px">Selestial</span></div></div>`, over.el); e.style.left = CX - e.offsetWidth / 2 + "px"; const t = word("malik") - .15; set(e, { persp: 1600, o: 0, y: 240, rx: -50, s: .8 }); to(e, t, .1, { o: 1 }, "linear"); to(e, t, .6, { y: 0, rx: 0, s: 1 }, "expo"); to(e, 14.1, .3, { y: 700 }, "in"); to(e, 14.42, .01, { o: 0 }, "linear");
  say(word("two") - .1, 14.1, "2 years", { y: 226, size: 200 }); say(word("scale") - .1, 14.15, "helping cleaning businesses *scale*", { y: 448, size: 58 }); }

/* ---------- 14.4–27.4 s: what they have in common ---------- */
go(14.35, RIGHT);
{ const t0 = word("across") - 1.7; for (let i = 0; i < 8; i++) { const e = add(`<div class="home" style="left:${70 + (i % 2) * 222}px;top:${490 + (i >> 1) * 186}px"><img src="../prospector-reel/art/${["homes", "shop"][(i + (i >> 1)) % 2]}.svg"><u></u></div>`, over.el), t = 15.1 + i * .13; set(e, { o: 0, s: .4 }); to(e, t, .06, { o: 1 }, "linear"); to(e, t, .5, { s: 1 }, "pop"); const u = $("u", e); set(u, { s: 0 }); to(u, word("same") + i * .1, .4, { s: 1 }, "pop"); to(e, 21.7 + i * .03, .3, { x: -700 }, "in"); to(e, 22.3, .01, { o: 0 }, "linear"); }
  say(word("lack") - .1, 27.1, "No operational|*control*", { y: 226, size: 104, dark: 1, parent: over.el });
  [["note", "Scattered information", "scattered"], ["calendar-blank", "Can’t take on more bookings", "can't"], ["chat-circle-dots", "Marketing", "marketing"]].forEach(([n, w, at0], i) => { const e = add(`<div class="li bad" style="left:54px;top:${520 + i * 210}px;width:460px;height:176px"><em>${icon(n)}</em><div>${w}</div></div>`, over.el), t = word(at0) - .1; set(e, { persp: 1800, o: 0, x: -520, s: .9 }); to(e, t, .06, { o: 1 }, "linear"); to(e, t, .65, { x: 0, s: 1 }, "expo"); to(e, 27.05 + i * .04, .35, { x: -700 }, "in"); to(e, 27.6, .01, { o: 0 }, "linear"); }); }

/* ---------- 27.4–38.5 s: what the agents take on ---------- */
set(ink, { ...disc(CX, 1000, 0), o: 1 }); go(27.2, { ...FULL, s: 1, x: 0, y: 0 }, .75, "expo"); to(ink, 27.25, .7, disc(CX, 960, 1240), "soft"); to(me, 27.95, .6, { y: 130 }, "soft"); to(me, 28.56, 9.6, { s: 1.04, x: -22, y: 112 }, "linear");
say(word("use") - .1, 32.45, "AI agents take|the *busywork*", { y: 232, size: 124, at: [word("ai", 2), word("agents", 1), word("get", 1), word("lot"), word("job")] });
say(word("rely") - .1, 35.95, "Not your|*receptionist_or_VA*", { y: 232, size: 104, at: [word("rely"), word("rely") + .12, word("receptionist") - .1] }); say(word("except") - .05, 38.25, "Except *calls.*", { y: 250, size: 150 });
[["sales", "Quotes"], ["sales", "Follow-ups"], ["marketing", "Campaigns"], ["dispatch", "Scheduling"], ["recruiter", "Hiring"], ["customer-care", "Requests"]].forEach(([a, w], i) => { const L = i < 3, e = add(`<div class="li" style="left:${L ? 24 : 724}px;top:${640 + (i % 3) * 128}px;width:332px;height:104px;padding:0 20px;gap:14px;font-size:38px"><img src="${av(a)}">${w}</div>`, mid0), t = word("lot") - .5 + i * .14; set(e, { o: 0, x: L ? -400 : 400 }); to(e, t, .06, { o: 1 }, "linear"); to(e, t, .6, { x: 0 }, "expo"); to(e, 38.05 + (i % 3) * .04, .3, { x: L ? -420 : 420 }, "in"); to(e, 38.6, .01, { o: 0 }, "linear"); });

/* ---------- 38.5–46.8 s: Dispatch ---------- */
to(ink, 38.35, .35, { o: 0 }, "linear"); to(me, 38.35, .001, { s: 1.12, x: -58, y: -84 }, "linear"); go(39.2, LEFT);
{ const d = host("dispatch", "Dispatch", "Fills open shifts", 550, GOLD); show(d, 0, 0, 39.45, 41.2, { from: "right", to: "right" }); say(39.7, 41.15, "Meet *Dispatch*", { y: 262, size: 120, dark: 1, parent: over.el }); }
go(41.25, PILL); const lead = (a, b, who, name, words) => { const e = add(`<div style="position:absolute;left:370px;top:1090px;width:660px;color:#100d1f"><div style="font-size:72px;font-weight:600;letter-spacing:-.055em;line-height:1;display:flex;align-items:center;gap:20px"><img src="${av(who)}" style="width:84px;height:84px;border-radius:50%">${name}</div><div style="font-size:42px;letter-spacing:-.035em;color:#5b5670;margin-top:18px;line-height:1.15">${words}</div></div>`, over.el); set(e, { o: 0, x: 90 }); to(e, a, .3, { o: 1 }, "linear"); to(e, a, .6, { x: 0 }, "expo"); to(e, b, .25, { o: 0, x: -60 }, "in"); };
tag(41.7, 46.5, 180, "Example company, sample data"); show(cover, CX, 440, 41.6, 43.85, { to: "left" }); show(jobs, CX, 820, 41.85, 43.9, { to: "left" }); lead(41.7, 46.5, "dispatch", "Dispatch", "Finds open shifts, asks who’s free");
show(gap, CX, 600, 44.0, 46.55, { from: "right", to: "up" });

/* ---------- 46.8–49.4 s: the two talk to each other ---------- */
{ const d = host("dispatch", "Dispatch", "Fills the shift", 60, GOLD), r = host("recruiter", "Recruiter", "Finds the cleaner", 550, MINT); for (const e of [d, r]) e.style.top = "250px"; show(d, 0, 0, 46.75, 49.15, { from: "left", to: "left" }); show(r, 0, 0, word("recruiter") - .35, 49.35, { from: "right", to: "up" });
  const L = add(`<svg class="link" width="${W}" height="1100" fill="none"><path d="M430 560C500 400 580 400 650 560" stroke="#5a2fdc" stroke-width="10" stroke-linecap="round" pathLength="1" stroke-dasharray="1"/></svg>`, over.el), p = $("path", L), ball = add(`<div style="position:absolute;left:0;top:0;width:60px;height:60px;border-radius:50%;background:#5a2fdc;box-shadow:0 0 0 12px rgba(104,56,239,.25)"></div>`, over.el), a = word("recruiter") - .05;
  hook((t) => { const on = t > a && t < 49.1; L.style.visibility = ball.style.visibility = on ? "" : "hidden"; if (!on) return; const k = Ez.expo(clamp((t - a) / .5)); p.setAttribute("stroke-dashoffset", 1 - k); const u = .5 - .5 * Math.cos((t - a) * 5), q = 1 - u, X = q * q * q * 430 + 3 * q * q * u * 500 + 3 * q * u * u * 580 + u * u * u * 650, Y = q * q * q * 560 + 3 * q * q * u * 400 + 3 * q * u * u * 400 + u * u * u * 560; ball.style.transform = `translate(${X - 30}px,${Y - 30}px) scale(${k})`; }); }

say(word("coordinates") - .1, 49.05, "Two agents,|*one_schedule*", { x: 340, w: 720, y: 1080, size: 84, dark: 1, parent: over.el });

/* ---------- 49.4–56.6 s: Recruiter ---------- */
tag(49.8, 56.3, 180, "Example company, sample data"); lead(49.6, 56.4, "recruiter", "Recruiter", "Runs hiring for you, front to end"); show(dana, CX, 610, 49.55, 53.45, { to: "left" }); show(inbox, CX, 610, 53.6, 56.4, { from: "right", to: "up" });

/* ---------- 56.6–69.3 s: front to end ---------- */
go(56.45, LEFT);
{ const P = add(`<div class="path"><i></i></div>`, over.el), bar = P.firstElementChild, S0 = [["creating", "Creates the application"], ["apply", "Follows up when people apply"], ["guiding", "Guides them through onboarding"], ["agreements", "Collects agreements"]], ts = S0.map(([w]) => word(w) - .1), v = document.createElement("i"); set(v, { h: 0 }); ts.forEach((t, i) => to(v, t, .5, { h: 40 + i * 170 }, "expo")); show(P, 0, 0, 56.9, 64.45, { from: "right", to: "right" }); hook((t) => { if (t > 56 && t < 65) bar.style.height = val(v, "h", t) + "px"; });
  S0.forEach(([, w], i) => { const e = add(`<div class="st" style="top:${506 + i * 170}px"><em>${icon("check")}</em><div>${w}</div></div>`, over.el); set(e, { o: 0, x: 120 }); to(e, ts[i], .08, { o: 1 }, "linear"); to(e, ts[i], .55, { x: 0 }, "expo"); pop($("em", e), ts[i], .5, .2); to(e, 64.45 + i * .03, .3, { x: 700 }, "in"); to(e, 64.9, .01, { o: 0 }, "linear"); });
  say(57.1, 64.4, "Front to *end*", { y: 262, size: 130, dark: 1, parent: over.el }); }
go(64.5, PILL); tag(65, 69.1, 180, "An example, with made-up names"); show(ready, CX, 600, 64.75, 69.05); lead(64.9, 69.1, "recruiter", "Recruiter", "Then brings you the final OK");

/* ---------- 69.3–72.7 s: handed over ---------- */
go(69.15, { ...FULL, ...at1 }, .75); to(me, 69.92, 2.7, { s: 1.06, x: -32, y: -44 }, "linear"); say(word("takes") - .1, 70.85, "Taken *care_of.*", { y: 262, size: 140 });
{ const m = (who, words, x, y, t, bg, col, side) => { const e = add(`<div class="msg" style="left:${x}px;top:${y}px;background:${bg};color:${col}">${words}</div>`, mid0), a = add(`<img src="${av(who)}" style="position:absolute;left:${side < 0 ? x - 116 : x + e.offsetWidth + 16}px;top:${y + 2}px;width:100px;height:100px;border-radius:50%;box-shadow:0 0 0 5px #fff">`, mid0); for (const q of [a, e]) { set(q, { o: 0, y: 120, s: .6 }); to(q, t, .06, { o: 1 }, "linear"); to(q, t, .5, { y: 0, s: 1 }, "pop"); to(q, 72.5, .3, { y: -700 }, "in"); to(q, 72.85, .01, { o: 0 }, "linear"); } };
  m("recruiter", "Rosa is ready to work", 170, 250, word("communicates") - .1, "#fff", "#100d1f", -1); m("dispatch", "Checking her for Friday", 352, 398, word("dispatch", 2) - .05, "#5a2fdc", "#fff", 1); }

/* ---------- 72.7–76.5 s: right for the job ---------- */
go(72.65, PILL); tag(73.1, 76.3, 180, "An example, with made-up names"); show(first, CX, 610, 72.85, 76.3); lead(73, 76.3, "dispatch", "Dispatch", "Free, close by, right skills");

/* ---------- 76.5–82.2 s: covered ---------- */
go(76.35, { ...FULL, s: 1, x: 0, y: 0 }, .7, "expo"); to(ink, 76.4, .001, { ...disc(CX, 1000, 0), o: 1 }, "linear"); to(ink, 76.42, .7, disc(CX, 960, 1240), "soft"); to(me, 77.1, .6, { y: 130 }, "soft"); to(me, 77.72, 4.3, { s: 1.03, x: -16, y: 118 }, "linear");
{ const t = word("coverage", 1) - .1, e = add(`<div class="say" style="left:0;width:${W}px;top:218px;text-align:center"><div style="font-size:330px;line-height:.98">24/7</div><div style="font-size:88px;margin-top:-8px">covered</div></div>`, mid0); set(e, { o: 0, y: 320, s: .8 }); to(e, t, .1, { o: 1 }, "linear"); to(e, t, .8, { y: 0, s: 1 }, "pop"); to(e, 82.0, .35, { y: -900 }, "in"); to(e, 82.4, .01, { o: 0 }, "linear"); burst(CX, 420, word("24/7", 1) + .05, { n: 34, far: 520, parent: mid0 });
  [["dispatch", 60], ["recruiter", 840]].forEach(([a, x], i) => { const q = add(`<img src="${av(a)}" style="position:absolute;left:${x}px;top:700px;width:180px;height:180px;border-radius:50%;box-shadow:0 0 0 7px #fff,0 30px 50px -16px rgba(12,2,60,.7)">`, mid0); set(q, { o: 0, s: .2, y: 160 }); to(q, t + .25 + i * .14, .06, { o: 1 }, "linear"); to(q, t + .25 + i * .14, .6, { s: 1, y: 0 }, "pop"); to(q, 82.0, .35, { x: i ? 400 : -400 }, "in"); to(q, 82.4, .01, { o: 0 }, "linear"); }); }

/* ---------- the card at the end ---------- */
to(me, 82.15, .5, { drop: 1500 }, "in");
{ const L = lockup(over.el), z = 1.7; set(L, { x: CX - WM * z / 2, y: 980, s: z, o: 0 }); to(L, 82.6, .15, { o: 1 }, "linear"); to(L, 82.6, .8, { y: 720 }, "expo"); say(82.95, 99, "Meet your *AI_team*", { y: 990, size: 100, parent: over.el }); say(83.3, 99, "Link in bio", { y: 1140, size: 56, parent: over.el }); }
}
