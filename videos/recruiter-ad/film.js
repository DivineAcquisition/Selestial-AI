/* The Recruiter ad for Facebook and Instagram, 60 s at 1080x1920. Times are seconds on a 120 BPM grid; inside scene(4, …) they count from 4 s.
   It reads with the sound off: every spoken line is a headline. Words and faces stay between y 300 and 1240, clear of the Reels buttons,
   and everything that matters sits between y 240 and 1590, which is what the 4:5 feed cut keeps. */
const DURATION = 60;
const back = add(`<canvas style="left:0;top:0;width:${W}px;height:${H}px"></canvas>`), dusty = add(`<div class="layer"></div>`), fine = add(`<canvas style="left:0;top:0;width:${W}px;height:${H + 8}px;opacity:.7"></canvas>`), room = add(`<div class="layer"></div>`); over.el = add(`<div class="layer"></div>`);
violet(back, [[0, "night"], [9, "hero", 1], [14, "phone", 1], [19, "mint", 1.2], [26, "phone", 1], [32, "ember", 1.2], [39, "mint", 1.2], [46, "night", 1], [50.5, "hero", 1]]); grain(fine); dust(dusty, () => 1);
const tag = add(`<div class="tag" style="z-index:30;left:0;right:0;top:256px;text-align:center;font-size:23px;color:rgba(255,255,255,.72)">Example company, sample data</div>`); set(tag, { o: 0 }); to(tag, 14.6, .4, { o: 1 }, "linear"); to(tag, 45.8, .3, { o: 0 }, "linear");
const ph1 = applyPhone(room), ph2 = interviewPhone(room), ph3 = offerPhone(room), scr = screenPart(1.72, undefined, { width: 480, lean: true }), offer = offerPart(1.86, { width: 520 }), onb = onboardPart(2.02, undefined, { width: 470, lean: true }), ready = readyPart(2.2), slot = bookedPart(2.6);

window.FAST = [[2.5, 3.9], [4.8, 7.2], [8, 10.2], [13.5, 15.3], [18.5, 20.3], [25.5, 27.3], [28.4, 30], [31.5, 33], [34.4, 35.9], [36.6, 37.6], [38.5, 40.3], [43.6, 45.2], [45.6, 47.2], [50, 52.4], [53.5, 55.9], [56.8, 58]];
window.DURATION = DURATION; window.seek = (t) => TL.render(t);
window.ready = Promise.all([document.fonts.load("600 20px Inter"), ...loading]).then(() => { scenes(); return Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); }).then(() => TL.render(0));
if (location.hash === "#play") window.ready.then(() => { const s = performance.now(); (function f() { window.seek(((performance.now() - s) / 1000) % DURATION); requestAnimationFrame(f); })(); });

