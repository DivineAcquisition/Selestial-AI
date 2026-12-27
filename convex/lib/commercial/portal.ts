/**
 * What one client contact may see in the facility portal, worked out from their grant each time.
 *
 * The rule for every section: a record is shown only when every site it covers was given to this contact. A report, agreement
 * or invoice that also covers another site is left out whole, not trimmed. Nothing here reads pay, costs, margins, internal
 * notes, access details, cases or an inspection that hasn't gone out in a report.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { fileUrl } from "../files/intake";
import { payToken, payUrl } from "../finance/payLinks";
import { commercialVerdict } from "./access";
import { itemsOf } from "./contracts";
import { siteTimezone } from "./facilities";

type Ctx = QueryCtx | MutationCtx;
export type Grant = Doc<"portalGrants">;
export type Sections = Grant["can"];
const DAY = 86_400_000;

export type Door = { state: "open"; grant: Grant; company: Doc<"companies">; customer: Doc<"customers">; contact: Doc<"clientContacts">; sites: Doc<"properties">[] } | { state: "closed"; company: Doc<"companies">; why: "expired" | "ended" };

/** Opens the portal for a grant as things are now: the contact, client, sites, company and plan are all checked again. */
export async function openDoor(ctx: Ctx, grant: Grant, now: number): Promise<Door | null> {
  const company = await ctx.db.get(grant.companyId);
  if (!company) return null;
  if (grant.revoked) return { state: "closed", company, why: "ended" };
  if (grant.expiresAt <= now) return { state: "closed", company, why: "expired" };
  const contact = await ctx.db.get(grant.contactId);
  const customer = await ctx.db.get(grant.customerId);
  if (!contact || !customer || contact.status !== "active" || contact.customerId !== customer._id || customer.companyId !== company._id) return { state: "closed", company, why: "ended" };
  if (!(await commercialVerdict(ctx, company, "commercial_portal")).ok) return { state: "closed", company, why: "ended" };
  const sites: Doc<"properties">[] = [];
  for (const id of grant.propertyIds) {
    const property = await ctx.db.get(id);
    // A contact kept to some of the client's sites on their own record is kept to them here too.
    if (property && property.companyId === company._id && property.customerId === customer._id && (!contact.propertyIds.length || contact.propertyIds.includes(id))) sites.push(property);
  }
  return sites.length ? { state: "open", grant, company, customer, contact, sites } : { state: "closed", company, why: "ended" };
}

export type OpenDoor = Extract<Door, { state: "open" }>;
const covers = (door: OpenDoor, ids: readonly (Id<"properties"> | undefined)[]) => ids.length > 0 && ids.every((id) => id !== undefined && door.sites.some((site) => site._id === id));
export const siteName = (site: Doc<"properties">) => site.label ?? site.address.line1;

export async function schedule(ctx: Ctx, door: OpenDoor, now: number) {
  const out = [];
  for (const site of door.sites) {
    const timezone = siteTimezone(site, door.company);
    const jobs = await ctx.db
      .query("jobs")
      .withIndex("by_company_property_start", (q) => q.eq("companyId", door.company._id).eq("propertyId", site._id).gte("startsAt", now - 45 * DAY).lte("startsAt", now + 30 * DAY))
      .take(120);
    const upcoming = [];
    const completed = [];
    for (const job of jobs) {
      const visit = { id: job._id, startsAt: job.startsAt, service: job.serviceSnapshot?.name ?? "Cleaning" };
      if (job.status === "completed") {
        const items = await itemsOf(ctx, door.company._id, job._id);
        completed.push({ ...visit, tasks: items.length, done: items.filter((item) => item.state === "done").length });
      } else if (job.status !== "cancelled" && job.endsAt > now) upcoming.push(visit);
    }
    out.push({ siteId: site._id, timezone, upcoming: upcoming.slice(0, 10), completed: completed.reverse().slice(0, 12) });
  }
  return out;
}

/** The client's contracts whose every site was given to this contact. */
async function contractsOf(ctx: Ctx, door: OpenDoor): Promise<Doc<"serviceContracts">[]> {
  const rows = await ctx.db
    .query("serviceContracts")
    .withIndex("by_company_customer", (q) => q.eq("companyId", door.company._id).eq("customerId", door.customer._id))
    .take(50);
  const out = [];
  for (const row of rows) {
    const setup = await ctx.db.get(row.setupId);
    if (setup && covers(door, setup.sites.map((site) => site.propertyId))) out.push(row);
  }
  return out;
}

