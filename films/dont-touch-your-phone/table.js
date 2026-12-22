/** The dinner table, seen from above. Everything returns an SVG string drawn around its own origin. */
window.TABLE = (() => {
  const rnd = (seed) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const f = (n) => n.toFixed(1), TAU = Math.PI * 2;
  const svg = (inner, id = "") => `<svg ${id ? `id="${id}"` : ""} width="1" height="1">${inner}</svg>`;

  /** Planks across the table, with a little grain. */
  function wood(w, h) {
    const r = rnd(4), tones = ["#8f4f36", "#96553a", "#88492f", "#9a5a3e", "#8c4c33"], ph = 236;
    let s = "";
    for (let y = 0, i = 0; y < h; y += ph, i++) {
      s += `<rect x="0" y="${y}" width="${w}" height="${ph}" fill="${tones[i % 5]}"/>`;
      for (let k = 0; k < 9; k++) { const yy = y + 14 + r() * (ph - 28), a = r() * 16 - 8, x0 = r() * w * 0.7, l = 300 + r() * 900; s += `<path d="M${f(x0)} ${f(yy)} q${f(l / 2)} ${f(a)} ${f(l)} 0" stroke="#6d3521" stroke-opacity="${f(0.12 + r() * 0.22)}" stroke-width="${f(2 + r() * 4)}" fill="none" stroke-linecap="round"/>`; }
      const kx = r() * w, ky = y + ph * (0.3 + r() * 0.4); s += `<g fill="none" stroke="#5e2c1b" stroke-opacity=".28" stroke-width="4"><ellipse cx="${f(kx)}" cy="${f(ky)}" rx="26" ry="11"/><ellipse cx="${f(kx)}" cy="${f(ky)}" rx="46" ry="21"/></g>`;
      s += `<rect x="0" y="${y + ph - 5}" width="${w}" height="5" fill="#54261a" fill-opacity=".55"/><rect x="0" y="${y}" width="${w}" height="3" fill="#ffd9a8" fill-opacity=".12"/>`;
    }
    return `<svg width="${w}" height="${h}">${s}</svg>`;
  }

  const plate = (R, rim = "#fffaf1", ring = "#d8cbea") => `<circle r="${R}" fill="${rim}"/><circle r="${R * 0.93}" fill="none" stroke="${ring}" stroke-width="${R * 0.03}"/><circle r="${R * 0.72}" fill="#efe4d6"/><circle r="${R * 0.7}" fill="#f8f0e5"/><path d="M${-R * 0.82} ${-R * 0.34} A${R * 0.89} ${R * 0.89} 0 0 1 ${-R * 0.2} ${-R * 0.865}" fill="none" stroke="#fff" stroke-width="${R * 0.05}" stroke-linecap="round" opacity=".9"/>`;
  const leaf = (x, y, a, s, c = "#3f9a55", v = "#2c7a40") => `<g transform="translate(${f(x)} ${f(y)}) rotate(${f(a)}) scale(${s})"><path d="M0 -30 C24 -18 24 16 0 32 C-24 16 -24 -18 0 -30Z" fill="${c}"/><path d="M0 -22 V24" stroke="${v}" stroke-width="3" stroke-linecap="round"/></g>`;

  /** Spaghetti: a nest of strands, with sauce, meatballs and basil. `left` is how much is still on the plate. */
  function pasta(R, left, seed = 9) {
    const r = rnd(seed), n = Math.round(150 * left), S = R * 0.62 * (0.55 + 0.45 * left), ox = left < 1 ? R * 0.14 : 0, oy = left < 1 ? R * 0.1 : 0, tones = ["#e8ac3c", "#f3c255", "#f9d274", "#eeb648"];
    let s = "";
    if (left < 1) for (let i = 0; i < 9; i++) { const a = r() * TAU, q = R * (0.3 + 0.3 * r()); s += `<path d="M${f(Math.cos(a) * q)} ${f(Math.sin(a) * q)} q${f(r() * 60 - 30)} ${f(r() * 60 - 30)} ${f(r() * 90 - 45)} ${f(r() * 90 - 45)}" stroke="#d3502f" stroke-opacity=".35" stroke-width="12" fill="none" stroke-linecap="round"/>`; }
    s += `<g transform="translate(${f(ox)} ${f(oy)})"><circle r="${f(S * 0.96)}" fill="#c98a28"/>`;
    for (let i = 0; i < n; i++) {
      const q = S * Math.sqrt(r()) * 0.86, a = r() * TAU, cx = Math.cos(a) * q * 0.55, cy = Math.sin(a) * q * 0.55, rad = Math.min(S * 0.3 + r() * S * 0.55, S * 1.02 - Math.hypot(cx, cy)), b = r() * TAU, sw = 1 + r() * 2.2;
      s += `<path d="M${f(cx + Math.cos(b) * rad)} ${f(cy + Math.sin(b) * rad)} A${f(rad)} ${f(rad * (0.8 + r() * 0.2))} ${f(r() * 180)} ${sw > 2 ? 1 : 0} 1 ${f(cx + Math.cos(b + sw) * rad)} ${f(cy + Math.sin(b + sw) * rad)}" stroke="${tones[i % 4]}" stroke-width="${f(R * 0.032)}" fill="none" stroke-linecap="round"/>`;
    }
    const k = S / (R * 0.62);
    s += `<path d="M${f(-S * 0.5)} ${f(-S * 0.1)} C${f(-S * 0.55)} ${f(-S * 0.6)} ${f(S * 0.1)} ${f(-S * 0.62)} ${f(S * 0.34)} ${f(-S * 0.36)} C${f(S * 0.66)} ${f(-S * 0.1)} ${f(S * 0.5)} ${f(S * 0.4)} ${f(S * 0.1)} ${f(S * 0.42)} C${f(-S * 0.2)} ${f(S * 0.62)} ${f(-S * 0.5)} ${f(S * 0.3)} ${f(-S * 0.5)} ${f(-S * 0.1)}Z" fill="#cf3f22"/><path d="M${f(-S * 0.34)} ${f(-S * 0.2)} C${f(-S * 0.2)} ${f(-S * 0.46)} ${f(S * 0.1)} ${f(-S * 0.44)} ${f(S * 0.22)} ${f(-S * 0.3)}" stroke="#ec6a45" stroke-width="${f(S * 0.07)}" fill="none" stroke-linecap="round"/>`;
    const balls = left < 1 ? [[0.12, 0.1]] : [[-0.2, -0.1], [0.24, -0.12], [0.02, 0.22]];
    for (const [x, y] of balls) s += `<g transform="translate(${f(x * S)} ${f(y * S)})"><circle r="${f(R * 0.115)}" fill="#6f3220"/><circle cx="-4" cy="-5" r="${f(R * 0.09)}" fill="#874331"/><circle cx="${f(-R * 0.035)}" cy="${f(-R * 0.045)}" r="${f(R * 0.024)}" fill="#c07a5c"/></g>`;
    s += leaf(-S * 0.02, -S * 0.3, 40, k * R / 300) + leaf(S * 0.16, -S * 0.36, 110, (k * R) / 340, "#4fae66");
    return s + "</g>";
  }

  function salad(R) {
    const r = rnd(21), g = ["#4c9f52", "#67b85e", "#8acb6b", "#3b8748", "#a9d97f"];
    let s = `<circle r="${R}" fill="#2f7f86"/><circle r="${R * 0.93}" fill="#3d98a0"/><circle r="${R * 0.84}" fill="#24646a"/>`;
    for (let i = 0; i < 46; i++) { const a = r() * TAU, q = R * 0.66 * Math.sqrt(r()); s += leaf(Math.cos(a) * q, Math.sin(a) * q, r() * 360, (R / 200) * (0.9 + r() * 0.7), g[i % 5], "#ffffff55"); }
    for (let i = 0; i < 7; i++) { const a = (i / 7) * TAU + 0.4, q = R * (0.25 + 0.3 * r()); s += i % 2 ? `<g transform="translate(${f(Math.cos(a) * q)} ${f(Math.sin(a) * q)})"><circle r="${R * 0.13}" fill="#7dc36b"/><circle r="${R * 0.108}" fill="#dff3c4"/><circle r="${R * 0.05}" fill="#c3e6a2"/></g>` : `<g transform="translate(${f(Math.cos(a) * q)} ${f(Math.sin(a) * q)})"><circle r="${R * 0.12}" fill="#d63a2c"/><circle cx="-5" cy="-6" r="${R * 0.035}" fill="#ff9d86"/></g>`; }
    return s;
  }

  const bread = () => `<rect x="-210" y="-105" width="420" height="210" rx="42" fill="#c98a52"/><rect x="-210" y="-105" width="420" height="200" rx="42" fill="#dba067"/>${[-130, -45, 42, 128].map((x, i) => `<g transform="translate(${x} ${i % 2 ? 6 : -6}) rotate(${[-12, 6, -5, 14][i]})"><ellipse rx="52" ry="76" fill="#b5692c"/><ellipse rx="42" ry="65" fill="#fbe3b4"/><circle cx="-12" cy="-22" r="6" fill="#ecc98c"/><circle cx="14" cy="8" r="8" fill="#ecc98c"/><circle cx="-8" cy="30" r="5" fill="#ecc98c"/></g>`).join("")}`;
  const fork = () => `<g fill="#e9e6f2"><path d="M-9 70 L-7 330 Q0 346 7 330 L9 70Z"/><path d="M-32 -60 V20 C-32 64 -12 74 0 76 C12 74 32 64 32 20 V-60 H22 V12 H15 V-60 H5 V12 H-5 V-60 H-15 V12 H-22 V-60Z"/></g><path d="M-3 90 L-2 320" stroke="#fff" stroke-width="4" stroke-linecap="round"/>`;
  /** A child's drawing of the family outside the house, with the crayons still out. */
  const drawing = () => `<rect x="-190" y="-150" width="380" height="300" rx="6" fill="#fffdf7"/><g fill="none" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"><path d="M-150 96 q40 -9 80 0 t80 0 t80 0 t60 -2" stroke="#4fae66"/><path d="M-108 90 V-4 H12 V90" stroke="#6838ef"/><path d="M-126 2 L-48 -66 L30 2" stroke="#f0764f"/><path d="M-66 90 V44 H-34 V90" stroke="#3b82d6"/><circle cx="122" cy="-86" r="28" stroke="#f5b921"/><path d="M122 -132 V-146 M122 -40 V-26 M76 -86 H62 M168 -86 H180 M89 -119 L79 -129 M155 -53 L165 -43" stroke="#f5b921"/><circle cx="66" cy="14" r="15" stroke="#d6528a"/><path d="M66 30 V66 M66 66 L52 90 M66 66 L80 90 M44 44 H88" stroke="#d6528a"/><circle cx="128" cy="34" r="12" stroke="#2a9d8f"/><path d="M128 47 V72 M128 72 L117 92 M128 72 L139 92 M88 44 L110 58 H146" stroke="#2a9d8f"/></g>`;
  const crayon = (c, d) => `<rect x="-13" y="-70" width="26" height="140" rx="5" fill="${c}"/><path d="M-13 -66 L-5 -96 H5 L13 -66Z" fill="${c}"/><rect x="-13" y="-46" width="26" height="92" fill="${d}"/><rect x="-9" y="-70" width="5" height="136" fill="#fff" fill-opacity=".35"/>`;
  const candle = () => `<circle r="86" fill="#f7efe6" fill-opacity=".55"/><circle r="74" fill="#fff4dd"/><circle r="60" fill="#ffe3a8"/><circle r="34" fill="#ffd071"/>`;
  const napkin = () => `<path d="M-120 -150 H120 V150 H-120Z" fill="#7d67d8"/><path d="M-120 -150 H20 V150 H-120Z" fill="#8f7ae4"/><path d="M-104 -134 H104 V134 H-104Z" fill="none" stroke="#fff" stroke-opacity=".4" stroke-width="4" stroke-dasharray="14 12"/>`;

  /** A drink from above: rim, liquid, ice or bubbles. */
  const drink = (R, a, b, ice = true) => `<circle r="${R}" fill="#fff" fill-opacity=".34"/><circle r="${R}" fill="none" stroke="#fff" stroke-opacity=".9" stroke-width="7"/><circle r="${R * 0.86}" fill="${a}"/><circle r="${R * 0.86}" fill="none" stroke="${b}" stroke-width="6"/>${ice ? `<g fill="#fff" fill-opacity=".42" stroke="#fff" stroke-opacity=".55" stroke-width="3"><rect x="${-R * 0.5}" y="${-R * 0.42}" width="${R * 0.46}" height="${R * 0.46}" rx="9" transform="rotate(-16)"/><rect x="${R * 0.04}" y="${-R * 0.12}" width="${R * 0.44}" height="${R * 0.44}" rx="9" transform="rotate(24)"/></g>` : ""}<path d="M${-R * 0.7} ${-R * 0.5} A${R * 0.86} ${R * 0.86} 0 0 1 ${-R * 0.1} ${-R * 0.85}" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" opacity=".85"/>`;

  /** A right hand reaching, palm down. The origin is the tip of the index finger; the arm comes from below. */
  function reach(k, { skin, shade, nail, sleeve, sleeve2 }) {
    const fingers = [[214, 196, 196, 360, 58], [150, 118, 140, 330, 64], [78, 74, 80, 320, 66], [0, 32, 14, 320, 66]];
    const thumb = `M36 470 C-30 430 -74 380 -112 306`;
    return `<g transform="scale(${k})">
      <path d="M22 640 L10 1700 H262 L212 640Z" fill="${sleeve}"/><path d="M212 640 L262 1700 H206 L170 640Z" fill="${sleeve2}"/>
      <path d="M44 520 L38 690 H196 L188 520Z" fill="${skin}"/>
      <path d="${thumb}" stroke="${shade}" stroke-width="80" fill="none" stroke-linecap="round"/><path d="${thumb}" stroke="${skin}" stroke-width="70" fill="none" stroke-linecap="round"/>
      ${fingers.map(([x1, y1, x2, y2, w]) => `<path d="M${x1} ${y1} L${x2} ${y2}" stroke="${shade}" stroke-width="${w + 8}" stroke-linecap="round"/><path d="M${x1} ${y1} L${x2} ${y2}" stroke="${skin}" stroke-width="${w}" stroke-linecap="round"/>`).join("")}
      <path d="M-20 316 C-24 420 6 500 26 700 H208 C204 560 236 450 226 352 C210 300 -10 280 -20 316Z" fill="${skin}"/>
      <g stroke="${shade}" stroke-width="7" stroke-linecap="round" fill="none" opacity=".75"><path d="M6 322 q12 10 26 2 M72 318 q12 10 26 2 M134 330 q12 9 24 2 M188 356 q10 8 22 0"/><path d="M-6 178 q12 7 24 0 M68 196 q12 7 24 0 M134 232 q12 7 22 0"/></g>
      ${[[0, 20, 0], [78, 62, 0], [151, 106, 3], [215, 184, 6]].map(([x, y, a]) => `<rect x="${x - 19}" y="${y - 22}" width="38" height="46" rx="18" fill="${nail}" transform="rotate(${a} ${x} ${y})"/>`).join("")}<rect x="-128" y="276" width="36" height="46" rx="17" fill="${nail}" transform="rotate(-28 -110 300)"/>
      <path d="M8 628 H222 V702 H4Z" fill="${sleeve2}"/><g stroke="${sleeve}" stroke-width="7">${Array.from({ length: 9 }, (_, i) => `<path d="M${24 + i * 23} 634 V696"/>`).join("")}</g></g>`;
  }

  /** A hand round a glass, from above. The origin is the glass; the arm comes from below. */
  function toast(k, R, { skin, shade, nail, sleeve, sleeve2 }, glass) {
    const q = R + 24, pt = (d, rr = q) => [Math.sin((d * Math.PI) / 180) * rr, -Math.cos((d * Math.PI) / 180) * rr];
    const arc = (a, b, rr, w, c) => { const [x1, y1] = pt(a, rr), [x2, y2] = pt(b, rr); return `<path d="M${f(x1)} ${f(y1)} A${rr} ${rr} 0 0 1 ${f(x2)} ${f(y2)}" stroke="${c}" stroke-width="${w}" fill="none" stroke-linecap="round"/>`; };
    const [tx, ty] = pt(-66), [fx, fy] = pt(38);
    return `<g transform="scale(${k})">
      <path d="M-86 ${q + 250} L-116 1700 H146 L102 ${q + 250}Z" fill="${sleeve}"/><path d="M102 ${q + 250} L146 1700 H92 L62 ${q + 250}Z" fill="${sleeve2}"/>
      <path d="M${f(-q * 0.86)} ${f(q * 0.5)} C-120 ${q + 90} -76 ${q + 150} -74 ${q + 290} H88 C90 ${q + 150} 150 ${q + 80} ${f(q * 0.98)} ${f(q * 0.36)} Z" fill="${skin}"/>
      ${glass}
      ${arc(38, 116, q + 2, 66, shade)}${arc(38, 118, q, 58, skin)}${arc(58, 122, q + 34, 58, shade)}${arc(60, 126, q + 32, 52, skin)}
      ${arc(-124, -66, q, 66, shade).replace("0 0 1", "0 0 1")}${arc(-126, -66, q, 58, skin)}
      <path d="M${f(-q * 0.94)} ${f(q * 0.66)} C-60 ${q + 70} 60 ${q + 70} ${f(q * 1.06)} ${f(q * 0.62)} L90 ${q + 200} H-76Z" fill="${skin}"/>
      <rect x="-17" y="-20" width="34" height="42" rx="16" fill="${nail}" transform="translate(${f(tx)} ${f(ty)}) rotate(24)"/><rect x="-16" y="-20" width="32" height="40" rx="15" fill="${nail}" transform="translate(${f(fx)} ${f(fy)}) rotate(-52)"/>
      <path d="M-96 ${q + 236} H112 V${q + 306} H-98Z" fill="${sleeve2}"/><g stroke="${sleeve}" stroke-width="7">${Array.from({ length: 9 }, (_, i) => `<path d="M${-78 + i * 22} ${q + 242} V${q + 300}"/>`).join("")}</g></g>`;
  }
  return { rnd, svg, wood, plate, pasta, salad, bread, fork, drawing, crayon, candle, napkin, drink, reach, toast };
})();
