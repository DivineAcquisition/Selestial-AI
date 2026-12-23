/* "Your office, as a service", 36 s at 60 fps, 9:16 (1080x1920) and, with ?format=feed, 4:5 (1080x1350). One camera move, no cuts:
   a job drops in as light, runs along a ribbon through every step an agent takes, waits where the owner decides, and lands.
   Facts and fictional records follow src/lib/marketing/scenarios.ts ("cancellation", "inquiry", "application", "reschedule"). */
const { set, to, hook, E: Ez, clamp, lerp } = TL, { W, H, aim, place, spot, glow, rand } = LIGHT, END = 36;
const FEED = new URLSearchParams(location.search).get("format") === "feed", CUT = FEED ? 196 : 0; // words stay between y 268 and 1248; 4:5 is a window onto the same picture
const stage = document.getElementById("stage"); document.body.style.cssText = `width:${W}px;height:${FEED ? 1350 : H}px;position:relative`; stage.style.cssText = `left:0;top:${-CUT}px;width:${W}px;height:${H}px`;
const icon = (n) => `<svg class="i" viewBox="0 0 256 256">${ICONS[n]}</svg>`, av = (a) => `../../public/agents/${a}.webp`;
function add(html, parent = stage) { const t = document.createElement("template"); t.innerHTML = html.trim(); const el = t.content.firstElementChild; parent.appendChild(el); return el; }
const $ = (s, p = document) => p.querySelector(s), $$ = (s, p = document) => [...p.querySelectorAll(s)];
const pop = (el, t, dur = .55, s = .5) => { set(el, { o: 0, s }); to(el, t, .12, { o: 1 }, "linear"); to(el, t, dur, { s: 1 }, "pop"); return el; };
const enter = (el, t, { y = 40, x = 0, dur = .8 } = {}) => { set(el, { o: 0, y, x }); to(el, t, .25, { o: 1 }, "linear"); to(el, t, dur, { y: 0, x: 0 }, "expo"); return el; };
const ease = (t, a, b, e = "soft") => Ez[e](clamp((t - a) / (b - a)));

/* ---------- layers: light behind, glass, light in front, words ---------- */
const canvas = (id, z) => { const c = add(`<canvas id="${id}" width="${W}" height="${H}" style="z-index:${z}"></canvas>`); return c.getContext("2d"); };
const back = canvas("back", 0), front = canvas("front", 40), small = document.createElement("canvas"), tiny = document.createElement("canvas"); small.width = 270; small.height = 480; tiny.width = 90; tiny.height = 160;
{ // fine grain, so the violet never bands
  const g = add(`<canvas width="${W}" height="${H}" style="z-index:60;opacity:.5;mix-blend-mode:overlay"></canvas>`).getContext("2d"), im = g.createImageData(W, H); let s = 7;
  for (let i = 0; i < im.data.length; i += 4) { s = (s * 16807) % 2147483647; const v = (s / 2147483647) * 2 - 1; im.data[i] = im.data[i + 1] = im.data[i + 2] = v > 0 ? 255 : 0; im.data[i + 3] = Math.abs(v) * 26; } g.putImageData(im, 0, 0);
}

