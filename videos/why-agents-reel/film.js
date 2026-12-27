/* Why every cleaning company needs AI agents, told by the owner: a 57 s vertical reel. Times are seconds of the cut (words.js).
   Each thing he lists is shown on the live app's or site's own screen, with sample data. He names three other products; the picture does not. */
const DURATION = 57.4, O = { parent: over.el }, STAGE = { ...FULL, s: 1, x: 0, y: 262, drop: 0 };
Object.assign(REEL, { room: (t) => t < 6.6 || (t > 13.4 && t < 19) || t > 37.6, me: (t) => t < 53.75, dark: (t) => (t > 13.95 && t < 18.35) || (t > 46.2 && t < 53.05) });
violet($("#hue"), [[0, "phone"], [6, "hero", 1], [13, "phone", 1], [18, "hero", 1], [30, "phone"], [46, "hero", 1]], 8); dust($("#dust"), (t) => Math.max(clamp((t - 6.4) / .5) * (1 - clamp((t - 13.4) / .3)), clamp((t - 18.8) / .5) * (1 - clamp((t - 37.6) / .3)), clamp((t - 53.3) / .5)));
const M = { parent: mid0, z: 1.98 }, card = (find, crop, page, z = 1.98) => piece(page, find, { w: 440, h: 1900, z, r: 28, crop, parent: mid0 });
const beats = [
  [word("like") - .1, "sales", "Follows up with leads", block("site-sales", "Stops when they answer", 1.98, { ...M, crop: 226 })],
  [word("sending") - .1, "sales", "Quotes and proposals", card((d) => { let e = T(d, "Marcus and Priya"); while (!/Continue to booking/.test(e.textContent)) e = e.parentElement; return e; }, 236, "quotes")],
  [word("doing") - .1, "sales", "Live conversations", block("site-sales", "Answers every text", 1.98, { ...M, crop: 232 })],
  [word("making") - .1, "retention", "Past customers", block("site-retention", "Reconnects with the quiet ones", 1.98, { ...M, crop: 236 })],
  [word("doing", 1) - .1, "prospector", "Commercial outreach", card((d) => T(d, "See who wrote back", "section"), 236, "prospector")],
  [word("even") - .1, "marketing", "Drafts campaigns", block("site-marketing", "Builds the whole campaign", 1.98, { ...M, crop: 236 })],
  [word("hiring") - .1, "recruiter", "Hires cleaners", block("site-recruiter", "Sorts your inbox by who fits", 1.98, { ...M, crop: 236 })],
  [word("making", 1) - .15, "dispatch", "24/7 coverage", block("site-dispatch", "Finds the gap early", 1.98, { ...M, crop: 236 })]];
window.FAST = [[0, .4], [3.6, 4.6], [5.8, 7], [9.4, 10.6], [13.3, 15], [18, 18.6], ...beats.map(([t]) => [t - .35, t + .6]), [37.4, 38.4], [40, 41], [41.4, 42.3], [44.6, 45.4], [45.8, 47.2], [49.4, 50.6], [52.8, 54.6]];
window.DURATION = DURATION;
window.ready = Promise.all([document.fonts.load("600 20px Geist"), document.fonts.load("500 20px Geist"), ...loading]).then(() => { scenes(); return Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); }).then(() => window.seek(0));

