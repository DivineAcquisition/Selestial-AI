/* The Recruiter film, 90 s at 1920x1080. Times are seconds on a 120 BPM grid (a bar is 2 s); inside scene(14, …) they count from 14 s.
   One applicant, Camila Reyes, from the application link to her first job, on the app's own screens. */
const DURATION = 90;
const paper = add(`<canvas style="left:0;top:0;width:${W}px;height:${H + 8}px"></canvas>`), s1 = add(`<div class="layer"></div>`);
const panel = add(`<div id="panel"><canvas></canvas><div id="dust"></div><canvas id="grain" style="width:${W}px;height:${H + 8}px"></canvas><div id="edge"></div><div id="room" class="abs" style="left:0;top:0;width:${W}px;height:${H}px"></div></div>`);
const room = $("#room"); over.el = add(`<div class="layer"></div>`); grain($("#grain")); grain(paper, 4);
violet($("canvas", panel), [[0, "hero"], [14, "phone", 1], [22, "mint", 1.2], [34, "phone", 1], [42, "ember", 1.2], [50, "sky", 1], [60, "night", 1.2], [70, "hero", 1.2]], 6.8);
const rect = (l, t, w, h, rad) => ({ l, t, w, h, rad }), FULL = rect(-4, -4, W + 8, H + 8, 0), RIGHT = rect(800, 56, 1064, 968, 64), LEFT = rect(56, 56, 1064, 968, 64);
set(panel, { ...rect(952, 532, 16, 16, 5), o: 0 }); to(panel, 6.95, .05, { o: 1 }, "linear"); to(panel, 6.95, .6, rect(890, 470, 140, 140, 40), "spring"); to(panel, 7.55, .5, FULL, "inOut");
for (const [t, r] of [[14, LEFT], [22, RIGHT], [34, LEFT], [42, RIGHT], [50, LEFT], [60, FULL]]) to(panel, t, 1, r, "glide");
hook((t) => { room.style.transform = `translate(${-val(panel, "l", t)}px,${-val(panel, "t", t)}px)`; });
dust($("#dust"), (t) => Math.max(clamp((t - 8) / .6) * (1 - clamp((t - 13.7) / .4)), clamp((t - 60.4) / .8)));
const tag = add(`<div class="tag" style="z-index:30;right:64px;top:17px;color:rgb(122,117,146)">Example company, sample data</div>`); set(tag, { o: 0 }); to(tag, 14.4, .4, { o: 1 }, "linear"); to(tag, 59.8, .3, { o: 0 }, "linear");

/* ---------- screens, loaded before anything is timed ---------- */
const ph1 = applyPhone(room), ph2 = interviewPhone(room), ph3 = offerPhone(room);
const row = rowPart(1.34), scr = screenPart(1.42), slot = bookedPart(1.9), offer = offerPart(1.34), onb = onboardPart(1.5), ready = readyPart(1.7);
const agents = ["Sales", "Dispatch", "Recruiter", "Care", "Quality", "Retention", "Marketing", "Prospector"], wall = add(`<div class="layer"></div>`, room);
const cards = agents.map((a) => piece("../vsl/screens/agents-all", (d) => $$("main li", d).find((l) => l.offsetHeight > 200 && l.querySelector("span + div, h3, p") && new RegExp("^" + a).test(l.textContent.trim())), { h: 3000, width: 640, crop: 126, r: 14, z: 1.3, parent: wall, prep: (e) => { $("dl", e).style.display = $("button, a", e).parentElement.style.display = e.lastElementChild.style.display = "none"; e.style.height = "126px"; } }));

// Seconds where something crosses the frame quickly: drawn with motion blur.
window.FAST = [[2.0, 3.6], [3.6, 9.4], [9.5, 11.6], [13.4, 15.3], [18.6, 20.2], [21.5, 23.6], [32.9, 35.4], [35.8, 37.4], [41.5, 43.6], [44.7, 46.4], [46.8, 47.8], [49.5, 51.4], [57, 58.6], [59.5, 61.3], [61.9, 62.7], [63.5, 64.3], [65.4, 66.8], [69.5, 72.4], [77.4, 79.8], [82.4, 84.2]];
window.DURATION = DURATION; window.seek = (t) => TL.render(t);
window.ready = Promise.all([document.fonts.load("600 20px Inter"), ...loading]).then(() => { scenes(); return Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); }).then(() => TL.render(0));
if (location.hash === "#play") window.ready.then(() => { const s = performance.now(); (function f() { window.seek(((performance.now() - s) / 1000) % DURATION); requestAnimationFrame(f); })(); });

