import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const data: Record<string, unknown> = {};
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
let search = "";
vi.mock("next/navigation", () => ({ usePathname: () => "/app", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams(search) }));

const { BusinessEmail } = await import("./business-email");
const { EmailInbox } = await import("@/components/app/screens/email-inbox");
const { EmailAdminPage } = await import("@/components/staff/email-admin");

const T = Date.UTC(2026, 11, 8, 15, 0);
const html = (node: React.ReactNode, role: "owner" | "manager" | "office" = "owner") =>
  renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);

const identity = (team: "hiring" | "team", address: string, label: string) => ({ team, address, fromName: `Alpha Cleaning · ${label}`, from: `"Alpha Cleaning · ${label}" <${address}>`, source: "managed" as const, customDomain: null });
const overview = {
  state: "ready",
  why: null,
  hiring: identity("hiring", "alpha-cleaning-hiring-7k2p@mail.selestial.io", "Hiring Team"),
  team: identity("team", "alpha-cleaning-team-7k2p@mail.selestial.io", "Team"),
  replies: "selestial",
  replyTo: null,
  signature: "Maria, Alpha Cleaning",
  test: { sentAt: T, replyAt: null },
  enabled: true,
  labels: { hiring: "Hiring Team", team: "Team" },
  senders: null,
  fallbackToManaged: false,
  dailyLimit: 300,
  sentToday: 4,
  health: { sent: 40, delivered: 39, bounced: 1, complained: 0, bounceRate: 0.025, complaintRate: 0, verdict: "good" },
  restriction: null,
  gmail: [],
  domains: [{ id: "d1", domain: "alphaclean.example", status: "pending", records: [{ record: "DKIM", name: "resend._domainkey", type: "TXT", value: "p=MIGf", status: "pending" }], problem: null, requestedAt: T, verifiedAt: null, declineReason: null }],
  customSenders: [],
  receivingReady: true,
  isOwner: true,
};