/* ---------- the route ---------- */
const CORE = 5200, STOP = (k) => 8300 + 2700 * k, TEAM = 22600, GATE = 26900, HOME = 32200;
const along = (s) => { const g = Math.exp(-(((s - GATE) / 1000) ** 2)); return [430 * Math.sin(s / 1020 + .4) * clamp((s - CORE) / 900) * clamp((HOME - s) / 1500) * (1 - g), lerp(lerp(-150, -400 + 130 * Math.cos(s / 760), clamp((s - CORE) / 1300) * clamp((HOME - s) / 1500)), -500, g), s]; }; // it comes to rest under the owner’s decision
// the camera: [second, x, y, z, yaw, pitch, roll]
const SHOT = [
  [0, 0, 0, -200, 0, 0, 0], [2.0, 0, 0, 260, .02, 0, .012], [3.7, 0, 10, 2300, 0, 0, -.05], [4.4, 0, 0, 3560, 0, 0, 0], [7.0, 40, -20, 3760, .04, .01, .02], [8.0, 520, 60, 5500, -.16, .02, .10], [8.55, 60, 10, STOP(0) - 1560, 0, 0, 0],
  [9.6, 0, 0, STOP(0) - 1440, 0, 0, 0], [10.45, -30, 0, STOP(1) - 1560, .02, 0, 0], [12.15, 30, 0, STOP(1) - 1420, -.02, 0, 0], [12.9, 40, 0, STOP(2) - 1560, -.02, 0, 0], [13.65, 0, 0, STOP(2) - 1450, 0, 0, 0], [14.4, -40, 0, STOP(3) - 1560, .02, 0, 0], [16.95, 30, 0, STOP(3) - 1400, -.02, 0, 0],
  [17.6, 0, 0, STOP(4) - 1520, 0, 0, 0], [18.6, 0, 10, STOP(4) - 1440, 0, 0, 0], [19.5, 0, 40, TEAM - 2230, 0, 0, 0], [22.3, 0, 30, TEAM - 2020, 0, 0, 0], [23.5, 0, 0, GATE - 1620, 0, 0, 0], [26.2, 0, 0, GATE - 1440, 0, 0, 0], [27.5, 0, 30, HOME - 2560, 0, 0, -.03], [30.0, 0, 20, HOME - 1900, 0, 0, 0], [31.2, 0, -330, HOME - 2150, 0, 0, 0], [36, 0, -330, HOME - 1960, 0, 0, 0],
];
const shot = (t) => { // smooth through every key, never past one
  let i = 0; while (i < SHOT.length - 2 && t >= SHOT[i + 1][0]) i++; const a = SHOT[i], b = SHOT[i + 1], h = b[0] - a[0], k = clamp((t - a[0]) / h), k2 = k * k, k3 = k2 * k;
  const slope = (j, n) => { const p = SHOT[j - 1], q = SHOT[j], r = SHOT[j + 1]; if (!p || !r) return 0; const m = (q[n] - p[n]) / (q[0] - p[0]), w = (r[n] - q[n]) / (r[0] - q[0]); return m * w <= 0 ? 0 : (2 * m * w) / (m + w); };
  return [1, 2, 3, 4, 5, 6].map((n) => (2 * k3 - 3 * k2 + 1) * a[n] + (k3 - 2 * k2 + k) * h * slope(i, n) + (3 * k2 - 2 * k3) * b[n] + (k3 - k2) * h * slope(i + 1, n));
};

/* ---------- glass that lives in the world ---------- */
const glass = [];
/** A pane at a place, there from a to b. It swings in from the depth and turns aside as the camera goes by. */
function pane(html, w, h, at, a, b, { side = 1, s = 1, turn = .06, cls = "pane", flat } = {}) {
  const el = add(`<div class="${cls}" style="width:${w}px;height:${h}px;z-index:20">${html}</div>`); glass.push((t) => {
    if (t < a - .02 || t > b + .75) { el.style.visibility = "hidden"; return; }
    const i = flat ? 1 : Ez.expo(clamp((t - a) / 1.0)), o = Ez.in(clamp((t - b) / .7)), p = [at[0] - side * 260 * (1 - i) + side * 1150 * o, at[1] - 170 * (1 - i) + 9 * Math.sin(t * 1.2 + at[2]), at[2] + 1300 * (1 - i) - 420 * o];
    const m = place(p, w, h, { ry: side * (1.15 * (1 - i) - 1.25 * o) + turn * Math.sin(t * .8 + at[2]) * i, rx: .03 * Math.sin(t * .9), rz: side * .05 * (1 - i), s }); const op = clamp((t - a) / .22) * (1 - clamp((t - b - .3) / .4)); if (!m || op < .01) { el.style.visibility = "hidden"; return; }
    el.style.visibility = "visible"; el.style.opacity = op; el.style.transform = m.css;
  }); return el;
}
const top_ = (who, name, doing) => `<div class="top"><img src="${av(who)}"><span>${name}</span><em><i></i><span>${doing}</span></em></div>`;
const live = (el) => { const d = $(".top em i", el); if (d) hook((t) => { d.style.transform = `scale(${(1 + .28 * Math.sin(t * 9)).toFixed(3)})`; }); };

