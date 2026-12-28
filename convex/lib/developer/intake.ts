/**
 * What the API does with a submission: the same intake the app's own forms use, acting as the integration.
 *
 *  - An inquiry is filed by Sales' own fileInquiry (convex/lib/sales/intake.ts): the same matching, duplicate
 *    handling, review of possible duplicates, task and agent run. A paused Sales agent holds its run, as it
 *    does for a form; the API never starts, skips or commands agent work.
 *  - An application is filed the way a person adds one by hand (convex/applications.ts), then routed by
 *    Recruiter's own routeApplication: approvals, pauses, sending hours and contact checks all apply. Nothing
 *    here can offer, reject or hire.
 *  - Consent is recorded only from evidence the person gave on the integration's form (contract.ts consentOf),
 *    as a web form permission naming this connection, and only for the exact address they gave. It never
 *    replaces an earlier withdrawal or an opt-out, and never covers marketing. Contact details alone grant
 *    nothing.
 *  - A test key's submission is checked exactly like a live one and stored as a labelled test record only:
 *    no customer, applicant, opportunity, message, consent, task or agent run is ever made from it.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { activeSuppressions, currentPermission, setPermission } from "../compliance/permissions";
import { normalAddress } from "../compliance/recipients";
import type { Category, Channel, Recipient } from "../compliance/schema";
import { noteFirstGenuineApplicant } from "../acquisition/applicants";
import { recordEvent, type Actor } from "../events";
import { grantApplicationEmail } from "../recruiter/consent";
import { isActive } from "../recruiter/applications";
import { routeApplication } from "../recruiter/invitations";
import { normalizePhone } from "../recruiter/mail";
import type { Fact } from "../sales/agentSchema";
import { fileInquiry } from "../sales/intake";
import { enqueueRun } from "../sales/runs";
import type { Authorized } from "./access";
import type { ApplicationInput, ConsentInput, InquiryInput } from "./contract";
import { publicId } from "./keys";
import { eventData, openRoles, recordView } from "./records";
import { emitEvent } from "./webhooks";

export function integrationActor(auth: Authorized): Actor {
  return { kind: "integration", connectionId: auth.connection._id, apiKeyId: auth.key._id };
}

export type ConsentResult = { channel: Channel; recorded: boolean };

/**
 * Records what the person agreed to on the integration's form, for the address they gave. An earlier choice
 * the company holds (a withdrawal, an opt-out) always stands, and the answer says only that nothing was recorded.
 */
async function recordConsent(ctx: MutationCtx, auth: Authorized, input: { recipient: Recipient; category: Category; address: Record<Channel, string | null>; given: Partial<Record<Channel, string>>; consent: ConsentInput[]; requestId: string }): Promise<ConsentResult[]> {
  const out: ConsentResult[] = [];
  for (const entry of input.consent) {
    const onRecord = input.address[entry.channel];
    const given = normalAddress(entry.channel, input.given[entry.channel]);
    // Only for the exact address the person typed: a match by name and phone never carries an email permission.
    if (!onRecord || !given || onRecord !== given) {
      out.push({ channel: entry.channel, recorded: false });
      continue;
    }
    const existing = await currentPermission(ctx, auth.company._id, input.recipient, entry.channel, input.category);
    const suppressed = (await activeSuppressions(ctx, auth.company._id, entry.channel, onRecord)).length > 0;
    // Ended by a changed number, not by them: what they agree to now counts for the new one.
    if ((existing?.status === "withdrawn" && !existing.numberChanged) || suppressed) {
      out.push({ channel: entry.channel, recorded: false });
      continue;
    }
    if (existing?.status === "granted" && existing.source !== "import") {
      out.push({ channel: entry.channel, recorded: true });
      continue;
    }
    const when = new Date(entry.captured_at).toISOString();
    await setPermission(ctx, {
      companyId: auth.company._id,
      recipient: input.recipient,
      channel: entry.channel,
      category: input.category,
      status: "granted",
      source: "web_form",
      disclosureText: entry.disclosure_text,
      evidence: `Agreed on ${entry.page_url.slice(0, 160)} at ${when}. Sent by ${auth.connection.name.slice(0, 60)} through the Selestial API (${input.requestId}).`.slice(0, 300),
      recordedBy: { kind: "recipient" },
      at: Math.min(entry.captured_at, Date.now()),
      actor: integrationActor(auth),
    });
    out.push({ channel: entry.channel, recorded: true });
  }
  return out;
}

