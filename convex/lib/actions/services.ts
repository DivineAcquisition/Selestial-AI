/**
 * Services and Booking Forms publishing, as shared actions (lib/actions/contract.ts; docs/chat/configuration-actions.md, Phase 4).
 *
 * Publishing stays a person's act. Company Chat prepares the exact preview: what changes, the prices before and after,
 * what publishing does to booked visits, proposals and booking forms, and the public address. Nothing is published until
 * the Owner presses Approve on that preview in chat or in a plan. Each action calls the same function the workspace's own
 * Review & publish calls (services.ts publishServiceDraft, approveServiceChange; bookingExperiences.ts publishDefinition),
 * so every check those make still applies, and the publish is checked again at that moment against what was shown.
 *
 * Sales is offered the service actions (the Owner's decision of December 11, 2026), only when a person asks in Sales
 * chat, as that person: nothing here runs without approval of its exact preview, in chat, in a plan or on an agent's
 * approval card. Sales publishes booking forms with its own publish_booking_form (agents/tools/salesBooking.ts).
 * Managers keep drafting and submitting; the Owner approves what a Manager submitted, from the change's exact hash.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { publicUrl, publishDefinition } from "../../bookingExperiences";
import { approveServiceChange, publishServiceDraft } from "../../services";
import { blockersOf, catalogOf, readiness } from "../booking/readiness";
import { bookingSettingsOf, paymentFor } from "../booking/settings";
import { stableHash } from "../chat/fields";
import { priceSummary } from "../services/engine";
import { canonical, describeChanges, draftOf, priceComparison, publishedSpec, submissionProblems } from "../services/store";
import { formatCents } from "../services/words";
import { bookingForms, impactLines } from "../services/workflow";
import { asMemberAccess, defineAction, errorWords, type ActionCtx, type AppAction, type Effects } from "./contract";

const MutationAccess = asMemberAccess;

const serviceLink = (serviceId: Id<"services">) => ({ href: `/app/services/${serviceId}`, label: "Open in Services" });
const changeLink = (changeId: Id<"serviceChanges">) => ({ href: `/app/services/changes/${changeId}`, label: "Open the change" });
const bookingLink = (id: Id<"bookingExperiences">, name: string) => ({ href: `/app/agents/sales/booking-forms/${id}`, label: `Open ${name}` });

/** The service a model named: its id, its key or its exact name, in this company only. */
export async function findService(ctx: Pick<ActionCtx, "db" | "company">, ref: unknown): Promise<Doc<"services"> | null> {
  const text = String(ref ?? "").trim();
  if (!text) return null;
  const id = ctx.db.normalizeId("services", text);
  if (id) {
    const row = await ctx.db.get(id);
    return row && row.companyId === ctx.company._id ? row : null;
  }
  const byKey = await ctx.db
    .query("services")
    .withIndex("by_company_key", (q) => q.eq("companyId", ctx.company._id).eq("key", text))
    .first();
  if (byKey) return byKey;
  for (const status of ["active", "draft", "archived"] as const) {
    const rows = await ctx.db
      .query("services")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id).eq("status", status))
      .take(200);
    const match = rows.find((row) => row.name.trim().toLowerCase() === text.toLowerCase());
    if (match) return match;
  }
  return null;
}

async function findExperience(ctx: Pick<ActionCtx, "db" | "company">, ref: unknown): Promise<Doc<"bookingExperiences"> | null> {
  const text = String(ref ?? "").trim();
  if (!text) return null;
  const id = ctx.db.normalizeId("bookingExperiences", text);
  if (id) {
    const row = await ctx.db.get(id);
    return row && row.companyId === ctx.company._id ? row : null;
  }
  const wanted = text.toLowerCase();
  const rows = await ctx.db
    .query("bookingExperiences")
    .withIndex("by_company_updated", (q) => q.eq("companyId", ctx.company._id))
    .take(100);
  return rows.find((row) => row.name.toLowerCase() === wanted || row.slug === wanted) ?? null;
}

async function findChange(ctx: Pick<ActionCtx, "db" | "company">, ref: unknown): Promise<Doc<"serviceChanges"> | null> {
  const id = ctx.db.normalizeId("serviceChanges", String(ref ?? "").trim());
  if (!id) return null;
  const row = await ctx.db.get(id);
  return row && row.companyId === ctx.company._id ? row : null;
}

