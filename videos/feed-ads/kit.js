/* The look of the carousel ads, moving: one live gradient, eight lines, white cards. Everything is a function of time. */
const REEL = new URLSearchParams(location.search).get("format") === "reel", W = 1080, H = REEL ? 1920 : 1350;
const { set, to, from, hook, val, E, clamp, lerp } = TL;
Object.assign(E, { set: (k) => (k >= 1 ? 1 : 1 - Math.exp(-6.5 * k) * (Math.cos(5.6 * k) + 0.9 * Math.sin(5.6 * k))), air: (k) => 1 - Math.pow(1 - k, 5) });
// Where things sit in each format: feed 4:5, and Reels with the app's own buttons kept clear.
const L = REEL ? { hy: 262, inner: [40, 700, 1000, 1400], cover: [56, 236, 968, 800], full: [0, 0, W, H], cy: 1140, ty: 1112, mid: 880 } : { hy: 74, inner: [36, 468, 1008, 1000], cover: [56, 56, 968, 640], full: [0, 0, W, H], cy: 905, ty: 742, mid: 660 };
const stage = document.getElementById("stage"); stage.style.height = H + "px";
const el = (html, css = "", parent = stage, cls = "abs") => { const d = document.createElement("div"); d.className = cls; d.style.cssText = css; d.innerHTML = html; parent.appendChild(d); return d; };

