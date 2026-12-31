/* eslint-disable @typescript-eslint/no-unused-vars -- film.js uses these: both are plain scripts on one page */
/* The product on screen: still copies of the running app from ../vsl/screens, single components cut out of them, and a phone.
   Taken from ../vsl/stage.js, which is built for a 16:9 frame. */
const loading = [], SCREENS = "../vsl/screens/";
/** Small things on screen that would distract or read oddly in a film. Nothing is added to the product. */
function tidy(d) {
  const css = d.createElement("style"); css.textContent = "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}::-webkit-scrollbar{display:none}html,body{overflow:hidden!important}"; d.head.append(css);
  $$("body *", d).forEach((e) => { const s = d.defaultView.getComputedStyle(e); if (s.position === "fixed" && /Your team/.test(e.textContent) && e.offsetWidth < 500) e.style.display = "none"; }); // the floating dock
  $$("*", d).filter((e) => e.children.length === 0 && e.textContent.trim() === "Not built yet").forEach((e) => (e.closest("li") ?? e.parentElement).style.setProperty("display", "none"));
  const w = d.createTreeWalker(d.body, 4); for (let n; (n = w.nextNode()); ) n.data = n.data.replace("{link}", "[their quote link]").replace(/ · Provider accepted$/, "").replace("; needs deep_clean", "").replace(/^deep_clean$/, "deep clean");
  $$("*", d).filter((e) => e.children.length === 0 && /^(· )?Provider accepted$|^Needs: deep_clean$|^\d+ needs? setup$/.test(e.textContent.trim())).forEach((e) => (e.style.display = "none"));
}
function frame(name, w, h) {
  const f = document.createElement("iframe"); f.width = w; f.height = h; f.style.cssText = `width:${w}px;height:${h}px`; f.src = SCREENS + name + ".html";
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

/** A pointer inside a plane, drawn the same size whatever the zoom. */
function pointer(parent, x, y, s = 1) { const c = add(`<svg class="abs" style="left:0;top:0;transform-origin:4px 2px;filter:drop-shadow(0 5px 8px rgba(20,8,70,.42));z-index:20" width="30" height="32" viewBox="0 0 28 30"><path d="M4 2.500v20.300c0 .9 1.100 1.300 1.700.7l4.900-5.200 3.500 8c.2.500.8.800 1.300.5l2.600-1.100c.5-.2.800-.8.500-1.300l-3.500-7.900h7c.9 0 1.300-1.100.7-1.700L5.700 1.800C5.100 1.200 4 1.600 4 2.500z" fill="#120d26" stroke="#fff" stroke-width="1.800" stroke-linejoin="round"/></svg>`, parent); set(c, { o: 0, x: x - 4, y: y - 2, s }); return { el: c, s, show: (t) => to(c, t, .2, { o: 1 }, "linear"), hide: (t) => to(c, t, .25, { o: 0 }, "linear"), go: (t, d, X, Y) => to(c, t, d, { x: X - 4, y: Y - 2 }, "inOut"), click: (t) => { to(c, t - .09, .09, { s: s * .82 }, "out"); to(c, t, .3, { s }, "out"); } }; }
/** Touch: a soft disc under a finger. */
function tap(parent, x, y, t, r = 34) { const d = add(`<i style="position:absolute;left:${x - r}px;top:${y - r}px;width:${r * 2}px;height:${r * 2}px;border-radius:50%;background:rgba(104,56,239,.3);box-shadow:0 0 0 2px rgba(104,56,239,.38);z-index:12"></i>`, parent); set(d, { o: 0, s: 1.5 }); to(d, t - .24, .12, { o: 1 }, "linear"); to(d, t - .24, .24, { s: .72 }, "out"); to(d, t, .42, { s: 1.9 }, "out"); to(d, t + .06, .34, { o: 0 }, "linear"); }
