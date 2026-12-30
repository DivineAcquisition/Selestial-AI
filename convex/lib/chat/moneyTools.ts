/**
 * Chat's tools for money: invoices, the messages that ask for payment, payments received by hand and expenses. All of it is
 * the Owner's, through the same functions as Revenue (screens.ts). Nothing here charges a card. A message to a client and
 * a payment put on record are approved first, with the exact words or amount.
 */
import type { Doc } from "../../_generated/dataModel";
import { invoiceState } from "../finance/invoiceState";
import { dollars } from "../finance/money";
import { MANUAL_METHODS, PAID_WITH } from "../finance/schema";
import { localDateKey, settingsOf, settingsRow } from "../finance/settings";
import { nameOf } from "./describe";
import { type Field, stableHash } from "./fields";
import { invoiceByRef, invoiceLink } from "./financeTools";
import { choice, ID, onceKey, rowOf, text } from "./recordTools";
import { attempt, perform, refused, rehearse, type ScreenArgs, type ScreenResult } from "./screens";
import type { ChatTool, Outcome, ToolCtx } from "./tools";

const INVOICE: Field = { type: "string", max: 64, description: "The invoice's id, or its number such as INV-1015." };
const CHANNEL = choice("Email or text. The client's usual way when left out.", ["email", "sms"], true);
const cents = (value: unknown) => Math.round(Number(value) * 100);
const PATH = { href: "/app/finance", label: "Open Revenue" };

type Message = ScreenResult<"sendInvoiceMessage">;
/** The words as the client will read them. The payment link is made as it is sent. */
const wording = (made: Message) => [made.channel === "email" ? `Email to ${made.to ?? made.customer}` : `Text to ${made.to ?? made.customer}`, made.subject ? `Subject: ${made.subject}` : null, made.body.replace(/\{link\}/g, "[secure payment link]")].filter(Boolean).join("\n");
const bound = (invoice: Doc<"invoices">, made: Message) => ({ invoice: invoice._id, revision: invoice.revision, status: invoice.status, total: made.totalCents, asking: made.askingCents, channel: made.channel, to: made.to, subject: made.subject, body: made.body });

/** The most reminders one approval covers, so each can be read whole. */
const TOGETHER = 8;

async function toRemind(ctx: ToolCtx, args: Record<string, unknown>): Promise<Doc<"invoices">[] | Outcome> {
  const refs = args.invoices as string[] | undefined;
  if (refs?.length) {
    const rows: Doc<"invoices">[] = [];
    for (const ref of refs) {
      const invoice = await invoiceByRef(ctx, ref);
      if (!invoice) return refused(`"${ref}" isn't an invoice in this company.`);
      if (!rows.some((row) => row._id === invoice._id)) rows.push(invoice);
    }
    return rows;
  }
  if (!args.overdueOnly) return refused("Say which invoices, or ask for every overdue one.");
  const now = Date.now();
  const open = await ctx.db.query("invoices").withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id).eq("status", "open")).take(500);
  const overdue = open.filter((invoice) => invoiceState(invoice, now) === "overdue").sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
  return overdue.length ? overdue.slice(0, TOGETHER) : refused("No invoice is overdue.");
}

