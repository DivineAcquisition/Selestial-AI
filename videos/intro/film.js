/*
 * The film: 64 seconds, 32 bars at 120 BPM, every cut on a beat (0.5s). Times below are seconds.
 *
 *   0  Night      9 PM, and every message is waiting on the owner
 *  10  Daybreak   it all collapses into one star, which opens into Selestial
 *  15  The team   eight agents around one system
 *  21  Sales      a price, from the owner's own list, and a booking
 *  30  Dispatch   a call-out, covered
 *  40  Control    the owner sets the rule and makes the call
 *  48  Monday     the weekly summary, then the whole system in one look
 *  54  Close      the brand line, the logo and one next step
 */
(() => {
  const { tw, say, unsay, cue, updaters, rng, E, clamp, lerp } = FX;
  const P = PARTS;
  const DURATION = 64;
  // The film has two shapes: 16:9, and a 9:16 cut for Reels and TikTok (?tall). Both share every time, word and sound; v()
  // picks between them. The tall one keeps what matters between y 250 and 1520, clear of the apps' tabs and captions.
  const TALL = document.documentElement.classList.contains("tall");
  const v = (wide, tall) => (TALL ? tall : wide);
  const [W, H] = v([1920, 1080], [1080, 1920]);
  const CX = W / 2;
  const CY = v(540, 860);
  /** Logo lockup size. */
  const K = v(1, 1.3);
  const stage = document.getElementById("stage");
  const scene = (id, html) => stage.insertAdjacentHTML("beforeend", `<section class="scene" id="${id}"><div class="cam">${html}</div></section>`);
  // The wide padding gives each layer room for its shadow at the sides, which the compositor would otherwise cut.
  const PAD = 200;
  const at = (x, y, html, cls = "", style = "") => `<div class="abs ${cls}" style="left:${x - PAD}px;top:${y}px;padding:0 ${PAD}px;${style}">${html}</div>`;
  const title = (id, x, y, size, html, cls = "") => `<div class="t ${cls}" id="${id}" data-split style="${x === null ? "" : `left:${x}px;`}top:${y}px;font-size:${size}px">${html}</div>`;
  /** A scene exists only between these times. */
  const show = (id, from, to) => {
    const el = document.getElementById(id);
    updaters.push((t) => (el.style.display = t >= from && t < to ? "block" : "none"));
  };

  /* ---------- The scenes ---------- */

  const NIGHT = [
    [2.5, { kind: "msg", who: "Erin L.", text: "Hi! How much for a three-bedroom, two-bath home?" }],
    [4.5, { kind: "msg", who: "Jo · cleaner", text: "So sorry — I can’t make Thursday’s 9&nbsp;AM at Oak Street." }],
    [5.5, { kind: "msg", who: "Maria", text: "Could you do 20% off if we go recurring?" }],
    [6.0, { kind: "user", who: "Hiring", text: "Dana K. stopped her application at 3 of 6 sections." }],
    [6.5, { kind: "phone", who: "Missed call", text: "New number · no voicemail" }],
  ];
  const PHONE = v([1150, 78], [257, 560]);
  const FLY = [
    [6.75, ...v([1560, 96], [640, 640]), 150, -7, { kind: "mail", who: "Website form", text: "Are you taking new clients in 78701?" }],
    [7.0, ...v([800, 78], [-70, 580]), 60, 5, { kind: "msg", who: "Client", text: "The shower wasn’t cleaned yesterday." }],
    [7.25, ...v([1590, 640], [660, 1190]), 210, 6, { kind: "msg", who: "Luis · cleaner", text: "What’s the door code for 2 PM?" }],
    [7.5, ...v([760, 868], [-60, 1370]), 120, -5, { kind: "phone", who: "Missed call (2)", text: "Erin L." }],
    [7.75, ...v([1580, 350], [700, 900]), -160, 4, { kind: "mail", who: "Invoice question", text: "Can you resend last week’s invoice?" }],
    [7.875, ...v([130, 72], [-50, 100]), -120, 6, { kind: "msg", who: "Client", text: "Can we move Friday’s clean?" }],
    [8.0, ...v([1500, 900], [570, 1560]), 190, -4, { kind: "msg", who: "Sam · cleaner", text: "Running 20 minutes late." }],
    [8.125, ...v([170, 850], [-60, 1660]), 170, 7, { kind: "user", who: "Hiring", text: "Two new applicants are waiting." }],
    [8.25, ...v([1040, 500], [250, 1040]), 260, -3, { kind: "msg", who: "Erin L.", text: "Hi, just checking on that price?" }],
  ];
  scene(
    "night",
    title("n0", null, v(400, 560), v(236, 300), v("It’s 9 PM.", "It’s<br>9 PM."), "white mid") +
      title("n1", v(150, 90), v(392, 250), v(128, 132), "A new lead<br>wants a price.", "white") +
      title("n2", v(150, 90), v(392, 250), v(128, 132), "A cleaner<br>just called out.", "white") +
      title("n3", v(150, 90), v(392, 250), v(128, 132), "And it’s all<br><em>waiting on you.</em>", "white") +
      at(...PHONE, `<div class="phone"><div class="screen night"><div class="isle"></div>
        <div style="text-align:center;padding-top:84px"><div style="font-size:23px;font-weight:560;opacity:.85">Wednesday</div><div style="font-size:112px;font-weight:600;letter-spacing:-.05em;line-height:1.05;font-variant-numeric:tabular-nums">9:<span id="mins">00</span></div></div>
        ${NIGHT.map(([, n], i) => at(16, 316, P.note(n), `nt nt${i}`, `width:${394 + PAD * 2}px`)).join("")}</div></div>`, "", "") .replace('class="abs "', 'class="abs" id="phone1"') +
      FLY.map(([, x, y, z, , n], i) => at(x, y, P.note(n, "fly"), `fl fl${i}`, z < 0 ? "z-index:-1" : "")).join(""),
  );

  scene(
    "logo",
    at(CX - 93, CY - 150, P.mark("url(#mk)", 300), "", "").replace('class="abs "', 'class="abs" id="mark"') +
      at(CX - 167 * K, CY - 127 * K, P.word("#211A35", 114 * K), "", "").replace('class="abs "', 'class="abs" id="word"') +
      title("l1", null, v(622, 985), v(66, 77), `An AI office team${v(" ", "<br>")}for your <em>cleaning business.</em>`, "mid"),
  );

  const AGENTS = [
    ["sales", "Sales", "Quotes and books"],
    ["dispatch", "Dispatch", "Covers the schedule"],
    ["customer-care", "Care", "Answers clients"],
    ["quality", "Quality", "Reviews finished visits"],
    ["retention", "Retention", "Keeps clients close"],
    ["recruiter", "Recruiter", "Screens and onboards"],
    ["prospector", "Prospector", "Finds offices to clean"],
    ["marketing", "Marketing", "Plans campaigns"],
  ];
  scene(
    "team",
    title("t1", null, v(432, CY - 84), v(116, 98), "Eight agents.", "mid") +
      title("t2", null, v(556, CY + 22), v(116, 98), "<em>One shared system.</em>", "mid") +
      AGENTS.map(([id, name, role]) => `<div class="ag" id="ag-${id}"><img src="../../public/agents/${id}.webp" alt="" /><div class="lb"><b>${name}</b><span>${role}</span></div></div>`).join(""),
  );

  scene(
    "sales",
    `<div class="t" id="s0" style="left:${v(270, 212)}px;top:${v(202, 282)}px;font-size:${v(38, 46)}px;letter-spacing:-.025em">Sales</div>` +
      title("s1", v(144, 88), v(300, 384), v(116, 126), "A lead asks.<br><em>Sales answers.</em>") +
      `<p class="lead" id="s2" style="left:${v(150, 94)}px;top:${v(576, 664)}px;font-size:${v(36, 43)}px">With your prices and your open times.</p>` +
      at(...v([950, 170], [99, 770]), P.chat(), "", "").replace('class="abs "', 'class="abs" id="chat"') +
      at(...v([600, 668], [243, 1080]), P.quote(), "", "").replace('class="abs "', 'class="abs" id="quote"'),
  );

  const BOARD = 640;
  scene(
    "dispatch",
    at(...v([124, 66], [94, 260]), P.face("dispatch", v(84, 96)), "d0") +
      `<div class="t d0" style="left:${v(226, 212)}px;top:${v(86, 282)}px;font-size:${v(36, 46)}px;letter-spacing:-.025em">Dispatch</div>` +
      title("d1", v(120, 88), v(172, 384), v(86, 100), "A cleaner calls out.<br><em>Dispatch finds cover.</em>") +
      at(...v([120, 400], [99, BOARD]), P.board(), "", "").replace('class="abs "', 'class="abs" id="board"') +
      at(...v([1330, 78], [292, 806]), P.offer(), "", "").replace('class="abs "', 'class="abs" id="offer"') +
      at(...v([124, 948], [106, 716]), `<div style="display:flex;align-items:center;gap:13px;font-size:${v(28, 37)}px;font-weight:600;color:#06603f"><span style="width:40px;height:40px;border-radius:50%;background:#0a8f5f;display:grid;place-items:center">${P.icon("check", 24, "#fff", 3.4)}</span>Your customer keeps Thursday at 9 AM.</div>`, "").replace('class="abs "', 'class="abs" id="d2"'),
  );

  const LEVELS = ["Off", "Ask me first", "Act and notify me", "Act automatically"];
  const labels = (extra) => LEVELS.map((l) => `<span ${extra}>${l}</span>`).join("");
  // The knob's step from one level to the next: across, or down.
  const STEP = v(325, 118);
  const dial = (set = -1) => `<div class="dial"><div class="knob" style="${set < 0 ? "" : `margin-${v("left", "top")}:${set * STEP}px`}"></div>${LEVELS.map((l, i) => `<span ${i === set ? 'style="color:#fff"' : ""}>${l}</span>`).join("")}</div>`;
  scene(
    "control",
    title("c1", null, v(246, 300), v(128, 176), `You set${v(" ", "<br>")}the <em>rules.</em>`, "mid") +
      `<p class="lead" id="c2" style="left:0;width:${W}px;text-align:center;top:${v(420, 716)}px;font-size:${v(36, 43)}px">When Sales replies with a quote:</p>` +
      at(...v([300, 526], [100, 822]), dial() + `<div id="dialtop" style="position:absolute;left:${PAD}px;top:0"><div class="dial" style="background:none;box-shadow:none">${labels('style="color:#fff"')}</div></div>`, "", "").replace('class="abs "', 'class="abs" id="dial"') +
      `<p class="lead" id="c3" style="left:0;width:${W}px;text-align:center;top:${v(706, 1362)}px;font-size:${v(36, 43)}px">Every action has its own setting.${v(" ", "<br>")}Loosen it when you’re ready.</p>` +
      title("c4", null, v(186, 330), v(128, 156), `It knows${v(" ", "<br>")}<em>when to ask.</em>`, "mid") +
      at(...v([455, 420], [100, 770]), P.decision(), "", "").replace('class="abs "', 'class="abs" id="decision"') +
      `<svg class="abs" id="cursor" width="${v(58, 76)}" height="${v(66, 86)}" viewBox="0 0 29 33" style="left:0;top:0;filter:drop-shadow(0 8px 10px rgba(16,13,28,.35))"><path d="M3 2l21 13.500-9.300 1.900 5.300 10.200-4.300 2.100-5.200-10.300L3 26z" fill="#100D1C" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>`,
  );

  // The Monday summary sits on the same wall as everything seen so far; the camera pulls back to show it all.
  const team = () => `<div class="card team" style="padding:34px;display:grid;grid-template-columns:repeat(4,1fr);gap:26px 14px;text-align:center;font-size:21px;font-weight:600">${AGENTS.map(([id, name]) => `<div>${P.face(id, 96).replace("style=\"", 'style="margin:0 auto 9px;')}${name}</div>`).join("")}</div>`;
  const SUMMARY = v([910, 130], [100, 640]);
  const WALL = [
    [...v([20, 130], [99, 1590]), P.chat()],
    [...v([340, 850], [1040, 1540]), P.quote()],
    [...v([-1000, 330], [-850, 650]), P.board()],
    [...v([-1000, -90], [100, 60]), P.decision()],
    [...v([60, -300], [-850, 90]), dial(2)],
    [...v([1870, 40], [1040, -140]), P.offer()],
    [...v([-640, 960], [-850, 1460]), P.review()],
    [...v([1440, -300], [100, -560]), team()],
    [...v([860, 950], [1040, 950]), P.activity()],
  ];
  scene(
    "monday",
    title("m0", v(134, 94), v(330, 262), v(38, 46), "Every Monday", "") +
      title("m1", v(130, 88), v(396, 340), v(88, 124), "What got done.<br><em>What needs you.</em>") +
      WALL.map(([x, y, html], i) => at(x, y, html, `wl wl${i}`)).join("") +
      at(...SUMMARY, P.summary(), "", "").replace('class="abs "', 'class="abs" id="summary"'),
  );

  const LOGO = v(540, 880);
  const STAR = [CX - 268 * K, LOGO - 145 * K];
  scene(
    "close",
    title("e1", null, v(456, 700), v(144, 152), `You set${v(" ", "<br>")}the standards.`, "white mid") +
      title("e2", null, v(378, 720), v(144, 124), "Selestial carries<br><em>the work forward.</em>", "white mid") +
      at(CX - 323 * K, LOGO - 240 * K, P.mark("#fff", 190 * K), "", "").replace('class="abs "', 'class="abs" id="mark2"') +
      at(CX - 167 * K, LOGO - 202 * K, P.word("#fff", 114 * K), "", "").replace('class="abs "', 'class="abs" id="word2"') +
      `<p class="lead" id="e3" style="left:0;width:${W}px;text-align:center;top:${v(544, 890)}px;color:#d6d0e8;font-size:${v(40, 45)}px">An AI office team for your cleaning business.</p>` +
      at(CX - 163 * K, v(668, 1040), `<div style="zoom:${K};width:326px;height:98px;border-radius:28px;background:#fff;color:#2a1c78;display:grid;place-items:center;font-size:35px;font-weight:650;letter-spacing:-.03em;box-shadow:0 0 90px rgba(150,120,255,.55)">Book a call</div>`, "", "").replace('class="abs "', 'class="abs" id="cta"') +
      `<p class="lead" id="e4" style="left:0;width:${W}px;text-align:center;top:${v(806, 1222)}px;color:#fff;font-size:${v(34, 48)}px;font-weight:560">selestial.io</p>`,
  );

  FX.splitWords();
  show("night", 0, 10.1);
  show("logo", 10, 21.5);
  show("team", 14.9, 30.2);
  show("sales", 20.3, 30.4);
  show("dispatch", 29.4, 40.5);
  show("control", 39.5, 48.6);
  show("monday", 47.5, 54.1);
  show("close", 53.9, DURATION + 1);

  /* ---------- 0  Night ---------- */
  say("#n0", 0.35, { stagger: 0.14, dur: 1.2 });
  tw("#n0", 0.3, 2, { s: [1.09, 1] }, "out3");
  unsay("#n0", 1.5);
  cue("thud", 0.4);
  tw("#phone1", 1.9, 1.4, { y: [v(1080, 1500), 0], ry: [-38, -17], rx: [22, 7], r: [6, 2] }, "expo");
  tw("#phone1", 3.3, 5.7, { ry: -7, rx: 2, r: 0 }, "lin");
  cue("whoosh", 1.75, { up: true });
  say("#n1", 2.45);
  unsay("#n1", 4.1);
  say("#n2", 4.45);
  unsay("#n2", 6.1);
  say("#n3", 6.45);
  tw("#n3", 6.4, 2.9, { s: [1, 1.05] }, "lin");
  FX.all("#n3").forEach((el) => (el.style.transformOrigin = "0 50%"));
  NIGHT.forEach(([when], i) => {
    tw(`.nt${i}`, when, 0.55, { s: [0.72, 1], o: [0, 1] }, "spring");
    tw(`.nt${i}`, when, 0.55, { y: [-46, 0] }, "spring");
    NIGHT.slice(i + 1).forEach(([later], j) => tw(`.nt${i}`, later, 0.5, { y: (j + 1) * 110 }, "soft"));
    cue("ping", when, { n: i });
  });
  FX.all(".nt").forEach((el) => (el.firstElementChild.style.height = "100px"));
  FLY.forEach(([when, x, y, z, r], i) => {
    const near = z > 140;
    tw(`.fl${i}`, when, 0.7, { s: [0.4, 1], o: [0, 1], z: [z - 700, z], r: [r * 3, r], b: [10, near ? 2.2 : z < -100 ? 1.6 : 0] }, "expo");
    tw(`.fl${i}`, when + 0.7, 9.2 - when - 0.7, { y: [0, (y > CY ? 1 : -1) * 14], x: [0, (x > v(960, 200) ? 1 : -1) * 16] }, "lin");
    cue("ping", when, { n: 5 + i });
  });
  updaters.push((t) => (document.getElementById("mins").textContent = t < 4.6 ? "00" : t < 6.6 ? "01" : t < 8 ? "02" : "03"));
  tw("#night .cam", 0, 9.2, { z: [0, 70] }, "lin");
  cue("riser", 7.2, { dur: 2.45 });
  // Everything falls into one point.
  const fall = (sel, x, y, when) => tw(sel, when, 0.62, { x: CX - x, y: CY - y, s: 0.02, r: 24, b: 7, z: 0 }, "in4");
  FLY.forEach(([, x, y], i) => fall(`.fl${i}`, x + v(215, 269), y + v(50, 62), 9.05 + (i % 5) * 0.035));
  fall("#phone1", PHONE[0] + v(226, 283), PHONE[1] + v(462, 578), 9.16);
  tw("#n3", 9.08, 0.6, { x: CX - v(150, 90), y: v(0, CY - 387), s: 0.03, b: 9 }, "in4");
  tw("#n3, #phone1, .fl", 9.6, 0.14, { o: [1, 0] }, "lin");
  cue("collapse", 9.05);

  /* ---------- 10  Daybreak ---------- */
  cue("bloom", 10);
  tw("#mark", 10.12, 1.0, { s: [0, 1], r: [-28, 0] }, "spring");
  tw("#mark", 11.25, 0.9, { x: [0, -268 * K], y: [0, -70 * K], s: [1, 0.6333 * K] }, "io5");
  tw("#word", 11.78, 0.95, { "--c": [100, 0], x: [-20, 0] }, "expo");
  updaters.push(() => {
    const el = document.getElementById("word");
    el.style.clipPath = `inset(-20px ${PAD + (490 * K * el.style.getPropertyValue("--c")) / 100}px -20px ${PAD - 12}px)`;
  });
  cue("whoosh", 11.3, { soft: true });
  say("#l1", 12.0, { stagger: 0.07 });
  cue("sparkle", 12.5);
  unsay("#l1", 14.35);
  tw("#word", 14.45, 0.5, { "--c": [0, 100], x: [0, -20] }, "in4");
  tw("#mark", 14.75, 0.9, { x: 0, y: v(-186, -228), s: v(0.36, 0.42) }, "io5");

  /* ---------- 15  The team ---------- */
  cue("whoosh", 14.8);
  AGENTS.forEach((_, i) => cue("pop", 15 + i * 0.125, { n: i }));
  say("#t1", 15.5);
  say("#t2", 17.5);
  cue("sparkle", 17.5);
  unsay("#t1", 19.8);
  unsay("#t2", 19.88);
  tw("#mark", 19.95, 0.5, { s: 0 }, "in4");
  // Around the hub, then Sales steps forward into its own scene and the rest move out of the way.
  const pan = (t) => -W * E.io5(clamp((t - 29.45) / 0.9));
  const orbit = AGENTS.map(([id], i) => ({ id, i, el: document.getElementById(`ag-${id}`), label: document.querySelector(`#ag-${id} .lb`) }));
  const HUB = v(528, CY - 12);
  const agentPoint = (i, t) => {
    const spin = lerp(-1.15, 0, E.expo(clamp((t - 14.95) / 2.2))) + (t - 18) * 0.022;
    const a = ((i + 0.5) / 8) * Math.PI * 2 - Math.PI / 2 - Math.PI / 4 + spin;
    const out = E.spring(clamp((t - 14.95 - i * 0.05) / 1.1));
    return { x: CX + Math.cos(a) * v(735, 370) * out, y: HUB + Math.sin(a) * v(372, 580) * out, out };
  };
  updaters.push((t) => {
    for (const { id, i, el, label } of orbit) {
      const p = agentPoint(i, t);
      const go = E.io5(clamp((t - 20.2) / 0.95));
      let { x, y } = p;
      let scale = lerp(0.2, 1, p.out);
      let fade = clamp((t - 14.95 - i * 0.05) / 0.15);
      let blur = 0;
      if (id === "sales") {
        x = lerp(x, v(198, 142), go) + pan(t);
        y = lerp(y, v(228, 308), go);
        scale = lerp(scale, 0.727, go);
      } else {
        x += (x - CX) * go * v(1.5, 2.4);
        y += (y - HUB) * go * 1.8;
        scale *= 1 + go * 0.5;
        blur = go * 14;
        fade *= 1 - clamp((go - 0.35) / 0.5);
      }
      const bob = Math.sin(t * 1.7 + i * 1.3) * 5 * (1 - go);
      el.style.transform = `translate3d(${x}px,${y - 66 + bob}px,0) scale(${scale})`;
      el.style.transformOrigin = "50% 66px";
      el.style.opacity = fade;
      el.style.filter = blur > 0.05 ? `blur(${blur}px)` : "none";
      label.style.opacity = clamp((t - 15.7 - i * 0.05) / 0.3) * (1 - clamp((t - 20.1) / 0.25));
    }
  });

  /* ---------- 21  Sales ---------- */
  cue("whoosh", 20.2);
  tw("#s0", 20.9, 0.5, { o: [0, 1], x: [-16, 0] });
  say("#s1", 20.75);
  tw("#s2", 21.5, 0.8, { o: [0, 1], y: [22, 0] });
  tw("#chat", 20.55, 1.35, { x: [980, 0], ry: [-42, -11], rx: [10, 4], r: [2, 0] }, "expo");
  tw("#chat", 22.05, 7.4, { ry: -3, rx: 1, s: [1, 1.035] }, "lin");
  const msg = (sel, when, n) => {
    tw(sel, when, 0.6, { s: [0.55, 1], o: [0, 1], y: [26, 0] }, "spring");
    cue("bubble", when, { n });
  };
  msg("#chat .m1", 22.0, 0);
  msg("#chat .m2d", 22.75, 1);
  tw("#chat .m2d", 25.05, 0.12, { o: 0 }, "lin");
  updaters.push((t) => FX.all("#chat .m2d i").forEach((el, i) => ((el.style.transform = `translateY(${Math.sin(t * 9 - i * 0.9) * 5}px)`), (el.style.opacity = 0.65 + 0.35 * Math.sin(t * 9 - i * 0.9)))));
  tw("#quote", 22.9, 0.9, { y: [300, 0], o: [0, 1], r: [9, -3], s: [0.8, 1], z: [140, 90] }, "spring");
  tw("#quote .q1", 23.25, 0.45, { o: [0, 1], x: [-18, 0] });
  tw("#quote .q2", 23.5, 0.45, { o: [0, 1], x: [-18, 0] });
  tw("#quote .q3", 23.75, 0.45, { o: [0, 1], x: [-18, 0] });
  tw("#quote .q4", 24.0, 0.3, { o: [0, 1] });
  tw("#quote .total", 24.4, 0.5, { s: [1.16, 1] }, "spring");
  FX.all("#quote .total").forEach((el) => (el.style.transformOrigin = "100% 60%"));
  updaters.push((t) => (document.querySelector("#quote .total").textContent = `$${Math.round(lerp(0, 185, E.out3(clamp((t - 24) / 0.45))))}`));
  [23.25, 23.5, 23.75].forEach((when, n) => cue("tick", when, { n }));
  cue("chime", 24.45, { n: 0 });
  tw("#quote", 24.85, 0.4, { s: 0.1, o: 0, x: 60, y: 0, b: 6 }, "in4");
  cue("spark", 24.95);
  msg("#chat .m2", 25.25, 2);
  msg("#chat .m3", 26.75, 3);
  tw("#chat .booked", 27.75, 0.7, { s: [0.3, 1], o: [0, 1] }, "pop");
  FX.all("#chat .booked .chip").forEach((el) => (el.style.cssText += ";font-size:29px;padding:11px 22px;border-radius:17px"));
  cue("chime", 27.75, { n: 1 });
  // Whip across to Dispatch, which takes the booking from here.
  tw("#sales", 29.45, 0.9, { x: [0, -W] }, "io5");
  tw("#dispatch", 29.45, 0.9, { x: [W, 0] }, "io5");
  cue("whoosh", 29.45, { big: true });

  /* ---------- 30  Dispatch ---------- */
  say("#d1", 30.1);
  tw("#board", 29.7, 1.2, { ry: [26, 5], x: [260, 0], rx: [6, 2] }, "expo");
  tw("#board", 30.9, 8.7, { ry: 1, rx: 0 }, "lin");
  tw("#offer", v(29.9, 33.5), 1.5, { y: [v(1000, 1300), 0], ry: [-40, v(-13, -9)], r: [7, 1.5] }, "expo");
  tw("#offer", v(31.4, 34.8), v(8, 4.7), { ry: -5, r: 0 }, "lin");
  tw("#board .s1", 30.6, 0.5, { s: [0.5, 1], o: [0, 1] }, "pop");
  cue("alert", 30.6);
  updaters.push((t) => (document.querySelector("#board .s1").style.boxShadow = `0 0 0 ${8 * (0.5 + 0.5 * Math.sin((t - 30.6) * Math.PI * 2 - 1.57))}px rgba(247,200,100,.28)`));
  [1, 2, 3].forEach((n) => {
    tw(`#board .r${n}`, 31.75 + n * 0.25, 0.65, { o: [0, 1], y: [44, 0] }, "spring");
    cue("tick", 31.75 + n * 0.25, { n: n - 1 });
  });
  tw("#board .r3", 33.0, 0.4, { o: 0.45 }, "out3");
  tw("#board .p1", 34.0, 0.15, { o: [1, 0] }, "lin");
  tw("#board .p2", 34.0, 0.5, { o: [0, 1], s: [0.5, 1] }, "pop");
  tw("#board .s1", 34.0, 0.15, { o: 0 }, "lin");
  tw("#board .s2", 34.0, 0.5, { o: [0, 1], s: [0.5, 1] }, "pop");
  cue("spark", 34.05);
  // The white app behind the lock screen would show as a hairline around its edge.
  updaters.push((t) => FX.all("#offer .screen").forEach((el) => (el.style.background = t < 34.68 ? "#0c0a18" : "#f8f7fc")));
  tw("#offer .lock", 34.68, 0.45, { o: [1, 0], s: [1, 1.12] }, "out3");
  tw("#offer .of1", 34.72, 0.6, { s: [0.6, 1], o: [0, 1] }, "spring");
  tw("#offer .of2", 34.9, 0.7, { s: [0.7, 1], o: [0, 1], y: [50, 0] }, "spring");
  cue("bubble", 34.7, { n: 2 });
  tw("#offer .acc", 36.4, 0.1, { s: [1, 0.93] }, "out3");
  tw("#offer .acc", 36.5, 0.5, { s: 1 }, "pop");
  cue("click", 36.45);
  tw("#offer .dec", 36.6, 0.3, { o: [1, 0.35] }, "out3");
  tw("#offer .of3", 36.7, 0.6, { s: [0.5, 1], o: [0, 1] }, "pop");
  cue("spark", 36.8);
  tw("#board .p2", 37.4, 0.12, { o: 0 }, "lin");
  tw("#board .p3", 37.4, 0.6, { o: [0, 1], s: [0.4, 1] }, "pop");
  tw("#board .s2", 37.4, 0.12, { o: 0 }, "lin");
  tw("#board .s3", 37.4, 0.6, { o: [0, 1], s: [0.4, 1] }, "pop");
  tw("#board .r1 .wash", 37.4, 0.7, { sx: [0, 1], o: [1, 1] }, "expo");
  FX.all("#board .wash").forEach((el) => (el.style.transformOrigin = "0 50%"));
  cue("chime", 37.45, { n: 2 });
  tw("#d2", 38.0, 0.7, { o: [0, 1], x: [-30, 0] });
  if (TALL) {
    // No room side by side: the board moves to the top and closes up around Priya's row, and the phone comes in below it.
    tw(".d0, #d1", 33.25, 0.45, { y: [0, -150], o: [1, 0] }, "in4");
    tw("#board", 33.35, 0.9, { y: [0, 262 - BOARD] }, "io5");
    tw("#board .r2", 33.3, 0.35, { o: 0 }, "out3");
    tw("#board .r3", 33.4, 0.35, { o: 0 }, "out3");
    const card = document.querySelector("#board .board");
    const row = card.querySelector(".r1");
    const full = card.offsetHeight;
    const closed = row.offsetTop + row.offsetHeight;
    updaters.push((t) => (card.style.height = `${lerp(full, closed, E.io5(clamp((t - 33.35) / 0.9)))}px`));
  }
  // Up and over to the owner.
  tw("#dispatch", 39.5, 0.85, { y: [0, v(-1340, -2200)] }, "io5");
  tw("#control", 39.5, 0.85, { y: [H, 0] }, "io5");
  cue("whoosh", 39.5, { big: true });

  /* ---------- 40  Control ---------- */
  say("#c1", 39.85, { stagger: 0.08 });
  tw("#c2", 40.6, 0.7, { o: [0, 1], y: [20, 0] });
  tw("#dial", 40.0, 1.1, { rx: [44, 0], y: [240, 0], o: [0, 1] }, "expo");
  tw("#dial .knob", 41.9, 0.75, { [v("x", "y")]: [STEP, STEP * 2] }, "spring");
  updaters.push((t) => {
    const at = STEP + STEP * E.spring(clamp((t - 41.9) / 0.75));
    document.getElementById("dialtop").style.clipPath = v(`inset(10px ${1320 - at - 335}px 10px ${at + 10}px round 26px)`, `inset(${at + 10}px 10px ${492 - at - 128}px 10px round 39px)`);
  });
  cue("click", 41.95);
  cue("chime", 42.1, { n: 0 });
  tw("#c3", 42.35, 0.7, { o: [0, 1], y: [20, 0] });
  unsay("#c1", 43.75);
  tw("#c2, #c3", 43.7, 0.35, { o: 0, y: -30 }, "in2");
  tw("#dial", 43.75, 0.45, { o: 0, y: -90, s: 0.94, b: 6 }, "in4");
  say("#c4", 44.1);
  tw("#decision", 44.15, 1.0, { y: [420, 0], rx: [-30, 0], o: [0, 1], s: [0.9, 1] }, "spring");
  cue("pop", 44.2, { n: 3 });
  tw("#decision .d1", 44.8, 0.5, { s: [0.4, 1], o: [0, 1] }, "pop");
  cue("alert", 44.8);
  tw("#cursor", 45.0, 1.35, { x: v([1560, 742], [900, 330]), y: v([1020, 732], [1700, 1190]) }, "io");
  tw("#cursor", 45.0, 0.3, { o: [0, 1] }, "lin");
  tw("#cursor", 46.45, 0.1, { s: [1, 0.86] }, "out3");
  tw("#cursor", 46.55, 0.4, { s: 1 }, "pop");
  tw("#cursor", 47.0, 0.6, { x: v(1240, 760), y: v(900, 1500), o: 0 }, "io");
  tw("#decision .ten", 46.45, 0.1, { s: [1, 0.95] }, "out3");
  tw("#decision .ten", 46.55, 0.5, { s: 1 }, "pop");
  tw("#decision .keep", 46.6, 0.3, { o: [1, 0.35] }, "out3");
  cue("click", 46.5);
  tw("#decision .d1", 46.7, 0.12, { o: 0 }, "lin");
  tw("#decision .d2", 46.7, 0.6, { s: [0.4, 1], o: [0, 1] }, "pop");
  cue("chime", 46.75, { n: 3 });
  unsay("#c4", 47.3);
  tw("#decision", 47.3, 0.55, { x: -1500, ry: 34, r: -4 }, "in4");
  cue("whoosh", 47.4);

  /* ---------- 48  Monday ---------- */
  say("#m0", 48.0);
  say("#m1", 48.2);
  tw("#summary", 47.7, 1.2, { x: [1150, 0], ry: [-40, -8], rx: [0, 3] }, "expo");
  tw("#summary .w", 48.5, 0.6, { o: [0, 1], y: [34, 0] }, "spring", { stagger: 0.125 });
  for (let n = 0; n < 8; n += 1) cue("tick", 48.5 + n * 0.125, { n });
  tw("#summary", 48.95, 2, { ry: -3, rx: 1 }, "lin");
  // Pull back: every piece of work on one wall.
  unsay("#m0", 50.5);
  unsay("#m1", 50.5);
  tw(".wl:not(.wl0)", 50.95, 0.7, { o: [0, 1] }, "out3", { stagger: 0.04 });
  tw(".wl0", 51.08, 0.6, { o: [0, 1] }, "out3");
  tw("#monday .cam", 50.85, 2.5, { s: [1, v(0.5, 0.45)], rx: [0, v(24, 18)], r: [0, v(-9, -8)], y: [0, v(10, 40)], x: [0, v(105, 0)] }, "io");
  cue("whoosh", 50.9, { up: true });
  cue("riser", 51.4, { dur: 2.4 });
  const wallAll = [...WALL.map(([x, y], i) => [`.wl${i}`, x, y]), ["#summary", ...SUMMARY]];
  wallAll.forEach(([sel, x, y], i) => {
    const el = document.querySelector(sel);
    const w = el.offsetWidth - PAD * 2;
    const h = el.offsetHeight;
    tw(sel, 53.1 + ((i * 7) % 10) * 0.03, 0.6, { x: [0, CX - x - w / 2], y: [0, v(540, 960) - y - h / 2], s: [1, 0.02], r: [0, 30] }, "in4");
  });
  tw("#monday", 53.75, 0.15, { o: [1, 0] }, "lin");
  cue("collapse", 53.1);

  /* ---------- 54  Close ---------- */
  cue("bloom", 54, { final: true });
  say("#e1", 54.15, { stagger: 0.1, dur: 1.1 });
  tw("#e1", 54.1, 2.4, { s: [1, 1.035] }, "lin");
  unsay("#e1", 56.1);
  say("#e2", 56.5, { stagger: 0.1, dur: 1.1 });
  tw("#e2", 56.4, 2.6, { s: [1, 1.035] }, "lin");
  unsay("#e2", 58.55);
  tw("#mark2", 59.0, 1.0, { s: [0, 1], r: [-28, 0] }, "spring");
  tw("#word2", 59.35, 1.0, { "--c": [100, 0], x: [-20, 0] }, "expo");
  updaters.push(() => {
    const el = document.getElementById("word2");
    el.style.clipPath = `inset(-20px ${PAD + (490 * K * el.style.getPropertyValue("--c")) / 100}px -20px ${PAD - 12}px)`;
  });
  cue("logo", 59);
  tw("#e3", 60.0, 0.9, { o: [0, 1], y: [26, 0] });
  tw("#cta", 60.5, 0.9, { o: [0, 1], s: [0.7, 1], y: [30, 0] }, "spring");
  cue("pop", 60.5, { n: 5 });
  tw("#e4", 61.0, 0.8, { o: [0, 1], y: [20, 0] });

  tw("#fict", 21.6, 0.6, { o: [0, 1] }, "out3");
  if (TALL) {
    // Work crosses the caption as the camera moves up, and again as it pulls back.
    tw("#fict", 39.5, 0.12, { o: 0 }, "out3");
    tw("#fict", 40.15, 0.4, { o: 1 }, "out3");
    tw("#fict", 50.75, 0.2, { o: 0 }, "out3");
    tw("#fict", 51.9, 0.4, { o: 1 }, "out3");
  }
  tw("#fict", 52.8, 0.3, { o: 0 }, "out3");

  /* ---------- Sky, stars, and the star that carries work from place to place ---------- */
  const dayAt = (t) => {
    if (t < 10) return 0;
    if (t < 53.2) return 2500 * E.io(clamp((t - 9.99) / 1.35)) ** 0.8;
    return 2500 * (1 - E.io(clamp((t - 53.1) / 0.85)));
  };
  const pulse = (t, when, rise, fall) => (t < when ? E.in4(clamp((t - when + rise) / rise)) : Math.exp(-(t - when) / fall));
  const glowAt = (t) => pulse(t, 9.98, 0.8, 0.35) + pulse(t, 53.98, 0.7, 0.5) * 1.05 + pulse(t, 59.02, 0.4, 0.6) * 0.55 + (t > 54 ? 0.05 : 0);

  const back = document.getElementById("stars").getContext("2d");
  const front = document.getElementById("front").getContext("2d");
  const star4 = (c, x, y, r, rot, color, alpha) => {
    if (r <= 0.05 || alpha <= 0) return;
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.scale(r / 12, r / 12);
    c.globalAlpha = Math.min(1, alpha);
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(0, -12);
    c.bezierCurveTo(0.9, -4.4, 4.4, -0.9, 12, 0);
    c.bezierCurveTo(4.4, 0.9, 0.9, 4.4, 0, 12);
    c.bezierCurveTo(-0.9, 4.4, -4.4, 0.9, -12, 0);
    c.bezierCurveTo(-4.4, -0.9, -0.9, -4.4, 0, -12);
    c.fill();
    c.restore();
  };
  /** A lens flare: four long thin rays, four short ones, and a soft white core. */
  const flare = (c, x, y, r, alpha) => {
    const ray = (len, wide, rot) => {
      c.save();
      c.translate(x, y);
      c.rotate(rot);
      const g = c.createLinearGradient(-len, 0, len, 0);
      for (const [stop, a] of [[0, 0], [0.32, 0.35], [0.5, 1], [0.68, 0.35], [1, 0]]) g.addColorStop(stop, `rgba(255,255,255,${a * alpha})`);
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(-len, 0);
      c.quadraticCurveTo(-wide, -wide * 0.35, 0, -wide);
      c.quadraticCurveTo(wide, -wide * 0.35, len, 0);
      c.quadraticCurveTo(wide, wide * 0.35, 0, wide);
      c.quadraticCurveTo(-wide, wide * 0.35, -len, 0);
      c.fill();
      c.restore();
    };
    halo(c, x, y, r * 1.1, "190,165,255", 0.7 * alpha);
    ray(r * 1.9, r * 0.1, 0);
    ray(r * 1.15, r * 0.1, Math.PI / 2);
    ray(r * 0.42, r * 0.09, Math.PI / 4);
    ray(r * 0.42, r * 0.09, -Math.PI / 4);
    halo(c, x, y, r * 0.42, "255,255,255", alpha);
  };
  const halo = (c, x, y, r, rgb, alpha) => {
    if (r <= 0 || alpha <= 0.003) return;
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${rgb},${alpha})`);
    g.addColorStop(0.35, `rgba(${rgb},${alpha * 0.32})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = g;
    c.fillRect(x - r, y - r, r * 2, r * 2);
  };

  const rand = rng(2026);
  const spot = (w, left, h, top) => {
    const [a, b] = [rand() * w - left, rand() * h - top];
    return v({ x: a, y: b }, { x: b, y: a });
  };
  const field = Array.from({ length: 260 }, (_, i) => ({ ...spot(2500, 290, 1500, 210), d: 0.25 + rand() * 0.75, big: i % 13 === 0, ph: rand() * 6.28, sp: 0.7 + rand() * 1.8 }));
  const motes = Array.from({ length: 26 }, () => ({ ...spot(1920, 0, 1080, 0), r: 3 + rand() * 7, ph: rand() * 6.28, d: 0.3 + rand() * 0.7 }));
  const zoomAt = (t) => (t < 30 ? 1 + t * 0.012 - 0.62 * E.in4(clamp((t - 8.9) / 1.05)) : 0.6 + 0.4 * E.expo(clamp((t - 53.9) / 2.4)) + (t - 54) * 0.01);

  function drawBack(t) {
    back.clearRect(0, 0, W, H);
    const day = dayAt(t);
    if (day < 2300) {
      const arrive = t < 30 ? clamp(t / 1.1) : 1;
      for (const s of field) {
        const at1 = (time) => {
          const z = 1 + (zoomAt(time) - 1) * (0.4 + s.d);
          return [CX + (s.x - CX - time * 4 * s.d) * z, CY + (s.y - CY) * z];
        };
        const [x, y] = at1(t);
        if (Math.hypot(x - CX, y - CY) < day * 1.02) continue;
        const a = arrive * (0.35 + 0.65 * s.d) * (0.62 + 0.38 * Math.sin(t * s.sp + s.ph));
        const [px, py] = at1(t - 0.045);
        if (Math.hypot(x - px, y - py) > 3) {
          back.globalAlpha = a * 0.8;
          back.strokeStyle = "#d9ceff";
          back.lineWidth = 1 + s.d * 1.5;
          back.beginPath();
          back.moveTo(px, py);
          back.lineTo(x, y);
          back.stroke();
        }
        if (s.big) {
          halo(back, x, y, 34 * s.d, "190,165,255", a * 0.4);
          star4(back, x, y, 13 * s.d + 3, 0, "#fff", a);
        } else {
          back.globalAlpha = a;
          back.fillStyle = "#fff";
          back.beginPath();
          back.arc(x, y, 0.7 + s.d * 1.25, 0, 7);
          back.fill();
        }
      }
      back.globalAlpha = 1;
    }
    // By day, a few quiet violet stars drift behind the work.
    const calm = clamp((t - 11.2) / 1.5) * (1 - clamp((t - 52.6) / 0.5));
    if (calm > 0)
      for (const m of motes) star4(back, m.x + Math.sin(t * 0.23 + m.ph) * 26, ((m.y - t * 11 * m.d + H * 2) % (H + 100)) - 50, m.r, 0, "#8e6df6", calm * 0.26 * (0.6 + 0.4 * Math.sin(t * 1.3 + m.ph)));
    // The team's lines to the hub, with work moving along them.
    const web = clamp((t - 15.7) / 0.7) * (1 - clamp((t - 20.1) / 0.3));
    if (web > 0)
      for (let i = 0; i < 8; i += 1) {
        const p = agentPoint(i, t);
        const q = agentPoint(i + 1, t);
        const mx = (p.x + q.x) / 2 + ((p.x + q.x) / 2 - CX) * 0.09;
        const my = (p.y + q.y) / 2 + ((p.y + q.y) / 2 - HUB) * 0.09;
        back.globalAlpha = web * 0.42;
        back.strokeStyle = "#a78bfa";
        back.lineWidth = 2.4;
        back.setLineDash([3, 11]);
        back.lineCap = "round";
        back.beginPath();
        back.moveTo(p.x, p.y);
        back.quadraticCurveTo(mx, my, q.x, q.y);
        back.stroke();
        back.setLineDash([]);
        const k = (t * 0.75 + i * 0.37) % 1;
        const bx = (1 - k) ** 2 * p.x + 2 * k * (1 - k) * mx + k * k * q.x;
        const by = (1 - k) ** 2 * p.y + 2 * k * (1 - k) * my + k * k * q.y;
        const vis = web * Math.sin(k * Math.PI);
        halo(back, bx, by, 34, "104,56,239", vis * 0.5);
        star4(back, bx, by, 15, t * 2, "#6838ef", vis);
      }
    back.globalAlpha = 1;
  }

  /** One flight of the star: from, to, how far the path bends, and when. */
  const FLIGHTS = [
    { from: v([850, 840], [560, 1290]), to: v([1560, 470], [700, 1130]), bend: -170, t0: 24.95, t1: 25.4 },
    { from: v([1010, 640], [860, 560]), to: v([1440, 300], [540, 990]), bend: v(-190, 60), t0: 34.05, t1: 34.75 },
    { from: v([1550, 560], [540, 1290]), to: v([1010, 640], [860, 560]), bend: v(-230, 60), t0: 36.75, t1: 37.42 },
  ];
  const flight = (f, t) => {
    const k = E.io(clamp((t - f.t0) / (f.t1 - f.t0)));
    const mx = (f.from[0] + f.to[0]) / 2;
    const my = (f.from[1] + f.to[1]) / 2 + f.bend;
    return [(1 - k) ** 2 * f.from[0] + 2 * k * (1 - k) * mx + k * k * f.to[0], (1 - k) ** 2 * f.from[1] + 2 * k * (1 - k) * my + k * k * f.to[1]];
  };
  const on = (wide, tall) => ({ x: v(wide, tall)[0], y: v(wide, tall)[1] });
  const BURSTS = [
    { t: 10, x: CX, y: CY, n: 90, far: 980, dur: 1.5, size: 15, color: "#8e6df6" },
    { t: 25.4, ...on([1560, 470], [700, 1130]), n: 14, far: 130, dur: 0.7, size: 10, color: "#6838ef" },
    { t: 27.8, ...on([1150, 722], [330, 1400]), n: 26, far: 230, dur: 0.95, size: 12, color: "#6838ef" },
    { t: 34.75, ...on([1440, 300], [540, 990]), n: 14, far: 130, dur: 0.7, size: 10, color: "#6838ef" },
    { t: 37.42, ...on([1010, 640], [860, 560]), n: 26, far: 230, dur: 0.95, size: 12, color: "#6838ef" },
    { t: 46.72, ...on([1385, 474], [860, 830]), n: 16, far: 150, dur: 0.8, size: 10, color: "#6838ef" },
    { t: 54, x: CX, y: CY, n: 80, far: 1000, dur: 1.7, size: 14, color: "#e2d9ff" },
    { t: 59.05, ...on(STAR, STAR), n: 44, far: 420, dur: 1.4, size: 11, color: "#e2d9ff" },
  ].map((b, k) => {
    const r = rng(77 + k);
    return { ...b, bits: Array.from({ length: b.n }, () => ({ a: r() * 6.283, f: 0.3 + r() * 0.7, s: 0.35 + r() * 0.65, sp: (r() - 0.5) * 5 })) };
  });

  function drawFront(t) {
    front.clearRect(0, 0, W, H);
    for (const f of FLIGHTS) {
      const tail = 0.3;
      if (t < f.t0 || t > f.t1 + tail) continue;
      for (let i = 34; i >= 1; i -= 1) {
        const past = t - (i / 34) * tail;
        if (past < f.t0 || past > f.t1) continue;
        const [x, y] = flight(f, past);
        const [x2, y2] = flight(f, past + tail / 34);
        front.globalAlpha = (1 - i / 34) ** 1.6 * 0.75;
        front.strokeStyle = "#7c50f7";
        front.lineCap = "butt";
        front.lineWidth = 13 * (1 - i / 34) + 1;
        front.beginPath();
        front.moveTo(x, y);
        front.lineTo(x2, y2);
        front.stroke();
      }
      front.globalAlpha = 1;
      if (t <= f.t1) {
        const [x, y] = flight(f, t);
        halo(front, x, y, 110, "124,80,247", 0.55);
        star4(front, x, y, 38, t * 5, "#6838ef", 1);
        star4(front, x, y, 17, t * 5, "#fff", 1);
      }
    }
    for (const b of BURSTS) {
      const k = (t - b.t) / b.dur;
      if (k < 0 || k > 1) continue;
      for (const p of b.bits) {
        const d = b.far * p.f * E.out5(k);
        star4(front, b.x + Math.cos(p.a) * d, b.y + Math.sin(p.a) * d + 60 * k * k, b.size * p.s * (1 - k ** 2), t * p.sp, b.color, 1 - k ** 3);
      }
    }
    // The star everything falls into, and opens from.
    for (const [when, peak] of [[9.98, 1], [53.98, 1], [59.02, 0.4]]) {
      const [x, y] = when > 59 ? STAR : [CX, CY];
      const g = t < when ? E.in4(clamp((t - when + 0.75) / 0.75)) * 0.55 : Math.exp(-(t - when) / 0.16);
      if (g < 0.004 || t > when + 1.2) continue;
      flare(front, x, y, 700 * (0.25 + 0.75 * g) * peak, clamp(g * 1.7) * (1 - clamp((t - when - 0.12) / 0.2)));
    }
  }

  updaters.push((t) => {
    Sky.draw(t, { day: dayAt(t), glow: glowAt(t), hue: t * 0.12, cx: t > 57 ? STAR[0] : CX, cy: t > 57 ? STAR[1] : CY });
    drawBack(t);
    drawFront(t);
  });

  FX.ready();
  window.FILM = { duration: DURATION, seek: FX.seek, cues: FX.cues };
  const auto = new URLSearchParams(location.search);
  if (auto.has("play")) {
    const start = performance.now() - Number(auto.get("t") ?? 0) * 1000;
    const loop = () => (FX.seek(((performance.now() - start) / 1000) % DURATION), requestAnimationFrame(loop));
    loop();
  } else FX.seek(Number(auto.get("t") ?? 0));
})();
