/**
 * The street: one long SVG world that the whole film happens above. Every colour is a CSS variable, so film.js
 * can move the same houses from night to morning to dusk. World units are pixels at zoom 1; the ground is y = 0
 * and up is negative.
 */
(() => {
  const V = (name) => `var(--${name})`;
  const rect = (x, y, w, h, fill, r = 0, more = "") => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${more}/>`;
  const poly = (pts, fill, more = "") => `<polygon points="${pts.map((p) => p.join(",")).join(" ")}" fill="${fill}" ${more}/>`;

  /** A small seeded generator: the same street on every frame and every render. */
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  /** A framed window. `lit` names the variable that holds how bright its room is. */
  function win(x, y, w, h, lit, { shutters = false, box = false, cols = 2 } = {}) {
    let s = "";
    if (shutters) s += rect(x - 17, y - 2, 13, h + 4, V("door2"), 2) + rect(x + w + 4, y - 2, 13, h + 4, V("door2"), 2);
    s += rect(x - 5, y - 5, w + 10, h + 10, V("trim"), 3);
    s += rect(x, y, w, h, V("glass"), 1);
    s += poly([[x + w * 0.55, y], [x + w * 0.8, y], [x + w * 0.3, y + h], [x + w * 0.05, y + h]], "#fff", `opacity="${V("sheen")}"`);
    s += `<g style="opacity:${V(lit)}">${rect(x, y, w, h, "url(#lamp)", 1)}</g>`;
    for (let i = 1; i < cols; i++) s += rect(x + (w / cols) * i - 1.5, y, 3, h, V("trim"));
    s += rect(x, y + h * 0.45, w, 3, V("trim"));
    s += rect(x - 9, y + h + 5, w + 18, 6, V("trim"), 2);
    if (box) {
      s += rect(x - 4, y + h + 11, w + 8, 12, V("door2"), 2);
      for (let i = 0; i < w / 9; i++) s += `<circle cx="${x + 3 + i * 9}" cy="${y + h + 9 - (i % 2) * 3}" r="5.5" fill="${i % 3 ? V("leaf") : V("flower")}"/>`;
    }
    return s;
  }

  function door(x, y, w, h, color, lit) {
    return (
      rect(x - 6, y - 6, w + 12, h + 6, V("trim"), 3) +
      rect(x, y, w, h, V(color), 2) +
      rect(x + 7, y + 9, w - 14, h * 0.3, V("glass"), 2) +
      `<g style="opacity:${V(lit)}">${rect(x + 7, y + 9, w - 14, h * 0.3, "url(#lamp)", 2)}</g>` +
      rect(x + 7, y + h * 0.5, w - 14, h * 0.4, "#000", 2, 'opacity=".12"') +
      `<circle cx="${x + w - 8}" cy="${y + h * 0.53}" r="2.6" fill="#ffd98f"/>` +
      rect(x - 14, -8, w + 28, 8, V("step"), 1) +
      rect(x - 8, -15, w + 16, 7, V("step"), 1) +
      // The porch lamp, and the pool of light it throws
      rect(x + w + 13, y + 10, 8, 14, V("trim"), 2) +
      `<g style="opacity:${V("porch")}"><circle cx="${x + w + 17}" cy="${y + 18}" r="54" fill="url(#halo)"/><rect x="${x + w + 14}" y="${y + 12}" width="6" height="10" rx="2" fill="#ffe3a8"/></g>`
    );
  }

  const siding = (x, y, w, h) => {
    let s = "";
    for (let i = y + 13; i < y + h; i += 13) s += rect(x, i, w, 1.5, "#120a30", 0, 'opacity=".07"');
    return s;
  };
  const shingles = (x1, x2, y1, y2) => {
    let s = "";
    for (let y = y1 + 14; y < y2; y += 14) s += rect(x1, y, x2 - x1, 1.6, "#000", 0, 'opacity=".1"');
    return s;
  };

  /** Two storeys with a front gable and a porch: the owner's house has this shape. */
  function gableHouse(x, wall, lit, o = {}) {
    const w = 330, h = 262;
    const id = `g${Math.round(x)}`;
    let s = `<g transform="translate(${x} 0)">`;
    s += rect(62, -h - 118, 34, 80, V("chim"), 1) + rect(57, -h - 122, 44, 10, V("trim"), 1);
    s += rect(0, -h, w, h, V(wall)) + siding(0, -h, w, h);
    s += poly([[0, -h], [w / 2, -h - 128], [w, -h]], V(wall));
    s += `<clipPath id="${id}"><polygon points="0,${-h} ${w / 2},${-h - 128} ${w},${-h}"/></clipPath><g clip-path="url(#${id})">${siding(0, -h - 128, w, 128)}</g>`;
    s += poly([[-26, -h + 12], [w / 2, -h - 150], [w + 26, -h + 12], [w + 26, -h + 32], [w / 2, -h - 126], [-26, -h + 32]], V("roof"));
    s += poly([[-26, -h + 30], [w / 2, -h - 128], [w + 26, -h + 30], [w + 26, -h + 38], [w / 2, -h - 119], [-26, -h + 38]], V("trim"));
    s += `<circle cx="${w / 2}" cy="${-h - 44}" r="25" fill="${V("trim")}"/><circle cx="${w / 2}" cy="${-h - 44}" r="19" fill="${V("glass")}"/><rect x="${w / 2 - 1.5}" y="${-h - 63}" width="3" height="38" fill="${V("trim")}"/><rect x="${w / 2 - 19}" y="${-h - 45.5}" width="38" height="3" fill="${V("trim")}"/>`;
    s += win(40, -h + 32, 62, 78, o.up || lit, { shutters: true }) + win(134, -h + 32, 62, 78, o.up || lit, { shutters: true }) + win(228, -h + 32, 62, 78, lit, { shutters: true });
    s += rect(0, -h + 134, w, 5, V("trim"), 0, 'opacity=".8"');
    s += door(238, -100, 48, 100, o.door || "door", lit);
    s += poly([[214, -114], [262, -140], [310, -114], [310, -106], [214, -106]], V("roof"));
    if (o.owner) s += ownerWindow(36, -108, 166, 80);
    else s += win(40, -98, 142, 66, lit, { cols: 3, box: true });
    // Light from the wide window falls on the lawn
    s += `<polygon points="36,-2 202,-2 262,30 -20,30" fill="url(#spill)" style="opacity:${V(lit)}"/>`;
    return s + "</g>";
  }

  /** The window the film goes in and out of: a kitchen table, a pendant lamp and someone still working. */
  function ownerWindow(x, y, w, h) {
    const cx = x + w / 2;
    let s = rect(x - 6, y - 6, w + 12, h + 12, V("trim"), 3) + rect(x, y, w, h, V("glass"), 1);
    s += `<clipPath id="ow"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath>`;
    s += `<g clip-path="url(#ow)" style="opacity:${V("ownerLit")}">`;
    s += rect(x, y, w, h, "url(#room)");
    s += rect(x + 14, y + 16, 26, 20, "#e79a4a", 1, 'opacity=".45"') + rect(x + 124, y + 12, 30, 34, "#d98438", 1, 'opacity=".35"') + rect(x + 124, y + 27, 30, 2, "#b86424", 0, 'opacity=".5"');
    s += rect(cx - 0.6, y, 1.2, 17, "#7a3b14") + `<path d="M${cx - 13} ${y + 25} Q${cx - 11} ${y + 16} ${cx} ${y + 16} Q${cx + 11} ${y + 16} ${cx + 13} ${y + 25} Z" fill="#8a4316"/><ellipse cx="${cx}" cy="${y + 25}" rx="12" ry="2.2" fill="#fffbe9"/>`;
    s += `<path d="M${cx - 13} ${y + 26} L${cx + 13} ${y + 26} L${cx + 46} ${y + h} L${cx - 46} ${y + h} Z" fill="#fff3cf" opacity=".35"/>`;
    s += `<g style="opacity:${V("person")}"><path d="M${cx + 8} ${y + h} C${cx + 8} ${y + 57} ${cx + 15} ${y + 52} ${cx + 25} ${y + 51} C${cx + 36} ${y + 52} ${cx + 44} ${y + 58} ${cx + 45} ${y + h} Z" fill="#5b2a3f"/><circle cx="${cx + 24}" cy="${y + 41}" r="9.5" fill="#4a2036"/><path d="M${cx + 13.5} ${y + 41} a10.5 10.5 0 0 1 21 -1 q2 9 -3 12 q-1 -8 -5 -12 q-7 3 -13 1Z" fill="#33142c"/><path d="M${cx + 14} ${y + 64} L${cx + 2} ${y + 61} L${cx + 3} ${y + 58} L${cx + 17} ${y + 59}Z" fill="#5b2a3f"/><rect x="${cx - 1}" y="${y + 52}" width="5" height="9" rx="1" transform="rotate(-14 ${cx + 1} ${y + 56})" fill="#efe8ff"/><circle cx="${cx + 1}" cy="${y + 56}" r="13" fill="url(#cool)" style="opacity:${V("buzz")}"/></g>`;
    s += rect(x + 22, y + 66, w - 34, 4, "#6e3217", 1) + rect(x + 34, y + 70, 4, 14, "#6e3217") + rect(x + w - 26, y + 70, 4, 14, "#6e3217");
    s += `<path d="M${x + 44} ${y + 66} v-8 h9 v8 Z" fill="#fff0d0" opacity=".8"/><path d="M${x + 53} ${y + 59.5} q5 0 5 3 q0 3 -5 3" fill="none" stroke="#fff0d0" stroke-width="1.3" opacity=".8"/>`;
    s += "</g>";
    s += rect(x + w / 3 - 1.5, y, 3, h, V("trim")) + rect(x + (w / 3) * 2 - 1.5, y, 3, h, V("trim"));
    s += rect(x - 10, y + h + 6, w + 20, 7, V("trim"), 2);
    return s;
  }

  /** A long low house with a side roof and a dormer. */
  function longHouse(x, wall, lit, o = {}) {
    const w = 420, h = 148;
    let s = `<g transform="translate(${x} 0)">`;
    s += rect(320, -h - 150, 36, 90, V("chim"), 1) + rect(315, -h - 154, 46, 10, V("trim"), 1);
    s += rect(0, -h, w, h, V(wall)) + siding(0, -h, w, h);
    s += poly([[-24, -h], [36, -h - 118], [w - 36, -h - 118], [w + 24, -h]], V("roof2")) + shingles(10, w - 10, -h - 118, -h - 4);
    s += rect(-24, -h - 3, w + 48, 10, V("trim"), 1);
    s += poly([[112, -h - 28], [112, -h - 82], [162, -h - 118], [212, -h - 82], [212, -h - 28]], V(wall));
    s += poly([[98, -h - 76], [162, -h - 126], [226, -h - 76], [226, -h - 64], [162, -h - 112], [98, -h - 64]], V("trim"));
    s += win(138, -h - 80, 48, 44, lit);
    s += win(34, -112, 92, 72, lit, { cols: 2, shutters: true, box: true });
    s += door(186, -108, 50, 108, o.door || "door2", lit);
    s += win(286, -112, 98, 72, lit, { cols: 2, shutters: true, box: true });
    s += `<polygon points="30,-2 130,-2 164,30 -6,30" fill="url(#spill)" style="opacity:${V(lit)}"/><polygon points="286,-2 384,-2 424,30 250,30" fill="url(#spill)" style="opacity:${V(lit)}"/>`;
    return s + "</g>";
  }

  /** Two volumes: a tall narrow gable beside a garage. */
  function splitHouse(x, wall, lit, o = {}) {
    let s = `<g transform="translate(${x} 0)">`;
    s += rect(190, -138, 214, 138, V(o.wall2 || wall)) + siding(190, -138, 214, 138);
    s += poly([[176, -138], [210, -206], [404, -206], [428, -138]], V("roof")) + rect(182, -141, 246, 9, V("trim"), 1);
    s += rect(224, -100, 156, 100, V("trim"), 3);
    for (let i = 0; i < 4; i++) s += rect(230, -94 + i * 24, 144, 21, V("garage"), 1);
    for (let i = 0; i < 4; i++) s += rect(236 + i * 35, -90, 28, 13, V("glass"), 1) + `<g style="opacity:${V(lit)}">${rect(236 + i * 35, -90, 28, 13, "url(#lamp)", 1)}</g>`;
    s += rect(0, -236, 200, 236, V(wall)) + siding(0, -236, 200, 236);
    s += poly([[0, -235], [100, -330], [200, -235]], V(wall));
    s += poly([[-20, -224], [100, -350], [220, -224], [220, -205], [100, -326], [-20, -205]], V("roof2"));
    s += poly([[-20, -206], [100, -327], [220, -206], [220, -198], [100, -319], [-20, -198]], V("trim"));
    s += win(68, -262, 64, 50, lit) + win(28, -188, 60, 66, lit, { shutters: false }) + win(112, -188, 60, 66, lit);
    s += door(28, -102, 48, 102, o.door || "door", lit);
    s += win(112, -96, 62, 60, lit, { box: true });
    return s + "</g>";
  }

  function tree(x, s, tone = 1) {
    const leaf = tone ? V("leaf") : V("leaf2");
    const blobs = [[0, -150, 52], [-36, -122, 40], [38, -120, 42], [-14, -188, 38], [22, -178, 36]];
    return `<g transform="translate(${x} 0) scale(${s})"><path d="M-7 0 L-5 -100 L5 -100 L8 0Z M-3 -70 L-28 -108 L-22 -110 L2 -80Z" fill="${V("trunk")}"/>${blobs.map(([a, b, r]) => `<circle cx="${a}" cy="${b}" r="${r}" fill="${leaf}"/>`).join("")}${blobs.map(([a, b, r]) => `<circle cx="${a - r * 0.25}" cy="${b - r * 0.28}" r="${r * 0.6}" fill="#fff" style="opacity:calc(${V("sheen")} * .26)"/>`).join("")}</g>`;
  }
  const cypress = (x, s) => `<g transform="translate(${x} 0) scale(${s})">${rect(-4, -24, 8, 24, V("trunk"))}<path d="M0 -210 C26 -150 30 -80 22 -18 Q0 -8 -22 -18 C-30 -80 -26 -150 0 -210Z" fill="${V("leaf2")}"/><path d="M-4 -190 C-20 -140 -22 -80 -16 -24 Q-8 -20 -4 -20Z" fill="#fff" style="opacity:calc(${V("sheen")} * .22)"/></g>`;
  const hedge = (x, w, h = 34) => { let s = rect(x, -h, w, h, V("leaf2"), 14); for (let i = 0; i < w / 26; i++) s += `<circle cx="${x + 14 + i * 26}" cy="${-h + 4 + (i % 2) * 3}" r="16" fill="${V("leaf2")}"/>`; return s; };
  const fence = (x, w) => { let s = rect(x, -30, w, 4, V("trim")) + rect(x, -14, w, 4, V("trim")); for (let i = 0; i <= w / 15; i++) s += `<path d="M${x + i * 15} 0 v-36 l4 -6 l4 6 v36Z" fill="${V("trim")}"/>`; return s; };
  const lamp = (x) => `<g transform="translate(${x} 34)">${rect(-3, -270, 6, 270, V("post"))}${rect(-7, -16, 14, 16, V("post"), 2)}<path d="M0 -270 q0 -22 26 -22" fill="none" stroke="${V("post")}" stroke-width="5"/><path d="M14 -293 h26 l5 13 h-36Z" fill="${V("post")}"/><g style="opacity:${V("lampOn")}"><polygon points="12,-280 42,-280 150,8 -96,8" fill="url(#beam)"/><circle cx="27" cy="-279" r="60" fill="url(#halo)"/><ellipse cx="27" cy="6" rx="124" ry="13" fill="#ffd694" opacity=".17"/><rect x="13" y="-281" width="28" height="4" rx="2" fill="#fff0c8"/></g></g>`;

  function car(x, body) {
    return `<g transform="translate(${x} 74)"><ellipse cx="105" cy="2" rx="118" ry="7" fill="#000" opacity=".22"/><path d="M6 -14 Q4 -44 30 -48 L52 -50 Q66 -80 92 -82 L138 -82 Q160 -80 176 -52 Q204 -48 208 -34 L208 -14Z" fill="${V(body)}"/><path d="M64 -51 Q74 -73 94 -74 H110 V-51Z M118 -74 H136 Q152 -72 164 -51 H118Z" fill="${V("glass")}"/>${[48, 164].map((c) => `<circle cx="${c}" cy="-13" r="18" fill="#120d24"/><circle cx="${c}" cy="-13" r="8" fill="${V("trim")}"/>`).join("")}<rect x="200" y="-40" width="8" height="9" rx="2" fill="#ffe7b0"/></g>`;
  }

  const DEFS = `<defs>
    <linearGradient id="lamp" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe0a0"/><stop offset="1" stop-color="#ffb65c"/></linearGradient>
    <radialGradient id="room" cx=".5" cy=".3" r=".8"><stop offset="0" stop-color="#ffedbd"/><stop offset=".45" stop-color="#ffc873"/><stop offset="1" stop-color="#ea9040"/></radialGradient>
    <radialGradient id="halo"><stop offset="0" stop-color="#ffd694" stop-opacity=".62"/><stop offset=".35" stop-color="#ffc26b" stop-opacity=".2"/><stop offset="1" stop-color="#ffb65c" stop-opacity="0"/></radialGradient>
    <radialGradient id="cool"><stop offset="0" stop-color="#d9ccff" stop-opacity=".95"/><stop offset="1" stop-color="#b39eff" stop-opacity="0"/></radialGradient>
    <linearGradient id="beam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffdca0" stop-opacity=".3"/><stop offset="1" stop-color="#ffdca0" stop-opacity="0"/></linearGradient>
    <linearGradient id="spill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffc97a" stop-opacity=".5"/><stop offset="1" stop-color="#ffc97a" stop-opacity="0"/></linearGradient>
  </defs>`;

  // Where each story lives. film.js points the camera at these.
  const PLACES = { owner: 1165, ownerWindow: [1000 + 36 + 83, -68], oak: 3210, erin: 5065, maria: 6765 };

  function street() {
    let back = "", s = "";
    // Trees behind the houses
    for (let x = -900; x < 9000; x += 150 + rnd() * 170) back += tree(x, 0.95 + rnd() * 0.55, rnd() > 0.5 ? 1 : 0);
    s += `<g opacity=".72">${back}</g>`;
    s += rect(-2000, 0, 12000, 34, V("lawn")) + rect(-2000, 30, 12000, 24, V("walk")) + rect(-2000, 52, 12000, 5, V("curb")) + rect(-2000, 57, 12000, 900, V("road"));
    for (let x = -1900; x < 9900; x += 130) s += rect(x, 118, 66, 5, V("walk"), 2, 'opacity=".5"');
    s += longHouse(-560, "wallB", "others") + splitHouse(-60, "wallC", "others") + longHouse(470, "wallA", "others", { door: "door" });
    s += gableHouse(1000, "wallO", "ownerRest", { owner: true, up: "othersOff" });
    s += splitHouse(1440, "wallB", "others", { wall2: "wallC" }) + longHouse(1960, "wallC", "othersB") + gableHouse(2520, "wallA", "others", { door: "door2" });
    s += longHouse(3000, "wallO", "oakLit", { door: "door" });
    s += splitHouse(3520, "wallA", "others") + gableHouse(4040, "wallC", "othersB") + longHouse(4400 + 20, "wallB", "others", { door: "door" });
    s += gableHouse(4900, "wallA", "erinLit", { door: "door" });
    s += splitHouse(5320, "wallC", "othersB") + longHouse(5840, "wallO", "others") + splitHouse(6340, "wallB", "others", { wall2: "wallA" });
    s += `<g transform="translate(-60 0)">${gableHouse(6860 - 200, "wallC", "mariaLit", { door: "door2" })}</g>`;
    s += longHouse(7060, "wallA", "others") + gableHouse(7560, "wallB", "othersB") + splitHouse(7980, "wallC", "others");
    // The house number the visit is at
    s += `<g transform="translate(3252 -92)">${rect(-1, -9, 27, 14, V("trim"), 3)}<text x="12.5" y="1.6" font-size="10.5" font-weight="700" text-anchor="middle" fill="${V("door")}">214</text></g>`;
    s += hedge(-120, 100) + hedge(900, 78) + fence(1344, 88) + hedge(1868, 80) + cypress(960, 0.95) + tree(1408, 1.05, 1) + cypress(2456, 1.1) + hedge(2866, 110) + tree(2925, 0.9) + fence(3436, 80) + cypress(3478, 0.9) + tree(3985, 1.1) + hedge(4376, 40) + tree(4868, 0.95, 0) + fence(5242, 74) + tree(5278, 0.85) + hedge(5744, 80) + cypress(5800, 1) + tree(6300, 1.05) + hedge(6528, 60) + cypress(6980, 0.92) + fence(6950, 100) + tree(7520, 1);
    for (const x of [-330, 830, 1390, 2410, 2895, 3960, 4845, 5760, 6560, 7490]) s += lamp(x);
    s += car(610, "carA") + car(2080, "carB") + car(4560, "carA") + car(7100, "carB");
    return `<svg width="1" height="1">${DEFS}${s}</svg>`;
  }

  /** Rolling hills and a far row of roofs, for depth. */
  function hills(kind) {
    const y = kind === "far" ? 210 : 120;
    let d = `M-1500 900 L-1500 ${-y}`;
    for (let x = -1500; x <= 6500; x += 20) d += ` L${x} ${(-y - Math.sin(x / 330 + (kind === "far" ? 1 : 0)) * 46 - Math.sin(x / 137) * 14 - Math.sin(x / 61) * 4).toFixed(1)}`;
    let s = `<path d="${d} L6500 900Z" fill="${V(kind === "far" ? "hillA" : "hillB")}"/>`;
    if (kind !== "far")
      for (let x = -1200; x < 6200; x += 70 + rnd() * 120) {
        const yy = -y - Math.sin(x / 330) * 46 - Math.sin(x / 137) * 14 + 16, w = 44 + rnd() * 40, h = 26 + rnd() * 26;
        s += rect(x, yy - h, w, h + 40, V("hillC")) + poly([[x - 5, yy - h], [x + w / 2, yy - h - 24 - rnd() * 12], [x + w + 5, yy - h]], V("hillC"));
        if (rnd() > 0.4) s += `<rect x="${x + w * 0.3}" y="${yy - h + 9}" width="7" height="9" fill="#ffc66f" style="opacity:var(--farLit)"/>`;
      }
    return `<svg width="1" height="1">${s}</svg>`;
  }

  window.STREET = { street, hills, PLACES };
})();