function scenes() {
captions(); set($("#alarm"), { o: 0 });
const go = (t, to_, dur = .8, ez = "glide") => to(me, t, dur, to_, ez), cutTo = (t, a, b, dur) => { to(me, t, .001, { ...FULL, drop: 0, ...a }, "linear"); to(me, t + .002, dur, b, "linear"); };

/* ---------- 0–5.9 s: the point ---------- */
set(me, { ...FULL, ...at1, drop: 0 }); to(me, .01, 5.8, { s: 1.08, x: -40, y: -58 }, "linear");
say(-1, 5.7, "Every cleaning company|*needs_AI_agents.*", { y: 250, size: 98, step: 0 });
{ const b = add(`<div class="bar">${["sales", "dispatch", "recruiter", "prospector", "customer-care", "quality", "retention", "marketing"].map((a) => `<img src="${av(a)}">`).join("")}</div>`, over.el), t = word("ai") - .2; set(b, { o: 0, y: 220, s: .7 }); to(b, t, .08, { o: 1 }, "linear"); to(b, t, .6, { y: 0, s: 1 }, "pop"); $$("img", b).forEach((e, i) => pop(e, t + .12 + i * .06, .45, .2)); to(b, 5.65, .3, { y: 700 }, "in"); to(b, 6, .01, { o: 0 }, "linear"); }

/* ---------- 5.9–13.6 s: out of control, then handled ---------- */
set(ink, { ...disc(CX, 900, 0), o: 1 }); to(me, 5.9, .7, { s: 1, x: 0, y: 0 }, "expo"); to(ink, 5.9, .65, disc(CX, 960, 1240), "soft"); to(me, 6.55, .7, { y: 150 }, "soft"); to(me, 7.26, 6.2, { s: 1.04, x: -22, y: 132 }, "linear");
say(word("operational") - .1, 9.35, "Operational|*control?*", { y: 226, size: 128 }); say(word("ai", 1) - .1, 13.4, "AI agents|*bring_it_back.*", { y: 226, size: 128 });
[["Who’s on the 9 AM?", 20, 560, -9], ["Where’s my quote?", 730, 600, 8], ["Jo called out", 26, 740, 7], ["Any openings?", 772, 780, -8], ["Did we follow up?", 16, 920, -6], ["Who’s hiring?", 790, 950, 9]].forEach(([w, x, y, r], i) => { const e = add(`<div class="bub"><em>${icon("check")}</em>${w}</div>`, mid0), L = i % 2 === 0; e.style.cssText += `;top:${y}px;${L ? `left:${x}px` : `right:${W - x - 334}px`};font-size:36px`; const t = word("actually") + i * .15, u = word("ai", 1) - .15 + i * .08; set(e, { o: 0, s: .3, r: r * 3, x: 0, y: 60 }); to(e, t, .06, { o: 1 }, "linear"); to(e, t, .5, { s: 1, r, y: 0 }, "pop"); hook((n) => { if (n > t + .5 && n < u) e.style.rotate = 2.2 * Math.sin((n - t) * 9 + i) + "deg"; else e.style.rotate = ""; const k = Ez.expo(clamp((n - u) / .4)); e.firstElementChild.style.width = 46 * k + "px"; e.style.background = k > .5 ? "#d9f7e6" : "#fff"; }); to(e, u, .5, { r: 0 }, "pop"); to(e, 13.3 + i * .03, .3, { x: L ? -460 : 460 }, "in"); to(e, 13.85, .01, { o: 0 }, "linear"); });

/* ---------- 13.6–18.5 s: every day ---------- */
to(ink, 13.35, .3, { o: 0 }, "linear"); go(13.4, RIGHT); say(word("mainly"), 18.2, "Every day,|*start_to_finish*", { y: 226, size: 108, dark: 1, parent: over.el });
[["8 AM", "Shift covered"], ["10 AM", "Quote sent"], ["2 PM", "Applicant screened"], ["6 PM", "Past customer texted"]].forEach(([h, w], i) => { const e = add(`<div class="li ok2" style="left:44px;top:${506 + i * 174}px;width:480px;height:150px;gap:16px;padding:0 22px;font-size:38px"><em style="width:60px;height:60px;font-size:34px">${icon("check")}</em><div><span style="display:block;font-size:30px;font-weight:500;color:#5b5670;letter-spacing:-.03em">${h}</span>${w}</div></div>`, over.el), t = [word("agents", 2), word("execute"), word("day-to-day"), word("tasks")][i]; set(e, { o: 0, x: -540 }); to(e, t, .06, { o: 1 }, "linear"); to(e, t, .6, { x: 0 }, "expo"); pop($("em", e), t + .25, .45, .2); to(e, 18.15 + i * .03, .3, { x: -720 }, "in"); to(e, 18.6, .01, { o: 0 }, "linear"); });

/* ---------- 18.5–37.7 s: eight jobs, eight screens ---------- */
to(ink, 18.25, .001, { ...disc(CX, 1000, 0), o: 1 }, "linear"); to(ink, 18.26, .6, disc(CX, 960, 1240), "soft"); go(18.2, { ...FULL, s: 1, x: 0, y: 0 }, .6, "expo"); to(me, 18.75, .5, { y: 262 }, "soft"); to(me, 19.26, 18.1, { s: 1.05, x: -28, y: 240 }, "linear");
{ const END = 37.55, seg = add(`<div class="seg">${beats.map(() => "<u><i></i></u>").join("")}</div>`, over.el); set(seg, { o: 0 }); to(seg, 18.8, .2, { o: 1 }, "linear"); to(seg, END - .1, .2, { o: 0 }, "linear"); hook((t) => { if (t < 18.5 || t > 38) return; $$("i", seg).forEach((e, i) => { const a = beats[i][0], b = beats[i + 1]?.[0] ?? END; e.style.width = 100 * clamp((t - a) / (b - a)) + "%"; }); });
  beats.forEach(([t, who, name, p], i) => { const b = (beats[i + 1]?.[0] ?? END) - .12, L = i % 2; show(p, CX, 528, t, b, { from: i ? (L ? "right" : "left") : "down", to: i === 7 ? "up" : L ? "left" : "right" }); const j = add(`<div class="job"><img src="${av(who)}">${name}</div>`, over.el); set(j, { o: 0, y: 40, s: .7 }); to(j, t + .1, .06, { o: 1 }, "linear"); to(j, t + .1, .45, { y: 0, s: 1 }, "pop"); to(j, b, .16, { o: 0, y: -40 }, "in"); });
  tag(19, END - .1, 1470, "Example company, sample data", 0); $$(".tag", over.el).at(-1).style.cssText += ";font-size:32px;color:#fff;text-shadow:0 2px 12px rgba(8,2,30,.8)"; }

/* ---------- 37.7–45.9 s: most of it ---------- */
to(ink, 37.5, .35, { o: 0 }, "linear"); cutTo(37.62, at2, { s: 1.17, x: -84, y: -120 }, 3.7);
{ const R = 350, g = add(`<svg style="position:absolute;left:${CX - 420}px;top:300px" width="840" height="840" fill="none" stroke-width="54" stroke-linecap="round"><circle cx="420" cy="420" r="${R}" stroke="rgba(255,255,255,.22)"/><circle id="most" cx="420" cy="420" r="${R}" stroke="#8b5cff" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1" transform="rotate(-90 420 420)"/></svg>`, mid0), t = word("agents", 3) - .2; set(g, { o: 0, s: .7 }); to(g, t, .15, { o: 1 }, "linear"); to(g, t, .7, { s: 1 }, "expo"); hook((n) => { if (n > 38 && n < 42) $("#most", g).setAttribute("stroke-dashoffset", 1 - .84 * Ez.expo(clamp((n - t - .15) / 1.3))); }); to(g, 41.1, .25, { o: 0, s: 1.3 }, "in");
  say(word("agents", 3) - .1, 41.1, "Agents do *the_most*", { y: 236, size: 108 }); }
cutTo(41.36, at1, { s: 1.08, x: -40, y: -58 }, 4.4); say(word("missing") - .1, 43.25, "Most are|*missing_out*", { y: 236, size: 140 }); say(word("leveraging") - .05, 45.6, "Use AI|the *right_way*", { y: 236, size: 140, at: [word("leveraging"), word("ai", 3), word("right") - .1, word("right")] });

/* ---------- 45.9–53.1 s: made for cleaning ---------- */
go(45.75, LEFT); say(word("platforms") - .1, 49.45, "Can your software|*do this?*", { y: 226, size: 104, dark: 1, parent: over.el }); say(word("right", 1) - .1, 52.9, "What cleaning companies|*actually_need*", { y: 226, size: 88, dark: 1, parent: over.el });
[["sales", "Quote and follow up"], ["dispatch", "Fill an open shift"], ["recruiter", "Screen applicants"], ["retention", "Win customers back"]].forEach(([a, w], i) => { const e = add(`<div class="li" style="left:560px;top:${506 + i * 174}px;width:480px;height:150px;font-size:40px;gap:18px;padding:0 20px"><img src="${av(a)}" style="width:84px;height:84px"><div>${w}</div><em style="margin-left:auto;background:#12835f;color:#fff;width:54px;height:54px;font-size:30px">${icon("check")}</em></div>`, over.el), t = word("platforms") + .1 + i * .55; set(e, { o: 0, x: 560 }); to(e, t, .06, { o: 1 }, "linear"); to(e, t, .6, { x: 0 }, "expo"); pop($("em", e), word("specific") + i * .22, .45, .2); to(e, 52.9 + i * .03, .3, { x: 720 }, "in"); to(e, 53.4, .01, { o: 0 }, "linear"); });

/* ---------- the card at the end ---------- */
to(ink, 53.0, .001, { ...disc(300, 900, 0), o: 1 }, "linear"); to(ink, 53.02, .7, disc(CX, 960, 1240), "soft"); to(me, 53.15, .5, { drop: 1500 }, "in");
{ const L = lockup(over.el), z = 1.7; set(L, { x: CX - WM * z / 2, y: 980, s: z, o: 0 }); to(L, 53.6, .15, { o: 1 }, "linear"); to(L, 53.6, .8, { y: 700 }, "expo"); say(53.95, 99, "*8_AI_agents*|for cleaning companies", { y: 960, size: 84, parent: over.el }); say(54.4, 99, "Link in bio", { y: 1180, size: 56, parent: over.el }); }
}
