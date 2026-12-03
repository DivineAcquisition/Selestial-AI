/**
 * Draws the Jobber App Marketplace gallery images (docs/integrations/jobber/gallery/*.png).
 *
 * Run: node scripts/jobber-gallery.mjs
 *
 * Jobber is shown with its app icon from public/integrations/jobber.png. Every screen shows sample data for a made-up company and only what the read-only connection does. Redraw
 * these once the guided setup is built, and replace them with real screenshots when they exist.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

// Playwright is installed globally in the dev container, not as a project dependency.
const { chromium } = createRequire(import.meta.url)("playwright");

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "docs/integrations/jobber/gallery");
mkdirSync(out, { recursive: true });

const font = readFileSync(join(root, "src/fonts/InterVariable.woff2")).toString("base64");

const MARK =
  "M29.1 0.2C29.04 0.37 26.99 6.07 26.46 7.55C26.26 8.12 25.94 9.03 25.74 9.57C25.54 10.12 25.22 11.03 25.02 11.59C24.81 12.16 24.55 12.9 24.43 13.23C24.3 13.57 23.9 14.69 23.54 15.71C23.17 16.74 22.77 17.84 22.66 18.15C22.54 18.47 21.51 21.35 20.36 24.56C19.22 27.77 18.25 30.43 18.22 30.47C18.15 30.54 18.15 30.55 17.12 29.99C12.43 27.46 8.31 23.1 6.2 18.42C6.07 18.13 5.87 17.68 5.76 17.43C5.46 16.77 4.77 14.65 4.57 13.81C4.48 13.41 4.36 12.88 4.3 12.64C4.17 12.07 3.9 9.9 3.82 8.77C3.77 7.97 3.76 7.91 3.67 8.12C3.62 8.25 3.51 8.49 3.43 8.66C2.48 10.69 1.65 13.58 1.3 16.12C0.07 24.88 2.84 33.39 8.99 39.76L9.78 40.57 9.52 40.73C7.84 41.78 4.01 43.41 1.29 44.23C0.21 44.56 0.07 44.62 0.27 44.66C2.21 45.14 5.88 47.2 8.52 49.31C19.77 58.29 26.69 74.87 28.64 97.47C28.75 98.7 28.85 99.74 28.88 99.78C28.93 99.87 29.42 99.87 29.48 99.77C29.51 99.73 29.61 98.74 29.71 97.58C30.77 85.43 33.03 75.72 36.77 67.24C41.26 57.04 47.99 49.34 55.57 45.72C56.57 45.24 57.95 44.7 58.15 44.7C58.54 44.7 58.19 44.53 57.15 44.21C54.36 43.37 50.59 41.78 48.9 40.73L48.64 40.57 49.4 39.79C50.24 38.93 50.72 38.4 51.07 37.96C51.19 37.79 51.46 37.45 51.67 37.19C52.2 36.52 53.37 34.73 53.91 33.75C56.27 29.49 57.4 25.05 57.39 20.06C57.38 15.95 56.7 12.58 55.12 8.92C54.46 7.38 54.51 7.35 54.4 9.34C53.9 18.04 48.65 26.15 40.94 30.11L40.19 30.5 40.08 30.26C40 30.07 35.44 17.41 34.36 14.34C34.26 14.07 34.08 13.57 33.96 13.23C33.66 12.41 33.36 11.59 31.16 5.45C30.13 2.56 29.25 0.16 29.22 0.13C29.18 0.09 29.13 0.13 29.1 0.2Z";

const tile = (size = 36) => `
  <svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
    <defs><linearGradient id="t${size}" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#6838ef"/><stop offset="1" stop-color="#5126c7"/></linearGradient></defs>
    <rect width="40" height="40" rx="9" fill="url(#t${size})"/>
    <path d="${MARK}" fill="#fff" transform="translate(11.82 6) scale(0.28)"/>
  </svg>`;

/** Jobber's app icon, the same file the app shows (public/integrations/jobber.png). */
const jobberLogo = readFileSync(join(root, "public/integrations/jobber.png")).toString("base64");
const jobberTile = (size = 36) =>
  `<img class="jtile" alt="Jobber" src="data:image/png;base64,${jobberLogo}" style="width:${size}px;height:${size}px;border-radius:${Math.round(size * 0.225)}px">`;

