#!/usr/bin/env node
/**
 * The demo booking emails and texts, rendered by the code that sends them, for a synthetic person and company.
 * Sends nothing and calls no service. Writes .html, .txt and .png files to docs/sales/demo-follow-up/.
 *
 *   node scripts/demo-email-previews.mjs [--no-images]
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { build } from "esbuild";

const root = resolve(import.meta.dirname, "..");
// Written, never read back.
const out = join(root, "docs", "sales", "demo-follow-up");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const bundled = await build({
  stdin: {
    contents: `
      export * from "./convex/lib/demo/sequence/copy";
      export { OBSERVATIONS } from "./convex/lib/demo/research/observe";
      export { SELESTIAL_POSTAL_ADDRESS } from "./convex/lib/growth/unsubscribe";`,
    resolveDir: root,
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  logLevel: "error",
});
const kit = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

const MARK = "https://www.selestial.io/email/selestial-mark.png";
const jordan = { name: "Jordan Ellis", company: "Harbor Pine Cleaning", focus: "hiring", topic: null, tools: "Spreadsheets/texts", teamSize: "6–15" };
const taylor = { name: "Taylor Brooks", company: "Cedar Row Cleaning", focus: "leads", topic: null, tools: "Jobber", teamSize: "2–5" };
const unknown = { name: "Sam Rivers", company: null, focus: null, topic: null, tools: null, teamSize: null };
const start = Date.UTC(2027, 2, 4, 19, 0); // Thursday, March 4, 2027, 2:00 PM Eastern
const HOUR = 3_600_000;
const at = (before, more = {}) => ({
  now: start - before,
  start,
  end: start + HOUR / 2,
  zone: "America/New_York",
  joinUrl: "https://meet.google.com/abc-defg-hij",
  reschedule: "https://app.cal.com/reschedule/synthetic-booking",
  cancel: "https://app.cal.com/booking/synthetic-booking?cancel=true",
  manage: "https://app.cal.com/booking/synthetic-booking",
  ...more,
});
const frame = { postal: kit.SELESTIAL_POSTAL_ADDRESS, markUrl: MARK };
const appointment = (kind, known, when) => kit.appointmentEmail(kind, known, when, frame);
const founder = (note) => kit.founderEmail(note, kit.SELESTIAL_POSTAL_ADDRESS);
const prep = (known, hiringVersion = "preferred") => founder(kit.prepNote(known, { video: null, hiringVersion }));
const shifts = kit.OBSERVATIONS.find((row) => row.kind === "evening_office_shifts");
const notes = {
  topic: "hiring",
  process: "how you hire cleaners today",
  obstacle: "it takes a few days of texting before you know which nights someone can work",
  recommendation: "I’d put availability on the application first, so you only call people who can cover your evening shifts",
  nextStep: "I’ll send the two-question application we built on the call by Friday",
  sharedItem: "the two-question application",
  detail: "the availability question",
};

const emails = {
  "selestial-confirmation": appointment("confirmation", jordan, at(48 * HOUR)),
  "selestial-confirmation-leads": appointment("confirmation", taylor, at(48 * HOUR)),
  "selestial-confirmation-unknown": appointment("confirmation", unknown, at(48 * HOUR)),
  "selestial-confirmation-no-link": appointment("confirmation", jordan, at(48 * HOUR, { joinUrl: null })),
  "selestial-day-before": appointment("reminder_day", jordan, at(24 * HOUR)),
  "selestial-join": appointment("join", jordan, at(HOUR / 4)),
  "selestial-new-time": appointment("rescheduled", jordan, at(48 * HOUR)),
  "selestial-canceled": appointment("canceled", jordan, at(48 * HOUR)),
  "malik-prep-hiring": prep(jordan),
  "malik-prep-hiring-tools": prep(jordan, "tools"),
  "malik-prep-hiring-role": prep(jordan, "role"),
  "malik-prep-hiring-researched": founder(kit.researchedNote(jordan, shifts, { video: null })),
  "malik-prep-leads": prep(taylor),
  "malik-prep-unknown": prep(unknown),
  "malik-missed-call": founder(kit.noShowNote(jordan, "https://www.selestial.io/book-a-call")),
  "malik-recap": founder(kit.recapNote(jordan, notes)),
  "malik-check-in": founder(kit.checkInNote(jordan, notes)),
};
const FROM = { selestial: "Selestial", malik: kit.FOUNDER_NAME };

for (const [name, mail] of Object.entries(emails)) {
  if (!mail) throw new Error(`${name} rendered nothing`);
  writeFileSync(join(out, `${name}.html`), mail.html);
  writeFileSync(join(out, `${name}.txt`), `From: ${FROM[mail.sender]}\nSubject: ${mail.subject}\n${mail.preheader ? `Preview: ${mail.preheader}\n` : ""}\n${mail.text}\n`);
}

const text = (kind, options = { linksAllowed: true, inviteVerified: false }) => kit.appointmentText(kind, at(HOUR), options);
writeFileSync(
  join(out, "texts.txt"),
  [
    ["Checkbox (unchecked, optional)", kit.SMS_WORDING],
    ["Confirmation", text("text_confirmation")],
    ["Join, when the campaign allows links", text("join")],
    ["Join, when it does not and the invite is verified", text("join", { linksAllowed: false, inviteVerified: true })],
    ["New time", text("text_rescheduled")],
    ["Canceled", text("text_canceled")],
  ]
    .map(([label, words]) => `${label}\n${words}\n(${words.length} characters)`)
    .join("\n\n") + "\n",
);
console.log(`${Object.keys(emails).length} emails and texts.txt in docs/sales/demo-follow-up/`);
if (process.argv.includes("--no-images")) process.exit(0);

// ── Pictures ─────────────────────────────────────────────────────────────────────────────────────

const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const escape = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const mark = readFileSync(join(root, "public/email/selestial-mark.png"));

async function sheet(file, width, columns) {
  const page = await browser.newPage({ viewport: { width: columns.length * (width + 32) + 32, height: 200 }, deviceScaleFactor: 2 });
  await page.route("**/*", (route) => (route.request().url() === MARK ? route.fulfill({ body: mark, contentType: "image/png" }) : route.request().url().startsWith("data:") ? route.continue() : route.abort()));
  const cards = columns
    .map(([name, label]) => {
      const mail = emails[name];
      return `<section><h2>${escape(label)}</h2><div class="mail"><p><b>${escape(FROM[mail.sender])}</b><br>${escape(mail.subject)}</p><iframe srcdoc="${escape(mail.html)}"></iframe></div></section>`;
    })
    .join("");
  await page.setContent(
    `<style>body{margin:0;padding:32px;background:#eceaf2;font:15px/21px system-ui,sans-serif;color:#1c1830;display:flex;gap:32px;align-items:flex-start;box-sizing:border-box}section{width:${width}px;flex:none}h2{font-size:15px;line-height:20px;margin:0 0 10px}.mail{background:#fff;border:1px solid #d9d5e6;border-radius:8px;overflow:hidden}.mail>p{margin:0;padding:12px 16px;border-bottom:1px solid #e6e3ef}iframe{border:0;display:block;width:100%;height:100px}</style>${cards}`,
  );
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    for (const frame of document.querySelectorAll("iframe")) frame.style.height = `${frame.contentDocument.documentElement.scrollHeight}px`;
  });
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(out, file), fullPage: true });
  await page.close();
}

await Promise.all([
  sheet("selestial.png", 560, [["selestial-confirmation", "Confirmation"], ["selestial-day-before", "Day before"], ["selestial-join", "15 minutes before"]]),
  sheet("selestial-changes.png", 560, [["selestial-new-time", "New time"], ["selestial-canceled", "Canceled"], ["selestial-confirmation-no-link", "Confirmation, link not ready"]]),
  sheet("research-side-by-side.png", 560, [["malik-prep-hiring-researched", "Research-backed, approved by staff"], ["malik-prep-hiring", "Booking answers only (sent when nothing is approved)"]]),
  sheet("other-interests.png", 560, [["malik-prep-leads", "Following up with leads"], ["malik-prep-unknown", "No stated interest"], ["selestial-confirmation-unknown", "Confirmation, no stated interest"]]),
  sheet("after-the-call.png", 560, [["malik-recap", "Recap, from Malik’s own notes"], ["malik-missed-call", "Missed call"], ["malik-check-in", "Check-in"]]),
  sheet("mobile.png", 375, [["selestial-confirmation", "Confirmation, phone"], ["malik-prep-hiring", "Malik’s note, phone"]]),
]);
await browser.close();
