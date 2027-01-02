/**
 * Which provider and number a text uses, and who may answer the conversation (docs/quo/00-architecture.md).
 *
 * Routing is deterministic and sticky:
 *  1. A conversation that already exists keeps its provider and number. Only an authorized person changes it.
 *  2. A new conversation uses the connection the Owner chose for new conversations (Quo or HighLevel); otherwise the
 *     company's own Selestial number (Telnyx); and when it has none that can text, a Quo or HighLevel account it has
 *     connected (`newTextRoute`; the Owner's choice, December 30, 2026).
 *  3. A failure never moves a conversation to another provider or number. A blocked route is reported as
 *     blocked, with the reason, and nothing is sent.
 *
 * Ownership is the conversation's: the agents answer (each in its own workflow) unless a person took it over,
 * someone answered from the Quo app, it is in the review queue, or agent replies are paused here.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { readProfile } from "../compliance/profile";
import { normalAddress } from "../compliance/recipients";
import type { Category, Origin } from "../compliance/schema";
import type { Agent } from "../statuses";
import type { ConversationProvider } from "./schema";
import { messagingProvider } from "../messaging/provider";

type Ctx = QueryCtx | MutationCtx;

export type SmsRoute =
  | { kind: "native" }
  | { kind: "quo"; connection: Doc<"quoConnections"> | null; senderId: string; sender: string; sticky: boolean }
  /** A conversation that began in the company's HighLevel sub-account stays there (convex/highlevelSend.ts). */
  | { kind: "highlevel"; connection: Doc<"highlevelConnections"> | null; contactId: string | null; sender: string };

