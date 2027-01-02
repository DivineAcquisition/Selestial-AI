/**
 * The signing workflow's records. A request names one exact version and its hash; a provider's reports
 * move it along; nothing here believes an email was a signature. Every transition is conditional on the
 * state it starts from, so a report that arrives twice, late or out of order changes nothing it should not.
 */
import { newLinkId } from "../sales/links";
import { queueSalesMessage } from "../sales/outbox";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { userError } from "../errors";
import { recordEvent, type Actor } from "../events";
import { can, mayRead } from "./access";
import { HOSTED, signingStatus, type ProviderEvent } from "./signing";
import { isEmailAddress } from "./validators";
import { closeRenewalTasks, readiness, type Ctx, typeOf, versionRow } from "./store";
import { greetingName } from "../greeting";

const DAY = 24 * 60 * 60 * 1000;
export const DEFAULT_EXPIRY_DAYS = 14;
export const REMINDER_GAP_MS = DAY;
const OPEN: Doc<"agreementSignatureRequests">["status"][] = ["queued", "sent", "partially_signed"];
export const isOpen = (status: Doc<"agreementSignatureRequests">["status"]) => OPEN.includes(status);
const SENDABLE: Doc<"agreements">["workflow"][] = ["approved", "expired", "withdrawn", "declined", "delivery_failed"];

export async function openRequest(ctx: MutationCtx | Ctx, agreement: Doc<"agreements">) {
  const rows = await ctx.db.query("agreementSignatureRequests").withIndex("by_company_agreement", (q) => q.eq("companyId", agreement.companyId).eq("agreementId", agreement._id)).order("desc").take(20);
  return rows.find((row) => isOpen(row.status)) ?? null;
}

/** Why this agreement cannot be sent right now, or null. Used by the send action and to explain a disabled button. */
export async function sendBlockers(ctx: Ctx, agreement: Doc<"agreements">): Promise<string[]> {
  const out: string[] = [];
  const status = signingStatus();
  if (!status.configured) out.push(status.why);
  if (!can(ctx.role, "send") || !mayRead(ctx.role, agreement.access) || (agreement.access === "restricted" && ctx.role !== "owner")) out.push("Your role cannot send this document for signature.");
  if (agreement.archivedAt) out.push("This agreement is archived.");
  // A request that ended without a signature (expired, withdrawn, declined, not delivered) leaves the approved version
  // standing: it can be sent again as it is (platform review P3-018: only a text edit and a new approval unlocked it).
  if (!SENDABLE.includes(agreement.workflow)) out.push(agreement.workflow === "draft" || agreement.workflow === "needs_review" ? "It needs to be approved first." : `It is ${agreement.workflow.replace(/_/g, " ")}.`);
  if (agreement.approvedVersion !== agreement.currentVersion) out.push("The approved version is not the current version. Review the current version.");
  const current = await versionRow(ctx, agreement);
  if (agreement.approvedHash !== current.hash) out.push("The text changed after approval. Approve the current version.");
  if (current.unresolved.length) out.push(`${current.unresolved.length} item${current.unresolved.length === 1 ? " is" : "s are"} still marked TO CONFIRM.`);
  const ready = await readiness(ctx, agreement);
  if (ready.errors.length) out.push(...ready.errors);
  const signers = agreement.parties.filter((party) => party.signer);
  if (signers.length === 0) out.push("No signer is named.");
  for (const signer of signers) if (!signer.email || !isEmailAddress(signer.email)) out.push(`${signer.name || "A signer"} needs a valid email address.`);
  // A signer is known by their address (their link, their reminders, the provider's reports), so two signers on one
  // address could never both sign (platform review: the agreement stayed partly signed until it expired).
  const byAddress = new Map<string, string>();
  for (const signer of signers) {
    const email = signer.email?.trim().toLowerCase();
    if (!email) continue;
    const first = byAddress.get(email);
    if (first !== undefined) out.push(`${first} and ${signer.name || "another signer"} have the same email address. Each signer needs their own address to sign.`);
    else byAddress.set(email, signer.name || "A signer");
  }
  if (await openRequest(ctx, agreement)) out.push("A signature request is already open. Withdraw it first.");
  void typeOf;
  return out;
}

