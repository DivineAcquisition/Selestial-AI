/*
 * A tiny deterministic animation engine. Every frame is a pure function of time: seek(t) sets every property from its
 * keyframes, so a frame renders the same on any machine, in any order, on any number of workers.
 *
 *   tw(target, at, dur, { y: [40, 0], o: [0, 1] }, ease, { stagger })
 *
 * Properties: x y z (px), yp (own height, %), s sx sy (scale), r rx ry (degrees), o (opacity), b (blur px),
 * and any CSS custom property ("--p"). A single value instead of a pair continues from the previous keyframe.
 */
(() => {
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, p) => a + (b - a) * p;
  const spring = (zeta, omega) => (p) => {
    if (p >= 1) return 1;
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    const raw = (q) => 1 - Math.exp(-zeta * omega * q) * (Math.cos(wd * q) + ((zeta * omega) / wd) * Math.sin(wd * q));
    return raw(p) + (1 - raw(1)) * p;
  };
  const E = {
    lin: (p) => p,
    in2: (p) => p * p,
    in4: (p) => p ** 4,
    out3: (p) => 1 - (1 - p) ** 3,
    out5: (p) => 1 - (1 - p) ** 5,
    expo: (p) => (p >= 1 ? 1 : 1 - 2 ** (-10 * p)),
    io: (p) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2),
    io5: (p) => (p < 0.5 ? 16 * p ** 5 : 1 - (-2 * p + 2) ** 5 / 2),
    spring: spring(0.62, 11),
    pop: spring(0.48, 13),
    soft: spring(0.85, 9),
  };

  const tracks = new Map();
  const updaters = [];
  const cues = [];
  const REST = { x: 0, y: 0, z: 0, yp: 0, s: 1, sx: 1, sy: 1, r: 0, rx: 0, ry: 0, o: 1, b: 0 };
  const all = (t) => (typeof t === "string" ? [...document.querySelectorAll(t)] : t instanceof Element ? [t] : [...t]);

  function tw(target, at, dur, props, ease = "out5", { stagger = 0 } = {}) {
    const els = all(target);
    if (!els.length) throw new Error(`No element for ${target}`);
    els.forEach((el, i) => {
      if (!tracks.has(el)) tracks.set(el, {});
      const own = tracks.get(el);
      for (const [key, value] of Object.entries(props)) {
        const pair = Array.isArray(value) ? value : [null, value];
        (own[key] ??= []).push({ at: at + i * stagger, dur: Math.max(dur, 1e-4), from: pair[0], to: pair[1], ease: E[ease] ?? ease });
      }
    });
  }

  function ready() {
    for (const own of tracks.values())
      for (const [key, segs] of Object.entries(own)) {
        segs.sort((a, b) => a.at - b.at);
        segs.forEach((seg, i) => {
          if (seg.from === null) seg.from = i ? segs[i - 1].to : (REST[key] ?? 0);
        });
      }
  }

  function valueAt(segs, t) {
    let seg = segs[0];
    for (const next of segs) if (next.at <= t) seg = next;
    return lerp(seg.from, seg.to, seg.ease(clamp((t - seg.at) / seg.dur)));
  }

  function seek(t) {
    for (const [el, own] of tracks) {
      const v = {};
      for (const key in own) v[key] = valueAt(own[key], t);
      const has = (...keys) => keys.some((k) => k in v);
      const g = (k) => v[k] ?? REST[k];
      if (has("x", "y", "z", "yp", "s", "sx", "sy", "r", "rx", "ry")) {
        // Each layer has its own perspective: in a shared 3D space, a tilted card sinks through the ones beside it.
        const depth = g("z") || g("rx") || g("ry") ? `perspective(1900px) translateZ(${g("z")}px) ` : "";
        el.style.transform = `translate(${g("x")}px,${g("y")}px) translateY(${g("yp")}%) ${depth}rotateX(${g("rx")}deg) rotateY(${g("ry")}deg) rotate(${g("r")}deg) scale(${g("s") * g("sx")},${g("s") * g("sy")})`;
      }
      if ("o" in v) {
        el.style.opacity = clamp(v.o);
        el.style.visibility = v.o <= 0.002 ? "hidden" : "visible";
      }
      if ("b" in v) el.style.filter = v.b > 0.05 ? `blur(${v.b}px)` : "none";
      for (const key in v) if (key.startsWith("--")) el.style.setProperty(key, v[key]);
    }
    for (const fn of updaters) fn(t);
  }

  /** A sound the score must place at this moment (score.py reads the list the renderer writes). */
  const cue = (name, at, data = {}) => cues.push({ name, at: +at.toFixed(4), ...data });

  /** Wrap each word of a line so it can rise out of a mask. */
  function splitWords(root = document) {
    for (const el of root.querySelectorAll("[data-split]")) {
      const wrap = (node) => {
        for (const child of [...node.childNodes]) {
          if (child.nodeType === 3) {
            const frag = document.createDocumentFragment();
            for (const part of child.textContent.split(/(\s+)/)) {
              if (!part) continue;
              if (/^\s+$/.test(part)) frag.append(" ");
              else {
                const outer = document.createElement("span");
                outer.className = "wd";
                const inner = document.createElement("i");
                inner.textContent = part;
                outer.append(inner);
                frag.append(outer);
              }
            }
            child.replaceWith(frag);
          } else if (child.nodeType === 1 && child.tagName !== "BR") wrap(child);
        }
      };
      wrap(el);
    }
  }
  const say = (sel, at, { stagger = 0.055, dur = 0.9 } = {}) => tw(`${sel} .wd i`, at, dur, { yp: [135, 0], r: [5, 0] }, "expo", { stagger });
  const unsay = (sel, at, { stagger = 0.025, dur = 0.42 } = {}) => tw(`${sel} .wd i`, at, dur, { yp: -140 }, "in4", { stagger });

  /** A seeded random stream: the same sky every time. */
  const rng = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let v = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    v = (v + Math.imul(v ^ (v >>> 7), 61 | v)) ^ v;
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };

  window.FX = { tw, seek, ready, cue, cues, updaters, splitWords, say, unsay, rng, E, clamp, lerp, all };
})();