export async function quoConnectionOf(ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"quoConnections"> | null> {
  return ctx.db
    .query("quoConnections")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
}

export async function conversationAt(ctx: Ctx, companyId: Id<"companies">, address: string): Promise<Doc<"smsConversations"> | null> {
  const to = normalAddress("sms", address) ?? address;
  return ctx.db
    .query("smsConversations")
    .withIndex("by_company_address", (q) => q.eq("companyId", companyId).eq("address", to))
    .first();
}

/** The route a text to this number takes now. Never falls back from one provider to another. */
export async function smsRouteFor(ctx: Ctx, companyId: Id<"companies">, address: string): Promise<SmsRoute> {
  const conversation = await conversationAt(ctx, companyId, address);
  if (conversation) {
    if (conversation.provider === "native") return { kind: "native" };
    if (conversation.provider === "highlevel") {
      const hl = conversation.highlevelConnectionId ? await ctx.db.get(conversation.highlevelConnectionId) : null;
      return { kind: "highlevel", connection: hl && hl.companyId === companyId ? hl : null, contactId: conversation.highlevelContactId ?? null, sender: conversation.sender };
    }
    const connection = conversation.connectionId ? await ctx.db.get(conversation.connectionId) : null;
    // A connection that is gone (or not this company's) leaves the conversation where it is, reported blocked.
    return { kind: "quo", connection: connection && connection.companyId === companyId ? connection : null, senderId: conversation.senderId ?? "", sender: conversation.sender, sticky: true };
  }
  const route = await newTextRoute(ctx, companyId);
  if (route.kind === "highlevel" && route.connection) return { ...route, contactId: await highlevelContactAt(ctx, route.connection, address) };
  return route;
}

/** The company's HighLevel connection when it can carry a text to someone new: turned on, and allowed to send. */
async function highlevelForNew(ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"highlevelConnections"> | null> {
  const rows = await ctx.db.query("highlevelConnections").withIndex("by_company", (q) => q.eq("companyId", companyId)).take(10);
  const connection = rows.find((c) => c.status !== "disconnected");
  if (!connection || connection.setup.activatedAt === undefined || !connection.scopes.includes("conversations/message.write")) return null;
  // Known to have no number that can text: nothing could go through it.
  return connection.numbers?.length === 0 ? null : connection;
}

/** The number new HighLevel conversations use: the Owner's pick while the sub-account still has it, else its main one. */
export function highlevelNumber(connection: Doc<"highlevelConnections">): string {
  const numbers = connection.numbers ?? [];
  const picked = numbers.find((n) => n.number === connection.setup.textFrom) ?? numbers.find((n) => n.main) ?? numbers[0];
  return picked?.number ?? connection.locationPhone ?? `highlevel:${connection.locationId}`;
}

/**
 * Which provider carries a text to someone the company has no text conversation with. The connection the Owner chose for
 * new conversations comes first, then the company's own Selestial number. With no Selestial number that can text yet, a
 * connected Quo account and then a connected HighLevel sub-account carry it. Not when the carriers rejected or suspended
 * the company's own registration: another number is never a way around that.
 */
export async function newTextRoute(ctx: Ctx, companyId: Id<"companies">): Promise<SmsRoute> {
  const quo = await quoConnectionOf(ctx, companyId);
  const viaQuo = (connection: Doc<"quoConnections">): SmsRoute => ({ kind: "quo", connection, senderId: connection.selected[0].id, sender: connection.selected[0].phoneNumber, sticky: false });
  if (quo && quo.useForNew && quo.status !== "disconnected" && quo.selected.length > 0) return viaQuo(quo);
  const hl = await highlevelForNew(ctx, companyId);
  const viaHighLevel = (connection: Doc<"highlevelConnections">): SmsRoute => ({ kind: "highlevel", connection, contactId: null, sender: highlevelNumber(connection) });
  if (hl?.setup.newTexts) return viaHighLevel(hl);
  const { smsNumber, registration } = (await readProfile(ctx, companyId)).messaging;
  if ((smsNumber && registration.status === "approved") || registration.status === "rejected" || registration.status === "suspended") return { kind: "native" };
  if (quo && quo.status === "ready" && quo.selected.length > 0) return viaQuo(quo);
  return hl ? viaHighLevel(hl) : { kind: "native" };
}

/** The HighLevel contact last seen with this number on this connection, or null: the send then finds or adds them. */
async function highlevelContactAt(ctx: Ctx, connection: Doc<"highlevelConnections">, address: string): Promise<string | null> {
  const to = normalAddress("sms", address);
  if (!to) return null;
  const rows = await ctx.db
    .query("highlevelMessages")
    .withIndex("by_company_counterpart", (q) => q.eq("companyId", connection.companyId).eq("counterpart", to))
    .order("desc")
    .take(20);
  return rows.find((row) => row.connectionId === connection._id && row.contactId)?.contactId ?? null;
}

const DAY = 86_400_000;
/** How long after a person's last email through HighLevel Selestial's emails to them still go back through HighLevel. */
export const HIGHLEVEL_EMAIL_DAYS = 30;
/** A HighLevel record of an email of Selestial's still settling is taken as that email, not as a person stepping in. */
const RACE_MS = 2 * 60_000;

/**
 * An email address whose latest email to the company came through its HighLevel sub-account, in the last 30 days:
 * every email Selestial sends them goes back through HighLevel, in that thread, whichever agent writes it. HighLevel
 * stays the inbox. Otherwise (no such email, or the Owner disconnected HighLevel) email goes the company's usual way.
 *
 * `personAnswered`: someone emailed them from HighLevel in that time (a HighLevel user, or a sender HighLevel doesn't
 * name), so agents leave the email conversation to people. Workflow, bulk-action and campaign emails don't count.
 */
export type HighLevelEmailRoute = Extract<SmsRoute, { kind: "highlevel" }> & { conversationId: string | null; replyMessageId: string; subject: string | null; personAnswered: boolean };

export async function highlevelEmailRoute(ctx: Ctx, companyId: Id<"companies">, address: string, now = Date.now()): Promise<HighLevelEmailRoute | null> {
  const to = normalAddress("email", address);
  if (!to) return null;
  const rows = (
    await ctx.db
      .query("highlevelMessages")
      .withIndex("by_company_counterpart", (q) => q.eq("companyId", companyId).eq("counterpart", to).gt("occurredAt", now - HIGHLEVEL_EMAIL_DAYS * DAY))
      .order("desc")
      .take(50)
  ).filter((row) => row.channel === "email");
  const latest = rows.find((row) => row.direction === "incoming" && !row.historical);
  if (!latest) return null;
  const connection = await ctx.db.get(latest.connectionId);
  if (!connection || connection.companyId !== companyId || connection.status === "disconnected") return null;
  let personAnswered = false;
  const people = rows.filter((row) => row.direction === "outgoing" && (row.origin === "highlevel_user" || row.origin === "unknown"));
  if (people.length) {
    const ours = await ctx.db
      .query("messages")
      .withIndex("by_company_to", (q) => q.eq("companyId", companyId).eq("to", to))
      .order("desc")
      .take(20);
    personAnswered = people.some((row) => !ours.some((m) => m.provider === "highlevel" && (m.providerMessageId === row.messageId || ((m.status === "sending" || m.status === "unconfirmed") && Math.abs((m.attemptedAt ?? 0) - row.occurredAt) < RACE_MS))));
  }
  return { kind: "highlevel", connection, contactId: latest.contactId ?? null, sender: connection.locationName ?? `highlevel:${connection.locationId}`, conversationId: latest.conversationId ?? null, replyMessageId: latest.messageId, subject: latest.subject ?? null, personAnswered };
}

/** Whether an agent's email may go given that a person answered from HighLevel. Operational emails and replies still go. */
export function emailOwnerBlocks(route: HighLevelEmailRoute | null, input: { origin: Origin; agent?: Agent; category: Category; conversation?: boolean }): string | null {
  if (!route?.personAnswered || !input.agent || !AGENT_ORIGIN.includes(input.origin) || (input.category === "operational" && !input.conversation)) return null;
  return `Someone at the company emailed this person from HighLevel in the last ${HIGHLEVEL_EMAIL_DAYS} days, so agents leave the email conversation to people.`;
}

const STATUS_WORDS: Record<Doc<"quoConnections">["status"], string> = {
  setup_incomplete: "The Quo connection's setup isn't finished, so texts through it wait.",
  ready: "",
  degraded: "The Quo connection has a problem, so texts through it wait.",
  disconnected: "The Quo connection was disconnected, so nothing is sent through it.",
};

/** Why a text cannot go through this Quo route now. Empty means it can. */
export function quoGaps(route: Extract<SmsRoute, { kind: "quo" }>, input: { origin: Origin; agent?: Agent }): string[] {
  const { connection } = route;
  if (!connection) return ["This conversation used a Quo connection that no longer exists. A person has to choose how to continue it."];
  const gaps: string[] = [];
  if (connection.status !== "ready") gaps.push(connection.problem ? `${STATUS_WORDS[connection.status]} ${connection.problem.words}` : STATUS_WORDS[connection.status]);
  if (!connection.selected.some((row) => row.id === route.senderId)) gaps.push(`${route.sender} is no longer one of the Quo numbers Selestial may use. A person has to choose how to continue this conversation.`);
  if (input.agent && AGENT_ORIGIN.includes(input.origin) && !(connection.agents as readonly string[]).includes(input.agent)) {
    gaps.push(`${AGENT_WORDS[input.agent]} isn't allowed to text through your Quo connection. The Owner can allow it in Settings › Connected apps › Quo.`);
  }
  return gaps;
}

/**
 * Why a text cannot go through this HighLevel route now. Empty means it can. Sending needs the connection healthy and
 * turned on, the agent allowed, and the install to have granted sending (an install moved from Quality's read-only
 * one did not).
 */
export function highlevelGaps(route: Extract<SmsRoute, { kind: "highlevel" }>, input: { origin: Origin; agent?: Agent }): string[] {
  const { connection } = route;
  if (!connection || connection.status === "disconnected") return ["This conversation is in a HighLevel sub-account that is no longer connected. A person has to choose how to continue it."];
  const gaps: string[] = [];
  if (connection.status === "reconnect_required") gaps.push("HighLevel needs reconnecting, so nothing is sent through it until the Owner reconnects.");
  else if (connection.status !== "connected") gaps.push(connection.problem ?? "The HighLevel connection isn't ready, so texts through it wait.");
  if (connection.setup.activatedAt === undefined) gaps.push("HighLevel isn't turned on yet. The Owner turns it on in Settings › Connected apps › HighLevel.");
  if (!connection.scopes.includes("conversations/message.write")) gaps.push("Selestial's HighLevel install doesn't allow sending. The Owner has to install the app again to allow it.");
  // Without a known contact, the send finds them in HighLevel by number, or adds them (lib/highlevel/send.ts).
  if (!route.contactId && !connection.scopes.includes("contacts.write")) gaps.push("Selestial doesn't know this person's HighLevel contact and this install doesn't allow adding one, so it can't send through HighLevel.");
  if (input.agent && AGENT_ORIGIN.includes(input.origin) && !(connection.setup.agents as readonly string[]).includes(input.agent)) {
    gaps.push(`${AGENT_WORDS[input.agent]} isn't allowed to use HighLevel. The Owner can allow it in Settings › Connected apps › HighLevel.`);
  }
  return gaps;
}

/**
 * Whether the only thing stopping a HighLevel send is a passing state: the connection is being checked, or the last
 * few syncs couldn't reach HighLevel. Those texts wait and go once it answers again (lib/messaging/policy.ts).
 */
export function highlevelWaits(route: Extract<SmsRoute, { kind: "highlevel" }>, input: { origin: Origin; agent?: Agent }): boolean {
  const { connection } = route;
  if (!connection || (connection.status !== "checking" && connection.status !== "needs_attention")) return false;
  return highlevelGaps({ ...route, connection: { ...connection, status: "connected" } }, input).length === 0;
}

const AGENT_ORIGIN: readonly Origin[] = ["agent", "dispatch", "follow_up", "win_back", "recruiting"];
const AGENT_WORDS: Record<Agent, string> = { sales: "Sales", recruiter: "Recruiter", dispatch: "Dispatch", retention: "Retention", quality: "Quality", "customer-care": "Care", marketing: "Marketing", prospector: "Prospector" };

/**
 * Whether an automated send may go to this conversation given who owns it. Operational texts (a job offer, a
 * reminder, a confirmation) are standardized and still go; anything an agent writes in conversation waits for
 * the person who has it. A person's own send always goes.
 *
 * `conversation` marks an agent's own words whose permission is still operational: every reply, quote and reminder
 * Sales writes to someone who asked about service. On December 28, 2026 those went out over an owner who had already
 * answered from their phone, because the category alone decided.
 */
export function ownerBlocks(conversation: Doc<"smsConversations"> | null, input: { origin: Origin; agent?: Agent; category: Category; conversation?: boolean }): string | null {
  if (!conversation || !input.agent || !AGENT_ORIGIN.includes(input.origin) || (input.category === "operational" && !input.conversation)) return null;
  if (conversation.agentsPausedAt !== undefined) return "Agent replies are paused in this conversation. A person can still send.";
  switch (conversation.owner.kind) {
    case "member":
      return "A person took over this conversation, so agents don't answer in it until it's returned.";
    case "external":
      return `Someone answered this conversation from ${conversation.provider === "highlevel" ? "HighLevel" : "Quo"}, so agents stepped back until a person returns it to them.`;
    case "review":
      // The queue asks who a number belongs to. A message that names its customer has the answer, so it may go.
      return input.category === "operational" ? null : "This conversation is waiting in the review queue for a person.";
    default:
      return null;
  }
}

/**
 * Why Sales leaves a customer's text conversation alone now, or null: a person took it, someone answered from Quo or
 * HighLevel, or agent replies are paused in it. Read before Sales reads, writes or spends anything.
 */
export async function salesHold(ctx: Ctx, opportunity: Pick<Doc<"salesOpportunities">, "companyId" | "customerId" | "channel">): Promise<string | null> {
  if ((opportunity.channel ?? "sms") !== "sms" || !opportunity.customerId) return null;
  const customer = await ctx.db.get(opportunity.customerId);
  if (!customer?.phone) return null;
  return ownerBlocks(await conversationAt(ctx, opportunity.companyId, customer.phone), { origin: "agent", agent: "sales", category: "operational", conversation: true });
}

/** A person answered or took a text conversation: what Sales had waiting for it is withdrawn (convex/salesConversations.ts). */
export async function salesStepsBack(ctx: MutationCtx, companyId: Id<"companies">, address: string): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.salesConversations.stepBack, { companyId, address });
}

