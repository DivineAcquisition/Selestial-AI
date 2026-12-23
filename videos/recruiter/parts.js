/* eslint-disable @typescript-eslint/no-unused-vars -- film.js uses these: they are plain scripts on one page */
/* What the Recruiter film and its ad share: the moving violet, type, and one applicant's story told on the app's own
   screens. Every part takes its place, its size and its times, so the wide film and the tall ad use the same ones. */
const hex = (h) => [1, 3, 5].map((i) => Math.pow(parseInt(h.slice(i, i + 2), 16) / 255, 2.2));
const LOOKS = {
  hero: [[.05, .1, "#5e33e0", 1.1], [.5, .02, "#a78cff", 1], [.98, .1, "#7a50f5", 1], [.1, .95, "#3a1a9c", 1.1], [.62, .62, "#6c40ee", 1.1], [.95, .98, "#2a1272", 1.1]],
  mint: [[.02, .05, "#5a2ddf", 1.2], [.45, .02, "#a78cff", 1], [.98, .05, "#d9f5ea", 1.1], [.05, .95, "#33178e", 1.2], [.6, .7, "#6d42f0", 1], [.98, .92, "#2f9d86", .6]],
  sky: [[.03, .03, "#d9ccff", 1.1], [.5, .1, "#9d7dff", 1], [.98, .05, "#b49cff", 1], [.05, .7, "#7a50f5", 1], [.6, .6, "#6a3df0", 1], [.75, 1, "#2f1585", 1.2]],
  phone: [[.02, .05, "#5a2ddf", 1.2], [.45, .02, "#a78cff", 1], [.98, .05, "#dcd0ff", 1.1], [.05, .95, "#33178e", 1.2], [.6, .7, "#7446f2", 1], [.98, .9, "#5a2fdc", 1]],
  ember: [[.02, .05, "#5a2ddf", 1.2], [.45, .02, "#a78cff", 1], [.98, .05, "#ffe6d6", 1.1], [.05, .95, "#33178e", 1.2], [.6, .7, "#7446f2", 1], [.98, .92, "#e27f58", .55]],
  night: [[.02, .05, "#23105f", 1.2], [.5, -.05, "#5a31d6", 1.1], [.98, .1, "#1d0d50", 1.2], [.05, .98, "#160a3f", 1.2], [.5, .62, "#3f1fa6", 1.1], [.98, .95, "#2a1272", 1.2]],
};
for (const k in LOOKS) LOOKS[k] = LOOKS[k].map(([x, y, c, w]) => [x, y, ...hex(c), w]);
/** Fine grain, so the gradients do not band. */
function grain(c, strength = 10) {
  const D = devicePixelRatio, w = (c.width = W * D), h = (c.height = (H + 8) * D), g = c.getContext("2d"), im = g.createImageData(w, h); let s = 7;
  for (let i = 0; i < im.data.length; i += 4) { s = (s * 16807) % 2147483647; const v = (s / 2147483647) * 2 - 1; im.data[i] = im.data[i + 1] = im.data[i + 2] = v > 0 ? 255 : 0; im.data[i + 3] = Math.abs(v) * strength; } g.putImageData(im, 0, 0);
}
/** The moving violet: `lookAt` lists [second, look, seconds to change]. */
function violet(canvas, lookAt, from = 0) {
  const MW = (canvas.width = W > H ? 160 : 90), MH = (canvas.height = W > H ? 90 : 160), pc = canvas.getContext("2d"), pim = pc.createImageData(MW, MH);
  hook((t) => {
    if (t < from) return; let i = lookAt.length - 1; while (t < lookAt[i][0]) i--;
    const cur = LOOKS[lookAt[i][1]], prev = LOOKS[(lookAt[i - 1] ?? lookAt[i])[1]], k = Ez.soft(clamp((t - lookAt[i][0]) / (lookAt[i][2] ?? 1))), via = hex("#6438ea"), hump = .85 * Math.sqrt(Math.max(0, Math.sin(Math.PI * k)));
    const Q = cur.map((c, n) => c.map((v, m) => { const x = lerp(prev[n][m], v, k); return m > 1 && m < 5 ? lerp(x, via[m - 2], hump) : x; })); Q.forEach((p, n) => { p[0] += .075 * Math.sin(t * .55 + n * 1.9); p[1] += .075 * Math.cos(t * .47 + n * 2.3); });
    const d = pim.data; let q = 0;
    for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) { let u = x / (MW - 1), v = y / (MH - 1); u += .05 * Math.sin(v * 4.2 + t * .4); v += .05 * Math.sin(u * 3.6 + t * .33); let r = 0, g = 0, b = 0, w = 0; for (const p of Q) { const dx = (u - p[0]) * 1.25, dy = v - p[1], e = p[5] / Math.pow(dx * dx + dy * dy + .035, 1.7); r += p[2] * e; g += p[3] * e; b += p[4] * e; w += e; } d[q++] = 255 * Math.pow(r / w, 1 / 2.2); d[q++] = 255 * Math.pow(g / w, 1 / 2.2); d[q++] = 255 * Math.pow(b / w, 1 / 2.2); d[q++] = 255; }
    pc.putImageData(pim, 0, 0);
  });
}
/** Slow lights drifting up; `on(t)` is 0 to 1. */
function dust(box, on) {
  let n = 11; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647;
  const L = Array.from({ length: 34 }, () => { const z = rnd(), d = z > .8 ? 90 + 190 * rnd() : 4 + 12 * z; return { el: add(`<i style="position:absolute;left:0;top:0;width:${d}px;height:${d}px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,${z > .8 ? .13 : .75}) 0,rgba(255,255,255,${z > .8 ? .07 : .3}) 45%,transparent 70%)"></i>`, box), x: rnd() * W, y: rnd() * H, v: 14 + 50 * z, a: rnd() * 6.28 }; });
  hook((t) => { const o = on(t); box.style.opacity = o; box.style.visibility = o ? "inherit" : "hidden"; if (o) for (const p of L) { const y = (((p.y - t * p.v) % (H + 320)) + H + 320) % (H + 320) - 160; p.el.style.transform = `translate(${(p.x + 46 * Math.sin(t * .35 + p.a)).toFixed(2)}px,${y.toFixed(2)}px)`; p.el.style.opacity = .55 + .45 * Math.sin(t * 1.3 + p.a * 3); } });
}
const WM = 354.47, lockup = (parent = stage) => add(`<div class="abs" style="left:0;top:0;transform-origin:0 0"><svg width="${WM}" height="116" viewBox="0 0 ${WM} 116" style="overflow:visible;display:block" fill="#fff"><path transform="translate(8 8)" d="${LOGO.mark}"/><path d="${LOGO.word}"/></svg></div>`, parent);
/** A headline that rises line by line and leaves the same way. The last line is violet, or lavender on dark. */
function head(t0, t1, { x = 96, y, size = 84, lines, eyebrow, sub, white, align = "left", w = 660, at: when = [], lh, parent = stage }) {
  const c = align === "center", el = add(`<div class="abs" style="z-index:12;left:${x}px;top:${y}px;${c ? `width:${W - 2 * x}px;text-align:center` : ""}">${eyebrow ? `<div class="eyebrow" style="margin-bottom:26px;${c ? "justify-content:center;" : ""}${white ? "color:#fff" : ""}"><img src="${av("recruiter")}"><span>${eyebrow}</span></div>` : ""}<div class="h ${white ? "white" : ""}" style="font-size:${size}px;${lh ? `line-height:${lh}` : ""}">${lines.map((l, i) => `<span class="ln"><span class="${i === lines.length - 1 && lines.length > 1 ? (white ? "lav" : "grad") : ""}">${l}</span></span>`).join("")}</div>${sub ? `<div class="sub" style="margin-top:28px;max-width:${w}px;${c ? "margin-left:auto;margin-right:auto;" : ""}${white ? "color:#e2d9ff" : ""}">${sub}</div>` : ""}</div>`, parent);
  if (eyebrow) { const e = $(".eyebrow", el); enter(e, t0, { y: 34, dur: .8 }); to(e, t1, .3, { o: 0 }, "linear"); } if (sub) { const s = $(".sub", el); enter(s, t0 + .45, { y: 30 }); to(s, t1, .3, { o: 0 }, "linear"); }
  $$(".ln > span", el).forEach((l, i) => { set(l, { y: size * 1.45 }); to(l, when[i] ?? t0 + .1 + i * .11, .95, { y: 0 }, "expo"); to(l, t1 + i * .04, .4, { y: -size * 1.5 }, "in"); });
  set(el, { o: 1 }); to(el, t1 + .55, .01, { o: 0 }, "linear"); return el;
}
/** The small cards that pile up: [icon, colours, who, text, x, y, turn, size, second]. They fold into the middle at `fold`. */
const TINT = { am: ["#fff0d4", "#a35c08"], vi: ["#efe9ff", "#4a2bb0"], bl: ["#e2edff", "#2b61c4"], gr: ["#ddf6ea", "#0c7a4d"] };
function pile(list, fold, parent, cy = H / 2) {
  list.forEach(([ic, tint, who, text, x, y, r, s, t], i) => {
    const [bg, fg] = TINT[tint], el = add(`<div class="nt sm abs" style="width:auto;white-space:nowrap;padding-right:30px"><div class="ic" style="background:${bg};color:${fg}">${icon(ic)}</div><div><b>${who}</b><p>${text}</p></div></div>`, parent);
    el.style.left = W / 2 - el.offsetWidth / 2 + "px"; el.style.top = cy - el.offsetHeight / 2 + "px"; el.style.zIndex = 5 + i;
    set(el, { persp: 1500, o: 0, x: x * 1.35, y: y * 1.35 + 60, s: s * 1.9, rx: -28, ry: x / 30, r: r * 2.2 }); to(el, t, .1, { o: 1 }, "linear"); to(el, t, .75, { x, y, s, rx: 0, ry: 0, r }, "expo"); to(el, fold + i * .016, .68, { x: 0, y: 0, s: .1, r: r + 70 * (i % 2 ? 1 : -1) }, "in"); to(el, fold + .6, .1, { o: 0 }, "linear");
  });
}

/* ---------- one applicant's story ---------- */
const PAGE = "#f8f9fe", over = {}; // over.el is set by the film: the layer the cards fly in
const card = (e, wide = 0) => { while (!(e.offsetWidth >= wide && e.offsetHeight > 40 && getComputedStyle(e).borderTopWidth !== "0px")) e = e.parentElement; return e; };
const mid = (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
/** Where an element of a piece is on the piece itself, in frame pixels. */
const on = (p, e) => { const a = e.getBoundingClientRect(), b = p.node.getBoundingClientRect(); return [(a.left - b.left + a.width / 2) * p.z, (a.top - b.top + a.height / 2) * p.z]; };
const swap = (el, t, off, onText) => hook((now) => { const v = now >= t ? onText : off; if (el.textContent !== v) el.textContent = v; });
const applyPhone = (parent) => phone([["form-3a", 1000, PAGE], ["form-3b", 1000, PAGE], ["form-sent", 1000, PAGE]], parent);
/** She taps the days she can work, saves, and it is in: four taps, then the save. The buttons switch between the app's own two looks. */
function apply(ph, [taps, save]) {
  const [a, b, c] = ["form-3a", "form-3b", "form-sent"], da = ph.doc(a), db = ph.doc(b), chip = (d, n) => { const x = $$('[role="checkbox"]', d).find((q) => (q.closest("label") ?? q).textContent.trim() === n); return x.closest("label") ?? x; };
  const picks = [...["Tuesday", "Wednesday", "Thursday", "Saturday"].map((n, i) => [n, taps[i]]), ["78704", taps[3] + .35]].map(([n, t]) => { const e = chip(db, n), o = chip(da, n), looks = [o, e].map((q) => ({ c: q.className, h: q.innerHTML, k: q.getAttribute("aria-checked") })); return { e, t, looks, on: 1 }; });
  const show = (p, on) => { if (p.on === on) return; p.on = on; const l = p.looks[on]; p.e.className = l.c; p.e.innerHTML = l.h; if (l.k) p.e.setAttribute("aria-checked", l.k); };
  picks.forEach((p) => show(p, 0)); picks.slice(0, 4).forEach((p) => { const [x, y] = mid(p.e); tap(ph.pg(b), x, 44 + y, p.t, 26); show(p, 1); }); picks.forEach((p) => show(p, 0)); // each tap is measured with the days before it already picked
  hook((t) => picks.forEach((p) => show(p, t >= p.t + .02 ? 1 : 0))); const hours = $("input[type=number]", db), v = hours.value; hook((t) => { const x = t >= taps[3] + .25 ? v : ""; if (hours.value !== x) hours.value = x; });
  ph.page(b, -1); const s = $$("button", db).find((x) => x.textContent.trim() === "Save and continue"); picks.forEach((p) => show(p, 1)); const [sx, sy] = mid(s); picks.forEach((p) => show(p, 0)); tap(ph.pg(b), sx, 44 + sy, save); ph.page(c, save + .06); $$("main > *, main section, main > div > *", ph.doc(c)).slice(0, 3).forEach((e, i) => enter(e, save + .08 + i * .06, { y: 20, dur: .6 }));
}
/** The new applicant's line in the list. */
const rowPart = (z, width = 620) => piece("rec-list", (d) => T(d, "Camila Reyes", "li"), { h: 1400, width, z, r: 14, parent: over.el });
/** Recruiter's reading of her application, in one column. `lean` leaves out the small print, for a phone-sized picture. */
const screenPart = (z, crop, { width = 600, lean = false } = {}) => piece("rec-screen", (d) => { let e = $$("a", d).filter((x) => x.textContent.trim() === "Camila Reyes").at(-1); while (e.offsetWidth < 1000) e = e.parentElement; return card(e, 1000); }, { h: 2600, width, z, crop, r: 16, parent: over.el, prep: (e) => { e.style.background = "#fff"; $$(".grid", e).filter((g) => g.children.length === 2 && g.offsetWidth > 400 && getComputedStyle(g).gridTemplateColumns.includes(" ")).forEach((g) => (g.style.gridTemplateColumns = "1fr")); $("dl", e).style.display = "none"; T(e.ownerDocument, "Missing: When").style.display = "none"; $$("button", e).forEach((b) => /^(Screen again|Hold|Decline|Ask the)/.test(b.textContent.trim()) && (b.style.display = "none")); if (lean) $$("p", e).filter((x) => /^(From The application|Recruiter suggests; you)/.test(x.textContent.trim())).forEach((x) => (x.style.display = "none")); } });
/** Each requirement is met in turn, with her own answer beside it; then you invite her. */
function screen(p, t0, marks, invite, ptr) {
  const e = p.node, read = card($$("p", e).find((x) => /Recruiter's reading/.test(x.textContent)), 200), rows = $$("ul > li", e), bars = $$("span", e).filter((x) => /bg-success/.test(x.className) && x.offsetHeight < 9), n = $$("span", e).find((x) => /^\d of 3$/.test(x.textContent.trim()));
  hook((t) => { const v = marks.filter((m) => t >= m).length + " of 3"; if (n.textContent !== v) n.textContent = v; }); bars.forEach((b, i) => { b.style.transformOrigin = "0 50%"; set(b, { sx: 0 }); to(b, marks[i], .45, { sx: 1 }, "expo"); });
  rows.forEach((r, i) => { enter(r, t0 + .35 + i * .1, { y: 46, dur: .8 }); const chip = $$("span", r).find((x) => x.textContent.trim() === "Meets"); chip.style.display = "inline-flex"; pop(chip, marks[i], .5, .3); const q = $("blockquote", r); enter(q, marks[i] + .08, { y: 0, x: -18, dur: .5 }); hook((t) => { const k = clamp((t - marks[i]) / .25); r.style.background = `rgba(70,197,150,${.11 * k})`; }); });
  pop(read, marks[2] + .55, .6, .9); const b = $$("button", e).find((x) => x.textContent.trim() === "Invite to interview"); set(b, { s: 1 }); to(b, invite - .08, .08, { s: .94 }, "out"); to(b, invite, .3, { s: 1 }, "pop"); return on(p, b);
}
const interviewPhone = (parent) => phone([["iv-open", 1200, PAGE], ["iv-booked", 1200, PAGE]], parent);
function pickTime(ph, t) { const b = $$("button", ph.doc("iv-open")).find((x) => /10:00 AM to 10:30/.test(x.textContent)), [x, y] = mid(b); $$("button", ph.doc("iv-open")).slice(0, 9).forEach((e, i) => enter(e, t - 1.75 + i * .05, { y: 26, dur: .6 })); tap(ph.pg("iv-open"), x, 44 + y, t); ph.page("iv-booked", t + .06); const d = ph.doc("iv-booked"), c = card(T(d, "You're booked"), 200); pop(c, t + .1, .6, .8); }
/** Her time on the interview board. */
const bookedPart = (z) => piece("rec-interviews", (d) => { let e = $$("*", d).filter((x) => !x.children.length && x.textContent.trim() === "Camila Reyes")[0]; return card(e, 200); }, { h: 1500, z, r: 10, parent: over.el });
/** The offer waits for you, and only you. */
const offerPart = (z, { width = 700 } = {}) => piece("rec-approve", (d) => T(d, "Send Camila Reyes an offer", "article"), { h: 5200, width, z, r: 14, parent: over.el, prep: (e) => { const x = $$("button", e).find((b) => /Alternatives/.test(b.textContent)); if (x) x.style.display = "none"; const box = $('[role="checkbox"]', e); if (box) box.style.display = "none"; } });
/** Hold to approve: the button fills while it is held. */
function hold(p, t, dur = .8) { const b = $$("button", p.node).find((x) => /Hold to approve/.test(x.textContent)); b.style.position = "relative"; b.style.overflow = "hidden"; const f = p.doc.createElement("i"); f.style.cssText = "position:absolute;inset:0;background:rgba(255,255,255,.34);transform-origin:0 50%"; b.append(f); set(f, { sx: 0 }); to(f, t, dur, { sx: 1 }, "linear"); to(f, t + dur + .1, .2, { o: 0 }, "linear"); set(b, { s: 1 }); to(b, t - .08, .1, { s: .96 }, "out"); to(b, t + dur, .35, { s: 1 }, "pop"); return on(p, b); }
const offerPhone = (parent) => phone([["offer-open", 1500, PAGE], ["offer-yes", 1500, PAGE]], parent);
function accept(ph, t) { const b = $$("button", ph.doc("offer-open")).find((x) => x.textContent.trim() === "Accept offer"), [x, y] = mid(b); tap(ph.pg("offer-open"), x, 44 + y, t); ph.page("offer-yes", t + .06); pop(card(T(ph.doc("offer-yes"), "You accepted this offer"), 200), t + .1, .6, .8); }
/** Her onboarding, item by item, until it waits for your okay. */
const onboardPart = (z, crop, { width = 560, lean = false } = {}) => piece("rec-onb-done", (d) => { let e = $$("a", d).find((x) => x.textContent.trim() === "Camila Reyes"); while (e.offsetWidth < 520) e = e.parentElement; return card(e, 520); }, { h: 2400, width, z, crop, r: 16, parent: over.el, prep: (e) => { e.style.background = "#fff"; card($$("*", e).find((x) => !x.children.length && x.textContent.trim() === "Portal and messages"), 400).style.display = "none"; $$("p", e).filter((x) => /^(Confirmed by|Next: Every|A person records)/.test(x.textContent.trim())).forEach((x) => (x.style.display = "none")); $$("*", e).filter((x) => !x.children.length && /^Confirmed by/.test(x.textContent.trim())).forEach((x) => (x.style.display = "none")); if (lean) $$("p", e).filter((x) => /^(Every item needed|House Cleaner)/.test(x.textContent.trim())).forEach((x) => (x.style.display = "none")); } });
function onboard(p, t0, each, okay) {
  const e = p.node, chips = $$("span", e).filter((x) => /^(Approved|On their record)$/.test(x.textContent.trim()) && !x.children.length), ring = $("svg", e), num = $("text", ring), arc = $$("circle", ring).at(-1), len = arc.getTotalLength(), boxes = $$('[role="checkbox"]', e), state = $$("span", e).find((x) => x.textContent.trim() === "Ready for your approval"), at0 = (i) => t0 + i * each;
  chips.forEach((c, i) => { const row = c.closest("li") ?? c.parentElement; enter(row, t0 - .75 + i * .04, { y: 22, dur: .6 }); c.style.display = "inline-flex"; pop(c, at0(i), .45, .3); });
  boxes.forEach((b) => { const row = b.closest("li") ?? b.parentElement, i = chips.findIndex((c) => (c.closest("li") ?? c.parentElement).contains(b) || row.contains(c)); pop(b, at0(Math.max(0, i)), .4, .4); });
  arc.style.strokeDasharray = len; hook((t) => { const k = clamp((t - t0) / (each * (chips.length - 1) + .2)), v = Math.min(10, chips.filter((_, i) => t >= at0(i)).length); arc.style.strokeDashoffset = len * (1 - k); if (num.textContent !== v + "/10") num.textContent = v + "/10"; });
  state.style.display = "inline-flex"; pop(state, at0(chips.length) + .1, .5, .4); const b = $$("button", e).find((x) => x.textContent.trim() === "Approve readiness"), foot = b.previousElementSibling ?? b; enter(b, at0(chips.length) + .2, { y: 18, dur: .5 }); if (foot !== b) enter(foot, at0(chips.length) + .1, { y: 18, dur: .5 }); return on(p, b);
}
/** She is on the team. The card stops above its last line, which is about a pay record the demo leaves out. */
const readyPart = (z) => piece("rec-cleaners", (d) => $$("button", d).find((x) => /^CR/.test(x.textContent.trim()) && x.offsetHeight > 150), { h: 1100, z, r: 14, crop: 104, parent: over.el, prep: (e) => { e.style.background = "#fff"; } });
