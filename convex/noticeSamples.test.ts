// @vitest-environment node
/**
 * What two made-up businesses' customers and cleaners would really be sent: each message taken at the provider's door, with
 * the preview a person saw first, and the two compared. The same run writes the samples in docs/notifications/previews:
 *
 *   NOTICE_SAMPLES=docs/notifications/previews npx vitest run convex/noticeSamples.test.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush } from "../tests/dispatchHarness";
import { HOUR, JOB_START, NOW } from "../tests/harness";
import { CLIENT_EMAIL, look, MINUTE, textsTo, visit } from "../tests/noticesHarness";
import { api } from "./_generated/api";
import { mockEmails } from "./lib/messaging/email";
import { mockOutbox, resetMockProvider } from "./lib/messaging/provider";
import { estimateSms } from "./lib/notices/words";

vi.setConfig({ testTimeout: 40_000 });
const OUT = process.env.NOTICE_SAMPLES;

type Brand = { name: string; slug: string; accountName: string; color?: string; address?: string; email?: string };
const BRANDS: Brand[] = [
  { name: "Cedar Lane Cleaning", slug: "cedar-lane", accountName: "Cedar Lane Cleaning" },
  // The name customers know, a colour, an address and an email of its own; the account is under another name.
  { name: "Harbor & Pine Home Care", slug: "harbor-and-pine", accountName: "HPHC Holdings LLC", color: "#0f6b4f", address: "18 Example Wharf, Austin, TX 78701", email: "hello@harborandpine.example" },
];
/** A signed link is different every run, and is nobody's business: the samples show where it goes. */
const plain = (text: string) => text.replace(/-[a-z0-9]{4}@mail\.selestial\.test/g, "@mail.example").replace(/https:\/\/link\.selestial\.test\/\S*?(?=["<\s)]|$)/g, "https://link.example/their-private-link");

let undo = () => {};
beforeEach(() => {
  undo = dispatchTestEnv();
  resetMockProvider();
  for (const [key, value] of Object.entries({ EMAIL_PROVIDER: "mock", APP_ORIGIN: "https://app.selestial.test", LINK_ORIGIN: "https://link.selestial.test" })) vi.stubEnv(key, value);
  mockEmails.length = 0;
});
afterEach(() => {
  undo();
  delete process.env.VISIT_NOTICES;
  vi.unstubAllEnvs();
});

async function of(brand: Brand, how: "sms" | "email") {
  const on = { enabled: true };
  const s = await visit({ phone: how === "sms" ? undefined : null, email: how === "email" ? CLIENT_EMAIL : null, rules: { reminder_day_before: on, on_the_way: on, arrived: on, running_late: on, visit_summary: on, report_approved: on, assignment_email: on } });
  await s.t.run(async (ctx) => {
    await ctx.db.patch(s.companyId, { name: brand.accountName });
    await ctx.db.patch(s.customerId, { name: "Maya Ellison" });
    await ctx.db.patch(s.cleaners.Lena, { name: "Alex Rivera" });
    const job = (await ctx.db.get(s.jobId))!;
    await ctx.db.patch(job._id, { serviceType: "Standard clean", arrivalWindowMinutes: 60 });
    if (brand.color) {
      const { defaultSettings } = await import("./lib/booking/settings");
      const settings = defaultSettings((await ctx.db.get(s.companyId))!);
      await ctx.db.insert("bookingSettings", { ...settings, profile: { ...settings.profile, displayName: brand.name, brandColor: brand.color, mailingAddress: brand.address, email: brand.email } } as never);
    }
  });
  return s;
}

describe.each(BRANDS)("$name", (brand) => {
  const kept: Record<string, unknown>[] = [];
  const save = (name: string, content: string) => {
    if (!OUT) return;
    mkdirSync(path.join(OUT, brand.slug), { recursive: true });
    writeFileSync(path.join(OUT, brand.slug, name), content.endsWith("\n") ? content : `${content}\n`);
  };

  it("sends each email under its own public name, exactly as previewed, with one button and one small attribution", async () => {
    const s = await of(brand, "email");
    const taken = () => mockEmails.filter((row) => row.to === CLIENT_EMAIL && row.result === "accepted");
    const keep = (name: string) => {
      const mail = taken().at(-1)!;
      save(`${name}.html`, plain(mail.html!));
      save(`${name}.txt`, `From: ${plain(mail.from!)}\nSubject: ${mail.subject}\n\n${plain(mail.text)}`);
      expect(mail.from, name).toContain(brand.name);
      expect(`${mail.subject}${mail.text}${mail.html}`, name).not.toContain(brand.accountName === brand.name ? "Alpha Cleaning" : brand.accountName);
      expect(mail.html!.match(/Powered by Selestial/g), name).toHaveLength(1);
      expect(mail.text.match(/Powered by Selestial/g), name).toHaveLength(1);
      expect((mail.html!.match(/v:roundrect /g) ?? []).length, name).toBeLessThanOrEqual(1);
      expect(mail.html, name).not.toMatch(/Alex|\$|undefined|\{[a-z_]+\}/);
      return mail;
    };
    await look(s, s.jobId, JOB_START - 24 * HOUR);
    keep("reminder-day-before");
    const to = { startsAt: JOB_START + 1 * HOUR, endsAt: JOB_START + 3 * HOUR };
    vi.setSystemTime(NOW + 6 * HOUR);
    const preview = await s.as.query(api.jobs.reschedulePreview, { companyId: s.companyId, jobId: s.jobId, ...to });
    await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId: s.jobId, ...to, version: preview.version, client: "notify" });
    await flush(s.t);
    const moved = keep("visit-moved");
    // The words on the screen are the words that went, but for the link, which is only named on the screen.
    const words = (text: string) => plain(text).replace(/https:\/\/link\.example\/their-private-link/g, "LINK").replace(/\[their private link\]/g, "LINK").replace(/Review updated time:?\s*/g, "").replace(/\s+/g, " ");
    expect(words(moved.text)).toContain(words(preview.customerNotice.message!.body));
    expect(moved.subject).toBe(preview.customerNotice.message!.subject);
    const cancelling = await s.as.query(api.jobs.cancelPreview, { companyId: s.companyId, jobId: s.jobId });
    await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId: s.jobId, reason: "Asked", client: "notify" });
    await flush(s.t);
    const cancelled = keep("visit-cancelled");
    expect(cancelled.text.replace(/\s+/g, " ")).toContain(cancelling.customerNotice.message!.body.replace(/\s+/g, " "));
    // And the editor's own preview is the letter the sender makes, for every notice with words of its own.
    for (const rule of ["reminder_early", "reminder_day_before", "visit_moved", "visit_cancelled", "plan_changed", "running_late", "visit_summary", "hold_expiring", "hold_released", "assignment_email", "report_approved"] as const) {
      const captured = await s.as.mutation(api.notices.captureTest, { companyId: s.companyId, rule });
      expect(captured.agrees, rule).toBe(true);
      if (rule === "plan_changed" || rule === "running_late" || rule === "visit_summary" || rule === "assignment_email") {
        save(`${rule.replaceAll("_", "-")}.html`, captured.email!.html.replaceAll("https://example.com/your-private-link", "https://link.example/their-private-link"));
        save(`${rule.replaceAll("_", "-")}.txt`, `From: ${plain(captured.email!.from)}\nSubject: ${captured.email!.subject}\n\n${captured.email!.text.replaceAll("https://example.com/your-private-link", "https://link.example/their-private-link")}`);
      }
    }
  });

  it("sends each text under its own public name, with no attribution, and says what it costs", async () => {
    const s = await of(brand, "sms");
    await s.allow("dispatch.notify_running_late", "execute");
    const lines: string[] = [];
    const keep = (name: string, to: "the customer" | "the cleaner", body: string) => {
      const { segments, encoding, characters } = estimateSms(body, 250);
      lines.push(`## ${name}\nTo: ${to}\n\n${plain(body)}\n\n${characters} characters, ${segments} segment${segments === 1 ? "" : "s"} (${encoding === "gsm7" ? "plain letters" : "special letters"})\n`);
      kept.push({ name, body });
      expect(body, name).not.toMatch(/Powered by|Selestial(?!\.test)|undefined|\{[a-z_]+\}|\$/);
      // A customer reads the name they know. The people who work for the business read the account's own.
      expect(body, name).toContain(to === "the customer" ? brand.name : brand.accountName);
    };
    const last = () => textsTo().at(-1)!;
    await look(s, s.jobId, JOB_START - 24 * HOUR);
    keep("Day-before reminder", "the customer", last());
    vi.setSystemTime(JOB_START - 40 * MINUTE);
    await s.t.mutation(api.links.onMyWayJob, { token: s.jobToken, etaMinutes: 35 });
    await flush(s.t);
    keep("On the way", "the customer", last());
    vi.setSystemTime(JOB_START);
    await s.t.mutation(api.links.reportDelayJob, { token: s.jobToken, etaMinutes: 80, reason: "Traffic" });
    await flush(s.t);
    expect(last()).toContain("Our updated arrival estimate is 11:20 AM. Does that still work for you? Reply here if you need another time.");
    keep("Running late", "the customer", last());
    vi.setSystemTime(JOB_START + 81 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: s.jobToken });
    await flush(s.t);
    keep("Arrived", "the customer", last());
    vi.setSystemTime(JOB_START + 3 * HOUR);
    await s.t.mutation(api.links.submitJob, { token: s.jobToken, incomplete: false });
    await s.as.mutation(api.jobs.reviewCompletion, { companyId: s.companyId, jobId: s.jobId, decision: "close" });
    await flush(s.t);
    keep("Report approved", "the cleaner", mockOutbox.filter((row) => row.to === s.phone.Lena).at(-1)!.body);

    const other = await of(brand, "sms");
    const preview = await other.as.query(api.jobs.cancelPreview, { companyId: other.companyId, jobId: other.jobId });
    await other.as.mutation(api.jobs.cancel, { companyId: other.companyId, jobId: other.jobId, reason: "Asked", client: "notify" });
    await flush(other.t);
    expect(last()).toBe(preview.customerNotice.message!.body);
    keep("Visit cancelled", "the customer", last());
    const toCrew = mockOutbox.filter((row) => row.to === other.phone.Lena).at(-1)!.body;
    expect(toCrew).toContain("Please don't travel to it");
    lines.push(`## Taken off the visit\nTo: the cleaner\n\n${plain(toCrew)}\n`);
    save("texts.md", `# Texts, as the provider was given them: ${brand.name}\n\nMade-up people and times. A private link is shown as https://link.example/their-private-link.\n\n${lines.join("\n")}`);
    expect(kept.length).toBeGreaterThan(5);
  });
});
