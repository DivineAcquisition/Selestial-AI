/* Fourteen things need you today. Only two of them really do. One thread, one ride, and the two that are left. */
window.DURATION = 40.5;
window.FAST = [[0, 2.1], [2.6, 3.7], [4.2, 5.5], [6.1, 7.0], [7.3, 8.1], [8.5, 9.5], [9.8, 10.5], [10.9, 11.9], [12.1, 13.5], [13.8, 14.5], [14.9, 15.5], [16.2, 17.2], [18.3, 19.5], [21.0, 22.2], [22.9, 24.3], [24.5, 25.4], [26.4, 27.3], [29.3, 31.2], [31.9, 33.4]];

/* ---------- the day: fourteen cards on a wall, in the order the thread meets them ---------- */
// [column, row, who it's from, what it says, which agent, how it ends, the second the thread reaches it]
const DAY = [
  [0, 0, "Erin, new customer", "How much for a 3 bed, 2 bath?", "sales", "$185, sent", 5.4],
  [1, 0, "Erin, new customer", "Friday at 9 works!", "sales", "Booked", 6.95],
  [1, 1, "Tuesday’s quote", "No reply since Tuesday", "sales", "Followed up", 8.0],
  [0, 1, "Jo, cleaner", "So sorry, I can’t make 9 AM", "dispatch", "Priya’s in", 9.45],
  [0, 2, "Saturday, 1 PM", "Nobody’s on this clean yet", "dispatch", "Luis said yes", 10.45],
  [1, 2, "Mark, customer", "Can you do 20% off?", null],
  [1, 3, "Dana, client", "Can we move Friday?", "customer-care", "Monday, 10 AM", 11.85],
  [0, 3, "Nora, client", "What time are you coming?", "customer-care", "Answered", 12.65],
  [0, 4, "Lee, client", "Can you resend my invoice?", "customer-care", "Link sent", 13.35],
  [1, 4, "Kim, applicant", "Stopped halfway through", "recruiter", "Interview booked", 14.5],
  [1, 5, "Ana, applicant", "The interview went well", null],
  [0, 5, "Hiring inbox", "3 new applicants overnight", "recruiter", "Screened", 15.45],
  [0, 6, "12 Elm Street", "Bathroom photo is missing", "quality", "Photo’s in", 17.15],
  [1, 6, "Sam, past client", "Hasn’t booked since October", "retention", "Checked in", 19.45],
];
const CW = 560, CH = 150, CX = [-296, 296], RY = 180, px = (i) => CX[DAY[i][0]] + [-8, 12, -14, 10, -4, 9, -10][DAY[i][1]], py = (i) => (DAY[i][1] - 3) * RY + (DAY[i][0] ? 26 : 0);
const FY = REEL ? 960 : 850, OVER = REEL ? 0.82 : 0.735, OY = REEL ? 58 : -66, TOP = L.hy;

/* ---------- the camera: one point of the wall, how close, how tilted ---------- */
const CAM = set(document.createElement("i"), { cx: 0, cy: -OY, zoom: OVER * 0.94, roll: -2.2 });
const camera = (t) => ({ x: val(CAM, "cx", t) + Math.sin(t * 0.9) * 5, y: val(CAM, "cy", t) + Math.cos(t * 0.7) * 5, z: val(CAM, "zoom", t), a: ((val(CAM, "roll", t) + Math.sin(t * 0.6) * 0.25) * Math.PI) / 180 });
const onScreen = (c, x, y) => { const dx = (x - c.x) * c.z, dy = (y - c.y) * c.z; return [W / 2 + dx * Math.cos(c.a) - dy * Math.sin(c.a), FY + dx * Math.sin(c.a) + dy * Math.cos(c.a)]; };
const wire = document.createElement("canvas"); wire.width = W; wire.height = H; wire.className = "abs"; const veil = el("", `left:0;top:0;width:${W}px;height:${H}px;-webkit-mask-image:linear-gradient(transparent ${TOP + 168}px,#000 ${TOP + 232}px,#000 ${REEL ? 1560 : 1262}px,transparent ${REEL ? 1625 : 1304}px)`); // nothing shows behind the words
veil.append(wire); const pen = wire.getContext("2d");
const wall = el("", "left:0;top:0;width:0;height:0;transform-origin:0 0", veil);
hook((t) => { const c = camera(t); wall.style.transform = `translate(${W / 2}px,${FY}px) rotate(${c.a}rad) scale(${c.z}) translate(${-c.x}px,${-c.y}px)`; wall.style.visibility = t < 24.45 ? "visible" : "hidden"; });
to(CAM, 0, 2.5, { zoom: OVER, roll: 0 }, "out");