/* ---------- words ---------- */
/** Lines of [spoken words], lit as they are said. rows: ids of voice lines with where to break. */
function say(rows, a, b, { top = 292, size = 128, mid, z = 50, hot = -1 } = {}) {
  const el = add(`<div class="say${mid ? " mid" : ""}" style="top:${top}px;font-size:${size}px;z-index:${z}">${rows.map((r, i) => `<div class="${i === hot ? "hot" : ""}">${r.map((w) => `<span>${w[0]}</span>`).join(" ")}</div>`).join("")}</div>`), all = rows.flat(), spans = $$("span", el);
  spans.forEach((s, i) => { const t = all[i][1]; hook((now) => { if (now < a - .1 || now > b + .5) return; const up = a <= 0 ? 1 : Ez.expo(clamp((now - a - i * .045) / .8)), lit = a <= 0 && now < .4 ? 1 : clamp((now - t + .1) / .16); s.style.transform = `translateY(${((1 - up) * size * .7).toFixed(2)}px)`; s.style.opacity = (up * lerp(.3, 1, lit)).toFixed(3); s.style.filter = up < .98 ? `blur(${((1 - up) * 16).toFixed(1)}px)` : "none"; }); });
  set(el, { o: a <= 0 ? 1 : 0, y: 0, s: 1 }); if (a > 0) to(el, a, .01, { o: 1 }, "linear"); /* gone before the next line arrives */ if (b < END) { to(el, b, .18, { y: -44, s: 1.02 }, "in"); to(el, b, .12, { o: 0 }, "linear"); } return el;
}
const V = (k, ...cut) => { const w = WORDS[k], out = []; let i = 0; for (const n of [...cut, w.length]) { out.push(w.slice(i, n)); i = n; } return out; };

/* ---------- 0-4: another app ---------- */
const names = ["calendar-blank", "chat-circle-dots", "envelope-simple", "receipt", "phone", "table", "clipboard-text", "clock", "star", "map-pin", "note", "user-plus", "bell-ringing", "sliders-horizontal", "plug", "broom"];
for (let i = 0; i < 34; i++) {
  const a = i * 2.399, q = 250 + 125 * Math.sqrt(i) * 1.12, home = [Math.cos(a) * q * .98, -230 + Math.sin(a) * q * 1.12, 1450 + 900 * rand(i, 2)], size = 150 + 50 * rand(i, 3); if (home[1] > 60 && Math.abs(home[0]) < 520 && home[1] < 560) home[2] += 900;
  const el = add(`<div class="app" style="width:${size}px;height:${size}px;font-size:${size * .5}px;z-index:10">${icon(names[i % 16])}${i % 3 === 0 ? `<b>${[3, 12, 7, 24, 9, 5][(i / 3) % 6]}</b>` : ""}</div>`), late = rand(i, 5) * .5;
  glass.push((t) => { if (t > 3.9) { el.style.visibility = "hidden"; return; } const k = Ez.in(clamp((t - 2.15 - late) / 1.15)), w = k * k * 5.5, x = home[0] * Math.cos(w) - (home[1] - 60) * Math.sin(w), y = home[0] * Math.sin(w) + (home[1] - 60) * Math.cos(w), p = [x * (1 - k), 60 + y * (1 - k) + 14 * Math.sin(t * 1.3 + i) * (1 - k), lerp(home[2], CORE - 900, k)]; const m = place(p, size, size, { ry: .34 * Math.sin(t * .7 + i) + 5 * k, rx: .26 * Math.cos(t * .6 + i * 2), rz: .12 * Math.sin(i) + 4 * k, s: 1 - .82 * k }); el.style.visibility = m ? "visible" : "hidden"; if (m) { el.style.transform = m.css; el.style.opacity = 1 - clamp((k - .82) / .18); } });
}
say(V("1a", 3), 0, 1.86, { size: 134 }); say(V("1b", 3), 2.0, 3.72, { size: 134, hot: 1 });

/* ---------- 4-8: the service ---------- */
say(V("2a"), 3.95, 6.98, { size: 58, top: 284, mid: true }); say(V("2b", 2), 5.3, 6.98, { size: 142, top: 356, mid: true, hot: 1 });

