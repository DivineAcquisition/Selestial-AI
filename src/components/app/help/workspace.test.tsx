/**
 * Help & Support full size: the heading structure a screen reader moves through (docs/support/00-architecture.md,
 * "Verifying the whole experience").
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

import type { Id } from "../../../../convex/_generated/dataModel";

const AT = Date.parse("2026-12-03T15:00:00Z");
const companyId = "company1" as Id<"companies">;
const request = {
  area: "other",
  areaLabel: "Something else",
  blocking: false,
  canReopen: false,
  canReply: true,
  category: "problem",
  categoryLabel: "Something isn't working",
  context: { appVersion: null, browser: "Safari on iPhone", page: "/app", timezone: "America/Chicago", viewport: "390×844" },
  createdAt: AT - 86_400_000,
  description: "The booking page step says it failed.",
  diagnostics: null,
  escalation: null,
  id: "request1",
  incidentId: null,
  mine: true,
  reference: "S-PGDBUM",
  references: [],
  requesterName: "Dana Reyes",
  resolution: null,
  resolvedAt: null,
  source: "app",
  status: "waiting_on_you",
  statusLabel: "Waiting on you",
  subject: "Booking page work failed",
  unread: false,
  updatedAt: AT - 3_600_000,
};
const messages = [
  { asksForInfo: false, at: AT - 86_400_000, attachments: [], author: "customer", body: "The booking page step says it failed.", cards: [], id: "m1", name: "Dana Reyes", notice: null, phase: null, via: "app" },
  { asksForInfo: true, at: AT - 3_600_000, attachments: [], author: "staff", body: "Which services should appear on the booking page?", cards: [], id: "m2", name: "Selestial Support · Robin", notice: null, phase: null, via: "app" },
];
const data: Record<string, unknown> = {
  "supportRequests:get": { request, messages },
  "supportRequests:overview": { attention: 1, emailUpdates: true, footing: "plan", inSupportSession: false, notOpenWords: null, open: true, openCount: 1, replyByEmail: true, seesCompany: true },
};

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/help", useRouter: () => ({ push: () => undefined, replace: () => undefined }) }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => AT }));

const { HelpRequestPage } = await import("./workspace");

const owner = { companyId, name: "Brightside Cleaning", timezone: "America/Chicago", role: "owner" as const };

describe("Help & Support › full size", () => {
  it("makes a request its own page's main heading, and keeps a team reply's grey text on a plain fill", () => {
    const html = renderToStaticMarkup(
      <CompanyProvider company={owner}>
        <HelpRequestPage requestId="request1" />
      </CompanyProvider>,
    );
    expect(html).toMatch(/<h1[^>]*>Booking page work failed<\/h1>/);
    expect(html).toContain("Needs your answer");
    // New replies are read out as they arrive; the conversation is a polite live region.
    expect(html).toMatch(/<ol[^>]*aria-live="polite"[^>]*aria-label="Conversation"/);
    // The team's reply is marked by its border, not a tinted fill that dims the small grey text on it.
    expect(html).not.toContain("bg-brand-500/[0.06]");
  });
});