/**
 * The conversation's row, created on its first text either way. Its route is fixed then; it changes only when an
 * authorized person moves it (convex/smsConversations.ts).
 */
export async function ensureConversation(
  ctx: MutationCtx,
  companyId: Id<"companies">,
  address: string,
  route: { provider: ConversationProvider; sender: string; connectionId?: Id<"quoConnections">; senderId?: string; providerConversationId?: string; highlevelConnectionId?: Id<"highlevelConnections">; highlevelContactId?: string },
): Promise<Doc<"smsConversations">> {
  const to = normalAddress("sms", address) ?? address;
  const existing = await conversationAt(ctx, companyId, to);
  if (existing) {
    if (route.providerConversationId && !existing.providerConversationId && existing.provider === route.provider) await ctx.db.patch(existing._id, { providerConversationId: route.providerConversationId });
    // A HighLevel conversation learns its contact once HighLevel names it.
    if (existing.provider === "highlevel" && route.highlevelContactId && !existing.highlevelContactId) await ctx.db.patch(existing._id, { highlevelContactId: route.highlevelContactId });
    return (await ctx.db.get(existing._id))!;
  }
  const now = Date.now();
  const id = await ctx.db.insert("smsConversations", {
    companyId,
    address: to,
    provider: route.provider,
    sender: route.sender,
    connectionId: route.connectionId,
    senderId: route.senderId,
    providerConversationId: route.providerConversationId,
    highlevelConnectionId: route.highlevelConnectionId,
    highlevelContactId: route.highlevelContactId,
    owner: { kind: "agents" },
    ownerReason: "New conversation: agents answer in their own workflows.",
    ownerChangedAt: now,
    createdAt: now,
  });
  return (await ctx.db.get(id))!;
}