/* ---------- 8-19: one job, start to finish ---------- */
say(V("3a", 2), 7.95, 9.72, { size: 134 }); say([WORDS["3b"].slice(0, 3), WORDS["3b"].slice(3, 6)], 9.95, 12.18, { size: 118 }); say(V("3c", 2), 12.42, 13.72, { size: 134 }); say(V("3d", 2), 13.94, 15.72, { size: 134 }); say(V("3e", 1), 15.86, 17.12, { size: 134 }); say(V("3f"), 17.36, 18.72, { size: 190, top: 330 });
const Y = -190;
pane(`<div class="top"><span class="dot" style="width:66px;height:66px;font-size:26px;font-weight:700;background:linear-gradient(140deg,#ffe3a6,#f0b64a);color:#5a3500;box-shadow:none">JT</span><span>Jo T.</span><em style="color:#cbb8ff">Cleaner</em></div><div class="bub b" id="m0" style="left:34px;top:118px;width:732px">So sorry, I can’t make Thursday’s 9 AM at Oak Street.</div>`, 800, 290, [0, Y + 60, STOP(0)], 8.0, 9.62, { side: 1, s: 1.12 }); pop($("#m0"), 8.35, .5, .6);
const p1 = pane(`${top_("dispatch", "Dispatch", "Reading Thursday")}<div class="in">${[["Jo", [[0, 34, 1]], "Out"], ["Sam", [[4, 40], [50, 30]], "Busy"], ["Luis", [[58, 30]], "Free"], ["Priya", [[62, 26]], "Free"]].map(([n, b, st], i) => `<div class="line" data-r="${i}"><span style="width:104px">${n}</span><span class="track">${b.map(([l, w, out]) => `<i style="left:${l}%;width:${w}%;${out ? "background:repeating-linear-gradient(-45deg,rgba(240,182,74,.6) 0 8px,rgba(240,182,74,.25) 8px 16px)" : ""}"></i>`).join("")}</span><span class="pill ${st === "Free" ? "ok" : st === "Out" ? "ask" : ""}" style="width:112px;text-align:center">${st}</span></div>`).join("")}<i id="scan" style="position:absolute;left:126px;top:4px;width:120px;height:322px;border-radius:18px;background:linear-gradient(90deg,transparent,rgba(200,170,255,.3),rgba(226,208,255,.55) 92%,#fff);opacity:0"></i></div>`, 860, 466, [0, Y, STOP(1)], 9.8, 12.12, { side: -1, s: 1.07 });
{ const s = $("#scan"); set(s, { o: 0, x: 0 }); to(s, 10.45, .15, { o: 1 }, "linear"); to(s, 10.45, 1.0, { x: 395 }, "inOut"); to(s, 11.4, .2, { o: 0 }, "linear"); $$("[data-r]", p1).forEach((r, i) => { enter(r, 10.0 + i * .07, { x: 50, y: 0 }); pop($(".pill", r), 11.2 + i * .1, .5, .2); }); }
const p2 = pane(`${top_("dispatch", "Dispatch", "Checking your rules")}<div class="in">${["Cleared for this service", "Enough time between jobs", "Your offer order: Priya, Luis"].map((x) => `<div class="line" style="height:92px"><span class="dot">${icon("check")}</span>${x}</div>`).join("")}</div>`, 820, 420, [0, Y, STOP(2)], 12.35, 13.72, { side: 1, s: 1.12 }); $$(".line", p2).forEach((l, i) => { enter(l, 12.6 + i * .1, { x: 50, y: 0 }); pop($(".dot", l), 12.84 + i * .2, .5, .1); });
const p3 = pane(`${top_("dispatch", "Dispatch", "Texting Priya")}<div class="bub a" id="t1" style="right:34px;top:118px;width:690px">Hi Priya! Can you take Thursday, 9 AM at Oak Street? Standard clean.</div><div class="bub b" id="t2" style="left:34px;top:300px;font-size:44px;padding:20px 36px">Yes, I’ve got it!</div>`, 840, 420, [0, Y, STOP(3)], 13.86, 17.1, { side: -1, s: 1.1 }); pop($("#t1"), 14.35, .5, .7); pop($("#t2"), 15.95, .6, .4);
pane(`<div style="display:flex;align-items:center;gap:34px;height:100%;padding:0 46px"><span class="dot" id="big" style="width:150px;height:150px;font-size:92px">${icon("check")}</span><div><div style="font-size:52px;font-weight:700;letter-spacing:-.045em">Thursday, 9 AM</div><div style="font-size:34px;color:#dccfff;letter-spacing:-.025em;margin-top:12px">Oak Street · Priya S.</div></div></div>`, 800, 270, [0, Y - 10, STOP(4)], 17.25, 18.75, { side: 1, s: 1.12 }); pop($("#big"), 17.5, .7, .1);
[p1, p2, p3].forEach(live);

