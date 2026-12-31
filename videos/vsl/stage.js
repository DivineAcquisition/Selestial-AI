/* eslint-disable @typescript-eslint/no-unused-vars -- film.js uses these: both are plain scripts on one page */
/* The stage for the product film. Every screen here is a still copy of the running app (screens/, made by capture/),
   shown in its own frame so its layout, type and colours are exactly the product's. This file loads those copies,
   cuts single components out of them, and gives the film a camera and a phone. */
const { set, E: Ez, clamp, lerp } = TL, val = (el, k, t) => TL.val(el, k, REMAP ? REMAP(t) : t);
/** Scenes count time from their own start: inside scene(48, draw), `to(el, 1.5, …)` moves at 49.5 s. */
let T0 = 0; const scene = (t0, draw) => { T0 = t0; draw(); T0 = 0; };
/** A second cut of a film: REMAP takes a second of the first cut to its second in this one (and .back returns it), so the scenes keep the times they were made with. Short moves keep their length. */
let REMAP = null; const raw = (draw) => { const m = REMAP; REMAP = null; draw(); REMAP = m; };
const to = (el, t, d, ...rest) => REMAP ? TL.to(el, REMAP(t), d > 1.3 ? Math.max(.4, REMAP(t + d) - REMAP(t)) : d, ...rest) : TL.to(el, t + T0, d, ...rest);
const hook = (f) => { const t0 = T0, m = REMAP; TL.hook((t) => { if (!m) return f(t - t0); REMAP = m; f(m.back(t)); REMAP = null; }); };
/** A film with another size, or screens in another folder, sets window.FILM = { w, h, screens } before this file. */
const { w: W = 1920, h: H = 1080, screens: SCREENS = "screens" } = window.FILM ?? {}, stage = document.getElementById("stage");
document.body.style.cssText = `width:${W}px;height:${H}px`;
function add(html, parent = stage) { const t = document.createElement("template"); t.innerHTML = html.trim(); const el = t.content.firstElementChild; parent.appendChild(el); return el; }
const $ = (s, p = document) => p.querySelector(s), $$ = (s, p = document) => [...p.querySelectorAll(s)];
const icon = (n) => `<svg class="i" viewBox="0 0 256 256">${ICONS[n]}</svg>`, av = (a) => `../../public/agents/${a}.webp`;

/* ---------- screens ---------- */
const loading = [];
/** Small things on screen that would distract or read oddly in a film. Nothing is added to the product. */
function tidy(d) {
  const css = d.createElement("style"); css.textContent = "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}::-webkit-scrollbar{display:none}html,body{overflow:hidden!important}"; d.head.append(css);
  $$("body *", d).forEach((e) => { const s = d.defaultView.getComputedStyle(e); if (s.position === "fixed" && /Your team/.test(e.textContent) && e.offsetWidth < 500) e.style.display = "none"; }); // the floating dock
  $$("*", d).filter((e) => e.children.length === 0 && e.textContent.trim() === "Not built yet").forEach((e) => (e.closest("li") ?? e.parentElement).style.setProperty("display", "none"));
  const w = d.createTreeWalker(d.body, 4); for (let n; (n = w.nextNode()); ) n.data = n.data.replace("{link}", "[their quote link]").replace(/ · Provider accepted$/, "").replace("; needs deep_clean", "").replace(/^deep_clean$/, "deep clean");
  $$("*", d).filter((e) => e.children.length === 0 && /^(· )?Provider accepted$|^Needs: deep_clean$|^\d+ needs? setup$/.test(e.textContent.trim())).forEach((e) => (e.style.display = "none"));
}
function frame(name, w, h) {
  const f = document.createElement("iframe"); f.width = w; f.height = h; f.style.cssText = `width:${w}px;height:${h}px`; f.src = name.includes("/") ? `${name}.html` : `${SCREENS}/${name}.html`;
  loading.push(new Promise((ok) => { f.onload = async () => { await f.contentDocument.fonts.ready; await Promise.all([...f.contentDocument.images].map((i) => i.decode().catch(() => {}))); tidy(f.contentDocument); ok(); }; }));
  return f;
}
/** The last element whose text starts with `text`; `up` climbs to a matching ancestor. */
function T(d, text, up) { const e = $$("body *", d).filter((x) => x.offsetParent !== null && (x.textContent.trim().startsWith(text) || x.textContent.includes(": " + text))).at(-1); if (!e) throw new Error(`No "${text}" in ${d.URL.split("/").pop()}`); return up ? e.closest(up) : e; }
/** Exact text inside an element, wrapped so it can be animated. */
function mark(root, text, css = "") { const d = root.ownerDocument, w = d.createTreeWalker(root, 4); for (let n; (n = w.nextNode()); ) { const i = n.data.indexOf(text); if (i < 0) continue; const r = d.createRange(); r.setStart(n, i); r.setEnd(n, i + text.length); const s = d.createElement("span"); s.style.cssText = css; r.surroundContents(s); return s; } throw new Error("No text " + text); }
/** Words of an element appear one after another, as if written. */
function write(el, t, dur) {
  const d = el.ownerDocument, w = d.createTreeWalker(el, 4), nodes = [], words = []; for (let n; (n = w.nextNode()); ) if (n.data.trim()) nodes.push(n);
  for (const n of nodes) { const f = d.createDocumentFragment(); for (const p of n.data.split(/(\s+)/)) if (/\S/.test(p)) { const s = d.createElement("span"); s.textContent = p; f.append(s); words.push(s); } else f.append(p); n.replaceWith(f); }
  hook((now) => { if (now < t - .5 || now > t + dur + 1) { const o = now < t ? 0 : 1; if (words[0].style.opacity !== String(o) || words.at(-1).style.opacity !== String(o)) words.forEach((s) => (s.style.opacity = o)); return; } words.forEach((s, i) => (s.style.opacity = clamp((now - t - (i / words.length) * dur) / .09))); });
  return words;
}

