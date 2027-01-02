/**
 * What needs the Owner's attention in Finance, found in the records. Every finding names the records it
 * came from and the amounts they hold; nothing is estimated, invented or projected. A finding is only a
 * pointer: acting on it is always a separate, visible step.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { shortDate } from "./expenses";
import { amountRequested, disputeState, invoiceState, keptCents } from "./invoiceState";

export type FindingRecord =
  | { kind: "invoice"; id: Id<"invoices">; label: string; detail: string; amountCents: number }
  | { kind: "job"; id: Id<"jobs">; label: string; detail: string; amountCents: number | null }
  | { kind: "payment"; id: Id<"payments">; invoiceId: Id<"invoices">; label: string; detail: string; amountCents: number }
  | { kind: "earning"; id: Id<"earnings">; label: string; detail: string; amountCents: number | null }
  | { kind: "cleaner"; id: Id<"cleaners">; label: string; detail: string; amountCents: number | null }
  | { kind: "expense"; id: Id<"expenses">; label: string; detail: string; amountCents: number | null };

export type Finding = {
  id: string;
  tone: "danger" | "warning" | "info";
  /** The state of the work, as it really is. Nothing is prepared on its own yet, so every finding is waiting on the Owner. */
  state: "needs_attention" | "needs_your_approval";
  title: string;
  /** What was found, with the numbers. */
  noticed: string;
  /** What Selestial recommends, in one sentence. */
  recommend: string;
  /** The first few. */
  records: FindingRecord[];
  /** All of them, so a card that shows three says how many it leaves out. */
  recordCount: number;
  /** The one action the card offers. Every one opens a real record or a real form. */
  action: { label: string; kind: "open_invoice" | "invoice_jobs" | "open_setup" | "filter_invoices" | "team_pay" | "expenses"; filter?: "overdue" | "drafts" | "review" | "approved" | "started" | "owed_back" };
  totalCents: number | null;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export type FindingInput = {
  now: number;
  invoices: Doc<"invoices">[];
  customerName: (id: Id<"customers">) => string;
  /** Completed visits with a price and no invoice that is not void. */
  uninvoicedJobs: { job: Doc<"jobs">; customer: string; label: string }[];
  /** Invoices with a deposit paid whose visit is still ahead, or was cancelled (a task of its own says so, lib/booking/purchase.ts). Any other is ready for its balance. */
  visitOf: ReadonlyMap<string, "ahead" | "cancelled" | "unread">;
  /** Card payments that failed or need checking, on invoices still open. */
  troubledPayments: Doc<"payments">[];
  stripe: { state: "not_available" | "not_connected" | "onboarding" | "active" | "restricted" | "disconnected"; problem: string | null };
  /** Which provider takes new online payments, and where the company's Square connection stands. */
  provider?: "stripe" | "square";
  square?: { state: "unavailable" | "not_connected" | "needs_location" | "ready" | "needs_reconnect" | "disconnected"; problem: string | null; locationProblem: string | null; openLinksAtLoss: number };
  /** Square payments that arrived and need a look in Square: a different amount, or more than one payment on one checkout. */
  squareExceptions?: Doc<"payments">[];
  money: (cents: number) => string;
  /** Invoices Selestial sent to the customer through the outbox, as the Owner approved. */
  sentByMessage: ReadonlySet<string>;
  /** Invoices whose whole reminder schedule went out. */
  scheduleDone: ReadonlySet<string>;
  /** Team pay waiting on the Owner. Absent when it wasn't read. */
  teamPay?: {
    review: { earning: Doc<"earnings">; cleaner: string; job: string }[];
    /** Approved more than two days ago and not yet paid. */
    unpaid: { earning: Doc<"earnings">; cleaner: string; job: string }[];
    /** Recorded as started more than three days ago and not confirmed. */
    started: { payment: Doc<"teamPayments">; cleaner: string }[];
    /** Cleaners with completed jobs and no pay method. */
    noPay: { cleanerId: Id<"cleaners">; cleaner: string; jobs: number }[];
  };
  /** Expenses waiting on the Owner. Absent when they weren't read. */
  expenses?: {
    review: Doc<"expenses">[];
    repeats: Doc<"expenses">[];
    /** Paid personally, recorded more than 14 days ago, and not paid back. */
    owedBack: Doc<"expenses">[];
  };
};