function scenes() {
const X = W / 2, say = (t0, t1, o) => head(t0, t1, { x: 50, y: 312, size: 112, align: "center", white: true, lh: 1.04, ...o });
[[ph1.el, 14, 19.7], [ph2.el, 26, 32.7], [ph3.el, 34.2, 39.7]].forEach(([e, a, b]) => during(e, a, b));
const stand = (ph, top) => { ph.el.style.left = X - 211 + "px"; ph.el.style.top = top + "px"; return ph.el; };
/* ---------- 1 · 0–9 s: on screen from the first frame, then the pile ---------- */
{
  const h = add(`<div class="abs h white" style="left:40px;right:40px;top:470px;text-align:center;font-size:146px;line-height:1.03">${["Hiring cleaners", "shouldn’t be your", "second job."].map((l, i) => `<span class="ln"><span class="${i === 2 ? "lav" : ""}" style="font-size:${i === 1 ? 126 : 142}px">${l}</span></span>`).join("")}</div>`); set(h, { s: 1.03 }); to(h, 0, 3, { s: 1 }, "out");
  $$(".ln > span", h).forEach((l, i) => { set(l, { y: 0 }); to(l, 2.75 + i * .05, .36, { y: -230 }, "in"); }); to(h, 3.3, .01, { o: 0 }, "linear");
  const face = add(`<img src="${av("recruiter")}" class="abs" style="left:${X - 90}px;top:258px;width:180px;height:180px;border-radius:50%;box-shadow:0 0 0 7px rgba(255,255,255,.95),0 34px 60px -18px rgba(12,2,60,.7)">`); set(face, { s: 1, y: 0 }); to(face, 2.7, .4, { y: -560 }, "in"); to(face, 3.2, .01, { o: 0 }, "linear");
  const three = add(`<div class="abs h white" style="left:40px;right:40px;top:312px;text-align:center;font-size:118px;line-height:1.08">${["Applications in your inbox.", "Texts at dinner.", "Interviews nobody booked."].map((l) => `<span class="ln"><span style="font-size:87px">${l}</span></span>`).join("")}</div>`);
  $$(".ln > span", three).forEach((l, i) => { set(l, { y: 180 }); to(l, [3.2, 5.2, 6.5][i], .7, { y: 0 }, "expo"); }); set(three, { s: 1, o: 1 }); to(three, 8.1, .4, { o: 0 }, "linear");
  pile([
    ["envelope-simple", "vi", "New application", "House Cleaner", -215, -200, -4, 1.45, 3.35], ["user-plus", "gr", "Job board", "3 new applicants", 225, -80, 4, 1.4, 3.8], ["envelope-simple", "bl", "Applicant", "Did you get my form?", -190, 40, 3, 1.4, 4.35],
    ["chat-circle-dots", "am", "Applicant, 7:12 PM", "Is the job still open?", 170, 170, -4, 1.5, 5.3], ["chat-circle-dots", "bl", "New hire, 7:40 PM", "What do I bring?", -205, 280, 4, 1.4, 5.75], ["phone", "am", "Missed call", "(254) 555-0113", 230, 380, -3, 1.35, 6.1],
    ["calendar-blank", "vi", "Today, 10:00 AM", "Interview: no reply", -150, 480, -4, 1.5, 6.6], ["chat-circle-dots", "gr", "Applicant", "I took another job, sorry", 80, 110, 2, 1.7, 7.15],
  ], 8.1, over.el, 1040);
}
/* ---------- 2 · 9–14 s ---------- */
scene(9, () => {
  const a = add(`<img src="${av("recruiter")}" class="abs" style="left:${X - 210}px;top:760px;width:420px;height:420px;border-radius:50%;box-shadow:0 0 0 13px rgba(255,255,255,.95),0 0 0 34px rgba(255,255,255,.16),0 70px 110px -28px rgba(12,2,60,.75)">`, room); set(a, { o: 0, s: .1, r: -24 }); to(a, -.15, .1, { o: 1 }, "linear"); to(a, -.15, .85, { s: 1, r: 0 }, "spring"); to(a, 4.55, .5, { y: -1300, s: .7 }, "in");
  say(.2, 4.5, { lines: ["This is Recruiter.", "Your AI hiring agent."], size: 118, at: [.2, 1.5], lh: 1.1 }); const c = add(`<div class="abs" style="left:0;right:0;top:640px;text-align:center;color:#e2d9ff;font-size:46px;font-weight:540;letter-spacing:-.03em">For cleaning companies</div>`, room); enter(c, 2.0, { y: 30 }); to(c, 4.5, .3, { o: 0 }, "linear");
  const L = lockup(room); set(L, { x: X - WM * .66 / 2, y: 1330, s: .66, o: 0 }); to(L, .7, .4, { o: 1 }, "linear"); to(L, 4.5, .3, { o: 0 }, "linear");
});
/* ---------- 3 · 14–19 s ---------- */
scene(14, () => {
  say(.1, 4.6, { lines: ["They apply", "from one link."] }); const el = stand(ph1, 700); set(el, { persp: 2200, o: 1, y: 1300, rx: 24, ry: -24, r: 5, s: 1.3 }); to(el, 0, 1.05, { y: 60, rx: 2, ry: -6, r: 0 }, "expo"); to(el, 1.2, 3, { ry: 4 }, "soft"); to(el, 4.55, .5, { y: -1900, r: -5 }, "in"); apply(ph1, [[1.15, 1.5, 1.85, 2.2], 3.0]); burst(X, 960, 3.2, { n: 34, far: 480, parent: over.el });
});
/* ---------- 4 · 19–26 s ---------- */
scene(19, () => {
  say(.1, 6.6, { lines: ["It checks every", "answer for you."] }); at(scr, X, 0); scr.el.style.top = "620px"; const e = scr.el; set(e, { persp: 2400, o: 0, y: 1200, rx: 30, ry: -8, s: 1 }); to(e, 0, .12, { o: 1 }, "linear"); to(e, 0, 1.15, { y: 0, rx: 0, ry: -2 }, "expo"); to(e, 1.3, 5, { ry: 2 }, "soft"); to(e, 6.55, .5, { y: -1700 }, "in"); during(e, -.1, 7.2);
  const [bx, by] = screen(scr, 0, [1.7, 2.5, 3.3], 5.85), c = pointer(over.el, 940, 1500, 2.2); c.show(4.6); c.go(4.65, .9, X - scr.w / 2 + bx + 40, 620 + by + 10); c.click(5.85); c.hide(6.3);
});
/* ---------- 5 · 26–32 s ---------- */
scene(26, () => {
  say(.1, 5.6, { lines: ["They pick a time.", "It’s booked."], at: [.2, 2.55] }); const el = stand(ph2, 700); set(el, { persp: 2200, o: 1, y: 1300, rx: 24, ry: 24, r: -5, s: 1.3 }); to(el, 0, 1.05, { y: 60, rx: 2, ry: 6, r: 0 }, "expo"); to(el, 1.2, 4, { ry: -4 }, "soft"); to(el, 5.55, .5, { y: -1900, r: 5 }, "in"); pickTime(ph2, 2.3); burst(X, 900, 2.5, { n: 40, far: 520, parent: over.el });
  at(slot, X, 1290); float(slot.el, 3.0, 5.55, { from: { y: 300 }, rest: { ry: -4, r: -2 }, out: { y: -900 }, ph: 1 });
});
/* ---------- 6 · 32–39 s ---------- */
scene(32, () => {
  say(.1, 6.6, { lines: ["You approve.", "They accept."], at: [.2, 2.7], size: 124 }); at(offer, X, 0); offer.el.style.top = "640px"; const o = offer.el; set(o, { persp: 2300, o: 0, y: 1200, rx: 34, ry: -10, s: 1 }); to(o, 0, .12, { o: 1 }, "linear"); to(o, 0, 1.05, { y: 0, rx: 0, ry: -2 }, "expo"); to(o, 2.4, .5, { y: -1600, r: -4 }, "in"); during(o, -.1, 3);
  const [bx, by] = hold(offer, 1.35, .75), c = pointer(over.el, 960, 1520, 2.2); c.show(.5); c.go(.55, .75, X - offer.w / 2 + bx + 40, 640 + by + 10); c.click(1.35); c.hide(2.3);
  const el = stand(ph3, 700); set(el, { persp: 2200, o: 1, y: 1300, rx: 24, ry: -24, r: 5, s: 1.3 }); to(el, 2.4, 1.0, { y: 60, rx: 2, ry: -6, r: 0 }, "expo"); to(el, 3.5, 3, { ry: 4 }, "soft"); to(el, 6.55, .5, { y: -1900, r: -5 }, "in"); accept(ph3, 4.5); burst(X, 900, 4.7, { n: 46, far: 560, parent: over.el });
});
/* ---------- 7 · 39–46 s ---------- */
scene(39, () => {
  say(.1, 6.6, { lines: ["Onboarded, and", "ready to work."], size: 118 }); at(onb, X, 0); onb.el.style.top = "620px"; const e = onb.el; set(e, { persp: 2400, o: 0, y: 1200, rx: 30, ry: 8, s: 1 }); to(e, 0, .12, { o: 1 }, "linear"); to(e, 0, 1.15, { y: 0, rx: 0, ry: 2 }, "expo"); to(e, 1.3, 3, { ry: -2 }, "soft"); to(e, 4.55, .5, { s: .94 }, "glide"); to(e, 6.55, .5, { y: -1700 }, "in"); during(e, -.1, 7.2);
  const [bx, by] = onboard(onb, .95, .23, 4.4), c = pointer(over.el, 960, 1520, 2.2); c.show(3.2); c.go(3.25, .85, X - onb.w / 2 + bx + 40, 620 + by + 10); c.click(4.4); c.hide(4.7);
  at(ready, X, 1130); ready.el.style.zIndex = 9; float(ready.el, 4.6, 6.55, { from: { y: 500, s: .7 }, rest: { ry: -4, r: -2, s: 1 }, out: { y: -1000 }, ph: 2, dur: .8 }); burst(X, 1130, 4.85, { n: 54, far: 620, parent: over.el }); sweep(ready.el, 5.2, "70,197,150", .25);
});
/* ---------- 8 · 46–50.5 s ---------- */
scene(46, () => {
  head(.1, 4.1, { x: 40, y: 600, size: 138, align: "center", white: true, lh: 1.06, lines: [`<span style="font-size:122px">You make</span>`, `<span style="font-size:122px">every decision.</span>`, `<span style="font-size:132px">Recruiter</span>`, `<span style="font-size:132px">does the chasing.</span>`].map((x) => x), at: [.1, .4, 1.95, 2.1] });
});
/* ---------- 9 · 50.5–54 s: the team behind it ---------- */
scene(50.5, () => {
  say(.1, 3.1, { lines: ["And there’s a whole", "team behind it."], size: 108 }); const N = [["sales", "Sales"], ["dispatch", "Dispatch"], ["customer-care", "Care"], ["quality", "Quality"], ["recruiter", "Recruiter"], ["retention", "Retention"], ["marketing", "Marketing"], ["prospector", "Prospector"]];
  const g = add(`<div class="abs" style="left:70px;right:70px;top:680px;display:grid;grid-template-columns:repeat(4,1fr);gap:60px 20px">${N.map(([k, n]) => `<div style="text-align:center;color:#fff;font-size:34px;font-weight:580;letter-spacing:-.03em"><img src="${av(k)}" style="display:block;margin:0 auto 20px;width:186px;height:186px;border-radius:50%;box-shadow:0 0 0 7px ${k === "recruiter" ? "#46c596" : "rgba(255,255,255,.95)"},0 34px 56px -18px rgba(12,2,60,.7)">${n}</div>`).join("")}</div>`, room); [...g.children].forEach((e, i) => { set(e, { o: 0, y: 260, s: .5 }); to(e, .35 + i * .08, .1, { o: 1 }, "linear"); to(e, .35 + i * .08, .8, { y: 0, s: 1 }, "pop"); to(e, 3.05 + (7 - i) * .025, .42, { y: 900, s: .7 }, "in"); to(e, 3.75, .01, { o: 0 }, "linear"); });
});
/* ---------- 10 · 54–60 s: the price, and the ask ---------- */
scene(54, () => {
  const L = lockup(room); set(L, { x: X - WM * .72 / 2, y: 180, s: .72, o: 0 }); to(L, 0, .15, { o: 1 }, "linear"); to(L, 0, .8, { y: 290 }, "expo");
  const who = add(`<div class="abs" style="left:0;right:0;top:420px;display:flex;justify-content:center;align-items:center;gap:26px;color:#fff"><img src="${av("recruiter")}" style="width:128px;height:128px;border-radius:50%;box-shadow:0 0 0 6px rgba(255,255,255,.95),0 24px 40px -14px rgba(12,2,60,.6)"><span style="font-size:62px;font-weight:600;letter-spacing:-.035em">Selestial Recruiter</span></div>`, room); enter(who, .15, { y: 60 });
  const p = add(`<div class="abs h white" style="left:0;right:0;top:560px;text-align:center;font-size:380px;line-height:1;letter-spacing:-.055em">$49</div>`, room), m = add(`<div class="abs" style="left:0;right:0;top:920px;text-align:center;color:#e2d9ff;font-size:80px;font-weight:580;letter-spacing:-.04em">a month</div>`, room), sm = add(`<div class="abs" style="left:60px;right:60px;top:1028px;text-align:center;color:#d8ccff;font-size:28px;font-weight:500">Texts, emails and extra AI usage are billed separately.</div>`, room);
  pop(p, .85, .7, .35); enter(m, 1.35, { y: 40 }); enter(sm, 1.8, { y: 20 }); burst(X, 760, 1.05, { n: 54, far: 640, parent: room });
  const cta = add(`<div class="abs" style="left:0;right:0;top:1110px;display:flex;justify-content:center"><span class="btn" style="position:relative;background:#fff;color:#4320b4;padding:0 62px;height:138px;border-radius:42px;font-size:54px;font-weight:660;display:flex;gap:18px;box-shadow:0 34px 70px -18px rgba(12,2,60,.7)">Get your AI Recruiter ${icon("arrow-right")}</span></div>`, room), btn = cta.firstElementChild, url = add(`<div class="abs" style="left:0;right:0;top:1282px;text-align:center;color:#fff;font-size:44px;font-weight:540;letter-spacing:-.03em">selestial.io/recruiter</div>`, room);
  pop(btn, 2.65, .7, .6); enter(url, 3.0, { y: 24 }); sweep(btn, 3.7, "139,102,255", .32); hook((t) => { if (t > 3.6) btn.style.scale = (1 + .018 * Math.sin((t - 3.6) * Math.PI * 2)).toFixed(4); });
});
}
