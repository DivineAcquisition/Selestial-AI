/* The world of the film: silk ribbons of light, sparks and a solid logo in deep violet space, drawn to two canvases, one behind
   the words and one in front, so light can pass through a headline. One camera serves the canvases and every pane of glass.
   Units: at distance F a unit is a pixel. x right, y up, z ahead. Each call paints one moment from its state alone. */
(() => {
  const { clamp } = TL, TAU = Math.PI * 2, F = 1500, W = 1080, H = 1920, CX = 540, CY = 760; // CY: the middle of the part the apps leave clear
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), rand = (a, b = 0) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
  const cam = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, zoom: 1 }; let R = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  function aim(c) {
    Object.assign(cam, c); const a = Math.cos(cam.yaw), b = Math.sin(cam.yaw), p = Math.cos(cam.pitch), q = Math.sin(cam.pitch), r = Math.cos(cam.roll), s = Math.sin(cam.roll);
    const X = [a, 0, -b], Z = [b * p, q, a * p], Y = [-b * q, p, -a * q]; // right, ahead, up
    R = [...X.map((v, i) => v * r + Y[i] * s), ...Y.map((v, i) => v * r - X[i] * s), ...Z];
  }
  const view = (x, y, z) => { x -= cam.x; y -= cam.y; z -= cam.z; return [R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z]; };
  const spot = (x, y, z) => { const v = view(x, y, z), f = F * cam.zoom; return [CX + f * v[0] / v[2], CY - f * v[1] / v[2], v[2], f / v[2]]; };

  /** The CSS transform that puts an element w x h, centred on p and turned by ry, rx, rz, into the world. Null when it is behind the camera. */
  function place(p, w, h, { ry = 0, rx = 0, rz = 0, s = 1 } = {}) {
    const a = Math.cos(ry), b = Math.sin(ry), c = Math.cos(rx), d = Math.sin(rx), e = Math.cos(rz), g = Math.sin(rz);
    const U = [a, 0, -b], V = [-b * d, c, -a * d], u = U.map((v, i) => (v * e + V[i] * g) * s), n = U.map((v, i) => (v * g - V[i] * e) * s); // along the element's x and y (y runs down)
    const rot = (q) => [R[0] * q[0] + R[1] * q[1] + R[2] * q[2], R[3] * q[0] + R[4] * q[1] + R[5] * q[2], R[6] * q[0] + R[7] * q[1] + R[8] * q[2]];
    const O = view(...p), A = rot(u), B = rot(n), o = O.map((v, i) => v - A[i] * w / 2 - B[i] * h / 2), f = F * cam.zoom;
    for (const [i, j] of [[0, 0], [w, 0], [0, h], [w, h]]) if (o[2] + A[2] * i + B[2] * j < 60) return null;
    const k = 1 / o[2], X = (q) => (f * q[0] + CX * q[2]) * k, Y = (q) => (-f * q[1] + CY * q[2]) * k;
    return { css: `matrix3d(${[X(A), Y(A), 0, A[2] * k, X(B), Y(B), 0, B[2] * k, 0, 0, 1, 0, X(o), Y(o), 0, 1].map((v) => (Math.abs(v) < 1e-9 ? 0 : +v.toFixed(9))).join()})`, depth: O[2] };
  }

  /* ---- glow sprites */
  const sprite = (() => { const all = new Map(); return (col, core = .16) => { const key = col + core; if (!all.has(key)) { const c = document.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d"), q = g.createRadialGradient(64, 64, 0, 64, 64, 64), [r, a, b] = rgb(col); if (!core) { q.addColorStop(0, `rgba(${r},${a},${b},.5)`); q.addColorStop(.7, `rgba(${r},${a},${b},.62)`); q.addColorStop(.86, `rgba(${r},${a},${b},.7)`); q.addColorStop(1, `rgba(${r},${a},${b},0)`); g.fillStyle = q; g.fillRect(0, 0, 128, 128); all.set(key, c); return c; } q.addColorStop(0, "rgba(255,255,255,1)"); q.addColorStop(core * .6, "rgba(255,255,255,.95)"); q.addColorStop(core, `rgba(${r},${a},${b},.8)`); q.addColorStop(.45, `rgba(${r},${a},${b},.16)`); q.addColorStop(1, `rgba(${r},${a},${b},0)`); g.fillStyle = q; g.fillRect(0, 0, 128, 128); all.set(key, c); } return all.get(key); }; })();
  const glow = (c, x, y, r, col, a = 1, core) => { if (r < .4 || a < .004 || x < -r || y < -r || x > W + r || y > H + r) return; c.globalAlpha = Math.min(1, a); c.drawImage(sprite(col, core), x - r, y - r, r * 2, r * 2); };

  /* ---- ribbons
     path(s) gives [x, y, z]; wide, turns and flutter shape the cloth; tint colours one edge; from..to is the part that exists. */
  const DEEP = rgb("#3a14c8"), MID = rgb("#7a45ff"), PALE = rgb("#d8c8ff"), mixc = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  function ribbon(back, front, r, t, cut) {
    const n = r.strands ?? 30, a = r.alpha ?? 1; if (a < .01 || r.to <= r.from) return; const tint = rgb(r.tint ?? "#8b66ff"), step = r.step ?? 70, pts = [];
    const s0 = Math.max(r.from, r.near ?? -1e9), s1 = Math.min(r.to, r.far ?? 1e9);
    for (let s = s0; s <= s1 + step; s += clamp(Math.abs(r.path(clamp(s, s0, s1))[2] - cam.z) / 34, 16, step)) {
      const q = clamp(s, s0, s1), p = r.path(q), e = r.path(q + 6), dx = e[0] - p[0], dy = e[1] - p[1], dz = e[2] - p[2], l = Math.hypot(dx, dy, dz) || 1, T = [dx / l, dy / l, dz / l];
      let ux = T[2], uz = -T[0]; const ul = Math.hypot(ux, uz) || 1; ux /= ul; uz /= ul; const vx = T[1] * uz, vy = T[2] * ux - T[0] * uz, vz = -T[1] * ux; // across, and up
      const th = (r.turn ?? 0) + q * (r.twist ?? .0011) + .5 * Math.sin(q * .0017 + t * .7 + (r.ph ?? 0)), c = Math.cos(th), g = Math.sin(th), ends = Math.min(1, (q - s0) / 500 + (r.open ? 1 : .02), (s1 - q) / 420 + (r.open2 ? 1 : .02));
      pts.push({ q, p, w: (r.wide ?? 150) * Math.pow(Math.max(0, ends), .6) * (1 + .22 * Math.sin(q * .0023 - t * .9 + (r.ph ?? 0))), A: [ux * c + vx * g, vy * g, uz * c + vz * g], N: [-ux * g + vx * c, vy * c, -uz * g + vz * c], ends });
      if (q >= s1) break;
    }
    const rows = pts.map((o) => {
      const v0 = view(...o.p), nv = Math.hypot(...v0) || 1, nn = [R[0] * o.N[0] + R[1] * o.N[1] + R[2] * o.N[2], R[3] * o.N[0] + R[4] * o.N[1] + R[5] * o.N[2], R[6] * o.N[0] + R[7] * o.N[1] + R[8] * o.N[2]], face = Math.abs((nn[0] * v0[0] + nn[1] * v0[1] + nn[2] * v0[2]) / nv);
      const row = []; for (let i = 0; i < n; i++) { const u = i / (n - 1) * 2 - 1, wave = 16 * Math.sin(u * 3.1 + o.q * .004 + t * 1.6 + (r.ph ?? 0)) * (o.w / 150), k = u * o.w; row.push(spot(o.p[0] + o.A[0] * k + o.N[0] * wave, o.p[1] + o.A[1] * k + o.N[1] * wave, o.p[2] + o.A[2] * k + o.N[2] * wave)); }
      return { ...o, row, face, d: v0[2] };
    });
    for (let j = 0; j + 1 < rows.length; j++) {
      const A = rows[j], B = rows[j + 1]; if (A.d < 130 || B.d < 130 || A.row[0][2] < 90 || A.row[n - 1][2] < 90 || B.row[0][2] < 90 || B.row[n - 1][2] < 90) continue;
      const dim = Math.pow(clamp((A.d - 260) / 700), 1.4) * Math.pow(clamp(1 - A.d / (r.reach ?? 9000)), 1.3); if (dim < .01) continue;
      const xs = [A.row[0][0], A.row[n - 1][0], B.row[0][0], B.row[n - 1][0]], ys = [A.row[0][1], A.row[n - 1][1], B.row[0][1], B.row[n - 1][1]]; if (Math.max(...xs) < -60 || Math.min(...xs) > W + 60 || Math.max(...ys) < -60 || Math.min(...ys) > H + 60) continue;
      const near = clamp((cut + 260 - A.d) / 520), edge = 1 - A.face, ax = A.row[n - 1][0] - A.row[0][0], ay = A.row[n - 1][1] - A.row[0][1], h = n >> 1, bx = B.row[h][0] - A.row[h][0], by = B.row[h][1] - A.row[h][1], spread = Math.abs(ax * by - ay * bx) / (Math.hypot(bx, by) || 1) / (n - 1); // the gap between strands, square to their run
      const thin = clamp(spread / 3.2, .2, 1); for (const [c, part] of [[back, 1 - near], [front, near * .85]]) { if (part < .02) continue; c.lineWidth = Math.max(1.1, Math.min(spread * .92 + .5, 26)); c.lineCap = "butt";
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1), sheen = Math.pow(.5 + .5 * Math.sin(u * 5.2 + A.q * .0032 - t * 1.5 + edge * 4 + (r.ph ?? 0)), 3), fine = .74 + .26 * Math.sin(i * 2.4 + A.q * .0009), hem = i === 0 || i === n - 1 ? 1.9 : 1;
        let col = mixc(DEEP, MID, .25 + .75 * u); col = mixc(col, tint, Math.pow(u, 3) * (r.dye ?? .75)); col = mixc(col, PALE, sheen * .72);
        c.strokeStyle = `rgba(${col[0] | 0},${col[1] | 0},${col[2] | 0},${Math.min(1, part * a * dim * thin * fine * hem * (.2 + .5 * sheen + .34 * edge)).toFixed(3)})`;
        c.beginPath(); c.moveTo(A.row[i][0], A.row[i][1]); c.lineTo(B.row[i][0], B.row[i][1]); c.stroke();
      } }
    }
    for (const q of r.sparks ?? []) { // work travelling along the cloth
      const s = q.s; if (s < s0 || s > s1) continue; const tail = q.tail ?? 7; for (let k = tail; k >= 0; k--) { const p = r.path(s - k * 34 * (q.len ?? 1)), v = spot(p[0] + (q.u ?? 0) * (r.wide ?? 150) * .6, p[1] + (q.v ?? 0), p[2]); if (v[2] < 120) continue; const c = v[2] < cut ? front : back; glow(c, v[0], v[1], (q.r ?? 34) * v[3] * (1 - k / (tail + 2)), q.col ?? "#b79cff", (q.a ?? 1) * a * (1 - k / (tail + 1)) * clamp((v[2] - 120) / 300) * clamp(1.4 - v[2] / (r.reach ?? 9000) * 1.4), k ? .1 : .22); }
    }
  }

  /* ---- dust in the light, and the solid logo */
  const motes = Array.from({ length: 620 }, (_, i) => ({ x: (rand(i, 1) - .5) * 3400, y: (rand(i, 2) - .5) * 4200, z: rand(i, 3), r: 2 + 5 * rand(i, 4) ** 3 + (rand(i, 5) > .965 ? 26 : 0), a: .25 + .75 * rand(i, 6), ph: rand(i, 7) * TAU, col: ["#8b66ff", "#b79cff", "#6838ef", "#ffffff"][Math.floor(rand(i, 8) * 4)] }));
  function dust(back, front, t, amount, cut) { const span = 5200; for (const m of motes) { const z = cam.z + (((m.z * span - cam.z) % span) + span) % span, v = spot(m.x + cam.x * .85 + 40 * Math.sin(t * .4 + m.ph), m.y + cam.y * .85 + 50 * Math.sin(t * .33 + m.ph * 2), z); if (v[2] < 160) continue; const big = m.r > 26; glow(v[2] < cut ? front : back, v[0], v[1], m.r * 3 * v[3], m.col, amount * m.a * (big ? .16 : .8) * clamp((v[2] - 160) / 500) * clamp((span - v[2]) / 1400) * (.6 + .4 * Math.sin(t * 2 + m.ph)), big ? 0 : .14); } }
  let shape = null;
  function mark(c, o) { // o: x y z, size (its height), yaw, open 0..1 (how far it has been drawn), a
    if (!shape) { const el = document.createElementNS("http://www.w3.org/2000/svg", "path"); el.setAttribute("d", LOGO.mark); const L = el.getTotalLength(); shape = Array.from({ length: 220 }, (_, i) => { const p = el.getPointAtLength(L * i / 220); return [p.x, p.y]; }); const xs = shape.map((p) => p[0]), ys = shape.map((p) => p[1]), x0 = (Math.min(...xs) + Math.max(...xs)) / 2, y0 = (Math.min(...ys) + Math.max(...ys)) / 2, h = Math.max(...ys) - Math.min(...ys); shape = shape.map(([x, y]) => [(x - x0) / h, -(y - y0) / h]); }
    if (o.a < .01) return; const ca = Math.cos(o.yaw), sa = Math.sin(o.yaw), deep = o.size * .2, layers = 26, face = (k, s = 1) => { c.beginPath(); shape.forEach(([x, y], i) => { const px = x * o.size * s, pz = (k - .5) * deep, v = spot(o.x + px * ca + pz * sa, o.y + y * o.size * s, o.z - px * sa + pz * ca); if (i) c.lineTo(v[0], v[1]); else c.moveTo(v[0], v[1]); }); c.closePath(); };
    c.save(); c.globalCompositeOperation = "source-over"; c.globalAlpha = o.a; const mid = spot(o.x, o.y, o.z), hgt = o.size * mid[3], near = ca > 0 ? 0 : 1; // draw from the far side towards the camera
    for (let i = layers; i >= 0; i--) { const k = near ? 1 - i / layers : i / layers, q = i / layers, col = mixc(rgb("#b9a0ff"), rgb("#1d0a66"), Math.pow(q, .5)); face(k); c.fillStyle = `rgb(${col.map((v) => v | 0).join()})`; c.fill(); }
    face(near); const g = c.createLinearGradient(mid[0] - hgt * .3, mid[1] - hgt * .5, mid[0] + hgt * .25, mid[1] + hgt * .5), sh = .5 + .5 * Math.sin(o.yaw * 2.4 + .7); g.addColorStop(0, "#ffffff"); g.addColorStop(clamp(.18 + .3 * sh), "#efe7ff"); g.addColorStop(clamp(.5 + .3 * sh), "#a57fff"); g.addColorStop(1, "#5a24ea"); c.fillStyle = g; c.fill(); c.lineWidth = Math.max(1.5, hgt * .006); c.strokeStyle = "rgba(255,255,255,.9)"; c.stroke(); c.restore();
  }
  window.LIGHT = { F, W, H, CX, CY, cam, aim, view, spot, place, glow, ribbon, dust, mark, rgb, rand };
})();