const money = (cents: number | null, note: string | null) => (cents === null ? (note ?? "no price") : formatCents(cents));

const LIVE_SERVICE_EFFECTS = (affects: string[]): Effects => ({
  becomesPublic: true,
  sendsMessages: false,
  spendsMoney: false,
  affects,
  irreversible: [],
});

// ── Publish a service's draft ────────────────────────────────────────────────────────────────────────

const SERVICE_REF = { type: "string", max: 120, description: "The service: its id from list_services, its key, or its exact name." } as const;

async function servicePreview(ctx: ActionCtx, input: Record<string, unknown>) {
  const service = await findService(ctx, input.service);
  if (!service) return { ok: false as const, why: "No service by that name or id. Use list_services." };
  if (service.status === "archived") return { ok: false as const, why: `${service.name} is archived. Restore it in Services before publishing.` };
  const draft = await draftOf(ctx, ctx.company._id, service._id);
  if (!draft) return { ok: false as const, why: `${service.name} has no draft to publish. Edit it first (edit_service_draft opens a draft).` };
  const blockers = submissionProblems(draft.spec);
  if (blockers.length) return { ok: false as const, why: `${draft.spec.name} can't be published yet: ${blockers.slice(0, 3).join(" ")}${blockers.length > 3 ? ` (and ${blockers.length - 3} more)` : ""}` };
  const live = await publishedSpec(ctx, service);
  if (live && canonical(live.spec) === canonical(draft.spec)) return { ok: false as const, why: `The draft of ${service.name} is the same as the live version. There is nothing to publish.` };
  const reason = String(input.reason ?? "").trim();
  if (!reason) return { ok: false as const, why: "Say why this change is being made: it is kept with the version." };
  const access = MutationAccess(ctx);
  const impact = await impactLines(access, { service, liveName: live?.spec.name ?? null, spec: draft.spec, version: null });
  const prices = priceComparison(live?.spec ?? null, draft.spec).map((row) => `${row.label}: ${row.before === null ? "—" : formatCents(row.before)} → ${money(row.after, row.note)}`);
  const forms = await bookingForms(ctx, ctx.company._id, service.key);
  const changes = describeChanges(live?.spec ?? null, draft.spec);
  return { ok: true as const, service, draft, live, reason, impact, prices, forms, changes };
}

