/**
 * Who may do what with the company's money. Each kind of authority is named on its own, so reading the
 * books never implies sending a message, and approving earnings never implies paying them.
 *
 * Every capability is the Owner's (the owner's decision of November 15, 2026). From December 31, 2026 the Owner can
 * also give someone the books, by picking a job that holds Revenue (convex/lib/areas.ts, for example Bookkeeper): they
 * read them, prepare drafts nobody sees yet, and write down money that already moved. Nothing they hold sends a customer
 * anything, moves money, gives it back or changes what is owed, and cleaner pay stays the Owner's. Agents may only read and prepare drafts; anything that sends, charges, refunds, pays or
 * writes off waits for a person, and the person-only list in convex/lib/permissionCatalog.ts still
 * applies. A general request such as "improve profitability" grants none of these.
 *
 * This is checked in Convex on every call. The sidebar hiding Finance is a convenience, not the rule.
 */
import { notAllowed } from "../errors";
import type { Role } from "../roles";

export const FINANCE_CAPABILITIES = [
  "read", // see amounts, balances, payments and history
  "analyze", // explanations and summaries over the records
  "draft", // prepare an invoice, a reminder or an adjustment that nobody sees yet
  "record", // write down what already happened: a payment received, an expense and its receipt
  "edit", // change what is owed or how it is worked out: settings, credits, voiding
  "send", // put something in front of a customer: issue an invoice, share a pay link, send a reminder
  "approve_earnings", // agree what a cleaner earned
  "initiate_payments", // start money moving out: pay a cleaner, charge a saved card
  "issue_refunds", // give money back
  "write_off", // stop asking for money that is owed
] as const;
export type FinanceCapability = (typeof FINANCE_CAPABILITIES)[number];

/** What a Manager or Office person holds once the Owner has given them Revenue by name. Without that, nothing. */
export const KEEPS_BOOKS: readonly FinanceCapability[] = ["read", "analyze", "draft", "record"];

/** Whose money authority is asked about: their role, and the areas and branches the Owner set for them. */
export type MoneyPerson = { role: Role; member: { areas?: readonly string[]; scope?: unknown } };

/** What an agent may do in Finance on its own. Everything else becomes a proposal for the Owner. */
export const AGENT_FINANCE: readonly FinanceCapability[] = ["read", "analyze", "draft"];

/** Capabilities that move money or speak to a customer. They always show the exact action before it runs. */
export const NEEDS_CONFIRMATION: readonly FinanceCapability[] = ["send", "initiate_payments", "issue_refunds", "write_off", "approve_earnings"];

/**
 * Whether this person holds the capability. A member with no areas set works everywhere their role reaches, and that has
 * never been Revenue: only an area named by the Owner opens it. The books cover every branch, so someone limited to some
 * of them has none.
 */
export function holds({ role, member }: MoneyPerson, capability: FinanceCapability): boolean {
  if (role === "owner") return true;
  if (role === "supervisor" || member.scope || !member.areas?.includes("finance")) return false;
  return KEEPS_BOOKS.includes(capability);
}

/** Refuses unless this person holds the capability. The same "Not allowed." as anything else refused. */
export function requireFinance(ctx: MoneyPerson, capability: FinanceCapability): void {
  if (!holds(ctx, capability)) notAllowed();
}
