/**
 * "Don't touch your phone": a 30-second vertical film as one pure function of time. seek(t) draws the frame at t seconds
 * and keeps nothing between calls, so frames can be rendered in any order. Cues come from cues.json, which the
 * soundtrack reads too. Words stay between y 220 and 1560 and, low down, left of x 960: phone apps cover the rest.
 */
(() => {
  const W = 1080, H = 1920, CX = W / 2, CY = H / 2, stage = document.getElementById("stage"), A = window.TABLE, M = window.TOWN;
  const ART = "../turn-off-the-light/assets/";
  let X, CAPS = [], heads = [];

  /* ---------- Time and easing ---------- */
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), lerp = (a, b, p) => a + (b - a) * p;
  const ease = { out: (p) => 1 - Math.pow(1 - p, 4), in: (p) => p * p * p, io: (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2), lin: (p) => p, sine: (p) => 0.5 - Math.cos(p * Math.PI) / 2 };
  const P = (t, a, b, e = ease.out) => e(clamp((t - a) / (b - a)));
  const spring = (t, a, f = 2.1, z = 0.62) => { const x = t - a; if (x <= 0) return 0; const w = f * 2 * Math.PI, wd = w * Math.sqrt(1 - z * z); return 1 - Math.exp(-z * w * x) * (Math.cos(wd * x) + ((z * w) / wd) * Math.sin(wd * x)); };
  const decay = (t, a, k = 6) => (t < a ? 0 : Math.exp(-(t - a) * k));

  /* ---------- DOM ---------- */
  const add = (parent, html) => { const d = document.createElement("div"); d.innerHTML = html.trim(); const n = d.firstElementChild; parent.appendChild(n); return n; };
  const $ = (id) => ($[id] ??= document.getElementById(id));
  const T = (n, { x = 0, y = 0, s = 1, r = 0, o = 1, b = 0 }) => {
    if (typeof n === "string") n = $(n);
    const st = n.style;
    if (o <= 0.002 || s <= 0.002) { st.visibility = "hidden"; return; }
    st.visibility = ""; st.opacity = o >= 0.998 ? "" : o.toFixed(4);
    st.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px)${r ? ` rotate(${r.toFixed(3)}deg)` : ""}${s !== 1 ? ` scale(${s.toFixed(5)})` : ""}`;
    st.filter = b > 0.15 ? `blur(${b.toFixed(2)}px)` : "";
  };
  const show = (n, v) => { (typeof n === "string" ? $(n) : n).style.display = v ? "" : "none"; return v; };
  const say = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };

  /** A headline whose words rise out of their own line. A word in *stars* is amber. */
  function head({ y, size, lines, a, b, at = [], color = "#fff", x = 72 }) {
    const n = add($("heads"), `<div class="h" style="left:${x}px;top:${y}px;font-size:${size}px;color:${color}">${lines.map((l) => `<span class="ln">${l.split(" ").map((w) => `<span class="w"><i${w[0] === "*" ? ' style="color:#ffc56e"' : ""}>${w.replaceAll("*", "")}</i></span>`).join(" ")}</span>`).join("")}</div>`);
    heads.push({ n, w: [...n.querySelectorAll("i")], a, b, at });
  }
  function drawHeads(t) {
    for (const h of heads) {
      if (!show(h.n, t > h.a - 0.02 && t < h.b + 0.3)) continue;
      const out = P(t, h.b, h.b + 0.26, ease.in); h.n.style.opacity = 1 - out;
      h.w.forEach((w, i) => { const s = h.a + (h.at[i] ?? i * 0.07), p = P(t, s, s + 0.5); w.style.transform = `translateY(${((1 - p) * 120 - out * 34).toFixed(2)}%) rotate(${((1 - p) * 5).toFixed(2)}deg)`; });
    }
  }

  const mark = (id, a = "#fff", b = "#d9ccff", h = 100) => `<svg viewBox="0 0 58.43 100" width="${h * 0.5843}" height="${h}"><defs><linearGradient id="${id}" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><path d="${MARK}" fill="url(#${id})"/></svg>`;
  const tick = (c) => `<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="${c}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.6 10 17.4 19.2 7.2"/></svg>`;
  const JO = "linear-gradient(140deg,#ffb27a,#e4633c)", PEOPLE = { luis: ["Luis", "linear-gradient(140deg,#5fb2ff,#2a6cc4)"], priya: ["Priya", "linear-gradient(140deg,#8e6df6,#5126c7)"], sam: ["Sam", "linear-gradient(140deg,#4fc4ae,#1f8478)"], dana: ["Dana", "linear-gradient(140deg,#ff9fc0,#cc4680)"] };
  const JOBS = [["dispatch", "Call-outs", 310, 930, -4], ["sales", "Quotes", 755, 1000, 3], ["recruiter", "Hiring", 335, 1135, 3], ["retention", "Quiet customers", 660, 1290, -3]];
  const OWNER = { skin: "#b9774e", shade: "#94583a", nail: "#e3b08f", sleeve: "#7350e6", sleeve2: "#5a38c8" };
  const PARTNER = { skin: "#80492f", shade: "#623420", nail: "#c08d72", sleeve: "#2f9187", sleeve2: "#22756d" };
  const KID = { skin: "#a5673f", shade: "#824b2d", nail: "#dba888", sleeve: "#ff8a66", sleeve2: "#e86a45" };

  /* ---------- Layout ---------- */
  const PX = 540, PY = 1190, PR = -7; // the phone on the table
  const K = 804 / H, CROP = (W - 374 / K) / 2; // the town's frame, shrunk to the phone's screen
  const SC = [540, 940]; // where the town's camera looks, on screen

  function build() {
    const obj = (id, inner, shadow = "0 16px 16px rgba(40,10,8,.5)") => `<div id="${id}" class="c" style="filter:drop-shadow(${shadow})">${A.svg(inner)}</div>`;
    stage.innerHTML = `
      <div id="table" class="fill" style="transform-origin:${PX}px ${PY}px">
        <div class="abs" style="left:-420px;top:-420px">${A.wood(1920, 2760)}</div>
        ${obj("napkin", A.napkin())}${obj("fork", A.fork())}
        <div id="plateA" class="c"><div class="c" id="plA1" style="filter:drop-shadow(0 18px 18px rgba(40,10,8,.5))">${A.svg(A.plate(330) + A.pasta(330, 1))}</div><div class="c" id="plA2" style="filter:drop-shadow(0 18px 18px rgba(40,10,8,.5))">${A.svg(A.plate(330) + A.pasta(330, 0.34))}</div></div>
        <div id="plateB" class="c"><div class="c" id="plB1" style="filter:drop-shadow(0 18px 18px rgba(40,10,8,.5))">${A.svg(A.plate(290, "#fffaf1", "#bfe0dc") + A.pasta(290, 1, 31))}</div><div class="c" id="plB2" style="filter:drop-shadow(0 18px 18px rgba(40,10,8,.5))">${A.svg(A.plate(290, "#fffaf1", "#bfe0dc") + A.pasta(290, 0.3, 31))}</div></div>
        ${obj("salad", A.salad(230), "0 24px 22px rgba(40,10,8,.55)")}${obj("bread", A.bread())}${obj("drawing", A.drawing(), "0 6px 6px rgba(40,10,8,.4)")}${obj("cr1", A.crayon("#f0764f", "#d85a34"), "0 7px 5px rgba(40,10,8,.45)")}${obj("cr2", A.crayon("#3b82d6", "#2a68b4"), "0 7px 5px rgba(40,10,8,.45)")}
        ${obj("candle", A.candle())}
        ${obj("glassA", A.drink(104, "#e9f3ff66", "#cfe2f7"), "0 14px 14px rgba(40,10,8,.45)")}
        <div id="lamp" class="abs" style="left:-420px;top:-420px;width:1920px;height:2760px;background:radial-gradient(1050px 1150px at 960px 1560px,rgba(255,206,128,.34),rgba(255,170,90,.06) 55%,rgba(60,12,40,.42) 88%,rgba(38,8,40,.68));"></div>
        <div id="flame" class="c" style="mix-blend-mode:screen"><div style="position:absolute;left:-330px;top:-330px;width:660px;height:660px;border-radius:50%;background:radial-gradient(closest-side,rgba(255,196,104,.75),rgba(255,160,70,.24) 45%,rgba(255,150,60,0))"></div></div>
        <div id="ph" class="c"><div class="phone" id="body"><div class="screen"><div id="glow" class="fill" style="background:radial-gradient(100% 60% at 50% 40%,rgba(255,255,255,.35),rgba(255,255,255,0))"></div>
          <div style="position:absolute;left:50%;top:18px;width:104px;height:30px;margin-left:-52px;border-radius:15px;background:#05030d"></div>
          <div style="margin-top:96px;font-size:27px;font-weight:550;opacity:.9">Wednesday</div><div id="clock" style="font-size:112px;font-weight:640;letter-spacing:-.05em;line-height:1.05;font-variant-numeric:tabular-nums">6:42</div>
          <div style="position:absolute;left:0;right:0;bottom:16px"><div style="width:130px;height:6px;border-radius:3px;background:#fff;opacity:.7;margin:auto"></div></div></div></div></div>
        <div id="handR" class="c" style="filter:drop-shadow(-10px 40px 26px rgba(30,6,10,.55))">${A.svg(A.reach(1.12, OWNER))}</div>
      </div>
      <div id="shade" class="fill" style="background:linear-gradient(rgba(38,8,34,.9),rgba(38,8,34,.74) 24%,rgba(38,8,34,0) 44%)"></div>
      <div id="arms" class="fill">
        <div id="armL" class="c" style="filter:drop-shadow(0 46px 30px rgba(30,6,10,.6))">${A.svg(A.toast(1, 122, PARTNER, A.drink(122, "#a3203f", "#7c1530", false)))}</div>
        <div id="armK" class="c" style="filter:drop-shadow(0 46px 30px rgba(30,6,10,.6))">${A.svg(A.toast(0.86, 118, KID, A.drink(118, "#ffcf6a", "#f2b23c")))}</div>
        <div id="armO" class="c" style="filter:drop-shadow(0 46px 30px rgba(30,6,10,.6))">${A.svg(A.toast(1, 122, OWNER, A.drink(122, "#dcebfa", "#b9d3ee")))}</div>
      </div>
      <div id="n1" class="mid"><div class="note" style="transform:translateY(-50%)"><div class="ava" style="background:${JO}">J</div><div style="flex:1"><div class="who">Jo · Cleaner<span>now</span></div><div class="tx">So sorry, I can’t make<br>Thursday’s 9&nbsp;AM</div></div></div></div>
      <div id="n2" class="mid"><div class="note" style="transform:translateY(-50%)"><div class="icon">${mark("m1", "#fff", "#e5dbff", 66)}</div><div style="flex:1"><div class="who">Selestial<span>now</span></div><div class="tx" style="font-weight:640">Thursday’s 9 AM is covered</div><div class="sub" style="font-size:36px;letter-spacing:-.015em;margin-top:4px">Priya’s taking it.</div></div></div></div>
      <div id="town" class="fill" style="overflow:hidden;background:#1a0f40;transform-origin:50% 50%">
        <div id="map" class="c">${M.town()}</div>
        <div class="fill" style="background:radial-gradient(900px 1000px at 50% 48%,rgba(140,96,255,.16),rgba(26,12,66,.12) 55%,rgba(14,6,40,.78)),linear-gradient(rgba(18,8,50,.94),rgba(18,8,50,.5) 27%,rgba(18,8,50,0) 38%,rgba(18,8,50,0) 66%,rgba(18,8,50,.82) 84%)"></div>
        <canvas id="fx" class="fill" width="${W}" height="${H}"></canvas>
        <div id="pinJ" class="pin"><div style="position:absolute;left:-56px;top:-150px;width:112px;height:112px;border-radius:34px;border:8px solid #fff;background:linear-gradient(150deg,#8a5cff,#5126c7);display:grid;place-items:center;box-shadow:0 20px 34px -8px rgba(6,2,24,.75)" id="jbox"><svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 11 12 4l8.5 7M6 9.5V20h12V9.5"/></svg></div><div class="stem" style="top:-40px"></div></div>
        ${Object.entries(PEOPLE).map(([k, [name, bg]]) => `<div id="pin_${k}" class="pin"><div class="face" style="background:${bg}">${name[0]}</div><div class="tag">${name}<small id="st_${k}"></small></div></div>`).join("")}
        ${["luis", "priya"].map((k) => `<div id="of_${k}" class="card" style="left:90px;top:0;width:900px;padding:36px 40px 40px;transform-origin:50% 0">
          <div class="sub" style="font-size:31px;font-weight:560;letter-spacing:-.01em">Text to ${PEOPLE[k][0]}</div>
          <div style="font-size:50px;line-height:1.16;font-weight:640;letter-spacing:-.032em;margin-top:10px">A job needs cover.<br>Can you take it?</div>
          <div style="font-size:36px;letter-spacing:-.015em;margin-top:14px" class="sub">Thursday, 9 AM · Northside</div>
          <div style="display:flex;gap:20px;margin-top:28px"><div class="btn" id="no_${k}" style="background:#efedf5;color:#3a3252">Decline</div><div class="btn" id="yes_${k}" style="background:#6838ef;color:#fff;position:relative">Accept</div></div>
          <div id="tap_${k}" class="c" style="left:0;top:0"><div style="position:absolute;left:-60px;top:-60px;width:120px;height:120px;border-radius:50%;background:rgba(33,26,53,.28);border:5px solid rgba(255,255,255,.85)"></div></div></div>`).join("")}
        <div id="chip" class="abs" style="left:72px;top:226px;display:flex;align-items:center;gap:22px;color:#fff"><img src="${ART}dispatch.webp" style="width:104px;height:104px;border-radius:50%;box-shadow:0 0 0 5px #fff"/><div><div style="font-size:46px;font-weight:680;letter-spacing:-.03em">Dispatch</div><div style="font-size:33px;font-weight:480;letter-spacing:-.012em;color:#dcd1ff;margin-top:2px">Selestial’s AI agent for call-outs</div></div></div>
        <div id="job" class="card" style="left:72px;top:358px;width:936px;height:154px;padding:0 34px;display:flex;align-items:center;justify-content:space-between;transform-origin:50% 50%"><div><div style="font-size:43px;font-weight:680;letter-spacing:-.032em">Thursday, 9 AM</div><div class="sub" style="font-size:31px;letter-spacing:-.012em;margin-top:4px">Oak Street · Jo is out</div></div><div style="position:relative;width:360px;height:58px">${[["jp0", "warn", "Needs a cleaner"], ["jp1", "busy", "Asking Luis"], ["jp2", "busy", "Asking Priya"], ["jp3", "good", `${tick("#04624a")}Covered`]].map(([id, c, x]) => `<div id="${id}" style="position:absolute;right:0;top:0"><span class="pill ${c}">${x}</span></div>`).join("")}</div></div>
        <div id="legal" class="abs" style="top:1506px;width:${W}px;text-align:center;font-size:27px;font-weight:500;color:#c9bdf0;letter-spacing:-.005em">Example with fictional records</div>
      </div>
      <div id="heads" class="fill"></div>
      <div id="cap" class="abs" style="top:1330px;width:${W}px;height:180px"><div id="capt"></div></div>
      <div id="end" class="fill" style="background:radial-gradient(1000px 900px at 50% 58%,#4a26ad,#241057 52%,#110729)"><canvas id="stars" class="fill" width="${W}" height="${H}"></canvas>
        <div id="ehalo" class="c"><div style="position:absolute;left:-520px;top:-520px;width:1040px;height:1040px;border-radius:50%;background:radial-gradient(closest-side,rgba(168,130,255,.6),rgba(140,96,255,.18) 50%,rgba(140,96,255,0))"></div></div>
        ${JOBS.map(([img, words], i) => `<div id="jb${i}" class="mid"><div style="position:absolute;transform:translate(-50%,-50%);display:flex;align-items:center;gap:20px;height:118px;padding:0 42px 0 14px;border-radius:59px;background:#fff;font-size:43px;font-weight:640;letter-spacing:-.028em;white-space:nowrap;box-shadow:0 26px 50px -14px rgba(8,2,30,.75)"><img src="${ART}${img}.webp" style="width:92px;height:92px;border-radius:50%"/>${words}</div></div>`).join("")}<div id="logo" class="c"><div id="lm" class="c"><div style="position:absolute;left:-52px;top:-98px">${mark("m2", "#fff", "#cbb8ff", 190)}</div></div><div style="position:absolute;left:0;top:0;overflow:hidden;width:560px;height:130px;margin:-62px 0 0 84px"><div id="lw"><svg viewBox="0 0 256.04 48" width="512" height="96" style="margin-top:14px"><path d="${WORDMARK}" fill="#fff"/></svg></div></div></div>
        <div id="ltag" class="abs" style="width:${W}px;text-align:center;color:#e3daff;font-size:45px;font-weight:520;letter-spacing:-.022em">AI agents for cleaning companies</div>
        <div id="cta" class="mid"><div style="position:absolute;transform:translate(-50%,-50%);display:flex;align-items:center;height:128px;padding:0 56px;border-radius:64px;background:#fff;color:#35148f;font-size:47px;font-weight:680;letter-spacing:-.03em;white-space:nowrap;box-shadow:0 30px 60px -14px rgba(8,2,30,.7)">Book a call&nbsp;<span style="font-weight:480;color:#5f43ad">&nbsp;selestial.io</span></div></div>
      </div>
      <div id="flash" class="fill" style="background:#ffe9c4"></div><canvas id="spark" class="fill" width="${W}" height="${H}"></canvas>`;
    $("route").innerHTML = `<polyline id="rt0" points="${M.ROUTE}" fill="none" stroke="#3ff0ac" stroke-width="22" stroke-linejoin="round" stroke-linecap="round" pathLength="100" stroke-dasharray="100 200" opacity=".3"/><polyline id="rt1" points="${M.ROUTE}" fill="none" stroke="#5ff7bc" stroke-width="10" stroke-linejoin="round" stroke-linecap="round" pathLength="100" stroke-dasharray="100 200"/>`;
    heads = [];
    head({ y: 268, size: 132, lines: ["Your cleaner", "just *called *out."], a: 0, b: 2.3, at: [-1, -1, 0.75, 0.95, 1.12] });
    head({ y: 262, size: 150, lines: ["*Don’t *touch", "your phone."], a: X.stop, b: X.dive - 0.06, at: [0, 0.18, 0.42, 0.55] });
    head({ y: 268, size: 138, lines: ["You get", "*one *message."], a: X.back + 0.2, b: 19.94, at: [0.2, 0.32, 0.55, 0.75] });
    head({ y: 268, size: 138, lines: ["And you never", "*left *the *table."], a: 20.22, b: X.wipe + 0.3, at: [0, 0.1, 0.25, 0.55, 0.75, 0.85] });
  }

  /* ---------- Light ---------- */
  const orb = (g, x, y, r, a, c = "255,255,255") => { if (a <= 0 || r <= 0) return; const q = g.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, `rgba(${c},${a})`); q.addColorStop(0.35, `rgba(${c},${a * 0.36})`); q.addColorStop(1, `rgba(${c},0)`); g.fillStyle = q; g.fillRect(x - r, y - r, r * 2, r * 2); };
  /** A message in flight: a bright head with a tail, along an arc between two points. */
  function comet(g, from, to, p, col, lift = 330) {
    if (p <= 0 || p >= 1.25) return;
    const at = (q) => { const k = clamp(q); return [lerp(from[0], to[0], k), lerp(from[1], to[1], k) - Math.sin(k * Math.PI) * lift]; };
    g.globalCompositeOperation = "lighter";
    for (let i = 46; i >= 0; i--) { const q = p - i * 0.008; if (q < 0 || q > 1) continue; const [x, y] = at(q), k = 1 - i / 47; orb(g, x, y, 12 + 34 * k * k, 0.8 * k * k, i < 5 ? "255,255,255" : col); }
    g.globalCompositeOperation = "source-over";
  }

  /* ---------- The frame at t ---------- */
  function seek(t) {
    drawHeads(t);
    const inside = P(t, X.dive, X.land, ease.io) * (1 - P(t, X.out, X.back, ease.io)), later = t > (X.land + X.out) / 2, onTable = inside < 0.999 && t < X.wipe + 0.75;

    /* The table */
    const s0 = later ? 1.0 + 0.035 * P(t, X.back, X.wipe, ease.sine) : 1.0 + 0.05 * P(t, 0, X.dive, ease.sine);
    const shake = later ? decay(t, X.note, 9) * Math.sin(t * 118) * 5 : (decay(t, X.buzz, 4.4) + (t > 0.62 ? decay(t, 0.62, 4.4) : 0)) * Math.sin(t * 118) * 7;
    const zoom = Math.exp(lerp(Math.log(s0), Math.log(1 / K), inside)), turn = lerp(0, -PR, inside), px = PX, py = lerp(PY, CY, inside);
    if (show("table", onTable)) {
      T("table", { x: px - PX, y: py - PY, s: zoom, r: turn });
      T("napkin", { x: 985, y: 1330, r: 9 }); T("fork", { x: 990, y: 1250, r: 9 });
      T("plateA", { x: 10, y: 1400, r: -14 }); show("plA1", !later); show("plA2", later);
      T("plateB", { x: 1060, y: 330, r: 150 }); show("plB1", !later); show("plB2", later);
      T("salad", { x: 160, y: 140 }); T("bread", { x: 600, y: 20, r: 6 }); T("drawing", { x: 90, y: 1880, r: -11 }); T("cr1", { x: 372, y: 1790, r: 38 }); T("cr2", { x: 330, y: 1700, r: 74 });
      T("candle", { x: 70, y: 958 }); T("glassA", { x: 940, y: 905 }); show("glassA", t < X.arms); 
      const fl = 1 + 0.05 * Math.sin(t * 9.1) + 0.04 * Math.sin(t * 14.7 + 1); T("flame", { x: 70 + Math.sin(t * 6) * 3, y: 958, s: fl * (later ? 0.92 : 1), o: 0.9 });
      T("ph", { x: PX + shake, y: PY, r: PR + shake * 0.12 }); say("clock", later ? "6:51" : "6:42");
      $("glow").style.opacity = later ? 0.2 + 0.8 * decay(t, X.note, 1.6) : 0.25 + 0.75 * decay(t, X.buzz, 1.4);
      // The hand comes for the phone, and stops the moment it's told to
      const go = P(t, X.reach, X.stop + 0.03, ease.sine), jolt = decay(t, X.stop, 11) * Math.sin((t - X.stop) * 46), off = P(t, X.leave, X.leave + 0.62, ease.io), idle = go >= 1 ? Math.sin((t - X.stop) * 2.6) * 4 : 0;
      if (show("handR", !later && t > X.reach)) T("handR", { x: lerp(1130, 640, go) + off * 520 + idle, y: lerp(2060, 1262, go) - jolt * 26 + off * 900, r: lerp(-30, -19, go) + jolt * 2 - off * 12, s: 1.05 - 0.05 * go });
    }
    show("shade", onTable); $("shade").style.opacity = 1 - inside;

    /* Messages */
    const n1 = spring(t, X.buzz - 0.12, 2.4, 0.6), dv = P(t, X.dive - 0.12, X.dive + 0.16, ease.in);
    if (show("n1", t < X.dive + 0.6)) T("n1", { x: CX + shake * 0.9, y: lerp(900, 734, n1) + dv * 260, s: lerp(0.45, 1, n1) * (1 - 0.55 * dv), r: lerp(PR, -2, n1), o: clamp(n1 * 3) * (1 - P(dv, 0.4, 0.95, ease.lin)) });
    const n2 = spring(t, X.note, 2.2, 0.56);
    if (show("n2", t > X.note && t < X.wipe + 0.75)) T("n2", { x: CX + shake * 0.9, y: lerp(980, 754, n2), s: lerp(0.4, 1, n2), r: lerp(PR, 2, n2), o: clamp(n2 * 3) });

    /* The toast */
    if (show("arms", t > X.arms && t < X.wipe + 0.75)) {
      const c = [540, 1345], tap = decay(t, X.clink, 9) * Math.cos((t - X.clink) * 30), arm = (id, ang, d, delay, rot) => {
        const go = P(t, X.arms + delay, X.clink - 0.16, ease.out), hit = P(t, X.clink - 0.16, X.clink, ease.in), after = P(t, X.clink, X.clink + 0.5, ease.out), away = lerp(1150, 62, go) - 62 * hit + 26 * after + tap * 5, a = (ang * Math.PI) / 180, R = d + away;
        T(id, { x: c[0] + Math.sin(a) * R, y: c[1] - Math.cos(a) * R, r: rot + (1 - go) * 10 });
      };
      arm("armL", 270, 146, 0.12, 78); arm("armK", 62, 136, 0.28, -106); arm("armO", 168, 142, 0, -14);
    }

    /* The town, seen through the phone's screen until it fills the frame */
    if (show("town", inside > 0)) {
      const k = K * zoom, q = P(inside, 0, 1, ease.lin);
      const st = $("town").style; st.transform = `translate(${(px - CX).toFixed(2)}px,${(py - CY).toFixed(2)}px) rotate(${(PR + turn).toFixed(3)}deg) scale(${k.toFixed(5)})`; const crop = lerp(CROP, 0, P(q, 0.6, 1, ease.sine));
      st.clipPath = inside > 0.999 ? "" : `inset(0 ${crop.toFixed(1)}px round ${lerp(54 / K, 0, P(q, 0.9, 1, ease.sine)).toFixed(1)}px)`;
      $("body").style.width = `${((W - 2 * crop) * K + 26).toFixed(1)}px`; $("body").style.left = `${(-((W - 2 * crop) * K + 26) / 2).toFixed(1)}px`;
      st.opacity = clamp(inside * 9);
      drawTown(t);
    } else { $("body").style.width = "400px"; $("body").style.left = "-200px"; }

    /* The end card opens from the clink */
    if (show("end", t > X.wipe)) {
      const w = P(t, X.wipe, X.wipe + 0.75, ease.io); $("end").style.clipPath = w >= 1 ? "" : `circle(${(w * 1650).toFixed(1)}px at 540px 1345px)`;
      drawEnd(t);
    }
    const c = CAPS.find((x) => t >= x.a && t < x.b && /^[23]/.test(x.id));
    if (show("cap", !!c)) { say("capt", c.text); $("cap").style.opacity = Math.min(P(t, c.a, c.a + 0.1, ease.lin), 1 - P(t, c.b - 0.08, c.b, ease.lin)); }
    T("flash", { o: 0.16 * decay(t, X.clink, 10) });
    drawSpark(t);
  }

  /** The clink: a flare, sparks, and the bright rim of the circle that opens the end card. */
  function drawSpark(t) {
    const age = t - X.clink; if (!show("spark", age > 0 && t < X.wipe + 0.75)) return;
    const g = $("spark").getContext("2d"), r = A.rnd(17), x0 = 545, y0 = 1330; g.clearRect(0, 0, W, H); g.globalCompositeOperation = "lighter";
    orb(g, x0, y0, 420, 0.95 * Math.exp(-age * 7), "255,226,170");
    for (let n = 0; n < 34; n++) { const an = r() * Math.PI * 2, v = 160 + r() * 420, k = 1 - Math.exp(-age * 4), life = Math.max(0, 1 - age / (0.45 + r() * 0.4)), x = x0 + Math.cos(an) * v * k, y = y0 + Math.sin(an) * v * k + 200 * age * age; orb(g, x, y, 10 + r() * 18, life, n % 2 ? "255,236,196" : "255,197,110"); }
    const w = P(t, X.wipe, X.wipe + 0.75, ease.io); if (w > 0 && w < 1) for (const [lw, a] of [[70, 0.12], [34, 0.22], [9, 0.9]]) { g.strokeStyle = `rgba(205,180,255,${a})`; g.lineWidth = lw; g.beginPath(); g.arc(540, 1345, Math.max(1, w * 1650), 0, 7); g.stroke(); }
    g.globalCompositeOperation = "source-over";
  }

  function drawTown(t) {
    const g = $("fx").getContext("2d"); g.clearRect(0, 0, W, H);
    const J = M.above("job"), at = Object.fromEntries(Object.keys(M.HOMES).map((k) => [k, M.above(k)]));
    // The camera: over the job, to Luis, to Priya, then back out to see them joined
    const mid = [J[0], J[1] + 10], keys = [[X.dive, mid, 0.72, 0], [X.land + 0.5, mid, 1.08, 0], [X.toLuis - 0.1, mid, 1.16, 0], [X.toLuis + 0.65, at.luis, 1.75, -190], [X.toPriya - 0.05, at.luis, 1.82, -190], [X.toPriya + 0.65, at.priya, 1.75, -190], [X.covered - 0.1, at.priya, 1.82, -190], [X.covered + 0.62, [(J[0] + at.priya[0]) / 2, (J[1] + at.priya[1]) / 2 + 30], 1.3, 0], [X.back, [(J[0] + at.priya[0]) / 2, (J[1] + at.priya[1]) / 2 + 30], 1.24, 0]];
    let i = 0; while (i < keys.length - 2 && t >= keys[i + 1][0]) i++;
    const [ta, a, sa, oa] = keys[i], [tb, b, sb, ob] = keys[i + 1], e = P(t, ta, tb, tb - ta < 1.2 ? ease.io : ease.sine), z = Math.exp(lerp(Math.log(sa), Math.log(sb), e)) * (i === 4 ? 1 - 0.2 * Math.sin(e * Math.PI) : 1), cx = lerp(a[0], b[0], e), cy = lerp(a[1], b[1], e), oy = lerp(oa, ob, e);
    const S = ([x, y]) => [SC[0] + (x - cx) * z, SC[1] + oy + (y - cy) * z];
    const o0 = S([0, 0]); T("map", { x: o0[0], y: o0[1], s: z });

    // Rings on the ground: the agent looking for who's free, then who's cleared
    const [gx, gy] = S(M.iso(2.4, 2.4));
    for (const [k, col] of [[X.land + 0.2, "255,190,110"], [X.free, "190,160,255"], [X.cleared, "190,160,255"]]) { const p = (t - k) / 1.1; if (p > 0 && p < 1) { const r = ease.out(p) * 760 * z * 0.8; g.strokeStyle = `rgba(${col},${0.75 * (1 - p)})`; g.lineWidth = 9 * (1 - p) + 2; g.beginPath(); g.ellipse(gx, gy, r, r * 0.577, 0, 0, 7); g.stroke(); } }
    if (t < X.covered) { const p = (t * 1) % 1; g.strokeStyle = `rgba(255,190,110,${0.6 * (1 - p)})`; g.lineWidth = 7; g.beginPath(); g.ellipse(gx, gy, (60 + 130 * p) * z, (60 + 130 * p) * z * 0.577, 0, 0, 7); g.stroke(); }

    const ps = clamp(0.62 + 0.38 * z, 0.8, 1.2), off = P(t, X.toLuis - 0.1, X.toLuis + 0.3, ease.lin);
    const [jx, jy] = S(J), jk = spring(t, X.land - 0.15, 1.9, 0.55); T("pinJ", { x: jx, y: jy - 10 * z, s: jk * ps * (1 + 0.16 * decay(t, X.covered + 0.5, 5)) });
    $("jbox").style.background = t > X.covered + 0.5 ? "linear-gradient(150deg,#2fd394,#079669)" : t < X.land ? "" : "linear-gradient(150deg,#ffb454,#ef7d1a)";
    ["luis", "priya", "sam", "dana"].forEach((k, n) => {
      const [x, y] = S(at[k]), p = spring(t, 6.0 + n * 0.14, 2, 0.58), f = t > X.free + n * 0.07, cl = t > X.cleared + n * 0.07, out = (k === "sam" && f) || (k === "dana" && cl), no = k === "luis" && t > X.decline + 0.2, yes = k === "priya" && t > X.accept + 0.35;
      const bump = decay(t, X.free + n * 0.07, 8) * (t > X.free + n * 0.07 ? 1 : 0) + (k !== "sam" ? decay(t, X.cleared + n * 0.07, 8) : 0) + (yes ? decay(t, X.accept + 0.35, 6) * 1.6 : 0);
      const dim = out ? lerp(1, 0.5, P(t, (k === "sam" ? X.free : X.cleared) + n * 0.07, (k === "sam" ? X.free : X.cleared) + 0.35)) : no ? lerp(1, 0.8, P(t, X.decline + 0.2, X.decline + 0.5)) : 1;
      const hide = (k === "sam" || k === "dana") ? 1 - off : k === "luis" ? 1 - P(t, X.toPriya + 0.2, X.toPriya + 0.55, ease.lin) : 1 - (P(t, X.toLuis + 0.1, X.toLuis + 0.4, ease.lin) - P(t, X.toPriya + 0.1, X.toPriya + 0.4, ease.lin));
      T(`pin_${k}`, { x, y, s: p * ps * (1 + 0.1 * bump), o: hide * dim });
      const words = yes ? "She’s in" : no ? "Can’t" : k === "sam" ? (f ? "Booked then" : "") : k === "dana" ? (cl ? "Not cleared yet" : f ? "Free" : "") : cl ? "Free · Cleared" : f ? "Free" : "";
      say(`st_${k}`, words); const st = $(`st_${k}`).style; st.display = words ? "" : "none"; st.color = out || no ? "#667085" : "#04795a";
    });

    // The texts, in flight and then open
    const top = (k) => { const [x, y] = S(at[k]); return [x, y - 110 * ps]; }, jt = [jx, jy - 100 * ps];
    comet(g, jt, top("luis"), P(t, X.toLuis + 0.02, X.offer1 + 0.05, ease.sine) * (t < X.offer1 + 0.05 ? 1 : 2), "190,160,255", 110);
    comet(g, [jt[0], jt[1]], top("priya"), P(t, X.toPriya + 0.02, X.offer2 + 0.05, ease.sine) * (t < X.offer2 + 0.05 ? 1 : 2), "190,160,255", 110);
    for (const [k, a0, tapAt, no, end] of [["luis", X.offer1, X.decline, true, X.toPriya - 0.35], ["priya", X.offer2, X.accept, false, X.covered - 0.12]]) {
      if (!show(`of_${k}`, t > a0 && t < end + 0.4)) continue;
      const p = spring(t, a0, 2, 0.66), q = P(t, end, end + 0.34, ease.in), nudge = no ? decay(t, tapAt + 0.08, 7) * Math.sin((t - tapAt - 0.08) * 40) * 15 : 0;
      T(`of_${k}`, { x: nudge, y: 838 + (1 - p) * 110 + (no ? q * 90 : -q * 60), s: (0.72 + 0.28 * p) * (1 - 0.15 * q), o: clamp(p * 2.4) * (1 - q), r: no ? q * 5 : 0 });
      const press = P(t, tapAt - 0.09, tapAt, ease.sine) * (1 - P(t, tapAt + 0.06, tapAt + 0.24)), done = t > tapAt + 0.03;
      const btn = $(`${no ? "no" : "yes"}_${k}`), alt = $(`${no ? "yes" : "no"}_${k}`); btn.style.transform = `scale(${(1 - 0.06 * press).toFixed(4)})`; alt.style.opacity = done ? 0.35 : 1;
      btn.style.background = no ? (done ? "#3a3252" : "#efedf5") : done ? "#079669" : "#6838ef"; btn.style.color = no ? (done ? "#fff" : "#3a3252") : "#fff"; say(btn.id, no ? (done ? "Declined" : "Decline") : done ? "Accepted" : "Accept");
      const come = P(t, tapAt - 0.5, tapAt - 0.08, ease.io); T(`tap_${k}`, { x: lerp(no ? 420 : 520, no ? 250 : 660, come), y: lerp(520, 352, come), s: 1.15 - 0.3 * press + 0.7 * P(t, tapAt, tapAt + 0.4), o: P(t, tapAt - 0.5, tapAt - 0.3, ease.lin) * (1 - P(t, tapAt + 0.02, tapAt + 0.34, ease.lin)) });
    }

    // The route lights up, and the job turns green
    const rp = P(t, X.covered + 0.02, X.covered + 0.52, ease.sine); for (const id of ["rt0", "rt1"]) { $(id).style.visibility = rp > 0 ? "" : "hidden"; $(id).setAttribute("stroke-dashoffset", (100 * (1 - rp)).toFixed(2)); }
    if (t > X.covered + 0.5) { g.globalCompositeOperation = "lighter"; const r = A.rnd(3), age = t - X.covered - 0.5; orb(g, jx, jy - 60, 420, 0.5 * decay(t, X.covered + 0.5, 2.4), "95,247,188"); if (age > 0) for (let n = 0; n < 44; n++) { const an = r() * Math.PI * 2, v = 240 + r() * 520, k = 1 - Math.exp(-age * 2.6), x = jx + Math.cos(an) * v * k, y = jy - 90 + Math.sin(an) * v * k * 0.8 + 130 * age * age; orb(g, x, y, 10 + r() * 16, Math.max(0, 1 - age / (0.9 + r() * 0.6)), n % 3 ? "150,255,212" : "215,195,255"); } g.globalCompositeOperation = "source-over"; }

    // The job, always in view, with where it stands
    const gone = P(t, X.out - 0.12, X.out + 0.14, ease.lin), ci = spring(t, X.land - 0.35, 1.8, 0.7); T("chip", { x: (1 - ci) * -60, o: clamp(ci * 2) * (1 - gone) });
    const ji = spring(t, X.land - 0.1, 1.8, 0.68); T("job", { y: (1 - ji) * 60, s: (0.9 + 0.1 * ji) * (1 + 0.035 * decay(t, X.covered + 0.5, 6)), o: clamp(ji * 2) * (1 - gone) });
    const states = [[X.land, 0], [X.toLuis + 0.2, 1], [X.decline + 0.35, 0], [X.toPriya + 0.2, 2], [X.covered + 0.5, 3]]; let n = 0; while (n < states.length - 1 && t >= states[n + 1][0]) n++;
    for (let j = 0; j < 4; j++) { const on = states[n][1] === j, was = n > 0 && states[n - 1][1] === j, p = spring(t, states[n][0], 2.2, 0.7), q = P(t, states[n][0], states[n][0] + 0.16, ease.lin); T(`jp${j}`, { y: on ? (n ? (1 - p) * 34 : 0) : -q * 26, o: on ? (n ? clamp(p * 1.6) : 1) : was ? 1 - q : 0 }); }
    T("legal", { o: P(t, X.land + 0.2, X.land + 0.6, ease.lin) * 0.95 * (1 - gone) });
  }

  function drawEnd(t) {
    const g = $("stars").getContext("2d"), r = A.rnd(8); g.clearRect(0, 0, W, H);
    for (let i = 0; i < 130; i++) { const x = r() * W, y = r() * H, s = 0.8 + r() * 2, tw = 0.35 + 0.5 * Math.abs(Math.sin(t * (0.5 + r()) + r() * 6)); g.fillStyle = `rgba(226,214,255,${tw * 0.6})`; g.beginPath(); g.arc(x, (y - (t - X.wipe) * 9 * s + H) % H, s, 0, 7); g.fill(); }
    const L = X.logo, m = spring(t, L, 1.7, 0.58), c = spring(t, X.cta, 1.6, 0.62), beat = t > X.cta + 0.9 ? 0.022 * Math.sin((t - X.cta - 0.9) * Math.PI) ** 2 : 0;
    JOBS.forEach(([, , x, y, rot], i) => { const p = spring(t, X.jobs + i * 0.25, 1.9, 0.58), q = P(t, L - 0.36 + i * 0.03, L + 0.02 + i * 0.01, ease.in); T(`jb${i}`, { x: lerp(x, CX, q), y: lerp(y + (1 - p) * 120, 1010, q) + Math.sin(t * 2 + i * 1.7) * 6 * (1 - q), s: p * (1 - 0.92 * q), r: rot * (1 - q) + (1 - p) * 8, o: clamp(p * 3) * (t < L + 0.05 ? 1 : 0) }); });
    T("ehalo", { x: CX, y: 1010, s: 0.5 + 0.5 * m + 0.02 * Math.sin(t * 2), o: P(t, L - 0.05, L + 0.5) * 0.9 });
    T("logo", { x: 284, y: 1000 }); T("lm", { s: m, r: (1 - m) * -25 }); T("lw", { y: 0, x: -540 * (1 - P(t, L + 0.12, L + 0.75)) }); $("logo").style.visibility = t < L ? "hidden" : "";
    T("ltag", { y: 1138 + (1 - P(t, L + 0.75, L + 1.3)) * 34, o: P(t, L + 0.75, L + 1.15, ease.lin) });
    T("cta", { x: CX, y: 1346 + (1 - c) * 50, s: (0.8 + 0.2 * c) * (1 + beat), o: clamp(c * 3) });
  }

  /** Reads captions.vtt: each cue is its id, its times and its words. */
  const readCaptions = (vtt) => vtt.trim().split(/\n\n+/).slice(1).map((block) => { const [id, times, ...text] = block.split("\n"), [a, b] = times.split(" --> ").map((x) => x.split(":").reduce((n, p) => n * 60 + +p, 0)); return { id, a, b, text: text.join(" ") }; });
  window.start = async (cues, vtt = "WEBVTT") => {
    X = cues.ev; CAPS = readCaptions(vtt); build();
    $("end").insertAdjacentHTML("beforeend", `<div id="endheads" class="fill"></div>`); const keep = $("heads"); $.heads = $("endheads");
    head({ y: 380, size: 142, lines: ["What’s the", "*first *thing", "you’d hand off?"], a: X.ask, b: 99, at: [0.2, 0.42, 0.55, 0.78, 1.05, 1.25, 1.42] }); $.heads = keep;
    await document.fonts.load("600 40px Inter"); await document.fonts.ready; await Promise.all([...document.images].map((i) => i.decode())); seek(0);
  };
  window.seek = seek;
  // Open index.html through a static server at films/ to watch it: ?t=12 jumps, ?play plays (no sound).
  const q = new URLSearchParams(location.search);
  if (q.has("t") || q.has("play")) Promise.all([fetch("cues.json").then((r) => r.json()), fetch("captions.vtt").then((r) => r.text())]).then((x) => start(...x)).then(() => { const t0 = +q.get("t") || 0, s = performance.now(); if (!q.has("play")) return seek(t0); const go = () => { seek((t0 + (performance.now() - s) / 1000) % 30); requestAnimationFrame(go); }; go(); });
})();