async function newRecord(ctx: MutationCtx, auth: Authorized, input: { type: "inquiry" | "application"; externalId?: string; opportunityId?: Id<"salesOpportunities">; applicationId?: Id<"applications">; roleId?: string; now: number }): Promise<Doc<"apiRecords">> {
  const recordId = await ctx.db.insert("apiRecords", {
    companyId: auth.company._id,
    connectionId: auth.connection._id,
    mode: auth.mode,
    type: input.type,
    publicId: publicId(input.type === "inquiry" ? "inq" : "app"),
    ...(input.externalId ? { externalId: input.externalId } : {}),
    ...(input.opportunityId ? { opportunityId: input.opportunityId } : {}),
    ...(input.applicationId ? { applicationId: input.applicationId } : {}),
    ...(input.roleId ? { roleId: input.roleId } : {}),
    status: "received",
    statusAt: input.now,
    changedAt: input.now,
    // A test record never changes status: nothing works on it.
    open: auth.mode === "live",
    createdAt: input.now,
  });
  return (await ctx.db.get(recordId))!;
}

/** The record this connection already sent under the same external_id, in the same mode. */
export async function recordByExternalId(ctx: MutationCtx, auth: Authorized, type: "inquiry" | "application", externalId: string | undefined): Promise<Doc<"apiRecords"> | null> {
  if (!externalId) return null;
  return ctx.db
    .query("apiRecords")
    .withIndex("by_connection_type_external", (q) => q.eq("connectionId", auth.connection._id).eq("mode", auth.mode).eq("type", type).eq("externalId", externalId))
    .first();
}

export type Submitted = { record: Doc<"apiRecords">; body: Record<string, unknown> };

export async function submitInquiry(ctx: MutationCtx, auth: Authorized, input: InquiryInput, meta: { requestId: string; idempotencyKey: string; now: number }): Promise<Submitted> {
  const { now } = meta;
  if (auth.mode === "test") {
    const record = await newRecord(ctx, auth, { type: "inquiry", externalId: input.external_id, now });
    await emitEvent(ctx, record, "inquiry.created", eventData(record, "received", null));
    // A test key never records consent: each entry is checked, then answered as not recorded.
    return { record, body: { ...recordView(record, "received"), duplicate: false, consent: (input.consent ?? []).map((entry) => ({ channel: entry.channel, recorded: false })) } };
  }
  const actor = integrationActor(auth);
  const source = { kind: "form" as const, ref: `api:${auth.connection._id}` };
  const facts: Fact[] = [];
  if (input.postal_code) facts.push({ key: "postalCode", value: input.postal_code, source, status: "stated", at: now });
  if (input.details?.bedrooms !== undefined) facts.push({ key: "bedrooms", value: input.details.bedrooms, source, status: "stated", at: now });
  if (input.details?.bathrooms !== undefined) facts.push({ key: "bathrooms", value: input.details.bathrooms, source, status: "stated", at: now });
  // An external_id names the same inquiry for good. Without one, a retry is answered from the stored response for
  // 24 hours (the Idempotency-Key's window), so each request otherwise files its own: a key reused later, for
  // another person, never folds their inquiry into an earlier one.
  const dedupeKey = `api:${auth.connection._id}:${input.external_id ? `ext:${input.external_id}` : `req:${meta.requestId}`}`.slice(0, 300);
  const { opportunity, created } = await fileInquiry(ctx, auth.company, {
    contact: input.contact,
    kind: input.service_type,
    source: { kind: "api", ...(input.external_id ? { externalId: input.external_id } : {}), ...(input.attribution ?? {}) },
    inquiry: input.message,
    receivedAt: now,
    // The way the person can be reached that they gave; email first, as a web form's reply goes.
    channel: input.contact.email ? "email" : "sms",
    facts,
    ...(input.timing ? { timing: input.timing } : {}),
    dedupeKey,
    actor,
  });
  const customer = await ctx.db.get(opportunity.customerId!);
  const consent = input.consent?.length && customer
    ? await recordConsent(ctx, auth, {
        recipient: { kind: "customer", id: customer._id },
        category: "operational",
        address: { email: normalAddress("email", customer.email), sms: normalAddress("sms", customer.phone) },
        given: { email: input.contact.email, sms: input.contact.phone },
        consent: input.consent,
        requestId: meta.requestId,
      })
    : [];
  // As the app's own inquiry form does: Sales starts unless a person must first say who this is.
  if (created && opportunity.agent.match !== "needs_review") await enqueueRun(ctx, opportunity, { trigger: "inquiry", key: `inquiry:${opportunity._id}` });
  const existing = created
    ? null
    : await ctx.db
        .query("apiRecords")
        .withIndex("by_opportunity", (q) => q.eq("opportunityId", opportunity._id))
        .first();
  const record = existing ?? (await newRecord(ctx, auth, { type: "inquiry", externalId: input.external_id, opportunityId: opportunity._id, now }));
  if (!existing) await emitEvent(ctx, record, "inquiry.created", eventData(record, record.status, null));
  return { record, body: { ...recordView(record, record.status), duplicate: Boolean(existing), consent } };
}