/**
 * The provider a text from this company would use: its Quo connection where the route says so, otherwise the
 * deployment's own provider. With no address, whether the company can text at all through either one.
 */
/** An email to this address goes through the company's HighLevel (`highlevelEmailRoute`), whatever else is connected. */
export async function highlevelEmailProvider(ctx: Ctx, companyId: Id<"companies">, to?: string | null): Promise<{ name: string } | null> {
  if (!to) return null;
  const route = await highlevelEmailRoute(ctx, companyId, to);
  return route?.connection ? { name: "highlevel" } : null;
}

export async function textingProvider(ctx: Ctx, companyId: Id<"companies">, to?: string | null): Promise<{ name: string } | null> {
  if (to) {
    const route = await smsRouteFor(ctx, companyId, to);
    if (route.kind === "quo") return route.connection ? { name: "quo" } : null;
    if (route.kind === "highlevel") return route.connection ? { name: "highlevel" } : null;
    return messagingProvider();
  }
  const route = await newTextRoute(ctx, companyId);
  if (route.kind !== "native") return { name: route.kind };
  const own = messagingProvider();
  if (own) return own;
  const connection = await quoConnectionOf(ctx, companyId);
  return connection && connection.status !== "disconnected" ? { name: "quo" } : null;
}

/**
 * Why the company can't text new conversations yet, in words: what is wrong with the Quo or HighLevel connection that
 * carries them (`newTextRoute`), otherwise the company's own Selestial number's gaps (lib/messaging/policy.ts).
 */