/* ---------- 19-23: everything else, the same way ---------- */
say([WORDS["4a"].slice(0, 2), WORDS["4a"].slice(2)], 18.98, 21.08, { size: 112, top: 282 }); say(V("4b", 2), 21.2, 22.55, { size: 128, top: 282 });
const job = (who, name, line, state, at, a, side) => { const p = pane(`<div style="display:flex;align-items:center;gap:30px;height:100%;padding:0 40px 0 34px"><img src="${av(who)}" style="width:134px;height:134px;border-radius:50%;box-shadow:0 0 0 5px rgba(255,255,255,.88)"><div style="flex:1"><div style="font-size:38px;color:#d9caff;font-weight:560;letter-spacing:-.03em">${name}</div><div style="font-size:55px;font-weight:680;letter-spacing:-.045em;margin-top:6px;white-space:nowrap">${line}</div></div><span class="pill ok" style="font-size:40px;padding:16px 28px;border-radius:24px;display:flex;gap:12px;align-items:center">${icon("check")}${state}</span></div>`, 1290, 232, at, a, 22.5, { side, turn: .03 }); pop($(".pill", p), a + .75, .55, .2); return p; };
job("sales", "Sales", "Three-bedroom home, $185", "Quoted", [0, 74, TEAM], 19.0, -1); job("recruiter", "Recruiter", "Dana, Thursday 2 PM", "Interview", [0, -176, TEAM - 40], 19.5, 1); job("customer-care", "Care", "Friday’s clean to Monday", "Moved", [0, -426, TEAM - 80], 20.15, -1);

/* ---------- 23-27: the gate ---------- */
say(V("5a", 2), 22.95, 24.2, { size: 134 }); say(V("5b", 2), 24.32, 26.4, { size: 134 });
pane(`<div class="top"><img src="${av("sales")}"><span>Maria wants 20% off</span></div><div class="in"><div class="line" style="height:74px;color:#dccfff">Your limit is 10%<span class="pill ask" id="wait" style="margin-left:auto;font-size:32px;padding:13px 26px;border-radius:21px;display:flex;gap:12px;align-items:center">${icon("hand-palm")}Needs you</span><span class="pill ok" id="yes" style="position:absolute;right:0;font-size:32px;padding:13px 26px;border-radius:21px;display:flex;gap:12px;align-items:center">${icon("check")}You decided</span></div></div>`, 690, 226, [0, -205, GATE - 40], 23.05, 26.02, { side: 1, turn: .03 }); pop($("#wait"), 24.45, .6, .2); to($("#wait"), 25.72, .12, { o: 0 }, "linear"); pop($("#yes"), 25.74, .55, .5);

/* ---------- 27-30: set up with you ---------- */
say(V("6a", 3), 26.85, 28.2, { size: 134 }); say(V("6b", 3), 28.3, 29.62, { size: 134, hot: 1 });
["Your prices", "Your cleaners", "Your rules"].forEach((x, i) => { const el = add(`<div class="pane" style="width:470px;height:122px;border-radius:40px;z-index:20;display:grid;place-items:center;font-size:50px;font-weight:660;letter-spacing:-.04em">${x}</div>`), a = 27.0 + i * .16, from = [[-300, 40], [310, -190], [-240, -420]][i]; glass.push((t) => { if (t < a || t > 29.5) { el.style.visibility = "hidden"; return; } const k = Ez.expo(clamp((t - a) / 1)), g = Ez.in(clamp((t - 28.25 - i * .14) / .75)), m = place([lerp(from[0], 0, g) + (1 - k) * (i % 2 ? 900 : -900), lerp(from[1] - 30 + 12 * Math.sin(t * 1.4 + i * 2), -150, g), HOME - 760 + 700 * g], 470, 122, { ry: (1 - k) * (i % 2 ? -1 : 1) + .1 * Math.sin(t + i), rz: g * .6, s: 1 - .85 * g }); el.style.visibility = m ? "visible" : "hidden"; if (m) { el.style.transform = m.css; el.style.opacity = clamp((t - a) / .2) * (1 - clamp((g - .8) / .2)); } }); });

/* ---------- 30-36: the line ---------- */
const word = add(`<div style="left:0;right:0;top:570px;display:flex;justify-content:center;z-index:50"><svg width="258" height="72" viewBox="96 22 258 72" style="overflow:visible"><path fill="#fff" d="${LOGO.word}"/></svg></div>`); enter(word, 30.62, { y: 30 }); 
say([WORDS["7a"].slice(1, 3), WORDS["7a"].slice(3)], 30.75, END, { size: 146, top: 690, mid: true, hot: 1, z: 30 });
const ask = add(`<div style="left:0;right:0;top:1078px;text-align:center;z-index:50"><div style="font-size:66px;font-weight:700;letter-spacing:-.05em">Book a call.</div><div style="font-size:42px;font-weight:560;letter-spacing:-.03em;margin-top:12px">selestial.io</div></div>`); [...ask.children].forEach((e, i) => enter(e, 33.05 + i * .4, { y: 40 }));
const small_ = add(`<div style="left:0;right:0;top:998px;text-align:center;z-index:50;font-size:38px;font-weight:540;letter-spacing:-.028em;color:#dccfff">AI agents for cleaning companies</div>`); enter(small_, 31.9, { y: 20 });
const tag = add(`<div class="ex" style="left:0;right:0;top:1206px;text-align:center;z-index:50">Example with fictional people</div>`); set(tag, { o: 0 }); to(tag, 8.4, .3, { o: 1 }, "linear"); to(tag, 26.4, .3, { o: 0 }, "linear");