export type ApplicationRefusal = { refused: "role_not_open" | "duplicate_application" };

export async function submitApplication(ctx: MutationCtx, auth: Authorized, input: ApplicationInput, meta: { requestId: string; now: number }): Promise<Submitted | ApplicationRefusal> {
  const { now } = meta;
  const role = (await openRoles(ctx, auth.company._id)).find((row) => row.id === input.role_id);
  if (!role) return { refused: "role_not_open" };
  const need = role.need;
  if (auth.mode === "test") {
    const record = await newRecord(ctx, auth, { type: "application", externalId: input.external_id, roleId: role.id, now });
    await emitEvent(ctx, record, "application.received", eventData(record, "received", null));
    return { record, body: { ...recordView(record, "received"), duplicate: false, consent: (input.consent ?? []).map((entry) => ({ channel: entry.channel, recorded: false })) } };
  }
  const actor = integrationActor(auth);
  const address = input.applicant.email;
  const phone = normalizePhone(input.applicant.phone) ?? undefined;
  let applicant = await ctx.db
    .query("applicants")
    .withIndex("by_company_email", (q) => q.eq("companyId", auth.company._id).eq("email", address))
    .first();
  if (applicant) {
    const theirs = await ctx.db
      .query("applications")
      .withIndex("by_company_applicant", (q) => q.eq("companyId", auth.company._id).eq("applicantId", applicant!._id))
      .take(50);
    // The same person applying again for a role they are still in the running for is one application.
    if (theirs.some((other) => other.needId === need._id && isActive(other))) return { refused: "duplicate_application" };
  } else {
    const applicantId = await ctx.db.insert("applicants", { companyId: auth.company._id, name: input.applicant.name, email: address, ...(phone ? { phone } : {}), createdAt: now });
    applicant = (await ctx.db.get(applicantId))!;
  }
  const where = `sent by ${auth.connection.name.slice(0, 60)} through the Selestial API`;
  const applicationId = await ctx.db.insert("applications", {
    companyId: auth.company._id,
    applicantId: applicant._id,
    needId: need._id,
    roleSeen: need.title,
    source: "api",
    ...(input.external_id ? { sourceApplicationId: input.external_id } : {}),
    appliedAt: now,
    stage: "received",
    contact: { status: "direct", address, evidence: [{ address, kind: "direct", where }] },
    facts: [{ field: "name", value: input.applicant.name, from: "form" as const, where }, ...(phone ? [{ field: "phone", value: phone, from: "form" as const, where }] : [])],
    followUpsSent: 0,
    createdAt: now,
  });
  // Applying lets the company email the applicant about this application (the rule every intake path follows).
  await grantApplicationEmail(ctx, (await ctx.db.get(applicationId))!, need.title, actor);
  const consent = input.consent?.length
    ? await recordConsent(ctx, auth, { recipient: { kind: "applicant", id: applicant._id }, category: "recruiting", address: { email: normalAddress("email", applicant.email), sms: normalAddress("sms", applicant.phone) }, given: { email: address, sms: input.applicant.phone }, consent: input.consent, requestId: meta.requestId })
    : [];
  // As the application form does: Recruiter texts only an applicant whose permission is on their record, for
  // the number they gave. Set only when the permission was recorded, never past a withdrawal.
  const text = input.consent?.find((entry) => entry.channel === "sms");
  if (text && phone && applicant.phone === phone && consent.some((entry) => entry.channel === "sms" && entry.recorded)) {
    await ctx.db.patch(applicant._id, { smsConsent: { at: Math.min(text.captured_at, now), wording: text.disclosure_text.slice(0, 1000), phone } });
  }
  await recordEvent(ctx, { companyId: auth.company._id, type: "application.received", actor, subject: { table: "applications", id: applicationId }, data: { source: "api", contact: "direct", matchedRole: true } });
  await noteFirstGenuineApplicant(ctx, applicationId);
  const record = await newRecord(ctx, auth, { type: "application", externalId: input.external_id, applicationId, roleId: role.id, now });
  await emitEvent(ctx, record, "application.received", eventData(record, "received", null));
  // Recruiter's own next step: approvals, pauses, sending hours and contact checks decide what happens.
  await routeApplication(ctx, applicationId);
  return { record, body: { ...recordView(record, "received"), duplicate: false, consent } };
}
