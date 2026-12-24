/**
 * Full-platform onboarding, for the server tests and the browser journey (tests/journey): a synthetic company, plans on
 * sale as they are live, and stand-ins for Autumn and Stripe that can be told to be slow, refuse or lose an answer.
 */
import { vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import { allowedQuestions } from "../convex/lib/setup/path";
import type { Priority } from "../convex/lib/setup/schema";
import type { fakeStripe } from "./fakeStripe";
import { company, staffWith, type T } from "./harness";
import { billing } from "./setupBilling";

export type As = Awaited<ReturnType<typeof company>>["as"];
export type Owner = { as: As; companyId: Id<"companies"> };

/** Launch on sale, as the live release step makes it (convex/subscriptions.ts launchEssentialsOnce). */
export async function launchOnSale(t: T) {
  await staffWith(t, { subject: "staff-1", email: "ops@selestial.test", name: "Ops" }, ["billing.adjust"]);
  await t.mutation(internal.subscriptions.launchEssentialsOnce, {});
}

/** Runs what is due in the next `seconds`, without letting an hour-long wait expire. */
export async function soon(t: T, seconds = 30) {
  for (let step = 0; step < seconds; step += 1) {
    vi.advanceTimersByTime(1_000);
    await t.finishInProgressScheduledFunctions();
  }
}
export const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });

/** A new owner with no plan. With `stripe`, their saved card is on Selestial's own account too, so the $1.00 check can run. */
export async function newOwner(t: T, options: { name?: string; subject?: string; plan?: "essentials" | "operate" | "recruiter" | null; card?: boolean; stripe?: ReturnType<typeof fakeStripe>; answer?: "insufficient_funds" | "authentication_required" } = {}): Promise<Owner & { customerId: string | null; pm: string | null }> {
  const owner = await company(t, options.subject ?? "owner-a", options.name ?? "Harbor Home Cleaning");
  const card = options.card ?? true;
  const customerId = options.stripe ? options.stripe.platformCustomer(owner.companyId) : null;
  const pm = options.stripe && customerId && card ? options.stripe.addCard(customerId, { last4: "4242", expMonth: 8, expYear: 2030 }) : null;
  if (options.stripe && pm && options.answer) options.stripe.state.platform.cardAnswers.set(pm, options.answer);
  billing.seed(owner.companyId, { plan: options.plan ?? null, grant: 1000, cardOnFile: card });
  await sync(t, owner.companyId);
  return { ...owner, customerId, pm };
}

export const setupRow = async (t: T, companyId: Id<"companies">): Promise<Doc<"companySetups">> => (await t.run((ctx) => ctx.db.query("companySetups").withIndex("by_company", (q) => q.eq("companyId", companyId)).first()))!;

/** The answers an owner gives, through the same saves the screens make. */
export async function answer(owner: Owner, priority: Priority, secondary: Priority[], more: { answers?: Record<string, string | string[]>; facts?: Record<string, string | string[]>; deferred?: Priority[]; step?: string } = {}) {
  const state = await owner.as.query(api.setup.state, { companyId: owner.companyId });
  let revision = state.setup!.revision;
  ({ revision } = await owner.as.mutation(api.setup.save, { companyId: owner.companyId, expectedRevision: revision, step: "essentials", priority, secondary, ...(more.deferred ? { deferred: more.deferred } : {}) }));
  ({ revision } = await owner.as.mutation(api.setup.save, {
    companyId: owner.companyId,
    expectedRevision: revision,
    step: "context",
    methods: ["manual"],
    company: { timezone: "America/New_York" },
    facts: { "company.location": "Baltimore, MD", "services.categories": ["residential"], "workforce.arrangement": ["employees"], ...more.facts },
  }));
  // The screens only ever send answers to questions the chosen outcomes ask; so does this.
  const asked = new Set(allowedQuestions(priority, secondary).map((question) => question.id));
  const answers = Object.fromEntries(Object.entries(more.answers ?? {}).filter(([id]) => asked.has(id)));
  if (Object.keys(answers).length) ({ revision } = await owner.as.mutation(api.setup.save, { companyId: owner.companyId, expectedRevision: revision, step: "context", answers }));
  if (more.step) ({ revision } = await owner.as.mutation(api.setup.save, { companyId: owner.companyId, expectedRevision: revision, step: more.step }));
  return revision;
}

/** Starts the recommended plan from setup, reviews it and confirms it, as the purchase dialog does. */
export async function buyFromSetup(t: T, owner: Owner, plan?: "essentials" | "operate"): Promise<Id<"billingIntents">> {
  const intentId = await owner.as.mutation(api.setup.startPlan, { companyId: owner.companyId, ...(plan ? { plan } : {}) });
  await soon(t, 3);
  await owner.as.mutation(api.billing.confirmIntent, { companyId: owner.companyId, intentId });
  return intentId;
}

export const overview = (owner: Owner) => owner.as.query(api.setupStatus.overview, { companyId: owner.companyId });
export const tasksOf = async (t: T, companyId: Id<"companies">) => (await t.run((ctx) => ctx.db.query("activationTasks").collect())).filter((row) => row.companyId === companyId);
export const activationsOf = async (t: T, companyId: Id<"companies">) => (await t.run((ctx) => ctx.db.query("activations").collect())).filter((row) => row.companyId === companyId);
/** Everything that would reach someone outside the company: messages other than Selestial's own notices to its members. */
export const outbound = async (t: T, companyId: Id<"companies">) => (await t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.companyId === companyId && row.purpose !== "member_notice");
