/** The neighbourhood where the agent works: an isometric town at dusk, drawn once as SVG. u runs down-right, v down-left. */
window.TOWN = (() => {
  const U = 62, X = 0.866, rnd = window.TABLE.rnd;
  const iso = (u, v, z = 0) => [(u - v) * X * U, (u + v) * 0.5 * U - z * U];
  const pts = (...p) => p.map(([u, v, z]) => iso(u, v, z).map((n) => n.toFixed(1)).join(",")).join(" ");
  const poly = (fill, ...p) => `<polygon points="${pts(...p)}" fill="${fill}"/>`;
  const PITCH = 6, SPAN = 4; // a block is 5 units wide, then a 1-unit road
  /** The homes the story visits: the south-east corner of their lots faces us. */
  const HOMES = { job: [0.6, 0.6], luis: [-5.4, 0.6], priya: [6.6, 0.6], sam: [0.6, -5.4], dana: [0.6, 6.6] };
  const WALLS = [["#8d79c4", "#6b58a6"], ["#a588b8", "#7c6397"], ["#7f86c9", "#5f64a8"], ["#b18fae", "#876a8e"], ["#9a8fd0", "#7468b0"]], ROOFS = [["#4a3585", "#3a2870"], ["#5a3d86", "#482f70"], ["#3f3a86", "#302c70"], ["#6a4488", "#543470"]];

  function house(u, v, a, b, h, r, hero) {
    const [wl, wr] = hero === "job" ? ["#fff3dc", "#efcdb4"] : hero ? ["#e2d6f7", "#b9a6dc"] : WALLS[Math.floor(r() * 5)], [ra, rb] = hero === "job" ? ["#ff9d55", "#e6763a"] : hero ? ["#7a4bf0", "#5f33d0"] : ROOFS[Math.floor(r() * 4)], g = h + 0.95, e = 0.16, along = hero || r() > 0.5;
    let s = `<polygon points="${pts([u + 0.2, v + b, 0], [u + a, v + b, 0], [u + a, v, 0], [u + a + 1.1, v + 0.5, 0], [u + a + 1.1, v + b + 0.6, 0], [u + 0.9, v + b + 0.6, 0])}" fill="#0c0622" opacity=".3"/>`;
    s += poly(wl, [u, v + b, 0], [u + a, v + b, 0], [u + a, v + b, h], [u, v + b, h]) + poly(wr, [u + a, v + b, 0], [u + a, v, 0], [u + a, v, h], [u + a, v + b, h]);
    // Windows: on the left face (v + b) and the right face (u + a)
    const lit = () => (hero || r() > 0.42 ? (r() > 0.3 ? "#ffd487" : "#ffbf69") : "#2a1c58"), L = (p, w, z, q, c = lit()) => poly(c, [u + p, v + b + 0.01, z], [u + p + w, v + b + 0.01, z], [u + p + w, v + b + 0.01, z + q], [u + p, v + b + 0.01, z + q]), R = (p, w, z, q, c = lit()) => poly(c, [u + a + 0.01, v + p, z], [u + a + 0.01, v + p + w, z], [u + a + 0.01, v + p + w, z + q], [u + a + 0.01, v + p, z + q]);
    s += L(0.28, 0.5, 0.5, 0.55) + (hero ? L(a - 0.78, 0.5, 0.5, 0.55) + L(a / 2 - 0.22, 0.44, 0, 0.92, "#6838ef") : L(a - 0.7, 0.42, 0, 0.92, "#33235f")) + R(0.3, 0.52, 0.5, 0.55) + R(b - 0.82, 0.52, 0.5, 0.55);
    if (along) { // Ridge runs along u: the gable faces right
      const m = v + b / 2;
      s += poly(rb, [u - e, v - e, h - 0.08], [u + a + e, v - e, h - 0.08], [u + a + e, m, g], [u - e, m, g]) + poly(wr, [u + a, v + b, h], [u + a, v, h], [u + a, m, g - 0.1]) + poly(ra, [u - e, v + b + e, h - 0.12], [u + a + e, v + b + e, h - 0.12], [u + a + e, m, g], [u - e, m, g]) + `<polyline points="${pts([u - e, m, g], [u + a + e, m, g])}" stroke="#fff" stroke-opacity=".22" stroke-width="3" fill="none"/>`;
    } else {
      const m = u + a / 2;
      s += poly(ra, [u - e, v - e, h - 0.08], [u - e, v + b + e, h - 0.08], [m, v + b + e, g], [m, v - e, g]) + poly(wl, [u, v + b, h], [u + a, v + b, h], [m, v + b, g - 0.1]) + poly(rb, [u + a + e, v - e, h - 0.12], [u + a + e, v + b + e, h - 0.12], [m, v + b + e, g], [m, v - e, g]) + `<polyline points="${pts([m, v - e, g], [m, v + b + e, g])}" stroke="#fff" stroke-opacity=".2" stroke-width="3" fill="none"/>`;
    }
    const [cx, cy] = iso(u + a * 0.3, v + b * 0.28, g + 0.25);
    return s + `<path d="M${(cx - 9).toFixed(1)} ${cy.toFixed(1)} h18 v34 h-18z" fill="${wr}"/>`;
  }
  function tree(u, v, s, r) {
    const [x, y] = iso(u, v), c = [["#3f6f7d", "#548d90"], ["#4a6a8f", "#6385a5"], ["#5a5a9c", "#7675b8"]][Math.floor(r() * 3)];
    return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${s.toFixed(2)})"><ellipse cx="16" cy="4" rx="34" ry="14" fill="#0c0622" opacity=".3"/><rect x="-5" y="-26" width="10" height="28" rx="4" fill="#3a2550"/><ellipse cy="-54" rx="32" ry="38" fill="${c[0]}"/><ellipse cx="-8" cy="-62" rx="20" ry="24" fill="${c[1]}"/></g>`;
  }
  const lamp = (u, v) => { const [x, y] = iso(u, v); return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><ellipse rx="58" ry="29" fill="#ffcf87" opacity=".2"/><ellipse rx="30" ry="15" fill="#ffcf87" opacity=".25"/><path d="M0 0 V-74" stroke="#1d1240" stroke-width="5"/><circle cy="-78" r="22" fill="#ffd58f" opacity=".28"/><circle cy="-78" r="9" fill="#ffeac2"/></g>`; };

  function town() {
    const r = rnd(12), N = SPAN; let ground = "", items = [];
    ground += poly("#2a1c5a", [-N * PITCH - 9, -N * PITCH - 9, 0], [N * PITCH + 14, -N * PITCH - 9, 0], [N * PITCH + 14, N * PITCH + 14, 0], [-N * PITCH - 9, N * PITCH + 14, 0]);
    for (let i = -N; i <= N; i++) for (let j = -N; j <= N; j++) {
      const u = i * PITCH, v = j * PITCH;
      ground += poly("#8c7bc0", [u - 0.16, v - 0.16, 0], [u + 5.16, v - 0.16, 0], [u + 5.16, v + 5.16, 0], [u - 0.16, v + 5.16, 0]) + poly(["#476a86", "#4b6590", "#43708a"][Math.floor(r() * 3)], [u + 0.2, v + 0.2, 0], [u + 4.8, v + 0.2, 0], [u + 4.8, v + 4.8, 0], [u + 0.2, v + 4.8, 0]);
      const hero = Object.values(HOMES).some(([a, b]) => Math.abs(a - 0.6 - u) < 0.1 && Math.abs(b - 0.6 - v) < 0.1), main = i === 0 && j === 0;
      if (hero) { items.push([u + v + 4, house(u + 0.9, v + 0.9, 3, 2.7, 1.9, r, main ? "job" : "home")]); ground += poly("#b9abd9", [u + 2.1, v + 3.6, 0], [u + 2.7, v + 3.6, 0], [u + 2.7, v + 5.1, 0], [u + 2.1, v + 5.1, 0]); for (const [a, b] of [[4.4, 0.8], [0.7, 4.4], [4.4, 4.4]]) items.push([u + a + v + b, tree(u + a, v + b, 0.8, r)]); }
      else {
        const lay = r();
        for (const [a, b, w, d] of lay > 0.5 ? [[0.5, 0.5, 1.9, 1.7], [2.8, 0.6, 1.8, 1.8], [0.6, 2.8, 1.8, 1.7], [2.9, 2.8, 1.8, 1.7]] : [[0.5, 0.6, 2.2, 1.8], [3.0, 0.5, 1.6, 2.0], [0.6, 2.9, 1.8, 1.6]]) items.push([u + v + a + b + (w + d) / 2, house(u + a, v + b, w, d, 1.15 + r() * 0.7, r)]);
        if (lay <= 0.5) for (const [a, b] of [[3.2, 3.4], [4.3, 3.9], [3.4, 4.4]]) items.push([u + v + a + b, tree(u + a, v + b, 0.7 + r() * 0.35, r)]);
        items.push([u + v + 5, tree(u + 2.55, v + 2.5, 0.6, r)]);
      }
      items.push([u + v + 10.2, lamp(u + 5.05, v + 5.05)]);
    }
    for (let i = -N; i <= N; i++) { const c = i * PITCH + 5.5; ground += `<g stroke="#8f7fd0" stroke-opacity=".5" stroke-width="4" stroke-dasharray="26 24"><polyline points="${pts([c, -N * PITCH - 8, 0], [c, N * PITCH + 12, 0])}"/><polyline points="${pts([-N * PITCH - 8, c, 0], [N * PITCH + 12, c, 0])}"/></g>`; }
    items.sort((a, b) => a[0] - b[0]);
    return `<svg width="1" height="1">${ground}${items.map((x) => x[1]).join("")}<g id="route"></g></svg>`;
  }
  /** Where a pin stands: just above the home's roof. */
  const above = (k) => { const [u, v] = HOMES[k]; return iso(u + 1.8, v + 1.7, 2.9); };
  /** Along the road from Priya's door to the job's door. */
  const ROUTE = [[8.4, 3.6], [8.4, 5.5], [2.4, 5.5], [2.4, 3.6]].map(([u, v]) => iso(u, v).join(",")).join(" ");
  return { iso, town, above, HOMES, ROUTE };
})();