const icon = {
  check: `<svg viewBox="0 0 20 20" width="18" height="18"><circle cx="10" cy="10" r="9" fill="#eee8ff"/><path d="M6 10.4l2.6 2.6L14 7.6" stroke="#6838ef" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  done: `<svg viewBox="0 0 20 20" width="18" height="18"><circle cx="10" cy="10" r="9" fill="#12b76a"/><path d="M6 10.4l2.6 2.6L14 7.6" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  lock: `<svg viewBox="0 0 20 20" width="18" height="18"><rect x="4" y="9" width="12" height="8" rx="2" fill="#6838ef"/><path d="M7 9V7a3 3 0 016 0v2" stroke="#6838ef" stroke-width="2" fill="none"/></svg>`,
  info: `<svg viewBox="0 0 20 20" width="18" height="18"><circle cx="10" cy="10" r="9" fill="#fef0c7"/><path d="M10 9v5M10 6.2v.1" stroke="#b54708" stroke-width="2" stroke-linecap="round"/></svg>`,
  arrow: `<svg viewBox="0 0 20 20" width="16" height="16"><path d="M7 4l6 6-6 6" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  ext: `<svg viewBox="0 0 20 20" width="15" height="15"><path d="M8 4H5a1 1 0 00-1 1v10a1 1 0 001 1h10a1 1 0 001-1v-3M11 4h5v5M16 4l-7 7" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

const agentColor = { Sales: "#6838ef", Dispatch: "#0e9384", Retention: "#dd6b20", Care: "#d6336c" };
const agent = (name) => `<span class="agent"><i style="background:${agentColor[name]}"></i>${name}</span>`;

const css = `
@font-face { font-family: Inter; src: url(data:font/woff2;base64,${font}) format("woff2"); font-weight: 100 900; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: 1280px; height: 800px; overflow: hidden; }
body {
  font-family: Inter, system-ui, sans-serif; font-variation-settings: "opsz" 32; color: #211a35;
  background: radial-gradient(900px 600px at 85% 10%, #eee8ff 0%, rgba(238,232,255,0) 70%),
              radial-gradient(700px 500px at 0% 100%, #f1ecff 0%, rgba(241,236,255,0) 70%), #f8f9fc;
  display: grid; grid-template-columns: 420px 1fr; gap: 44px; padding: 64px 60px 56px 72px; -webkit-font-smoothing: antialiased;
}
.copy { display: flex; flex-direction: column; justify-content: center; position: relative; }
.pair { display: flex; align-items: center; gap: 10px; margin-bottom: 34px; }
.pair .plus { color: #98a2b3; font-weight: 600; }
.pair .names { margin-left: 6px; font-weight: 650; font-size: 15px; color: #475467; }
.step { font-size: 13px; font-weight: 650; letter-spacing: .08em; text-transform: uppercase; color: #6838ef; margin-bottom: 14px; }
h1 { text-wrap: balance; font-size: 42px; line-height: 1.12; letter-spacing: -0.025em; font-weight: 750; margin-bottom: 20px; }
h1 em { font-style: normal; color: #6838ef; }
.lede { text-wrap: pretty; font-size: 18px; line-height: 1.55; color: #475467; max-width: 380px; }
.sample { position: absolute; bottom: 0; left: 0; font-size: 12px; color: #98a2b3; }
.jtile { display: block; flex: none; }
.win { align-self: center; background: #fff; border-radius: 20px; border: 1px solid #e4e7ef;
  box-shadow: 0 30px 60px -20px rgba(81,38,199,.22), 0 8px 20px -8px rgba(33,26,53,.08); overflow: hidden; }
.bar { display: flex; align-items: center; gap: 10px; padding: 14px 22px; border-bottom: 1px solid #eef0f5; font-size: 13.5px; color: #667085; }
.bar b { color: #211a35; font-weight: 650; }
.bar .sep { color: #d0d5dd; }
.bar .right { margin-left: auto; }
.body { padding: 26px 28px 28px; }
.title { font-size: 22px; font-weight: 700; letter-spacing: -0.015em; margin-bottom: 6px; }
.sub { font-size: 14.5px; color: #667085; line-height: 1.5; margin-bottom: 20px; }
.pill { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 600; padding: 4px 10px; border-radius: 999px; }
.pill.violet { background: #eee8ff; color: #5126c7; }
.pill.green { background: #e7f8ef; color: #067647; }
.pill.amber { background: #fef6e7; color: #b54708; }
.pill.gray { background: #f2f4f7; color: #475467; }
.pill .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.btn { display: inline-flex; align-items: center; gap: 8px; height: 40px; padding: 0 18px; border-radius: 11px; font-size: 14.5px; font-weight: 650; }
.btn.primary { background: #6838ef; color: #fff; box-shadow: 0 6px 14px -6px rgba(104,56,239,.6); }
.btn.ghost { background: #fff; color: #344054; border: 1px solid #e4e7ef; }
.row { display: flex; align-items: center; gap: 12px; }
.list { border: 1px solid #eef0f5; border-radius: 14px; }
.list > div { display: flex; align-items: center; gap: 12px; padding: 13px 16px; font-size: 14.5px; }
.list > div + div { border-top: 1px solid #eef0f5; }
.muted { color: #667085; }
.small { font-size: 13px; }
.note { display: flex; gap: 10px; align-items: flex-start; background: #f8f6ff; border: 1px solid #e6defe; border-radius: 12px; padding: 12px 14px; font-size: 13.5px; line-height: 1.5; color: #3b2a77; }
.note.warn { background: #fffaeb; border-color: #fdeccc; color: #7a2e0e; }
.agent { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 650; color: #344054; }
.agent i { width: 9px; height: 9px; border-radius: 3px; display: inline-block; }
.toggle { margin-left: auto; width: 38px; height: 22px; border-radius: 999px; background: #6838ef; position: relative; flex: none; }
.toggle::after { content: ""; position: absolute; top: 3px; right: 3px; width: 16px; height: 16px; border-radius: 50%; background: #fff; }
.toggle.off { background: #d0d5dd; } .toggle.off::after { right: auto; left: 3px; }
.track { height: 6px; border-radius: 99px; background: #eef0f5; overflow: hidden; width: 160px; }
.track i { display: block; height: 100%; background: linear-gradient(90deg, #6838ef, #8b6cf6); border-radius: 99px; }
.num { font-variant-numeric: tabular-nums; font-weight: 650; }
.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.card { border: 1px solid #eef0f5; border-radius: 14px; padding: 16px; }
.k { font-size: 12px; font-weight: 650; letter-spacing: .06em; text-transform: uppercase; color: #98a2b3; margin-bottom: 8px; }
`;

const page = ({ step, title, lede, win }) => `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${css}</style></head><body>
  <div class="copy">
    <div class="pair">${tile(40)}<span class="plus">+</span>${jobberTile(40)}<span class="names">Selestial for Jobber</span></div>
    <div class="step">${step}</div>
    <h1>${title}</h1>
    <p class="lede">${lede}</p>
    <div class="sample">Sample data for illustration</div>
  </div>
  ${win}
</body></html>`;

const bar = (path, right = "") =>
  `<div class="bar">${tile(22)}<b>Selestial</b><span class="sep">/</span>${path}${right ? `<span class="right">${right}</span>` : ""}</div>`;

const screens = [
  {
    file: "1-connect.png",
    step: "Works alongside Jobber",
    title: `Connect Jobber. Give your <em>AI team</em> the context to get to work.`,
    lede: "Keep running your business in Jobber. Selestial's AI agents read your clients, quotes, jobs and visits, and show you where work needs attention.",
    win: `<div class="win" style="width:700px">${bar("Connected apps")}
      <div class="body">
        <div class="row" style="justify-content:center;gap:22px;margin:10px 0 26px">
          ${jobberTile(64)}
          <svg width="150" height="10"><line x1="0" y1="5" x2="150" y2="5" stroke="#c4b5fd" stroke-width="2" stroke-dasharray="6 6"/></svg>
          ${tile(64)}
        </div>
        <div style="text-align:center;margin-bottom:24px">
          <div class="title">Jobber</div>
          <div class="sub" style="margin:0 auto;max-width:440px">Your clients, quotes, jobs and visits stay in Jobber. Selestial reads them so your AI team can help.</div>
        </div>
        <div class="grid2" style="margin-bottom:24px">
          <div class="card">${agent("Sales")}<div class="small muted" style="margin-top:6px;line-height:1.45">Requests and quotes that may need a follow-up</div></div>
          <div class="card">${agent("Dispatch")}<div class="small muted" style="margin-top:6px;line-height:1.45">Upcoming visits and who is assigned</div></div>
          <div class="card">${agent("Retention")}<div class="small muted" style="margin-top:6px;line-height:1.45">Regular customers with nothing booked</div></div>
          <div class="card">${agent("Care")}<div class="small muted" style="margin-top:6px;line-height:1.45">Completed work and service notes</div></div>
        </div>
        <div class="row" style="justify-content:center"><span class="btn primary">Connect Jobber ${icon.arrow}</span></div>
      </div></div>`,
  },
  {
    file: "2-confirm.png",
    step: "Step 1 · Connect safely",
    title: `See exactly what Selestial <em>can read</em>.`,
    lede: "Sign in with Jobber, confirm it's the right business, and see what's shared before anything is imported. No passwords are shared with Selestial.",
    win: `<div class="win" style="width:700px">${bar("Connect Jobber", `<span class="pill green"><span class="dot"></span>Signed in with Jobber</span>`)}
      <div class="body">
        <div class="k">Confirm your business</div>
        <div class="card row" style="margin-bottom:22px">
          ${jobberTile(44)}
          <div><div style="font-weight:700;font-size:16px">Maple &amp; Main Cleaning</div><div class="small muted">Jobber account · connected by the account owner</div></div>
          <span class="pill violet" style="margin-left:auto">This is my business</span>
        </div>
        <div class="k">What Selestial can see</div>
        <div class="list" style="margin-bottom:18px">
          <div>${icon.check}Clients, contact details and properties</div>
          <div>${icon.check}Requests and quotes</div>
          <div>${icon.check}Jobs, recurring schedules and each visit</div>
          <div>${icon.check}Team members assigned to visits</div>
          <div>${icon.check}Invoices<span class="pill gray" style="margin-left:auto">View only</span></div>
        </div>
        <div class="note">${icon.lock}<div><b>View only.</b> Selestial doesn't change anything in Jobber or contact your customers. You can disconnect at any time.</div></div>
      </div></div>`,
  },
  {
    file: "3-choose.png",
    step: "Step 2 · Set it up your way",
    title: `Choose what to bring in, and how your <em>AI team</em> helps.`,
    lede: "Sensible defaults to start. Past records give your agents context, and they never trigger a batch of messages to old customers.",
    win: `<div class="win" style="width:700px">${bar("Connect Jobber", `<span class="small">Step 2 of 4</span>`)}
      <div class="body">
        <div class="k">Bring over</div>
        <div class="list" style="margin-bottom:22px">
          <div>Clients and properties<span class="toggle"></span></div>
          <div>Requests and quotes<span class="toggle"></span></div>
          <div>Jobs and visits <span class="muted small">· past 12 months and everything upcoming</span><span class="toggle"></span></div>
          <div>Invoices <span class="muted small">· view only</span><span class="toggle off"></span></div>
        </div>
        <div class="k">Your AI team's role</div>
        <div class="list" style="margin-bottom:18px">
          <div>${agent("Sales")}<span class="pill violet" style="margin-left:auto">Show me findings</span></div>
          <div>${agent("Dispatch")}<span class="pill violet" style="margin-left:auto">Show me findings</span></div>
          <div>${agent("Retention")}<span class="pill violet" style="margin-left:auto">Show me findings</span></div>
          <div>${agent("Care")}<span class="pill violet" style="margin-left:auto">Show me findings</span></div>
        </div>
        <div class="row" style="justify-content:flex-end;gap:10px"><span class="btn ghost">Back</span><span class="btn primary">Review setup</span></div>
      </div></div>`,
  },
  {
    file: "4-sync.png",
    step: "Step 3 · Start syncing",
    title: `Watch your records <em>come in</em>.`,
    lede: "Jobber stays your system of record. After the first import, changes you make in Jobber show up in Selestial automatically.",
    win: `<div class="win" style="width:700px">${bar("Connected apps · Jobber", `<span class="pill violet"><span class="dot"></span>Importing existing records</span>`)}
      <div class="body">
        <div class="title">Bringing in Maple &amp; Main Cleaning</div>
        <div class="sub">You can leave this page. We'll let you know when it's done.</div>
        <div class="list" style="margin-bottom:20px">
          <div>${icon.done}Clients<span class="num" style="margin-left:auto">412</span></div>
          <div>${icon.done}Properties<span class="num" style="margin-left:auto">455</span></div>
          <div>${icon.done}Requests and quotes<span class="num" style="margin-left:auto">131</span></div>
          <div>${icon.done}Jobs<span class="num" style="margin-left:auto">238</span></div>
          <div>${icon.check}Visits<span class="muted small" style="margin-left:auto;margin-right:12px">1,372 of 1,904</span><span class="track"><i style="width:72%"></i></span></div>
          <div><span style="width:18px"></span><span class="muted">Team members</span><span class="pill gray" style="margin-left:auto">Up next</span></div>
        </div>
        <div class="note">${icon.check}<div>Each recurring job keeps every visit separate, so a skipped or moved visit stays exactly as it is in Jobber.</div></div>
      </div></div>`,
  },
  {
    file: "5-findings.png",
    step: "Step 4 · Your AI team gets to work",
    title: `Records become <em>findings</em> you can act on.`,
    lede: "Each finding shows its evidence, and what Selestial can't know from Jobber alone, so you decide what happens next.",
    win: `<div class="win" style="width:720px">${bar("Findings from Jobber", `<span class="pill green"><span class="dot"></span>Connected</span>`)}
      <div class="body" style="padding-top:20px">
        <div class="card" style="margin-bottom:12px">
          <div class="row" style="margin-bottom:8px">${agent("Sales")}<span class="pill amber" style="margin-left:auto">Needs context</span></div>
          <div style="font-weight:650;font-size:15.5px;margin-bottom:4px">14 quotes sent more than a week ago, not yet approved</div>
          <div class="small muted" style="line-height:1.5">Jobber doesn't share message history. Connect your texting or email so Sales can check whether these customers already replied.</div>
        </div>
        <div class="card" style="margin-bottom:12px">
          <div class="row" style="margin-bottom:8px">${agent("Dispatch")}<span class="pill violet" style="margin-left:auto">Review</span></div>
          <div style="font-weight:650;font-size:15.5px;margin-bottom:4px">3 visits this week have no team member assigned in Jobber</div>
          <div class="small muted" style="line-height:1.5">A cleaner may have been arranged outside Jobber. Check before making changes.</div>
        </div>
        <div class="card">
          <div class="row" style="margin-bottom:8px">${agent("Retention")}<span class="pill violet" style="margin-left:auto">Review</span></div>
          <div style="font-weight:650;font-size:15.5px;margin-bottom:4px">22 regular customers with no visit in 45 days and nothing booked</div>
          <div class="small muted" style="line-height:1.5">That doesn't mean they've left. Some may be on a planned break or booking by phone.</div>
        </div>
      </div></div>`,
  },
  {
    file: "6-review.png",
    step: "You stay in control",
    title: `Check the evidence, <em>then decide</em>.`,
    lede: "Every finding links back to the exact record in Jobber. Nothing changes and no customer is contacted unless you decide.",
    win: `<div class="win" style="width:700px">${bar("Findings · Dispatch")}
      <div class="body">
        <div class="row" style="margin-bottom:10px">${agent("Dispatch")}<span class="pill violet" style="margin-left:auto">Waiting for you</span></div>
        <div class="title">Dispatch found an unassigned visit</div>
        <div class="sub">Thursday's 9:00 AM cleaning has no assigned team member in Jobber.</div>
        <div class="grid2" style="margin-bottom:16px">
          <div class="card"><div class="k">Visit</div><div style="font-weight:650">Thu, Dec 10 · 9:00 – 11:30 AM</div><div class="small muted">Recurring every 2 weeks · visit 14</div></div>
          <div class="card"><div class="k">Client</div><div style="font-weight:650">Dana Whitfield</div><div class="small muted">18 Alder Court, Unit 2</div></div>
        </div>
        <div class="note warn" style="margin-bottom:20px">${icon.info}<div><b>Not known from Jobber:</b> whether a cleaner was arranged by text or phone.</div></div>
        <div class="row" style="gap:10px;flex-wrap:wrap">
          <span class="btn primary">Review visit</span>
          <span class="btn ghost">Check available cleaners</span>
          <span class="btn ghost">Open in Jobber ${icon.ext}</span>
        </div>
        <div class="small muted" style="margin-top:16px">No customer will be contacted · Nothing changes in Jobber</div>
      </div></div>`,
  },
];

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
const tab = await context.newPage();
for (const s of screens) {
  const html = page(s);
  await tab.setContent(html, { waitUntil: "load" });
  await tab.evaluate(() => document.fonts.ready);
  await tab.screenshot({ path: join(out, s.file) });
  console.log("wrote", s.file);
}
await browser.close();