/** A camera over a plane w wide and h high: keep the point (fx, fy) of the plane at (ax, ay) of the frame, z times its size. */
function camera(plane, init) {
  const c = document.createElement("i"); set(c, { fx: 0, fy: 0, lz: 0, ax: W / 2, ay: H / 2, rx: 0, ry: 0, rz: 0, ...lens(init) });
  hook((t) => { const g = (k) => val(c, k, t); plane.style.transform = `translate(${g("ax").toFixed(3)}px,${g("ay").toFixed(3)}px) perspective(2600px) rotateX(${g("rx").toFixed(4)}deg) rotateY(${g("ry").toFixed(4)}deg) rotateZ(${g("rz").toFixed(4)}deg) scale(${Math.exp(g("lz")).toFixed(5)}) translate(${(-g("fx")).toFixed(3)}px,${(-g("fy")).toFixed(3)}px)`; });
  return { el: c, go: (t, dur, p, ease = "glide") => to(c, t, dur, lens(p), ease) };
}
const lens = ({ z, ...p }) => (z ? { ...p, lz: Math.log(z) } : p);
/** An app window: one plane, any number of pages of the app stacked in it, shown one at a time. `crop` is the part of the page the window shows. */
function appWindow(pages, w, h, parent, cam, crop = { cx: 0, cy: 0, cw: w, ch: h }) {
  const plane = add(`<div class="plane" style="width:${w}px;height:${h}px"><div class="app"></div></div>`, parent), app = plane.firstElementChild, P = {}, edge = document.createElement("i");
  for (const n of pages) { P[n] = frame(n, w, h); app.append(P[n]); }
  pages.slice(1).forEach((n) => set(P[n], { o: 0 })); set(P[pages[0]], { o: 1 }); let now = pages[0]; set(edge, crop);
  hook((t) => { const [x, y, cw, ch] = ["cx", "cy", "cw", "ch"].map((k) => val(edge, k, t)), k = [x, y, cw, ch].join(); if (app.dataset.k === k) return; app.dataset.k = k; app.style.cssText += `;left:${x}px;top:${y}px;width:${cw}px;height:${ch}px`; for (const n of pages) { P[n].style.left = -x + "px"; P[n].style.top = -y + "px"; } });
  return { plane, app, cam: camera(plane, cam), crop: (t, dur, p, ease = "glide") => to(edge, t, dur, p, ease), doc: (n) => P[n].contentDocument, page: (n, t) => { to(P[n], t, .01, { o: 1 }, "linear"); to(P[now], t + .02, .01, { o: 0 }, "linear"); now = n; } };
}
/** One real component, cut out of a page: everything around it is removed, so it can fly on its own. */
function piece(name, find, { w = 1440, h = 900, r = 16, width, crop, z = 1, parent = stage, prep } = {}) {
  const f = frame(name, w, h), el = add(`<div class="piece" style="border-radius:${r * z}px"><div style="position:absolute;left:0;top:0;transform-origin:0 0;transform:scale(${z})"></div></div>`, parent), p = { el, z }; el.firstElementChild.append(f);
  p.ready = loading.at(-1).then(() => {
    const d = f.contentDocument; const e = (p.node = find(d)); p.doc = d; e.style.boxSizing = "border-box"; e.style.width = (width ?? e.getBoundingClientRect().width) + "px"; e.style.flex = "none"; e.style.margin = 0; prep?.(e);
    for (let x = e; x && x !== d.body; x = x.parentElement) for (const s of [...x.parentElement.children]) if (s !== x) s.style.display = "none";
    d.body.style.paddingTop = Math.max(0, 40 - e.getBoundingClientRect().top) + "px"; // never above the frame's own top edge
    const b = e.getBoundingClientRect(), cw = b.width, ch = crop ?? b.height; f.style.left = -b.left + "px"; f.style.top = -b.top + "px"; p.w = cw * z; p.h = ch * z; el.style.width = p.w + "px"; el.style.height = p.h + "px";
  });
  loading.push(p.ready); return p;
}
/** Off stage outside these times, so a parked screen is neither seen nor drawn. */
const during = (el, a, b) => hook((t) => { const v = t >= a && t < b ? "" : "hidden"; if (el.style.visibility !== v) el.style.visibility = v; });
/** Puts a piece's middle at x, y of the frame. */
const at = (p, x, y) => { p.el.style.left = x - p.w / 2 + "px"; p.el.style.top = y - p.h / 2 + "px"; return p.el; };

