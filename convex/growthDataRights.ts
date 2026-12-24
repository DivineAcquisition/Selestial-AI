/**
 * Staff › Growth › Data rights: one person's Growth and Partner data, exported or erased at their request, found by
 * an email address or a phone number (docs/growth/00-architecture.md "Data rights", docs/partners/launch.md).
 *
 *   find         staff with Growth export: what Selestial holds for the address, earlier requests, and whether
 *                erasure must wait for a partner's money to settle. Partner details need Partners access.
 *   requests     the latest export and erasure requests, masked.
 *   startExport  Growth export (a sensitive capability: second factor in the last ten minutes). Records the export.
 *   exportPage   the export's rows, a page of one table at a time, for the staff member who started it, for an hour.
 *   erase        Destructive actions (records.destroy, second factor in the last ten minutes), with Growth export,
 *                and Partners review when the person is a partner. Typed confirmation and a reason. Refused, with
 *                nothing changed, while a partner is owed money or owes it, or a payout is on its way.
 *   step         the erasure's batches, one transaction each, chained through the scheduler.
 *
 * What is erased and what is kept is set out in lib/growth/dataRights.ts. Erasure is safe to run again: a second
 * run finds nothing (the address is gone from every record) and changes nothing; one that stopped part way is
 * resumed by running it again with the same address.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { staffMutation, staffQuery } from "./lib/builders";
import { erasePerson } from "./lib/demo/sequence/retention";
import { notAllowed, notFound, userError } from "./lib/errors";
import {
  DEFAULT_BATCH,
  ERASED,
  ERASED_REASON,
  EXPORT_PAGE,
  EXPORT_WINDOW_MS,
  KEY_WORDS,
  NOT_COVERED,
  OMITTED,
  addressesIn,
  addressesOf,
  erasePage,
  exportPage as readPage,
  exportRow,
  findPerson,
  isEmpty,
  keepSuppressed,
  keyHash,
  keyHint,
  keyOf,
  loadSubjects,
  mergeSubjects,
  needlesOf,
  partnerErasure,
  partnerOwed,
  patternsOf,
  prospectErasure,
  scrubText,
  subjectsOf,
  suppressionsOf,
  unitLabel,
  unitsOf,
  type Found,
} from "./lib/growth/dataRights";
import { audit, cancelQueued, exitEnrollments } from "./lib/growth/records";
import { capabilitiesOf } from "./lib/support/catalog";

/** An erasure that has not moved for this long is shown as stopped, to be resumed by running it again. */
const STALLED_MS = 5 * 60 * 1000;

const label = (p: Pick<Doc<"prospects">, "company" | "name" | "email" | "phone">) => p.company ?? p.name ?? p.email ?? p.phone ?? "Unnamed prospect";
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function newToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A request as staff see it in a list: masked, with who made it and how far it got. */
async function requestView(ctx: QueryCtx, row: Doc<"growthDataRights">, now: number) {
  const staff = await ctx.db.get(row.staffId);
  const units = row.kind === "erasure" ? unitsOf(row.subjects, "erasure") : [];
  return {
    id: row._id,
    kind: row.kind,
    hint: row.keyHint,
    state: row.state === "running" && now - row.updatedAt > STALLED_MS ? ("stalled" as const) : row.state,
    staffName: staff?.name ?? "Staff",
    reason: row.reason ?? null,
    found: { prospects: row.subjects.prospects.length, contacts: row.subjects.contacts.length, partners: row.subjects.partners.length },
    changed: Object.values(row.counts).reduce((sum, n) => sum + n, 0),
    counts: row.counts,
    progress: row.kind === "erasure" && row.state === "running" ? { done: Math.min(row.unit, units.length), total: units.length, current: units[row.unit] ? unitLabel(units[row.unit]) : null } : null,
    createdAt: row.createdAt,
    finishedAt: row.finishedAt ?? null,
  };
}

// ── Looking a person up ───────────────────────────────────────────────────────────────────────────

