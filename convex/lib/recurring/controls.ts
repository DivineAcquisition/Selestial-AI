/**
 * What may run for a company's recurring clients, each its own switch (docs/recurring/03-controls-and-rollback.md).
 *
 * Two layers. `RECURRING_WORKSPACE` is the deployment's: anything but "on" and Recurring isn't there, nothing is written for it
 * and every other screen works as before. Under it, each company has its own switches. Turning one on or off never books,
 * bills or charges by itself, and each change is kept with who made it and why.
 *
 * Stopping new plans (`create`) and stopping money (`collect`) are different switches on purpose. `collect` stops a saved card
 * before Selestial asks the bank for anything new. What the bank was already asked for still arrives, and is still recorded.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { userError } from "../errors";
import type { Control } from "./schema";

type Ctx = QueryCtx | MutationCtx;

/** "on": every company. "chosen": only the companies Selestial opened it for (recurringSweep.open). Anything else: nobody. */
const mode = (): "on" | "chosen" | "off" => {
  const set = process.env.RECURRING_WORKSPACE?.trim();
  return set === "on" || set === "chosen" ? set : "off";
};
export const recurringOn = (): boolean => mode() !== "off";

/** Whether Selestial opened it for this company. Always, where it is on for everyone. */
export async function openedFor(ctx: Ctx, companyId: Id<"companies">): Promise<boolean> {
  if (mode() !== "chosen") return mode() === "on";
  const rows = await ctx.db
    .query("recurringControls")
    .withIndex("by_company_control", (q) => q.eq("companyId", companyId).eq("control", "visible"))
    .order("desc")
    .take(50);
  // The Owner can hide it and show it again. Only Selestial opens it the first time, and closes it.
  return rows.find((row) => row.by.kind === "system")?.on ?? false;
}

/**
 * How each switch stands before anyone touches it. What the app already did (booking visits ahead, making invoices,
 * collecting what a client agreed to, agents preparing a change for somebody to approve) is on, so a company that never opens this page sees no change. What is new is off.
 */
export const BEFORE_ANYONE_CHOSE: Record<Control, boolean> = {
  visible: true,
  create: true,
  book_visits: true,
  make_invoices: true,
  collect: true,
  memberships: false,
  client_changes: false,
  agent_actions: true,
};

export const CONTROL_WORDS: Record<Control, { name: string; on: string; off: string }> = {
  visible: { name: "Show Recurring", on: "Your team can open Recurring.", off: "Nobody can open it. Plans go on running." },
  create: { name: "New plans", on: "Your team can start new plans here.", off: "No new plan starts here. Plans that already run go on." },
  book_visits: { name: "Booking visits ahead", on: "Plans keep their visits booked.", off: "No new visits are booked. Visits already booked stay." },
  make_invoices: { name: "Making invoices", on: "Plans are billed on their dates.", off: "No new invoice is made. Nothing already owed changes." },
  collect: { name: "Charging saved cards", on: "Cards clients agreed to are charged when due.", off: "No new charge starts. A charge the bank already has still finishes." },
  memberships: { name: "Memberships", on: "You can enroll clients and benefits are given each month.", off: "No one can join, and no new benefits are given." },
  client_changes: { name: "Changes from clients", on: "Clients can ask for changes on their own page.", off: "Their page shows their plan and nothing can be asked." },
  agent_actions: { name: "Changes from agents", on: "Agents can prepare changes for you to approve.", off: "Agents can look and nothing more." },
};

export async function latest(ctx: Ctx, companyId: Id<"companies">, control: Control): Promise<Doc<"recurringControls"> | null> {
  return ctx.db
    .query("recurringControls")
    .withIndex("by_company_control", (q) => q.eq("companyId", companyId).eq("control", control))
    .order("desc")
    .first();
}

/** Whether this company's switch is on. With Recurring off for the deployment, what existed before it still runs. */
export async function controlOn(ctx: Ctx, companyId: Id<"companies">, control: Control): Promise<boolean> {
  const stands = BEFORE_ANYONE_CHOSE[control];
  // Not theirs: what existed before it still runs, as where it is off for everyone.
  if (!(await openedFor(ctx, companyId))) {
    // But Selestial's own stop on charging holds for every company there is: after a restore it is what keeps a card from being
    // charged twice, whether or not the company has ever seen Recurring (convex/recurringRecovery.ts).
    const stop = control === "collect" ? await latest(ctx, companyId, control) : null;
    if (stop?.by.kind === "system") return stop.on;
    return stands && control !== "visible" && control !== "create";
  }
  return (await latest(ctx, companyId, control))?.on ?? stands;
}

export async function requireControl(ctx: Ctx, companyId: Id<"companies">, control: Control): Promise<void> {
  if (await controlOn(ctx, companyId, control)) return;
  throw userError(control === "visible" ? "Recurring isn't on for this company." : `${CONTROL_WORDS[control].name} is switched off. ${CONTROL_WORDS[control].off}`, "not_allowed");
}
