/**
 * The Sales Playbook as prepared workflows: each reminder says how long it waits after the message before it, previews
 * the real template, and only timing the server reads is offered as a control. The signature shows whether it comes
 * from company settings or was customized. Rendered over the shape `salesInquiries.playbook` returns.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const settings = {
  voice: { tone: "warm", signature: null },
  eligibility: { kinds: ["residential"], textInquiries: true, commercialNeedsWalkthrough: true },
  answers: [{ id: "a1", topic: "Insurance", question: "Are you insured?", answer: "Yes, fully insured." }],
  proposedAnswers: [],
  followUp: { missingInfoHours: [24, 72], quoteHours: [48, 120], bookingHours: [24, 72] },
  discounts: { maxPercent: 0, reasons: [] },
  booking: { agreementRequired: true, deposit: { kind: "none" }, holdMinutes: 60, minimumNoticeHours: 24 },
  quotes: { validDays: 14, paymentTerms: "Due on completion.", cancellationTerms: "24 hours notice.", reviewAboveCents: null },
  escalation: { keywords: ["mold"] },
  firstBatchDecidedAt: null,
  revision: 3,
};
let canEdit = true;
const answers = (): Record<string, unknown> => ({
  "salesInquiries:playbook": { settings, services: [{ key: "std", name: "Standard clean", category: "residential" }], canEdit, actionWords: {} },
  "permissions:list": { actions: [{ key: "sales.follow_up", agent: "sales", label: "Send follow-up messages", level: "execute", ceiling: "execute", standard: "execute", money: false, perActionCents: null, perDayCents: null, changed: false }], personOnly: [], pausedAgents: [] },
  "salesInquiries:readiness": [{ key: "texting", label: "Business texting", ok: true, detail: "Ready" }],
});
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) => answers()[getFunctionName(ref)],
  useMutation: () => async () => ({ revision: 4 }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/sales/playbook", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { SalesPlaybookScreen } = await import("./playbook");

const html = (role: "owner" | "manager" | "office" = "owner") =>
  renderToStaticMarkup(
    <CompanyProvider company={{ companyId: "c" as never, name: "Bright Home", timezone: "America/Chicago", role }}>
      <SalesPlaybookScreen />
    </CompanyProvider>,
  );
const text = (page: string) => page.replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/\s+/g, " ");

describe("Sales Playbook", () => {
  it("opens on the quote workflow, with each reminder's wait counted from the message before it", () => {
    const words = text(html());
    for (const line of ["How Sales works", "New inquiry", "Quote", "Booking", "Sales sends the quote", "Reminder 1", "2 days after the quote · about day 2", "Reminder 2", "5 days after reminder 1 · about day 7", "Comes to you", "Sales never restarts a sequence by itself."]) expect(words, line).toContain(line);
    expect(words).toContain("Act automatically");
    expect(words).toContain("Add a reminder");
  });

  it("keeps essential money and booking rules in view and rare ones under Detailed controls", () => {
    const words = text(html());
    for (const line of ["Pricing and booking", "Most your team may take off without asking", "Deposit", "A signed service agreement before the first visit", "Always review quotes above ($)", "Detailed controls", "Who Sales handles", "Hold a chosen time for", "Connections", "1 of 1 ready"]) expect(words, line).toContain(line);
    // The stored booking-step timing is read by no code, so it is not offered.
    expect(words).not.toContain("A booking step");
  });

  it("says where the signature comes from", () => {
    const words = text(html());
    expect(words).toContain("From company settings");
    expect(words).toContain("Emails end with “Bright Home”");
  });

  it("lets a Manager read everything and change nothing", () => {
    canEdit = false;
    const words = text(html("manager"));
    canEdit = true;
    expect(words).toContain("Only the Owner changes the Playbook.");
    expect(words).not.toContain("Save changes");
    expect(words).not.toContain("Add a reminder");
  });
});
