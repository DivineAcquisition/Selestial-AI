/**
 * The Owner's cost-to-fulfill comparison over hand-written answers shaped like valueReport.view's. It must
 * show the cost by hand (labelled an estimate), what was paid and the saving between them; say so when
 * Selestial cost more; and show no saving, and no zeros, when there is no work or no billing record.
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

const row = (key: string, label: string, verifiedBy: string, count: number, minutes: number) => ({ key, label, unit: "item", verifiedBy, defaultMinutes: minutes, assumption: "By hand.", count, minutes, hours: Math.round(((count * minutes) / 60) * 10) / 10, byHandCents: Math.round((count * minutes * 2500) / 60) });
const WORK = [
  row("messages_delivered", "Texts and emails delivered", "The text or email service reported each one delivered.", 412, 3),
  row("visits_staffed", "Visits staffed", "A cleaner accepted the offer through their own link.", 38, 12),
  row("bookings_confirmed", "Bookings confirmed", "Every requirement (payment, agreement, time) was met and the booking confirmed.", 11, 15),
  row("visit_reports", "Visit reports collected", "The crew submitted the checklist and photos from their link.", 35, 6),
];
const PAID = { available: true, paidCents: 19800, paidInvoices: 2, otherCurrency: false, syncedAt: NOW, stale: false, creditsUsed: 1240, messagingCents: 1834 };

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

describe("Cost to fulfill", () => {
  it("shows the cost by hand as an estimate, what was paid, and the saving between them", () => {
    answer = { from: NOW - 30 * 86_400_000, to: NOW, cost: PAID, work: WORK, anyWork: true, hours: 34.8, hourlyCents: 2500, byHandCents: 87000, comparison: { savingCents: 67200, multiple: 4.4 }, customized: false, updatedAt: null, truncated: false };
    const page = html();
    keep("value-report", page);
    for (const text of ["Cost to fulfill: by hand vs. with Selestial", "Cost to do it by hand", "$870.00", "34.8 hours of office time at $25.00 an hour", "starting values", "$198.00", "2 paid invoices", "1,240 AI credits", "$18.34 of messaging", "Estimated saving", "$672.00", "4.4× what you paid", "496 pieces of verified work", "A cleaner accepted the offer through their own link.", "By hand", "$190.00", "Change the hourly cost and minutes"]) expect(page, text).toContain(text);
  });

  it("says plainly when Selestial cost more than the work would by hand", () => {
    answer = { from: NOW - 30 * 86_400_000, to: NOW, cost: PAID, work: WORK, anyWork: true, hours: 2, hourlyCents: 2500, byHandCents: 5000, comparison: { savingCents: -14800, multiple: 0.3 }, customized: true, updatedAt: NOW, truncated: false };
    const page = html();
    keep("value-report-negative", page);
    for (const text of ["−$148.00", "Selestial cost more than this work would by hand", "from your values"]) expect(page, text).toContain(text);
  });

  it("shows no saving, and no zeros, when there is nothing yet or billing can't be read", () => {
    answer = {
      from: NOW - 30 * 86_400_000,
      to: NOW,
      cost: { available: false, why: "Your billing record hasn't been read yet. It appears once billing syncs." },
      work: [row("messages_delivered", "Texts and emails delivered", "Delivered.", 0, 3)],
      anyWork: false,
      hours: null,
      hourlyCents: 2500,
      byHandCents: null,
      comparison: null,
      customized: false,
      updatedAt: null,
      truncated: false,
    };
    const page = html();
    keep("value-report-empty", page);
    for (const text of ["Not available", "hasn't been read yet", "No verified work in this period yet", "Nothing is estimated from work that hasn’t happened", "Nothing to price until there is verified work", "Shown once what you paid can be read from billing"]) expect(page, text.replace("'", "&#x27;")).toContain(text.replace("'", "&#x27;"));
    expect(page).not.toContain("$0.00");
  });
});
