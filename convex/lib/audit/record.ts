/**
 * Writes the audit log from the one gate every member's change passes (convex/lib/builders.ts runAsMember, and support's
 * changes in companyMutation). recordEvent tells it what activity the same change recorded.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { countsAsChange, placeOf } from "./places";

/** Changes under way. Keyed by the call's own `auth`, which every copy of its ctx shares. */
type Noted = { id: Id<"events">; table: string };
const open = new WeakMap<object, Noted[]>();

/** Called by recordEvent. Does nothing for an event no person's change is behind. */
export function noteEvent(ctx: MutationCtx, id: Id<"events">, table: string): void {
  open.get(ctx.auth)?.push({ id, table });
}

const ABOUT = { customerId: "customers", cleanerId: "cleaners", jobId: "jobs", memberId: "members", invoiceId: "invoices", propertyId: "properties" } as const;

function aboutOf(args: Record<string, unknown>): Doc<"auditEntries">["record"] {
  for (const [name, table] of Object.entries(ABOUT)) if (typeof args[name] === "string") return { table, id: args[name] as string };
  return undefined;
}

type Who = { companyId: Id<"companies">; memberId?: Id<"members">; via: Doc<"auditEntries">["via"] };

/**
 * Runs a change and writes its line. A change that fails writes nothing: its transaction is undone with it. In Company
 * Chat the function running is the chat's own, so where it belongs is read from the records it touched.
 */
export async function audited<R>(ctx: MutationCtx, who: Who, args: Record<string, unknown>, run: () => R | Promise<R>): Promise<R> {
  // One inside another is one change: the outer one writes the line.
  if (open.has(ctx.auth)) return run();
  const events: Noted[] = [];
  open.set(ctx.auth, events);
  let result: R;
  try {
    result = await run();
  } finally {
    open.delete(ctx.auth);
  }
  const did = (await ctx.meta.getFunctionMetadata()).name;
  if (events.length || countsAsChange(did)) {
    const record = aboutOf(args);
    const area = who.via === "chat" ? placeOf(record?.table ?? events[0]?.table ?? "") : placeOf(did.split(":")[0]);
    await ctx.db.insert("auditEntries", { companyId: who.companyId, at: Date.now(), ...(who.memberId ? { memberId: who.memberId } : {}), via: who.via, area: area ?? "business", did, ...(events.length ? { eventIds: events.slice(0, 5).map((event) => event.id) } : {}), ...(record ? { record } : {}) });
  }
  return result;
}