function scenes() {
[[ph1.el, 14, 22.6], [ph2.el, 34, 42.6], [ph3.el, 44, 50.6], [wall, 70, 78.6]].forEach(([e, a, b]) => during(e, a, b));
/* ---------- 1 · 0–8 s: hiring became a second job ---------- */
{
  const line = (a, b) => add(`<div class="h abs" style="left:0;right:0;top:360px;text-align:center;font-size:150px"><span class="ln"><span>${a}</span></span><span class="ln"><span class="grad">${b}</span></span></div>`, s1), h1 = line("You need", "more cleaners."), h2 = line("What you got was", "a second job.");
  const eb = add(`<div class="abs" style="left:0;right:0;top:262px"><div class="eyebrow" style="justify-content:center;font-size:34px"><span class="tile"></span><span>For cleaning companies that are hiring</span></div></div>`, s1);
  $$(".ln > span", h1).forEach((l, i) => { set(l, { y: 0 }); to(l, 2.0 + i * .05, .36, { y: -230 }, "in"); }); $$(".ln > span", h2).forEach((l, i) => { set(l, { y: 230 }); to(l, 2.3 + i * .5, .9, { y: 0 }, "expo"); });
  set(s1, { s: 1 }); to(s1, 0, 6.6, { s: 1.03 }, "linear"); set(eb, { o: 1 }); to(eb, 6.2, .3, { o: 0 }, "linear"); set(h2, { s: 1, o: 1 }); to(h2, 6.3, .62, { s: .12 }, "in"); to(h2, 6.75, .17, { o: 0 }, "linear");
  pile([
    ["envelope-simple", "vi", "New application", "House Cleaner", -600, -330, -5, 1.3, 2.95], ["chat-circle-dots", "am", "Applicant", "Is the job still open?", 590, -300, 4, 1.35, 3.4], ["phone", "bl", "Missed call", "(254) 555-0113", -640, 60, 4, 1.15, 3.8],
    ["calendar-blank", "bl", "Interview", "Can we do Thursday instead?", 600, 330, -4, 1.35, 4.15], ["user-plus", "gr", "Job board", "3 new applicants", -560, 350, 5, 1.3, 4.45], ["receipt", "am", "Agreement", "Not signed yet", 700, 40, -5, 1.1, 4.72],
    ["envelope-simple", "vi", "Applicant", "Did you get my form?", 40, -430, 2, 1.1, 4.96], ["chat-circle-dots", "bl", "Applicant", "I took another job, sorry", 30, 440, -3, 1.25, 5.17], ["phone", "am", "Voicemail", "0:42", -330, -130, -7, 1.25, 5.36],
    ["chat-circle-dots", "gr", "New hire", "What do I bring?", 380, 170, 6, 1.35, 5.53], ["calendar-blank", "vi", "Today, 10:00 AM", "Interview: no reply", -250, 220, -4, 1.4, 5.68], ["chat-circle-dots", "am", "Applicant", "What does it pay?", 290, -190, 5, 1.4, 5.82], ["user-plus", "bl", "Follow up", "5 people waiting", 20, 30, -2, 1.55, 5.95],
  ], 6.22, s1); to(s1, 7.6, .01, { o: 0 }, "linear");
}
/* ---------- 2 · 8–14 s: meet Recruiter ---------- */
scene(8, () => {
  const L = lockup(room); set(L, { x: W / 2 - WM * .7 / 2, y: -140, s: .7 }); to(L, .5, .9, { y: 66 }, "expo"); to(L, 5.45, .4, { y: -160 }, "in");
  const a = add(`<div class="abs" style="left:${W / 2 - 150}px;top:196px;width:300px;height:300px"><img src="${av("recruiter")}" style="width:300px;height:300px;border-radius:50%;box-shadow:0 0 0 10px rgba(255,255,255,.95),0 0 0 26px rgba(255,255,255,.16),0 60px 90px -24px rgba(12,2,60,.7)"></div>`, room); set(a, { o: 0, s: .15, r: -24, y: 40 }); to(a, .0, .1, { o: 1 }, "linear"); to(a, .0, .85, { s: 1, r: 0, y: 0 }, "spring"); to(a, 5.4, .5, { s: .7, y: -700 }, "in");
  head(.35, 5.4, { x: 60, y: 540, size: 128, align: "center", white: true, parent: room, lines: ["Meet Recruiter.", "Your AI hiring agent."], at: [.35, 1.7], lh: 1.1 });
  const c = add(`<div class="abs" style="left:0;right:0;top:880px;display:flex;justify-content:center;gap:18px">${["Applications", "Screening", "Interviews", "Offers", "Onboarding"].map((x) => `<span style="background:rgba(255,255,255,.15);box-shadow:inset 0 0 0 1.500px rgba(255,255,255,.34);color:#fff;border-radius:22px;padding:17px 30px;font-size:29px;font-weight:560;letter-spacing:-.02em">${x}</span>`).join("")}</div>`, room); [...c.children].forEach((e, i) => { pop(e, 2.35 + i * .16, .55, .5); to(e, 5.35 + i * .03, .4, { y: 260 }, "in"); });
});
/* ---------- 3 · 14–22 s: one link, one place ---------- */
scene(14, () => {
  head(.35, 7.7, { x: 1190, y: 272, size: 80, eyebrow: "Applications", lines: ["Share one link.", "Lose no one."], sub: "They apply on their phone. Every application lands in one list.", w: 560 });
  const el = ph1.el; el.style.left = 588 - 211 + "px"; el.style.top = 106 + "px"; set(el, { persp: 2200, o: 1, y: 1150, rx: 24, ry: -30, r: 7, s: 1.04, x: 0 }); to(el, .1, 1.15, { y: 90, s: 1.2, rx: 2, ry: -8, r: 0 }, "expo"); to(el, 1.4, 2.4, { ry: 2, y: 70 }, "soft"); to(el, 3.95, .55, { y: -90 }, "inOut"); to(el, 4.75, .8, { y: 110, s: 1.16, x: -90, ry: -6 }, "expo"); to(el, 7.72, .55, { y: -1250, r: -6 }, "in");
  apply(ph1, [[1.7, 2.1, 2.5, 2.9], 4.5]);
  at(row, 1290, 850); float(row.el, 5.05, 7.62, { from: { x: 300, y: 120 }, rest: { ry: -5, r: 1 }, out: { x: 300, y: 260 }, ph: 2 }); burst(1290, 850, 5.45, { n: 24, far: 300, parent: over.el });
});
/* ---------- 4 · 22–34 s: who fits, and why ---------- */
scene(22, () => {
  head(.4, 11.6, { y: 292, size: 80, eyebrow: "Screening", lines: ["Know who fits.", "And why."], sub: "Each answer is checked against what you need. You make the call.", w: 600 });
  at(scr, 1332, 0); scr.el.style.top = "104px"; const e = scr.el; set(e, { persp: 2400, o: 0, y: 1100, rx: 30, ry: -10, s: 1 }); to(e, .1, .12, { o: 1 }, "linear"); to(e, .1, 1.2, { y: 0, rx: 0, ry: -2 }, "expo"); to(e, 1.4, 6.4, { ry: 1 }, "soft"); to(e, 8.0, 1.5, { y: -(scr.h - 850) }, "inOut"); to(e, 11.62, .5, { y: -1500 }, "in"); during(e, 0, 12.3);
  const [bx, by] = screen(scr, 0, [3.75, 4.75, 5.65], 11.35), X = 1332 - scr.w / 2 + bx, Y = 104 + by - (scr.h - 850); const c = pointer(over.el, 1760, 1050, 1.6); c.show(9.9); c.go(9.95, 1.05, X + 26, Y + 8); c.click(11.35); c.hide(11.6);
});
/* ---------- 5 · 34–42 s: booked, with no phone tag ---------- */
scene(34, () => {
  head(.4, 7.6, { x: 1190, y: 290, size: 88, eyebrow: "Interviews", lines: ["They pick.", "It’s booked."], sub: "From the times you offer. No phone tag.", w: 560, at: [.5, 2.55] });
  const el = ph2.el; el.style.left = 588 - 211 + "px"; el.style.top = "106px"; set(el, { persp: 2200, o: 1, y: 1150, rx: 24, ry: -30, r: 7, s: 1.04, x: 0 }); to(el, .1, 1.1, { y: 110, s: 1.24, rx: 2, ry: -8, r: 0 }, "expo"); to(el, 1.25, 1.4, { ry: 1 }, "soft"); to(el, 2.75, .85, { y: 140, s: 1.2, x: -90, ry: -6 }, "expo"); to(el, 3.7, 3.6, { ry: 2 }, "soft"); to(el, 7.62, .55, { y: -1250, r: -6 }, "in");
  pickTime(ph2, 2.3); at(slot, 1270, 800); float(slot.el, 3.1, 7.55, { from: { x: 260, y: 120 }, rest: { ry: -5, r: 1.5 }, out: { x: 300, y: 260 }, ph: 1 }); burst(588, 420, 2.5, { n: 30, far: 380, parent: over.el }); sweep(slot.el, 3.9);
});
/* ---------- 6 · 42–50 s: the offer is yours to send ---------- */
scene(42, () => {
  head(.4, 7.6, { y: 300, size: 88, eyebrow: "Offers", lines: ["You approve.", "They accept."], sub: "No offer goes out until you say so.", w: 560, at: [.5, 4.2] });
  at(offer, 1332, 540); const o = offer.el; set(o, { persp: 2300, o: 0, y: 900, rx: 34, ry: -12, s: 1 }); to(o, .1, .12, { o: 1 }, "linear"); to(o, .1, 1.15, { y: 0, rx: 0, ry: -2 }, "expo"); to(o, 1.3, 1.4, { ry: 1 }, "soft"); to(o, 2.95, .55, { y: -1050, r: -4 }, "in"); during(o, 0, 3.7);
  const [bx, by] = hold(offer, 1.85, .8), c = pointer(over.el, 1700, 1040, 1.6); c.show(.85); c.go(.9, .85, 1332 - offer.w / 2 + bx + 30, 540 - offer.h / 2 + by + 8); c.click(1.85); c.hide(2.85);
  const el = ph3.el; el.style.left = 1332 - 211 + "px"; el.style.top = "106px"; set(el, { persp: 2200, o: 1, y: 1150, rx: 24, ry: 30, r: -7, s: 1.04, x: 0 }); to(el, 2.95, 1.1, { y: 60, s: 1.16, rx: 2, ry: 8, r: 0 }, "expo"); to(el, 4.1, .9, { ry: 2 }, "soft"); to(el, 5.1, 2.3, { ry: -4, y: 40 }, "soft"); to(el, 7.62, .55, { y: 1250, r: 6 }, "in"); accept(ph3, 4.95); burst(1332, 330, 5.15, { n: 36, far: 400, parent: over.el });
});
/* ---------- 7 · 50–60 s: ready for day one ---------- */
scene(50, () => {
  head(.4, 9.6, { x: 1190, y: 262, size: 84, eyebrow: "Onboarding", lines: ["Ready for", "the first job."], sub: "Agreement, details, supplies, training. Every step tracked.", w: 560 });
  at(onb, 588, 0); onb.el.style.top = "100px"; const e = onb.el, dy = -(onb.h - 860); set(e, { persp: 2400, o: 0, y: 1100, rx: 30, ry: 10, s: 1 }); to(e, .1, .12, { o: 1 }, "linear"); to(e, .1, 1.2, { y: 0, rx: 0, ry: 2 }, "expo"); to(e, 1.4, 3.4, { ry: -1 }, "soft"); to(e, 5.0, 1.1, { y: dy }, "inOut"); to(e, 9.62, .5, { y: dy - 1200 }, "in"); during(e, 0, 10.3);
  const [bx, by] = onboard(onb, 1.35, .36, 7.2), c = pointer(over.el, 1060, 1060, 1.6), b = $$("button", onb.node).find((x) => x.textContent.trim() === "Approve readiness"); c.show(5.9); c.go(5.95, .95, 588 - onb.w / 2 + bx + 26, 100 + dy + by + 8); c.click(7.2); c.go(7.7, .7, 900, 1040); c.hide(8.3); set(b.firstElementChild ?? b, { s: 1 });
  at(ready, 1270, 834); float(ready.el, 7.4, 9.6, { from: { x: 200, y: 200, s: .7 }, rest: { ry: -4, r: -1.5 }, out: { x: 300, y: 260 }, ph: 2, dur: .9 }); burst(1270, 834, 7.75, { n: 40, far: 420, parent: over.el }); sweep(ready.el, 8.1, "70,197,150", .25);
});
/* ---------- 8 · 60–70 s: what you get ---------- */
scene(60, () => {
  const tick = `<svg width="92" height="92" viewBox="0 0 92 92"><circle cx="46" cy="46" r="46" fill="#46c596"/><path d="M27 47.500l13 13 25-28" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const L = add(`<div class="abs" style="left:300px;top:246px;display:grid;gap:44px">${["Every applicant tracked.", "Every interview booked.", "Every new hire ready."].map((x) => `<div style="display:flex;align-items:center;gap:44px">${tick}<div class="h white" style="font-size:116px;line-height:1.12"><span class="ln"><span>${x}</span></span></div></div>`).join("")}</div>`, room);
  [.4, 2.1, 3.65].forEach((t, i) => { const r = L.children[i], s = $(".ln > span", r); pop(r.firstElementChild, t, .55, .2); set(s, { y: 170 }); to(s, t + .05, .85, { y: 0 }, "expo"); to(r.firstElementChild, 5.4 + i * .05, .3, { s: 0, o: 0 }, "in"); to(s, 5.4 + i * .05, .38, { y: -180 }, "in"); });
  head(5.85, 9.6, { x: 40, y: 366, size: 146, align: "center", white: true, parent: room, lines: ["You grow the team.", "Recruiter does the chasing."].map((x) => `<span style="font-size:${x.length > 20 ? 128 : 146}px">${x}</span>`), at: [5.85, 7.0], lh: 1.14 });
});
/* ---------- 9 · 70–78 s: and there is a team behind it ---------- */
scene(70, () => {
  head(.35, 7.5, { x: 60, y: 92, size: 104, align: "center", white: true, parent: room, lines: ["Your first hire. Not your last."] });
  cards.forEach((p, i) => { const c = i % 2, r = i >> 1, el = at(p, c ? 1394 : 526, 366 + r * 184), t = 2.35 + r * .3 + c * .15, first = agents[i] === "Recruiter", t0 = first ? .7 : t; set(el, { persp: 2200, o: 0, x: c ? 260 : -260, y: 520, s: .8, rx: 46, ry: c ? -24 : 24 }); to(el, t0, .15, { o: 1 }, "linear"); to(el, t0, 1.1, { x: 0, y: 0, s: 1, rx: 0, ry: c ? -4 : 4 }, "expo"); sweep(el, 4.2 + i * .1, "139,102,255", .2); to(el, 7.42 + (3 - r) * .035, .6, { y: -900 - r * 40, rx: -30, s: .82 }, "in"); if (first) el.style.boxShadow = "0 0 0 5px #46c596,0 40px 70px -18px rgba(12,2,60,.6)"; });
});
/* ---------- 10 · 78–90 s: the price, and the ask ---------- */
scene(78, () => {
  const L = lockup(room); set(L, { x: W / 2 - WM * .74 / 2, y: -140, s: .74 }); to(L, .2, .9, { y: 74 }, "expo");
  const who = add(`<div class="abs" style="left:0;right:0;top:222px;display:flex;justify-content:center;align-items:center;gap:26px;color:#fff"><img src="${av("recruiter")}" style="width:104px;height:104px;border-radius:50%;box-shadow:0 0 0 5px rgba(255,255,255,.95),0 24px 40px -14px rgba(12,2,60,.6)"><span style="font-size:52px;font-weight:600;letter-spacing:-.035em">Selestial Recruiter</span></div>`, room); enter(who, .3, { y: 60 });
  const p = add(`<div class="abs" style="left:0;right:0;top:350px;text-align:center"><span class="h white" style="font-size:330px;line-height:1;letter-spacing:-.055em">$49</span><span style="color:#e2d9ff;font-size:80px;font-weight:560;letter-spacing:-.04em;margin-left:18px">a month</span></div>`, room), n = p.firstElementChild; n.style.display = "inline-block"; pop(n, 1.35, .75, .4); enter(p.lastElementChild, 1.9, { x: -40, y: 0 }); p.lastElementChild.style.display = "inline-block"; burst(W / 2 - 160, 520, 1.6, { n: 36, far: 520, parent: room });
  const small = add(`<div class="abs" style="left:0;right:0;top:700px;text-align:center;color:#d8ccff;font-size:27px;font-weight:480">Texts, emails and extra AI usage are billed separately.</div>`, room); enter(small, 2.4, { y: 20 });
  const cta = add(`<div class="abs" style="left:0;right:0;top:800px;display:flex;justify-content:center;gap:36px;align-items:center"><span class="btn" style="position:relative;background:#fff;color:#4320b4;padding:0 52px;height:112px;border-radius:33px;font-size:43px;font-weight:650;display:flex;gap:16px;box-shadow:0 28px 60px -16px rgba(12,2,60,.65)">Get your AI Recruiter ${icon("arrow-right")}</span><span style="color:#fff;font-size:43px;font-weight:540;letter-spacing:-.03em">selestial.io/recruiter</span></div>`, room), btn = cta.children[0];
  pop(btn, 4.75, .7, .6); enter(cta.children[1], 5.2, { x: -30, y: 0 }); sweep(btn, 6.4, "139,102,255", .32); to(btn, 7.95, .09, { s: .95 }, "out"); to(btn, 8.04, .5, { s: 1 }, "pop"); const c = pointer(room, 1560, 1050, 1.9); c.show(6.7); c.go(6.75, 1.1, 900, 868); c.click(8.04); c.go(9.0, 1, 1180, 1010); c.hide(9.7);
});
}