export const PUBLISH_SERVICE = defineAction({
  id: "services.publish_draft",
  tool: "publish_service",
  domain: "services",
  label: "Publishing the service",
  description:
    "Publish a service's draft so new quotes and visits use it: the Owner approves the exact preview (what changes, prices before and after, what happens to booked visits and booking forms) before anything goes live. Only the Owner; Managers use submit_service_for_review instead. It refuses a draft that still has illustrative template amounts or is the same as the live version. It never publishes a booking form.",
  input: {
    type: "object",
    properties: {
      service: SERVICE_REF,
      reason: { type: "string", max: 1000, description: "Why the change is being made, in the person's words." },
      customersToBeTold: { type: "boolean", optional: true, description: "The person said customers should be told about this change. Selestial does not message them; it is noted on the change." },
      customerNote: { type: "string", optional: true, max: 500 },
      agreementsToReview: { type: "boolean", optional: true, description: "The person said agreements should be reviewed for this change." },
      agreementNote: { type: "string", optional: true, max: 500 },
    },
  },
  minimumRole: "owner",
  entitlement: null,
  fullPlan: true,
  agents: ["sales"],
  catalogAction: "sales.configure",
  companyChat: true,
  connections: [],
  risk: "live",
  approval: "exact_preview",
  idempotency: "request_and_input",
  reversal: "Roll back to the previous version in Services: it becomes a new version, and visits booked meanwhile keep their price.",
  scope: (input) => `service:${String(input.service ?? "").trim().toLowerCase()}`,
  revision: async (ctx, input) => {
    const service = await findService(ctx, input.service);
    if (!service) return null;
    const draft = await draftOf(ctx, ctx.company._id, service._id);
    return stableHash({ latest: service.latestVersion, live: service.publishedVersion ?? null, draft: draft?.revision ?? null, status: service.status });
  },
  preview: async (ctx, input) => {
    const shown = await servicePreview(ctx, input);
    if (!shown.ok) return shown;
    const { service, draft, live, reason, impact, prices, forms, changes } = shown;
    const tell = input.customersToBeTold === true;
    const review = input.agreementsToReview === true;
    const lines = [
      `${live ? `Version ${live.version} is live now.` : "Nothing is live for this service yet."} This draft becomes the new live version.`,
      ...changes.slice(0, 8),
      ...prices.slice(0, 8),
      `Price: ${priceSummary(draft.spec)}`,
      // A first version is read whole: nothing about it has been seen by customers or crews yet.
      ...(live ? [] : [...(draft.spec.summary ? [`Customers read: ${draft.spec.summary}`] : []), `Includes: ${draft.spec.included.map((item) => item.label).join("; ") || "nothing listed yet"}.`, ...(draft.spec.excluded.length ? [`Not included: ${draft.spec.excluded.join("; ")}.`] : [])]),
      ...impact,
      `Reason: ${reason}`,
      ...(tell ? [`Customers should be told: ${String(input.customerNote ?? "").trim() || "(no note)"}. Selestial doesn't message them for this.`] : []),
      ...(review ? [`Agreements to review: ${String(input.agreementNote ?? "").trim() || "(no note)"}.`] : []),
    ];
    return {
      ok: true,
      preview: {
        summary: `Publish ${draft.spec.name}${live ? ` (replaces version ${live.version})` : ""}`,
        lines,
        effects: LIVE_SERVICE_EFFECTS([`New quotes and new visits for ${draft.spec.name}`, ...forms.filter((form) => form.live).map((form) => `Booking form "${form.name}"`)]),
        bindsTo: stableHash({ service: service._id, draft: draft.revision, live: service.publishedVersion ?? null, latest: service.latestVersion, reason, tell, review, customerNote: input.customerNote ?? "", agreementNote: input.agreementNote ?? "" }),
      },
    };
  },
  execute: async (ctx, input) => {
    const service = await findService(ctx, input.service);
    if (!service) return { ok: false, why: "No service by that name or id." };
    const draft = await draftOf(ctx, ctx.company._id, service._id);
    if (!draft) return { ok: false, why: `${service.name} has no draft to publish.` };
    try {
      const result = await publishServiceDraft(MutationAccess(ctx), {
        serviceId: service._id,
        expectedRevision: draft.revision,
        reason: String(input.reason ?? ""),
        customerNotice: { required: input.customersToBeTold === true, note: String(input.customerNote ?? "") },
        contractReview: { required: input.agreementsToReview === true, note: String(input.agreementNote ?? "") },
        via: "chat",
      });
      if (result.state === "nothing") return { ok: false, why: `${service.name} has no draft to publish.` };
      return {
        ok: true,
        summary: result.state === "scheduled" ? `Scheduled version ${result.version} of ${service.name}` : `Published version ${result.version} of ${service.name}`,
        data: { serviceId: service._id, version: result.version, state: result.state, changeId: result.changeId ?? null },
        link: serviceLink(service._id),
      };
    } catch (error) {
      return { ok: false, why: errorWords(error, "It could not be published.") };
    }
  },
  verify: async (ctx, _input, result) => {
    const service = await ctx.db.get(result.data.serviceId as Id<"services">);
    if (!service) return { ok: false, detail: "The service is gone." };
    if (result.data.state === "scheduled") {
      const change = result.data.changeId ? await ctx.db.get(result.data.changeId as Id<"serviceChanges">) : null;
      return change?.state === "scheduled" ? { ok: true, detail: `Version ${String(result.data.version)} is scheduled.` } : { ok: false, detail: "The change isn't scheduled." };
    }
    return service.publishedVersion === result.data.version ? { ok: true, detail: `Version ${String(result.data.version)} is live.` } : { ok: false, detail: `Version ${String(service.publishedVersion ?? "none")} is live, not ${String(result.data.version)}.` };
  },
});

// ── Approve a change a Manager submitted ─────────────────────────────────────────────────────────────