/* ---------- the thread: eight lines, lit as far as the work has got ---------- */
const TASKS = DAY.map((d, i) => i).filter((i) => DAY[i][4]), hold = (i) => [px(i) - CW / 2 - 12, py(i) - CH / 2 + 8];
const knots = [[-900, py(0) - 420], [-620, py(0) - 300], ...TASKS.map(hold), [700, py(13) + 330], [1100, py(13) + 420]];
const thread = [], stops = []; // points, and where each task sits on them
for (let k = 1; k < knots.length - 2; k++) { const [a, b, c, d] = [knots[k - 1], knots[k], knots[k + 1], knots[k + 2]]; if (k > 1 && k - 2 < TASKS.length) stops.push(thread.length); for (let s = 0; s < 90; s++) { const u = s / 90; thread.push([0, 1].map((q) => 0.5 * (2 * b[q] + (c[q] - a[q]) * u + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * u * u + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * u ** 3))); } }
const HEAD = set(document.createElement("i"), { at: 0, lit: 0, all: 0 });
TASKS.forEach((i, n) => { const t = DAY[i][6], back = n ? Math.min(0.85, t - DAY[TASKS[n - 1]][6] - 0.25) : 1.1; to(HEAD, t - back, back, { at: stops[n] }, "soft"); });
to(HEAD, 20.9, 1.0, { at: thread.length - 1 }, "in"); to(HEAD, 2.5, 1.2, { lit: 1 }, "out"); to(HEAD, 22.95, 0.7, { lit: 0 }, "in");
const normal = (j) => { const a = thread[Math.max(0, j - 2)], b = thread[Math.min(thread.length - 1, j + 2)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; }, norms = thread.map((_, j) => normal(j));
hook((t) => { pen.clearRect(0, 0, W, H); const lit = val(HEAD, "lit", t); if (lit < 0.01 || t > 23.8) return; const c = camera(t), at = val(HEAD, "at", t); pen.lineCap = pen.lineJoin = "round";
  for (let n = 0; n < 8; n++) { const o = (n - 3.5) * 9.5, pts = thread.map((p, j) => onScreen(c, p[0] + norms[j][0] * o, p[1] + norms[j][1] * o)), run = (a, b, style, w) => { if (b - a < 2) return; pen.beginPath(); for (let j = a; j < b; j++) j === a ? pen.moveTo(...pts[j]) : pen.lineTo(...pts[j]); pen.strokeStyle = style; pen.lineWidth = w; pen.stroke(); };
    const end = Math.round(at); run(0, thread.length, `rgba(255,255,255,${0.2 * lit})`, 2.4 * c.z); run(0, end, `rgba(255,255,255,${0.78 * lit})`, 3.2 * c.z); run(Math.max(0, end - 70 - n * 6), end, `rgba(255,255,255,${lit})`, 5 * c.z); } });

/* ---------- each card ---------- */
const TILT = [-1.6, 1.1, -0.8, 1.7, 0.9, -1.4, 1.3, -1.1, 1.5, -0.7, 1.2, -1.5, 0.8, -1.2], FROM = [[-900, -500], [900, -620], [1100, 100], [-1100, 300], [-700, 900], [800, 1000], [1200, 500], [-1200, -200], [-900, 1000], [700, 1100], [1200, -300], [-1100, 700], [-300, 1300], [500, 1300]];
const lands = (i) => -0.95 + [0, 3, 6, 1, 9, 4, 11, 7, 2, 12, 8, 5, 13, 10][i] * 0.172, KEEP = [5, 10];
const face = (from, what, chip) => `<div class="face"><p class="from"><span>${from}</span>${chip}</p><p class="what">${what}</p></div>`;
DAY.forEach(([, , from, what, who, done, t], i) => {
  const k = el(`${face(from, what, `<span class="chip rd">Needs you</span>`)}${who ? "" : `<div class="back">${mark(92)}</div>`}`, `left:${px(i) - CW / 2}px;top:${py(i) - CH / 2}px`, wall, "thing"), at = lands(i);
  set(k, { persp: 1400, x: FROM[i][0], y: FROM[i][1], s: 1.9, r: TILT[i] * 14, ry: 0, o: 0, b: 10 }); to(k, at, 0.12, { o: 1 }, "linear"); to(k, at, 0.62, { x: 0, y: 0, s: 1, r: TILT[i], b: 0 }, "air");
  if (!who) { // the two nobody can take: face down until the end
    const b = k.querySelector(".back"), turn = 2.7 + KEEP.indexOf(i) * 0.24; to(k, turn, 0.75, { ry: 180 }, "glide"); hook((s) => { const over = val(k, "ry", s) > 90; b.style.visibility = over ? "inherit" : "hidden"; b.style.transform = "scaleX(-1)"; k.style.zIndex = 6; }); to(k, turn, 0.3, { s: 1.16 }, "out"); to(k, turn + 0.32, 0.6, { s: 1 }, "set"); return;
  }
  const chip = k.querySelector(".chip"); to(k, 2.7, 0.5, { o: 0.5 }, "out"); to(k, t - 0.75, 0.4, { o: 1 }, "out");
  to(k, t, 0.09, { s: 1.07, r: 0 }, "out"); to(k, t + 0.09, 0.6, { s: 1, r: TILT[i] * 0.3 }, "set"); let was; hook((s) => { const on = s >= t; if (on !== was) { was = on; chip.className = `chip ${on ? "gr" : "rd"}`; chip.innerHTML = on ? `${tick(25)}${done}` : "Needs you"; } });
  const halo = el("", "inset:-7px;border-radius:38px;border:7px solid #fff;box-shadow:0 0 40px rgba(255,255,255,.85)", k); set(halo, { o: 0, s: 1 }); to(halo, t, 0.06, { o: 1 }, "linear"); to(halo, t + 0.1, 0.6, { o: 0, s: 1.05 }, "out");
  const badge = el(av(who, 84), `left:-48px;top:-30px;width:84px;height:84px;border-radius:50%;box-shadow:0 10px 20px -8px rgba(14,3,60,.6)`, k); set(badge, { s: 0, o: 1 }); to(badge, t + 0.02, 0.5, { s: 1 }, "set");
  ripple(wall, px(i) - CW / 2 - 12, py(i) - CH / 2 + 8, t);
  const n = TASKS.indexOf(i), fall = 22.95 + n * 0.035; to(k, fall, 0.75, { y: 1500, r: TILT[i] * 9 }, "in"); to(k, fall + 0.45, 0.3, { o: 0 }, "linear");
});

/* ---------- the ride ---------- */
const near = REEL ? 1.5 : 1.46, lean = [1.4, -1.6, 1.2, -1.4, 1.6, -1.8, 1.3, -1.2, 1.7, -1.3, 1.1, -1.5];
TASKS.forEach((i, n) => { const t = DAY[i][6], d = n ? Math.min(1.0, t - DAY[TASKS[n - 1]][6] - 0.18) : 1.3; to(CAM, t - d - 0.02, d, { cx: px(i) - 14, cy: py(i), roll: lean[n] }, "soft"); });
to(CAM, 4.1, 1.28, { zoom: near }, "soft"); to(CAM, 12.0, 1.5, { zoom: near * 0.9 }, "soft"); to(CAM, 16.2, 0.95, { zoom: near * 1.06 }, "soft"); to(CAM, 21.0, 1.15, { cx: 0, cy: -OY, zoom: OVER, roll: 0 }, "glide");
{ // the agent at the front of the thread
  const h = el("", "left:0;top:0;width:0;height:0;z-index:20", wall), im = el("", "left:-52px;top:-52px;width:104px;height:104px;border-radius:50%;box-shadow:0 0 0 7px rgba(255,255,255,.35),0 0 60px 12px rgba(255,255,255,.5)", h); const turns = []; let last = null;
  TASKS.forEach((i, n) => { const who = DAY[i][4]; if (who !== last) turns.push([n ? DAY[TASKS[n - 1]][6] + 0.28 : 0, who]); last = who; }); swap(im, turns.map(([t, who]) => [t, av(who, 104)])); set(im, { s: 0, o: 1, ry: 0, persp: 500 }); to(im, 4.3, 0.5, { s: 1 }, "set"); turns.slice(1).forEach(([t], n) => to(im, t - 0.14, 0.5, { ry: 360 * (n + 1) }, "soft")); to(im, 21.5, 0.3, { s: 0 }, "in");
  hook((t) => { const p = thread[Math.min(thread.length - 1, Math.round(val(HEAD, "at", t)))]; h.style.transform = `translate(${p[0] - 2}px,${p[1] - 2}px)`; }); }

/* ---------- the gradient behind it ---------- */
set(LOOK, { light: -0.16, slide: 0 }); hook((t) => { if (t < 23) LOOK.dataset.y = val(CAM, "cy", t); }); to(LOOK, 0, 4.2, { slide: 0.3 }, "linear"); to(LOOK, 4.2, 16.8, { slide: 3.2 }, "linear"); to(LOOK, 21, 2, { slide: 3.5 }, "out"); to(LOOK, 23.2, 8, { slide: 4.1 }, "linear"); to(LOOK, 23.2, 1.2, { light: -0.04 }, "soft");
const shade = el("", `left:0;top:0;width:${W}px;height:${TOP + 420}px;background:linear-gradient(rgba(29,10,99,.9),rgba(29,10,99,.72) 58%,transparent)`); set(shade, { o: 1 }); to(shade, 22.65, 0.5, { o: 0 });

/* ---------- the number and what is said ---------- */
const num = el("", `left:30px;top:${TOP + 14}px;width:276px;font-size:226px`, stage, "count"); set(num, { s: 1, y: 0, o: 1 });
const hits = TASKS.map((i) => DAY[i][6]), TAP = [29.55, 30.45];
live(num, (t) => String(t < 2.4 ? Math.max(1, DAY.filter((_, i) => t >= lands(i) + 0.34).length) : 14 - hits.filter((h) => t >= h).length - TAP.filter((h) => t >= h + 0.1).length));
hook((t) => { const k = clamp((t - 23.25) / 0.5); num.style.color = `rgb(${[lerp(255, 104, k), lerp(255, 56, k), lerp(255, 239, k)].map(Math.round).join()})`; });
[...hits, ...TAP.map((t) => t + 0.1)].forEach((t) => { to(num, t, 0.07, { s: 1.12, y: 8 }, "out"); to(num, t + 0.07, 0.4, { s: 1, y: 0 }, "set"); }); to(num, 32.0, 0.35, { o: 0, y: -60 }, "in");
const line = (t, out, words, white = true) => say(t, out, words, { x: 340, y: TOP + 6, size: 90, white });
line(-0.9, 2.35, ["things need", "*you today.*"]); line(2.5, 4.35, ["Only two", "*really do.*"]); line(4.85, 6.35, ["Sales sends", "*the price.*"]); line(6.6, 8.5, ["And books", "*the clean.*"]); line(8.85, 10.95, ["Dispatch fills", "*the gaps.*"]); line(11.25, 13.5, ["Care moves", "*Friday.*"]); line(13.75, 15.85, ["Recruiter books", "*the interview.*"]); line(16.1, 17.85, ["Quality gets", "*the photo.*"]); line(18.1, 21.0, ["Retention", "*checks in.*"]); line(21.35, 22.95, ["to go.", "*Twelve done.*"]);
line(23.35, 24.9, ["things left.", "*Turn them over.*"], false); line(25.1, 29.35, ["decisions.", "*Yours to make.*"], false); line(29.6, 30.3, ["to go."], false); line(30.6, 31.95, ["things", "*need you.*"], false);

/* ---------- the two that are yours ---------- */
panelTo(23.15, L.inner, 1.05); ribbon(23.2, `M-80 ${L.cy + 380}H150C380 ${L.cy + 380} 340 ${L.cy - 330} 640 ${L.cy - 330}H1160`, { gap: 16, draw: true, dur: 1.5 }); set(RLOOK, { a: 0.85, w: 5 });
{ const c = camera(24.44), mid = L.inner[1] + (REEL ? 445 : 440);
  const two = [
    { i: 5, y: mid - 205, flip: 24.55, who: "sales", head: "Mark wants 20% off", sub: "Your limit is 10%, so Sales stopped here.", no: "Hold at 10%", yes: "Give 20%", pick: 0, done: "Mark gets 10%" },
    { i: 10, y: mid + 205, flip: 26.5, who: "recruiter", head: "Make Ana an offer?", sub: "The interview went well. Hiring is your call.", no: "Not yet", yes: "Make the offer", pick: 1, done: "Offer on its way" },
  ];
  two.forEach((d, n) => { const w = 900, h = 372, [sx, sy] = onScreen(c, px(d.i), py(d.i)), k = el(`<div class="face" style="position:absolute;inset:0;padding:42px 44px"><div class="r" style="gap:26px">${av(d.who, 104)}<div><p class="t1" style="font-size:50px;white-space:nowrap">${d.head}</p><p class="m" style="font-size:30px;margin-top:6px;white-space:nowrap">${d.sub}</p></div></div><div class="r" style="gap:20px;margin-top:44px">${[d.no, d.yes].map((b) => `<div class="ob" style="flex:1;height:112px;border-radius:30px;font-size:37px">${b}</div>`).join("")}</div></div><div class="back">${mark(190)}</div>`, `left:${540 - w / 2}px;top:${d.y - h / 2}px;width:${w}px;height:${h}px`, stage, "ask");
    const s0 = (CW * c.z) / w; set(k, { persp: 2200, x: sx - 540, y: sy - d.y, s: s0, ry: 180, o: 0 }); to(k, 24.44, 0.01, { o: 1 }, "linear"); to(k, 24.44, 0.95, { x: 0, y: 0, s: 0.86 }, "glide"); to(k, d.flip, 0.85, { ry: 0 }, "glide"); to(k, d.flip + 0.1, 0.7, { s: 1 }, "set");
    const back = k.querySelector(".back"), front = k.querySelector(".face"); hook((s) => { const over = val(k, "ry", s) > 90; back.style.visibility = over ? "inherit" : "hidden"; front.style.visibility = over ? "hidden" : "inherit"; back.style.transform = "scaleX(-1)"; });
    const b = k.querySelectorAll(".ob")[d.pick], other = k.querySelectorAll(".ob")[1 - d.pick], t = TAP[n]; set(b, { s: 1 }); to(b, t, 0.09, { s: 0.95 }, "out"); to(b, t + 0.09, 0.5, { s: 1 }, "set"); set(other, { o: 1 }); to(other, t + 0.05, 0.3, { o: 0.3 }, "out"); let was; hook((s) => { const on = s >= t + 0.06; if (on !== was) { was = on; Object.assign(b.style, on ? { background: "#19b27b", color: "#fff", boxShadow: "0 20px 34px -18px rgba(25,178,123,.9)" } : { background: "", color: "", boxShadow: "" }); b.innerHTML = on ? `${tick(44, "rgba(255,255,255,.28)")}${d.done}` : [d.no, d.yes][d.pick]; } });
    ringBurst(stage, 540 + (d.pick ? 212 : -212), d.y + 92, t + 0.06); to(k, 31.95 + n * 0.06, 0.45, { y: 420, o: 0, s: 0.9 }, "in"); });
  const cur = cursor(); set(cur.el, { x: 1000, y: H + 60, s: 1.15, o: 0 }); to(cur.el, 28.5, 0.1, { o: 1 }, "linear"); to(cur.el, 28.5, 1.0, { x: 330, y: mid - 205 + 92 }, "glide"); cur.press(TAP[0]); to(cur.el, TAP[0] + 0.25, 0.62, { x: 750, y: mid + 205 + 92 }, "glide"); cur.press(TAP[1]); to(cur.el, 30.85, 0.5, { x: 1160, y: H }, "in"); }

/* ---------- the end ---------- */
ending(32.2, ["Keep the two.", "*Hand off the rest.*"], 37.9, { size: 106 });
note(5.2, 20.9, "Example day, made-up names. Agents set to act on their own.", H - (REEL ? 290 : 40), true);
