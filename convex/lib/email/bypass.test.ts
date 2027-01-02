/**
 * A new email can't quietly skip the shared footer (docs/email/07-footers.md). Two lists, checked against the code: the
 * files that hand an email to a provider, and the files that write a whole email page of their own. A file that isn't
 * listed fails here: use the kit and the outbox, or add it with the reason a person agreed to.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../../..");
function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "_generated" || entry.name === "node_modules" ? [] : sources(path);
    return /\.(ts|tsx|mjs)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}
const FILES = [...sources("convex"), ...sources("src")].map((path) => ({ path: relative(ROOT, join(ROOT, path)), code: readFileSync(join(ROOT, path), "utf8") }));
const having = (pattern: RegExp) => FILES.filter((f) => pattern.test(f.code)).map((f) => f.path).sort();

/** Who hands an email to a provider, and where its footer comes from. */
const SENDERS: Record<string, string> = {
  "convex/demoSequence.ts": "kit for the appointment; Malik's notes carry the address, the reason and reply to stop; alerts go to the host only",
  "convex/emailInbound.ts": "reads received email only",
  "convex/emailDomains.ts": "manages sending domains; sends nothing",
  "convex/foundingPartners.ts": "kit, with opt-out on the invitation",
  "convex/growthInbox.ts": "growthEmail: address, reason and opt-out",
  "convex/hiringOffers.ts": "a signing service, not email",
  "convex/invitations.ts": "kit",
  "convex/launch.ts": "Selestial's check of a new support address, sent to that address itself; no person receives it",
  "convex/lib/email/provider.ts": "the provider itself",
  "convex/lib/keyHealth.ts": "checks a key; sends nothing",
  "convex/lib/operations/alerts.ts": "Selestial staff only",
  "convex/messaging.ts": "the outbox: kit, or the company's frame",
  "convex/messagingNotices.ts": "layout with the closing",
  "convex/partnerNotices.ts": "layout with the closing",
  "convex/platformSms.ts": "texts only",
  "convex/prospectorSend.ts": "Prospector's own footer (lib/prospector/write.ts)",
  "convex/releaseWorker.ts": "kit, with the reason, notification settings, opt-out and Selestial's postal address",
  "convex/requests.ts": "Selestial staff only",
  "convex/salesInbound.ts": "reads received email only",
  "convex/signupAlerts.ts": "Selestial staff only",
  "convex/supportMail.ts": "layout with the closing; alerts are staff only",
  "convex/teamSetup.ts": "Selestial staff only",
  "convex/waitlist.ts": "kit",
};

/** Who writes a whole email page, rather than using the kit. */
const PAGES: Record<string, string> = {
  "convex/lib/demo/sequence/copy.ts": "Malik's plain sales-call notes",
  "convex/lib/email/kit.ts": "the kit",
  "convex/lib/email/layout.ts": "the older frame",
  "convex/lib/growth/unsubscribe.ts": "Growth's plain letter",
  "convex/lib/google/drive.ts": "reads files; not email",
  "convex/lib/presenter/prospectorDemo.ts": "the presenter demo's fictional clinic websites for Prospector to read; not email",
  "convex/lib/presenter/prospectorSandbox.ts": "the sandbox's invented websites for Prospector to read; not email",
  "convex/lib/messaging/email.ts": "a bare text letter, used only when a caller passes no HTML; the claim always does",
  "convex/lib/support/attachments.ts": "recognises HTML files; not email",
};

describe("every email goes through the shared footer", () => {
  it("knows every file that hands an email to a provider", () => {
    const found = having(/\bprovider\.send\(|\bsendFromGmail\(|api\.resend\.com\/(emails|domains)/).filter((path) => path !== "convex/lib/recruiter/gmail.ts" && !path.startsWith("convex/lib/presenter/"));
    expect(found.filter((path) => !(path in SENDERS))).toEqual([]);
  });

  it("knows every file that writes a whole email page", () => {
    const found = having(/<!doctype html/i).filter((path) => path.startsWith("convex/"));
    expect(found.filter((path) => !(path in PAGES))).toEqual([]);
  });

  it("sets the older frame's closing wherever someone outside Selestial's staff reads it", () => {
    const staffOnly = new Set(["convex/demoSequence.ts", "convex/lib/email/layout.ts", "convex/lib/email/trustRequest.ts", "convex/lib/operations/alerts.ts", "convex/signupAlerts.ts", "convex/teamSetup.ts"]);
    const without = having(/\bemailLayout\(/).filter((path) => !staffOnly.has(path) && !/closing/.test(FILES.find((f) => f.path === path)!.code));
    expect(without).toEqual([]);
  });

  it("writes Selestial's address, policies and legal name in one place", () => {
    const home = "convex/lib/email/platformIdentity.ts";
    expect(having(/Selestial LLC|Divine Agency LLC/).filter((path) => path.startsWith("convex/") && path !== home && !/trust/.test(path))).toEqual([]);
    // The verified trust record is the public legal record: it keeps its own copy, compared before promotional email is turned on.
    expect(having(/7404 Executive/).filter((path) => path !== home && !/trust/.test(path))).toEqual([]);
  });
});