export const APPROVE_SERVICE_CHANGE = defineAction({
  id: "services.approve_change",
  tool: "approve_service_change",
  domain: "services",
  label: "Approving the service change",
  description:
    "Approve a service change someone submitted for review, and publish it (or schedule it for its start date). The Owner approves the exact version shown; if the draft or the live version moved since it was submitted, it is returned instead. Use list_service_changes for the ids. Only the Owner.",
  input: {
    type: "object",
    properties: {
      change: { type: "string", max: 64, description: "The change's id, from list_service_changes." },
      note: { type: "string", optional: true, max: 500, description: "The Owner's note on the approval." },
    },
  },
  minimumRole: "owner",
  entitlement: null,
  fullPlan: true,
  agents: ["sales"],
  catalogAction: "sales.configure",
  companyChat: true,
  connections: [],
  risk: "live",
  approval: "exact_preview",
  idempotency: "request_and_input",
  reversal: "Roll back to the previous version in Services: it becomes a new version, and visits booked meanwhile keep their price.",
  scope: (input) => `change:${String(input.change ?? "").trim()}`,
  revision: async (ctx, input) => {
    const change = await findChange(ctx, input.change);
    return change ? stableHash({ hash: change.hash, state: change.state }) : null;
  },
  preview: async (ctx, input) => {
    const change = await findChange(ctx, input.change);
    if (!change) return { ok: false, why: "No service change with that id. Use list_service_changes." };
    if (change.state !== "in_review") return { ok: false, why: change.state === "approved" || change.state === "scheduled" ? "This change is already approved." : `This change is ${change.state.replace("_", " ")}, not waiting for review.` };
    const service = (await ctx.db.get(change.serviceId))!;
    if (change.kind !== "property_price" && service.publishedVersion !== change.fromVersion) return { ok: false, why: "The live version changed after this was submitted. It needs to be submitted again from the draft." };
    if (change.kind === "publish" && change.draftRevision !== undefined) {
      const draft = await draftOf(ctx, ctx.company._id, change.serviceId);
      if (draft && draft.revision !== change.draftRevision) return { ok: false, why: "The draft was edited after this was submitted. It needs to be submitted again." };
    }
    const after = change.versionId ? await ctx.db.get(change.versionId) : null;
    const before = change.fromVersion !== undefined ? await publishedSpec(ctx, service) : null;
    const changes = after ? describeChanges(before?.spec ?? null, after.spec) : [];
    const prices = after ? priceComparison(before?.spec ?? null, after.spec).map((row) => `${row.label}: ${row.before === null ? "—" : formatCents(row.before)} → ${money(row.after, row.note)}`) : [];
    const concerns = change.agentNotes.filter((note) => note.status === "concern").map((note) => `Concern: ${note.title}. ${note.detail}`);
    return {
      ok: true,
      preview: {
        summary: `Approve and publish: ${change.title}${change.version !== undefined ? ` (version ${change.version})` : ""}`,
        lines: [`Reason: ${change.reason}`, ...changes.slice(0, 8), ...prices.slice(0, 8), ...change.impact.slice(0, 8), ...concerns.slice(0, 4), ...(change.effectiveAt ? [`It goes live on its start date, ${new Date(change.effectiveAt).toISOString().slice(0, 10)}.`] : [])],
        effects: LIVE_SERVICE_EFFECTS([`New quotes and new visits for ${service.name}`]),
        bindsTo: stableHash({ change: change._id, hash: change.hash, live: service.publishedVersion ?? null, note: input.note ?? "" }),
      },
    };
  },
  execute: async (ctx, input) => {
    const change = await findChange(ctx, input.change);
    if (!change) return { ok: false, why: "No service change with that id." };
    try {
      const result = await approveServiceChange(MutationAccess(ctx), { changeId: change._id, hash: change.hash, ...(input.note ? { note: String(input.note) } : {}), publish: true });
      return { ok: true, summary: `${result.state === "scheduled" ? "Approved and scheduled" : "Approved and published"}: ${change.title}`, data: { changeId: change._id, serviceId: change.serviceId, version: change.version ?? null, state: result.state }, link: changeLink(change._id) };
    } catch (error) {
      return { ok: false, why: errorWords(error, "It could not be approved.") };
    }
  },
  verify: async (ctx, _input, result) => {
    const change = await ctx.db.get(result.data.changeId as Id<"serviceChanges">);
    if (!change) return { ok: false, detail: "The change is gone." };
    return change.state === result.data.state ? { ok: true, detail: `The change is ${change.state}.` } : { ok: false, detail: `The change is ${change.state}, not ${String(result.data.state)}.` };
  },
});

