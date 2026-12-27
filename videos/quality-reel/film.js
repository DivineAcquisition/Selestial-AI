/* The Quality agent, explained by the owner: a 49 s vertical reel. 1080x1920, times in seconds of the cut (words.js has every word's).
   He is in front of everything: his picture has two layers, the room and himself without it (footage/, made by edit.py), so type and
   cards can sit between them. The app's screens are real (capture/): one fictional visit, reviewed, asked about, disputed and filed.
   Nothing says a dispute is won: the case file holds the record, and a person decides. */
const DURATION = 48.9, CX = W / 2, FRAMES = 2880;
const paper = add(`<canvas style="left:0;top:0;width:${W}px;height:${H + 8}px"></canvas>`); grain(paper, 4);
const win = add(`<div id="win"><canvas width="${W}" height="${H}"></canvas><div id="shade"></div></div>`);
const ink = add(`<div id="ink"><canvas id="hue" style="width:${W}px;height:${H}px"></canvas><div id="alarm" style="width:${W}px;height:${H}px"></div><div id="dust" class="abs" style="left:0;top:0;width:${W}px;height:${H}px"></div><canvas id="grain" style="width:${W}px;height:${H + 8}px"></canvas></div>`);
const mid0 = add(`<div class="layer"></div>`), cut = add(`<div id="cut"><canvas width="${W}" height="${H}"></canvas></div>`); over.el = add(`<div class="layer" style="z-index:20"></div>`); const cap = add(`<div id="cap"></div>`);
grain($("#grain")); violet($("#hue"), [[0, "phone"], [40, "hero", 1]], 7); dust($("#dust"), (t) => Math.max(clamp((t - 8) / .6) * (1 - clamp((t - 16) / .4)), clamp((t - 40.6) / .6)));
const word = (w, n = 0) => WORDS.filter((x) => x[2].toLowerCase().replace(/[.,]/g, "") === w)[n][0]; // when he says it

/* ---------- him ---------- */
const box = (l, t, w, h, rad = 0) => ({ l, t, w, h, rad }), FULL = box(0, 0, W, H), LOWER = box(74, 985, 932, 640, 60), me = document.createElement("i"), disc = (x, y, r) => box(x - r, y - r, 2 * r, 2 * r, r);
set(me, { ...FULL, s: 1, x: 0, y: 0, drop: 0 }); const at1 = { s: 1.02, x: -11, y: -10 }, at2 = { s: 1.13, x: -64, y: -92 }, half = { s: .9, x: 72, y: 372 };
hook((t) => { const g = (k) => val(me, k, t), d = g("drop"), [rc, cc] = [win.firstElementChild, cut.firstElementChild]; const l = g("l"), y = g("t") + d; Object.assign(win.style, { left: l + "px", top: y + "px", width: g("w") + "px", height: g("h") + "px", borderRadius: g("rad") + "px" });
  rc.style.transform = `translate(${g("x") - l}px,${g("y") - g("t")}px) scale(${g("s")})`; cc.style.transform = `translate(${g("x")}px,${g("y") + d}px) scale(${g("s")})`;
  cut.style.clipPath = `inset(-10px ${W - l - g("w")}px ${Math.max(0, H - y - g("h"))}px ${l}px round 0 0 ${g("rad")}px ${g("rad")}px)`; });
hook((t) => { const l = val(ink, "l", t), y = val(ink, "t", t); for (const c of ink.children) c.style.translate = `${-l}px ${-y}px`; });
const seen = { me: (t) => !(t > 27.2 && t < 29.0) && t < 47.75, room: (t) => t < 8.7 || (t > 16.9 && t < 41.3) };

