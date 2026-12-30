/**
 * The sums behind the pay pages (docs/finance/pay-run-page.md), as plain numbers in and out so they can be checked on their own.
 * A ledger always ends at what the server says is owed now: what came before the days shown is one opening line, never a guess.
 */
export type Earned = { id: string; date: string; service: string; basis: string; status: string; totalCents: number | null; owedCents: number };
export type Sent = { id: string; status: "started" | "paid" | "canceled"; amountCents: number; date: string; method: string; /** Approved, and still with the company's bank: nothing has gone to them yet. */ waiting?: boolean };
export type BookLine = { id: string; kind: "job" | "payment"; date: string; label: string; detail: string; earnedCents: number | null; paidCents: number | null; owedCents: number; /** Sent, and not confirmed by the Owner yet. */ pending: boolean; /** Still to be paid. */ open: boolean };
export type Books = { openingCents: number; earnedCents: number; paidCents: number; closingCents: number; /** Newest first. */ lines: BookLine[] };

const AGREED = ["approved", "payment_started", "paid"];

/** One person's days: each agreed job adds, each payment takes off, and the last line is what they are owed now. */
export function booksOf(input: { jobs: readonly Earned[]; payments: readonly Sent[]; from: string; to: string }): Books {
  const within = (date: string) => date >= input.from && date <= input.to;
  const closingCents = input.jobs.reduce((sum, j) => sum + j.owedCents, 0);
  const jobs = input.jobs.filter((j) => AGREED.includes(j.status) && j.totalCents !== null && within(j.date));
  const payments = input.payments.filter((p) => p.status !== "canceled" && within(p.date));
  const earnedCents = jobs.reduce((sum, j) => sum + j.totalCents!, 0);
  const paidCents = payments.reduce((sum, p) => sum + p.amountCents, 0);
  const openingCents = closingCents - earnedCents + paidCents;
  const entries = [
    ...jobs.map((j) => ({ id: j.id, kind: "job" as const, date: j.date, label: j.service, detail: j.basis, cents: j.totalCents!, pending: false, open: j.owedCents > 0 })),
    ...payments.map((p) => ({ id: p.id, kind: "payment" as const, date: p.date, label: p.status === "paid" ? "Paid" : p.waiting ? "On its way" : "Sent", detail: `by ${byMethod(p.method)}`, cents: -p.amountCents, pending: p.status === "started", open: false })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.cents - a.cents));
  let owed = openingCents;
  const lines = entries.map((e): BookLine => {
    owed += e.cents;
    return { id: e.id, kind: e.kind, date: e.date, label: e.label, detail: e.detail, earnedCents: e.cents >= 0 ? e.cents : null, paidCents: e.cents < 0 ? -e.cents : null, owedCents: owed, pending: e.pending, open: e.open };
  });
  return { openingCents, earnedCents, paidCents, closingCents, lines: lines.reverse() };
}

/** "December" from "2026-12-29". */
export const monthName = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
export const monthStart = (date: string) => `${date.slice(0, 7)}-01`;

/** A way of paying inside a sentence: "by check", and a name keeps its capital. */
export const byMethod = (method: string) => (/^(zelle|venmo)$/i.test(method) ? method : method.toLowerCase());

/**
 * Whether each person in a run has it, in a few words. "Got it" is only what the Owner confirmed, and one whose answer never
 * came needs a look: it may have been paid, so it is never called unpaid.
 */
export function whoGotIt(stages: readonly string[]): { got: number; all: number; /** Came back, failed, or needs a look. */ back: number; asking: number; words: string } {
  const got = stages.filter((s) => s === "receipt_confirmed" || s === "paid").length;
  const look = stages.filter((s) => s === "needs_attention" || s === "unknown").length, back = look + stages.filter((s) => s === "returned" || s === "failed").length;
  const canceled = stages.filter((s) => s === "canceled").length;
  const all = stages.length - canceled;
  const asking = stages.filter((s) => s === "sent" || s === "started").length;
  const words = all === 0 ? "Canceled" : look ? `${look} ${look === 1 ? "needs" : "need"} a look` : back && back === all ? "Nobody was paid" : back ? `${back} of ${all} didn't arrive` : got === all ? (all === 1 ? "They got it" : "Everyone got it") : got ? `${got} of ${all} got it` : asking === all ? "Sent, not confirmed" : asking ? `${asking} of ${all} sent` : "On its way";
  return { got, all, back, asking, words };
}

/** How far along a run is: checked, approved, with the bank, paid. One the Owner pays by hand is theirs to pay until they say it arrived. */
export function runStep(stages: readonly string[], scheduled: boolean): 1 | 2 | 3 {
  if (scheduled) return 1;
  const live = stages.filter((s) => s !== "canceled");
  return live.length > 0 && live.every((s) => s === "receipt_confirmed" || s === "paid" || s === "sent") ? 3 : 2;
}
