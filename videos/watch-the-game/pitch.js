/* The match: a kids' football pitch in the film's violets, drawn to a canvas in true perspective. drawPitch(ctx, state) paints one
   moment from its state alone. Units are roughly metres: x runs across the pitch, z towards the goal (on z = 0), y is up. */
(() => {
  const { clamp, lerp } = TL, HAZE = [200, 184, 255], TAU = Math.PI * 2;
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  const css = (c, a = 1) => `rgba(${c.map((v) => Math.round(v)).join()},${a})`;
  const rand = (a, b = 0) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
  const HALF = 10.5, GOAL = { w: 2.6, h: 2.15, d: 1.5 }; // half the pitch's width; half the goal's width, its height and depth

  /* ---- looks */
  const SKIN = ["#f2c4a0", "#c98a5e", "#8d5a3b", "#e3a982", "#6f452d"].map(rgb), HAIR = ["#2a1a3e", "#5b3320", "#c96f3a", "#3a2350", "#8a5a34"].map(rgb);
  const TOPS = ["#ffffff", "#f0b64a", "#46c596", "#6296f3", "#e9e0ff", "#ff9d7a", "#b9a1ff"].map(rgb);
  const HOME = { shirt: rgb("#ffffff"), dark: rgb("#d3c5fb"), shorts: rgb("#2f1a78"), sock: rgb("#ffffff") }, AWAY = { shirt: rgb("#33198f"), dark: rgb("#23105f"), shorts: rgb("#c9b8ff"), sock: rgb("#33198f") };
  window.KIT = { home: HOME, away: AWAY, keeper: { sad: true, shirt: rgb("#f0b64a"), dark: rgb("#d99a2a"), shorts: rgb("#2f1a78"), sock: rgb("#f0b64a") } };
  const crowd = []; // parents on both touchlines and behind the corners
  for (const m of [-1, 1]) for (let i = 0; i < 24; i++) { const r = (n) => rand(i + (m > 0 ? 60 : 0), n); if (r(1) < .16) continue; crowd.push({ x: m * (HALF + 1.6 + 1.3 * r(2)), z: -44 + i * 1.9 + .6 * r(3), a: -m * Math.PI / 2 + .5 * (r(4) - .5), size: 1.22 + .16 * r(5), skin: SKIN[Math.floor(r(6) * 5)], hair: HAIR[Math.floor(r(7) * 5)], long: r(8) > .55, top: TOPS[Math.floor(r(9) * 7)], ph: r(10) * TAU, keen: .5 + r(11) }); }

  for (const m of [-1, 1]) for (let i = 0; i < 5; i++) { const r = (n) => rand(i + (m > 0 ? 160 : 140), n); crowd.push({ x: m * (4.3 + i * 1.45 + .5 * r(2)), z: 2.6 + 1.5 * r(3), a: Math.PI + .3 * m, size: 1.22 + .16 * r(5), skin: SKIN[Math.floor(r(6) * 5)], hair: HAIR[Math.floor(r(7) * 5)], long: r(8) > .5, top: TOPS[Math.floor(r(9) * 7)], ph: r(10) * TAU, keen: .6 + r(11) }); }

  window.drawPitch = (c, o) => {
    const { t, W, H } = o, cam = o.cam, F = o.f, CY = o.cy;
    const sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw), sp = Math.sin(cam.pitch), cp = Math.cos(cam.pitch), sr = Math.sin(cam.roll ?? 0), cr = Math.cos(cam.roll ?? 0), NEAR = .35;
    const view = (x, y, z) => { const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z, a = dx * cy - dz * sy, b = dx * sy + dz * cy; return [a, dy * cp + b * sp, b * cp - dy * sp]; };
    const proj = ([a, b, d]) => { const u = (F * a) / d, v = -(F * b) / d; return [W / 2 + u * cr - v * sr, CY + u * sr + v * cr]; };
    const P = (p) => proj(view(...p));
    const clip = (Q) => { const out = []; for (let i = 0; i < Q.length; i++) { const a = Q[i], b = Q[(i + 1) % Q.length], ia = a[2] > NEAR, ib = b[2] > NEAR; if (ia) out.push(a); if (ia !== ib) { const k = (NEAR - a[2]) / (b[2] - a[2]); out.push([0, 1, 2].map((n) => lerp(a[n], b[n], k))); } } return out; };
    const poly = (pts, fill) => { const q = clip(pts.map((p) => view(...p))); if (q.length < 3) return; c.beginPath(); q.forEach((v, i) => { const [x, y] = proj(v); if (i) c.lineTo(x, y); else c.moveTo(x, y); }); c.closePath(); c.fillStyle = fill; c.fill(); };
    const fog = (d) => clamp((d - 26) / 74) ** .9 * .8, horizon = CY - F * Math.tan(cam.pitch);
    c.clearRect(0, 0, W, H);

    /* ---- sky glow, the town behind the pitch, the ground */
    let g = c.createLinearGradient(0, horizon - 460, 0, horizon + 4); g.addColorStop(0, css(HAZE, 0)); g.addColorStop(1, css(HAZE, .95)); c.fillStyle = g; c.fillRect(-60, 0, W + 120, horizon + 4);
    g = c.createLinearGradient(0, horizon - 6, 0, H); g.addColorStop(0, css(HAZE)); g.addColorStop(.12, "#a58cf4"); g.addColorStop(1, "#8a6cec"); c.fillStyle = g; c.fillRect(-60, horizon - 6, W + 120, H - horizon + 6);
    for (let i = -15; i <= 15; i++) { // houses, then a line of trees in front
      const r = (n) => rand(i + 90, n), x = i * 9.5 + 3 * r(1), z = 34 + 9 * r(2), d = view(x, 0, z)[2], k = fog(d) * .8 + .12, w = 3.6 + 1.3 * r(3), h = 3.6 + 1.6 * Math.round(r(4)), top = h + 2.6 + r(5);
      if (d < 4) continue;
      poly([[x - w, 0, z], [x + w, 0, z], [x + w, h, z], [x - w, h, z]], css(mix(rgb(["#ffffff", "#f1ebff", "#e4daff"][i & 1 ? 0 : 1 + (r(6) > .5)]), HAZE, k)));
      poly([[x - w - .5, h - .25, z - .1], [x + w + .5, h - .25, z - .1], [x + w * .62, top, z], [x - w * .62, top, z]], css(mix(rgb(["#6a3df0", "#5429cf", "#8b66ff", "#4722b8"][Math.floor(r(7) * 4)]), HAZE, k)));
      for (const q of [-.55, .55]) poly([[x + q * w - .65, 1.1, z - .15], [x + q * w + .65, 1.1, z - .15], [x + q * w + .65, 2.6, z - .15], [x + q * w - .65, 2.6, z - .15]], r(8 + q) > .45 ? css(mix(rgb("#ffd98a"), HAZE, k * .5)) : css(mix(rgb("#7a5be6"), HAZE, k)));
    }
    const blob = (x, y, r, col) => { c.fillStyle = col; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); };
    const tree = (x, z, h, n) => { const v = view(x, 0, z); if (v[2] < 1) return; const [px, py] = proj(v), u = F / v[2], k = fog(v[2]) * .9, R = h * .4 * u, [, ty] = P([x, h, z]), leaf = rgb(["#8f74f0", "#7a5be6", "#a48df5"][n % 3]); c.fillStyle = css(mix(rgb("#5a36cc"), HAZE, k)); c.fillRect(px - .16 * u, ty + R, .32 * u, py - ty - R); const b = (dx, dy, q, l) => blob(px + dx * R, ty + R + dy * R, R * q, css(mix(mix(leaf, [255, 255, 255], l), HAZE, k))); b(0, 0, 1, 0); b(.2, -.2, .72, .16); b(.33, -.36, .36, .36); };
    for (let i = -14; i <= 14; i++) if (rand(i, 3) > .2) tree(i * 5.3 + 2 * rand(i, 4), 17 + 7 * rand(i, 5), 4 + 2.4 * rand(i, 6), i + 40);

    /* ---- turf in mown stripes, and the markings */
    const flat = (x0, z0, x1, z1, fill) => poly([[x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]], fill);
    for (let i = -16; i < 1; i++) { const z = i * 3.6, far = view(0, 0, z + 1.8)[2]; if (far < -8) continue; const a = rgb(i & 1 ? "#6238d8" : "#7046e6"); for (let n = 0; n < 2; n++) flat(-HALF - 1.2, z + n * 1.8, HALF + 1.2, z + n * 1.8 + 1.83, css(mix(a, HAZE, fog(Math.max(0, view(0, 0, z + n * 1.8 + .9)[2])) * .75))); }
    const chalk = (d) => css(mix([255, 255, 255], HAZE, fog(d) * .7), .92), L = .07;
    const runZ = (x, z0, z1) => { for (let z = z0; z < z1; z += 2.5) flat(x - L, z, x + L, Math.min(z1, z + 2.5), chalk(Math.max(0, view(x, 0, z)[2]))); }, runX = (z, x0, x1) => flat(x0, z - L, x1, z + L, chalk(Math.max(0, view(0, 0, z)[2])));
    runZ(-HALF, -56, 0); runZ(HALF, -56, 0); runX(0, -HALF, HALF); runX(-9, -7, 7); runZ(-7, -9, 0); runZ(7, -9, 0); runX(-3.2, -4.1, 4.1); runZ(-4.1, -3.2, 0); runZ(4.1, -3.2, 0); runX(-27, -HALF, HALF);
    const ring = (x, z, r, a0, a1) => { const n = Math.ceil((a1 - a0) / .12); for (let i = 0; i < n; i++) { const p = a0 + ((a1 - a0) * i) / n, q = a0 + ((a1 - a0) * (i + 1)) / n, e = (a, m) => [x + (r + m) * Math.cos(a), 0, z + (r + m) * Math.sin(a)]; poly([e(p, -L), e(q, -L), e(q, L), e(p, L)], chalk(Math.max(0, view(x, 0, z + r * Math.sin(p))[2]))); } };
    ring(0, -27, 4.4, 0, TAU); ring(0, -6.6, 3.6, Math.PI + .73, TAU - .73); poly(Array.from({ length: 14 }, (_, i) => [.17 * Math.cos(i / 14 * TAU), 0, -6.6 + .17 * Math.sin(i / 14 * TAU)]), chalk(Math.max(0, view(0, 0, -6.6)[2])));

    /* ---- shapes that stand up, painted far to near */
    const items = [], put = (x, y, z, draw) => { const d = view(x, y, z)[2]; if (d > NEAR + .1) items.push({ d, draw }); };
    const soft = (x, z, r, a = .34) => { const Q = Array.from({ length: 18 }, (_, i) => [x + r * Math.cos(i / 18 * TAU), .01, z + r * .8 * Math.sin(i / 18 * TAU)]); poly(Q, `rgba(46,18,140,${a})`); };

    /** A child, or a parent on the touchline, as a small jointed figure. a: heading, 0 faces the goal. */
    function person(p) {
      const S = p.size ?? 1, ca = Math.cos(p.a), sa = Math.sin(p.a), run = p.run ?? 0, ph = p.ph ?? 0, up = p.up ?? 0, kick = p.kick ?? 0, lean = p.lean ?? 0, d0 = view(p.x, 0, p.z)[2]; if (d0 < .9) return;
      const k = fog(d0) * .75, tint = (col) => css(mix(col, HAZE, k)), cl = Math.cos(lean), sl = Math.sin(lean), lift = (p.y ?? 0) + run * .06 * Math.abs(Math.sin(ph)) * S;
      const w3 = ([x, y, z]) => { x *= S; y *= S; z *= S; const lx = x * cl + y * sl, ly = -x * sl + y * cl; return [p.x + lx * ca + z * sa, ly + lift, p.z - lx * sa + z * ca]; };
      const parts = [], add = (pt, draw, bias = 0) => parts.push({ d: view(...w3(pt))[2] + bias, draw });
      const limb = (a, b, w, col) => { const va = view(...w3(a)), vb = view(...w3(b)); if (va[2] < NEAR || vb[2] < NEAR) return; const [x0, y0] = proj(va), [x1, y1] = proj(vb); c.strokeStyle = tint(col); c.lineCap = "round"; c.lineWidth = (w * S * F * 2) / (va[2] + vb[2]); c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); };
      const pitch = .16 * run, body = (y) => Math.sin(pitch) * (y - .62), kit = p.kit ?? { shirt: p.top, dark: mix(p.top, rgb("#6a3df0"), .22), shorts: rgb("#4a2fa8"), sock: rgb("#4a2fa8") }, soc = p.kit ? kit.sock : kit.shorts;
      soft(p.x, p.z, .34 * S, .36 * (1 - k));
      for (const m of [-1, 1]) { // legs
        const f = ph + (m > 0 ? 0 : Math.PI); let hip = .82 * run * Math.sin(f), knee = run * (.32 + 1.15 * Math.max(0, Math.cos(f))) + .04;
        if (kick && m > 0) { const q = kick < .45 ? lerp(0, -1, kick / .45) : kick < .7 ? lerp(-1, 1.25, (kick - .45) / .25) : lerp(1.25, .1, (kick - .7) / .3); hip = q; knee = kick < .45 ? 1.2 * kick / .45 : Math.max(0, 1.2 - (kick - .45) * 8); }
        const h = [m * .085, .6, 0], n = [m * .1, .6 - .29 * Math.cos(hip), .29 * Math.sin(hip)], s = hip - knee, e = [m * .1, n[1] - .29 * Math.cos(s), n[2] + .29 * Math.sin(s)], toe = s + .55 * run, half = [lerp(h[0], n[0], .72), lerp(h[1], n[1], .72), lerp(h[2], n[2], .72)], sk = [lerp(n[0], e[0], .32), lerp(n[1], e[1], .32), lerp(n[2], e[2], .32)];
        add(n, () => { limb(h, n, .115, p.skin); limb(n, e, .1, p.skin); limb(sk, e, .112, soc); limb([e[0], e[1] - .02, e[2] - .02], [e[0], e[1] - .03 + .12 * Math.sin(toe) * .6, e[2] + .13], .1, p.kit ? rgb("#1f1147") : rgb("#ffffff")); limb([h[0], .61, 0], half, .165, kit.shorts); }, 1); // always under the shirt, whatever the stride
      }
      const sh = (m) => [m * .165, 1.0, body(1.0)];
      for (const m of [-1, 1]) { // arms
        const f = ph + (m > 0 ? Math.PI : 0), swing = .95 * run * Math.sin(f) + (kick ? -.7 * m * Math.sin(kick * Math.PI) : 0), bent = 1.25 * run + .22, out = .16 + (kick ? .9 * Math.sin(kick * Math.PI) : 0);
        const s = sh(m), A = [s[0] + m * Math.sin(out) * .21, s[1] - .21 * Math.cos(swing) * Math.cos(out), s[2] + .21 * Math.sin(swing)], b = swing + bent, B = [A[0] - m * .02, A[1] - .2 * Math.cos(b), A[2] + .2 * Math.sin(b)], wave = .1 * Math.sin(t * 13 + ph + m);
        const U = [s[0] + m * .1, s[1] + .2, s[2]], V = [s[0] + m * (.17 + wave), s[1] + .4, s[2]], e1 = A.map((v, i) => lerp(v, U[i], up)), e2 = B.map((v, i) => lerp(v, V[i], up)), cut = s.map((v, i) => lerp(v, e1[i], .72));
        add(e1, () => { limb(s, e1, .075, p.skin); limb(e1, e2, .07, p.skin); limb(s, cut, .115, m > 0 ? kit.shirt : kit.dark); });
      }
      add([0, .82, body(.82)], () => { // shirt: one soft block, lit from the right
        const Q = [[-.1, .64], [.1, .64], [.15, .99], [.07, 1.05], [-.07, 1.05], [-.15, .99]].map(([x, y]) => { const v = view(...w3([x, y, body(y)])); return v[2] < NEAR ? null : proj(v); }); if (Q.includes(null)) return;
        const u = (F * S) / d0, l = P(w3([-.18, .85, 0])), r = P(w3([.18, .85, 0])), gr = c.createLinearGradient(l[0], l[1], r[0] + .01, r[1]); gr.addColorStop(0, tint(kit.dark)); gr.addColorStop(.62, tint(kit.shirt)); c.fillStyle = c.strokeStyle = gr; c.lineJoin = "round"; c.lineWidth = .11 * u; c.beginPath(); Q.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.fill(); c.stroke();
        const back = (cam.x - p.x) * sa + (cam.z - p.z) * ca < 0;
        if (p.num && back) { const a = P(w3([-.1, .87, body(.87)])), b = P(w3([.1, .87, body(.87)])), q = P(w3([0, .97, body(.97)])), m0 = P(w3([0, .87, body(.87)])); c.save(); c.transform((b[0] - a[0]) / 100, (b[1] - a[1]) / 100, (m0[0] - q[0]) / 50, (m0[1] - q[1]) / 50, m0[0], m0[1]); c.fillStyle = p.numCol ?? "#fff"; c.font = "800 128px Inter"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(p.num, 0, 8); c.restore(); }
      });
      const hz = body(1.2) + .02, hd = [0, 1.235, hz]; // head: hair first or face first, whichever is nearer
      add([0, 1.2, hz], () => {
        const v = view(...w3(hd)); if (v[2] < NEAR) return; const [x, y] = proj(v), R = (.158 * S * F) / v[2], f = P(w3([0, 1.225, hz + .075])), away = view(...w3([0, 1.235, hz + .1]))[2] > v[2], nk = P(w3([0, 1.06, body(1.06)]));
        c.strokeStyle = tint(mix(p.skin, rgb("#6a3df0"), .16)); c.lineWidth = R * .8; c.lineCap = "round"; c.beginPath(); c.moveTo(x, y + R * .5); c.lineTo(nk[0], nk[1]); c.stroke();
        const face = () => { blob(f[0], f[1] + R * .06, R * .9, tint(p.skin)); }, hair = () => { blob(x, y - R * .04, R * 1.04, tint(p.hair)); };
        const e = [-1, 1].map((m) => P(w3([m * .155, 1.21, hz])));
        if (away) { face(); e.forEach(([a, b]) => blob(a, b, R * .2, tint(mix(p.skin, rgb("#6a3df0"), .1)))); hair(); c.save(); c.beginPath(); c.arc(x, y - R * .04, R * 1.04, 0, TAU); c.clip(); blob(x + R * .42, y - R * .5, R * .62, tint(mix(p.hair, [255, 255, 255], .1))); c.restore(); }
        else { hair(); e.forEach(([a, b]) => blob(a, b, R * .2, tint(p.skin))); c.save(); c.beginPath(); c.arc(x, y - R * .04, R * 1.02, 0, TAU); c.clip(); face(); c.restore(); if (R > 9) { for (const m of [-1, 1]) { const q = P(w3([m * .055, 1.225, hz + .15])); blob(q[0], q[1], R * .1, tint(rgb("#2a1a3e"))); } if (up > .3 && !p.kit?.sad) { const q = P(w3([0, 1.165, hz + .15])); c.fillStyle = "#fff"; c.beginPath(); c.arc(q[0], q[1] - R * .05, R * .26, 0, Math.PI); c.closePath(); c.fill(); } } c.save(); c.beginPath(); c.arc(x, y - R * .04, R * 1.05, 0, TAU); c.clip(); blob(x - R * .1, y - R * 1.02, R * .8, tint(p.hair)); c.restore(); }
      });
      if (p.long) add([0, 1.12, hz - .2], () => { const s = run * .09 * Math.sin(ph * 1 + .6), b0 = [0, 1.29, hz - .15], b1 = [s * .6, 1.2, hz - .27], b2 = [s * 1.5, 1.03, hz - .27 - .04 * run]; limb(b0, b1, .1, p.hair); limb(b1, b2, .085, mix(p.hair, [255, 255, 255], .06)); limb([0, 1.28, hz - .155], [0, 1.275, hz - .175], .11, rgb("#ffffff")); });
      parts.sort((a, b) => b.d - a.d).forEach((q) => q.draw());
    }
    for (const q of crowd) { const j = o.cheer * Math.abs(Math.sin(t * 8.5 + q.ph)) * .2 * q.keen; put(q.x, .8, q.z, () => person({ ...q, y: j, up: o.cheer * clamp(q.keen), run: .02, ph: q.ph + t * 1.2 })); }
    for (const q of o.players) put(q.x, .8, q.z, () => person({ ...q, skin: SKIN[q.skin], hair: HAIR[q.hair] }));

    /* ---- the goal: net behind, frame in front */
    const G = GOAL, hit = o.hit, sag = (x, y) => (hit ? hit.a * Math.exp(-((x - hit.x) ** 2 + (y - hit.y) ** 2) / (.5 + .5 * hit.wide)) : 0);
    put(0, 1, G.d, () => {
      const k = fog(view(0, 1, 0)[2]) * .5; c.strokeStyle = `rgba(255,255,255,${.62 - .3 * k})`; c.lineWidth = Math.max(1, (.016 * F) / view(0, 1, G.d)[2]); c.lineJoin = "round";
      const line = (pts) => { const q = pts.map((p) => view(...p)); if (q.some((v) => v[2] < NEAR)) return; c.beginPath(); q.forEach((v, i) => { const [x, y] = proj(v); if (i) c.lineTo(x, y); else c.moveTo(x, y); }); c.stroke(); };
      const deep = (y) => lerp(G.d, G.d * .55, y / G.h), N = 20, M = 9, back = (x, y) => [x, y - .12 * sag(x, y), deep(y) + sag(x, y)];
      for (let i = 0; i <= N; i++) { const x = lerp(-G.w, G.w, i / N); line(Array.from({ length: 13 }, (_, j) => back(x, G.h * j / 12))); line([[x, G.h, 0], back(x, G.h)]); }
      for (let j = 0; j <= M; j++) { const y = G.h * j / M; line(Array.from({ length: 31 }, (_, i) => back(lerp(-G.w, G.w, i / 30), y))); for (const m of [-1, 1]) line([[m * G.w, y, 0], back(m * G.w, y)]); }
      for (const m of [-1, 1]) for (const q of [.33, .66]) line([[m * G.w, 0, G.d * q], [m * G.w, G.h, G.d * .55 * q]]);
    });
    put(0, 1, -.05, () => { const bar = (a, b, w, col) => { const va = view(...a), vb = view(...b); if (va[2] < NEAR || vb[2] < NEAR) return; const [x0, y0] = proj(va), [x1, y1] = proj(vb); c.strokeStyle = col; c.lineCap = "round"; c.lineWidth = (w * F * 2) / (va[2] + vb[2]); c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); }; for (const [w, col, s] of [[.15, "#c9bbf6", 0], [.09, "#ffffff", .02]]) { bar([-G.w + s, 0, 0], [-G.w + s, G.h, 0], w, col); bar([G.w + s, 0, 0], [G.w + s, G.h, 0], w, col); bar([-G.w, G.h + s, 0], [G.w, G.h + s, 0], w, col); } });
    for (const m of [-1, 1]) put(m * HALF, .7, 0, () => { const a = P([m * HALF, 0, 0]), b = P([m * HALF, 1.5, 0]), u = F / view(m * HALF, 1, 0)[2], f = .1 * Math.sin(t * 6 + m); c.strokeStyle = "#fff"; c.lineWidth = Math.max(2, .05 * u); c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.stroke(); c.fillStyle = "#f0b64a"; c.beginPath(); c.moveTo(...b); c.lineTo(b[0] + .55 * u, b[1] + (.17 + f) * u); c.lineTo(b[0], b[1] + .36 * u); c.fill(); });

    /* ---- the ball: a real 12-pentagon football, turned by how far it has rolled */
    const b = o.ball, BR = .165;
    if (view(b.x, b.y, b.z)[2] > NEAR + .2) soft(b.x, b.z, BR * (1.2 + b.y * .35), .42 / (1 + b.y * 1.2));
    put(b.x, b.y, b.z, () => {
      const v = view(b.x, b.y, b.z), [x, y] = proj(v), R = (BR * F) / v[2], A = b.roll, B = b.spin ?? 0, G5 = 1.618034, ca = Math.cos(A), sa = Math.sin(A), cb = Math.cos(B), sb = Math.sin(B);
      const turn = ([p, q, r]) => { const y1 = q * ca - r * sa, z1 = q * sa + r * ca, x1 = p * cb + z1 * sb, z2 = -p * sb + z1 * cb; return [x1 * cy - z2 * sy, y1, x1 * sy + z2 * cy]; }; // world, then towards the camera
      let gr = c.createRadialGradient(x - R * -.34, y - R * .42, R * .1, x, y, R * 1.05); gr.addColorStop(0, "#ffffff"); gr.addColorStop(.62, "#f1ebff"); gr.addColorStop(1, "#b7a1f5"); c.fillStyle = gr; c.beginPath(); c.arc(x, y, R, 0, TAU); c.fill(); c.save(); c.clip();
      const V = []; for (const p of [-1, 1]) for (const q of [-G5, G5]) V.push([0, p, q], [p, q, 0], [q, 0, p]);
      const n = Math.hypot(1, G5), U = V.map((q) => turn(q.map((s) => s / n))), at = ([p, q]) => [x + p * R, y - q * R];
      c.strokeStyle = "rgba(92,60,190,.55)"; c.lineWidth = Math.max(1, R * .045);
      for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) { const dot = U[i][0] * U[j][0] + U[i][1] * U[j][1] + U[i][2] * U[j][2]; if (dot < .4 || (U[i][2] > .1 && U[j][2] > .1)) continue; const m = [0, 1, 2].map((s) => U[i][s] + U[j][s]), ml = Math.hypot(...m), p = m.map((s) => s / ml); if (p[2] > 0) continue; c.beginPath(); c.moveTo(...at(U[i])); c.quadraticCurveTo(...at(p.map((s) => s * 1.06)), ...at(U[j])); c.stroke(); }
      for (let i = 0; i < 12; i++) { if (U[i][2] > .28) continue; const nb = U.map((q, j) => [q[0] * U[i][0] + q[1] * U[i][1] + q[2] * U[i][2], j]).filter(([e, j]) => j !== i && e > .4).map(([, j]) => { const m = [0, 1, 2].map((s) => U[i][s] * .64 + U[j][s] * .36), l = Math.hypot(...m); return m.map((s) => s / l); }), e1 = nb[0].map((s, q) => s - U[i][q]), e2 = [U[i][1] * e1[2] - U[i][2] * e1[1], U[i][2] * e1[0] - U[i][0] * e1[2], U[i][0] * e1[1] - U[i][1] * e1[0]], ang = (q) => { const w = q.map((s, r) => s - U[i][r]); return Math.atan2(w[0] * e2[0] + w[1] * e2[1] + w[2] * e2[2], w[0] * e1[0] + w[1] * e1[1] + w[2] * e1[2]); }; nb.sort((p, q) => ang(p) - ang(q)); c.fillStyle = "#4a22c4"; c.beginPath(); nb.forEach((q, r) => (r ? c.lineTo(...at(q)) : c.moveTo(...at(q)))); c.closePath(); c.fill(); }
      gr = c.createRadialGradient(x + R * .3, y - R * .45, R * .2, x, y, R * 1.02); gr.addColorStop(0, "rgba(255,255,255,.34)"); gr.addColorStop(.5, "rgba(255,255,255,0)"); gr.addColorStop(1, "rgba(46,14,140,.42)"); c.fillStyle = gr; c.fillRect(x - R, y - R, R * 2, R * 2); c.restore();
    });
    items.sort((a, q) => q.d - a.d).forEach((q) => q.draw());

    if (o.rush > .01) { // turf and light streaking past
      c.save(); c.lineCap = "round"; for (let i = 0; i < 26; i++) { const r = (n) => rand(i, n), m = r(1) > .5 ? 1 : -1, x = cam.x + m * (1.6 + 4 * r(2)), y = .15 + 2.6 * r(3), z = cam.z + 16 - ((t * (15 + 8 * r(4)) + r(5) * 18) % 18), a = view(x, y, z), e = view(x, y, z + 1.6); if (a[2] < .8) continue; const [x0, y0] = proj(a), [x1, y1] = proj(e); c.strokeStyle = `rgba(255,255,255,${.42 * o.rush * clamp((a[2] - .8) / 3) * clamp((16 - a[2]) / 6)})`; c.lineWidth = Math.min(7, 18 / a[2]); c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); } c.restore();
    }
    return { P, goal: GOAL };
  };
})();