/** Reports a person already sent to this client, in the words that went. A draft or a preview is never shown. */
export async function reports(ctx: Ctx, door: OpenDoor) {
  const out = [];
  for (const contract of await contractsOf(ctx, door))
    for (const row of await ctx.db
      .query("clientReports")
      .withIndex("by_contract_month", (q) => q.eq("contractId", contract._id))
      .order("desc")
      .take(13)) {
      const last = row.sent.at(-1);
      if (last) out.push({ id: row._id, month: row.month, subject: last.subject, body: last.body, at: last.at });
    }
  return out.sort((a, b) => b.month.localeCompare(a.month));
}

export async function agreements(ctx: Ctx, door: OpenDoor) {
  const out = [];
  for (const contract of await contractsOf(ctx, door)) {
    const setup = await ctx.db.get(contract.setupId);
    const agreement = setup?.agreementId ? await ctx.db.get(setup.agreementId) : null;
    if (!agreement || agreement.companyId !== door.company._id || agreement.workflow !== "signed") continue;
    const request = (
      await ctx.db
        .query("agreementSignatureRequests")
        .withIndex("by_company_agreement", (q) => q.eq("companyId", door.company._id).eq("agreementId", agreement._id))
        .order("desc")
        .take(10)
    ).find((row) => row.signedFileId);
    out.push({ id: agreement._id, title: agreement.title, url: request?.signedFileId ? await fileUrl(ctx, request.signedFileId) : null });
  }
  return out;
}

/** The sites an invoice is for. Undefined stands for a part nobody tied to a site, which keeps the invoice out. */
async function invoiceSites(ctx: Ctx, invoice: Doc<"invoices">): Promise<(Id<"properties"> | undefined)[]> {
  if (invoice.contractFee) {
    const contract = await ctx.db.get(invoice.contractFee.contractId);
    return (contract ? await ctx.db.get(contract.setupId) : null)?.sites.map((site) => site.propertyId) ?? [undefined];
  }
  if (invoice.monthly) return [(await ctx.db.get(invoice.monthly.planId))?.propertyId];
  if (invoice.coveredJobIds?.length) {
    const out = [];
    for (const id of invoice.coveredJobIds.slice(0, 60)) out.push((await ctx.db.get(id))?.propertyId);
    return invoice.coveredJobIds.length > 60 ? [undefined] : out;
  }
  if (invoice.jobId) return [(await ctx.db.get(invoice.jobId))?.propertyId];
  return [invoice.propertyId];
}

export async function invoices(ctx: Ctx, door: OpenDoor) {
  const rows = await ctx.db
    .query("invoices")
    .withIndex("by_company_customer", (q) => q.eq("companyId", door.company._id).eq("customerId", door.customer._id))
    .order("desc")
    .take(60);
  const out = [];
  for (const row of rows) {
    if (row.status === "draft" || row.status === "void" || !row.issuedAt) continue;
    if (!covers(door, await invoiceSites(ctx, row))) continue;
    const token = await payToken(row);
    out.push({ id: row._id, number: row.number ?? null, issuedAt: row.issuedAt, dueAt: row.dueAt ?? null, totalCents: row.totals.totalCents, balanceCents: row.totals.balanceCents, paid: row.status === "paid", url: token ? payUrl(token) : null });
    if (out.length >= 24) break;
  }
  return out;
}

const PROGRESS = { new: "Received", in_progress: "Being worked on", waiting_team: "Being worked on", waiting_owner: "Being worked on", waiting_customer: "Waiting for you", resolved: "Resolved", closed_no_action: "Closed" } as const;

/** What was asked in the portal about these sites, in the contact's own words. Care's notes and summaries stay inside. */
export async function requests(ctx: Ctx, door: OpenDoor) {
  const out = [];
  for (const site of door.sites)
    for (const row of await ctx.db
      .query("portalRequests")
      .withIndex("by_property", (q) => q.eq("companyId", door.company._id).eq("propertyId", site._id))
      .order("desc")
      .take(20)) {
      const request = await ctx.db.get(row.requestId);
      if (request?.customerId === door.customer._id) out.push({ id: row._id, siteId: site._id, kind: row.kind, words: row.words, at: row.createdAt, state: PROGRESS[request.status], open: request.closedAt === undefined, mine: row.grantId === door.grant._id });
    }
  return out.sort((a, b) => b.at - a.at).slice(0, 40);
}