export const LIST_SERVICE_CHANGES = defineAction({
  id: "services.list_changes",
  tool: "list_service_changes",
  domain: "services",
  label: "Reading the changes waiting for review",
  description: "The service changes waiting for review, approved or scheduled: their ids, titles, who submitted them, and concerns. Read only.",
  input: { type: "object", properties: {} },
  minimumRole: "manager",
  entitlement: null,
  agents: ["sales"],
  companyChat: true,
  connections: [],
  risk: "read",
  approval: "none",
  idempotency: "request_and_input",
  reversal: "Nothing to undo: it only reads.",
  execute: async (ctx) => {
    const out = [];
    for (const state of ["in_review", "approved", "scheduled"] as const) {
      const rows = await ctx.db
        .query("serviceChanges")
        .withIndex("by_company_state", (q) => q.eq("companyId", ctx.company._id).eq("state", state))
        .take(50);
      for (const row of rows) {
        const service = await ctx.db.get(row.serviceId);
        out.push({ id: row._id, service: service?.name ?? "A service", kind: row.kind, state: row.state, title: row.title, version: row.version ?? null, reason: row.reason, submittedAt: new Date(row.submittedAt).toISOString(), concerns: row.agentNotes.filter((note) => note.status === "concern").length });
      }
    }
    return { ok: true, summary: out.length ? `${out.length} change${out.length === 1 ? "" : "s"} open` : "No service change is waiting", data: { changes: out } };
  },
});

// ── Publish a booking form ──────────────────────────────────────────────────────────────────────────

async function bookingPreview(ctx: ActionCtx, input: Record<string, unknown>) {
  const experience = await findExperience(ctx, input.experience);
  if (!experience) return { ok: false as const, why: "No booking form by that name or id. Use list_booking_experiences." };
  if (experience.status === "archived") return { ok: false as const, why: "This booking form is archived. Restore it in Booking Forms before publishing." };
  const settings = await bookingSettingsOf(ctx, ctx.company);
  const catalog = await catalogOf(ctx, ctx.company._id);
  const items = await readiness(ctx, ctx.company, experience.draft, settings, catalog);
  const blockers = blockersOf(items);
  if (blockers.length) return { ok: false as const, why: `${experience.name} can't be published yet: ${blockers.slice(0, 3).map((item) => item.message).join(" ")}${blockers.length > 3 ? ` (and ${blockers.length - 3} more)` : ""}` };
  if (experience.status === "published" && !experience.draftDiffers) {
    const live = experience.publishedVersion;
    if (live !== undefined) {
      const row = await ctx.db
        .query("bookingExperienceVersions")
        .withIndex("by_company_experience_version", (q) => q.eq("companyId", ctx.company._id).eq("experienceId", experience._id).eq("version", live))
        .unique();
      if (row && canonical(row.definition) === canonical(experience.draft)) return { ok: false as const, why: `${experience.name} is already live as it is drafted. There is nothing to publish.` };
    }
  }
  const def = experience.draft;
  const policy = paymentFor(def.behavior, settings);
  const agreement = settings.agreements.find((a) => a.id === def.behavior.agreementId) ?? null;
  const offered = def.services.offered.filter((o) => !o.hidden).map((o) => catalog.get(o.serviceKey)?.spec.name ?? o.displayName ?? o.serviceKey);
  const url = publicUrl(settings.handle, experience.slug);
  const warnings = items.filter((item) => item.severity === "warning").map((item) => `Warning: ${item.message}`);
  // A service that asks for something else than the form is part of what is being approved.
  const ownPayment = def.behavior.mode !== "instant" ? [] : def.services.offered.filter((o) => !o.hidden && o.paymentPolicyId !== undefined).map((o) => `${catalog.get(o.serviceKey)?.spec.name ?? o.serviceKey}: ${settings.paymentPolicies.find((p) => p.id === o.paymentPolicyId)?.label ?? "nothing is charged online"}`);
  return { ok: true as const, experience, policy, agreement, offered, ownPayment, url, warnings };
}