/** `actor` and `data`: who really sent it, when it goes under an approval the Owner gave ahead (lib/recruiter/match/agreement.ts). */
export async function startRequest(ctx: Ctx, agreement: Doc<"agreements">, input: { expiresInDays?: number; actor?: Actor; data?: Record<string, string | number> }): Promise<Id<"agreementSignatureRequests">> {
  const blockers = await sendBlockers(ctx, agreement);
  if (blockers.length) throw userError(blockers.join(" "));
  const days = input.expiresInDays ?? DEFAULT_EXPIRY_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > 90) throw userError("A signing request can stay open for 1 to 90 days.");
  const current = await versionRow(ctx, agreement);
  const status = signingStatus();
  const now = Date.now();
  const signers = agreement.parties
    .filter((party) => party.signer)
    .map((party, index) => ({ role: party.role, name: party.name, email: party.email!.trim().toLowerCase(), order: party.order ?? index + 1, status: "pending" as const }))
    .sort((a, b) => a.order - b.order);
  const id = await ctx.db.insert("agreementSignatureRequests", { companyId: agreement.companyId, agreementId: agreement._id, version: current.version, hash: current.hash, provider: status.provider!, status: "queued", signers, expiresAt: now + days * DAY, sentBy: ctx.member._id, createdAt: now, reminders: 0 });
  await ctx.db.patch(agreement._id, { workflow: "sent", sentVersion: current.version, updatedAt: now });
  await recordEvent(ctx, { companyId: agreement.companyId, type: "agreement.signature_requested", actor: input.actor ?? { kind: "member", memberId: ctx.member._id }, subject: { table: "agreementSignatureRequests", id }, data: { version: current.version, signers: signers.length, ...input.data } });
  return id;
}

/** The provider accepted the request and began delivery. This is not delivery to a person and not a signature. */
export async function markDispatched(ctx: MutationCtx, requestId: Id<"agreementSignatureRequests">, providerRequestId: string) {
  const request = await ctx.db.get(requestId);
  if (!request || request.status !== "queued") return false;
  await ctx.db.patch(request._id, { status: "sent", providerRequestId, sentAt: Date.now() });
  if (request.provider === HOSTED) await deliverHostedLinks(ctx, (await ctx.db.get(request._id))!);
  return true;
}

/** The company's side of an agreement its Owner approved and signed ahead. */
const signedAhead = (agreement: Pick<Doc<"agreements">, "standing">, signer: { role: string }) => agreement.standing !== undefined && signer.role === "company";

/**
 * Selestial-hosted signing: one link per signer, sent to the signer's own address. A signer the company
 * has no customer record for is still given a link; the message goes through the same sending policy.
 */
async function deliverHostedLinks(ctx: MutationCtx, request: Doc<"agreementSignatureRequests">) {
  const agreement = await ctx.db.get(request.agreementId);
  const company = await ctx.db.get(request.companyId);
  if (!agreement || !company) return;
  const links = await ctx.db.query("agreementLinks").withIndex("by_company_agreement", (q) => q.eq("companyId", request.companyId).eq("agreementId", agreement._id)).take(20);
  const customerLink = links.find((link) => link.table === "customers");
  const found = customerLink ? await ctx.db.get(customerLink.recordId as Id<"customers">) : null;
  // A signer is sent their link to their own address whether or not the company has a customer record for them
  // (platform review P3-021: with no linked customer nobody was sent anything, though the request said "sent").
  const customer = found && found.companyId === request.companyId ? found : null;
  for (const signer of request.signers) {
    const existing = (await ctx.db.query("agreementSigningLinks").withIndex("by_company_request", (q) => q.eq("companyId", request.companyId).eq("requestId", request._id)).take(20)).find((row) => row.signerEmail === signer.email);
    const linkId = existing?._id ?? (await ctx.db.insert("agreementSigningLinks", { companyId: request.companyId, requestId: request._id, agreementId: agreement._id, signerEmail: signer.email, signerName: signer.name, publicId: newLinkId(), createdAt: Date.now() }));
    // The Owner signed this ahead: there is nothing to ask them for. If that stops holding, the office is told (cleanerOnboarding.ts).
    if (signedAhead(agreement, signer)) continue;
    const message = await queueSalesMessage(ctx, {
      company,
      customer,
      purpose: "signature_request",
      channel: "email",
      to: signer.email,
      subject: `Please review and sign: ${agreement.title}`,
      body: `Hi ${greetingName(signer.name)},\n\n${company.name} has sent "${agreement.title}" for your review and signature. Read it in full and sign here:\n{sign}\n\nThis link is just for you. It expires ${new Date(request.expiresAt).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: company.timezone })}.`,
      links: [{ placeholder: "{sign}", kind: "sign", id: linkId }],
      dedupeKey: `sign:${request._id}:${signer.email}`,
      actor: { kind: "system" },
    });
    if (message.status === "not_sent") await afterSigningEmail(ctx, message, "lost", message.problem);
  }
}