const BARS = `<svg width="68" height="14" viewBox="0 0 68 14" fill="#17122b"><rect x="0" y="8.500" width="3" height="5" rx="1"/><rect x="4.600" y="6" width="3" height="7.500" rx="1"/><rect x="9.200" y="3.400" width="3" height="10" rx="1"/><rect x="13.800" y=".6" width="3" height="12.800" rx="1"/><path d="M30.500 3.100c2.300 0 4.400.9 6 2.400l1.100-1.200A10.300 10.300 0 0 0 30.500 1.500c-2.700 0-5.200 1-7.100 2.800l1.100 1.200a8.700 8.700 0 0 1 6-2.400Zm0 3.900c1.300 0 2.500.5 3.400 1.300L35 7a6.600 6.600 0 0 0-9 0l1.100 1.300c.9-.8 2.100-1.300 3.400-1.300Zm0 3.700-1.900 1.100 1.900 2 1.900-2-1.900-1.100Z"/><rect x="43.500" y="1" width="21" height="12" rx="3.600" fill="none" stroke="#17122b" stroke-opacity=".45"/><rect x="45" y="2.500" width="15" height="9" rx="2.200"/><path d="M66 5v4c.9-.3 1.500-1.100 1.500-2S66.900 5.300 66 5Z" opacity=".5"/></svg>`;
/** A phone with pages of the app in it. `tops` colours the strip behind the clock to match each page. */
function phone(pages, parent = stage) {
  const el = add(`<div class="phone"><div class="scr"><div class="bar"><b>9:00</b>${BARS}</div></div><div class="isl" style="top:28px"></div><div class="glare"></div></div>`, parent), scr = $(".scr", el), P = {};
  for (const [n, h, tint] of pages) { const pg = add(`<div class="page" style="height:836px;background:${tint}"><div style="position:absolute;left:0;right:0;top:0;height:46px;background:${tint};z-index:2"></div></div>`, scr); const f = frame(n, 390, h); f.style.top = "44px"; pg.append(f); P[n] = { pg, f }; }
  scr.append($(".bar", scr)); pages.slice(1).forEach(([n]) => set(P[n].pg, { o: 0 })); set(P[pages[0][0]].pg, { o: 1 }); let now = pages[0][0];
  return { el, page: (n, t) => { to(P[n].pg, t, .01, { o: 1 }, "linear"); to(P[now].pg, t + .02, .01, { o: 0 }, "linear"); now = n; }, f: (n) => P[n].f, doc: (n) => P[n].f.contentDocument, pg: (n) => P[n].pg };
}

