/* Act 3, 110–161 s: growth. Keep them, fill the days, win commercial, hire. */
const crop = { cx: 268, cy: 66, cw: 1172, ch: 640 }, appAt = (n, c = crop) => appWindow([n], 1440, 900, mid, { fx: c.cx + c.cw / 2, fy: c.cy + c.ch / 2, z: 1.2, ay: 1900, rx: 26 }, c);
const retWin = appAt("ret-home"), planWin = appAt("ret-plans", { ...crop, cy: 146, ch: 206 }), mktWin = appAt("mkt-home"), podWin = appAt("mkt-results"), yesWin = appAt("mkt-campaigns");
const proWin = appAt("pro-today", { ...crop, cy: 200, ch: 640 }), mailWin = appAt("pro-compose", { ...crop, ch: 720 }), backWin = appAt("pro-replies"), appWin = appAt("applicants", { ...crop, ch: 780 }), ivWin = appAt("interviews", { ...crop, cy: 196, ch: 214 });
const spotted = ["Northside Strength", "Cedar County"].map((n) => piece("pro-spotted", (d) => { let e = T(d, n); while (!/Dismiss/.test(e.textContent)) e = e.parentElement; return e; }, { width: 520, z: 1.72, r: 18, parent: top_, crop: 66 }));
/** A window arrives, breathes and goes. */
const pass = (q, t0, t1, { ay = 640, ax = CX, z = 1.42, z1 = z * 1.05, rx = 5, ry = 0, out = { ay: -1400 }, ...o } = {}) => { during(q.plane, t0 - .05, t1 + .6); q.cam.go(t0, 1.1, { ay, ax, z, rx, ry, ...o }, "expo"); if (t1 - t0 > 1.6) q.cam.go(t0 + 1.12, t1 - t0 - 1.15, { z: z1, rx: 0, ry: ry * .4 }, "soft"); q.cam.go(t1, .5, out, "in"); fast([t0, t0 + .8], [t1, t1 + .5]); };
ACTS.push(() => {
  /* 112–122 · retention */
  opener("retention", 110.1, 111.95, 121.95); say(112.05, 113.85, "Then, *growth.*", { y: 440, size: 200, at: [112.05, 113.0] });
  pass(retWin, 113.95, 116.85, { ay: 650, z: 1.36 }); say(114.2, 116.7, "Look after who *you_already_have.*", { x: 150, y: 58, size: 84, at: [114.4, 114.7, 115.0, 115.5] });
  pass(planWin, 116.95, 121.6, { ay: 440, z: 1.5, out: { ay: 1900 } }); say(117.0, 118.85, "Plans *keep_running.*", { x: 100, y: 58, size: 92, at: [117.8, 118.2] });
  drop(sms("out", "Hi Joy! We’d love to have you back. Your old Friday spot is open.", "Retention drafted this"), 760, 830, 118.95, 121.6, { from: { y: 260, r: -4 } }); drop(chip("Waits for your yes", "hand-palm"), 1330, 850, 119.9, 121.6, { from: { x: 260 }, ph: 2 }); say(118.95, 121.6, "Past clients, *invited_back.*", { x: 100, y: 58, size: 92, at: [120.3, 120.8, 121.0] });
  /* 124–134 · marketing */
  opener("marketing", 122.2, 123.75, 134.35); during(mktWin.plane, 123.8, 130.3); mktWin.cam.go(123.9, 1.1, { ay: 640, z: 1.4, rx: 5 }, "expo"); mktWin.cam.go(125.9, 1.0, { fx: 590, fy: 396, z: 2.35, ay: 540, rx: 0 }); mktWin.cam.go(128.55, .9, { fx: 1100, fy: 430, z: 2.1 }); mktWin.cam.go(129.9, .45, { ay: -1600 }, "in");
  say(124.3, 125.8, "It watches *your_calendar.*", { x: 130, y: 52, size: 88, at: [124.35, 124.45, 124.9] });
  [[436, 127.0], [523, 127.2], [695, 127.4]].forEach(([x, t]) => { const g = add(`<div class="abs" style="left:${x - 41}px;top:252px;width:78px;height:182px;border-radius:14px;box-shadow:0 0 0 5px #fff,0 0 40px 10px rgba(255,214,102,.55)"></div>`, mktWin.plane); set(g, { o: 0, s: 1.3 }); to(g, t, .25, { o: 1 }, "linear"); to(g, t, .4, { s: 1 }, "pop"); to(g, 128.5, .3, { o: 0 }, "linear"); });
  pass(yesWin, 130.1, 131.65, { ay: 650, z: 1.4 }); say(130.3, 131.6, "It waits for *your_yes.*", { x: 130, y: 52, size: 92, at: [130.4, 130.5, 130.7, 130.9] }); pass(podWin, 131.75, 134.2, { ay: 670, z: 1.36, out: { ay: 1900 } }); say(131.85, 134.2, "And shows which *booked_jobs.*", { x: 150, y: 52, size: 88, at: [131.75, 131.85, 132.2, 133.3] });
  /* 136–152 · prospector */
  opener("prospector", 134.65, 136.2, 152.15); say(136.3, 137.95, "Want|*commercial_accounts?*", { y: 380, size: 160, at: [136.4, 136.7] }); pass(proWin, 138.0, 140.05, { ay: 640, z: 1.36 }); say(138.4, 139.95, "It finds *who_fits.*", { x: 120, y: 52, size: 92 });
  { drop(`<div class="box" style="width:1000px;height:760px;overflow:hidden;border:14px solid #fff;position:relative"><img src="art/map.png" style="position:absolute;left:-60px;top:-60px;width:1100px"></div>`, 1330, 600, 140.0, 141.75, { from: { x: 900, ry: -40 }, ease: "expo", out: { y: -900 }, alive: .5 }); say(140.15, 141.65, "And shows|*where.*", { x: 110, y: 400, size: 132, align: "left", at: [140.2, 140.4, 140.7] }); }
  during(mailWin.plane, 141.7, 145.3); mailWin.cam.go(141.75, 1.1, { ay: 640, z: 1.36, rx: 4 }, "expo"); mailWin.cam.go(143.3, .9, { fx: 1080, fy: 500, z: 1.95, ay: 580, rx: 0 }); mailWin.cam.go(144.8, .45, { ay: -1600 }, "in"); say(141.85, 143.3, "Who buys. *What_to_say.*", { x: 130, y: 52, size: 88, at: [142.1, 142.3, 142.6] });
  say(145.15, 149.0, "It even spots|*what’s_new.*", { x: 110, y: 330, size: 140, align: "left", at: [145.1, 145.2, 145.4, 145.7] }); show(spotted[0], 1390, 380, 146.05, 148.95, { rest: { ry: -8, s: 1 } }); show(spotted[1], 1390, 660, 147.4, 149.0, { rest: { ry: -6, s: 1 }, ph: 2 });
  pass(backWin, 149.05, 152.05, { ay: 640, z: 1.42, fy: 320, out: { ay: 1900 } }); say(149.3, 152.0, "They want a walkthrough? *Sales_has_it.*", { x: 170, y: 58, size: 80, at: [149.3, 149.6, 149.85, 150.0, 151.2] });
  /* 154–161 · recruiter */
  opener("recruiter", 152.5, 154.15, 161.7); pass(appWin, 154.2, 157.45, { ay: 660, z: 1.3 }); say(154.4, 157.4, "More hands, *already_screened.*", { x: 150, y: 52, size: 88, at: [154.7, 154.9, 156.0] }); pass(ivWin, 157.55, 161.5, { ay: 500, z: 1.4, out: { ay: 1900 } }); say(157.6, 161.4, "Interviews *offered_and_booked.*", { x: 150, y: 52, size: 84, at: [157.7, 157.9] });
  ["Application", "Interview", "Paperwork", "Ready to work"].forEach((x, i) => drop(chip(x), 360 + i * 400, 930, 159.0 + i * .4, 161.45, { ph: i }));
});
fast([112, 112.6], [125.8, 126.9], [128.5, 129.4], [129.8, 130.4], [140, 140.9], [141.6, 142.6], [143.2, 144.2], [144.7, 145.4], [146, 147], [147.4, 148.3], [148.8, 149.4]);