/**
 * What became of a signer's own email, on Selestial-hosted signing. The email service's report moves the request along the
 * way an outside provider's does; until it did, an address that bounced left the agreement saying "sent" and nobody was
 * told. A signer who has already opened or signed isn't sent back by a later reminder that didn't arrive.
 */
export async function afterSigningEmail(ctx: MutationCtx, message: Pick<Doc<"messages">, "_id" | "purpose" | "salesLinks">, outcome: "delivered" | "lost", problem?: string) {
  if (message.purpose !== "signature_request") return;
  const linkId = message.salesLinks?.map((link) => (link.kind === "sign" ? ctx.db.normalizeId("agreementSigningLinks", link.id) : null)).find((id) => id !== null);
  const link = linkId ? await ctx.db.get(linkId) : null;
  const request = link ? await ctx.db.get(link.requestId) : null;
  if (!link || !request || request.provider !== HOSTED || !request.providerRequestId) return;
  const signer = request.signers.find((row) => row.email === link.signerEmail);
  if (!signer || (signer.status !== "pending" && signer.status !== "delivered")) return;
  await applyEvent(ctx, HOSTED, { eventId: `mail:${message._id}:${outcome}`, requestId: request.providerRequestId, type: outcome === "lost" ? "bounced" : "delivered", signerEmail: signer.email, at: Date.now(), problem });
}

/**
 * Selestial-hosted signing: a reminder is a new email with the signer's own link (platform review P3-017: the
 * hosted service's reminder did nothing, though the Owner was told reminders went).
 */
async function remindHosted(ctx: MutationCtx, request: Doc<"agreementSignatureRequests">, emails: string[], round: number) {
  const agreement = await ctx.db.get(request.agreementId);
  const company = await ctx.db.get(request.companyId);
  if (!agreement || !company) return;
  const links = await ctx.db.query("agreementLinks").withIndex("by_company_agreement", (q) => q.eq("companyId", request.companyId).eq("agreementId", agreement._id)).take(20);
  const customerLink = links.find((link) => link.table === "customers");
  const found = customerLink ? await ctx.db.get(customerLink.recordId as Id<"customers">) : null;
  const customer = found && found.companyId === request.companyId ? found : null;
  const signing = await ctx.db.query("agreementSigningLinks").withIndex("by_company_request", (q) => q.eq("companyId", request.companyId).eq("requestId", request._id)).take(20);
  for (const email of emails) {
    const signer = request.signers.find((row) => row.email === email);
    const link = signing.find((row) => row.signerEmail === email);
    if (!signer || !link || signedAhead(agreement, signer)) continue;
    await queueSalesMessage(ctx, {
      company,
      customer,
      purpose: "signature_request",
      channel: "email",
      to: signer.email,
      subject: `Reminder: please review and sign ${agreement.title}`,
      body: `Hi ${greetingName(signer.name)},\n\nA reminder from ${company.name}: "${agreement.title}" is waiting for your review and signature. Read it in full and sign here:\n{sign}\n\nThis link is just for you. It expires ${new Date(request.expiresAt).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: company.timezone })}.`,
      links: [{ placeholder: "{sign}", kind: "sign", id: link._id }],
      dedupeKey: `sign-reminder:${request._id}:${signer.email}:${round}`,
      actor: { kind: "system" },
    });
  }
}

export async function markDispatchFailed(ctx: MutationCtx, requestId: Id<"agreementSignatureRequests">, problem: string) {
  const request = await ctx.db.get(requestId);
  if (!request || request.status !== "queued") return false;
  await ctx.db.patch(request._id, { status: "failed", problem: problem.slice(0, 300) });
  const agreement = await ctx.db.get(request.agreementId);
  if (agreement && agreement.workflow === "sent") await ctx.db.patch(agreement._id, { workflow: "delivery_failed", updatedAt: Date.now() });
  await recordEvent(ctx, { companyId: request.companyId, type: "agreement.delivery_failed", actor: { kind: "system" }, subject: { table: "agreementSignatureRequests", id: request._id } });
  return true;
}

export type Applied = "applied" | "duplicate" | "unknown_request" | "ignored";

/**
 * Applies one provider report. The event id is recorded in the same transaction, so the same report
 * delivered twice (or concurrently) is applied once. A report for a request that has ended is recorded
 * and ignored.
 */