export async function newConversationGaps(ctx: Ctx, companyId: Id<"companies">, nativeGaps: { key: string; words: string }[]): Promise<{ key: string; words: string }[]> {
  const connection = await quoConnectionOf(ctx, companyId);
  if (connection && connection.useForNew && connection.status !== "disconnected") {
    return connection.status === "ready" ? [] : [{ key: "quo", words: connection.problem?.words ?? "The Quo connection's setup isn't finished." }];
  }
  const route = await newTextRoute(ctx, companyId);
  if (route.kind === "quo") return [];
  if (route.kind === "highlevel") return highlevelGaps(route, { origin: "manual" }).map((words) => ({ key: "highlevel", words }));
  return nativeGaps;
}

/**
 * Pins every number the company has texted from its own Selestial number to that number, before another connection takes
 * new conversations: nobody already in a conversation is moved without a person deciding. Returns how many.
 */
export async function pinToOwnNumber(ctx: MutationCtx, companyId: Id<"companies">): Promise<number> {
  const own = (await readProfile(ctx, companyId)).messaging.smsNumber;
  if (!own) return 0;
  const sent = await ctx.db
    .query("messages")
    .withIndex("by_company_queued", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(5000);
  let pinned = 0;
  for (const message of sent) {
    if ((message.channel ?? "sms") !== "sms" || !message.to || message.provider === "quo" || message.provider === "highlevel") continue;
    if (await conversationAt(ctx, companyId, message.to)) continue;
    await ensureConversation(ctx, companyId, message.to, { provider: "native", sender: own });
    pinned += 1;
  }
  return pinned;
}