export const find = staffQuery({
  capability: "growth.export",
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const key = keyOf(args.key);
    if (!key) return { status: "invalid" as const, message: KEY_WORDS };
    const now = Date.now();
    const found = await findPerson(ctx, key);
    const can = capabilitiesOf(ctx.staff);
    const seePartners = can.has("growth.partners");
    const owed = await Promise.all(found.partners.map((p) => partnerOwed(ctx, p, now)));
    const blocked = owed.filter((reason): reason is string => reason !== null);
    const hash = await keyHash(key);
    const history = await ctx.db
      .query("growthDataRights")
      .withIndex("by_key", (q) => q.eq("keyHash", hash))
      .order("desc")
      .take(10);
    const contactOn = await Promise.all(found.contacts.map((c) => ctx.db.get(c.prospectId)));
    return {
      status: "found" as const,
      key: { kind: key.kind, value: key.value, hint: keyHint(key) },
      prospects: found.prospects.map((p) => ({ id: p._id, name: label(p), stage: p.stage, merged: p.mergedInto !== undefined, email: p.email ?? null, phone: p.phone ?? null })),
      contacts: found.contacts.map((c, i) => ({ id: c._id, name: c.name ?? null, role: c.role ?? null, prospectId: c.prospectId, on: contactOn[i] ? label(contactOn[i]) : "a removed record" })),
      partners: seePartners ? found.partners.map((p, i) => ({ id: p._id, name: p.name, status: p.status, code: p.code, blocked: owed[i] })) : [],
      hiddenPartners: seePartners ? 0 : found.partners.length,
      suppressions: (await suppressionsOf(ctx, addressesOf(key, found))).map((s) => ({ id: s._id, address: s.address, channel: s.channel, reason: s.reason, at: s.at })),
      blocked: blocked.length ? (seePartners ? blocked.join(" ") : "This person also has a partner record with money still to settle. Someone with Partners access settles it first.") : null,
      history: await Promise.all(history.map((row) => requestView(ctx, row, now))),
      can: {
        exportPartners: found.partners.length === 0 || seePartners,
        erase: can.has("records.destroy") && (found.partners.length === 0 || (seePartners && can.has("growth.partnerReview"))),
      },
      omitted: OMITTED,
      notCovered: NOT_COVERED,
    };
  },
});

export const requests = staffQuery({
  capability: "growth.export",
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db.query("growthDataRights").withIndex("by_created").order("desc").take(25);
    return Promise.all(rows.map((row) => requestView(ctx, row, now)));
  },
});

// ── Export ────────────────────────────────────────────────────────────────────────────────────────

/**
 * Records the export and fixes what it covers: the records found now. The rows are read with exportPage, a page at a
 * time, and put together into one JSON file by the browser.
 */
export const startExport = staffMutation({
  capability: "growth.export",
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const key = keyOf(args.key);
    if (!key) throw userError(KEY_WORDS);
    const found = await findPerson(ctx, key);
    const subjects = subjectsOf(found);
    const suppressions = await suppressionsOf(ctx, addressesOf(key, found));
    if (isEmpty(subjects) && !suppressions.length) throw userError("Nothing in Growth or Partners has this address or number, so there is nothing to export.");
    if (found.partners.length && !capabilitiesOf(ctx.staff).has("growth.partners")) throw userError("This person also has a partner record. Exporting it needs Partners access.", "not_allowed");
    const now = Date.now();
    const hint = keyHint(key);
    const requestId = await ctx.db.insert("growthDataRights", {
      kind: "export",
      keyKind: key.kind,
      keyHash: await keyHash(key),
      keyHint: hint,
      subjects,
      state: "completed",
      unit: 0,
      batchSize: EXPORT_PAGE,
      counts: {},
      staffId: ctx.staff._id,
      createdAt: now,
      updatedAt: now,
      finishedAt: now,
    });
    await audit(ctx, ctx.staff._id, "data_export", `Exported the Growth and Partner data held for ${hint}: ${plural(subjects.prospects.length, "prospect record")}, ${plural(subjects.contacts.length, "stakeholder contact")}, ${plural(subjects.partners.length, "partner record")}, ${plural(suppressions.length, "suppression")}.`);
    return { requestId, pages: unitsOf(subjects, "export").length + 1 };
  },
});

type Rows = Record<string, Record<string, unknown>[]>;

/**
 * One page of the export. Page 0 is the person's own records and suppressions, with what is left out and why; each
 * page after it is up to EXPORT_PAGE rows of one table for one record. `next` is null after the last.
 */