export async function applyEvent(ctx: MutationCtx, provider: string, event: ProviderEvent): Promise<{ outcome: Applied; requestId?: Id<"agreementSignatureRequests">; completed?: boolean }> {
  const seen = await ctx.db.query("agreementProviderEvents").withIndex("by_provider_event", (q) => q.eq("provider", provider).eq("eventId", event.eventId)).first();
  if (seen) return { outcome: "duplicate" };
  await ctx.db.insert("agreementProviderEvents", { provider, eventId: event.eventId, at: Date.now() });
  const request = await ctx.db.query("agreementSignatureRequests").withIndex("by_provider_request", (q) => q.eq("provider", provider).eq("providerRequestId", event.requestId)).first();
  if (!request) return { outcome: "unknown_request" };
  if (!isOpen(request.status)) return { outcome: "ignored", requestId: request._id };
  const agreement = await ctx.db.get(request.agreementId);
  if (!agreement) return { outcome: "ignored", requestId: request._id };
  const system: Actor = { kind: "system" };
  const now = event.at;
  const signers = request.signers.map((signer) => ({ ...signer }));
  const target = event.signerEmail ? signers.find((signer) => signer.email === event.signerEmail) : undefined;
  const log = (type: string, data?: Record<string, string | number | boolean>) => recordEvent(ctx, { companyId: request.companyId, type, actor: system, subject: { table: "agreementSignatureRequests", id: request._id }, data });

  switch (event.type) {
    case "delivered":
      if (target && target.status === "pending") {
        target.status = "delivered";
        target.deliveredAt = now;
      }
      break;
    case "viewed":
      // Opening it is proof it arrived, whatever an earlier report said about the email.
      if (target && (target.status === "pending" || target.status === "delivered" || target.status === "bounced")) {
        target.status = "viewed";
        target.viewedAt = now;
        target.problem = undefined;
      }
      break;
    case "signed":
      if (target && target.status !== "signed" && target.status !== "declined") {
        target.status = "signed";
        target.signedAt = now;
      }
      break;
    case "bounced":
      if (target && target.status !== "signed") {
        target.status = "bounced";
        target.problem = (event.problem ?? "The email could not be delivered.").slice(0, 200);
      }
      break;
    case "declined": {
      if (target) target.status = "declined";
      await ctx.db.patch(request._id, { signers, status: "declined" });
      if (agreement.workflow !== "signed") await ctx.db.patch(agreement._id, { workflow: "declined", updatedAt: Date.now() });
      await log("agreement.declined");
      return { outcome: "applied", requestId: request._id };
    }
    case "expired":
      await ctx.db.patch(request._id, { signers, status: "expired" });
      if (agreement.workflow !== "signed") await ctx.db.patch(agreement._id, { workflow: "expired", updatedAt: Date.now() });
      await log("agreement.signing_expired");
      return { outcome: "applied", requestId: request._id };
    case "failed":
      await ctx.db.patch(request._id, { signers, status: "failed", problem: (event.problem ?? "The signing service reported a failure.").slice(0, 300) });
      if (agreement.workflow === "sent" || agreement.workflow === "partially_signed") await ctx.db.patch(agreement._id, { workflow: "delivery_failed", updatedAt: Date.now() });
      await log("agreement.delivery_failed");
      return { outcome: "applied", requestId: request._id };
    case "completed":
      break;
  }

  const allSigned = signers.every((signer) => signer.status === "signed");
  const anySigned = signers.some((signer) => signer.status === "signed");
  if (allSigned) {
    await ctx.db.patch(request._id, { signers, status: "completed", completedAt: now });
    const lifecycle = agreement.lifecycle.effectiveOn ? agreement.lifecycle : { ...agreement.lifecycle };
    await ctx.db.patch(agreement._id, { workflow: "signed", signedVersion: request.version, provenance: "provider_signed", lifecycle, updatedAt: Date.now() });
    await log("agreement.signed", { version: request.version });
    await supersedeReplaced(ctx, agreement);
    return { outcome: "applied", requestId: request._id, completed: true };
  }
  // A "completed" report with signers still unreported is never taken as full signature: the gap is recorded.
  const problem = event.type === "completed" ? "The provider reported the request complete, but not every signer was reported signed. It is not treated as fully signed." : request.problem;
  await ctx.db.patch(request._id, { signers, status: anySigned ? "partially_signed" : request.status, problem });
  if (anySigned && agreement.workflow === "sent") await ctx.db.patch(agreement._id, { workflow: "partially_signed", updatedAt: Date.now() });
  // Only a signature is written down as one: the next signer opening it is not.
  if (anySigned && event.type === "signed") await log("agreement.partially_signed", { signed: signers.filter((s) => s.status === "signed").length, of: signers.length });
  return { outcome: "applied", requestId: request._id };
}