/* ---------- the panel, its gradient and the eight lines ---------- */
const panel = el("", "", stage, ""); panel.id = "panel"; const cg = document.createElement("canvas"), cl = document.createElement("canvas"); panel.append(cg, cl);
cg.width = W / 2; cg.height = H / 2; cl.width = W; cl.height = H; for (const c of [cg, cl]) c.style.cssText = `width:${W}px;height:${H}px`;
const gl = cg.getContext("webgl", { preserveDrawingBuffer: true, antialias: false }), FS = `precision highp float;uniform vec2 r;uniform float t,l,s;
float n(vec2 p){return (sin(p.x*2.1+p.y*.7+t*.31)+sin(-p.x*1.2+p.y*2.3-t*.27+1.7)+sin(p.x*.9-p.y*1.9+t*.22+4.1))/3.;}
vec3 c(float x){vec3 a=vec3(.085,.03,.26),b=vec3(.235,.09,.66),d=vec3(.408,.22,.937),e=vec3(.6,.46,.985),f=vec3(.775,.71,1.),g=vec3(.905,.875,1.);
x=clamp(x,0.,1.)*5.;return x<1.?mix(a,b,x):x<2.?mix(b,d,x-1.):x<3.?mix(d,e,x-2.):x<4.?mix(e,f,x-3.):mix(f,g,x-4.);}
float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
void main(){vec2 p=gl_FragCoord.xy/r.x*2.1;p.y+=s;vec2 q=p+.62*vec2(n(p*1.05+3.),n(p*1.05-7.));float v=.5+.62*n(q*1.15);v=mix(v,smoothstep(0.,1.,v),.6)+l;
gl_FragColor=vec4(pow(c(v),vec3(1.))+(h(gl_FragCoord.xy+fract(t)*61.)-.5)*.022,1.);}`;
{ const sh = (k, s) => { const o = gl.createShader(k); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; }; const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}")); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p); gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.bindAttribLocation(p, 0, "a"); gl.vertexAttribPointer(gl.getAttribLocation(p, "a"), 2, gl.FLOAT, false, 0, 0); panel.u = (k) => gl.getUniformLocation(p, k); gl.uniform2f(panel.u("r"), cg.width, cg.height); gl.viewport(0, 0, cg.width, cg.height); }
const LOOK = set(document.createElement("i"), { light: 0, slide: 0, seed: 0 });
const rect = (r, rad = 48) => ({ l: r[0], t: r[1], w: r[2], h: r[3], rad });
set(panel, rect(L.full, 0)); const panelTo = (t, r, d = 1.0, rad = r === L.full ? 0 : 48) => to(panel, t, d, rect(r, rad), "glide");
const ctx = cl.getContext("2d"), NP = 260, sampler = document.createElementNS("http://www.w3.org/2000/svg", "path");
const pathOf = (d) => { sampler.setAttribute("d", d); const n = sampler.getTotalLength(); return Array.from({ length: NP }, (_, i) => { const p = sampler.getPointAtLength((n * i) / (NP - 1)); return [p.x, p.y]; }); };
const RIB = []; // [{t, dur, pts, gap, draw}] morphs from the one before it
const ribbon = (t, d, { dur = 1.1, gap = 17, draw = false } = {}) => RIB.push({ t, dur, pts: pathOf(d), gap, draw });
const RLOOK = set(document.createElement("i"), { a: 0.95, w: 5.5 });
function drawRibbon(t) {
  ctx.clearRect(0, 0, W, H); let i = RIB.findLastIndex((r) => t >= r.t); if (i < 0) return; const r = RIB[i], k = E.glide(clamp((t - r.t) / r.dur)), prev = r.draw || i === 0 ? null : RIB[i - 1];
  const pts = prev && k < 1 ? r.pts.map((p, j) => [lerp(prev.pts[j][0], p[0], k), lerp(prev.pts[j][1], p[1], k)]) : r.pts, gap = prev ? lerp(prev.gap, r.gap, k) : r.gap, shown = prev ? NP : Math.max(2, Math.round(NP * k));
  const nx = [], ny = []; for (let j = 0; j < NP; j++) { const a = pts[Math.max(0, j - 2)], b = pts[Math.min(NP - 1, j + 2)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; nx.push(-(b[1] - a[1]) / l); ny.push((b[0] - a[0]) / l); }
  ctx.lineCap = "round"; ctx.lineJoin = "round"; const al = val(RLOOK, "a", t), lw = val(RLOOK, "w", t);
  for (let c = 0; c < 8; c++) { const o = (c - 3.5) * gap, lag = Math.max(2, shown - (prev ? 0 : c * 5));
    const line = (from, till, style, w) => { ctx.beginPath(); for (let j = from; j < till; j++) { const x = pts[j][0] + nx[j] * o, y = pts[j][1] + ny[j] * o; if (j === from) ctx.moveTo(x, y); else ctx.lineTo(x, y); } ctx.strokeStyle = style; ctx.lineWidth = w; ctx.stroke(); };
    line(0, lag, `rgba(255,255,255,${0.6 * al})`, lw); const g = ((t * 0.34 + c * 0.137) % 1.25) * NP, a = Math.max(0, Math.round(g - 34)), b = Math.min(lag, Math.round(g)); if (b - a > 2) { line(a, b, `rgba(255,255,255,${0.95 * al})`, lw + 1); } }
}
hook((t) => { const x = parseFloat(panel.style.left) || 0, y = parseFloat(panel.style.top) || 0; for (const c of [cg, cl]) { c.style.left = -x + "px"; c.style.top = -y + "px"; } gl.uniform1f(panel.u("t"), t * 1.15 + val(LOOK, "seed", t)); gl.uniform1f(panel.u("l"), val(LOOK, "light", t)); gl.uniform1f(panel.u("s"), val(LOOK, "slide", t)); gl.drawArrays(gl.TRIANGLES, 0, 3); drawRibbon(t); });

/* ---------- words ---------- */
/** Lines of words that rise into focus one after another. `*word*` takes the violet to lavender. */
function say(t, out, lines, { x = 64, y = L.hy, size = 116, white = false, center = false, gap = 0.055, exit = 0.35 } = {}) {
  const h = el("", `left:${x}px;top:${y}px;font-size:${size}px;${center ? "width:" + (W - 2 * x) + "px;text-align:center;" : ""}${white ? "color:#fff" : ""}`, stage, "hl"); const all = [];
  lines.forEach((ln) => { const row = document.createElement("div"); const hot = ln.startsWith("*"), ws = ln.replaceAll("*", "").split(" "); ws.forEach((w, j) => { const s = document.createElement("span"); s.innerHTML = w; const a = j / ws.length, b = (j + 1) / ws.length, mix = (k) => { const c = [[81, 34, 208], [122, 80, 245], [171, 146, 255]], q = k * 2, m = Math.min(1, Math.floor(q)); return `rgb(${c[m].map((v, z) => Math.round(lerp(v, c[m + 1][z], q - m))).join()})`; };
    if (hot) s.style.cssText = white ? "color:#d6c9ff" : `background:linear-gradient(95deg,${mix(a)},${mix(b)});-webkit-background-clip:text;color:transparent`; row.append(s); if (j < ws.length - 1) row.append(" "); all.push(s); }); h.append(row); });
  all.forEach((s, i) => { set(s, { y: size * 0.55, o: 0, b: 16, s: 0.96 }); to(s, t + i * gap, 0.75, { y: 0, o: 1, b: 0, s: 1 }, "air"); if (out) to(s, out + i * 0.018, exit, { y: -size * 0.32, o: 0, b: 12 }, "in"); }); return h;
}
const note = (t, out, text, y = H - (REEL ? 395 : 46), white = false) => { const n = el(text, `left:64px;top:${y}px;font-size:23px;color:${white ? "rgba(255,255,255,.85)" : "#6a627f"}`); set(n, { o: 0 }); to(n, t, 0.5, { o: 1 }); if (out) to(n, out, 0.3, { o: 0 }); return n; };

/* ---------- pieces ---------- */
const tick = (s = 40, c = "#19b27b") => `<svg width="${s}" height="${s}" viewBox="0 0 30 30" style="flex:none;display:block"><circle cx="15" cy="15" r="15" fill="${c}"/><path d="m9 15.500 4.200 4.200L21 11.500" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const av = (id, s) => `<img class="av" src="../../../public/agents/${id}.webp" style="width:${s}px;height:${s}px">`;
const HUE = { violet: "radial-gradient(60% 120% at 40% 0,#4b22cf,transparent 70%),linear-gradient(100deg,#d9ccff,#b79dff 55%,#efe8ff)", pink: "radial-gradient(60% 120% at 75% 0,#9b4fd0,transparent 70%),linear-gradient(100deg,#ffc6de,#f08cc8 50%,#ffe2ec)", mint: "radial-gradient(60% 120% at 20% 0,#0f8f73,transparent 70%),linear-gradient(100deg,#7fe0bb,#a9efd0 55%,#e2faee)", blue: "radial-gradient(60% 120% at 30% 0,#2456c9,transparent 70%),linear-gradient(100deg,#8cc4ff,#6db4ff 40%,#e2f1ff)", gold: "radial-gradient(60% 120% at 20% 0,#7d5cf0,transparent 70%),linear-gradient(100deg,#cdbfff,#bba8ff 45%,#f3eeff)" };
/** An agent's card. Parts carry classes so a film can change them: .pill, .d, .ob */
const agent = (g, x, y, w, o) => el(`<div class="hd" style="background-image:${HUE[o.h]}"></div><div style="position:relative;padding:34px 26px 28px;text-align:center"><div style="display:flex;justify-content:center">${av(o.who, 156)}</div><p class="t1" style="margin-top:14px;font-size:40px">${o.name}</p><p class="m t2" style="margin-top:3px">${o.line}</p>${o.pill ? `<span class="pill ${o.t}" style="margin-top:16px">${o.pill}</span>` : ""}${o.d ? `<p class="m d" style="font-size:28px;line-height:1.36;margin-top:16px">${o.d}</p>` : ""}${o.b ? `<div class="ob" style="margin-top:22px">${o.b}</div>` : ""}</div>`, `left:${x - w / 2}px;top:${y}px;width:${w}px`, g, "k");
const group = (cy = L.cy) => { const g = el("", `top:${cy}px`, stage, "g"); set(g, { persp: 1900, o: 1 }); return g; };
const pop = (e, t, o = {}) => { set(e, { y: 90, o: 0, s: 0.9, rx: 14, ...o }); const back = { y: 0, o: 1, s: 1, rx: 0 }; for (const k of Object.keys(o)) back[k] = { ry: 0, x: 0, r: 0 }[k] ?? back[k]; delete back.o; to(e, t, 0.95, back, "set"); to(e, t, 0.22, { o: 1 }, "linear"); return e; };
const drop = (e, t, o = { y: -70, o: 0, s: 0.94 }, d = 0.45) => to(e, t, d, o, "in");
/** Swap what is inside an element at a moment (drawn in any order). */
const swap = (e, list) => { let last = -1; hook((t) => { let i = list.findLastIndex(([a]) => t >= a); if (i < 0) i = 0; if (i !== last) { last = i; e.innerHTML = list[i][1]; if (list[i][2]) e.className = list[i][2]; } }); };
const cursor = () => { const c = el(`<div class="abs ring" style="left:-34px;top:-34px;width:84px;height:84px;border-radius:50%;background:rgba(104,56,239,.28)"></div><svg class="abs" style="left:0;top:0;filter:drop-shadow(0 8px 10px rgba(20,5,70,.35))" width="62" height="70" viewBox="0 0 31 35"><path d="M3 2v25l6.500-6 4.200 9.800 4.800-2-4.200-9.600H23Z" fill="#17112a" stroke="#fff" stroke-width="2.200" stroke-linejoin="round"/></svg>`, "z-index:50"); const ring = set(c.firstChild, { s: 0, o: 0 }); return { el: c, press(t, hold = 0.12) { to(c, t, 0.1, { s: 0.86 }, "out"); to(c, t + hold, 0.3, { s: 1 }, "out"); to(ring, t, 0.05, { o: 1, s: 0.3 }, "linear"); to(ring, t + 0.05, Math.max(0.5, hold), { s: 1.5 }, "out"); to(ring, t + Math.max(0.2, hold), 0.35, { o: 0 }, "linear"); } }; };
/** Rolling digits: each place turns by itself. `f(t)` gives the text. */
const live = (e, f) => { let last; hook((t) => { const v = f(t); if (v !== last) { last = v; e.innerHTML = v; } }); };
const ringBurst = (g, x, y, t, c = "25,178,123") => { for (let i = 0; i < 2; i++) { const r = el("", `left:${x - 150}px;top:${y - 150}px;width:300px;height:300px;border-radius:50%;border:7px solid rgba(${c},.75)`, g); set(r, { s: 0.2, o: 0 }); to(r, t + i * 0.12, 0.05, { o: 1 }, "linear"); to(r, t + i * 0.12, 0.9, { s: 2.1 + i * 0.5 }, "out"); to(r, t + 0.1 + i * 0.12, 0.8, { o: 0 }, "out"); } for (let i = 0; i < 16; i++) { const a = (i / 16) * 6.283, d = el("", `left:${x - 8}px;top:${y - 8}px;width:16px;height:16px;border-radius:50%;background:${["#8e6df6", "#19b27b", "#cfc2ff", "#6838ef"][i % 4]}`, g); set(d, { x: 0, y: 0, o: 0, s: 1 }); to(d, t, 0.04, { o: 1 }, "linear"); to(d, t, 1.0, { x: Math.cos(a) * (190 + (i % 3) * 70), y: Math.sin(a) * (170 + (i % 4) * 50), s: 0.2 }, "out"); to(d, t + 0.45, 0.5, { o: 0 }, "linear"); } };
/** The same ring without the confetti, for where there are words. */
const ripple = (g, x, y, t) => [0, 0.13].forEach((d, n) => { const o = el("", `left:${x - 90}px;top:${y - 90}px;width:180px;height:180px;border-radius:50%;border:5px solid rgba(255,255,255,.9);z-index:-1`, g); set(o, { s: 0.4, o: 0 }); to(o, t + d, 0.05, { o: 0.9 }, "linear"); to(o, t + d, 0.9, { s: 3.2 + n }, "out"); to(o, t + d + 0.12, 0.75, { o: 0 }, "out"); });
const mark = (h, c = "#fff") => `<svg viewBox="0.19 0.11 58.12 99.74" style="height:${h}px;width:${h * 0.5827}px;display:block"><path d="${MARKD}" fill="${c}"/></svg>`;

/* ---------- eight agents, one line each ---------- */
const TEAM = [["marketing", "Marketing", "Writes the ads", -190], ["prospector", "Prospector", "Finds offices", 150], ["sales", "Sales", "Quotes and books", -110], ["retention", "Retention", "Keeps clients", 190], ["dispatch", "Dispatch", "Covers every job", -200], ["quality", "Quality", "Checks the clean", 130], ["customer-care", "Care", "Answers clients", -130], ["recruiter", "Recruiter", "Finds who fits", 180]];
function lanes(t, out, hot = []) {
  const step = REEL ? 104 : 98, top = L.cy - 3.5 * step - (REEL ? 0 : 0), g = el("", `left:0;top:0;width:${W}px;height:${H}px`); set(g, { o: 1 }); to(g, out, 0.35, { o: 0 }, "in"); const dim = hot.length ? hot[0][1] : 0;
  TEAM.forEach(([id, n, d, x], i) => { const y = top + i * step, ln = el("", `left:36px;top:${y - 3}px;width:1008px;height:6px;background:linear-gradient(90deg,rgba(255,255,255,.95),rgba(255,255,255,.65));transform-origin:${i % 2 ? "right" : "left"}`, g); set(ln, { sx: 0 }); to(ln, t + i * 0.05, 0.8, { sx: 1 }, "glide");
    const glint = el("", `left:36px;top:${y - 5}px;width:150px;height:10px;border-radius:5px;background:linear-gradient(90deg,transparent,#fff)`, g); set(glint, { x: 0, o: 0 }); hook((s) => { const k = ((s * 0.42 + i * 0.29) % 1.3) / 1; glint.style.visibility = s > t + 0.9 && s < out && k < 1 ? "visible" : "hidden"; glint.style.opacity = 1; glint.style.transform = `translateX(${(i % 2 ? 1 - k : k) * 860}px)`; });
    const p = el(`<div class="r" style="height:86px;padding:0 34px 0 7px;gap:17px;font-size:32px;font-weight:540;letter-spacing:-.028em;white-space:nowrap">${av(id, 74)}${n}<span class="m" style="font-size:28px;font-weight:410">${d}</span></div>`, `left:${540 + x}px;top:${y - 43}px;border-radius:43px;width:max-content`, g, "k"); p.style.marginLeft = "0"; const w = p.offsetWidth; p.style.left = `${clamp(540 + x - w / 2, 62, W - 62 - w)}px`;
    set(p, { x: (i % 2 ? 1 : -1) * 1100, s: 1, o: 1 }); to(p, t + 0.22 + i * 0.085, 1.15, { x: 0 }, "air"); const h = hot.find(([k]) => k === id), dm = set(document.createElement("i"), { v: 0 }), end = hot.length ? hot.at(-1)[1] + 0.9 : 0; if (hot.length) { if (h) { if (h[1] > dim + 0.01) to(dm, dim, 0.3, { v: 1 }, "out"); to(dm, h[1], 0.25, { v: 0 }, "out"); to(p, h[1], 0.45, { s: 1.14 }, "set"); const nx = hot.find((q) => q[1] > h[1]); to(p, nx ? nx[1] : end, 0.35, { s: 1 }, "out"); if (nx) { to(dm, nx[1], 0.3, { v: 1 }, "out"); to(dm, end, 0.4, { v: 0 }, "out"); } } else { to(dm, dim, 0.3, { v: 1 }, "out"); to(dm, end, 0.4, { v: 0 }, "out"); } hook((s) => { const v = val(dm, "v", s); p.style.background = `rgb(${[255, 255, 255].map((c, z) => Math.round(lerp(c, [176, 153, 250][z], v))).join()})`; p.firstChild.style.opacity = 1 - 0.55 * v; p.style.zIndex = h && s >= h[1] && v < 0.5 ? 5 : 1; }); } });
}
/* ---------- the last frame: the lines arch over the mark ---------- */
function ending(t, lines, tap, { size = 112, under = "Eight AI agents, built for cleaning companies." } = {}) {
  const [px, py, pw, ph] = L.cover, cx = px + pw / 2, r = REEL ? 270 : 226, top = py + (REEL ? 112 : 92); panelTo(t - 0.15, L.cover, 1.0); ribbon(t - 0.1, `M${cx - r} ${py + ph + 80}V${top + r}A${r} ${r} 0 0 1 ${cx + r} ${top + r}V${py + ph + 80}`, { dur: 1.2, gap: REEL ? 16 : 15 });
  const glow = el("", "left:0;top:0;right:0;bottom:0;background:radial-gradient(50% 80% at 50% 62%,rgba(50,18,160,.85),rgba(70,30,200,.5) 50%,transparent)", panel); panel.insertBefore(glow, cl); set(glow, { o: 0 }); to(glow, t + 0.1, 0.8, { o: 1 });
  const mh = REEL ? 330 : 270, m = el(mark(mh), `left:${cx - (mh * 0.5827) / 2}px;top:${top + r - mh * 0.36}px`); set(m, { s: 0.2, o: 0, ry: -120, persp: 900, y: 0 }); to(m, t + 0.35, 0.06, { o: 1 }, "linear"); to(m, t + 0.35, 1.2, { s: 1, ry: 0 }, "set"); to(m, t + 1.8, 7, { s: 1.045 }, "linear");
  say(t + 0.35, 0, lines, { y: L.ty, size }); const s = el(under, `left:66px;top:${L.ty + 266}px;font-size:37px;color:#5b5470`); set(s, { o: 0, y: 26, b: 8 }); to(s, t + 1.2, 0.7, { o: 1, y: 0, b: 0 }, "air");
  const b = el(`Start free trial<div class="abs sh" style="left:-200px;top:0;width:160px;height:104px;background:linear-gradient(100deg,transparent,rgba(255,255,255,.45),transparent)"></div>`, `left:64px;top:${L.ty + 350}px`, stage, "go"); set(b, { o: 0, s: 0.8, y: 30 }); to(b, t + 2.6, 0.9, { o: 1, s: 1, y: 0 }, "set"); set(b.querySelector(".sh"), { x: 0 }); to(b.querySelector(".sh"), t + 3.5, 1.0, { x: 760 }, "soft"); to(b, tap, 0.1, { s: 0.94 }, "out"); to(b, tap + 0.12, 0.6, { s: 1 }, "set");
  const u = el("selestial.io", `left:452px;top:${L.ty + 378}px;font-size:40px;font-weight:460;letter-spacing:-.025em`); set(u, { o: 0, x: -24 }); to(u, t + 2.85, 0.7, { o: 1, x: 0 }, "air"); note(t + 3.1, 0, "7-day free trial for new companies. Card required.", L.ty + 482);
  const c = cursor(); set(c.el, { x: 900, y: H + 80, s: 1, o: 0 }); to(c.el, tap - 1.2, 0.1, { o: 1 }, "linear"); to(c.el, tap - 1.2, 1.1, { x: 330, y: L.ty + 414 }, "glide"); c.press(tap);
}
window.seek = (t) => TL.render(t); window.ready = Promise.all([document.fonts.load("500 40px I"), document.fonts.ready, ...[...document.images].map((i) => i.decode().catch(() => 0))]);
if (new URLSearchParams(location.search).has("play")) { const s = performance.now(); (function f() { TL.render(((performance.now() - s) / 1000) % window.DURATION); requestAnimationFrame(f); })(); }
// What the films use from here.
Object.assign(window, { from, tick, agent, group, pop, drop, swap, live, ringBurst, ripple, lanes, ending });