export const exportPage = staffQuery({
  capability: "growth.export",
  args: { requestId: v.id("growthDataRights"), key: v.string(), unit: v.number(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const request = await ctx.db.get(args.requestId);
    const key = keyOf(args.key);
    if (!request || request.kind !== "export" || request.staffId !== ctx.staff._id || !key || request.keyHash !== (await keyHash(key))) notFound();
    if (Date.now() - request.createdAt > EXPORT_WINDOW_MS) throw userError("This export was started more than an hour ago. Start it again.");
    if (request.subjects.partners.length && !capabilitiesOf(ctx.staff).has("growth.partners")) notAllowed();
    const found = await loadSubjects(ctx, request.subjects);
    const units = unitsOf(request.subjects, "export");
    const total = units.length + 1;
    if (args.unit === 0) {
      const tables: Rows = {
        prospects: found.prospects.map((row) => exportRow("prospects", row)),
        growthContacts: found.contacts.map((row) => exportRow("growthContacts", row)),
        partners: found.partners.map((row) => exportRow("partners", row)),
        growthSuppressions: (await suppressionsOf(ctx, addressesOf(key, found))).map((row) => exportRow("growthSuppressions", row)),
      };
      return { tables, next: units.length ? { unit: 1, cursor: null } : null, total, omitted: OMITTED, notCovered: NOT_COVERED };
    }
    const unit = units[args.unit - 1];
    if (!unit || !Number.isInteger(args.unit)) throw userError("That page of the export doesn't exist. Start it again.");
    const needles = needlesOf(key, found);
    const page = await readPage(ctx, unit, args.cursor, EXPORT_PAGE, { patterns: patternsOf(needles), addresses: addressesIn(needles) });
    const next = page.cursor !== null ? { unit: args.unit, cursor: page.cursor } : args.unit < units.length ? { unit: args.unit + 1, cursor: null } : null;
    const tables: Rows = { [page.table]: page.rows };
    return { tables, next, total, omitted: null, notCovered: null };
  },
});

// ── Erasure ───────────────────────────────────────────────────────────────────────────────────────

/** The person's own prospect record, blanked at once; its history follows in the batches. */
async function eraseProspect(ctx: MutationCtx, p: Doc<"prospects">, staffId: Id<"staff">, now: number) {
  // Nothing planned for them can still go.
  await cancelQueued(ctx, p._id, ERASED_REASON);
  await exitEnrollments(ctx, p._id, ERASED_REASON);
  for (const channel of ["email", "sms"] as const) {
    if (p.consent[channel] !== "revoked") await ctx.db.insert("growthConsentEvents", { prospectId: p._id, channel, state: "revoked", source: "staff", staffId, note: ERASED_REASON, at: now });
  }
  await ctx.db.patch(p._id, prospectErasure(p, now));
}

/** The person as a stakeholder on someone else's record: their contact row goes; their messages follow in the batches. */
async function eraseContact(ctx: MutationCtx, c: Doc<"growthContacts">, staffId: Id<"staff">, now: number) {
  const recent = await ctx.db
    .query("growthMessages")
    .withIndex("by_prospect", (q) => q.eq("prospectId", c.prospectId))
    .order("desc")
    .take(200);
  for (const m of recent) if (m.contactId === c._id && (m.status === "queued" || m.status === "draft")) await ctx.db.patch(m._id, { status: "cancelled", problem: ERASED_REASON });
  await ctx.db.insert("prospectActivities", { prospectId: c.prospectId, at: now, kind: "stakeholder", words: "A contact on this record was erased at their request", actor: { kind: "staff", staffId } });
  await ctx.db.delete(c._id);
}

function totalsOf(found: Found) {
  return `${plural(found.prospects.length, "prospect record")}, ${plural(found.contacts.length, "stakeholder contact")}, ${plural(found.partners.length, "partner record")}`;
}

/**
 * Erases one person's Growth and Partner data. In this transaction: every address they are known by is suppressed
 * (or stays suppressed), queued messages and journeys stop, and their prospect, contact and partner records are
 * blanked. Their messages, notes, tasks, activity, AI runs, imports and audit words follow in batches.
 */
export const erase = staffMutation({
  capability: "records.destroy",
  verification: "recent",
  args: { key: v.string(), confirm: v.string(), reason: v.string() },
  handler: async (ctx, args) => {
    const can = capabilitiesOf(ctx.staff);
    if (!can.has("growth.export")) notAllowed();
    const key = keyOf(args.key);
    if (!key) throw userError(KEY_WORDS);
    if (args.confirm.trim() !== "ERASE") throw userError("Type ERASE to confirm.");
    if (args.reason.trim().length < 10) throw userError("Say why: the request this answers and how the person was verified.");
    const now = Date.now();
    const found = await findPerson(ctx, key);
    if (found.partners.length && !(can.has("growth.partners") && can.has("growth.partnerReview"))) throw userError("This person also has a partner record. Erasing it needs Partners review access.", "not_allowed");
    // Money first: a partner owed money, or owing it, or with a payout on its way, is never erased half way.
    for (const partner of found.partners) {
      const owed = await partnerOwed(ctx, partner, now);
      if (owed) throw userError(owed);
    }
    const hash = await keyHash(key);
    const earlier = await ctx.db
      .query("growthDataRights")
      .withIndex("by_key", (q) => q.eq("keyHash", hash))
      .order("desc")
      .take(20);
    const running = earlier.find((row) => row.kind === "erasure" && row.state === "running") ?? null;
    const subjects = subjectsOf(found);
    // The messages, replies, research and text permission around their booked sales calls (convex/lib/demo/sequence).
    const calls = await erasePerson(ctx, key.kind === "email" ? { email: key.value } : { phone: key.value });
    if (calls) await audit(ctx, ctx.staff._id, "data_erasure_calls", `Erased the messages around ${plural(calls, "booked call")} for ${keyHint(key)}.`);
    if (isEmpty(subjects) && !running) {
      const done = earlier.find((row) => row.kind === "erasure" && row.state === "completed");
      return { status: calls ? ("calls_erased" as const) : done ? ("already_erased" as const) : ("nothing_found" as const), requestId: done?._id ?? null };
    }
    const needles = needlesOf(key, found);
    const reason = scrubText(args.reason.trim(), needles).slice(0, 500);
    const hint = keyHint(key);
    const token = newToken();
    let requestId: Id<"growthDataRights">;
    if (running) {
      requestId = running._id;
      // Found more since it started (a new text, an import): those are added and every batch runs again, which
      // changes only what is still there to change.
      const more = !isEmpty(subjects);
      await ctx.db.patch(running._id, {
        token,
        updatedAt: now,
        ...(more ? { subjects: mergeSubjects(running.subjects, subjects), scrub: [...new Set([...(running.scrub ?? []), ...needles])].slice(0, 80), unit: 0, cursor: undefined } : {}),
      });
    } else {
      requestId = await ctx.db.insert("growthDataRights", { kind: "erasure", keyKind: key.kind, keyHash: hash, keyHint: hint, subjects, state: "running", scrub: needles, unit: 0, batchSize: DEFAULT_BATCH, token, counts: {}, reason, staffId: ctx.staff._id, createdAt: now, updatedAt: now });
    }
    const suppressed = await keepSuppressed(ctx, addressesOf(key, found), now);
    for (const p of found.prospects) await eraseProspect(ctx, p, ctx.staff._id, now);
    for (const c of found.contacts) await eraseContact(ctx, c, ctx.staff._id, now);
    for (const partner of found.partners) {
      await ctx.db.patch(partner._id, partnerErasure(partner, ctx.staff._id, now));
      await ctx.db.insert("partnerAudit", { by: { kind: "staff", staffId: ctx.staff._id }, partnerId: partner._id, kind: "data_erased", reason: `Personal details erased at the person's request. Commissions, adjustments and payouts are kept. ${reason}`.slice(0, 500), refs: [requestId], at: now });
    }
    await audit(ctx, ctx.staff._id, running ? "data_erasure_resumed" : "data_erasure_started", `Erasure ${running ? "resumed" : "started"} for ${hint}: ${totalsOf(found)}; ${plural(suppressed, "address", "addresses")} newly suppressed. ${reason}`);
    await ctx.scheduler.runAfter(0, internal.growthDataRights.step, { requestId, token });
    return { status: running ? ("resumed" as const) : ("started" as const), requestId };
  },
});

/** One batch of an erasure, in one transaction with the progress it records; then the next. */
export const step = internalMutation({
  args: { requestId: v.id("growthDataRights"), token: v.string() },
  handler: async (ctx, args): Promise<"stopped" | "working" | "completed"> => {
    const row = await ctx.db.get(args.requestId);
    if (!row || row.kind !== "erasure" || row.state !== "running" || row.token !== args.token) return "stopped";
    const now = Date.now();
    const units = unitsOf(row.subjects, "erasure");
    const unit = units[row.unit];
    if (!unit) {
      // Done: the words kept to find the person in other records go with it.
      const changed = Object.values(row.counts).reduce((sum, n) => sum + n, 0);
      await ctx.db.patch(row._id, { state: "completed", scrub: undefined, token: undefined, cursor: undefined, finishedAt: now, updatedAt: now });
      await audit(ctx, row.staffId, "data_erasure_completed", `Erasure finished for ${row.keyHint}: ${plural(changed, "row")} erased or blanked. ${ERASED}`);
      return "completed";
    }
    const result = await erasePage(ctx, unit, row.cursor ?? null, row.batchSize, { now, patterns: patternsOf(row.scrub ?? []), addresses: addressesIn(row.scrub ?? []) });
    const counts = result.changed ? { ...row.counts, [unit.spec.table]: (row.counts[unit.spec.table] ?? 0) + result.changed } : row.counts;
    await ctx.db.patch(row._id, { counts, unit: result.done ? row.unit + 1 : row.unit, cursor: result.done ? undefined : (result.cursor ?? undefined), updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.growthDataRights.step, args);
    return "working";
  },
});
