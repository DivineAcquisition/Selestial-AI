/* What the reels with the owner to camera share (after ../vsl/stage.js and ../recruiter/parts.js): his two layers, the words he says, and
   the captions. A film sets REEL first: { frames, me(t), room(t): when each layer is drawn, dark(t): captions on paper, said: when he is done }. */
const CX = W / 2;
const paper = add(`<canvas style="left:0;top:0;width:${W}px;height:${H + 8}px"></canvas>`); grain(paper, 4);
const win = add(`<div id="win"><canvas width="${W}" height="${H}"></canvas><div id="shade"></div></div>`);
const ink = add(`<div id="ink"><canvas id="hue" style="width:${W}px;height:${H}px"></canvas><div id="alarm" style="width:${W}px;height:${H}px"></div><div id="dust" class="abs" style="left:0;top:0;width:${W}px;height:${H}px"></div><canvas id="grain" style="width:${W}px;height:${H + 8}px"></canvas></div>`);
const mid0 = add(`<div class="layer"></div>`), cut = add(`<div id="cut"><canvas width="${W}" height="${H}"></canvas></div>`); over.el = add(`<div class="layer" style="z-index:20"></div>`); const cap = add(`<div id="cap"></div>`);
grain($("#grain"));
const word = (w, n = 0) => WORDS.filter((x) => x[2].toLowerCase().replace(/[.,]/g, "") === w)[n][0]; // when he says it

/* ---------- him ---------- */
const box = (l, t, w, h, rad = 0) => ({ l, t, w, h, rad }), FULL = box(0, 0, W, H), LOWER = box(74, 985, 932, 640, 60), me = document.createElement("i"), disc = (x, y, r) => box(x - r, y - r, 2 * r, 2 * r, r);
set(me, { ...FULL, s: 1, x: 0, y: 0, drop: 0 }); const at1 = { s: 1.02, x: -11, y: -10 }, at2 = { s: 1.13, x: -64, y: -92 }, half = { s: .9, x: 72, y: 372 };
hook((t) => { const g = (k) => val(me, k, t), d = g("drop"), [rc, cc] = [win.firstElementChild, cut.firstElementChild]; const l = g("l"), y = g("t") + d; Object.assign(win.style, { left: l + "px", top: y + "px", width: g("w") + "px", height: g("h") + "px", borderRadius: g("rad") + "px" });
  rc.style.transform = `translate(${g("x") - l}px,${g("y") - g("t")}px) scale(${g("s")})`; cc.style.transform = `translate(${g("x")}px,${g("y") + d}px) scale(${g("s")})`;
  cut.style.clipPath = `inset(-10px ${W - l - g("w")}px ${Math.max(0, H - y - g("h"))}px ${l}px round 0 0 ${g("rad")}px ${g("rad")}px)`; });
