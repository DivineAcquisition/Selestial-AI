/* Draws a lesson. Every frame is a pure function of time: seek(t) gives the same picture in any order. */
(() => {
  const L = window.LESSON, n = new URLSearchParams(location.search).get("n") ?? "01", $ = (s) => document.querySelector(s), K = 1720 / 1440;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), mix = (a, b, k) => a + (b - a) * k;
  const soft = (k) => (k < .5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2), out = (k) => 1 - (1 - k) ** 4, pop = (k) => 1 + 2.7 * (k - 1) ** 3 + 1.7 * (k - 1) ** 2;
  const cx = $("#shot").getContext("2d"); cx.imageSmoothingQuality = "high";
  // Pictures are large, so only a few are kept decoded.
  const kept = new Map(), load = (i) => {
    if (kept.has(i)) { const p = kept.get(i); kept.delete(i); kept.set(i, p); return p; }
    const p = new Promise((ok, no) => { const im = new Image(); im.onload = () => im.decode().then(() => ok(im), no); im.onerror = () => no(new Error("No picture " + L.shots[i].file)); im.src = `build/${n}/footage/${L.shots[i].file}`; });
    kept.set(i, p); if (kept.size > 8) kept.delete(kept.keys().next().value); return p;
  };
  const at = (list, t) => { let a = 0, b = list.length; while (a < b) { const m = (a + b) >> 1; list[m].t <= t ? (a = m + 1) : (b = m); } return a - 1; };
  // The camera: where the last move left it, eased into where this one goes. Zoom moves in ratios, so it feels even.
  const looks = []; { for (const l of L.looks) { const from = camera(l.t); looks.push({ ...l, from }); } }
  function edge(c) { const w = 720 / c.z, h = 405 / c.z; return { x: clamp(c.x, w, 1440 - w), y: clamp(c.y, h, 810 - h), z: c.z }; }
  function camera(t) { let c = { x: 720, y: 405, z: 1 }; for (const l of looks) { if (l.t > t) break; const k = soft(clamp((t - l.t) / l.d)); c = { x: mix(l.from.x, l.x, k), y: mix(l.from.y, l.y, k), z: l.from.z * (l.z / l.from.z) ** k }; c = edge(c); } return c; }
  const moves = []; { let p = { x: 760, y: 640 }; for (const m of L.moves) { moves.push({ ...m, from: p }); p = m; } }
  function pointer(t) { const i = at(moves, t); if (i < 0) return { x: 760, y: 640, o: 0 }; const m = moves[i], k = soft(clamp((t - m.t) / m.d)), bend = Math.sin(Math.PI * k) * Math.min(26, Math.hypot(m.x - m.from.x, m.y - m.from.y) * .06); return { x: mix(m.from.x, m.x, k) + bend * .5, y: mix(m.from.y, m.y, k) - bend }; }
  // While words are being typed, the pointer is not over them.
  const typed = (t) => { let a = 0, b = L.keys.length; while (a < b) { const m = (a + b) >> 1; L.keys[m] <= t ? (a = m + 1) : (b = m); } const k = L.keys[a - 1], m = moves[at(moves, t)]; return k !== undefined && m && k > m.t; };
  const over = $("#over"), make = (cls, text) => { const e = document.createElement("div"); e.className = cls; if (text) e.textContent = text; over.append(e); return e; };
  const rings = L.rings.map((r) => ({ ...r, el: make("ring" + (r.dim ? " dim" : "")), note: r.label ? make("note", r.label) : null })), rips = L.clicks.map((c) => ({ ...c, el: make("rip") }));
  const bar = $("#bar"); for (const _ of L.steps) bar.append(document.createElement("i"));
  // Cards. data-at is when a part arrives: seconds, or a sentence and seconds ("s1+.4").
  const cards = L.cards.map((c) => {
    const el = document.createElement("div"); el.innerHTML = L.html[c.id]; $("#cards").append(el);
    const parts = [...el.querySelectorAll("[data-at]")].map((e) => { const m = /^(?:s(\d+))?([+-]?[\d.]+)?$/.exec(e.dataset.at); const s = (m[1] ? c.s[m[1]] : .35) + Number(m[2] ?? 0); let node = e; if (e.dataset.fx === "line") { const w = document.createElement("span"); w.className = "ln"; e.replaceWith(w); w.append(e); } return { e: node, s, fx: e.dataset.fx ?? "up" }; });
    return { ...c, el, parts, night: !!el.querySelector(".night") };
  });
  // Stars over the night cards: the films' four-pointed ones, each on its own slow pulse.
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const stars = Array.from({ length: 64 }, (_, i) => { const e = document.createElement("i"), r = i < 14 ? 7 + rnd() * 8 : 1.4 + rnd() * 2; e.className = i < 14 ? "star" : "dot"; e.style.cssText = `left:${rnd() * 1920}px;top:${rnd() * 1080}px;width:${r * 2}px;height:${r * 2}px`; $("#stars").append(e); return { e, a: .25 + rnd() * .6, w: .5 + rnd() * 1.1, p: rnd() * 6.3 }; });
  const IN = .55, OUT = .45; let sky = "";
  // What this frame looks like, in short. Two frames with the same words are the same picture, so render.mjs draws it once.
  window.look = (t) => { if (cards.some((c) => t >= c.t - .01 && t < c.t1 + .01)) return ""; const i = at(L.shots, t), s = L.shots[i]; return [i, s?.fade ? clamp((t - s.t) / s.fade) : 1, ...Object.values(camera(t)), ...[...document.querySelectorAll("#over > *, #cursor, #step, #step span, #bar i")].map((e) => (e.style.visibility === "hidden" || e.style.opacity === "0" ? "" : e.textContent + e.style.cssText))].join("|"); };
  window.DURATION = L.duration; window.kept = kept;
  window.seek = async (t) => {
    const card = cards.find((c) => t >= c.t && t < c.t1), last = card === cards.at(-1), first = card === cards[0];
    // How much of the frame the card owns: it opens over the app, and hands back to it.
    let k = 0; if (card) k = Math.min(first ? 1 : soft(clamp((t - card.t) / IN)), last ? 1 : 1 - soft(clamp((t - (card.t1 - OUT)) / OUT)));
    const night = card?.night ? k : 0, key = card ? t.toFixed(4) : "still";
    if (sky !== key) { Sky.draw(card ? t + 20 : 24, { day: night > 0 && night < 1 ? 2300 * (1 - night) ** 1.6 + .01 : night >= 1 ? 0 : 5000, glow: 0, hue: 0, cx: 960, cy: 540 }); sky = key; }
    const app = $("#app"); app.style.visibility = k >= 1 ? "hidden" : "visible"; app.style.opacity = 1 - k; app.style.transform = `scale(${1 - .05 * k})`; app.style.transformOrigin = "50% 55%";
    $("#stars").style.opacity = night; if (night > 0) for (const x of stars) x.e.style.opacity = x.a * (.55 + .45 * Math.sin(t * x.w + x.p));
    for (const c of cards) {
      c.el.style.visibility = c === card ? "visible" : "hidden"; if (c !== card) continue;
      const u = t - c.t, leave = last ? 1 : 1 - clamp((t - (c.t1 - OUT)) / (OUT * .7)); c.el.style.opacity = leave;
      for (const p of c.parts) { const q = clamp((u - p.s) / (p.fx === "line" ? .8 : .6)), v = out(q); if (p.fx === "line") p.e.style.transform = `translateY(${(1 - v) * 112}%)`; else { p.e.style.opacity = clamp(q * 2.4); p.e.style.transform = `translateY(${(1 - v) * 34}px) scale(${mix(.97, 1, v)})`; } }
    }
    $("#veil").style.cssText = last && t > L.duration - .5 ? `position:absolute;inset:0;background:#070418;opacity:${clamp((t - L.duration + .5) / .45)}` : "display:none";
    if (k >= 1) return;
    // The screen, seen by the camera.
    const i = Math.max(0, at(L.shots, t)), s = L.shots[i], cam = camera(t), im = await load(i), w = 2880 / cam.z, h = 1620 / cam.z, sx = cam.x * 2 - w / 2, sy = cam.y * 2 - h / 2;
    cx.globalAlpha = 1; cx.clearRect(0, 0, 1720, 968); const f = s.fade ? clamp((t - s.t) / s.fade) : 1;
    if (f < 1 && i > 0) { cx.drawImage(await load(i - 1), sx, sy, w, h, 0, 0, 1720, 968); cx.globalAlpha = f; }
    cx.drawImage(im, sx, sy, w, h, 0, 0, 1720, 968); if (L.shots[i + 1]) load(i + 1);
    const X = (x) => ((x - cam.x) * cam.z + 720) * K, Y = (y) => ((y - cam.y) * cam.z + 405) * K, Z = cam.z * K;
    for (const r of rings) {
      const o = Math.min(clamp((t - r.t) / .28), clamp((r.t1 - t) / .22)), on = t > r.t && t < r.t1; r.el.style.visibility = on ? "visible" : "hidden"; if (r.note) r.note.style.visibility = r.el.style.visibility; if (!on) continue;
      const g = (1 - out(clamp((t - r.t) / .5))) * 26; r.el.style.cssText = `visibility:visible;opacity:${o};left:${X(r.x) - g}px;top:${Y(r.y) - g}px;width:${r.w * Z + 2 * g}px;height:${r.h * Z + 2 * g}px;border-radius:${r.radius * Z}px`;
      if (r.note) { const q = clamp((t - r.t - .15) / .4), v = pop(q), nw = r.note.offsetWidth; let nx = X(r.x) + (r.side === "right" ? r.w * Z + 26 : 0), ny = r.side === "right" ? Y(r.y) + (r.h * Z) / 2 - 28 : r.side === "top" ? Y(r.y) - 80 : Y(r.y + r.h) + 24; nx = Math.min(nx, 1720 - nw - 30); r.note.style.cssText = `visibility:visible;opacity:${Math.min(clamp(q * 2.5), o)};left:${nx}px;top:${ny}px;transform:scale(${mix(.8, 1, v)});transform-origin:${r.side === "right" ? "0 50%" : "20% 0"}`; }
    }
    for (const r of rips) { const u = (t - r.t) / .55, on = u >= 0 && u < 1; r.el.style.visibility = on ? "visible" : "hidden"; if (on) r.el.style.cssText = `visibility:visible;opacity:${(1 - u) ** 1.4};transform:translate(${X(r.x)}px,${Y(r.y)}px) scale(${mix(.18, 1, out(u))})`; }
    const p = pointer(t), c = L.clicks.reduce((v, r) => Math.max(v, t >= r.t - .1 && t < r.t + .16 ? 1 - Math.abs(t - r.t - .02) / .14 : 0), 0);
    const since = moves.length ? t - (moves[Math.max(0, at(moves, t))].t) : 99, soon = moves[at(moves, t) + 1]; // it rests out of the way of reading
    const show = at(moves, t) < 0 ? (soon && soon.t - t < .3 ? 1 - (soon.t - t) / .3 : 0) : Math.max(1 - clamp((since - 2.4) / .5), soon ? clamp(1 - (soon.t - t) / .3) : 0) * (typed(t) ? 0 : 1);
    $("#cursor").style.cssText = `opacity:${show};transform:translate(${X(p.x) - 6}px,${Y(p.y) - 4}px) scale(${(1 - .16 * c) * 1.12});transform-origin:6px 4px`;
    // The step line above the window.
    const q = at(L.steps, t), st = L.steps[q]; if (st) {
      const u = clamp((t - st.t) / .5); $("#step b").textContent = st.n; $("#step span").textContent = st.label; $("#step").style.opacity = u; $("#step").style.transform = `translateX(${(1 - out(u)) * -26}px)`;
      const end = L.steps[q + 1]?.t ?? L.cards.at(-1).t; [...bar.children].forEach((e, j) => e.style.setProperty("--k", j < q ? 1 : j > q ? 0 : Math.floor(clamp((t - st.t) / (end - st.t)) * 44) / 44));
    }
  };
  window.ready = document.fonts.load("600 20px Inter").then(() => Promise.all([...document.images].map((im) => im.decode().catch(() => {}))));
  if (location.hash === "#play") { const s0 = performance.now(); (async function go() { await seek(((performance.now() - s0) / 1000) % L.duration); requestAnimationFrame(go); })(); }
})();
