/* The drive: a small neighbourhood in the film's violets, drawn to a canvas in true perspective. drawWorld(ctx, state) paints one
   moment from its state alone. Units are roughly metres: x and z lie on the ground, y is up. */
(() => {
  const G = 58, ROAD = 6, LANE = 2.7, HAZE = [200, 184, 255];
  const { clamp, lerp } = TL;
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  const css = (c, a = 1) => `rgba(${c.map((v) => Math.round(v)).join()},${a})`;
  const rand = (a, b = 0, c = 0) => { const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return s - Math.floor(s); };

  /* ---- the route: straight streets with rounded corners, sampled every half metre */
  const WAY = [[0, -120], [0, 2 * G], [2 * G, 2 * G], [2 * G, 9 * G]], BEND = 13, path = [];
  {
    const push = (x, z, a) => path.push({ x, z, a });
    let [px, pz] = WAY[0];
    for (let i = 1; i < WAY.length; i++) {
      const [x, z] = WAY[i], [ox, oz] = WAY[i - 1], len = Math.hypot(x - ox, z - oz), ux = (x - ox) / len, uz = (z - oz) / len, a = Math.atan2(ux, uz);
      const last = i === WAY.length - 1, ex = last ? x : x - ux * BEND, ez = last ? z : z - uz * BEND, run = Math.hypot(ex - px, ez - pz);
      for (let d = 0; d < run; d += 0.5) push(px + ux * d, pz + uz * d, a);
      if (last) break;
      const [nx, nz] = WAY[i + 1], nl = Math.hypot(nx - x, nz - z), vx = (nx - x) / nl, vz = (nz - z) / nl, b = Math.atan2(vx, vz), arc = (Math.PI / 2) * BEND;
      for (let d = 0; d < arc; d += 0.5) { const k = (d / arc) * Math.PI / 2; push(ex + ux * BEND * Math.sin(k) + vx * BEND * (1 - Math.cos(k)), ez + uz * BEND * Math.sin(k) + vz * BEND * (1 - Math.cos(k)), lerp(a, b, d / arc)); }
      px = x + vx * BEND; pz = z + vz * BEND;
    }
  }
  const at = (s) => { const q = clamp(s * 2, 0, path.length - 1.001), i = Math.floor(q), k = q - i, a = path[i], b = path[i + 1]; return { x: lerp(a.x, b.x, k), z: lerp(a.z, b.z, k), a: lerp(a.a, b.a, k) }; };
  /** A point `side` metres right of the centre line. */
  const lane = (s, side) => { const p = at(s); return { x: p.x + Math.cos(p.a) * side, z: p.z - Math.sin(p.a) * side, a: p.a }; };
  const calm = (s) => { let a = 0; for (let i = -6; i <= 6; i++) a += at(s + 3 + i * 1.6).a; return a / 13; }; // the camera turns later and softer than the van

  /* ---- the neighbourhood */
  const HOME = { x: 2 * G + 15.5, z: 5 * G + 29 }; // where the drive ends
  const WALL = ["#ffffff", "#f4f0ff", "#ebe4ff"].map(rgb), ROOF = ["#6a3df0", "#5429cf", "#8b66ff", "#4722b8"].map(rgb), LEAF = ["#8f74f0", "#7a5be6", "#a48df5"].map(rgb);
  const cells = new Map();
  function cell(i, j) {
    const key = i + "," + j; if (cells.has(key)) return cells.get(key);
    const out = [], X = i * G, Z = j * G, r = (n) => rand(i + 40, j + 9, n);
    const house = (x, z, a, n) => {
      if (Math.hypot(x - HOME.x, z - HOME.z) < 12) return;
      out.push({ kind: "house", x, z, a, w: 9 + 1.6 * r(n), d: 7.6, h: 4 + 1.4 * Math.round(r(n + 1)), rise: 2.7 + r(n + 2), wall: WALL[Math.floor(r(n + 3) * 3)], roof: ROOF[Math.floor(r(n + 4) * 4)], lit: r(n + 5) });
    };
    [13.5, 29, 44.5].forEach((d, n) => { house(X + 15.5, Z + d, -Math.PI / 2, n * 7); house(X + G - 15.5, Z + d, Math.PI / 2, 30 + n * 7); });
    house(X + 29, Z + 14.5, Math.PI, 60); house(X + 29, Z + G - 14.5, 0, 70);
    [21.3, 36.8].forEach((d, n) => [[8.6, d], [G - 8.6, d], [d, 8.6], [d, G - 8.6]].forEach(([x, z], m) => { if (r(80 + n * 4 + m) > .16) out.push({ kind: "tree", x: X + x, z: Z + z, h: 3.3 + 1.5 * r(90 + n * 4 + m), leaf: LEAF[Math.floor(r(100 + n * 4 + m) * 3)] }); }));
    out.push({ kind: "tree", x: X + 29, z: Z + 29, h: 5, leaf: LEAF[1] });
    cells.set(key, out); return out;
  }

  window.drawWorld = (c, o) => {
    const { s, t, W, H } = o;
    c.clearRect(0, 0, W, H);
    const van = lane(s, o.side), look = calm(s) + o.yaw;
    const cam = { x: van.x - Math.sin(look) * o.dist, z: van.z - Math.cos(look) * o.dist, y: o.high };
    const F = o.f, CY = o.cy, sy = Math.sin(look), cy = Math.cos(look), sp = Math.sin(o.pitch), cp = Math.cos(o.pitch), NEAR = 1.2;
    const view = (x, y, z) => { const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z, a = dx * cy - dz * sy, b = dx * sy + dz * cy; return [a, dy * cp + b * sp, b * cp - dy * sp]; };
    const proj = ([a, b, d]) => [W / 2 + (F * a) / d, CY - (F * b) / d];
    const clip = (P) => { const out = []; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], ia = a[2] > NEAR, ib = b[2] > NEAR; if (ia) out.push(a); if (ia !== ib) { const k = (NEAR - a[2]) / (b[2] - a[2]); out.push([0, 1, 2].map((n) => lerp(a[n], b[n], k))); } } return out; };
    const trace = (P, close = true) => { const q = clip(P); if (q.length < 3) return false; c.beginPath(); q.forEach((v, i) => { const [x, y] = proj(v); if (i) c.lineTo(x, y); else c.moveTo(x, y); }); if (close) c.closePath(); return true; };
    const poly = (pts, fill) => { if (trace(pts.map((p) => view(...p)))) { c.fillStyle = fill; c.fill(); } };
    const fog = (d) => clamp((d - 46) / 190) ** .85;
    const horizon = CY - F * Math.tan(o.pitch);

    /* sky glow, then the ground: road first, blocks laid on it */
    let g = c.createLinearGradient(0, horizon - 420, 0, horizon + 4); g.addColorStop(0, css(HAZE, 0)); g.addColorStop(1, css(HAZE, .95)); c.fillStyle = g; c.fillRect(0, 0, W, horizon + 4);
    g = c.createLinearGradient(0, horizon, 0, H); g.addColorStop(0, css(HAZE)); g.addColorStop(.1, "#8d70ea"); g.addColorStop(.4, "#5a36cc"); g.addColorStop(1, "#4a28b8"); c.fillStyle = g; c.fillRect(0, horizon, W, H - horizon);
    const ci = Math.floor(cam.x / G), cj = Math.floor(cam.z / G), things = [];
    for (let i = ci - 5; i <= ci + 5; i++) for (let j = cj - 5; j <= cj + 6; j++) {
      const X = i * G, Z = j * G, mid = view(X + G / 2, 0, Z + G / 2); if (mid[2] < -G || Math.abs(mid[0]) > mid[2] * .75 + G * 1.2 || mid[2] > 270) continue;
      const k = fog(Math.max(0, mid[2] - 12)), sq = (m, y) => [[X + m, y, Z + m], [X + G - m, y, Z + m], [X + G - m, y, Z + G - m], [X + m, y, Z + G - m]];
      poly(sq(ROAD, 0), css(mix(rgb("#cbbcff"), HAZE, k))); poly(sq(ROAD + 1.5, 0), css(mix(rgb("#a78ff6"), HAZE, k)));
      for (const e of cell(i, j)) things.push(e);
      for (let n = 0; n < 8; n++) { // lane dashes
        const p = 9 + n * 5.4; if (p > G - 9) break;
        poly([[X - .13, 0, Z + p], [X + .13, 0, Z + p], [X + .13, 0, Z + p + 2.4], [X - .13, 0, Z + p + 2.4]], css([255, 255, 255], .42 * (1 - k)));
        poly([[X + p, 0, Z - .13], [X + p + 2.4, 0, Z - .13], [X + p + 2.4, 0, Z + .13], [X + p, 0, Z + .13]], css([255, 255, 255], .42 * (1 - k)));
      }
    }

    /* the route ahead */
    if (o.route > .01) {
      const end = o.end + 1, L = [], R = [];
      for (let q = s + 2; q < Math.min(end, s + 190); q += q < s + 40 ? 1 : 3) { const a = lane(q, LANE - .8), b = lane(q, LANE + .8), v = view(a.x, .05, a.z); if (v[2] < NEAR) continue; L.push(proj(v)); R.push(proj(view(b.x, .05, b.z))); }
      if (L.length > 2) {
        const shape = () => { c.beginPath(); L.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); R.reverse().forEach(([x, y]) => c.lineTo(x, y)); R.reverse(); c.closePath(); };
        c.save(); c.globalAlpha = o.route; g = c.createLinearGradient(0, horizon, 0, H * .8); g.addColorStop(0, "rgba(255,255,255,.75)"); g.addColorStop(1, "#ffffff");
        shape(); c.shadowColor = "rgba(236,226,255,.9)"; c.shadowBlur = 38; c.fillStyle = g; c.fill(); c.shadowBlur = 0;
        for (let q = Math.ceil((s + 5) / 7) * 7; q < Math.min(end - 2, s + 90); q += 7) { // arrows running ahead
          const m = q + ((t * 9) % 7), tip = lane(m + 1.1, LANE), a = lane(m, LANE - .5), b = lane(m, LANE + .5), n = lane(m + .45, LANE);
          if (m < end - 2 && m > s + 4) poly([[tip.x, .06, tip.z], [b.x, .06, b.z], [n.x, .06, n.z], [a.x, .06, a.z]], css(rgb("#7a50f5"), .8 * (1 - fog(m - s))));
        }
        c.restore();
      }
    }

    /* everything that stands up, far to near */
    const quad3 = (e, pts) => { const ca = Math.cos(e.a), sa = Math.sin(e.a); return pts.map(([x, y, z]) => [e.x + x * ca + z * sa, y, e.z - x * sa + z * ca]); };
    const shade = (e, n) => { const ca = Math.cos(e.a), sa = Math.sin(e.a), wx = n[0] * ca + n[2] * sa, wz = -n[0] * sa + n[2] * ca; return .5 + .5 * (wx * .55 - wz * .62 + n[1] * .56); }; // light from behind the camera, high and to the right
    const faces = (e, x, z) => { const q = quad3(e, [[x, 0, z], [0, 0, 0]]), dx = cam.x - e.x, dz = cam.z - e.z; return dx * (q[0][0] - q[1][0]) + dz * (q[0][2] - q[1][2]); };
    const DUSK = rgb("#7d5ce6");
    const sun = (col, l, k) => css(mix(mix(DUSK, col, clamp(.32 + .78 * l)), HAZE, k));
    function house(e, k) {
      const w = e.w / 2, d = e.d / 2, h = e.h, r = h + e.rise, over = .55, ov = .35;
      const soft = quad3(e, [[-w - .6, 0, -d - .6], [w + .6, 0, -d - .6], [w + .6, 0, d + .6], [-w - .6, 0, d + .6]]); poly(soft, css(rgb("#4a28b8"), .3 * (1 - k)));
      const wall = (pts, n) => poly(quad3(e, pts), sun(e.wall, shade(e, n), k));
      if (faces(e, 1, 0) > w) wall([[w, 0, -d], [w, 0, d], [w, h, d], [w, r, 0], [w, h, -d]], [1, 0, 0]);
      if (faces(e, -1, 0) > w) wall([[-w, 0, -d], [-w, 0, d], [-w, h, d], [-w, r, 0], [-w, h, -d]], [-1, 0, 0]);
      const front = faces(e, 0, 1) > d, back = faces(e, 0, -1) > d;
      const pane = (z, x, y, pw, ph, lit) => { poly(quad3(e, [[x - .14, y - .14, z], [x + pw + .14, y - .14, z], [x + pw + .14, y + ph + .14, z], [x - .14, y + ph + .14, z]]), css(mix([255, 255, 255], HAZE, k))); poly(quad3(e, [[x, y, z], [x + pw, y, z], [x + pw, y + ph, z], [x, y + ph, z]]), css(mix(rgb(lit ? "#ffd98a" : "#6f4fdc"), HAZE, k * .8))); };
      for (const [on, z] of [[front, d], [back, -d]]) if (on) {
        wall([[-w, 0, z], [w, 0, z], [w, h, z], [-w, h, z]], [0, 0, Math.sign(z)]);
        if (k < .8) { pane(z, -w + 1, 1.2, 1.7, 1.5, e.lit > .35); pane(z, w - 2.7, 1.2, 1.7, 1.5, e.lit > .6); if (h > 5) { pane(z, -w + 1, 3.6, 1.7, 1.1, e.lit < .4); pane(z, w - 2.7, 3.6, 1.7, 1.1, e.lit > .2); } poly(quad3(e, [[-.65, 0, z], [.65, 0, z], [.65, 2.3, z], [-.65, 2.3, z]]), sun(e.roof, .6, k)); }
      }
      const slope = (m) => { const drop = (e.rise / d) * over; poly(quad3(e, [[-w - ov, h - drop, m * (d + over)], [w + ov, h - drop, m * (d + over)], [w + ov, r + .1, 0], [-w - ov, r + .1, 0]]), sun(e.roof, shade(e, [0, .82, m * .57]), k)); };
      if (front && !back) { slope(-1); slope(1); } else { slope(1); slope(-1); }
    }
    function tree(e, k) {
      const v = view(e.x, 0, e.z); if (v[2] < 2.5) return; const [x, y] = proj(v), u = F / v[2], top = view(e.x, e.h, e.z), [, ty] = proj(top), R = e.h * .4 * u;
      c.fillStyle = css(rgb("#4a28b8"), .28 * (1 - k)); c.beginPath(); c.ellipse(x, y, R, R * .32, 0, 0, 7); c.fill();
      c.fillStyle = css(mix(rgb("#5a36cc"), HAZE, k)); c.fillRect(x - .17 * u, ty + R, .34 * u, y - ty - R);
      const b = (dx, dy, q, l) => { c.fillStyle = css(mix(mix(e.leaf, [255, 255, 255], l), HAZE, k)); c.beginPath(); c.arc(x + dx * R, ty + R + dy * R, R * q, 0, 7); c.fill(); };
      b(0, 0, 1, 0); b(.2, -.2, .72, .16); b(.33, -.36, .36, .36);
    }

    /* the van */
    function drawVan() {
      const K = o.size, bob = o.speed * .028 * Math.sin(t * 13) + o.speed * .015 * Math.sin(t * 21), e = { x: van.x, z: van.z, a: van.a };
      const P = (pts) => quad3(e, pts.map(([x, y, z]) => [x * K, (y + (y > .7 ? bob : bob * .3)) * K, z * K])).map((p) => view(...p));
      const fill = (pts, f) => { if (trace(P(pts))) { c.fillStyle = f; c.fill(); } };
      const w = 1.08, side = [[-2.75, .42], [-2.75, 2.35], [-2.6, 2.58], [1.05, 2.6], [1.5, 2.45], [2.25, 1.55], [2.95, 1.3], [3.05, .95], [3.05, .42]];
      c.save(); c.filter = "blur(9px)"; fill([[-w - .25, 0, -3], [w + .25, 0, -3], [w + .3, 0, 3.2], [-w - .3, 0, 3.2]], "rgba(30,10,96,.62)"); c.restore();
      const seen = (x, z) => faces(e, x, z) > (x ? w : z < 0 ? 2.75 : 3) * K;
      const wheel = (x, z) => fill(Array.from({ length: 18 }, (_, i) => [x, .43 + .43 * Math.sin(i / 18 * 6.283), z + .43 * Math.cos(i / 18 * 6.283)]), "#1d1040");
      const cap = (x, z) => fill(Array.from({ length: 14 }, (_, i) => [x, .43 + .2 * Math.sin(i / 14 * 6.283), z + .2 * Math.cos(i / 14 * 6.283)]), "#cdbfff");
      const spark = (x, y, z, q, on) => fill(Array.from({ length: 24 }, (_, i) => { const a = (i / 24) * 6.283, d = q * Math.pow(Math.pow(Math.abs(Math.cos(a)), .62) + Math.pow(Math.abs(Math.sin(a)), .62), -1.6); return on === "side" ? [x, y + d * Math.sin(a) * 1.2, z + d * Math.cos(a)] : [x + d * Math.cos(a), y + d * Math.sin(a), z]; }), "#8b66ff");
      for (const m of [1, -1]) if (seen(m, 0)) {
        const x = m * w; fill(side.map(([z, y]) => [x, y, z]), m > 0 ? "#ece5ff" : "#cfc1fb");
        fill([[x, .42, -2.75], [x, 1.12, -2.75], [x, 1.12, 3.0], [x, .42, 3.05]], m > 0 ? "#7a50f5" : "#6a3df0"); spark(x, 1.72, -1.1, .42, "side");
        fill([[x, 1.62, .75], [x, 2.34, .75], [x, 2.34, 1.32], [x, 1.62, 2.0]], "#38209a");
        for (const z of [-1.75, 1.95]) { wheel(x + m * .02, z); cap(x + m * .04, z); }
      }
      // roof, screen and bonnet
      fill([[-w, 2.58, -2.6], [w, 2.58, -2.6], [w, 2.6, 1.05], [-w, 2.6, 1.05]], "#ffffff"); fill([[-w, 2.6, 1.05], [w, 2.6, 1.05], [w, 2.45, 1.5], [-w, 2.45, 1.5]], "#f4efff");
      for (const z of [-1.9, -.6, .5]) fill([[-w * .82, 2.6, z], [w * .82, 2.6, z], [w * .82, 2.6, z + .16], [-w * .82, 2.6, z + .16]], "#dcd1ff");
      if (seen(0, 1)) { fill([[-w, 2.45, 1.5], [w, 2.45, 1.5], [w, 1.55, 2.25], [-w, 1.55, 2.25]], "#38209a"); fill([[-w, 1.55, 2.25], [w, 1.55, 2.25], [w, 1.3, 2.95], [-w, 1.3, 2.95]], "#ffffff"); fill([[-w, .42, 3.05], [w, .42, 3.05], [w, 1.3, 2.95], [-w, 1.3, 2.95]], "#e4dbff"); }
      if (seen(0, -1)) {
        const z = -2.76, rr = (x0, y0, x1, y1, r) => { const out = [], add = (cx, cyy, a0) => { for (let i = 0; i <= 5; i++) { const a = a0 + (i / 5) * Math.PI / 2; out.push([cx + r * Math.cos(a), cyy + r * Math.sin(a), z]); } }; add(x1 - r, y1 - r, 0); add(x0 + r, y1 - r, Math.PI / 2); add(x0 + r, y0 + r, Math.PI); add(x1 - r, y0 + r, Math.PI * 1.5); return out; };
        for (const x of [-.8, .8]) fill([[x - .19, 0, -2.5], [x + .19, 0, -2.5], [x + .19, .6, -2.5], [x - .19, .6, -2.5]], "#1d1040");
        fill([[-w, 2.35, -2.75], [w, 2.35, -2.75], [w, 2.58, -2.6], [-w, 2.58, -2.6]], "#faf8ff");
        fill(rr(-w, .42, w, 2.42, .16), "#f5f1ff"); fill([[-w, .42, z], [w, .42, z], [w, .62, z], [-w, .62, z]], "#a893ef");
        for (const m of [-1, 1]) { fill(rr(m > 0 ? .1 : -.88, 1.5, m > 0 ? .88 : -.1, 2.22, .12), "#3d23a6"); fill([[m * .2, 1.62, z], [m * .42, 1.62, z], [m * .74, 2.14, z], [m * .52, 2.14, z]], "rgba(255,255,255,.2)"); }
        fill([[-.02, 1.16, z], [.02, 1.16, z], [.02, 2.36, z], [-.02, 2.36, z]], "#c9bbf8"); fill([[-.02, .62, z], [.02, .62, z], [.02, 1.16, z], [-.02, 1.16, z]], "#5429cf");
        fill([[-w, .6, z], [w, .6, z], [w, 1.16, z], [-w, 1.16, z]], "#7a50f5");
        fill(rr(-.32, .68, .32, .9, .04), "#ffffff");
        for (const m of [-1, 1]) { const b = o.brake; c.save(); c.shadowColor = `rgba(255,84,120,${b})`; c.shadowBlur = 46 * b; fill(rr(m > 0 ? .86 : -1.03, .74, m > 0 ? 1.03 : -.86, 1.42, .05), css(mix(rgb("#e0557b"), rgb("#ff6d8c"), b))); c.restore(); }
      }
    }
    const list = things.map((e) => ({ e, v: view(e.x, 0, e.z) })).filter(({ v }) => v[2] > 3 && Math.abs(v[0]) < v[2] * .62 + 9 && v[2] < 250).map((q) => ({ ...q, d: Math.hypot(q.v[0], q.v[2]) }));
    const dest = { x: HOME.x, z: HOME.z, a: -Math.PI / 2, w: 10.4, d: 8, h: 5.4, rise: 3.2, wall: [255, 255, 255], roof: rgb("#7a50f5"), lit: .9 }, dv = view(dest.x, 0, dest.z);
    if (dv[2] > 3 && dv[2] < 250) list.push({ e: { ...dest, kind: "house" }, v: dv, d: Math.hypot(dv[0], dv[2]) });
    const vv = view(van.x, 0, van.z); list.push({ e: { kind: "van" }, d: Math.hypot(vv[0], vv[2]) });
    list.sort((a, b) => b.d - a.d);
    for (const { e, d } of list) { if (e.kind === "van") drawVan(); else if (e.kind === "house") house(e, fog(d)); else tree(e, fog(d)); }

    /* speed: thin lights streaming out of the vanishing point */
    if (o.rush > .01) for (let i = 0; i < 26; i++) {
      const a = rand(i, 3) * Math.PI, z = 1 - ((t * (1.1 + rand(i, 5)) + rand(i, 7)) % 1), r0 = 170 / (z + .1), r1 = 170 / (z + .03), x0 = W / 2 + Math.cos(a) * r0, y0 = horizon + 40 + Math.sin(a) * r0 * 1.3;
      if (Math.abs(Math.cos(a)) < .45) continue; // low and to the sides, clear of the words
      c.strokeStyle = `rgba(255,255,255,${.5 * o.rush * (1 - z)})`; c.lineWidth = 1 + 4 * (1 - z); c.lineCap = "round"; c.beginPath(); c.moveTo(x0, y0); c.lineTo(W / 2 + Math.cos(a) * r1, horizon + 40 + Math.sin(a) * r1 * 1.3); c.stroke();
    }
    const [hx, hy] = dv[2] > 3 ? proj(view(dest.x, dest.h + dest.rise + 1.2, dest.z)) : [-999, -999];
    return { pin: [hx, hy, dv[2]] };
  };
  window.WORLD = { at, G, LANE, STOP: (() => { let q = 0; path.forEach((p, i) => { if (Math.abs(p.x - 2 * G) < .01 && p.z <= HOME.z - 1) q = i / 2; }); return q; })() };
})();