hook((t) => { const l = val(ink, "l", t), y = val(ink, "t", t); for (const c of ink.children) c.style.translate = `${-l}px ${-y}px`; });
/* ---------- moves ---------- */
/** Words that come into focus one by one. A *marked* word gets a bar drawn behind it. */
function say(t0, t1, text, { x = 0, y, size = 88, align = "center", dark, w = W, step = .09, at: when, parent = mid0 } = {}) {
  const el = add(`<div class="say ${dark ? "dk" : ""}" style="left:${x}px;top:${y}px;width:${w}px;text-align:${align};font-size:${size}px;isolation:isolate">${text.split("|").map((l) => `<div>${l.split(" ").map((q) => `<i${q[0] === "*" ? ' class="k"' : ""}>${q.replaceAll("*", "").replaceAll("_", "&nbsp;")}</i>`).join(" ")}</div>`).join("")}</div>`, parent);
  $$("i", el).forEach((e, i) => { const t = when?.[i] ?? t0 + i * step; set(e, { o: 0, y: size * .42, b: 16, s: 1.12 }); to(e, t, .22, { o: 1 }, "linear"); to(e, t, .6, { y: 0, b: 0, s: 1 }, "expo"); to(e, t1 + i * .02, .24, { o: 0, b: 14, s: .92 }, "in"); if (e.className) TL.hook((n) => e.style.setProperty("--k", Ez.expo(clamp((n - t - .12) / .55)).toFixed(4))); });
  set(el, { o: 1 }); to(el, t1 + .7, .01, { o: 0 }, "linear"); return el;
}
const tag = (a, b, y, words, dark = 1, parent = over.el) => { const e = add(`<div class="tag" style="top:${y}px;color:${dark ? "#7a7592" : "rgba(255,255,255,.78)"}">${words}</div>`, parent); set(e, { o: 0 }); to(e, a, .3, { o: 1 }, "linear"); to(e, b, .2, { o: 0 }, "linear"); };
const pictures = async (t) => { // his two layers for this moment, decoded before a picture is taken
  const n = String(Math.min(REEL.frames, Math.max(1, Math.floor(t * 60 + 1e-6) + 1))).padStart(5, "0"), draw = async (c, src, on, wipe) => { c.style.visibility = on ? "visible" : "hidden"; if (!on || c.dataset.n === n) return; const i = new Image(); i.src = src; await i.decode(); const g = c.getContext("2d"); if (wipe) g.clearRect(0, 0, W, H); g.drawImage(i, 0, 0); c.dataset.n = n; };
  await Promise.all([draw(win.firstElementChild, `footage/room/${n}.jpg`, REEL.room(t)), draw(cut.firstElementChild, `footage/cut/${n}.webp`, REEL.me(t), true)]); win.style.visibility = REEL.room(t) && REEL.me(t) ? "visible" : "hidden"; };
window.seek = async (t) => { TL.render(t); await pictures(t); };
/** Captions: a few words at a time, the one he is saying marked. Call it in scenes(). */
function captions() {
  const G = []; let g = []; const W2 = []; for (const [a, b, w] of WORDS) { if (w === "day" && W2.at(-1)?.[2] === "7") { W2.at(-1)[2] = "7-day"; W2.at(-1)[1] = b; } else W2.push([a, b, w]); }
  for (const w of W2) { const len = g.map((x) => x[2]).join(" ").length; if (g.length && (len + w[2].length > 19 || g.length > 3 || /[.,]$/.test(g.at(-1)[2]) || w[0] - g.at(-1)[1] > .3)) { G.push(g); g = []; } g.push(w); } G.push(g);
  for (let i = G.length - 1; i > 0; i--) if (G[i].length === 1 && !/[.]$/.test(G[i - 1].at(-1)[2]) && G[i][0][0] - G[i - 1].at(-1)[1] < .3) { if ([...G[i - 1], ...G[i]].map((x) => x[2]).join(" ").length <= 25) G[i - 1].push(...G.splice(i, 1)[0]); else G[i].unshift(G[i - 1].pop()); } // no word alone
  window.GROUPS = G;
  let shown = -1; hook((t) => { let i = G.findIndex((x, k) => t >= x[0][0] - .06 && t < (G[k + 1]?.[0][0] ?? REEL.said + .05) - .06); if (t > REEL.said) i = -1; if (i !== shown) { shown = i; cap.innerHTML = i < 0 ? "" : G[i].map((x) => `<i>${x[2]}</i>`).join(" "); } if (i < 0) return; const k = clamp((t - G[i][0][0] + .06) / .16); cap.style.transform = `translateY(${(14 * (1 - Ez.out(k))).toFixed(2)}px)`; cap.style.opacity = k; [...cap.children].forEach((e, j) => e.classList.toggle("on", t >= G[i][j][0] - .04 && t < (G[i][j + 1]?.[0] ?? G[i][j][1] + .1) - .04)); cap.classList.toggle("dk", REEL.dark(t)); });
}