/* ---------- moves ---------- */
const pop = (el, t, dur = .55, s = .5) => { set(el, { o: 0, s }); to(el, t, .1, { o: 1 }, "linear"); to(el, t, dur, { s: 1 }, "pop"); return el; };
function enter(el, t, { y = 40, x = 0, dur = .9, s = 1, r = 0, ease = "expo" } = {}) { set(el, { o: 0, y, x, s, r }); to(el, t, Math.min(.25, dur), { o: 1 }, "linear"); to(el, t, dur, { y: 0, x: 0, s: 1, r: 0 }, ease); return el; }
/** A floating component swings in from depth, hangs with a little life, and leaves. */
function float(el, t0, t1, { from: f = {}, rest = {}, out = {}, dur = 1.1, ph = 0 } = {}) {
  set(el, { persp: 1900, o: 0, x: 0, y: 240, s: .8, rx: 30, ry: -16, r: 0, ...f }); const home = { x: 0, y: 0, s: 1, rx: 3, ry: -5, r: 0, ...rest };
  to(el, t0, .16, { o: 1 }, "linear"); to(el, t0, dur, home, "expo"); if (t1 - .1 > t0 + dur) to(el, t0 + dur, t1 - t0 - dur - .02, { ry: -home.ry * .7, rx: -home.rx * .4 }, "soft");
  to(el, t1, .5, { y: -260, s: .9, ...out }, "in"); to(el, t1 + .3, .2, { o: 0 }, "linear");
  during(el, t0 - .1, t1 + .6); hook((t) => { if (t >= t0 - .1 && t < t1 + .6) el.style.translate = `${(2.5 * Math.sin(t * .9 + ph)).toFixed(3)}px ${(6 * Math.sin(t * 1.15 + ph * 1.7)).toFixed(3)}px`; }); return el;
}
function sweep(el, t, tint = "139,102,255", a = .22) {
  const w = add(`<div style="position:absolute;inset:0;border-radius:inherit;overflow:hidden;pointer-events:none;z-index:9"><div style="position:absolute;top:-30%;bottom:-30%;left:0;width:34%;background:linear-gradient(90deg,transparent,rgba(${tint},${a}),transparent)"></div></div>`, el), b = w.firstElementChild;
  set(b, { x: -500, r: 16, o: 0 }); to(b, t, .05, { o: 1 }, "linear"); to(b, t, 1.0, { x: 1500 }, "soft"); to(b, t + 1, .02, { o: 0 }, "linear");
}
function burst(x, y, t, { n = 26, far = 190, parent = stage, colours = ["#46c596", "#8b66ff", "#f0b64a", "#6296f3", "#ffffff"] } = {}) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (i % 3) * .21, d = far * (.5 + .5 * ((i * 7) % 5) / 4), z = 8 + ((i * 5) % 4) * 3;
    const p = add(`<i style="position:absolute;left:${x - z / 2}px;top:${y - z / 2}px;width:${z}px;height:${i % 2 ? z : z * 1.9}px;border-radius:${i % 2 ? "50%" : "3px"};background:${colours[i % colours.length]};z-index:8"></i>`, parent);
    set(p, { o: 0, x: 0, y: 0, s: .4, r: 0 }); to(p, t, .02, { o: 1 }, "linear"); to(p, t, 1.0, { x: Math.cos(a) * d, r: 260 * (i % 2 ? 1 : -1) }, "expo"); to(p, t, .42, { y: Math.sin(a) * d * .8, s: 1 }, "out"); to(p, t + .42, .65, { y: Math.sin(a) * d * .8 + 70, s: .3 }, "in"); to(p, t + .75, .3, { o: 0 }, "linear");
  }
}
/** A pointer inside a plane, drawn the same size whatever the zoom. */
function pointer(parent, x, y, s = 1) { const c = add(`<svg class="abs" style="left:0;top:0;transform-origin:4px 2px;filter:drop-shadow(0 5px 8px rgba(20,8,70,.42));z-index:20" width="30" height="32" viewBox="0 0 28 30"><path d="M4 2.500v20.300c0 .9 1.100 1.300 1.700.7l4.900-5.200 3.500 8c.2.500.8.800 1.300.5l2.600-1.100c.5-.2.800-.8.500-1.300l-3.500-7.900h7c.9 0 1.300-1.100.7-1.700L5.700 1.800C5.100 1.200 4 1.600 4 2.500z" fill="#120d26" stroke="#fff" stroke-width="1.800" stroke-linejoin="round"/></svg>`, parent); set(c, { o: 0, x: x - 4, y: y - 2, s }); return { el: c, s, show: (t) => to(c, t, .2, { o: 1 }, "linear"), hide: (t) => to(c, t, .25, { o: 0 }, "linear"), go: (t, d, X, Y) => to(c, t, d, { x: X - 4, y: Y - 2 }, "inOut"), click: (t) => { to(c, t - .09, .09, { s: s * .82 }, "out"); to(c, t, .3, { s }, "out"); } }; }
/** Touch: a soft disc under a finger. */
function tap(parent, x, y, t, r = 34) { const d = add(`<i style="position:absolute;left:${x - r}px;top:${y - r}px;width:${r * 2}px;height:${r * 2}px;border-radius:50%;background:rgba(104,56,239,.3);box-shadow:0 0 0 2px rgba(104,56,239,.38);z-index:12"></i>`, parent); set(d, { o: 0, s: 1.5 }); to(d, t - .24, .12, { o: 1 }, "linear"); to(d, t - .24, .24, { s: .72 }, "out"); to(d, t, .42, { s: 1.9 }, "out"); to(d, t + .06, .34, { o: 0 }, "linear"); }