describe("Business email screens", () => {
  it("Settings shows the real identity, the test state, the replies choice, usage and the domain records, and keeps Prospector off it", () => {
    data["managedEmail:overview"] = overview;
    data["managedEmail:preview"] = { from: overview.hiring.from, replyTo: "Replies come to your Selestial Inbox", subject: "Your application", html: "<p>Hi Maria</p>", sample: true, missing: [{ key: "mailing_address", words: "Add your business mailing address.", required: true, href: "/app/agents/sales/booking-forms?panel=rules" }] };
    const page = html(<BusinessEmail />);
    for (const text of ["Business email", "Ready", "Alpha Cleaning · Hiring Team", "alpha-cleaning-hiring-7k2p@mail.selestial.io", "Send a test to myself", "Test sent. Waiting for your reply.", "Connect Gmail instead", "resend._domainkey", "Prospecting outreach never goes from these addresses"]) expect(page, text).toContain(text);
    // The preview offers both kinds, and says what marketing email still needs with the way to add it (Owner only).
    for (const text of ["Service email", "Marketing email", "Add your business mailing address.", "/app/agents/sales/booking-forms?panel=rules"]) expect(page, text).toContain(text);
    const seenByManager = html(<BusinessEmail />, "manager");
    expect(seenByManager).toContain("Add your business mailing address.");
    expect(seenByManager).not.toContain("Open booking rules");

    data["managedEmail:overview"] = { ...overview, state: "off", hiring: null, team: null, enabled: false };
    const off = html(<BusinessEmail />);
    expect(off).toContain("Set up business email");
    expect(off).not.toContain("Send a test to myself");
    expect(html(<BusinessEmail />, "manager")).toContain("Your company&#x27;s Owner sets this up.");

    data["managedEmail:overview"] = { ...overview, state: "paused", why: "Sending is paused while Selestial support looks at bounced email.", restriction: { kind: "health_paused", reason: "Bounces", at: T } };
    const paused = html(<BusinessEmail />);
    expect(paused).toContain("Sending is paused while Selestial support looks at bounced email.");
    expect(paused).toContain("go once Selestial support resumes it");
    expect(paused).not.toContain("Send a test to myself");
  });

  it("the email Inbox shows the conversation, who answers it, an unverified sender warning and the way to take over", () => {
    data["managedEmail:threads"] = [
      { id: "t1", counterpart: "jane@example.com", counterpartName: "Jane Doe", subject: "Your application", workflow: "hiring", team: "hiring", owner: "agents", ownerName: "Recruiter", ownerReason: "Recruiter answers applicants", agentsPaused: false, unread: true, activityAt: T, lastInboundAt: T, lastOutboundAt: T - 60_000, applicationId: "a1", customerId: null },
    ];
    data["managedEmail:thread"] = {
      id: "t1",
      counterpart: "jane@example.com",
      counterpartName: "Jane Doe",
      subject: "Your application",
      workflow: "hiring",
      owner: "agents",
      ownerReason: "Recruiter answers applicants",
      ownerName: "Agents",
      timezone: "America/Chicago",
      recipients: [{ address: "jane@example.com", label: "The address they wrote from" }, { address: "jane.doe@example.org", label: "On the application" }],
      mine: false,
      agentsPaused: false,
      unread: true,
      sentFrom: overview.hiring.from,
      linked: { applicationId: "a1", applicantId: null, applicationStage: "applied", customerId: null, cleanerId: null },
      items: [
        { kind: "sent", id: "m1", at: T - 60_000, from: overview.hiring.from, subject: "Your application", text: "Thanks for applying.", html: null, status: "delivered", problem: null, byAgent: "recruiter", byPerson: false, attachments: [], automatic: false, verified: true, handledBy: null },
        { kind: "received", id: "r1", at: T, from: "Jane Doe <jane@example.com>", subject: "Re: Your application", text: "I can start Monday.", html: null, status: "filed", problem: null, byAgent: null, byPerson: false, attachments: [{ name: "resume.pdf", type: "application/pdf", state: "stored", why: null, index: 0 }], automatic: false, verified: false, handledBy: "a person" },
      ],
    };
    // The open conversation is the one in the address (?tab=email&thread=), as the "An email needs a person" notice links it.
    search = "tab=email&thread=t1";
    const page = html(<EmailInbox header={<h1>Inbox</h1>} />);
    search = "";
    for (const text of ["Jane Doe", "Your application", "Thanks for applying.", "I can start Monday.", "resume.pdf", "Take over", "Check the sender", "Sent from", "Hiring decisions are yours", "Pause agent emails", "Reply by email", "Send the reply to", "jane@example.com · The address they wrote from"]) expect(page, text).toContain(text);
    expect(page).toContain("/app/agents/recruiter/applicants?open=a1");
    // On a phone the open conversation takes the screen in place of the list.
    expect(page).toMatch(/aria-label="Email conversations" class="[^"]*\bhidden\b/);
  });

  it("the staff page shows domain requests, stuck inbound and each company's health without message content", () => {
    data["emailDomains:forStaff"] = [{ id: "d1", companyId: "c", company: "Alpha Cleaning", domain: "alphaclean.example", address: "jobs@alphaclean.example", team: "hiring", status: "requested", providerStatus: null, problem: null, requestedAt: T, decidedBy: null, verifiedAt: null }];
    data["emailAdmin:inboundProblems"] = { failed: [{ id: "i1", status: "failed", receivedAt: T, attempts: 6, note: "Resend no longer has this email.", to: ["e-0123@reply.selestial.io"], companyId: "c", canRetry: true }], unmatched: [] };
    data["emailAdmin:companies"] = [{ companyId: "c", company: "Alpha Cleaning", addresses: [overview.hiring.address], sentToday: 4, day: "2026-12-08", dailyLimit: 300, health: overview.health, restriction: null, replies: "selestial", testSent: true, testReplied: true }];
    const page = html(<EmailAdminPage />);
    for (const text of ["Business email", "alphaclean.example", "Approve", "Decline", "Couldn&#x27;t process", "Resend no longer has this email.", "Try again", "Alpha Cleaning", "4 / 300", "2.5%", "Suspend sending", "Set limit"]) expect(page, text).toContain(text);
    expect(page).not.toContain("I can start Monday.");
  });
});