/* ---------- the light ---------- */
const HOLD = GATE + 40; // the ribbon's leading edge waits here until the owner decides
const headAt = (t) => t < 4.2 ? CORE : t < 7.6 ? lerp(CORE, CORE + 1500, ease(t, 4.3, 6.8)) : t < 25.74 ? Math.min(HOLD, LIGHT.cam.z + lerp(2400, 5200, ease(t, 7.8, 9.2))) : lerp(HOLD, HOME, ease(t, 25.74, 27.6, "inOut"));
const cutAt = (t) => t < 7.6 ? 1000 : t < 30 ? 780 : 1e9;
const side = (n, ph) => (s) => { const k = Ez.soft(clamp((s - (TEAM - 3600)) / 2600)) * (1 - Ez.soft(clamp((s - TEAM - 300) / 2300))), m = along(s); return [m[0] * (1 - k * .5) + n * 360 * Math.sin(s / 640 + ph) * (.35 + k), m[1] + k * (250 * (1 - n)) + 90 * Math.cos(s / 520 + ph), s]; };
const orbit = (i, n, r, tilt, t, z, y) => (s) => { const a = s / 1000 * Math.PI * 2 + i / n * Math.PI * 2 + t * .35, c = Math.cos(a) * r, d = Math.sin(a) * r, ct = Math.cos(tilt), st = Math.sin(tilt); return [c * Math.cos(i * 1.05) - d * st * Math.sin(i * 1.05), y + d * st * Math.cos(i * 1.05) + c * Math.sin(i * 1.05), z + d * ct]; };
hook((t) => {
  const [x, y, z, yaw, pitch, roll] = shot(t); aim({ x, y, z, yaw, pitch, roll, zoom: 1 }); const c = back, cut = cutAt(t);
  /* the room: violet light that breathes and leans with the camera */
  c.globalCompositeOperation = "source-over"; c.globalAlpha = 1; c.fillStyle = "#12053f"; c.fillRect(0, 0, W, H); front.clearRect(0, 0, W, H);
  const amber = ease(t, 24.3, 24.8) * (1 - ease(t, 25.7, 26.1)), flash = Math.exp(-Math.abs(t - 3.95) * 5) * (t > 3.4 ? 1 : 0), done = Math.max(0, 1 - Math.abs(t - 17.75) / .9), end = ease(t, 30, 31.5);
  c.globalCompositeOperation = "lighter"; for (const [bx, by, br, col, ba] of [[540 - x * .2, 760 + 60 * Math.sin(t * .5), 1150, "#4a1ad8", .85 + .1 * Math.sin(t * .9)], [170 + 120 * Math.sin(t * .31), 1500 + 90 * Math.cos(t * .4), 980, "#5a22ee", .62], [960 + 90 * Math.cos(t * .37), 170, 820, "#6d35ff", .4], [540, 700, 700, "#c79bff", flash * .8], [540, 900, 900, "#f0a63a", amber * .42], [540, 900, 850, "#35b98a", done * .42], [540, 1780, 900, "#8447ff", end * .6]]) if (ba > .01) { const g = c.createRadialGradient(bx, by, 0, bx, by, br), [r, a, b] = LIGHT.rgb(col); for (let i = 0; i <= 8; i++) { const k = i / 8; g.addColorStop(k, `rgba(${r},${a},${b},${(ba * Math.pow(1 - k, 2.1)).toFixed(4)})`); } c.fillStyle = g; c.fillRect(0, 0, W, H); }
  LIGHT.dust(back, front, t, .75 + .5 * flash, cut);
  /* another app: the pull towards the centre */
  if (t < 4.6) { const k = clamp((t - 2.4) / 1.5), p = spot(0, 60, CORE); glow(c, p[0], p[1], 60 + 620 * k * k, "#a47bff", k * (1 - clamp((t - 4.1) / .5)), .1); for (let i = 0; i < 90; i++) { const q = ((rand(i, 1) + t * .55) % 1), w = i * 2.4 + q * 5, r = 1500 * Math.pow(1 - q, 1.6), v = spot(Math.cos(w) * r, 60 + Math.sin(w) * r, CORE - 1500 * (1 - q)); if (v[2] > 200) glow(c, v[0], v[1], (10 + 14 * rand(i, 2)) * Math.min(2.4, v[3] * 1.6), "#b79cff", clamp((t - 2.2) / .6) * q * .9 * (1 - clamp((t - 3.95) / .25))); } }
  /* the job's own ribbon, and the others that join it */
  if (t > 4.3 && t < 30.4) {
    const lead = headAt(t), stuck = t > 24 && t < 25.74, sp = Array.from({ length: 9 }, (_, i) => { const q = z + ((i * 620 + t * 1350) % 5600) - 300; return { s: Math.min(q, lead - 30), u: Math.sin(i * 2.3) * .7, r: 20, tail: 6, a: .8 }; });
    LIGHT.ribbon(back, front, { path: along, from: CORE + 60, to: lead, near: z + 120, far: z + 7600, wide: 290, strands: 38, twist: .00125, tint: "#e3ccff", alpha: 1.65 * clamp((t - 4.3) / .5) * (1 - clamp((t - 29.9) / .5)), reach: 7600, open: z > CORE - 900, sparks: [...sp, { s: Math.min(z + 1500, lead), r: 74, tail: 9, col: "#d9c2ff", a: t > 8.9 && t < 19 ? 1 : 0 }] }, t, cut);
    if (t > 17.6 && t < 27.4) [["#8b66ff", 0], ["#46c596", 1], ["#6296f3", 2]].forEach(([tint, n]) => LIGHT.ribbon(back, front, { path: side(n - 1 || .4, n * 2.1), from: TEAM - 3300, to: Math.min(lead, TEAM + 3200), near: z + 150, far: z + 6200, wide: 120, strands: 18, twist: .0019, ph: n * 2 + 1, tint, dye: .95, alpha: .8 * clamp((t - 17.8) / .7) * (1 - clamp((t - 26.6) / .6)), reach: 7000, sparks: Array.from({ length: 4 }, (_, i) => ({ s: z + ((i * 1300 + t * 1500 + n * 400) % 5200), r: 18, tail: 5, col: tint })) }, t, cut));
    if (stuck) { const v = spot(...along(lead)); glow(c, v[0], v[1], 240, "#f0b64a", .55 + .2 * Math.sin(t * 9), .06); }
  }
  /* the core: the logo, with light in orbit */
  const core = (cz, a, grow, r, cy = 20) => { if (a < .01) return; for (let i = 0; i < 4; i++) LIGHT.ribbon(back, front, { path: orbit(i, 4, r * grow, .42 + .22 * i, t, cz, cy), from: 60, to: 60 + 900 * grow, step: 14, strands: 16, wide: 44, twist: .006, ph: i * 1.7, tint: ["#8b66ff", "#f0b64a", "#46c596", "#6296f3"][i], dye: .5, alpha: a * .9, reach: 9000, sparks: [{ s: 100 + ((t * 420 + i * 220) % 820), r: 20, tail: 5, len: .35 }] }, t, cz - z - 130); };
  if (t > 3.9 && t < 8.4) { const a = clamp((t - 3.95) / .1) * (1 - clamp((t - 7.75) / .3)), g = Ez.spring(clamp((t - 3.95) / 1.5)); const cy = lerp(-10, -250, ease(t, 4.9, 5.7)); core(CORE, a, clamp(g, 0, 1.2), 500, cy); const p = spot(0, cy, CORE); glow(c, p[0], p[1], 620, "#7a45ff", .55 * a, .02); LIGHT.mark(c, { x: 0, y: lerp(-10, -250, ease(t, 4.9, 5.7)), z: CORE, size: 610 * g, yaw: -.5 + .75 * Math.sin((t - 4) * .62) - 7 * (1 - Ez.out(clamp((t - 3.95) / 1.7))), a }); }
  /* the gate: a ring of light. Amber while it waits for the owner */
  if (t > 22 && t < 27) {
    const open = Ez.pop(clamp((t - 25.74) / .6)), a = clamp((t - 22.4) / .6) * (1 - clamp((t - 26.35) / .4)), rr = 415 * (1 + .55 * clamp(open, 0, 1.2)) * (1 + .012 * Math.sin(t * 8) * amber); c.lineCap = "round";
    for (let k = 0; k < 5; k++) { const n = 90, q = []; for (let i = 0; i <= n; i++) { const w = i / n * Math.PI * 2; q.push(spot(Math.cos(w) * (rr + k * 16), -270 + Math.sin(w) * (rr + k * 16), GATE + k * 40)); } c.strokeStyle = amber > .5 ? `rgba(255,${190 - k * 12},${96 - k * 10},${a * (.85 - k * .16)})` : `rgba(${190 + 12 * k},${150 + 10 * k},255,${a * (.7 - k * .13)})`; c.lineWidth = k ? 3 : 11; c.beginPath(); q.forEach((v, i) => (i ? c.lineTo(v[0], v[1]) : c.moveTo(v[0], v[1]))); c.stroke(); }
    for (let i = 0; i < 26; i++) { const w = i / 26 * Math.PI * 2 + t * (amber > .5 ? .25 : 1.3), v = spot(Math.cos(w) * rr, -270 + Math.sin(w) * rr, GATE); glow(c, v[0], v[1], 34, amber > .5 ? "#f0b64a" : "#b79cff", a * (.4 + .5 * rand(i, 1))); }
  }
  /* home: the logo again, everything in orbit */
  if (t > 26.6) { const a = clamp((t - 26.6) / .7), up = ease(t, 29.75, 30.95, "inOut"), cy = lerp(-150, 210, up), s = lerp(620, 330, up), beat = 1 + .05 * Math.exp(-Math.max(0, t - 29.05) * 5) * (t > 29.05 ? 1 : 0); const p = spot(0, cy, HOME); glow(c, p[0], p[1], 560 * (1 - .3 * up) * beat, "#7a45ff", .6 * a, .02);
    if (up < 1) core(HOME, a * (1 - up), 1, 540, cy); LIGHT.mark(c, { x: 0, y: cy, z: HOME, size: s * beat, yaw: .55 * Math.sin((t - 27) * .8) - 6.2832 * Ez.inOut(clamp((t - 29.0) / 1.7)), a });
    if (t > 29.6) for (let i = 0; i < 4; i++) { const g = ease(t, 29.7 + i * .12, 32.4 + i * .1, "out"), lift = [-1130, -1200, -1300, -1370][i]; LIGHT.ribbon(back, front, { path: (q) => [q, lift + (130 + 30 * i) * Math.sin(q / (330 + 40 * i) + t * .5 + i * 1.5), HOME - 160 + 260 * Math.sin(q / 420 + i * 1.3 + t * .3)], from: -1500, to: -1500 + 3000 * g, step: 26, strands: 26, wide: 120, twist: .0022, ph: i * 1.9, tint: ["#d9c2ff", "#f0b64a", "#46c596", "#6296f3"][i], dye: [.8, .5, .5, .5][i], alpha: .95, reach: 9000, sparks: [0, 1, 2].map((n) => ({ s: -1500 + ((n * 1000 + t * 700 + i * 330) % 3000), r: 18, tail: 6, len: .6 })) }, t, 0); }
  }
  /* bloom: the light again, small and soft */
  const a = small.getContext("2d"), b = tiny.getContext("2d"); a.globalCompositeOperation = b.globalCompositeOperation = "copy"; a.drawImage(back.canvas, 0, 0, 270, 480); b.drawImage(small, 0, 0, 90, 160); c.globalCompositeOperation = "screen"; c.imageSmoothingQuality = "high"; c.globalAlpha = .3; c.drawImage(small, 0, 0, W, H); c.globalAlpha = .34; c.drawImage(tiny, 0, 0, W, H); c.globalAlpha = 1;
  const v = c.createRadialGradient(540, 800, 620, 540, 860, 1350); v.addColorStop(0, "rgba(8,1,34,0)"); v.addColorStop(1, "rgba(8,1,34,.72)"); c.globalCompositeOperation = "source-over"; c.fillStyle = v; c.fillRect(0, 0, W, H);
  for (const g of glass) g(t);
});

window.FAST = [[2.2, 5.2], [7.1, 8.9], [9.5, 10.6], [12, 13], [13.6, 14.6], [16.9, 17.9], [18.6, 19.9], [22.3, 23.6], [25.7, 27.8], [28.2, 31.4]];
window.DURATION = END; window.seek = (t) => TL.render(t);
window.ready = Promise.all([document.fonts.load("700 20px Inter"), ...[...document.images].map((i) => i.decode())]).then(() => TL.render(0));
if (location.hash === "#play") ready.then(() => { const s = performance.now(); (function f() { seek(((performance.now() - s) / 1000) % END); requestAnimationFrame(f); })(); });