/* ---------- moves ---------- */
/** Words that come into focus one by one. A *marked* word gets a bar drawn behind it. */
function say(t0, t1, text, { x = 0, y, size = 88, align = "center", dark, w = W, step = .09, at: when, parent = mid0 } = {}) {
  const el = add(`<div class="say ${dark ? "dk" : ""}" style="left:${x}px;top:${y}px;width:${w}px;text-align:${align};font-size:${size}px;isolation:isolate">${text.split("|").map((l) => `<div>${l.split(" ").map((q) => `<i${q[0] === "*" ? ' class="k"' : ""}>${q.replaceAll("*", "").replaceAll("_", "&nbsp;")}</i>`).join(" ")}</div>`).join("")}</div>`, parent);
  $$("i", el).forEach((e, i) => { const t = when?.[i] ?? t0 + i * step; set(e, { o: 0, y: size * .42, b: 16, s: 1.12 }); to(e, t, .22, { o: 1 }, "linear"); to(e, t, .6, { y: 0, b: 0, s: 1 }, "expo"); to(e, t1 + i * .02, .24, { o: 0, b: 14, s: .92 }, "in"); if (e.className) TL.hook((n) => e.style.setProperty("--k", Ez.expo(clamp((n - t - .12) / .55)).toFixed(4))); });
  set(el, { o: 1 }); to(el, t1 + .7, .01, { o: 0 }, "linear"); return el;
}
const tag = (a, b, y, words, dark = 1, parent = over.el) => { const e = add(`<div class="tag" style="top:${y}px;color:${dark ? "#7a7592" : "rgba(255,255,255,.78)"}">${words}</div>`, parent); set(e, { o: 0 }); to(e, a, .3, { o: 1 }, "linear"); to(e, b, .2, { o: 0 }, "linear"); };
const agent = (y, sub, extra = "") => { const e = add(`<div class="who" style="top:${y}px"><img src="${av("quality")}"><div><b>Quality agent</b><span>${sub}</span></div>${extra}</div>`, over.el); e.style.left = CX - e.offsetWidth / 2 + "px"; return e; };
const O = { parent: over.el };
const texts = piece("case-evidence", (d) => T(d, "Calls and texts", "section"), { w: 440, h: 2800, z: 1.72, r: 14, ...O, prep: pad }), pics = piece("case-evidence", (d) => T(d, "Photos (4)", "section"), { w: 700, h: 2800, z: 1.4, r: 16, ...O, prep: pad });
const std = (n) => piece(n, (d) => $$("li", d).find((l) => l.textContent.startsWith("At least 3 after")).closest("ul"), { w: 440, h: 3100, z: 1.98, r: 14, ...O }), miss = std("review-missing"), met = std("review-met");
const next = piece("review-missing", (d) => T(d, "What happens next").parentElement, { w: 440, h: 3100, z: 1.98, r: 14, ...O }), file = appWindow(["case-evidence"], 440, 2800, over.el, { fx: 220, fy: 262, z: 2.1, ax: CX, ay: 800 }, { cx: 0, cy: 0, cw: 440, ch: 520 });
function pad(e) { e.style.padding = "14px 16px 16px"; e.style.background = "#fff"; e.style.boxSizing = "content-box"; }

window.FAST = [[4.2, 4.4], [5.1, 5.7], [7.75, 9.6], [14.5, 17.4], [21.5, 22.4], [25.5, 27.6], [28.9, 30], [30.8, 31.4], [31.9, 33], [33.4, 34.2], [40.3, 41.2], [46.95, 47.9]];
window.DURATION = DURATION;
const pictures = async (t) => { // his two layers for this moment, decoded before a picture is taken
  const n = String(Math.min(FRAMES, Math.max(1, Math.floor(t * 60 + 1e-6) + 1))).padStart(5, "0"), draw = async (c, src, on, wipe) => { c.style.visibility = on ? "visible" : "hidden"; if (!on || c.dataset.n === n) return; const i = new Image(); i.src = src; await i.decode(); const g = c.getContext("2d"); if (wipe) g.clearRect(0, 0, W, H); g.drawImage(i, 0, 0); c.dataset.n = n; };
  await Promise.all([draw(win.firstElementChild, `footage/room/${n}.jpg`, seen.room(t)), draw(cut.firstElementChild, `footage/cut/${n}.webp`, seen.me(t), true)]); win.style.visibility = seen.room(t) && seen.me(t) ? "visible" : "hidden"; };
window.seek = async (t) => { TL.render(t); await pictures(t); };
window.ready = Promise.all([document.fonts.load("600 20px Geist"), document.fonts.load("500 20px Geist"), ...loading]).then(() => { scenes(); return Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); }).then(() => window.seek(0));

