/* The pieces of the film: brand marks and the product's own cards, in the words of src/lib/marketing. All records are fictional. */
window.PARTS = (() => {
  // From public/brand/selestial-logo.svg.
  const MARK = "M29.1 0.2C29.04 0.37 26.99 6.07 26.46 7.55C26.26 8.12 25.94 9.03 25.74 9.57C25.54 10.12 25.22 11.03 25.02 11.59C24.81 12.16 24.55 12.9 24.43 13.23C24.3 13.57 23.9 14.69 23.54 15.71C23.17 16.74 22.77 17.84 22.66 18.15C22.54 18.47 21.51 21.35 20.36 24.56C19.22 27.77 18.25 30.43 18.22 30.47C18.15 30.54 18.15 30.55 17.12 29.99C12.43 27.46 8.31 23.1 6.2 18.42C6.07 18.13 5.87 17.68 5.76 17.43C5.46 16.77 4.77 14.65 4.57 13.81C4.48 13.41 4.36 12.88 4.3 12.64C4.17 12.07 3.9 9.9 3.82 8.77C3.77 7.97 3.76 7.91 3.67 8.12C3.62 8.25 3.51 8.49 3.43 8.66C2.48 10.69 1.65 13.58 1.3 16.12C0.07 24.88 2.84 33.39 8.99 39.76L9.78 40.57 9.52 40.73C7.84 41.78 4.01 43.41 1.29 44.23C0.21 44.56 0.07 44.62 0.27 44.66C2.21 45.14 5.88 47.2 8.52 49.31C19.77 58.29 26.69 74.87 28.64 97.47C28.75 98.7 28.85 99.74 28.88 99.78C28.93 99.87 29.42 99.87 29.48 99.77C29.51 99.73 29.61 98.74 29.71 97.58C30.77 85.43 33.03 75.72 36.77 67.24C41.26 57.04 47.99 49.34 55.57 45.72C56.57 45.24 57.95 44.7 58.15 44.7C58.54 44.7 58.19 44.53 57.15 44.21C54.36 43.37 50.59 41.78 48.9 40.73L48.64 40.57 49.4 39.79C50.24 38.93 50.72 38.4 51.07 37.96C51.19 37.79 51.46 37.45 51.67 37.19C52.2 36.52 53.37 34.73 53.91 33.75C56.27 29.49 57.4 25.05 57.39 20.06C57.38 15.95 56.7 12.58 55.12 8.92C54.46 7.38 54.51 7.35 54.4 9.34C53.9 18.04 48.65 26.15 40.94 30.11L40.19 30.5 40.08 30.26C40 30.07 35.44 17.41 34.36 14.34C34.26 14.07 34.08 13.57 33.96 13.23C33.66 12.41 33.36 11.59 31.16 5.45C30.13 2.56 29.25 0.16 29.22 0.13C29.18 0.09 29.13 0.13 29.1 0.2Z";
  const WORD = "M112.17 82.77Q107.65 82.77 103.74 81.11Q99.84 79.44 97.04 76.43Q94.25 73.43 92.91 69.45L100.21 66.26Q101.98 70.43 105.26 72.76Q108.53 75.09 112.66 75.09Q114.98 75.09 116.68 74.36Q118.38 73.62 119.33 72.33Q120.28 71.03 120.28 69.28Q120.28 67.13 119.02 65.76Q117.76 64.38 115.22 63.59L106.01 60.63Q100.43 58.85 97.57 55.4Q94.71 51.94 94.71 47.21Q94.71 43.07 96.75 39.92Q98.79 36.77 102.43 35Q106.07 33.23 110.77 33.23Q115.09 33.23 118.71 34.73Q122.32 36.24 124.92 38.91Q127.53 41.59 128.8 45.23L121.58 48.43Q120.18 44.86 117.34 42.88Q114.49 40.91 110.79 40.91Q108.6 40.91 106.92 41.63Q105.23 42.36 104.31 43.7Q103.4 45.05 103.4 46.82Q103.4 48.82 104.69 50.35Q105.97 51.88 108.58 52.7L117.39 55.49Q123.16 57.31 126.04 60.61Q128.91 63.91 128.91 68.73Q128.91 72.83 126.78 76.01Q124.64 79.18 120.89 80.98Q117.14 82.77 112.17 82.77ZM151.36 82.77Q145.95 82.77 141.89 80.32Q137.82 77.88 135.56 73.7Q133.31 69.53 133.31 64.41Q133.31 59.14 135.62 55.04Q137.93 50.94 141.87 48.58Q145.81 46.21 150.75 46.21Q154.83 46.21 157.98 47.55Q161.13 48.88 163.31 51.26Q165.49 53.63 166.63 56.71Q167.78 59.79 167.78 63.32Q167.78 64.25 167.69 65.2Q167.6 66.15 167.37 66.89H140.31V60.45H162.57L158.56 63.44Q159.19 60.48 158.31 58.16Q157.44 55.84 155.46 54.49Q153.49 53.14 150.75 53.14Q148.06 53.14 146.02 54.47Q143.99 55.81 142.92 58.35Q141.86 60.88 142.09 64.48Q141.81 67.73 142.95 70.19Q144.08 72.64 146.3 74Q148.51 75.36 151.46 75.36Q154.34 75.36 156.37 74.14Q158.39 72.92 159.56 70.89L166.39 74.19Q165.36 76.7 163.16 78.64Q160.96 80.58 157.96 81.68Q154.96 82.77 151.36 82.77ZM172.87 82V33.23H181.32V82ZM204.45 82.77Q199.04 82.77 194.97 80.32Q190.91 77.88 188.65 73.7Q186.4 69.53 186.4 64.41Q186.4 59.14 188.71 55.04Q191.02 50.94 194.96 48.58Q198.9 46.21 203.84 46.21Q207.92 46.21 211.07 47.55Q214.22 48.88 216.4 51.26Q218.58 53.63 219.72 56.71Q220.87 59.79 220.87 63.32Q220.87 64.25 220.78 65.2Q220.69 66.15 220.46 66.89H193.4V60.45H215.66L211.65 63.44Q212.28 60.48 211.4 58.16Q210.53 55.84 208.55 54.49Q206.58 53.14 203.84 53.14Q201.15 53.14 199.11 54.47Q197.08 55.81 196.01 58.35Q194.95 60.88 195.18 64.48Q194.9 67.73 196.04 70.19Q197.17 72.64 199.39 74Q201.6 75.36 204.55 75.36Q207.43 75.36 209.46 74.14Q211.48 72.92 212.65 70.89L219.48 74.19Q218.45 76.7 216.25 78.64Q214.05 80.58 211.05 81.68Q208.05 82.77 204.45 82.77ZM239.29 82.77Q233.71 82.77 229.56 80.09Q225.41 77.41 223.83 72.85L230.16 69.86Q231.55 72.77 233.95 74.45Q236.36 76.12 239.29 76.12Q241.61 76.12 242.97 75.11Q244.32 74.11 244.32 72.38Q244.32 71.35 243.77 70.68Q243.22 70 242.31 69.52Q241.39 69.03 240.26 68.73L234.53 67.12Q230.1 65.86 227.83 63.19Q225.55 60.53 225.55 56.92Q225.55 53.7 227.2 51.3Q228.84 48.9 231.77 47.55Q234.7 46.21 238.46 46.21Q243.42 46.21 247.24 48.59Q251.05 50.98 252.63 55.28L246.24 58.27Q245.33 55.91 243.21 54.5Q241.08 53.1 238.41 53.1Q236.28 53.1 235.05 54.05Q233.82 55 233.82 56.58Q233.82 57.55 234.33 58.24Q234.85 58.93 235.8 59.4Q236.75 59.87 237.94 60.22L243.58 61.9Q247.91 63.17 250.24 65.77Q252.57 68.37 252.57 72.09Q252.57 75.27 250.89 77.67Q249.22 80.07 246.25 81.42Q243.29 82.77 239.29 82.77ZM273.8 82.39Q267.85 82.39 264.59 79.12Q261.33 75.86 261.33 69.97V54.47H255.29V46.98H255.93Q258.51 46.98 259.92 45.61Q261.33 44.23 261.33 41.65V38.99H269.79V46.98H277.87V54.47H269.79V69.48Q269.79 71.27 270.4 72.5Q271.01 73.72 272.34 74.35Q273.67 74.98 275.7 74.98Q276.16 74.98 276.78 74.91Q277.39 74.85 278 74.78V82Q277.08 82.14 275.92 82.27Q274.76 82.39 273.8 82.39ZM283.11 82V46.98H291.56V82ZM283.11 43.02V34H291.56V43.02ZM308.72 82.77Q305.04 82.77 302.32 81.54Q299.6 80.31 298.12 78.05Q296.64 75.78 296.64 72.71Q296.64 69.81 297.94 67.54Q299.25 65.26 301.96 63.72Q304.67 62.17 308.77 61.53L320.22 59.66V66.07L310.36 67.79Q307.88 68.24 306.65 69.38Q305.42 70.52 305.42 72.42Q305.42 74.2 306.79 75.28Q308.17 76.36 310.25 76.36Q312.92 76.36 314.93 75.21Q316.95 74.06 318.07 72.09Q319.19 70.11 319.19 67.73V58.68Q319.19 56.41 317.44 54.91Q315.69 53.41 312.76 53.41Q310.04 53.41 307.97 54.87Q305.9 56.32 304.93 58.69L298.04 55.34Q299.05 52.57 301.27 50.53Q303.48 48.48 306.53 47.34Q309.57 46.21 313.1 46.21Q317.38 46.21 320.68 47.79Q323.97 49.37 325.81 52.17Q327.64 54.97 327.64 58.68V82H319.67V76.02L321.49 75.91Q320.11 78.13 318.23 79.66Q316.35 81.19 313.98 81.98Q311.6 82.77 308.72 82.77ZM334.13 82V33.23H342.59V82Z";

  const mark = (fill = "url(#mk)", size = 200) =>
    `<svg width="${size * 0.62}" height="${size}" viewBox="-2 -2 62 104" style="display:block;overflow:visible"><defs><linearGradient id="mk" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="58" y2="108"><stop offset="0" stop-color="#7C50F7"/><stop offset="1" stop-color="#5126C7"/></linearGradient></defs><path d="${MARK}" fill="${fill}"/></svg>`;
  /** The wordmark alone, cropped to its letters. */
  const word = (fill = "#211A35", height = 120) => {
    const box = { x: 90, y: 28, w: 258, h: 60 };
    return `<svg width="${(height * box.w) / box.h}" height="${height}" viewBox="${box.x} ${box.y} ${box.w} ${box.h}" style="display:block"><path d="${WORD}" fill="${fill}"/></svg>`;
  };

  const face = (id, size = 52) => `<img class="face" src="../../public/agents/${id}.webp" style="width:${size}px;height:${size}px" />`;
  const ICON = {
    check: '<path d="M4.5 12.5l5 5L19.5 7"/>',
    msg: '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 4v-4A2.5 2.5 0 0 1 4 13.500z"/>',
    mail: '<rect x="3.500" y="5.500" width="17" height="13" rx="2.500"/><path d="M4 7.500l8 6 8-6"/>',
    phone: '<path d="M6 4h3l1.500 4-2 1.500a11 11 0 0 0 5 5l1.500-2 4 1.500v3A2 2 0 0 1 17 19 13 13 0 0 1 4 6a2 2 0 0 1 2-2z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4.500 20a7.500 7.500 0 0 1 15 0"/>',
    cal: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M8.500 3v4M15.500 3v4"/>',
  };
  const icon = (name, size = 24, color = "currentColor", w = 2.2) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" style="flex:none;display:block">${ICON[name]}</svg>`;
  const chip = (tone, text, cls = "") => `<span class="chip ${tone} ${cls}">${tone === "done" ? icon("check", 21, "currentColor", 3) : ""}${text}</span>`;

  const COLORS = { msg: ["#e7f7ee", "#0c8a55"], mail: ["#eee8ff", "#6838ef"], phone: ["#fdecec", "#c52b36"], user: ["#fff3dc", "#a55f00"] };
  const note = ({ kind, who, text, when = "now" }, cls = "") =>
    `<div class="note ${cls}"><span class="ic" style="background:${COLORS[kind][0]}">${icon(kind, 26, COLORS[kind][1])}</span><div class="grow"><b>${who}<span>${when}</span></b><p>${text}</p></div></div>`;

  const chat = () => `<div class="card chat" style="width:850px">
    <div class="head">${face("sales")}<div class="grow">Sales <span class="sub">· Erin L., new customer</span></div><span class="tag">Example</span></div>
    <div style="display:grid;gap:19px;padding:28px;height:520px;align-content:start">
      <div class="msg in m1">Hi! How much for a three-bedroom, two-bath home in 78701? Friday would be great.</div>
      <div class="stack"><div class="msg out dots m2d" style="align-self:start"><i></i><i></i><i></i></div>
      <div class="msg out m2">A standard clean would be $185. We have Friday at 9 AM or 1 PM. Would either work for you?</div></div>
      <div class="msg in m3">9 AM works!</div>
      <div class="booked" style="width:fit-content;margin-top:8px;transform-origin:0 50%">${chip("done", "Booked · Friday, 9 AM")}</div>
    </div></div>`;

  const line = (label, value, cls) => `<div class="${cls}" style="display:flex;justify-content:space-between;font-size:25px;padding:9px 0"><span style="color:#4d4862">${label}</span><b style="font-weight:600;font-variant-numeric:tabular-nums">${value}</b></div>`;
  const quote = () => `<div class="card quote" style="width:440px;padding:26px 30px 24px">
    <div style="font-size:21px;font-weight:620;color:#5126c7;margin-bottom:8px">From your price list</div>
    ${line("Standard clean", "$120", "q q1")}${line("2 extra bedrooms", "$40", "q q2")}${line("1 extra bathroom", "$25", "q q3")}
    <div class="q4" style="display:flex;justify-content:space-between;align-items:baseline;border-top:1.5px solid #eeeaf7;margin-top:10px;padding-top:12px"><span style="font-weight:620">A visit</span><b class="total" style="font-size:58px;font-weight:680;letter-spacing:-.045em;line-height:1.1;font-variant-numeric:tabular-nums">$185</b></div></div>`;

  const cand = (n, name, detail, chips, cls) => `<div class="row ${cls}"><span class="wash" ${n === 1 ? "" : 'style="display:none"'}></span><span class="num">${n}</span><div class="grow"><b>${name}</b><small>${detail}</small></div><div class="stack">${chips}</div></div>`;
  const board = () => `<div class="card board" style="width:980px">
    <div class="head">${icon("cal", 32, "#5e5872")}<div class="grow">214 Oak Street <span class="sub">· Thursday, 9 AM</span></div><div class="stack">${chip("needs", "Uncovered", "s1")}${chip("sent", "Offer sent", "s2")}${chip("done", "Covered", "s3")}</div></div>
    <div class="row r0"><span class="num round">J</span><div class="grow"><b>Jo called out</b><small>“So sorry — I can’t make Thursday’s 9 AM at Oak Street.”</small></div>${chip("wait", "Released")}</div>
    ${cand(1, "Priya S.", "Available · 6 miles · cleared for this service", chip("wait", "First in your order", "p1") + chip("sent", "Offered", "p2") + chip("done", "Accepted", "p3"), "r1")}
    ${cand(2, "Luis R.", "Available from 9 AM · 4 miles", chip("wait", "Next"), "r2")}
    ${cand("–", "Sam W.", "Not enough time between jobs", chip("wait", "Ruled out"), "r3")}</div>`;

  const offer = () => `<div class="phone offer"><div class="screen" style="background:#f8f7fc"><div class="isle"></div>
    <div class="lock night" style="position:absolute;inset:0;z-index:3;text-align:center;padding-top:84px"><div style="font-size:23px;font-weight:560;opacity:.85">Wednesday</div><div style="font-size:112px;font-weight:600;letter-spacing:-.05em;line-height:1.05">9:04</div><div style="position:absolute;left:0;right:0;bottom:58px;font-size:22px;font-weight:560;opacity:.85">Priya’s phone</div></div>
    <div style="padding:76px 24px 0">
      <div style="display:flex;align-items:center;gap:13px;font-weight:620;font-size:23px">${face("dispatch", 46)}<div>Dispatch<small style="display:block;font-size:18px;font-weight:480;color:#5e5872;line-height:1.2">Text to Priya</small></div></div>
      <div class="msg in of1" style="max-width:100%;font-size:23px;margin-top:24px;padding:17px 21px;background:#ebe7f5">Hi Priya, can you take this visit?</div>
      <div class="of2" style="background:#fff;border-radius:28px;padding:24px;margin-top:15px;box-shadow:0 0 0 1.5px #ece8f6,0 24px 40px -26px rgba(58,38,176,.5)">
        <div style="font-size:19px;font-weight:620;color:#5126c7">Standard clean</div>
        <div style="font-size:35px;font-weight:670;letter-spacing:-.035em;line-height:1.16;margin:5px 0 7px">Thursday, 9 AM</div>
        <div style="font-size:22px;color:#5e5872">214 Oak Street</div>
        <div class="btn fill acc" style="margin-top:21px">Accept</div><div class="btn line dec" style="margin-top:11px">Decline</div>
      </div>
      <div class="of3" style="display:flex;align-items:center;gap:13px;margin-top:17px;padding:18px 20px;border-radius:24px;background:#e9f8f1;color:#06603f;font-weight:620;font-size:23px"><span style="width:38px;height:38px;border-radius:50%;background:#0a8f5f;display:grid;place-items:center">${icon("check", 22, "#fff", 3.4)}</span>It’s yours, Priya.</div>
    </div></div></div>`;

  const decision = () => `<div class="card decision" style="width:1010px">
    <div class="head">${face("sales")}<div class="grow">Sales</div><div class="stack">${chip("needs", "Waits for you", "d1")}${chip("done", "You decided", "d2")}</div></div>
    <div style="padding:32px 34px 34px"><div style="font-size:39px;font-weight:640;letter-spacing:-.034em;line-height:1.22">Maria asked for 20% off a recurring clean.</div>
      <div style="font-size:28px;color:#5e5872;margin-top:9px">Your limit is 10%.</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:28px"><div class="btn fill ten" style="height:80px;font-size:28px">Offer 10%</div><div class="btn line keep" style="height:80px;font-size:28px">Keep my price</div></div></div></div>`;

  const srow = (agent, kind, text, tone, label) => `<div class="row w" style="padding:15px 28px;${tone === "needs" ? "background:#fffaf0" : ""}">${face(agent, 50)}<div class="grow"><b>${kind}</b><small>${text}</small></div>${chip(tone, label)}</div>`;
  const summary = () => `<div class="card summary" style="width:900px"><div class="head">${icon("mail", 32, "#5e5872")}<div class="grow">Your weekly summary</div><span class="tag">Example</span></div>
    <div class="gname am w">Needs you</div>${srow("recruiter", "Hiring decision", "Dana K. finished her interview", "needs", "Your call")}
    <div class="gname w">Done</div>${srow("sales", "Visit booked", "Erin L. · Friday, 9 AM", "done", "Booked")}${srow("dispatch", "Visit covered", "Oak Street · Thursday, 9 AM · Priya", "done", "Covered")}${srow("dispatch", "Job completed", "Oak Street · Priya sent her checklist and photos", "done", "Completed")}
    <div class="gname w">Waiting on someone else</div>${srow("sales", "Quote follow-up", "Monday’s quote has no reply yet. Sales follows up tomorrow.", "wait", "Waiting")}</div>`;

  const activity = () => `<div class="card" style="width:900px"><div class="head">Activity</div>${srow("sales", "Quote sent", "Erin L. · $185 standard clean", "done", "Sent")}${srow("dispatch", "Offer accepted", "Priya S. · from her text link", "done", "Accepted")}${srow("recruiter", "Application finished", "Dana K. · after one reminder", "done", "Complete")}</div>`;
  const review = () => `<div class="card" style="width:640px"><div class="head">${face("quality")}<div class="grow">Quality <span class="sub">· 214 Oak Street</span></div></div>${["Checklist", "Kitchen photos", "Bathroom photos"].map((item) => `<div class="row" style="padding:17px 28px"><b class="grow">${item}</b>${chip("done", "In")}</div>`).join("")}</div>`;

  return { activity, review, mark, word, face, icon, chip, note, chat, quote, board, offer, decision, summary };
})();
