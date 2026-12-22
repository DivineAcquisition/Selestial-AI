/**
 * "Turn off the light": the whole film as one pure function of time. seek(t) draws the frame at t seconds and keeps
 * nothing between calls, so frames can be rendered in any order and in parallel. Cues come from cues.json, which the
 * soundtrack reads too.
 */
(() => {
  /** The film has two frames: wide (16:9) and, with ?tall, a 9:16 one for phones. fit(wide, tall) picks a value for each. */
  const TALL = new URLSearchParams(location.search).has("tall");
  const fit = (wide, tall) => (TALL ? tall : wide);
  const W = fit(1920, 1080), H = fit(1080, 1920), CX = W / 2, CY = H / 2, stage = document.getElementById("stage");
  document.documentElement.classList.toggle("tall", TALL);
  // Tall keeps what matters between y 230 and 1500 and left of x 960: phone apps put their own buttons outside that.
  const L0 = 72, CW = 900; // the tall cards' left edge and width
  const HX = CX, HY = fit(430, 760); // where the mark arrives
  const LV = ["Off", "Ask me first", "Act and notify me", "Act automatically"], LX = fit([0, 92, 262, 474], [0, 90, 292, 554]), LW = fit([92, 170, 212, 206], [90, 202, 262, 256]);
  const GW = fit(1200, 860); // the discount gauge
  let E, VO, CAPS = [];

  /* ---------- Time and easing ---------- */
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, p) => a + (b - a) * p;
  const ease = {
    out: (p) => 1 - Math.pow(1 - p, 4),
    in: (p) => p * p * p,
    io: (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
    io5: (p) => (p < 0.5 ? 16 * p ** 5 : 1 - Math.pow(-2 * p + 2, 5) / 2),
    lin: (p) => p,
    go: (p) => Math.pow(p, 2.3),
    sine: (p) => 0.5 - Math.cos(p * Math.PI) / 2,
  };
  /** 0 to 1 between a and b. */
  const P = (t, a, b, e = ease.out) => e(clamp((t - a) / (b - a)));
  /** A damped spring's step response: 0 before a, settles on 1. */
  const spring = (t, a, f = 2.1, z = 0.62) => {
    const x = t - a;
    if (x <= 0) return 0;
    const w = f * 2 * Math.PI, wd = w * Math.sqrt(1 - z * z);
    return 1 - Math.exp(-z * w * x) * (Math.cos(wd * x) + ((z * w) / wd) * Math.sin(wd * x));
  };
  const decay = (t, a, k = 6) => (t < a ? 0 : Math.exp(-(t - a) * k));

  /* ---------- DOM ---------- */
  const add = (parent, html) => { const d = document.createElement("div"); d.innerHTML = html.trim(); const n = d.firstElementChild; parent.appendChild(n); return n; };
  const $ = (id) => ($[id] ??= document.getElementById(id));
  const T = (n, { x = 0, y = 0, z = 0, s = 1, r = 0, rx = 0, ry = 0, o = 1, b = 0 }) => {
    if (typeof n === "string") n = $(n);
    const st = n.style;
    if (o <= 0.002) { st.visibility = "hidden"; return; }
    st.visibility = "";
    st.opacity = o >= 0.998 ? "" : o.toFixed(4);
    st.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,${z.toFixed(2)}px)${rx ? ` rotateX(${rx.toFixed(3)}deg)` : ""}${ry ? ` rotateY(${ry.toFixed(3)}deg)` : ""}${r ? ` rotate(${r.toFixed(3)}deg)` : ""}${s !== 1 ? ` scale(${s.toFixed(5)})` : ""}`;
    st.filter = b > 0.15 ? `blur(${b.toFixed(2)}px)` : "";
  };
  const show = (n, v) => { (typeof n === "string" ? $(n) : n).style.display = v ? "" : "none"; return v; };

  /** A headline whose words rise out of their own line. */
  const heads = [];
  function head(parent, { x, y, size, align = "left", color = "#211a35", lines, a, b, weight = 640, gap = 0.055 }) {
    const n = add(parent, `<div class="h" style="left:${x}px;top:${y}px;font-size:${size}px;color:${color};font-weight:${weight};text-align:${align};${align === "center" ? "transform:translateX(-50%)" : ""}">${lines.map((l) => `<span class="ln">${l.split(" ").map((w) => `<span class="w"><i>${w}</i></span>`).join(" ")}</span>`).join("")}</div>`);
    heads.push({ n, w: [...n.querySelectorAll("i")], a, b, gap });
  }
  function drawHeads(t) {
    for (const h of heads) {
      if (!show(h.n, t > h.a - 0.02 && t < h.b + 0.5)) continue;
      const out = P(t, h.b, h.b + 0.36, ease.in);
      h.n.style.opacity = 1 - out;
      h.w.forEach((w, i) => { const p = P(t, h.a + i * h.gap, h.a + i * h.gap + 0.75); w.style.transform = `translateY(${((1 - p) * 118 - out * 30).toFixed(2)}%) rotate(${((1 - p) * 5).toFixed(2)}deg)`; });
    }
  }

  const mark = (id, a = "#ffffff", b = "#c9b8ff") => `<svg viewBox="0 0 58.43 100" width="58.43" height="100"><defs><linearGradient id="${id}" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><path d="${MARK}" fill="url(#${id})"/></svg>`;
  const word = (fill = "#fff") => `<svg viewBox="0 0 256.04 48" width="256.04" height="48"><path d="${WORDMARK}" fill="${fill}"/></svg>`;
  const tick = (c = "#fff", w = 3.4) => `<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.6 10 17.4 19.2 7.2"/></svg>`;
  const cross = (c = "#fff") => `<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="${c}" stroke-width="3.4" stroke-linecap="round"><path d="M7 7l10 10M17 7 7 17"/></svg>`;
  const ava = (txt, bg, size = 74, extra = "") => `<div class="ava" style="width:${size}px;height:${size}px;font-size:${size * 0.37}px;background:${bg};${extra}">${txt}</div>`;
  const JO = "linear-gradient(140deg,#ffb27a,#f0764f)", ERIN = "linear-gradient(140deg,#7fd8c4,#2a9d8f)", MARIA = "linear-gradient(140deg,#ff9fc0,#d6528a)", PRIYA = "linear-gradient(140deg,#8e6df6,#5126c7)", LUIS = "linear-gradient(140deg,#7cc4ff,#3b82d6)", SAM = "linear-gradient(140deg,#c4c8d6,#8b91a5)";
  const chip = (id, agent, name, sub) => `<div class="chip" id="${id}"><img src="assets/${agent}.webp"/><div><span>${name}</span><small>${sub}</small></div></div>`;

  /* ---------- The day: every colour of the sky and street, by the clock ---------- */
  const PAL = {
    night: { sky0: "#0b0719", sky1: "#1b1040", sky2: "#3d2673", hillA: "#251652", hillB: "#1d1144", hillC: "#170d38", lawn: "#1a1238", walk: "#3b2f66", curb: "#241a48", road: "#130c2a", wallA: "#33285f", wallB: "#2b2153", wallC: "#392c66", wallO: "#3d2f6d", roof: "#170f33", roof2: "#1c133c", trim: "#5b4c8f", glass: "#150d31", door: "#4a2c78", door2: "#251a4c", garage: "#2f2558", chim: "#241a47", step: "#4a3d7a", leaf: "#1e1646", leaf2: "#181039", trunk: "#140c2c", flower: "#54407f", post: "#0f0923", carA: "#251b4b", carB: "#37285f", sheen: 0.05, sun: 0 },
    dawn: { sky0: "#6a52dc", sky1: "#c3a8f7", sky2: "#ffd6bd", hillA: "#b79be6", hillB: "#9a80d4", hillC: "#8a70c6", lawn: "#7f9a8f", walk: "#d9c9e2", curb: "#a997c4", road: "#6f629a", wallA: "#e6d3ee", wallB: "#bcaee6", wallC: "#f2dcd6", wallO: "#f4e4ea", roof: "#5a4892", roof2: "#6b5aa3", trim: "#fff3f2", glass: "#7f78c4", door: "#7a48e0", door2: "#5b4a9a", garage: "#eadcf0", chim: "#a5809f", step: "#d6c6e0", leaf: "#6f9a92", leaf2: "#5b8586", trunk: "#5c4a72", flower: "#f58fb0", post: "#43366f", carA: "#8e6df6", carB: "#f0a08a", sheen: 0.18, sun: 1 },
    day: { sky0: "#d9dcff", sky1: "#eceeff", sky2: "#fbfaff", hillA: "#dcdcfb", hillB: "#cdd3f3", hillC: "#c0c7ec", lawn: "#a9d3b4", walk: "#eceaf4", curb: "#cfcde0", road: "#aaa9c6", wallA: "#fdf6ea", wallB: "#cfd9f7", wallC: "#f8dccf", wallO: "#ffffff", roof: "#6b5fa8", roof2: "#8578bd", trim: "#ffffff", glass: "#a9c4ee", door: "#6838ef", door2: "#5a6fae", garage: "#f6f4fb", chim: "#d59a86", step: "#e4e1ee", leaf: "#7fbf97", leaf2: "#62a784", trunk: "#8b6f63", flower: "#ff8fae", post: "#6a6390", carA: "#8e6df6", carB: "#ff9f7c", sheen: 0.34, sun: 0.55 },
    gold: { sky0: "#dcd6ff", sky1: "#fbe9e6", sky2: "#ffe9cf", hillA: "#e6d2ee", hillB: "#d9bfe0", hillC: "#cdb0d6", lawn: "#b3cc9c", walk: "#f3e6e0", curb: "#dac7cf", road: "#b0a0bd", wallA: "#fff0d8", wallB: "#d7d2f2", wallC: "#fbd3b9", wallO: "#fff8ec", roof: "#735a9c", roof2: "#8d72ae", trim: "#fffaf2", glass: "#f0c9a8", door: "#6838ef", door2: "#6d68a8", garage: "#fbefe6", chim: "#d58f74", step: "#eadcd8", leaf: "#8dba83", leaf2: "#71a277", trunk: "#8a6657", flower: "#ff8f96", post: "#6b5a88", carA: "#8e6df6", carB: "#ff9a70", sheen: 0.38, sun: 0.9 },
    dusk: { sky0: "#24145c", sky1: "#5b36b4", sky2: "#e2809a", hillA: "#6a429f", hillB: "#4c2d86", hillC: "#3d2374", lawn: "#33285f", walk: "#66528f", curb: "#443270", road: "#281b4e", wallA: "#6a5596", wallB: "#564688", wallC: "#7a5b90", wallO: "#7c67a6", roof: "#2e2058", roof2: "#382866", trim: "#a08cc4", glass: "#4a3478", door: "#6a3fd0", door2: "#3b2c70", garage: "#6b5a96", chim: "#523a68", step: "#7a689f", leaf: "#3c3a6c", leaf2: "#302c5c", trunk: "#281c46", flower: "#a0689a", post: "#1e1440", carA: "#4d3a94", carB: "#8a5684", sheen: 0.12, sun: 0.35 },
  };
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const PALN = Object.fromEntries(Object.entries(PAL).map(([k, p]) => [k, Object.fromEntries(Object.entries(p).map(([c, v]) => [c, typeof v === "string" ? rgb(v) : v]))]));
  let CLOCK;
  function palette(t) {
    let i = 0;
    while (i < CLOCK.length - 2 && t >= CLOCK[i + 1][0]) i++;
    const [ta, a] = CLOCK[i], [tb, b] = CLOCK[i + 1], p = a === b ? 0 : P(t, ta, tb, ease.sine), out = {};
    for (const c in PALN[a]) { const x = PALN[a][c], y = PALN[b][c]; out[c] = typeof x === "number" ? lerp(x, y, p) : `rgb(${x.map((v, k) => Math.round(lerp(v, y[k], p))).join(",")})`; }
    const dark = { night: 1, dusk: 0.55, dawn: 0, day: 0, gold: 0 };
    out.dark = lerp(dark[a], dark[b], p);
    return out;
  }

  /* ---------- Build ---------- */
  function build() {
    stage.innerHTML = `
      <div id="sky" class="fill"></div>
      <canvas id="stars" class="fill" width="${W * 2}" height="${H * 2}" style="width:${W}px;height:${H}px"></canvas>
      <div id="sun" class="c" style="width:1500px;height:1500px;margin:-750px;border-radius:50%;background:radial-gradient(closest-side,rgba(255,244,214,.95),rgba(255,214,170,.55) 22%,rgba(255,196,160,.2) 52%,rgba(255,196,160,0))"></div>
      <div id="moon" class="c"><svg width="1" height="1"><circle r="150" fill="url(#mh)"/><defs><radialGradient id="mh"><stop offset="0" stop-color="#e6ddff" stop-opacity=".3"/><stop offset="1" stop-color="#e6ddff" stop-opacity="0"/></radialGradient></defs><path d="M8 -34 A34 34 0 1 0 30 18 A27 27 0 1 1 8 -34Z" fill="#f3edff"/></svg></div>
      <div id="clouds" class="fill"></div>
      <div id="world" class="fill"><div id="hillA" class="abs" style="transform-origin:0 0">${STREET.hills("far")}</div><div id="hillB" class="abs" style="transform-origin:0 0">${STREET.hills("near")}</div><div id="street" class="abs" style="transform-origin:0 0">${STREET.street()}</div></div>
      <div id="haze" class="fill"></div>
      <div id="s1" class="fill"></div><div id="s2" class="fill"></div><div id="s3" class="fill"></div>
      <div id="s4" class="fill persp"></div><div id="s5" class="fill persp"></div><div id="s6" class="fill persp"></div><div id="s7" class="fill"></div><div id="s8" class="fill"></div><div id="s9" class="fill"></div>
      <canvas id="fx" class="fill" width="${W}" height="${H}" style="pointer-events:none"></canvas>
      <div id="flash" class="fill" style="background:radial-gradient(circle at 50% 40%,#fff,rgba(214,200,255,.9) 30%,rgba(142,109,246,.35) 70%,rgba(104,56,239,.1))"></div>
      <div id="note" style="position:absolute;${fit("left:44px;bottom:30px;padding:9px 18px;border-radius:18px;font-size:18px", "left:330px;top:1510px;width:420px;text-align:center;padding:10px 0;border-radius:24px;font-size:25px")};background:rgba(20,12,48,${fit(0.42, 0.62)});color:#fff;font-weight:500;letter-spacing:-.005em">Example with fictional records</div>
      <div id="cap" class="abs" style="top:1330px;width:${W}px;height:200px"><div id="capt"></div></div>
      <div id="fade" class="fill" style="background:#0b0719"></div>`;

    let clouds = "";
    [[180, 210, 1.1], [760, 90, 0.7], [1330, 260, 1.25], [1880, 130, 0.85], [2300, 300, 1]].forEach(([x, y, s], i) => { clouds += `<div class="abs" id="cl${i}" data-x="${x}" data-y="${y}" data-s="${s}"><svg width="1" height="1"><g fill="#fff"><rect x="-122" y="-36" width="246" height="60" rx="30"/><circle cx="-62" cy="-28" r="42"/><circle cx="0" cy="-44" r="58"/><circle cx="66" cy="-26" r="44"/></g></svg></div>`; });
    $("clouds").innerHTML = clouds;

    const X = E.ev;
    /* 1 and 8: the street at night */
    const mini = (id, bg, txt) => `<div class="c" id="${id}" style="width:178px;margin:-34px 0 0 -89px;height:62px;border-radius:22px 22px 22px 6px;background:#fff;display:flex;align-items:center;gap:12px;padding:0 13px;box-shadow:0 16px 34px -8px rgba(5,2,20,.7)">${ava(txt, bg, 38)}<div style="flex:1"><div style="height:8px;border-radius:4px;background:#cfc7e6;width:92%"></div><div style="height:8px;border-radius:4px;background:#e6e1f2;width:60%;margin-top:7px"></div></div></div>`;
    $("s1").innerHTML = mini("m1", JO, "J") + mini("m2", ERIN, "E") + mini("m3", MARIA, "M");
    head($("s1"), { x: fit(118, 72), y: fit(96, 232), size: fit(148, 176), color: "#ffffff", weight: 600, lines: ["8:52 PM"], a: 0.75, b: 5.5 });
    head($("s1"), { x: fit(126, 82), y: fit(262, 430), size: fit(44, 54), color: "#b9a9e6", weight: 500, lines: ["Tuesday"], a: 0.95, b: 5.45 });

    /* 2: the phone on the kitchen table */
    const bokeh = [[1180, 150, 46, "#ffc77a", 0.5], [1290, 260, 30, "#ffb35c", 0.55], [1420, 130, 60, "#b79cff", 0.28], [1560, 250, 38, "#ffcf8c", 0.45], [1700, 170, 52, "#ff9f6a", 0.3], [1770, 300, 26, "#ffd9a0", 0.5], [1090, 300, 26, "#a48bff", 0.4], [1480, 330, 22, "#ffd9a0", 0.6]];
    const msg = (id, a, bg, who, role, time, tx) => `<div class="msg c" id="${id}" style="margin:${fit("-88px 0 0 -400px", "-108px 0 0 -440px")}">${ava(a, bg)}<div style="flex:1"><div class="who"><div>${who} <span>· ${role}</span></div><span>${time}</span></div><div class="tx">${tx}</div></div></div>`;
    $("s2").innerHTML = `
      <div id="kitchen" class="abs" style="left:${fit(0, -420)}px;top:${fit(0, 420)}px;width:1920px;height:1080px;background:linear-gradient(180deg,#1a0f33 0%,#2a1640 48%,#3d1d3c 62%,#241026 100%)">
        <div class="abs" style="left:1010px;top:-60px;width:860px;height:560px;border-radius:12px;background:linear-gradient(#0f0a26,#2c1b5c);box-shadow:0 0 0 22px #3a2348, inset 0 0 60px rgba(0,0,0,.5);filter:blur(9px)"><div class="abs" style="left:420px;width:18px;height:560px;background:#3a2348"></div></div>
        ${bokeh.map(([x, y, r, c, o]) => `<div class="abs" style="left:${x - r}px;top:${y - r}px;width:${2 * r}px;height:${2 * r}px;border-radius:50%;background:${c};opacity:${o};filter:blur(5px)"></div>`).join("")}
        <div class="abs" style="top:610px;width:1920px;height:470px;background:linear-gradient(180deg,#7a3f36 0%,#4f2736 34%,#25112a 100%);filter:blur(5px)"></div>
        <div class="fill" style="background:radial-gradient(900px 700px at 26% -6%,rgba(255,196,110,.62),rgba(255,170,90,.2) 45%,rgba(255,170,90,0) 72%)"></div>
        <div class="fill" style="background:radial-gradient(1300px 900px at 48% 48%,rgba(0,0,0,0) 40%,rgba(10,4,24,.72))"></div>
      </div>
      <div class="fill persp" id="ph2wrap"><div id="phsh" class="c" style="width:700px;height:200px;margin:-100px 0 0 -350px;background:radial-gradient(closest-side,rgba(8,2,18,.85),rgba(8,2,18,0))"></div><div class="phone c" id="ph2" style="width:470px;height:950px;margin:-475px 0 0 -235px"><div class="screen" style="background:linear-gradient(170deg,#3f1d9e,#6838ef 40%,#c68be0 78%,#ffc39a)"><div class="isl"></div>
        <div style="position:absolute;top:92px;width:100%;text-align:center;color:#fff"><div style="font-size:27px;font-weight:550;opacity:.9">Tuesday</div><div id="phclock" class="num" style="font-size:122px;font-weight:600;letter-spacing:-.045em;line-height:1.05">8:52</div></div>
        ${[0, 1, 2].map((i) => `<div id="n${i}" class="abs" style="left:18px;top:${318 + i * 116}px;width:408px;height:102px;border-radius:28px;background:rgba(255,255,255,.3);box-shadow:inset 0 0 0 1px rgba(255,255,255,.22);display:flex;align-items:center;gap:15px;padding:0 20px">${ava(["J", "E", "M"][i], [JO, ERIN, MARIA][i], 54)}<div style="flex:1"><div style="height:11px;border-radius:6px;background:rgba(255,255,255,.95);width:42%"></div><div style="height:11px;border-radius:6px;background:rgba(255,255,255,.6);width:88%;margin-top:11px"></div></div></div>`).join("")}
        <div style="position:absolute;inset:0;background:linear-gradient(115deg,rgba(255,255,255,.24),rgba(255,255,255,0) 34%)"></div></div></div>
        ${msg("c1", "J", JO, "Jo T.", "Cleaner", "8:52 PM", "So sorry, I can’t make Thursday’s 9 AM at Oak Street.")}
        ${msg("c2", "E", ERIN, "Erin L.", "New customer", "8:53 PM", "Hi! How much for a three-bedroom, two-bath home? Friday would be great.")}
        ${msg("c3", "M", MARIA, "Maria G.", "Regular customer", "8:53 PM", "Could you do 20% off if we keep it recurring?")}
      </div>`;

    /* 3: the mark */
    $("s3").innerHTML = `<div id="rays" class="c" style="width:2600px;height:2600px;margin:-1300px;background:repeating-conic-gradient(from 0deg,rgba(214,200,255,.55) 0deg 2deg,rgba(214,200,255,0) 5deg 14deg,rgba(255,255,255,.3) 15deg 16deg,rgba(255,255,255,0) 19deg 30deg);-webkit-mask-image:radial-gradient(closest-side,#000,rgba(0,0,0,.25) 40%,transparent 82%)"></div>
      <div id="ring" class="c" style="width:600px;height:600px;margin:-300px;border-radius:50%;border:5px solid #d9ccff"></div>
      <div id="glow" class="c" style="width:1300px;height:1300px;margin:-650px;background:radial-gradient(closest-side,rgba(142,109,246,.75),rgba(104,56,239,.28) 42%,rgba(104,56,239,0))"></div>
      <div id="mk" class="c" style="width:58.43px;height:100px;margin:-50px 0 0 -29.2px">${mark("mkg")}</div>
      <div id="wdclip" class="abs" style="left:${fit(733, 313)}px;top:${fit(300, 630)}px;width:660px;height:200px;overflow:hidden"><div id="wd" class="abs" style="transform-origin:0 0">${word()}</div></div>`;
    head($("s3"), { x: CX, y: fit(560, 900), size: fit(80, 76), align: "center", color: "#ffffff", weight: 560, lines: ["The AI office team", "for cleaning companies."], a: 17.5, b: X.sunrise - 0.05, gap: 0.12 });

    /* 4: Dispatch covers the call-out */
    const person = (i, a, bg, name, sub) => `<div id="r${i}" class="abs" style="left:28px;top:${fit(190, 204) + i * fit(112, 124)}px;width:${fit(944, 852)}px;height:${fit(100, 114)}px;border-radius:24px;padding:0 ${fit(24, 18)}px;background:#fff"><div id="r${i}bg" class="fill" style="border-radius:24px;background:#f4f0ff;box-shadow:inset 0 0 0 2.5px #8e6df6"></div><div class="grid3" style="position:relative;height:100%"><div style="display:flex;align-items:center;gap:20px">${ava(a, bg, fit(62, 76))}<div style="position:relative;width:${fit(420, 300)}px;height:${fit(60, 78)}px"><div style="font-size:${fit(28, 37)}px;font-weight:620;letter-spacing:-.02em">${name}</div><div id="r${i}s" class="sub abs" style="top:${fit(35, 45)}px;font-size:${fit(21, 28)}px;white-space:nowrap">${sub}</div></div></div>${[0, 1, 2].map((c) => `<div style="display:grid;place-items:center"><div style="position:relative;width:${fit(44, 56)}px;height:${fit(44, 56)}px;border-radius:28px;box-shadow:inset 0 0 0 2.5px #e4e7ef"><div id="k${i}${c}" class="fill" style="border-radius:28px;padding:${fit(8, 10)}px;background:${i === 2 && c === 2 ? "#e2574c" : "#10a26f"}">${i === 2 && c === 2 ? cross() : tick()}</div></div></div>`).join("")}</div></div>`;
    $("s4").innerHTML = `${chip("ch4", "dispatch", "Dispatch", "Covers call-outs and open visits")}
      <div class="bub c" id="b4" style="width:${fit(620, CW)}px;transform-origin:0 100%"><div class="sub" style="font-size:${fit(23, 29)}px;font-weight:500;margin-bottom:6px">Jo T. · Cleaner</div>So sorry, I can’t make Thursday’s 9 AM at Oak Street.</div>
      <div id="pin" class="c" style="width:0"><div id="pinw" class="pill warn" style="position:absolute;transform:translateX(-50%);top:${fit(-62, -72)}px;box-shadow:0 14px 30px -10px rgba(48,28,110,.4)"><span class="dot"></span>Uncovered</div><div id="ping" class="pill good" style="position:absolute;transform:translateX(-50%);top:${fit(-62, -72)}px;box-shadow:0 14px 30px -10px rgba(48,28,110,.4)"><span style="width:26px;height:26px">${tick("#046c4e", 3.6)}</span>Covered</div><div class="abs" id="pinl" style="left:-2px;top:-16px;width:4px;height:44px;border-radius:2px;background:#a14a05"></div><div id="pulse" class="abs" style="left:-40px;top:-10px;width:80px;height:80px;border-radius:50%;border:4px solid #f0a23c"></div></div>
      <div class="card" id="p4" style="width:${fit(1000, CW)}px;height:${fit(556, 596)}px;left:0;top:0;transform-origin:50% 50%">
        <div style="position:absolute;left:40px;top:34px"><div style="font-size:${fit(40, 47)}px;font-weight:640;letter-spacing:-.032em">Thursday, 9:00 AM</div><div class="sub" style="font-size:${fit(24, 30)}px;margin-top:5px;letter-spacing:-.01em">Standard clean · 214 Oak Street</div></div>
        <div style="position:absolute;right:36px;top:42px;width:240px;height:46px"><div id="st4a" class="pill warn" style="position:absolute;right:0"><span class="dot"></span>Uncovered</div><div id="st4b" class="pill info" style="position:absolute;right:0"><span class="dot"></span>Offer sent</div><div id="st4c" class="pill good" style="position:absolute;right:0"><span style="width:26px;height:26px">${tick("#046c4e", 3.6)}</span>Covered</div></div>
        <div class="grid3 sub" style="position:absolute;left:${fit(52, 42)}px;top:${fit(138, 150)}px;width:${fit(896, 816)}px;font-size:${fit(21, 28)}px;font-weight:550;text-align:center;height:44px"><span></span><span id="hd0">Free</span><span id="hd1">Cleared</span><span id="hd2">On time</span></div>
        ${person(0, "PS", PRIYA, "Priya S.", "6 miles away")}${person(1, "LR", LUIS, "Luis R.", "4 miles away")}${person(2, "SW", SAM, "Sam W.", "On an earlier job")}
      </div>
      <div class="phone c" id="ph4" style="width:352px;height:712px;margin:-356px 0 0 -176px;border-radius:58px;padding:10px"><div class="screen" style="border-radius:48px;background:#f6f4fb"><div class="isl" style="width:92px;height:27px;margin-left:-46px;top:14px"></div>
        <div style="padding:62px 20px 0"><div style="text-align:center;font-size:21px;font-weight:640;letter-spacing:-.02em">Juniper Cleaning Co.</div><div class="sub" style="text-align:center;font-size:16px;margin-top:2px">Offer for Priya</div>
        <div style="margin-top:18px;background:#fff;border-radius:26px;padding:22px;box-shadow:0 0 0 1px rgba(33,26,53,.06),0 12px 26px -14px rgba(48,28,110,.35)"><div class="sub" style="font-size:17px;font-weight:550">Can you take this visit?</div><div style="font-size:29px;font-weight:660;letter-spacing:-.035em;margin-top:8px;line-height:1.12">Thursday<br>9:00 AM</div><div style="height:1px;background:#e9e8f2;margin:15px 0"></div><div style="font-size:18px;line-height:1.55;letter-spacing:-.01em">Standard clean<br>214 Oak Street<br><b style="font-weight:640">You earn $84</b></div></div>
        <div style="position:relative;height:66px;margin-top:18px"><div id="acA" class="btn fill" style="background:linear-gradient(#7a4ff5,#5b2ee0);color:#fff;font-size:24px">Accept</div><div id="acB" class="btn fill" style="background:#10a26f;color:#fff;font-size:24px;gap:10px"><span style="width:28px;height:28px">${tick()}</span>You’re booked</div></div>
        <div id="acN" class="btn" style="height:58px;margin-top:10px;color:#667085;font-size:20px">Can’t make it</div><div class="sub" style="text-align:center;font-size:16px;margin-top:${fit(44, 96)}px">Text link. No app to install.</div></div></div></div>
      <div id="tap4" class="c" style="width:90px;height:90px;margin:-45px;border-radius:50%;background:rgba(255,255,255,.55);border:4px solid #fff"></div>`;
    head($("s4"), { x: fit(120, L0), y: fit(214, 324), size: fit(100, 118), lines: ["Jo called out."], a: 21.75, b: X.covered - 0.75 });
    head($("s4"), { x: fit(120, L0), y: fit(214, 330), size: fit(100, 104), lines: fit(["Thursday’s", "covered."], ["Thursday’s covered."]), a: X.covered - 0.35, b: X.pan2 - 0.05 });

    /* 5: Sales quotes and books */
    const QW = fit(732, 812), SP = fit(384, 426), SW = fit(372, 410), SH = fit(142, 156), ST = fit(478, 436); // quote rows; the two times
    const row = (i, a, b, c) => `<div id="q${i}" class="abs" style="left:44px;top:${fit(134, 118) + i * fit(70, 66)}px;width:${QW}px;height:60px;display:flex;align-items:center;font-size:${fit(29, 37)}px;letter-spacing:-.02em"><span style="font-weight:560">${a}</span><span class="sub" style="font-size:${fit(22, 29)}px;margin-left:14px">${b}</span><span class="num" style="margin-left:auto;font-weight:600">${c}</span></div>`;
    $("s5").innerHTML = `${chip("ch5", "sales", "Sales", "Quotes, follows up and books")}
      <div class="bub c" id="b5" style="width:${fit(700, CW)}px;transform-origin:0 100%"><div class="sub" style="font-size:${fit(23, 29)}px;font-weight:500;margin-bottom:6px">Erin L. · New customer</div>Hi! How much for a <b id="hl0">three-bedroom</b>, <b id="hl1">two-bath</b> home? <b id="hl2">Friday</b> would be great.</div>
      <div class="card" id="p5" style="width:${fit(820, CW)}px;height:${fit(650, 624)}px;left:0;top:0;transform-origin:50% 50%">
        <div style="position:absolute;left:44px;top:${fit(36, 34)}px;font-size:${fit(36, 46)}px;font-weight:640;letter-spacing:-.032em">Quote for Erin</div>
        <div style="position:absolute;right:36px;top:36px;width:300px;height:46px"><div id="st5a" class="pill info" style="position:absolute;right:0">From your price list</div><div id="st5b" class="pill info" style="position:absolute;right:0"><span class="dot"></span>Sent</div><div id="st5c" class="pill good" style="position:absolute;right:0"><span style="width:26px;height:26px">${tick("#046c4e", 3.6)}</span>Booked</div></div>
        ${[[210, 90], [270, 70], [240, 70]].map(([a, b], i) => `<div id="sk${i}" class="abs" style="left:44px;top:${fit(154, 138) + i * fit(70, 66)}px;width:${QW}px;height:20px"><div class="abs" style="width:${a}px;height:20px;border-radius:10px;background:#eceaf5"></div><div class="abs" style="left:${QW - b}px;width:${b}px;height:20px;border-radius:10px;background:#eceaf5"></div></div>`).join("")}<div id="sk3" class="abs" style="left:44px;top:${fit(402, 370)}px;width:${QW}px;height:20px"><div class="abs" style="width:120px;height:20px;border-radius:10px;background:#eceaf5"></div><div class="abs" style="left:${QW - 180}px;top:-18px;width:180px;height:56px;border-radius:18px;background:#eceaf5"></div></div>${[0, 1].map((i) => `<div id="sk${4 + i}" class="abs" style="left:${32 + i * SP}px;top:${ST}px;width:${SW}px;height:${SH}px;border-radius:24px;background:#f6f5fb"></div>`).join("")}
        ${row(0, "Standard clean", "base price", "$120")}${row(1, "2 extra bedrooms", "$20 each", "$40")}${row(2, "1 extra bathroom", "", "$25")}
        <div id="ql" style="position:absolute;left:44px;top:${fit(352, 320)}px;width:${QW}px;height:2px;background:#e4e7ef;transform-origin:0 0"></div>
        <div id="qt" class="abs" style="left:44px;top:${fit(366, 330)}px;width:${QW}px;display:flex;align-items:center;height:${fit(92, 98)}px"><span style="font-size:${fit(30, 38)}px;font-weight:560">Per visit</span><span id="tot" class="num" style="margin-left:auto;font-size:${fit(80, 92)}px;font-weight:680;letter-spacing:-.05em">$185</span></div>
        <div id="slots" style="position:absolute;left:32px;top:${ST}px;width:${SP + SW}px;height:${SH}px">
          ${["9:00 AM", "1:00 PM"].map((s, i) => `<div id="sl${i}" class="abs" style="left:${i * SP}px;width:${SW}px;height:${SH}px;border-radius:24px;background:#f6f4fb;box-shadow:inset 0 0 0 2px #e4e0f3;overflow:hidden"><div id="sl${i}f" class="fill" style="background:linear-gradient(135deg,#7a4ff5,#5126c7)"></div><div id="sl${i}t" style="position:relative;padding:25px 28px"><div style="font-size:${fit(21, 28)}px;font-weight:550;opacity:.7">Friday</div><div style="font-size:${fit(36, 46)}px;font-weight:650;letter-spacing:-.035em;margin-top:2px">${s}</div><div style="position:absolute;right:26px;top:${fit(26, 27)}px;font-size:${fit(19, 25)}px;font-weight:550;opacity:.75">${i ? "Luis is free" : "Priya is free"}</div></div></div>`).join("")}
        </div></div>`;
    head($("s5"), { x: fit(1040, L0), y: fit(214, 318), size: fit(92, 106), lines: ["Erin wants a price."], a: 34.2, b: X.booked - 0.55 });
    head($("s5"), { x: fit(1040, L0), y: fit(214, 318), size: fit(92, 106), lines: ["Friday’s booked."], a: X.booked - 0.15, b: X.pan3 - 0.05 });

    /* 6: Selestial stops and asks */
    const steps = (i, h, size) => `<div id="d${i}t" class="abs" style="top:4px;left:4px;height:${h}px;border-radius:16px;background:linear-gradient(#7a4ff5,#5b2ee0);box-shadow:0 6px 14px -4px rgba(81,38,199,.6)"></div>${LV.map((l, k) => `<div id="d${i}${k}" class="abs" style="left:${4 + LX[k]}px;top:4px;width:${LW[k]}px;height:${h}px;display:grid;place-items:center;font-size:${size}px;font-weight:570;letter-spacing:-.012em">${l}</div>`).join("")}`;
    const dial = fit(
      (i, agent, label) => `<div id="d${i}" class="abs" style="left:36px;top:${34 + i * 108}px;width:1248px;height:92px;display:flex;align-items:center;gap:20px"><img src="assets/${agent}.webp" style="width:62px;height:62px;border-radius:50%"/><div style="font-size:27px;font-weight:560;letter-spacing:-.022em">${label}</div><div style="position:relative;margin-left:auto;width:688px;height:60px;border-radius:20px;background:#f1eff8;padding:4px">${steps(i, 52, 20)}</div></div>`,
      // Tall: the setting sits under its label, at full width
      (i, agent, label) => `<div id="d${i}" class="abs" style="left:41px;top:${36 + i * 184}px;width:818px;height:168px"><div style="display:flex;align-items:center;gap:20px"><img src="assets/${agent}.webp" style="width:70px;height:70px;border-radius:50%"/><div style="font-size:38px;font-weight:600;letter-spacing:-.026em">${label}</div></div><div style="position:relative;margin-top:14px;width:818px;height:72px;border-radius:20px;background:#f1eff8">${steps(i, 64, 27)}</div></div>`
    );
    $("s6").innerHTML = `
      <div class="bub c" id="b6" style="width:${fit(840, CW)}px;margin-left:${fit(-420, -450)}px;transform-origin:50% 100%;display:flex;gap:22px;align-items:center">${ava("M", MARIA, fit(70, 88))}<div><div class="sub" style="font-size:${fit(23, 29)}px;font-weight:500;margin-bottom:4px">Maria G. · Regular customer</div>Could you do 20% off if we keep it recurring?</div></div>
      <div id="gauge" class="c" style="width:${GW}px;height:200px;margin:-100px 0 0 -${GW / 2}px">
        <div class="abs" style="top:86px;width:${GW}px;height:30px;border-radius:15px;background:#fff;box-shadow:0 0 0 1px rgba(33,26,53,.07),0 14px 30px -12px rgba(48,28,110,.3)"></div>
        <div id="gz" class="abs" style="left:${GW * 0.4}px;top:86px;width:${GW * 0.6}px;height:30px;border-radius:0 15px 15px 0;background:repeating-linear-gradient(115deg,#ffe3bd 0 10px,#fff3e0 10px 20px)"></div>
        <div id="gf" class="abs" style="top:86px;height:30px;border-radius:15px;background:linear-gradient(90deg,#b39eff,#6838ef)"></div>
        <div id="gk" class="abs" style="top:71px;width:60px;height:60px;margin-left:-30px;border-radius:50%;background:#6838ef;border:7px solid #fff;box-shadow:0 10px 24px -4px rgba(81,38,199,.65)"></div>
        <div id="gm" class="abs" style="left:${GW * 0.8}px;top:0"><div class="pill" style="position:absolute;transform:translateX(-50%);top:${fit(8, -2)}px;background:#fff;color:#d6528a;box-shadow:0 10px 26px -10px rgba(48,28,110,.4)">Maria asks for 20%</div><div class="abs" style="left:-2px;top:62px;width:4px;height:60px;border-radius:2px;background:#d6528a"></div></div>
        <div id="gg" class="abs" style="left:${GW * 0.4}px;top:40px"><div class="abs" style="left:-7px;top:12px;width:14px;height:112px;border-radius:7px;background:#211a35"></div><div class="pill" style="position:absolute;transform:translateX(-50%);top:138px;background:#211a35;color:#fff">Your limit: 10%</div></div>
      </div>
      <div class="card" id="p6" style="width:${fit(860, CW)}px;height:${fit(372, 440)}px;left:0;top:0;transform-origin:50% 50%;box-shadow:0 0 0 2.5px #f0a23c,0 30px 80px -24px rgba(120,60,10,.45),0 60px 110px -50px rgba(48,28,110,.4)">
        <div style="position:absolute;left:36px;top:32px;display:flex;gap:18px;align-items:center"><img src="assets/sales.webp" style="width:${fit(68, 88)}px;height:${fit(68, 88)}px;border-radius:50%"/><div><div style="font-size:${fit(28, 38)}px;font-weight:640;letter-spacing:-.025em">Sales is asking you</div><div class="sub" style="font-size:${fit(21, 28)}px;margin-top:2px">Nothing goes out until you decide</div></div></div>
        <div class="pill warn" style="position:absolute;right:32px;top:42px"><span class="dot"></span>Needs you</div>
        <div style="position:absolute;left:36px;top:${fit(130, 154)}px;font-size:${fit(35, 45)}px;font-weight:620;letter-spacing:-.032em">Maria wants 20% off a recurring clean.</div>
        <div class="sub" style="position:absolute;left:36px;top:${fit(180, 216)}px;font-size:${fit(25, 32)}px;letter-spacing:-.012em">Your limit is 10%. Both replies are ready to send.</div>
        <div style="position:absolute;left:36px;top:${fit(250, 294)}px;width:${fit(470, 490)}px;height:${fit(84, 108)}px"><div id="hbA" class="btn fill" style="background:linear-gradient(#7a4ff5,#5b2ee0);color:#fff;font-size:${fit(28, 37)}px;overflow:hidden"><div id="hbf" class="abs" style="height:100%;width:100%;background:#3f1d9e;transform-origin:0 0"></div><span style="position:relative">Hold to offer 10%</span></div><div id="hbB" class="btn fill" style="background:#10a26f;color:#fff;font-size:${fit(28, 37)}px;gap:12px"><span style="width:32px;height:32px">${tick()}</span>Approved by you</div></div>
        <div id="kp" class="btn" style="position:absolute;left:${fit(524, 542)}px;top:${fit(250, 294)}px;width:${fit(300, 322)}px;height:${fit(84, 108)}px;box-shadow:inset 0 0 0 2px #dcd8ea;font-size:${fit(26, 34)}px">Keep my price</div></div>
      ${fit(`<div id="cur" class="c" style="width:0;height:0"><svg width="64" height="64" viewBox="0 0 24 24" style="filter:drop-shadow(0 6px 8px rgba(20,8,50,.4))"><path d="M4 2.5 L4 19 L8.4 15 L11.2 21.3 L14.2 20 L11.5 13.8 L17.5 13.4Z" fill="#211a35" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg></div>`, `<div id="cur" class="c" style="width:104px;height:104px;margin:-52px;border-radius:50%;background:rgba(255,255,255,.5);border:5px solid #fff;box-shadow:0 10px 24px -6px rgba(20,8,50,.5)"></div>`)}
      <div class="card" id="p6b" style="width:${fit(1320, CW)}px;height:${fit(484, 772)}px;left:0;top:0;transform-origin:50% 50%">${dial(0, "sales", "Send follow-up messages")}${dial(1, "dispatch", "Offer a visit to the next cleaner")}${dial(2, "sales", "Discount above your limit")}${dial(3, "recruiter", "Send a hiring offer")}</div>`;
    head($("s6"), { x: CX, y: fit(92, 250), size: fit(96, 104), align: "center", lines: ["Maria wants 20% off."], a: 44.25, b: X.bump - 0.15 });
    head($("s6"), { x: CX, y: fit(92, 236), size: fit(96, 116), align: "center", lines: fit(["Selestial stops. And asks you."], ["Selestial stops.", "And asks you."]), a: X.bump + 0.05, b: X.approved + 0.2, gap: 0.16 });
    head($("s6"), { x: CX, y: fit(92, 296), size: fit(96, 112), align: "center", lines: ["You set the prices."], a: X.dial + 0.15, b: 53.55 });
    head($("s6"), { x: CX, y: fit(92, 244), size: fit(96, 108), align: "center", lines: fit(["You decide what needs approval."], ["You decide what", "needs approval."]), a: 53.8, b: X.dusk - 0.15 });

    /* 7: the team, and the record */
    const team = [["marketing", "Marketing"], ["sales", "Sales"], ["prospector", "Prospector"], ["recruiter", "Recruiter"], ["dispatch", "Dispatch"], ["customer-care", "Care"], ["quality", "Quality"], ["retention", "Retention"]];
    const led = [["dispatch", "Dispatch found cover for Thursday", "Priya accepted"], ["sales", "Sales sent Erin her quote", "$185 a visit"], ["sales", "Erin booked her first clean", "Friday, 9:00 AM"], [null, "You approved 10% for Maria", "Above your limit, so it asked"], ["recruiter", "Recruiter booked an interview", "Dana K. · Thursday, 2:00 PM"]];
    $("s7").innerHTML = `<div id="orb" class="abs"><svg id="rings" width="1" height="1" class="abs"><g fill="none" stroke="#fff"><ellipse id="el0" rx="640" ry="218" stroke-opacity=".34" stroke-width="2.5"/><ellipse id="el1" rx="360" ry="122" stroke-opacity=".24" stroke-width="2.5"/><ellipse id="dash" rx="640" ry="218" stroke="#ffd9b0" stroke-opacity=".9" stroke-width="4" stroke-linecap="round" pathLength="100" stroke-dasharray="7 18"/></g></svg>
      <div id="hub" class="c" style="width:210px;height:210px;margin:-105px;z-index:100;border-radius:50%;background:radial-gradient(circle at 32% 20%,#9a7bff,#6838ef 46%,#4a1fbd);box-shadow:0 0 0 12px rgba(255,255,255,.1),0 0 110px 30px rgba(142,109,246,.75);display:grid;place-items:center"><div style="transform:scale(1.28)">${mark("hubg", "#fff", "#e2d9ff")}</div></div>
      ${team.map(([a, n], i) => `<div id="a${i}" class="c" style="width:132px;height:132px;margin:-66px"><img src="assets/${a}.webp" style="width:132px;height:132px;border-radius:50%;box-shadow:0 0 0 5px #fff,0 22px 44px -10px rgba(10,4,40,.65)"/><div id="nm${i}" style="position:absolute;top:144px;left:50%;transform:translateX(-50%);font-size:${fit(26, 32)}px;font-weight:620;letter-spacing:-.02em;color:#fff;white-space:nowrap;text-shadow:0 2px 14px rgba(30,12,80,.7)">${n}</div></div>`).join("")}</div>
      <div class="card" id="p7" style="width:${fit(700, CW)}px;height:${fit(620, 692)}px;left:0;top:0"><div style="position:absolute;left:40px;top:${fit(32, 30)}px;font-size:${fit(32, 42)}px;font-weight:640;letter-spacing:-.03em">Activity</div><div class="sub" style="position:absolute;right:40px;top:40px;font-size:${fit(21, 28)}px">What happened, and why</div><div id="ll" class="abs" style="left:${fit(71, 78)}px;top:${fit(130, 150)}px;width:3px;height:${fit(424, 468)}px;background:#e2d9ff;transform-origin:0 0"></div>
      ${led.map(([a, m, s], i) => `<div id="l${i}" class="abs" style="left:40px;top:${fit(96, 98) + i * fit(102, 116)}px;width:${fit(620, 820)}px;height:${fit(92, 106)}px;display:flex;align-items:center;gap:22px">${a ? `<img src="assets/${a}.webp" style="width:${fit(64, 78)}px;height:${fit(64, 78)}px;border-radius:50%;box-shadow:0 0 0 6px #fff"/>` : ava("You", "#211a35", fit(64, 78), `box-shadow:0 0 0 6px #fff;font-size:${fit(21, 26)}px`)}<div style="flex:1"><div style="font-size:${fit(26, 37)}px;font-weight:600;letter-spacing:-.024em">${m}</div><div class="sub" style="font-size:${fit(21, 28)}px;margin-top:3px;letter-spacing:-.01em">${s}</div></div><div style="width:${fit(34, 44)}px;height:${fit(34, 44)}px;border-radius:22px;background:#dff7ec;padding:${fit(6, 8)}px">${tick("#046c4e", 3.8)}</div></div>`).join("")}</div>`;
    head($("s7"), { x: CX, y: fit(84, 236), size: fit(96, 106), align: "center", color: "#fff", lines: fit(["Eight agents. One set of records."], ["Eight agents.", "One set of records."]), a: 56.75, b: X.ledger - 0.15 });
    head($("s7"), { x: fit(120, L0), y: fit(84, 232), size: fit(88, 86), color: "#fff", lines: ["Every step, on the record."], a: X.ledger + 0.15, b: X.night - 0.1 });

    /* 8: the next night */
    head($("s8"), { x: fit(118, 72), y: fit(96, 232), size: fit(148, 176), color: "#ffffff", weight: 600, lines: ["8:52 PM"], a: 63.45, b: X.tilt - 0.15 });
    head($("s8"), { x: fit(126, 82), y: fit(262, 430), size: fit(44, 54), color: "#b9a9e6", weight: 500, lines: ["Wednesday"], a: 63.65, b: X.tilt - 0.2 });
    add($("s8"), `<div id="quiet" class="c" style="width:430px;height:96px;margin:-48px 0 0 -215px;border-radius:32px;background:rgba(255,255,255,.97);display:flex;align-items:center;gap:18px;padding:0 24px;box-shadow:0 26px 60px -14px rgba(5,2,20,.8)"><div style="width:56px;height:56px;border-radius:16px;background:linear-gradient(135deg,#6838ef,#5126c7);display:grid;place-items:center"><div style="height:38px;width:22px"><div style="transform:scale(.38);transform-origin:0 0">${mark("qg", "#fff", "#fff")}</div></div></div><div><div style="font-size:26px;font-weight:640;letter-spacing:-.025em">All handled</div><div class="sub" style="font-size:20px;margin-top:1px">Nothing needs you tonight</div></div></div>`);

    /* 9: end card */
    $("s9").innerHTML = `<div id="glow9" class="c" style="width:1100px;height:1100px;margin:-550px;background:radial-gradient(closest-side,rgba(142,109,246,.6),rgba(104,56,239,.22) 45%,rgba(104,56,239,0))"></div><div id="ring9" class="c" style="width:400px;height:400px;margin:-200px;border-radius:50%;border:3px solid #d9ccff"></div>
      <div id="mk9" class="c" style="width:58.43px;height:100px;margin:-50px 0 0 -29.2px">${mark("m9")}</div><div id="wd9c" class="abs" style="left:${fit(710, 290)}px;top:${fit(356, 716)}px;width:500px;height:110px;overflow:hidden"><div id="wd9" class="abs" style="transform-origin:0 0">${word()}</div></div>
      ${fit(`<div id="cta" class="c" style="width:640px;margin-left:-320px;display:flex;justify-content:center;align-items:center;gap:28px"><div class="btn" style="height:76px;padding:0 38px;border-radius:24px;background:#fff;color:#5126c7;font-size:29px;font-weight:660;box-shadow:0 20px 50px -12px rgba(104,56,239,.8)">Book a call</div><div style="color:#fff;font-size:34px;font-weight:600;letter-spacing:-.025em">selestial.io</div></div>`, `<div id="cta" class="c" style="width:700px;margin-left:-350px;display:flex;justify-content:center"><div class="btn" style="height:96px;padding:0 48px;border-radius:48px;background:#fff;color:#5126c7;font-size:40px;font-weight:660;box-shadow:0 20px 50px -12px rgba(104,56,239,.8)">Book a call at selestial.io</div></div>`)}`;
    head($("s9"), { x: CX, y: fit(512, 896), size: fit(62, 84), align: "center", color: "#fff", weight: 580, lines: ["You set the standards."], a: VO["9a"] + 0.02, b: 99, gap: 0.12 });
    head($("s9"), { x: CX, y: fit(588, 992), size: fit(62, 84), align: "center", color: "#c9b8ff", weight: 580, lines: fit(["Selestial carries the work forward."], ["Selestial carries", "the work forward."]), a: VO["9a"] + 1.55, b: 99, gap: 0.14 });

    CLOCK = [[0, "night"], [X.sunrise, "night"], [X.sunrise + 1.2, "dawn"], [X.sunrise + 2.7, "day"], [41.5, "day"], [45.5, "gold"], [54.6, "gold"], [57.4, "dusk"], [61.2, "dusk"], [64.2, "night"], [90, "night"]];
    show("s8", true);
  }

  /* ---------- Sky points: seeded, so they never jump ---------- */
  let sd = 99; const rnd = () => ((sd = (sd * 48271) % 2147483647) / 2147483647);
  const STARS = Array.from({ length: 520 }, () => ({ x: rnd() * W, y: rnd() * H * 1.4, r: 0.5 + rnd() ** 3 * 1.9, p: rnd() * 6.28, f: 0.5 + rnd() * 1.6, d: 0.04 + rnd() * 0.1, big: rnd() > 0.965 }));
  const MOTES = Array.from({ length: 90 }, () => ({ a: rnd() * 6.28, v: 0.25 + rnd() * 1.1, r: 1 + rnd() * 3, p: rnd() }));
  const sparkle = (g, x, y, s, o, c = "#fff") => { g.globalAlpha = o; g.fillStyle = c; g.beginPath(); g.moveTo(x, y - s); g.quadraticCurveTo(x + s * 0.09, y - s * 0.09, x + s, y); g.quadraticCurveTo(x + s * 0.09, y + s * 0.09, x, y + s); g.quadraticCurveTo(x - s * 0.09, y + s * 0.09, x - s, y); g.quadraticCurveTo(x - s * 0.09, y - s * 0.09, x, y - s); g.fill(); };
  const orbGlow = (g, x, y, r, o, c) => { if (r <= 0 || o <= 0) return; const k = g.createRadialGradient(x, y, 0, x, y, r); k.addColorStop(0, `rgba(255,255,255,${o})`); k.addColorStop(0.25, `rgba(${c},${o * 0.75})`); k.addColorStop(1, `rgba(${c},0)`); g.globalAlpha = 1; g.fillStyle = k; g.fillRect(x - r, y - r, r * 2, r * 2); };

  /** Even spacing around the orbit: turns a share of its length into an angle, so nobody bunches up at the ends. */
  function orbit(rx, ry) {
    if (orbit.key === `${rx},${ry}`) return orbit.arc;
    const A = [0];
    for (let i = 1; i <= 720; i++) { const a = (i / 720) * Math.PI * 2; A[i] = A[i - 1] + Math.hypot(rx * Math.sin(a), ry * Math.cos(a)); }
    orbit.key = `${rx},${ry}`;
    return (orbit.arc = (share) => { const want = (((share % 1) + 1) % 1) * A[720]; let i = 1; while (i < 720 && A[i] < want) i++; return ((i - (A[i] - want) / (A[i] - A[i - 1])) / 720) * Math.PI * 2; });
  }

  /* ---------- Camera: what world point is at the centre of the screen, and how close ---------- */
  function camera(t) {
    const X = E.ev, L = STREET.PLACES, [wx, wy] = L.ownerWindow;
    const at = (house, sx, z, gy) => ({ fx: house - (sx - CX) / z, fy: -(gy - CY) / z, z });
    if (t < 8) {
      const push = P(t, 0, 7, ease.lin), z0 = fit(1.5, 1.7) + push * 0.14, p = P(t, 5.0, 7.55, (q) => q * q * (3 - 2 * q) * (0.35 + 0.65 * q));
      const z = Math.exp(lerp(Math.log(z0), Math.log(fit(17, 27)), p)), ox = fit(60 * (1 - push * 0.4), -50), oy = 0;
      const sx = (ox - 30) * Math.pow(1 - p, 1.5), sy = (fit(900, 1300) + wy * z0 - CY) * Math.pow(1 - p, 1.5) + oy;
      return { fx: wx - sx / z, fy: wy - sy / z, z };
    }
    const keys = fit([
      [8, { fx: 3300, fy: -2600, z: 0.84 }], [X.sunrise - 0.4, { fx: 3300, fy: -2500, z: 0.84 }],
      [X.sunrise + 2.2, at(L.oak, 470, 0.84, 990)], [X.pan2, at(L.oak, 440, 0.86, 994)],
      [X.pan2 + 1.7, at(5065, 1430, 0.84, 990)], [X.pan3, at(5065, 1400, 0.86, 994)],
      [X.pan3 + 1.8, at(L.maria, 960, 0.84, 1000)], [X.dusk - 0.4, at(L.maria, 960, 0.87, 1004)],
      [X.dusk + 2.2, at(6300, 960, 0.8, 1060)], [X.night - 0.5, at(5600, 960, 0.8, 1060)],
      [X.night + 2.7, { fx: wx - 30 / 1.5, fy: -240, z: 1.5 }], [X.tilt, { fx: wx - 18 / 1.62, fy: -222, z: 1.62 }],
      [X.tilt + 2.3, { fx: wx + 40, fy: -690, z: 1.12 }], [78, { fx: wx + 60, fy: -716, z: 1.09 }],
    ], [
      [8, { fx: 3300, fy: -2600, z: 0.84 }], [X.sunrise - 0.4, { fx: 3300, fy: -2500, z: 0.84 }],
      [X.sunrise + 2.2, at(L.oak, 330, 1.06, 1596)], [X.pan2, at(L.oak, 310, 1.08, 1600)],
      [X.pan2 + 1.7, at(5065, 760, 1.06, 1596)], [X.pan3, at(5065, 740, 1.08, 1600)],
      [X.pan3 + 1.8, at(L.maria, 540, 1.06, 1600)], [X.dusk - 0.4, at(L.maria, 540, 1.09, 1604)],
      [X.dusk + 2.2, at(6300, 540, 1, 1640)], [X.night - 0.5, at(5600, 540, 1, 1640)],
      [X.night + 2.7, at(wx + 46, 540, 1.7, 1300)], [X.tilt, at(wx + 46, 540, 1.82, 1300)],
      [X.tilt + 2.3, at(wx + 46, 540, 1.26, 2010)], [78, at(wx + 46, 540, 1.23, 2036)],
    ]);
    let i = 0;
    while (i < keys.length - 2 && t >= keys[i + 1][0]) i++;
    const [ta, a] = keys[i], [tb, b] = keys[i + 1], big = Math.abs(a.fx - b.fx) > 300 || Math.abs(a.fy - b.fy) > 200;
    const p = P(t, ta, tb, big ? ease.io : ease.sine);
    return { fx: lerp(a.fx, b.fx, p), fy: lerp(a.fy, b.fy, p), z: Math.exp(lerp(Math.log(a.z), Math.log(b.z), p)) };
  }

  /* ---------- Frame ---------- */
  function seek(t) {
    const X = E.ev, root = stage.style, pal = palette(t), cam = camera(t);
    const toS = (x, y) => [CX + (x - cam.fx) * cam.z, CY + (y - cam.fy) * cam.z];

    /* World */
    const click = t >= X.click;
    for (const k in pal) if (k !== "dark") root.setProperty(`--${k}`, pal[k]);
    const eve = P(t, 56.4, 58.2, ease.sine) * (1 - P(t, 62.3, 64.2, ease.sine));
    const flick = 1 - 0.05 * Math.max(0, Math.sin(t * 9)) * 0.4;
    root.setProperty("--ownerLit", t < 10 ? flick : t < 60 ? 0 : click ? 0 : P(t, 57, 60));
    root.setProperty("--ownerRest", t < 10 ? 0.0 : click ? 0 : eve);
    root.setProperty("--othersOff", eve);
    root.setProperty("--others", t < 10 ? 0.0 : eve * P(t, 56.6, 57.6)); root.setProperty("--othersB", t < 10 ? 0.16 : t > 62 ? Math.max(0.12, eve) : eve * P(t, 57.2, 58.4));
    for (const k of ["oakLit", "erinLit", "mariaLit"]) root.setProperty(`--${k}`, eve);
    root.setProperty("--porch", pal.dark * 0.85); root.setProperty("--lampOn", clamp(pal.dark * 1.3)); root.setProperty("--farLit", clamp(pal.dark) * 0.9);
    root.setProperty("--person", t < 10 ? 1 : 1 - P(t, 67.35, 68.1, ease.sine));
    root.setProperty("--buzz", t < 10 ? 0.4 + 0.6 * Math.max(decay(t, 1.7, 2.4), decay(t, 3.0, 2.4), decay(t, 4.2, 2.4)) : 0);

    const starless = 1 - clamp((1 - pal.dark) * 2.6);
    $("sky").style.background = `linear-gradient(180deg,${pal.sky0} 0%,${pal.sky1} ${t > 20 && t < 60 ? 46 : 52}%,${pal.sky2} 92%)`;
    const outdoors = t < 7.7 || t > 13.4;
    show("world", (t < 7.7 || t > X.sunrise - 0.5) && outdoors); show("moon", pal.dark > 0.6 && (t < 7.7 || t > 62));
    if ($("world").style.display !== "none") {
      const z = cam.z, tr = (d, base) => { const zz = 1 + (z - 1) * d; return `translate(${(CX - cam.fx * d * zz * 0.9).toFixed(2)}px,${(CY + (-cam.fy * z) * (0.35 + 0.65 * d) + base).toFixed(2)}px) scale(${zz.toFixed(5)})`; };
      $("hillA").style.transform = tr(0.22, 60); $("hillB").style.transform = tr(0.45, 30);
      $("street").style.transform = `translate(${(CX - cam.fx * z).toFixed(3)}px,${(CY - cam.fy * z).toFixed(3)}px) scale(${z.toFixed(5)})`;
    }
    const z1 = fit(1.5, 1.7);
    T("moon", { x: fit(1610, 905) - (cam.z - z1) * 26, y: fit(190, 340) + (t > 60 ? (-cam.fy - fit(240, 200)) * 0.12 : 0) - (t < 8 ? (cam.z - z1) * 20 : 0), o: starless });
    const sunrise = P(t, X.sunrise, X.sunrise + 2.6, ease.io), set = P(t, 53, 58, ease.sine);
    T("sun", { x: lerp(fit(1180, 620), fit(1500, 840), P(t, 22, 58, ease.lin)), y: lerp(fit(1350, 2150), fit(380, 720), sunrise) + set * fit(640, 1000), s: lerp(1, 0.9, sunrise), o: pal.sun * sunrise });
    show("clouds", t > X.sunrise && t < 63);
    if (t > X.sunrise && t < 63) for (let i = 0; i < 5; i++) { const n = $(`cl${i}`), d = n.dataset, span = fit(2500, 1700); T(n, { x: ((((+d.x - cam.fx * 0.12 + t * 7) % span) + span) % span) - 260, y: fit(+d.y, +d.y * 2.5 + 40) + (cam.fy + fit(556, 593)) * -0.3 + 40, s: +d.s, o: (1 - pal.dark) ** 1.5 * 0.6 + pal.dark * 0.07 }); }
    $("haze").style.background = `linear-gradient(180deg,rgba(255,255,255,0) 55%,rgba(${pal.dark > 0.5 ? "11,7,25" : "255,255,255"},${pal.dark > 0.5 ? 0.42 : 0.0}) 100%)`;

    /* Stars */
    const g = ($.g1 ??= $("stars").getContext("2d")); g.setTransform(2, 0, 0, 2, 0, 0); g.clearRect(0, 0, W, H);
    if (starless > 0.01) {
      // Stars step back where the name and the line are read
      const quiet = t > 60 ? P(t, X.end - 0.6, X.end + 0.2) : P(t, 15.2, 15.8);
      const boost = 1 + 0.9 * P(t, X.click + 0.1, X.click + 1.6);
      for (const s of STARS) {
        const y = (((s.y - cam.fy * cam.z ** 0.2 * s.d * 2.2) % (H * 1.4)) + H * 1.4) % (H * 1.4) - 60, x = (((s.x - cam.fx * s.d * 0.5) % W) + W) % W;
        if (y > H || (t < 60 ? t < 7 : t < X.tilt) && x > fit(90, 50) && x < fit(670, 740) && y > fit(80, 220) && y < fit(330, 520)) continue;
        const o = clamp((0.35 + 0.35 * Math.sin(t * s.f + s.p) + 0.3) * starless * clamp(1.15 - y / fit(900, 1500)) * boost) * (1 - quiet * clamp(1.6 - Math.hypot((x - CX) / 430, (y - fit(450, t > 60 ? 930 : 830)) / fit(300, 420)) * 1.1));
        if (o < 0.02) continue;
        if (s.big) sparkle(g, x, y, (7 + 3 * Math.sin(t * s.f + s.p)) * boost ** 0.5, o * 0.95, "#efe8ff");
        else { g.globalAlpha = o; g.fillStyle = "#efe8ff"; g.beginPath(); g.arc(x, y, s.r, 0, 6.3); g.fill(); }
      }
      g.globalAlpha = 1;
    }

    drawHeads(t);
    const f = ($.g2 ??= $("fx").getContext("2d")); f.setTransform(1, 0, 0, 1, 0, 0); f.clearRect(0, 0, W, H); f.globalAlpha = 1;

    /* 1 */
    if (show("s1", t < 7.6)) {
      const [wx, wy] = toS(STREET.PLACES.ownerWindow[0] + 10, STREET.PLACES.ownerWindow[1] - 30);
      fit([["m1", 1.7, 150, -250], ["m2", 3.0, 330, -190], ["m3", 4.2, 210, -390]], [["m1", 1.7, -60, -300], ["m2", 3.0, 320, -250], ["m3", 4.2, 150, -470]]).forEach(([id, a, dx, dy], i) => {
        const p = spring(t, a, 1.1, 0.72), out = P(t, 5.0, 5.7, ease.in);
        T(id, { x: wx + dx * p, y: wy + dy * p + Math.sin(t * 1.5 + i) * 5, s: (0.2 + 0.8 * p + out * 0.6) * fit(1, 1.5), r: (i - 1) * 3 * p, o: clamp((t - a) * 5) * (1 - out) });
      });
    }

    /* 2 */
    if (show("s2", t > 6.7 && t < 15.05)) {
      const inn = P(t, 6.75, 7.4, ease.io), lift = P(t, X.lift, X.lift + 1.0, ease.io);
      T("kitchen", { x: fit(0, 100), s: (lerp(1.35, 1.04, P(t, 6.7, 9.5)) + (t - 7) * 0.004) * fit(1, 1.78), o: inn * (1 - lift) });
      const shake = [X.msg1, X.msg2, X.msg3].reduce((v, a) => v + Math.sin((t - a) * 95) * decay(t, a, 9) * 9, 0);
      const pin = P(t, 6.8, 8.0);
      T("ph2", { x: fit(470, 540) + shake, y: fit(560, 834) + (1 - pin) * 260 + lift * fit(760, 1500), z: fit(0, -340), rx: fit(14, 8), ry: fit(24, 13) - (t - 7) * 0.9, r: fit(-5, -3) + shake * 0.12, s: fit(0.96, 1.58), o: inn * (1 - P(t, X.lift + 0.4, X.lift + 1.0)) });
      T("phsh", { x: fit(480, 540), y: fit(1010, 1700), z: fit(0, -700), s: fit(1, 1.5), o: inn * (1 - lift) });
      [X.msg1, X.msg2, X.msg3].forEach((a, i) => T(`n${i}`, { y: (1 - spring(t, a, 2, 0.7)) * -40, s: 0.9 + 0.1 * spring(t, a, 2, 0.7), o: fit(1, 0) * clamp((t - a) * 8) }));
      [["c1", X.msg1, fit(250, 690)], ["c2", X.msg2, fit(520, 930)], ["c3", X.msg3, fit(800, 1170)]].forEach(([id, a, y], i) => {
        const p = spring(t, a + 0.06, 1.35, 0.68), age = t - a, d = X.lift + i * 0.1, fly = X.hit - 0.05 - d, go = P(t, d, d + fly, ease.go);
        const AX = fit([-420, 380, -200], [-220, 210, -130])[i], AY = [-60, 200, 120][i];
        const x0 = fit(520, 540), y0 = fit(420, 760) + i * fit(100, 150), x = lerp(x0, fit(1260 + (i % 2) * 40, 525 + (i % 2) * 20), p), yy = lerp(y0, y, p) + Math.sin(t * 1.1 + i * 2) * 5;
        // Each message leaves the table on its own arc and shrinks into a point of light
        const gx = lerp(x, HX, go) + Math.sin(go * Math.PI) * AX, gy = lerp(yy, HY, go) + Math.sin(go * Math.PI) * AY;
        T(id, { x: gx, y: gy, z: Math.max(0, 1 - age * 1.4) * 160 * p + fit(0, (i - 1) * 60), s: Math.max(0.02, lerp(0.35, 1, p) * (1 - go * 0.97)), ry: lerp(26, -5, p) * (1 - go), rx: lerp(-8, 2, p), r: (1 - p) * -8 + go * [-40, 35, -25][i], o: clamp(age * 7) * (1 - P(go, 0.62, 0.92, ease.lin)) });
        if (go > 0.18 && t < X.hit) {
          f.globalCompositeOperation = "lighter";
          for (let k = 0; k < 16; k++) { const q = ease.go(clamp((t - k * 0.013 - d) / fly)), tx = lerp(x, HX, q) + Math.sin(q * Math.PI) * AX, ty = lerp(yy, HY, q) + Math.sin(q * Math.PI) * AY; orbGlow(f, tx, ty, (150 - k * 7) * P(go, 0.18, 0.7, ease.lin), 0.36 * (1 - k / 16) * P(go, 0.18, 0.6, ease.lin), ["255,160,110", "110,220,200", "255,140,190"][i]); }
          f.globalCompositeOperation = "source-over";
        }
      });
    }

    /* 3 */
    const hit = t - X.hit, up = P(t, X.sunrise, X.sunrise + 1.3, ease.in);
    if (show("s3", hit > -0.7 && t < X.sunrise + 1.4)) {
      const pre = P(t, X.hit - 0.6, X.hit, ease.in), m = spring(t, X.hit - 0.03, 1.5, 0.55), lk = P(t, 15.4, 16.15, ease.io);
      const RISE = fit(620, 1100), cx = lerp(HX, fit(648, 228), lk), cy = fit(400, 730) + (1 - lk) * 30 - up * RISE, br = 1 + 0.02 * Math.sin(t * 2);
      T("glow", { x: lerp(HX, fit(900, 500), lk), y: cy, s: hit < 0 ? 0.35 * pre : lerp(1.25, 0.95, P(t, X.hit, X.hit + 2)) * br, o: (hit < 0 ? pre : 0.95) * (1 - up) });
      T("rays", { x: cx, y: cy, r: t * 5, s: 0.4 + 0.75 * P(t, X.hit - 0.05, X.hit + 1.4), o: hit < 0 ? 0 : (0.16 + 0.8 * decay(t, X.hit, 1.7)) * (1 - up) });
      T("ring", { x: HX, y: HY, s: 0.2 + 3.6 * P(t, X.hit, X.hit + 1.1), o: hit < 0 ? 0 : 0.9 * (1 - P(t, X.hit + 0.1, X.hit + 1.0, ease.lin)) });
      T("mk", { x: cx, y: cy, s: hit < -0.03 ? 0.001 : lerp(3.3, 1.72, lk) * m, r: (1 - clamp(m, 0, 1.2)) * -40, o: (hit < -0.03 ? 0 : 1) * (1 - up) });
      T("wdclip", { y: -up * RISE, o: (t > 15.4 ? 1 : 0) * (1 - up) });
      // The name comes out from behind the mark as it moves aside
      $("wdclip").style.clipPath = `inset(0 0 0 ${Math.max(0, cx + 66 - fit(733, 313)).toFixed(1)}px)`;
      const wp = P(t, 15.5, 16.45); T("wd", { x: (1 - wp) * -90, y: 44, s: 2.34 });
      if (hit > 0 && hit < 2.4) { f.globalCompositeOperation = "lighter"; for (const q of MOTES) { const d = 1500 * q.v * (1 - Math.exp(-hit * 1.5)), o = clamp(1 - hit / (1 + q.p * 1.4)); if (o > 0) sparkle(f, HX + Math.cos(q.a) * d, HY + Math.sin(q.a) * d * 0.72 + hit * hit * 20, q.r * 4.2, o, q.p > 0.5 ? "#e2d9ff" : "#ffe0b8"); } f.globalCompositeOperation = "source-over"; f.globalAlpha = 1; }
    }
    T("flash", { o: hit < 0 ? 0 : 0.95 * decay(t, X.hit, 5.5) });

    /* 4 */
    if (show("s4", t > 21.0 && t < X.pan2 + 0.9)) {
      const out = P(t, X.pan2, X.pan2 + 0.75, ease.in), dx = -out * 1500, a = P(t, 21.55, 22.3), cov = t >= X.covered;
      T("ch4", { x: fit(120, L0) + dx, y: fit(106, 226) + (1 - a) * 40, o: a });
      const b = spring(t, 22.0, 1.5, 0.7), bo = P(t, fit(X.offer + 0.1, 22.95), fit(X.offer + 0.6, 23.25), ease.in); // tall: the card takes the message’s place
      T("b4", { x: fit(120, L0) + dx, y: fit(356, 500) + (1 - b) * 40, s: 0.8 + 0.2 * b - bo * 0.1, o: clamp((t - 22.0) * 6) * (1 - bo) });
      const [hx, hy] = toS(STREET.PLACES.oak - 47, -300), pn = spring(t, 22.35, 1.7, 0.55), cg = spring(t, X.covered, 1.9, 0.5);
      T("pin", { x: hx, y: hy + (1 - pn) * -70 + 6, s: 0.6 + 0.4 * pn, o: clamp((t - 22.35) * 6) });
      $("pinw").style.opacity = cov ? 0 : 1; $("ping").style.opacity = cov ? 1 : 0; $("ping").style.transform = `translateX(-50%) scale(${0.7 + 0.3 * cg})`; $("pinl").style.background = cov ? "#046c4e" : "#a14a05";
      const pu = ((t - 22.4) % 1.25) / 1.25; $("pulse").style.transform = `scale(${0.3 + pu * 1.2}) scaleY(.5)`; $("pulse").style.opacity = cov || t < 22.6 ? 0 : 0.8 * (1 - pu);
      const p = P(t, fit(22.3, 23.15), fit(23.5, 24.15)), of = P(t, X.offer - 0.1, X.offer + 0.9, ease.io), bk = P(t, X.covered + 0.0, X.covered + 0.9, ease.io);
      T("p4", { x: fit(800, L0) + (1 - p) * 420 + dx * 1.15 - of * fit(20, 0), y: fit(150, 484) + (1 - p) * 60 + Math.sin(t * 0.9) * 4, ry: (1 - p) * -34 - fit(5, 3) + of * fit(3, 1.5) + bk * fit(2, 1.5), rx: fit(3, 2), s: 1 - of * 0.03 + bk * 0.03, o: p });
      [X.free, X.cleared, X.ontime].forEach((c, k) => {
        $(`hd${k}`).style.color = t > c - 0.1 && t < c + 0.9 ? "#5126c7" : "#667085";
        for (let i = 0; i < 3; i++) T(`k${i}${k}`, { s: Math.max(0.01, spring(t, c + i * 0.1, 2.4, 0.5)), o: t > c + i * 0.1 ? 1 : 0 });
      });
      const hot = P(t, 27.2, 27.6);
      $("r0bg").style.opacity = hot; $("r1bg").style.opacity = 0; $("r2bg").style.opacity = 0; $("r2").style.opacity = 1 - 0.55 * P(t, X.ontime + 0.3, X.ontime + 0.8);
      T("r0", { z: hot * 26, s: 1 + 0.015 * hot + 0.03 * decay(t, X.covered, 5) });
      const s0 = $("r0s"), txt = t < 27.2 ? "6 miles away" : t < X.offer + 0.25 ? "First in your order" : t < X.accept + 0.35 ? "Offer sent by text" : "Accepted by text"; if (s0.textContent !== txt) s0.textContent = txt; s0.style.color = t < 27.2 ? "" : t < X.accept + 0.35 ? "#5126c7" : "#046c4e";
      const s2 = $("r2s"), tx2 = t < X.ontime + 0.25 ? "On an earlier job" : "Can’t arrive by 9:00"; if (s2.textContent !== tx2) s2.textContent = tx2;
      const sent = t >= X.offer + 0.25;
      $("st4a").style.opacity = sent ? 0 : 1; $("st4b").style.opacity = sent && !cov ? 1 : 0; T("st4c", { s: 0.75 + 0.25 * cg, o: cov ? 1 : 0 });
      const ph = spring(t, X.offer + 0.1, 1.0, 0.78), po = P(t, X.covered + 0.1, X.covered + 0.8, ease.in), acc = t >= X.accept;
      T("ph4", { x: fit(1590, 742) + dx, y: fit(636, 1211) + (1 - ph) * 800 + po * fit(900, 1100), z: 120, ry: -13 + 6 * ph, r: 4 - 2 * ph, s: fit(1, 1.14), o: t > X.offer ? 1 : 0 });
      const press = decay(t, X.accept, 9); T("acA", { s: 1 - press * 0.05, o: acc ? 0 : 1 }); T("acB", { s: 1 - press * 0.07, o: acc ? 1 : 0 }); $("acN").style.opacity = 1 - P(t, X.accept, X.accept + 0.3);
      const tp = P(t, X.accept - 0.45, X.accept - 0.05); T("tap4", { x: lerp(fit(1600, 790), fit(1552, 712), tp), y: lerp(fit(930, 1500), fit(710, 1268), tp), z: 220, s: 1.15 - 0.35 * P(t, X.accept - 0.1, X.accept) + 1.4 * P(t, X.accept, X.accept + 0.5), o: tp * (1 - P(t, X.accept + 0.02, X.accept + 0.45, ease.lin)) });
      if (t > X.offer - 0.35 && t < X.offer + 0.5) { const q = P(t, X.offer - 0.35, X.offer + 0.5, ease.io); f.globalCompositeOperation = "source-over"; for (let k = 0; k < 12; k++) { const qq = clamp(q - k * 0.018); orbGlow(f, lerp(fit(1250, 400), fit(1590, 750), qq), lerp(fit(390, 734), fit(520, 940), qq) - Math.sin(qq * Math.PI) * 170, 46 - k * 3, 0.6 * Math.sin(q * Math.PI) * (1 - k / 12), "104,56,239"); } }
      if (cov && t < X.covered + 1.6) { const k = t - X.covered; for (let i = 0; i < 16; i++) { const q = MOTES[i], d = 170 * q.v * (1 - Math.exp(-k * 3.4)) + 30; sparkle(f, hx + Math.cos(q.a) * d * 1.5, hy - 34 + Math.sin(q.a) * d * 0.8, 9 + q.r * 3, clamp(1 - k / 1.3), i % 2 ? "#10a26f" : "#8e6df6"); } f.globalAlpha = 1; }
    }

    /* 5 */
    if (show("s5", t > X.pan2 + 0.2 && t < X.pan3 + 0.9)) {
      const inn = P(t, X.pan2 + 0.35, X.pan2 + 1.4), out = P(t, X.pan3, X.pan3 + 0.75, ease.in), dx = (1 - inn) * 900 - out * 1700, bk = t >= X.booked;
      T("ch5", { x: fit(1040, L0) + dx, y: fit(106, 226), o: inn });
      const b = spring(t, 34.5, 1.5, 0.7); T("b5", { x: fit(1040, L0) + dx, y: fit(356, 464) + (1 - b) * 40, z: fit(0, -70), s: 0.8 + 0.2 * b, o: clamp((t - 34.5) * 6) });
      [[X.row2, "#e2d9ff"], [X.row3, "#e2d9ff"], [X.times, "#ffe3bd"]].forEach(([c, col], i) => { const p = P(t, c - 0.45, c - 0.2); $(`hl${i}`).style.background = p ? `color-mix(in srgb,${col} ${(p * 100).toFixed(0)}%,transparent)` : ""; });
      const pp = P(t, X.pan2 + 0.5, X.pan2 + 1.7); T("p5", { x: fit(120, L0) + (1 - pp) * 1000 - out * 1500, y: fit(104, 686) + Math.sin(t * 0.9 + 1) * 4, ry: (1 - pp) * -30 + fit(5, 3), rx: fit(3, 2), s: 1 + 0.018 * decay(t, X.booked, 5), o: pp });
      [X.row1, X.row2, X.row3].forEach((c, i) => { const p = spring(t, c, 1.7, 0.72); T(`q${i}`, { y: (1 - p) * 26, o: clamp((t - c) * 7) }); });
      // Placeholders hold each line's place until its real figure arrives
      [X.row1, X.row2, X.row3, X.row1, X.times, X.times + 0.14].forEach((c, i) => T(`sk${i}`, { o: (0.72 + 0.28 * Math.sin(t * 3.2 - i * 0.7)) * (1 - P(t, c - 0.12, c + 0.12, ease.lin)) }));
      $("ql").style.transform = `scaleX(${P(t, X.total - 0.15, X.total + 0.3)})`;
      const cnt = [[X.row1, 120], [X.row2, 40], [X.row3, 25]].reduce((v, [c, n]) => v + n * P(t, c, c + 0.45), 0); $("tot").textContent = `$${Math.round(cnt)}`;
      T("qt", { o: P(t, X.row1 - 0.1, X.row1 + 0.2) }); $("tot").style.transform = `scale(${1 + 0.09 * decay(t, X.total + 0.12, 7)})`; $("tot").style.transformOrigin = "100% 60%"; $("tot").style.color = t > X.total ? "#5126c7" : "#211a35";
      [0, 1].forEach((i) => { const p = spring(t, X.times + i * 0.14, 1.6, 0.65); T(`sl${i}`, { y: (1 - p) * 40, s: 0.92 + 0.08 * p + (i === 0 ? 0.03 * decay(t, X.booked, 5) : 0), o: clamp((t - X.times - i * 0.14) * 6) * (i && bk ? 1 - 0.55 * P(t, X.booked, X.booked + 0.4) : 1) }); });
      const fp = P(t, X.booked - 0.05, X.booked + 0.45); $("sl0f").style.clipPath = `circle(${fp * 120}% at 50% 60%)`; $("sl1f").style.clipPath = "circle(0%)"; $("sl0t").style.color = fp > 0.35 ? "#fff" : "";
      const sent = t >= X.times + 0.5; T("st5a", { o: P(t, X.row1 - 0.2, X.row1 + 0.1) * (sent ? 0 : 1) }); $("st5b").style.opacity = sent && !bk ? 1 : 0; T("st5c", { s: 0.75 + 0.25 * spring(t, X.booked, 1.9, 0.5), o: bk ? 1 : 0 });
      fit([[X.row2, 1428, 441, 480, 340], [X.row3, 1592, 441, 480, 410], [X.times, 1340, 481, 440, 650]], [[X.row2, 600, 562, 330, 900], [X.row3, 790, 562, 330, 966], [X.times, 290, 612, 320, 1200]]).forEach(([c, x0, y0, x1, y1]) => { const a = c - 0.4, z = c + 0.12; if (t > a && t < z + 0.15) { const q = P(t, a, z, ease.io); for (let k = 0; k < 12; k++) { const qq = clamp(q - k * 0.02); orbGlow(f, lerp(x0, x1, qq), lerp(y0, y1, qq) - Math.sin(qq * Math.PI) * 90, 42 - k * 2.6, 0.7 * Math.sin(clamp(q * 0.98) * Math.PI) * (1 - k / 12), "104,56,239"); } } });
      if (bk && t < X.booked + 1.5) { const k = t - X.booked; for (let i = 20; i < 40; i++) { const q = MOTES[i], d = 210 * q.v * (1 - Math.exp(-k * 3.4)) + 60; sparkle(f, fit(330, 310) + Math.cos(q.a) * d * 1.4, fit(650, 1192) + Math.sin(q.a) * d * 0.8, 9 + q.r * 3, clamp(1 - k / 1.3), i % 2 ? "#ffb35c" : "#8e6df6"); } f.globalAlpha = 1; }
    }

    /* 6 */
    if (show("s6", t > X.pan3 + 0.3 && t < X.dusk + 0.6)) {
      const b = spring(t, 44.3, 1.4, 0.7), bo = P(t, X.bump - 0.65, X.bump - 0.2, ease.in);
      T("b6", { x: fit(CX, L0 + CW / 2), y: fit(560, 860) + (1 - b) * 60 + bo * 40, s: 0.85 + 0.15 * b, o: clamp((t - 44.3) * 6) * (1 - bo) });
      const gi = P(t, 44.95, 45.6), ask = P(t, X.ask - 0.1, X.ask + 0.7, ease.io), gone = P(t, X.dial - 0.15, X.dial + 0.35, ease.in);
      const run = P(t, X.bump - 0.8, X.bump, (q) => q * q), over = t > X.bump ? Math.sin((t - X.bump) * 26) * decay(t, X.bump, 8) : 0;
      const lx = GW * 0.4 * run - 37 * (run >= 1 ? 1 : run) - Math.abs(over) * 34;
      T("gauge", { x: fit(CX, L0 + CW / 2) + over * 7, y: fit(385 - ask * 102, 630), s: (0.94 + 0.06 * gi) * (1 - ask * fit(0.2, 0)), o: gi * (1 - gone) });
      $("gf").style.width = `${Math.max(0, lx + 6)}px`; T("gk", { x: lx, s: 0.6 + 0.4 * gi + 0.12 * decay(t, X.bump, 7), o: gi });
      const mk = spring(t, 45.1, 1.7, 0.6); T("gm", { y: (1 - mk) * -40, s: 0.7 + 0.3 * mk, o: clamp((t - 45.1) * 6) });
      const gt = spring(t, X.gate, 2.2, 0.55); T("gg", { y: (1 - gt) * -120, r: over * 3, o: clamp((t - X.gate) * 8) }); $("gz").style.opacity = P(t, X.gate + 0.05, X.gate + 0.4);
      const pc = spring(t, X.ask, 1.15, 0.72), leave = P(t, X.dial - 0.1, X.dial + 0.5, ease.in), dn = t >= X.approved, hold = P(t, X.hold, X.approved, ease.lin);
      T("p6", { x: fit(530, L0) - leave * 1500, y: fit(420, 790) + (1 - pc) * 420, rx: (1 - pc) * -30, s: 1 - 0.012 * (hold > 0 && !dn ? 1 : 0) + 0.02 * decay(t, X.approved, 6), o: clamp((t - X.ask) * 5) });
      $("hbf").style.transform = `scaleX(${hold})`; $("hbA").style.opacity = dn ? 0 : 1; T("hbB", { s: 1 + 0.06 * decay(t, X.approved, 7), o: dn ? 1 : 0 }); $("kp").style.opacity = 1 - 0.6 * P(t, X.approved, X.approved + 0.3);
      const cu = P(t, X.hold - 0.75, X.hold - 0.08, ease.io), co = P(t, X.approved + 0.1, X.approved + 0.4); T("cur", { x: lerp(fit(1500, 820), fit(822, 500), cu), y: lerp(fit(960, 1500), fit(712, 1176), cu), z: 10, s: 1 - 0.14 * (hold > 0 && !dn ? 1 : 0), o: P(t, X.hold - 0.75, X.hold - 0.5) * (1 - co) });
      const di = P(t, X.dial, X.dial + 1.0), dout = P(t, X.dusk - 0.2, X.dusk + 0.5, ease.in);
      T("p6b", { x: fit(300, L0) + (1 - di) * 1500, y: fit(270, 530) + dout * fit(700, 1100), ry: (1 - di) * -26, rx: dout * 16, o: t > X.dial ? 1 - P(t, X.dusk + 0.1, X.dusk + 0.5) : 0 });
      const goal = [3, 2, 1, 1];
      goal.forEach((k, i) => { const a = 53.75 + i * 0.3125, p = spring(t, a, 1.5, 0.72), from = 1, x = lerp(LX[from], LX[k], p) + (k === 1 ? Math.sin(p * Math.PI) * 0 : 0), w = lerp(LW[from], LW[k], p), n = $(`d${i}t`); n.style.transform = `translateX(${x + (k === 1 ? Math.sin((t - a) * 24) * decay(t, a, 7) * 9 : 0)}px)`; n.style.width = `${w}px`; for (let j = 0; j < 4; j++) $(`d${i}${j}`).style.color = clamp(p) > 0.5 ? (j === k ? "#fff" : "#667085") : j === from ? "#fff" : "#667085"; });
    }

    /* 7 */
    if (show("s7", t > X.dusk + 0.1 && t < X.night + 1.9)) {
      const inn = P(t, X.dusk + 0.2, X.dusk + 1.8), sh = P(t, X.ledger - 0.2, X.ledger + fit(0.9, 0.75), ease.io), up7 = P(t, X.night, X.night + 1.3, ease.in);
      const ox = lerp(CX, fit(580, 516), sh), oy = lerp(fit(590, 870), fit(580, 478), sh), os = lerp(1, fit(0.68, 0.8), sh);
      // Tall: a rounder orbit, which tips flat to make room for the record
      const RX = fit(640, lerp(378, 450, sh)), RY = fit(217.6, lerp(318, 84, sh)), arc = orbit(RX, fit(218, RY));
      if (TALL) { for (const [id, k] of [["el0", 1], ["el1", 0.56], ["dash", 1]]) { $(id).setAttribute("rx", (RX * k).toFixed(2)); $(id).setAttribute("ry", (RY * k).toFixed(2)); } for (let i = 0; i < 8; i++) $(`nm${i}`).style.opacity = 1 - clamp(sh * 2); }
      $("orb").style.transform = `translate(${ox}px,${oy}px) scale(${os}) rotate(-6deg)`;
      T("rings", { s: 0.6 + 0.4 * inn, o: inn * (1 - P(t, X.night, X.night + 0.5)) }); $("dash").setAttribute("stroke-dashoffset", (-t * 6).toFixed(2));
      T("hub", { r: 6, s: Math.max(0.01, spring(t, X.dusk + 0.3, 1.3, 0.62)) * (1 + 0.02 * Math.sin(t * 2.4)) * (1 - up7) * fit(1, lerp(1.15, 0.72, sh)), o: inn });
      for (let i = 0; i < 8; i++) {
        const k = spring(t, X.dusk + 0.4 + i * 0.11, 1.15, 0.7), an = arc(i / 8 + t * 0.03) - (1 - k) * 1.2, dp = Math.sin(an);
        const uq = P(t, X.night + i * 0.05, X.night + 0.95 + i * 0.05, ease.in), sx = Math.cos(an) * RX * k, sy = dp * RY * k;
        T(`a${i}`, { x: sx, y: sy - uq * 900, r: 6, s: Math.max(0.01, k * (0.92 + 0.2 * dp) * (1 - uq * 0.96)), o: clamp(k * 2) * (1 - P(uq, 0.55, 0.85, ease.lin)) }); $(`a${i}`).style.zIndex = dp > 0 ? 200 + Math.round(dp * 50) : 50 + Math.round(dp * 40);
        if (uq > 0.1 && uq < 1) { f.globalCompositeOperation = "lighter"; const c = Math.cos(-0.1047), s = Math.sin(-0.1047), yy = sy - uq * 900; orbGlow(f, ox + (sx * c - yy * s) * os, oy + (sx * s + yy * c) * os, 90 * (1 - uq * 0.5), 0.75 * Math.sin(uq * Math.PI), "200,180,255"); f.globalCompositeOperation = "source-over"; }
      }
      const pl = P(t, X.ledger + fit(0, 0.3), X.ledger + fit(1, 1.2)); T("p7", { x: fit(1110, L0) + (1 - pl) * fit(500, 0), y: fit(230, 634) + (1 - pl) * fit(0, 760) + up7 * 500, s: 1 - up7 * 0.1, o: pl * (1 - up7) });
      for (let i = 0; i < 5; i++) { const p = spring(t, X.ledger + 0.4 + i * 0.22, 1.6, 0.7); T(`l${i}`, { x: (1 - p) * 60, o: clamp((t - X.ledger - 0.4 - i * 0.22) * 6) }); }
      $("ll").style.transform = `scaleY(${P(t, X.ledger + 0.5, X.ledger + 1.7, ease.lin)})`;
    }

    /* 8 */
    if (show("s8", t > 62.5 && t < X.tilt + 0.6)) {
      const [wx, wy] = toS(STREET.PLACES.ownerWindow[0], STREET.PLACES.ownerWindow[1]), q = spring(t, 65.1, 1.2, 0.72), o = P(t, X.click - 0.5, X.click - 0.15, ease.in);
      T("quiet", { x: wx + fit(330, 80) * q, y: wy - fit(260, 300) * q + Math.sin(t * 1.4) * 5 - o * 20, s: (0.3 + 0.7 * q) * fit(1, 1.4), o: clamp((t - 65.1) * 5) * (1 - o) });
    }

    /* 9 */
    if (show("s9", t > X.tilt)) {
      const L = X.end, fall = P(t, X.tilt + 0.5, L, ease.in), m = spring(t, L, 1.4, 0.6), ex = fit(1420, 960), ey = fit(236, 560), sx = lerp(ex, CX, fall), sy = lerp(-120, ey, fall);
      if (t < L + 0.05 && fall > 0) { f.globalCompositeOperation = "lighter"; for (let k = 0; k < 26; k++) { const q = ease.in(clamp((t - k * 0.012 - X.tilt - 0.5) / (L - X.tilt - 0.5))); orbGlow(f, lerp(ex, CX, q), lerp(-120, ey, q), 60 - k * 2, 0.7 * (1 - k / 26), "190,165,255"); } f.globalCompositeOperation = "source-over"; sparkle(f, sx, sy, 46, 1); f.globalAlpha = 1; }
      T("glow9", { x: CX, y: ey + 34, s: 0.6 + 0.4 * m + 0.02 * Math.sin(t * 2), o: P(t, L - 0.1, L + 0.5) * 0.9 });
      T("ring9", { x: CX, y: ey, s: 0.2 + 3 * P(t, L, L + 1.2), o: t < L ? 0 : 0.7 * (1 - P(t, L, L + 1.1, ease.lin)) });
      T("mk9", { x: CX, y: ey, s: Math.max(0.01, m * fit(1.75, 2.3)), o: t < L ? 0 : 1 });
      T("wd9c", { o: t > L + 0.15 ? 1 : 0 }); T("wd9", { x: 10, y: 110 - 98 * P(t, L + 0.2, L + 1.0), s: 1.875 });
      const c = spring(t, 74.15, 1.3, 0.7); T("cta", { x: CX, y: fit(712, 1240) + (1 - c) * 40, s: 0.92 + 0.08 * c, o: clamp((t - 74.15) * 4) });
    }

    /* Tall is watched on mute, so it carries its captions, except where the words are already the headline */
    if (TALL) {
      const c = CAPS.find((x) => t >= x.a && t < x.b && !/^(3|9|4a\.1)/.test(x.id));
      if (show("cap", !!c)) { if ($("capt").textContent !== c.text) $("capt").textContent = c.text; $("cap").style.opacity = Math.min(P(t, c.a, c.a + 0.1, ease.lin), 1 - P(t, c.b - 0.08, c.b, ease.lin)); }
    }

    T("note", { o: P(t, 23.4, 24) * (1 - P(t, X.night - 0.4, X.night, ease.lin)) });
    T("fade", { o: Math.max(1 - P(t, 0, 0.9, ease.sine), P(t, 77.2, 77.95, ease.sine)) });
  }

  /** Reads captions.vtt: each cue is its id, its times and its words. */
  const readCaptions = (vtt) => vtt.trim().split(/\n\n+/).slice(1).map((block) => { const [id, times, ...text] = block.split("\n"), [a, b] = times.split(" --> ").map((x) => x.split(":").reduce((n, p) => n * 60 + +p, 0)); return { id, a, b, text: text.join(" ") }; });
  window.start = async (cues, vtt = "WEBVTT") => { E = cues; VO = cues.vo; CAPS = readCaptions(vtt); build(); await document.fonts.load("600 40px Inter"); await document.fonts.ready; await Promise.all([...document.images].map((i) => i.decode())); seek(0); };
  window.seek = seek;
  // Open index.html through any static server to watch it in the browser: ?t=12 jumps, ?play plays (no sound); add &tall for 9:16.
  const q = new URLSearchParams(location.search);
  if (q.has("t") || q.has("play")) Promise.all([fetch("cues.json").then((r) => r.json()), fetch("captions.vtt").then((r) => r.text())]).then((x) => start(...x)).then(() => { const t0 = +q.get("t") || 0, s = performance.now(); if (!q.has("play")) return seek(t0); const go = () => { seek((t0 + (performance.now() - s) / 1000) % 78); requestAnimationFrame(go); }; go(); });
})();
