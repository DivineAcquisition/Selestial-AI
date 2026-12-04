/**
 * The Owner's value report over hand-written answers shaped like valueReport.view's. It must keep money paid,
 * verified work and the hours estimate apart, call the hours an estimate, never show a saving, and say so
 * plainly when there is no work or no billing record.
 *
 * With VISUAL_OUT set, each state is also written as HTML there, to be looked at with the built styles.
 */
import { writeFileSync } from "node:fs";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const NOW = Date.UTC(2027, 2, 15, 15, 0);
let answer: unknown = null;
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" || getFunctionName(ref) !== "valueReport:view" ? undefined : answer),
  useMutation: () => async () => undefined,
}));
vi.mock("@/components/app/use-now", () => ({ useNow: () => NOW }));

const { ValueReport } = await import("./value-report");

const row = (key: string, label: string, verifiedBy: string, count: number, minutes: number) => ({ key, label, unit: "item", verifiedBy, defaultMinutes: minutes, assumption: "By hand.", count, minutes, hours: Math.round(((count * minutes) / 60) * 10) / 10 });

function html() {
  return renderToStaticMarkup(
    <CompanyProvider company={{ companyId: "c" as never, name: "Brightside Cleaning Co.", timezone: "America/Chicago", role: "owner" }}>
      <div className="@container/main p-6">
        <ValueReport />
      </div>
    </CompanyProvider>,
  );
}

function keep(name: string, markup: string) {
  const out = process.env.VISUAL_OUT;
  if (out) writeFileSync(`${out}/${name}.html`, markup);
}

describe("What Selestial did", () => {
  it("shows what was paid, the verified work with what confirmed it, and hours as an estimate, never a saving", () => {
    answer = {
      from: NOW - 30 * 86_400_000,
      to: NOW,
      cost: { available: true, paidCents: 19800, paidInvoices: 2, otherCurrency: false, syncedAt: NOW, stale: false, creditsUsed: 1240, messagingCents: 1834 },
      work: [
        row("messages_delivered", "Texts and emails delivered", "The text or email service reported each one delivered.", 412, 3),
        row("visits_staffed", "Visits staffed", "A cleaner accepted the offer through their own link.", 38, 12),
        row("bookings_confirmed", "Bookings confirmed", "Every requirement (payment, agreement, time) was met and the booking confirmed.", 11, 15),
        row("visit_reports", "Visit reports collected", "The crew submitted the checklist and photos from their link.", 35, 6),
      ],
      anyWork: true,
      hours: 34.8,
      customized: false,
      updatedAt: null,
      truncated: false,
    };
    const page = html();
    keep("value-report", page);
    for (const text of ["What Selestial did", "$198.00", "2 paid invoices", "1,240 AI credits", "$18.34 of messaging", "496", "34.8 h", "An estimate at starting minutes", "A cleaner accepted the offer through their own link.", "doesn’t turn them into a saving", "Change the minutes"]) expect(page, text).toContain(text);
    expect(page).not.toMatch(/saved you|you saved|savings of|ROI/i);
  });

  it("says there is nothing yet, and why the money can't be shown, instead of zeros", () => {
    answer = {
      from: NOW - 30 * 86_400_000,
      to: NOW,
      cost: { available: false, why: "Your billing record hasn't been read yet. It appears once billing syncs." },
      work: [row("messages_delivered", "Texts and emails delivered", "Delivered.", 0, 3)],
      anyWork: false,
      hours: null,
      customized: false,
      updatedAt: null,
      truncated: false,
    };
    const page = html();
    keep("value-report-empty", page);
    for (const text of ["Not available", "hasn't been read yet", "None yet", "No verified work in this period yet", "Nothing is estimated from work that hasn’t happened", "Nothing to estimate until there is verified work"]) expect(page, text.replace("'", "&#x27;")).toContain(text.replace("'", "&#x27;"));
    expect(page).not.toContain("$0.00");
  });
});