export const MONEY_TOOLS: ChatTool[] = [
  {
    name: "create_invoice",
    label: "Writing the invoice",
    description:
      "Write an invoice as a draft, for the Owner: for a visit (its service and price are filled in, one invoice per visit), or for a client with the lines given. With invoice, it changes a draft instead; lines then replace all of its lines. Amounts are ones the person gave or the visit's own. Nothing is sent: send_invoice issues it and sends it.",
    kind: "draft",
    minimumRole: "owner",
    input: {
      type: "object",
      properties: {
        jobId: ID("The visit to invoice.", true),
        customerId: ID("The client, when it isn't for one visit.", true),
        invoice: { ...INVOICE, optional: true } as Field,
        lines: { type: "array", optional: true, maxItems: 40, items: { type: "object", properties: { description: { type: "string", max: 300 }, quantity: { type: "number", optional: true, min: 0.01, max: 10_000 }, dollarsEach: { type: "number", min: 0, max: 1_000_000 }, discount: { type: "boolean", optional: true, description: "Takes the amount off." }, taxable: { type: "boolean", optional: true } } } },
        depositDollars: { type: "number", optional: true, min: 0, max: 1_000_000, description: "Ask for this much first." },
        note: text("A note printed on it.", 1000),
      },
    },
    run: (ctx, args) =>
      attempt(async () => {
        const job = args.jobId ? await rowOf(ctx, "jobs", args.jobId) : null;
        const customer = args.customerId ? await rowOf(ctx, "customers", args.customerId) : null;
        const existing = args.invoice ? await invoiceByRef(ctx, args.invoice) : null;
        if (args.jobId && !job) return refused("No such visit in this company.");
        if (args.customerId && !customer) return refused("No such client in this company.");
        if (args.invoice && !existing) return refused("No such invoice in this company.");
        if (!job && !customer && !existing) return refused("Say which visit or client the invoice is for.");
        const given = args.lines as { description: string; quantity?: number; dollarsEach: number; discount?: boolean; taxable?: boolean }[] | undefined;
        if (!job && !existing && !given?.length) return refused("Ask what to put on it: each line's description and amount.");
        const lines = given?.map((line, index) => {
          const unitCents = cents(line.dollarsEach) * (line.discount ? -1 : 1);
          const quantity = line.quantity ?? 1;
          return { id: `chat-${stableHash([ctx.idempotencyKey, index])}`, kind: line.discount ? ("discount" as const) : ("item" as const), description: line.description, quantity, unitCents, amountCents: Math.round(unitCents * quantity), taxable: line.taxable === true };
        });
        const made = await perform(ctx, "draftInvoice", {
          ...(existing ? { invoiceId: existing._id } : job ? { jobId: job._id } : { customerId: customer!._id }),
          ...(lines ? { lines } : {}),
          ...(args.depositDollars !== undefined ? { depositCents: cents(args.depositDollars) } : {}),
          ...(args.note !== undefined ? { memo: args.note as string } : {}),
        });
        const said = made.status !== "draft" ? `This visit already has ${made.number ?? "an invoice"}` : existing || made.existing ? "Updated the draft invoice" : "Wrote a draft invoice";
        return {
          status: "done",
          summary: `${said}: ${dollars(made.totalCents)}`,
          data: { invoiceId: made.invoiceId, status: made.status, total: dollars(made.totalCents), tax: dollars(made.taxCents), lines: made.lines.map((line) => `${line.description}: ${dollars(line.amountCents)}`), ...(made.status === "draft" ? { next: made.totalCents > 0 ? "Not sent. send_invoice issues and sends it once the Owner approves." : "It comes to $0: ask what to charge, then give the lines." } : {}) },
          link: invoiceLink(made.invoiceId, made.number ?? undefined),
        };
      }),
  },
  {
    name: "send_invoice",
    label: "Sending the invoice",
    description: "Send an invoice to its client by email or text, with a secure payment link, once the Owner approves the exact message. A draft is issued first, with its number and due date, and its lines can't change after that.",
    kind: "write",
    minimumRole: "owner",
    confirm: true,
    wholePreview: true,
    input: { type: "object", properties: { invoice: INVOICE, dueDate: text("When it is due, YYYY-MM-DD. The company's usual terms when left out.", 10), channel: CHANNEL } },
    preview: (ctx, args) =>
      attempt(async () => {
        const invoice = await invoiceByRef(ctx, args.invoice);
        if (!invoice) return refused("No such invoice in this company.");
        const tried = await rehearse(ctx, "sendInvoiceMessage", { invoiceId: invoice._id, kind: "invoice", dueDate: args.dueDate as string | undefined, channel: args.channel as "email" | undefined });
        if (!tried.ok) return refused(tried.why);
        const made = tried.result;
        return {
          status: "needs_approval",
          preview: {
            summary: `Send ${made.number ?? "the invoice"} for ${dollars(made.totalCents)} to ${made.customer}`,
            lines: [...(made.issued ? [`Issues it as ${made.number}, due ${made.dueAt ? localDateKey(made.dueAt, ctx.company.timezone) : "now"}. Its lines can't change after this.`, invoice.lines.map((line) => `${line.description}: ${dollars(line.amountCents)}`).join("\n")] : []), wording(made)],
            bindsTo: stableHash({ ...bound(invoice, made), due: args.dueDate ?? null }),
          },
        };
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const invoice = await invoiceByRef(ctx, args.invoice);
        if (!invoice) return refused("No such invoice in this company.");
        const made = await perform(ctx, "sendInvoiceMessage", { invoiceId: invoice._id, kind: "invoice", dueDate: args.dueDate as string | undefined, channel: args.channel as "email" | undefined });
        return { status: "done", summary: `${made.number ?? "The invoice"} to ${made.customer}: ${made.words}`, data: { invoiceId: invoice._id, number: made.number, delivery: made.words, note: "Say it is sending, not delivered: explain_invoice shows what the provider reports." }, link: invoiceLink(invoice._id, made.number ?? undefined) };
      }),
  },
  {
    name: "send_payment_reminders",
    label: "Sending reminders",
    description: `Send payment reminders for open invoices, once the Owner approves the exact words of each. Give invoice ids or numbers, or overdueOnly for the ones overdue longest. Up to ${TOGETHER} at a time. To only prepare drafts to edit in Revenue, use prepare_payment_reminders.`,
    kind: "write",
    minimumRole: "owner",
    confirm: true,
    wholePreview: true,
    input: { type: "object", properties: { invoices: { type: "array", optional: true, maxItems: TOGETHER, items: { type: "string", max: 64 } }, overdueOnly: { type: "boolean", optional: true }, channel: CHANNEL } },
    preview: (ctx, args) =>
      attempt(async () => {
        const invoices = await toRemind(ctx, args);
        if (!Array.isArray(invoices)) return invoices;
        const lines: string[] = [];
        const skipped: string[] = [];
        const binds: unknown[] = [];
        for (const invoice of invoices) {
          const tried = await rehearse(ctx, "sendInvoiceMessage", { invoiceId: invoice._id, kind: "reminder", channel: args.channel as "email" | undefined });
          if (!tried.ok) skipped.push(`${invoice.number ?? "A draft"} for ${await nameOf(ctx, invoice.customerId)} isn't sent: ${tried.why}`);
          else {
            lines.push(`${invoice.number}, ${dollars(tried.result.askingCents)}\n${wording(tried.result)}`);
            binds.push(bound(invoice, tried.result));
          }
        }
        if (!lines.length) return refused(skipped.join(" "));
        return { status: "needs_approval", preview: { summary: `Send ${lines.length} payment reminder${lines.length === 1 ? "" : "s"}`, lines: [...lines, ...skipped], bindsTo: stableHash(binds) } };
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const invoices = await toRemind(ctx, args);
        if (!Array.isArray(invoices)) return invoices;
        const sent: string[] = [];
        const notSent: string[] = [];
        for (const invoice of invoices) {
          const out = await attempt(async () => {
            const made = await perform(ctx, "sendInvoiceMessage", { invoiceId: invoice._id, kind: "reminder", channel: args.channel as "email" | undefined });
            sent.push(`${invoice.number} to ${made.customer}: ${made.words}`);
            return refused("");
          });
          if ("why" in out && out.why) notSent.push(`${invoice.number ?? "A draft"}: ${out.why}`);
        }
        if (!sent.length) return refused(notSent.join(" "));
        return { status: "done", summary: `${sent.length} reminder${sent.length === 1 ? "" : "s"} sending`, data: { sent, notSent }, link: PATH };
      }),
  },
  {
    name: "record_payment",
    label: "Recording the payment",
    description: "Record money the company already received outside Selestial (cash, check, bank transfer, Zelle, Venmo) against an open invoice, once the Owner confirms it. It charges nobody. Card and online payments record themselves: check_payment_status looks again at one.",
    kind: "write",
    minimumRole: "owner",
    confirm: true,
    input: {
      type: "object",
      properties: { invoice: INVOICE, amountDollars: { type: "number", min: 0.01, max: 1_000_000 }, method: choice("How it was paid.", MANUAL_METHODS), receivedOn: text("The day it was received, YYYY-MM-DD. Today when left out.", 10), reference: text("A check number or reference.", 80), note: text("A note.", 500) },
    },
    preview: (ctx, args) =>
      attempt(async () => {
        const invoice = await invoiceByRef(ctx, args.invoice);
        if (!invoice) return refused("No such invoice in this company.");
        const input = paymentArgs(ctx, invoice, args);
        const tried = await rehearse(ctx, "finance.recordPayment", input);
        if (!tried.ok) return refused(tried.why);
        const left = invoice.totals.balanceCents - input.amountCents;
        return { status: "needs_approval", preview: { summary: `Record ${dollars(input.amountCents)} received for ${invoice.number}`, lines: [`From ${await nameOf(ctx, invoice.customerId)} by ${String(args.method).replace(/_/g, " ")}, received ${input.receivedOn}.`, left > 0 ? `${dollars(left)} is still owed after it.` : "It pays the invoice in full.", "Approving confirms the company has this money."], bindsTo: stableHash({ invoice: invoice._id, balance: invoice.totals.balanceCents, amount: input.amountCents, method: input.method, on: input.receivedOn, reference: input.reference, note: input.note }) } };
      }),
    run: (ctx, args) =>
      attempt(async () => {
        const invoice = await invoiceByRef(ctx, args.invoice);
        if (!invoice) return refused("No such invoice in this company.");
        const input = paymentArgs(ctx, invoice, args);
        const made = await perform(ctx, "finance.recordPayment", input);
        const after = (await ctx.db.get(invoice._id))!;
        return { status: "done", summary: `Recorded ${dollars(input.amountCents)} on ${invoice.number}`, data: { paymentId: made.paymentId, invoiceStatus: after.status, stillOwed: dollars(Math.max(0, after.totals.balanceCents)) }, link: invoiceLink(invoice._id, invoice.number) };
      }),
  },
  {
    name: "log_expense",
    label: "Recording the expense",
    description: "Record something the company paid for, at the Owner's request. With an amount, a day and a category it goes on the books; otherwise it waits in Expenses for what is missing. jobId ties it to one visit's costs.",
    kind: "write",
    minimumRole: "owner",
    input: {
      type: "object",
      properties: {
        amountDollars: { type: "number", min: 0.01, max: 100_000 },
        vendor: text("Who was paid.", 120),
        spentOn: text("The day it was paid, YYYY-MM-DD. Today when left out.", 10),
        category: text("Its category, by name.", 80),
        description: text("What it was for.", 300),
        jobId: ID("The visit it was for.", true),
        paidWith: choice("How it was paid.", PAID_WITH, true),
      },
    },
    run: (ctx, args) =>
      attempt(async () => {
        const job = args.jobId ? await rowOf(ctx, "jobs", args.jobId) : null;
        if (args.jobId && !job) return refused("No such visit in this company.");
        const categories = settingsOf(await settingsRow(ctx, ctx.company._id)).expenseCategories.filter((row) => !row.hidden);
        const wanted = (args.category as string | undefined)?.toLowerCase();
        const category = wanted ? categories.find((row) => row.name.toLowerCase() === wanted || row.id === wanted) : undefined;
        if (wanted && !category) return refused(`There is no "${String(args.category)}" category. The categories: ${categories.map((row) => row.name).join(", ")}.`);
        const made = await perform(ctx, "expenses.addExpense", {
          vendor: (args.vendor as string | undefined) ?? null,
          spentOn: (args.spentOn as string | undefined) ?? localDateKey(Date.now(), ctx.company.timezone),
          amountCents: cents(args.amountDollars),
          taxCents: null,
          description: (args.description as string | undefined) ?? null,
          categoryId: category?.id ?? null,
          link: job ? { kind: "job", jobId: job._id } : category?.kind === "overhead" ? { kind: "overhead" } : null,
          paidWith: (args.paidWith as (typeof PAID_WITH)[number] | undefined) ?? null,
          paidWithNote: null,
          record: true,
          clientKey: onceKey(ctx),
        });
        return {
          status: "done",
          summary: made.recorded ? `Recorded ${dollars(cents(args.amountDollars))}${args.vendor ? ` at ${String(args.vendor)}` : ""}` : "Saved the expense, to review",
          data: { expenseId: made.expenseId, recorded: made.recorded, ...(made.repeatOf ? { note: "It looks like one already on record, so it waits in Expenses for the Owner to say." } : made.recorded ? {} : { note: `Still needed before it counts: ask what category it is (${categories.map((row) => row.name).join(", ")}) or who was paid.` }) },
          link: { href: "/app/finance?tab=expenses", label: "Open Expenses" },
        };
      }),
  },
];

function paymentArgs(ctx: ToolCtx, invoice: Doc<"invoices">, args: Record<string, unknown>): ScreenArgs<"finance.recordPayment"> {
  return { invoiceId: invoice._id, amountCents: cents(args.amountDollars), method: args.method as (typeof MANUAL_METHODS)[number], receivedOn: (args.receivedOn as string | undefined) ?? localDateKey(Date.now(), ctx.company.timezone), reference: (args.reference as string | undefined) ?? null, note: (args.note as string | undefined) ?? null, confirmedReceived: true, clientKey: onceKey(ctx) };
}
