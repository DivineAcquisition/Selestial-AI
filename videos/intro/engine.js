/* A tiny timeline: every property is a pure function of time, so any frame can be drawn in any order. */
(() => {
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, k) => a + (b - a) * k;
  const E = {
    linear: (k) => k,
    out: (k) => 1 - Math.pow(1 - k, 4),
    expo: (k) => (k >= 1 ? 1 : 1 - Math.pow(2, -10 * k)),
    in: (k) => k * k * k,
    inOut: (k) => (k < 0.5 ? 8 * k ** 4 : 1 - Math.pow(-2 * k + 2, 4) / 2),
    soft: (k) => (k < 0.5 ? 4 * k ** 3 : 1 - Math.pow(-2 * k + 2, 3) / 2),
    // Long-tailed ease used for the big panel moves: quick to leave, slow to land.
    glide: (k) => { const s = k < 0.3 ? 0 : (k - 0.3) / 0.7; return k < 0.3 ? 0.3 * Math.pow(k / 0.3, 2.6) : 0.3 + 0.7 * (1 - Math.pow(1 - s, 3.4)); },
    spring: (k) => (k >= 1 ? 1 : 1 - Math.exp(-6.2 * k) * Math.cos(9.5 * k)),
    pop: (k) => { const c = 1.9; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); },
  };
  const DEFAULTS = { x: 0, y: 0, s: 1, sx: 1, sy: 1, r: 0, rx: 0, ry: 0, z: 0, o: 1, b: 0 };
  const tracks = new Map(); // element -> { prop: { init, segs } }
  const hooks = [];
  const of = (el) => { if (!tracks.has(el)) tracks.set(el, {}); return tracks.get(el); };
  const get = (el) => (typeof el === "string" ? document.querySelector(el) : el);
  function set(sel, props) {
    const el = get(sel); if (!el) throw new Error("No element " + sel);
    const p = of(el);
    for (const [k, v] of Object.entries(props)) p[k] = { init: v, segs: [] };
    return el;
  }
  function valueAt(track, t) {
    let v = track.init;
    for (const s of track.segs) {
      if (t < s.t0) break;
      v = lerp(s.from, s.to, s.ease(clamp((t - s.t0) / s.dur)));
    }
    return v;
  }
  /** Animate from wherever the property is at t0. Calls must be in time order per property. */
  function to(sel, t0, dur, props, ease = "out") {
    const el = get(sel); if (!el) throw new Error("No element " + sel);
    const p = of(el), fn = typeof ease === "function" ? ease : E[ease];
    for (const [k, v] of Object.entries(props)) {
      if (!p[k]) p[k] = { init: DEFAULTS[k] ?? 0, segs: [] };
      if (p[k].segs.length && p[k].segs.at(-1).t0 > t0 + 1e-6) throw new Error(`Out of order: ${k} at ${t0}`);
      p[k].segs.push({ t0, dur: Math.max(dur, 1e-4), from: valueAt(p[k], t0), to: v, ease: fn });
    }
    return el;
  }
  const from = (sel, t0, dur, props, ease) => {
    const el = get(sel), back = {};
    for (const k of Object.keys(props)) back[k] = of(el)[k]?.init ?? DEFAULTS[k] ?? 0;
    set(el, props); return to(el, t0, dur, back, ease);
  };
  const hook = (fn) => hooks.push(fn);
  const val = (sel, k, t) => valueAt(of(get(sel))[k] ?? { init: DEFAULTS[k], segs: [] }, t);
  function render(t) {
    for (const [el, p] of tracks) {
      const g = (k) => (p[k] ? valueAt(p[k], t) : DEFAULTS[k]);
      const o = p.o ? clamp(g("o")) : 1, st = el.style;
      if (o < 0.002) { st.visibility = "hidden"; st.opacity = 0; continue; }
      st.visibility = "inherit"; st.opacity = o;
      let tf = "";
      if (p.persp) tf += `perspective(${g("persp")}px) `;
      if (p.x || p.y || p.z) tf += `translate3d(${g("x").toFixed(3)}px,${g("y").toFixed(3)}px,${g("z").toFixed(3)}px) `;
      if (p.rx) tf += `rotateX(${g("rx")}deg) `;
      if (p.ry) tf += `rotateY(${g("ry")}deg) `;
      if (p.r) tf += `rotate(${g("r").toFixed(4)}deg) `;
      if (p.s) tf += `scale(${g("s").toFixed(5)}) `;
      if (p.sx || p.sy) tf += `scale(${g("sx")},${g("sy")})`;
      if (tf) st.transform = tf;
      if (p.b) { const b = g("b"); st.filter = b > 0.05 ? `blur(${b.toFixed(2)}px)` : "none"; }
      for (const k of ["w", "h", "l", "t", "rad"]) if (p[k]) st[{ w: "width", h: "height", l: "left", t: "top", rad: "borderRadius" }[k]] = g(k).toFixed(3) + "px";
    }
    for (const fn of hooks) fn(t);
  }
  window.TL = { set, to, from, hook, val, render, E, clamp, lerp };
})();