export const PUBLISH_BOOKING = defineAction({
  id: "booking.publish",
  tool: "publish_booking_experience",
  domain: "booking",
  label: "Publishing the booking form",
  description:
    "Publish a booking form's draft so customers can book on its public page: the Owner approves the exact preview (services offered, instant or request, payment and agreement from the booking rules, the public address) first. Only the Owner. It refuses a form the publish checklist blocks; say what blocks it. Prices come from Services and are never set here.",
  input: {
    type: "object",
    properties: {
      experience: { type: "string", max: 120, description: "The booking form's name or id, from list_booking_experiences." },
      note: { type: "string", optional: true, max: 300, description: "A note kept with the version." },
    },
  },
  minimumRole: "owner",
  entitlement: null,
  fullPlan: true,
  agents: [],
  companyChat: true,
  connections: [],
  risk: "live",
  approval: "exact_preview",
  idempotency: "request_and_input",
  reversal: "Roll back to an earlier version, or unpublish, in Booking Forms. Bookings, payments and signed agreements made meanwhile stay.",
  scope: (input) => `form:${String(input.experience ?? "").trim().toLowerCase()}`,
  revision: async (ctx, input) => {
    const experience = await findExperience(ctx, input.experience);
    return experience ? stableHash({ draft: experience.draftRevision, live: experience.publishedVersion ?? null, status: experience.status }) : null;
  },
  preview: async (ctx, input) => {
    const shown = await bookingPreview(ctx, input);
    if (!shown.ok) return shown;
    const { experience, policy, agreement, offered, ownPayment, url, warnings } = shown;
    const def = experience.draft;
    const lines = [
      experience.publishedVersion !== undefined && experience.status === "published" ? `Version ${experience.publishedVersion} is live now; this draft becomes the next version.` : "It isn't live yet. Publishing opens its public page.",
      `Address: ${url ?? "set the company's booking handle in the booking rules first"}`,
      `Services offered: ${offered.length ? offered.join(", ") : "none"} (prices from their live versions in Services)`,
      def.behavior.mode === "instant" ? "Customers book instantly when the price is firm." : "Customers send a request; a person confirms it.",
      `Payment: ${policy ? `${policy.label} (from the booking rules)` : "nothing is charged online"}`,
      ...(ownPayment.length ? [`Services with their own payment: ${ownPayment.join("; ")}`] : []),
      `Agreement: ${agreement ? agreement.label : "none"}`,
      "Customers already partway through keep the version they started on for its words and layout.",
      ...warnings.slice(0, 4),
    ];
    return {
      ok: true,
      preview: {
        summary: `Publish ${experience.name}`,
        lines,
        effects: { becomesPublic: true, sendsMessages: false, spendsMoney: false, affects: [`The public booking page${url ? ` ${url}` : ""}`], irreversible: [] },
        bindsTo: stableHash({ experience: experience._id, draft: experience.draftRevision, live: experience.publishedVersion ?? null, status: experience.status, url, note: input.note ?? "" }),
      },
    };
  },
  execute: async (ctx, input) => {
    const experience = await findExperience(ctx, input.experience);
    if (!experience) return { ok: false, why: "No booking form by that name or id." };
    if (experience.status === "archived") return { ok: false, why: "Restore this booking form before publishing it." };
    try {
      const { version } = await publishDefinition(MutationAccess(ctx), experience, experience.draft, input.note ? String(input.note) : undefined);
      const settings = await bookingSettingsOf(ctx, ctx.company);
      const url = publicUrl(settings.handle, experience.slug);
      return { ok: true, summary: `Published version ${version} of ${experience.name}`, data: { experienceId: experience._id, version, url }, link: bookingLink(experience._id, experience.name) };
    } catch (error) {
      return { ok: false, why: errorWords(error, "It could not be published.") };
    }
  },
  verify: async (ctx, _input, result) => {
    const experience = await ctx.db.get(result.data.experienceId as Id<"bookingExperiences">);
    if (!experience) return { ok: false, detail: "The booking form is gone." };
    return experience.status === "published" && experience.publishedVersion === result.data.version ? { ok: true, detail: `Version ${String(result.data.version)} is live.` } : { ok: false, detail: `It is ${experience.status}, version ${String(experience.publishedVersion ?? "none")}.` };
  },
});

export const SERVICE_ACTIONS: readonly AppAction[] = [PUBLISH_SERVICE, APPROVE_SERVICE_CHANGE, LIST_SERVICE_CHANGES];
export const BOOKING_ACTIONS: readonly AppAction[] = [PUBLISH_BOOKING];