export function findings(input: FindingInput): Finding[] {
  const { now, invoices, money } = input;
  const out: Finding[] = [];
  const label = (invoice: Doc<"invoices">) => `${invoice.number ?? "Draft"} · ${input.customerName(invoice.customerId)}`;

  const disputed = input.troubledPayments.filter((p) => disputeState(p) === "open");
  if (disputed.length) {
    out.push({
      id: "disputes",
      tone: "danger",
      state: "needs_attention",
      title: `${plural(disputed.length, "payment")} disputed`,
      noticed: `A customer's bank is disputing ${plural(disputed.length, "payment")} totaling ${money(disputed.reduce((s, p) => s + (p.dispute?.amountCents ?? 0), 0))}.`,
      recommend: "Respond in your Stripe Dashboard before Stripe's deadline; Selestial keeps the payment marked until Stripe settles it.",
      records: disputed.slice(0, 5).map((p) => ({ kind: "payment", id: p._id, invoiceId: p.invoiceId, label: input.customerName(p.customerId), detail: `Disputed ${money(p.dispute?.amountCents ?? 0)}`, amountCents: p.amountCents })),
      recordCount: disputed.length,
      action: { label: "Open the invoice", kind: "open_invoice" },
      totalCents: disputed.reduce((s, p) => s + p.amountCents, 0),
    });
  }

  const lost = input.troubledPayments.filter((p) => disputeState(p) === "lost");
  if (lost.length) {
    const taken = (p: Doc<"payments">) => p.amountCents - keptCents(p);
    const total = lost.reduce((s, p) => s + taken(p), 0);
    out.push({
      id: "disputes_lost",
      tone: "danger",
      state: "needs_attention",
      title: `${plural(lost.length, "dispute")} lost`,
      noticed: `The customer's bank took back ${money(total)}. It no longer counts as paid, so ${lost.length === 1 ? "the invoice is" : "the invoices are"} owed again.`,
      recommend: "Agree another way to pay with the customer, or credit the invoice to write it off.",
      records: lost.slice(0, 5).map((p) => ({ kind: "payment", id: p._id, invoiceId: p.invoiceId, label: input.customerName(p.customerId), detail: `Lost ${money(taken(p))}`, amountCents: taken(p) })),
      recordCount: lost.length,
      action: { label: "Open the invoice", kind: "open_invoice" },
      totalCents: total,
    });
  }

  for (const provider of ["stripe", "square"] as const) {
    const name = provider === "stripe" ? "Stripe" : "Square";
    const checking = input.troubledPayments.filter((p) => p.status === "checking" && p.source === provider);
    if (!checking.length) continue;
    out.push({
      id: provider === "stripe" ? "checking" : "checking_square",
      tone: "warning",
      state: "needs_attention",
      title: `We're checking whether ${checking.length === 1 ? "a payment" : `${checking.length} payments`} completed`,
      noticed: `${name} didn't give a clear answer for ${plural(checking.length, "payment")}. Selestial is asking again with the same request, so nothing can be charged twice.`,
      recommend: `Nothing to do yet. If it stays unconfirmed, check the payment in your ${name} Dashboard before asking the customer to pay again.`,
      records: checking.slice(0, 5).map((p) => ({ kind: "payment", id: p._id, invoiceId: p.invoiceId, label: input.customerName(p.customerId), detail: `Checking with ${name}`, amountCents: p.amountCents })),
      recordCount: checking.length,
      action: { label: "Open the invoice", kind: "open_invoice" },
      totalCents: checking.reduce((s, p) => s + p.amountCents, 0),
    });
  }

  const odd = input.squareExceptions ?? [];
  if (odd.length) {
    out.push({
      id: "square_exceptions",
      tone: "warning",
      state: "needs_attention",
      title: `${plural(odd.length, "Square payment")} to check in Square`,
      noticed: odd.length === 1 ? (odd[0].problem ?? "Square's record of this payment doesn't match what was asked for.") : "Square's records of these payments don't match what was asked for: a different amount, or more than one payment on one checkout.",
      recommend: "Open the payment in your Square Dashboard. If the customer paid too much, refund the difference from the invoice.",
      records: odd.slice(0, 5).map((p) => ({ kind: "payment", id: p._id, invoiceId: p.invoiceId, label: input.customerName(p.customerId), detail: p.problem ?? "Check in Square", amountCents: p.amountCents })),
      recordCount: odd.length,
      action: { label: "Open the invoice", kind: "open_invoice" },
      totalCents: odd.reduce((s, p) => s + p.amountCents, 0),
    });
  }

  const failed = input.troubledPayments.filter((p) => p.status === "failed");
  if (failed.length) {
    out.push({
      id: "failed",
      tone: "warning",
      state: "needs_attention",
      title: `${plural(failed.length, "card payment")} didn't go through`,
      noticed: `${plural(failed.length, "attempt")} totaling ${money(failed.reduce((s, p) => s + p.amountCents, 0))} ${failed.length === 1 ? "was" : "were"} declined or couldn't be started. The invoices are still unpaid and the pay links still work.`,
      recommend: "Let the customer know the payment didn't go through and share the pay link again.",
      records: failed.slice(0, 5).map((p) => ({ kind: "payment", id: p._id, invoiceId: p.invoiceId, label: input.customerName(p.customerId), detail: p.problem ?? "Declined", amountCents: p.amountCents })),
      recordCount: failed.length,
      action: { label: "Open the invoice", kind: "open_invoice" },
      totalCents: failed.reduce((s, p) => s + p.amountCents, 0),
    });
  }

  const overdueAll = invoices.filter((invoice) => invoiceState(invoice, now) === "overdue").sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
  const exhausted = overdueAll.filter((invoice) => input.scheduleDone.has(invoice._id));
  const overdue = overdueAll.filter((invoice) => !input.scheduleDone.has(invoice._id));
  if (exhausted.length) {
    const total = exhausted.reduce((s, invoice) => s + amountRequested(invoice), 0);
    out.push({
      id: "exhausted",
      tone: "danger",
      state: "needs_attention",
      title: `${plural(exhausted.length, "invoice")} still unpaid after every reminder`,
      noticed: `${money(total)} is still owed after the 3-day, 1, 7 and 14-day reminders went out. Selestial won't prepare more on its own.`,
      recommend: "Call the customer, agree a plan, or decide whether to keep pursuing it.",
      records: exhausted.slice(0, 5).map((invoice) => ({ kind: "invoice", id: invoice._id, label: label(invoice), detail: `${money(amountRequested(invoice))} due`, amountCents: amountRequested(invoice) })),
      recordCount: exhausted.length,
      action: { label: "Open the invoice", kind: "open_invoice" },
      totalCents: total,
    });
  }
  if (overdue.length) {
    const total = overdue.reduce((s, invoice) => s + amountRequested(invoice), 0);
    out.push({
      id: "overdue",
      tone: "danger",
      state: "needs_attention",
      title: `${plural(overdue.length, "invoice")} overdue`,
      noticed: `${money(total)} is past due across ${plural(overdue.length, "invoice")}. The oldest was due ${Math.max(1, Math.floor((now - (overdue[0].dueAt ?? now)) / 86_400_000))} days ago.`,
      recommend: "Review the reminders Selestial prepared under Ready for you, or prepare one from the invoice.",
      records: overdue.slice(0, 5).map((invoice) => ({ kind: "invoice", id: invoice._id, label: label(invoice), detail: `${money(amountRequested(invoice))} due`, amountCents: amountRequested(invoice) })),
      recordCount: overdue.length,
      action: { label: "See overdue invoices", kind: "filter_invoices", filter: "overdue" },
      totalCents: total,
    });
  }

  // Money that reached a voided invoice (a card payment completing as it was voided) is still the customer's money:
  // it is refunded or kept on purpose, never left unseen (platform review P3-023).
  const paidVoid = invoices.filter((invoice) => invoice.status === "void" && invoice.totals.paidCents - invoice.totals.refundedCents > 0);
  if (paidVoid.length) {
    const held = paidVoid.reduce((s, invoice) => s + invoice.totals.paidCents - invoice.totals.refundedCents, 0);
    out.push({
      id: "paid_void",
      tone: "danger",
      state: "needs_attention",
      title: `${plural(paidVoid.length, "voided invoice")} received a payment`,
      noticed: `${money(held)} was paid on ${paidVoid.length === 1 ? "an invoice that is void" : "invoices that are void"}. The customer owes nothing on ${paidVoid.length === 1 ? "it" : "them"}.`,
      recommend: "Refund the payment, or record it against the invoice that replaced it after checking with the customer.",
      records: paidVoid.slice(0, 5).map((invoice) => ({ kind: "invoice", id: invoice._id, label: label(invoice), detail: `${money(invoice.totals.paidCents - invoice.totals.refundedCents)} received after it was voided`, amountCents: invoice.totals.paidCents - invoice.totals.refundedCents })),
      recordCount: paidVoid.length,
      action: { label: "Open the invoice", kind: "open_invoice" },
      totalCents: held,
    });
  }

  const overpaid = invoices.filter((invoice) => invoice.status !== "void" && invoice.totals.balanceCents < 0);
  if (overpaid.length) {
    out.push({
      id: "overpaid",
      tone: "warning",
      state: "needs_attention",
      title: `${plural(overpaid.length, "customer")} paid more than they owe`,
      noticed: `${money(-overpaid.reduce((s, invoice) => s + invoice.totals.balanceCents, 0))} was paid beyond the invoice total.`,
      recommend: "Review the payments and refund the difference, or keep it if the customer asked you to.",
      records: overpaid.slice(0, 5).map((invoice) => ({ kind: "invoice", id: invoice._id, label: label(invoice), detail: `Overpaid ${money(-invoice.totals.balanceCents)}`, amountCents: -invoice.totals.balanceCents })),
      recordCount: overpaid.length,
      action: { label: "Open the invoice", kind: "open_invoice" },
      totalCents: -overpaid.reduce((s, invoice) => s + invoice.totals.balanceCents, 0),
    });
  }

  if (input.uninvoicedJobs.length) {
    const priced = input.uninvoicedJobs.reduce((s, row) => s + (row.job.priceCents ?? 0), 0);
    out.push({
      id: "uninvoiced",
      tone: "info",
      state: "needs_attention",
      title: `${plural(input.uninvoicedJobs.length, "completed visit")} not invoiced`,
      noticed: `${plural(input.uninvoicedJobs.length, "visit")} finished with a price of ${money(priced)} in total and no invoice yet.`,
      recommend: "Create the invoices from the visits. Each starts as a draft you review before the customer sees anything.",
      records: input.uninvoicedJobs.slice(0, 5).map((row) => ({ kind: "job", id: row.job._id, label: row.customer, detail: row.label, amountCents: row.job.priceCents ?? null })),
      recordCount: input.uninvoicedJobs.length,
      action: { label: "Review visits", kind: "invoice_jobs" },
      totalCents: priced,
    });
  }

  const depositIn = invoices.filter((invoice) => invoiceState(invoice, now) === "deposit_paid");
  const readyForBalance = depositIn.filter((invoice) => !input.visitOf.has(invoice._id));
  if (readyForBalance.length) {
    out.push({
      id: "balance",
      tone: "warning",
      state: "needs_attention",
      title: `${plural(readyForBalance.length, "finished visit")} with the balance not requested`,
      noticed: `${money(readyForBalance.reduce((s, invoice) => s + invoice.totals.balanceCents, 0))} is left after the deposits on ${plural(readyForBalance.length, "invoice")}. The customer isn't asked for it until you request it.`,
      recommend: "Open the invoice and request the balance.",
      records: readyForBalance.slice(0, 5).map((invoice) => ({ kind: "invoice", id: invoice._id, label: label(invoice), detail: `${money(invoice.totals.balanceCents)} left`, amountCents: invoice.totals.balanceCents })),
      recordCount: readyForBalance.length,
      action: { label: "Open the invoice", kind: "open_invoice" },
      totalCents: readyForBalance.reduce((s, invoice) => s + invoice.totals.balanceCents, 0),
    });
  }

  const ahead = depositIn.filter((invoice) => input.visitOf.get(invoice._id) === "ahead");
  if (ahead.length) {
    out.push({
      id: "balance_ahead",
      tone: "info",
      state: "needs_attention",
      title: ahead.length === 1 ? "1 deposit paid for a visit still ahead" : `${ahead.length} deposits paid for visits still ahead`,
      noticed: `${money(ahead.reduce((s, invoice) => s + invoice.totals.balanceCents, 0))} will be left to collect.`,
      recommend: "Nothing to do yet. Request the balance once the visit is finished.",
      records: ahead.slice(0, 5).map((invoice) => ({ kind: "invoice", id: invoice._id, label: label(invoice), detail: `${money(invoice.totals.balanceCents)} left`, amountCents: invoice.totals.balanceCents })),
      recordCount: ahead.length,
      action: { label: "Open the invoice", kind: "open_invoice" },
      totalCents: ahead.reduce((s, invoice) => s + invoice.totals.balanceCents, 0),
    });
  }

  const unshared = invoices.filter((invoice) => invoice.status === "open" && !invoice.shared && !input.sentByMessage.has(invoice._id) && invoice.issuedAt !== undefined && now - invoice.issuedAt > 6 * 3_600_000);
  if (unshared.length) {
    out.push({
      id: "unshared",
      tone: "info",
      state: "needs_attention",
      title: `${plural(unshared.length, "invoice")} issued but not shared`,
      noticed: `${plural(unshared.length, "customer")} ${unshared.length === 1 ? "hasn't" : "haven't"} been given a pay link yet, as far as Selestial knows.`,
      recommend: "Send it from the invoice by email or text, or copy the link and mark it sent if you shared it yourself.",
      records: unshared.slice(0, 5).map((invoice) => ({ kind: "invoice", id: invoice._id, label: label(invoice), detail: `${money(invoice.totals.balanceCents)} requested`, amountCents: invoice.totals.balanceCents })),
      recordCount: unshared.length,
      action: { label: "Open the invoice", kind: "open_invoice" },
      totalCents: null,
    });
  }

  const drafts = invoices.filter((invoice) => invoice.status === "draft" && now - invoice.createdAt > 2 * 86_400_000);
  if (drafts.length) {
    out.push({
      id: "drafts",
      tone: "info",
      state: "needs_your_approval",
      title: `${plural(drafts.length, "draft")} waiting to be issued`,
      noticed: `${plural(drafts.length, "draft")} totaling ${money(drafts.reduce((s, invoice) => s + invoice.totals.totalCents, 0))} ${drafts.length === 1 ? "has" : "have"} been waiting more than two days.`,
      recommend: "Review each draft and issue it, or discard it.",
      records: drafts.slice(0, 5).map((invoice) => ({ kind: "invoice", id: invoice._id, label: label(invoice), detail: `${money(invoice.totals.totalCents)} draft`, amountCents: invoice.totals.totalCents })),
      recordCount: drafts.length,
      action: { label: "See drafts", kind: "filter_invoices", filter: "drafts" },
      totalCents: drafts.reduce((s, invoice) => s + invoice.totals.totalCents, 0),
    });
  }

  const team = input.teamPay;
  if (team?.review.length) {
    const flagged = team.review.filter((row) => row.earning.status === "needs_review" || row.earning.flags.length > 0);
    const known = team.review.filter((row) => row.earning.totalCents !== null);
    const total = known.reduce((s, row) => s + row.earning.totalCents!, 0);
    const missing = team.review.length - known.length;
    out.push({
      id: "team_review",
      tone: flagged.length ? "warning" : "info",
      state: "needs_your_approval",
      title: `${plural(team.review.length, "job")} of team pay to review`,
      noticed: `Selestial worked out ${money(total)} for ${plural(new Set(team.review.map((row) => row.earning.cleanerId)).size, "cleaner")}${missing ? `; ${plural(missing, "job")} can't be worked out yet` : ""}.${flagged.length ? ` ${plural(flagged.length, "job")} ${flagged.length === 1 ? "has" : "have"} something to check, such as hours or a changed amount.` : ""}`,
      recommend: flagged.length ? "Check the flagged jobs first, then approve. Approving agrees the amount; it doesn't pay anyone." : "Approve them. Approving agrees the amount; it doesn't pay anyone.",
      records: [...flagged, ...team.review.filter((row) => !flagged.includes(row))].slice(0, 5).map((row) => ({ kind: "earning", id: row.earning._id, label: row.cleaner, detail: row.job, amountCents: row.earning.totalCents })),
      recordCount: [...flagged, ...team.review.filter((row) => !flagged.includes(row))].length,
      action: { label: "Review team pay", kind: "team_pay", filter: "review" },
      totalCents: total,
    });
  }

  if (team?.unpaid.length) {
    const total = team.unpaid.reduce((s, row) => s + (row.earning.totalCents ?? 0), 0);
    out.push({
      id: "team_unpaid",
      tone: "warning",
      state: "needs_attention",
      title: `${money(total)} approved, not paid`,
      noticed: `${plural(team.unpaid.length, "job")} for ${plural(new Set(team.unpaid.map((row) => row.earning.cleanerId)).size, "cleaner")} ${team.unpaid.length === 1 ? "was" : "were"} approved more than two days ago and no payment is recorded.`,
      recommend: "Pay them the way you usually do, then record it, so their statement shows it.",
      records: team.unpaid.slice(0, 5).map((row) => ({ kind: "earning", id: row.earning._id, label: row.cleaner, detail: row.job, amountCents: row.earning.totalCents })),
      recordCount: team.unpaid.length,
      action: { label: "See who's owed", kind: "team_pay", filter: "approved" },
      totalCents: total,
    });
  }

  if (team?.started.length) {
    const total = team.started.reduce((s, row) => s + row.payment.amountCents, 0);
    out.push({
      id: "team_started",
      tone: "info",
      state: "needs_attention",
      title: `${plural(team.started.length, "team payment")} not confirmed`,
      noticed: `${money(total)} was recorded as on its way more than three days ago and hasn't been confirmed as paid.`,
      recommend: "Confirm each one once it arrived, or cancel it with a reason if it didn't go through.",
      records: team.started.slice(0, 5).map((row) => ({ kind: "cleaner", id: row.payment.cleanerId, label: row.cleaner, detail: `${money(row.payment.amountCents)} started`, amountCents: row.payment.amountCents })),
      recordCount: team.started.length,
      action: { label: "See started payments", kind: "team_pay", filter: "started" },
      totalCents: total,
    });
  }

  if (team?.noPay.length) {
    out.push({
      id: "team_nopay",
      tone: "warning",
      state: "needs_attention",
      title: `${plural(team.noPay.length, "cleaner")} with no pay set`,
      noticed: `${plural(team.noPay.reduce((s, row) => s + row.jobs, 0), "completed job")} can't be worked out because ${team.noPay.length === 1 ? "this cleaner has" : "these cleaners have"} no pay method.`,
      recommend: "Set how each one is paid: a tier, their own %, a fixed amount per job, or hourly for employees.",
      records: team.noPay.slice(0, 5).map((row) => ({ kind: "cleaner", id: row.cleanerId, label: row.cleaner, detail: plural(row.jobs, "job"), amountCents: null })),
      recordCount: team.noPay.length,
      action: { label: "Review team pay", kind: "team_pay", filter: "review" },
      totalCents: null,
    });
  }

  const ex = input.expenses;
  const expenseRecord = (e: Doc<"expenses">) => ({ kind: "expense" as const, id: e._id, label: e.vendor ?? (e.source === "receipt" ? "A receipt being read" : "An expense"), detail: e.spentOn ? shortDate(e.spentOn) : "No date yet", amountCents: e.amountCents ?? null });
  if (ex?.repeats.length) {
    out.push({
      id: "expense_repeats",
      tone: "warning",
      state: "needs_attention",
      title: `${plural(ex.repeats.length, "possible repeat expense")}`,
      noticed: `${plural(ex.repeats.length, "expense")} waiting for review ${ex.repeats.length === 1 ? "has" : "have"} the same amount within three days of one already added.`,
      recommend: "Open each one: void it if it's the same purchase, or say it isn't a repeat and record it.",
      records: ex.repeats.slice(0, 5).map(expenseRecord),
      recordCount: ex.repeats.length,
      action: { label: "Review expenses", kind: "expenses", filter: "review" },
      totalCents: ex.repeats.reduce((s, e) => s + (e.amountCents ?? 0), 0),
    });
  }
  const plainReview = ex?.review.filter((e) => !ex.repeats.includes(e)) ?? [];
  if (ex && plainReview.length) {
    const known = plainReview.filter((e) => e.amountCents !== undefined);
    const suggested = plainReview.filter((e) => !e.categoryId && e.suggestion).length;
    out.push({
      id: "expenses_review",
      tone: "info",
      state: "needs_your_approval",
      title: `${plural(plainReview.length, "expense")} to review`,
      noticed: `${money(known.reduce((s, e) => s + (e.amountCents ?? 0), 0))} from receipts and statement rows Selestial prepared${suggested ? `; ${plural(suggested, "has a category", "have a category")} suggested` : ""}${plainReview.length > known.length ? `; ${plural(plainReview.length - known.length, "has no amount", "have no amount")} yet` : ""}.`,
      recommend: "Check each one and record it. Suggested categories are only suggestions until you accept them.",
      records: plainReview.slice(0, 5).map(expenseRecord),
      recordCount: plainReview.length,
      action: { label: "Review expenses", kind: "expenses", filter: "review" },
      totalCents: known.reduce((s, e) => s + (e.amountCents ?? 0), 0),
    });
  }
  if (ex?.owedBack.length) {
    const total = ex.owedBack.reduce((s, e) => s + (e.amountCents ?? 0), 0);
    out.push({
      id: "owed_back",
      tone: "info",
      state: "needs_attention",
      title: `${money(total)} owed back to you`,
      noticed: `You paid ${plural(ex.owedBack.length, "expense")} personally more than two weeks ago, and the business hasn't paid you back yet as far as Selestial knows.`,
      recommend: "Pay yourself back from the business account, then mark them paid back.",
      records: ex.owedBack.slice(0, 5).map(expenseRecord),
      recordCount: ex.owedBack.length,
      action: { label: "See what's owed back", kind: "expenses", filter: "owed_back" },
      totalCents: total,
    });
  }

  const square = input.square;
  if (square && square.state === "needs_reconnect") {
    out.push({
      id: "square_reconnect",
      tone: "danger",
      state: "needs_attention",
      title: "Reconnect Square to accept new payments",
      noticed: `${square.problem ?? "Square stopped accepting Selestial's access to your account."}${square.openLinksAtLoss ? ` ${plural(square.openLinksAtLoss, "Square checkout was", "Square checkouts were")} still open; payments made on them show here once you reconnect, and meanwhile in your Square Dashboard.` : ""}`,
      recommend: "Reconnect the same Square account in Payments setup.",
      records: [],
      recordCount: 0,
      action: { label: "Reconnect Square", kind: "open_setup" },
      totalCents: null,
    });
  } else if (square && input.provider === "square" && square.state === "needs_location") {
    out.push({
      id: "square_location",
      tone: "warning",
      state: "needs_attention",
      title: "Choose a location for payments",
      noticed: square.locationProblem ?? "Square is connected, but no location is chosen to take your customers' payments, so they can't pay online yet.",
      recommend: "Choose the Square location payments should go to.",
      records: [],
      recordCount: 0,
      action: { label: "Choose a location", kind: "open_setup" },
      totalCents: null,
    });
  } else if (square && input.provider === "square" && square.state !== "ready") {
    out.push({
      id: "square_setup",
      tone: "warning",
      state: "needs_attention",
      title: "Customers can't pay online",
      noticed: "Square takes your new payment requests, but Square isn't connected, so customers can only pay you outside Selestial.",
      recommend: "Connect your Square account, or choose Stripe for new payment requests.",
      records: [],
      recordCount: 0,
      action: { label: "Set up payments", kind: "open_setup" },
      totalCents: null,
    });
  }

  if (input.provider !== "square" && (input.stripe.state === "not_connected" || input.stripe.state === "onboarding" || input.stripe.state === "restricted" || input.stripe.state === "disconnected")) {
    out.push({
      id: "stripe",
      tone: input.stripe.state === "restricted" ? "warning" : "info",
      state: "needs_attention",
      title: input.stripe.state === "restricted" ? "Stripe needs something from you" : input.stripe.state === "onboarding" ? "Finish setting up Stripe" : "Take card payments",
      noticed:
        input.stripe.state === "restricted"
          ? (input.stripe.problem ?? "Stripe has paused card payments until it gets more information.")
          : input.stripe.state === "onboarding"
            ? "Your Stripe account isn't finished, so customers can't pay by card yet."
            : "Customers can only pay you outside Selestial right now. You can still record those payments here.",
      recommend: input.stripe.state === "restricted" ? "Open Stripe and give it what it asks for." : "Connect your own Stripe account. The money goes to you; Selestial never holds it.",
      records: [],
      recordCount: 0,
      action: { label: input.stripe.state === "not_connected" || input.stripe.state === "disconnected" ? "Set up payments" : "Continue in Stripe", kind: "open_setup" },
      totalCents: null,
    });
  }

  // The most serious first: money disputed or past due, then problems, then housekeeping.
  const rank = { danger: 0, warning: 1, info: 2 } as const;
  return out.map((finding, index) => ({ finding, index })).sort((a, b) => rank[a.finding.tone] - rank[b.finding.tone] || a.index - b.index).map((row) => row.finding);
}