function scenes() {
/* captions: a few words at a time, the one he is saying marked */
{
  const G = []; let g = []; const W2 = []; for (const [a, b, w] of WORDS) { if (w === "day" && W2.at(-1)?.[2] === "7") { W2.at(-1)[2] = "7-day"; W2.at(-1)[1] = b; } else W2.push([a, b, w]); }
  for (const w of W2) { const len = g.map((x) => x[2]).join(" ").length; if (g.length && (len + w[2].length > 19 || g.length > 3 || /[.,]$/.test(g.at(-1)[2]) || w[0] - g.at(-1)[1] > .3)) { G.push(g); g = []; } g.push(w); } G.push(g);
  for (let i = G.length - 1; i > 0; i--) if (G[i].length === 1 && !/[.]$/.test(G[i - 1].at(-1)[2]) && G[i][0][0] - G[i - 1].at(-1)[1] < .3) { if ([...G[i - 1], ...G[i]].map((x) => x[2]).join(" ").length <= 25) G[i - 1].push(...G.splice(i, 1)[0]); else G[i].unshift(G[i - 1].pop()); } // no word alone
  window.GROUPS = G;
  let shown = -1; hook((t) => { let i = G.findIndex((x, k) => t >= x[0][0] - .06 && t < (G[k + 1]?.[0][0] ?? 47.1) - .06); if (t > 47.05) i = -1; if (i !== shown) { shown = i; cap.innerHTML = i < 0 ? "" : G[i].map((x) => `<i>${x[2]}</i>`).join(" "); } if (i < 0) return; const k = clamp((t - G[i][0][0] + .06) / .16); cap.style.transform = `translateY(${(14 * (1 - Ez.out(k))).toFixed(2)}px)`; cap.style.opacity = k; [...cap.children].forEach((e, j) => e.classList.toggle("on", t >= G[i][j][0] - .04 && t < (G[i][j + 1]?.[0] ?? G[i][j][1] + .1) - .04)); cap.classList.toggle("dk", t > 26.95 && t < 29.2); });
}

/* ---------- 0–4.3 s: the promise, behind him ---------- */
set(me, { ...FULL, ...at1, drop: 0 }); to(me, .01, 4.2, { s: 1.07, x: -36, y: -52 }, "linear");
say(-1, 3.95, "Protect the revenue|you’ve *collected.*", { y: 268, size: 108, step: 0 });

/* ---------- 4.3–7.9 s: who does it ---------- */
to(me, 4.26, .001, at2, "linear"); to(me, 4.27, 3.5, { s: 1.17, x: -84, y: -122 }, "linear");
{
  const q = word("quality"), e = add(`<div class="say" style="left:0;width:${W}px;top:222px;text-align:center;font-size:300px;line-height:1">Quality</div>`, mid0); set(e, { o: 0, y: 420, s: .9 }); to(e, q - .2, .12, { o: 1 }, "linear"); to(e, q - .2, .75, { y: 0, s: 1 }, "expo"); to(e, 7.7, .3, { y: -500 }, "in"); to(e, 8.05, .01, { o: 0 }, "linear");
  const a = agent(1096, "Checks every finished visit", `<span class="ok" style="width:72px;height:72px;font-size:40px;margin:0 0 0 10px;display:grid;color:#fff">${icon("check")}</span>`); set(a, { persp: 1600, o: 0, y: 260, rx: -50, s: .8 }); to(a, 6.0, .1, { o: 1 }, "linear"); to(a, 6.0, .7, { y: 0, rx: 0, s: 1 }, "expo"); pop(a.lastElementChild, word("control"), .5, .1); to(a, 7.75, .3, { y: 500, o: 0 }, "in");
}

/* ---------- 7.9–16.5 s: revenue collected, then charged back ---------- */
set(ink, { ...disc(CX, 1150, 0), o: 1 }); to(ink, 7.8, .85, disc(CX, 1150, 1400), "soft"); to(me, 7.95, .8, { s: 1.04, x: -22, y: 40 }, "expo"); to(me, 8.8, 7.6, { s: 1.07, x: -36, y: 20 }, "linear");
{
  const al = $("#alarm"); set(al, { o: 0 }); const hd = add(`<div class="say" style="left:0;width:${W}px;top:236px;text-align:center"><div style="font-size:40px;letter-spacing:-.035em;font-weight:500">Revenue collected</div><div style="font-size:160px;line-height:1.02">$960</div></div>`, mid0), [lb, no] = hd.children; enter(hd, 8.4, { y: 60 }); to(hd, 16.3, .25, { o: 0, y: -80 }, "in");
  const cb = word("chargebacks"), flips = [cb, cb + .24, cb + .46, cb + .68, cb + .92];
  hook((t) => { if (t < 8 || t > 17) return; const lost = flips.filter((f) => t >= f + .12).length, up = Math.round(clamp((t - 8.6) / 2.2) * 6); no.textContent = "$" + (lost ? 960 - lost * 160 : up * 160); lb.textContent = lost ? "What’s left" : "Revenue collected"; });
  [[64, 500], [730, 500], [64, 662], [730, 662], [64, 824], [730, 824]].forEach(([x, y], i) => {
    const e = add(`<div class="pay" style="left:${x}px;top:${y}px"><div class="a"><b>$160.00</b><span><i class="ok" style="width:34px;height:34px;font-size:19px">${icon("check")}</i>Paid</span></div><div class="z"><b>−$160.00</b><span>Chargeback</span></div></div>`, mid0), [a, z] = e.children, d = i % 2 ? 1 : -1, t = 8.6 + i * .36;
    set(e, { persp: 1500, o: 0, x: d * 380, r: d * 14, s: .8, ry: 0, y: 0 }); to(e, t, .1, { o: 1 }, "linear"); to(e, t, .75, { x: 0, r: d * (i < 2 ? -2 : 2), s: 1 }, "expo"); set(z, { o: 0 }); sweep(a, word("preserve") + i * .05, "139,102,255", .3);
    const f = flips[[0, 3, 2, 1, 4].indexOf(i)]; if (f) { to(e, f, .12, { ry: 90 }, "in"); to(a, f + .12, .001, { o: 0 }, "linear"); to(z, f + .12, .001, { o: 1 }, "linear"); to(e, f + .12, .001, { ry: -90 }, "linear"); to(e, f + .121, .4, { ry: 0 }, "pop"); }
    to(e, 16.3 + i * .02, .35, { y: 700, o: 0, r: d * 30 }, "in"); hook((n) => { if (n > 8 && n < 17) e.style.translate = `0 ${(5 * Math.sin(n * 1.6 + i)).toFixed(2)}px`; });
  });
  to(al, cb, .9, { o: 1 }, "soft"); to(al, 16.35, .4, { o: 0 }, "linear"); tag(8.8, 16.2, 206, "Illustration", 0, mid0);
}

/* ---------- 16.5–21.7 s: nothing was written down ---------- */
to(me, 16.42, .8, { ...LOWER, ...half }, "glide"); to(ink, 16.42, .8, LOWER, "glide"); to(ink, 17.05, .3, { o: 0 }, "linear");
{
  const E = [["12 Elm St", 66], ["45 Oak St", 388], ["8 Cedar Ave", 710]].map(([n, x], i) => { const e = add(`<div class="site" style="left:${x}px;top:258px"><div class="hi">${icon("map-pin")}</div><h4>${n}</h4>${["Photos", "Texts", "Checklist"].map((r) => `<div class="rw">${r}<em>Not saved</em></div>`).join("")}</div>`, over.el), s = word("each") + i * .42; set(e, { persp: 1700, o: 0, y: 140, rx: 30, x: 0, s: 1 }); to(e, 16.75 + i * .1, .12, { o: 1 }, "linear"); to(e, 16.75 + i * .1, .8, { y: 0, rx: 0 }, "expo"); $$("em", e).forEach((m, k) => pop(m, word("lack") + .15 + i * .3 + k * .1, .4, .4)); to(e, s, .18, { y: -18 }, "out"); to(e, s + .18, .4, { y: 0 }, "pop"); to(e, 21.55, .42, { x: 388 - x, s: .5, o: 0 }, "in"); return e; }); void E;
  tag(16.9, 21.5, 204, "Illustration");
}

/* ---------- 21.7–29.3 s: Quality's case file ---------- */
{
  tag(22.0, 33.3, 204, "Example company, sample data");
  at(texts, CX, 552); set(texts.el, { persp: 1800, o: 0, y: 160, rx: 30, s: .85, x: 0 }); to(texts.el, 21.85, .12, { o: 1 }, "linear"); to(texts.el, 21.85, .8, { y: 0, rx: 0, s: 1 }, "expo"); const li = $$("ul", texts.node)[0].children; enter(li[0], 22.15, { y: 40, dur: .6 }); enter(li[1], word("conversation") + .1, { y: 40, dur: .6 });
  const m = mark($("blockquote", li[1]), "dispute the charge", "border-radius:4px;padding:1px 2px;margin:0 -2px;"); hook((t) => { if (t > 21 && t < 27) m.style.background = `rgba(240,166,58,${.42 * clamp((t - word("client")) / .25)})`; });
  to(texts.el, 25.62, .4, { x: -900, r: -8 }, "in"); during(texts.el, 21.8, 26.05);
  at(pics, CX, 556); set(pics.el, { persp: 1800, o: 0, x: 700, ry: -30, y: 0, s: 1 }); to(pics.el, 25.72, .1, { o: 1 }, "linear"); to(pics.el, 25.72, .6, { x: 0, ry: 0 }, "expo"); $$("li", pics.node).forEach((e, i) => pop(e, 25.95 + i * .12, .45, .6)); to(pics.el, 26.85, .45, { y: 260, s: .4, o: 0 }, "in"); during(pics.el, 25.7, 27.35);
  to(me, 26.62, .5, { drop: 1200 }, "in"); to(me, 29.02, .75, { drop: 0 }, "expo");
  const f = file.plane; during(f, 26.98, 29.75); file.cam.go(26.5, .01, { ay: 1500, rx: 26, z: 1.9 }, "linear"); file.cam.go(26.98, .75, { ay: 792, rx: 0, z: 2.1 }, "expo");
  for (const [t, y] of [[27.75, 330], [28.45, 756]]) { file.cam.go(t, .6, { fy: 262 + y }, "inOut"); file.crop(t, .6, { cy: y }, "inOut"); } file.cam.go(29.2, .5, { ay: -900 }, "in");
  const st = add(`<div class="stamp" style="top:1212px"><span class="ok" style="width:76px;height:76px;font-size:42px">${icon("check")}</span>One case file</div>`, over.el); st.style.left = CX - st.offsetWidth / 2 + "px"; set(st, { o: 0, s: 2, r: -12, y: 0 }); const k = word("case"); to(st, k, .08, { o: 1 }, "linear"); to(st, k, .5, { s: 1, r: -3 }, "pop"); to(st, 29.15, .35, { y: 700, o: 0 }, "in");
}

/* ---------- 29.3–33.5 s: what Quality does after a visit ---------- */
{
  const S = [["Checks the visit", 29.6, 30.75], ["Asks for what’s missing", 30.85, 31.95], ["Updates the record", 32.05, 33.35]]; S.forEach(([w, a, b], i) => { const e = add(`<div class="stepb" style="top:262px"><em>${i + 1}</em>${w}</div>`, over.el); enter(e, a, { y: 40, dur: .5 }); to(e, b, .15, { o: 0, y: -30 }, "in"); });
  const Y = 590; for (const p of [miss, met]) at(p, CX, Y); set(miss.el, { persp: 1800, o: 0, y: 200, rx: 30 }); to(miss.el, 29.5, .1, { o: 1 }, "linear"); to(miss.el, 29.5, .7, { y: 0, rx: 0 }, "expo"); during(miss.el, 29.45, 32.55); during(met.el, 32.54, 34); set(met.el, { x: 0, o: 1 }); to(met.el, 33.35, .4, { x: 900 }, "in");
  const row = (p) => $$("li", p.node)[0]; hook((t) => { if (t < 29 || t > 34) return; row(miss).style.background = `rgba(240,166,58,${.2 * clamp((t - 30.1) / .25)})`; row(met).style.background = `rgba(70,197,150,${.2 * clamp((t - 32.55) / .2)})`; });
  at(next, CX, 770); set(next.el, { persp: 1800, o: 0, x: 700, r: 6, y: 0 }); to(next.el, 30.95, .08, { o: 1 }, "linear"); to(next.el, 30.95, .6, { x: 0, r: -2 }, "expo"); to(next.el, 31.95, .35, { x: -900, r: -10 }, "in"); during(next.el, 30.9, 32.4);
  const ph = add(`<img src="photos/shower.svg" style="position:absolute;left:${CX - 130}px;top:${Y - 70}px;width:260px;height:260px;border-radius:32px;box-shadow:0 0 0 8px #fff,0 44px 70px -18px rgba(24,8,90,.6);z-index:25">`, over.el); set(ph, { o: 0, x: 800, y: -260, r: 26, s: 1.3 }); to(ph, 32.0, .06, { o: 1 }, "linear"); to(ph, 32.0, .55, { x: 0, y: 0, r: 3, s: 1 }, "glide"); to(ph, 32.7, .3, { s: .2, y: -90, o: 0 }, "in"); burst(CX, Y - 40, 32.55, { n: 30, far: 420, parent: over.el });
}

/* ---------- 33.5–40.4 s: build it or use it ---------- */
to(me, 33.45, .8, { ...FULL, ...at1 }, "glide"); to(me, 34.3, 6, { s: 1.08, x: -40, y: -56 }, "linear");
{
  const a = agent(1096, "For your cleaning business"); set(a, { persp: 1600, o: 0, y: 260, rx: -50, s: .8 }); const t = word("leveraging"); to(a, t, .1, { o: 1 }, "linear"); to(a, t, .7, { y: 0, rx: 0, s: 1 }, "expo"); to(a, word("building") - .1, .35, { y: 460, o: 0 }, "in");
  say(word("building"), 40.15, "Build it *yourself*", { y: 262, size: 100, at: [word("building"), word("it", 2), word("yourself") - .05] });
  [["Grok", 72, word("grok bot")], ["Claude", 568, word("claude")]].forEach(([n, x, t2], i) => { const e = add(`<div class="toolt" style="left:${x}px;top:408px">${n}</div>`, mid0); set(e, { persp: 1500, o: 0, y: 160, rx: -70, s: .8, x: 0 }); to(e, t2 - .05, .1, { o: 1 }, "linear"); to(e, t2 - .05, .6, { y: 0, rx: 0, s: 1 }, "pop"); to(e, 40.2, .3, { x: i ? 700 : -700 }, "in"); to(e, 40.55, .01, { o: 0 }, "linear"); });
}

/* ---------- 40.4–47.1 s: or start with ours ---------- */
to(ink, 40.0, .01, { ...disc(CX, 1150, 0), o: 1 }, "linear"); to(ink, 40.32, .85, disc(CX, 1150, 1400), "soft"); to(me, 40.72, .7, { s: 1.0, x: 0, y: 122 }, "expo"); to(me, 41.45, 5.4, { s: 1.03, x: -16, y: 106 }, "linear");
{
  const c = word("claim"), tr = word("7") - .05; say(c, tr - .22, "Link|in *bio*", { y: 236, size: 180, at: [word("link"), word("in", 2), word("bio")] }); say(tr, 46.85, "7-day|*free_trial*", { y: 236, size: 176, step: .16 });
  tag(tr + .8, 46.8, 1470, "For new companies. Card required.", 0); $$(".tag", over.el).at(-1).style.cssText += ";font-size:34px;color:#fff;text-shadow:0 2px 12px rgba(8,2,30,.8)";
  const a = agent(1186, "On your team", `<div class="sw"><i></i></div>`), sw = $(".sw", a), kn = sw.firstElementChild, on = word("using"); set(a, { persp: 1600, o: 0, y: 260, rx: -50, s: .8 }); to(a, tr + .7, .1, { o: 1 }, "linear"); to(a, tr + .7, .7, { y: 0, rx: 0, s: 1 }, "expo"); set(kn, { x: 0 }); to(kn, on, .3, { x: 48 }, "pop"); hook((t) => { if (t > 44) sw.style.background = t > on + .1 ? "linear-gradient(140deg,#6fd8ae,#14a067)" : "#d9d6e5"; }); to(a, 46.9, .3, { y: 600, o: 0 }, "in");
  // the card at the end
  to(me, 47.0, .6, { drop: 1500 }, "in"); const L = lockup(over.el), z = 1.7; set(L, { x: CX - WM * z / 2, y: 900, s: z, o: 0 }); to(L, 47.3, .15, { o: 1 }, "linear"); to(L, 47.3, .8, { y: 640 }, "expo"); say(47.65, 60, "*7-day_free_trial*", { y: 900, size: 88, parent: over.el }); say(47.85, 60, "Link in bio", { y: 1030, size: 56, parent: over.el });
}
}