export async function withdraw(ctx: Ctx, agreement: Doc<"agreements">, reason: string): Promise<Doc<"agreementSignatureRequests"> | null> {
  if (!can(ctx.role, "send") || !mayRead(ctx.role, agreement.access)) throw userError("Your role cannot withdraw a signature request.", "not_allowed");
  const request = await openRequest(ctx, agreement);
  if (!request) throw userError("There is no open signature request to withdraw.");
  await ctx.db.patch(request._id, { status: "withdrawn", withdrawnAt: Date.now(), problem: reason.trim().slice(0, 200) || undefined });
  await ctx.db.patch(agreement._id, { workflow: "withdrawn", updatedAt: Date.now() });
  await recordEvent(ctx, { companyId: agreement.companyId, type: "agreement.withdrawn", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "agreementSignatureRequests", id: request._id } });
  return (await ctx.db.get(request._id)) ?? null;
}

/** One reminder per signer per day. A second click, or a retry, finds the first and does nothing more. */
export async function remind(ctx: Ctx, agreement: Doc<"agreements">, signerEmail?: string): Promise<{ request: Doc<"agreementSignatureRequests">; emails: string[] }> {
  if (!can(ctx.role, "send") || !mayRead(ctx.role, agreement.access)) throw userError("Your role cannot send reminders.", "not_allowed");
  const request = await openRequest(ctx, agreement);
  if (!request || request.status === "queued") throw userError("There is no delivered signature request to remind about.");
  if (request.lastReminderAt && Date.now() - request.lastReminderAt < REMINDER_GAP_MS) throw userError("A reminder was already sent in the last day.");
  const pending = request.signers.filter((signer) => signer.status !== "signed" && signer.status !== "declined" && (!signerEmail || signer.email === signerEmail.trim().toLowerCase()));
  if (pending.length === 0) throw userError("Nobody is waiting to sign.");
  await ctx.db.patch(request._id, { reminders: request.reminders + 1, lastReminderAt: Date.now() });
  await recordEvent(ctx, { companyId: agreement.companyId, type: "agreement.reminder_sent", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "agreementSignatureRequests", id: request._id }, data: { signers: pending.length } });
  if (request.provider === HOSTED) await remindHosted(ctx as MutationCtx, request, pending.map((signer) => signer.email), request.reminders + 1);
  return { request, emails: pending.map((signer) => signer.email) };
}

/** Requests past their expiry are closed, and a signature that never came is not reported as one. */
export async function expireDue(ctx: MutationCtx, now: number): Promise<number> {
  let count = 0;
  for (const status of ["queued", "sent", "partially_signed"] as const) {
    const rows = await ctx.db.query("agreementSignatureRequests").withIndex("by_status_expires", (q) => q.eq("status", status).lt("expiresAt", now)).take(100);
    for (const request of rows) {
      await ctx.db.patch(request._id, { status: "expired" });
      const agreement = await ctx.db.get(request.agreementId);
      if (agreement && agreement.workflow !== "signed" && agreement.workflow !== "withdrawn") await ctx.db.patch(agreement._id, { workflow: "expired", updatedAt: now });
      await recordEvent(ctx, { companyId: request.companyId, type: "agreement.signing_expired", actor: { kind: "system" }, subject: { table: "agreementSignatureRequests", id: request._id } });
      count += 1;
    }
  }
  return count;
}

/**
 * A signed replacement ends the agreement it replaces: the original is marked superseded by it, and its open
 * end-of-term decision is closed (platform review P3-019: nothing ever set it, so both stayed in force and the
 * replaced one kept asking for a renewal decision). An amendment adds to the original and leaves it standing.
 */
async function supersedeReplaced(ctx: MutationCtx, replacement: Doc<"agreements">) {
  if (!replacement.supersedes) return;
  const replaces = replacement.amendmentKind === "replacement" || (replacement.amendmentKind === undefined && replacement.title.startsWith("Replacement of "));
  if (!replaces) return;
  const original = await ctx.db.get(replacement.supersedes);
  if (!original || original.companyId !== replacement.companyId || original.lifecycle.supersededBy) return;
  await ctx.db.patch(original._id, { lifecycle: { ...original.lifecycle, supersededBy: replacement._id }, updatedAt: Date.now() });
  await recordEvent(ctx, { companyId: original.companyId, type: "agreement.superseded", actor: { kind: "system" }, subject: { table: "agreements", id: original._id }, data: { by: replacement._id } });
  await closeRenewalTasks(ctx, original, "Replaced by a signed agreement.", { kind: "system" });
}
