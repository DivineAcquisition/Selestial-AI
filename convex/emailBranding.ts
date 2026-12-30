/**
 * Settings › Email & texting › Email branding (docs/email/08-branding.md): how a company's email looks when Selestial
 * sends it. Its logo, colors, header, layout and where the logo sits.
 *
 *   get        what is saved, the brand it starts from and sample emails for the preview. Owners and Managers.
 *   logo       whether an uploaded logo's check is done, and its address once it is
 *   save       the Owner's save, refused when someone saved since the page was opened
 *   uploadUrl  the Owner uploads a logo; checkLogo registers the file to this company
 *
 * Who email is from, the signature and where replies go stay in Business email (convex/managedEmail.ts), and the test
 * email is its test (`managedEmail.sendTest`). Nothing here sends anything or calls a model.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { claimImage, isOwnImage } from "./lib/booking/images";
import { managerQuery, ownerMutation } from "./lib/builders";
import { siteOrigin } from "./lib/dispatch/links";
import { problemsOf } from "./lib/email/branding";
import { brandingChoicesValidator } from "./lib/email/brandingSchema";
import { currentBranding } from "./lib/email/brandingStore";
import { emailStatus } from "./lib/email/managed";
import { companySender } from "./lib/email/senders";
import type { Attribution } from "./lib/email/kit";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { fileView } from "./lib/files/intake";
import { actionFor, companyBrand, reasonFor } from "./lib/messaging/companyMail";
import { publicName } from "./lib/messaging/identity";
import { allow } from "./lib/rateLimit";

const HOUR = 60 * 60 * 1000;
const LINK = "https://example.com/sample";

type SampleMessage = Parameters<typeof reasonFor>[0];

/**
 * Made-up emails for the preview, each shaped like that message's real one: the same button and the same reason in the
 * footer, both read from where real email reads them.
 */
function samples(company: { customer: string; people: string }) {
  const c = company.customer;
  const p = company.people;
  const all: { id: string; label: string; to: "customer" | "people"; message: SampleMessage; subject: string; text: string; action?: string; marketing?: true }[] = [
    { id: "booking", label: "Booking confirmation", to: "customer", message: { purpose: "booking_confirmation" }, subject: `Your booking with ${c} is confirmed`, text: `Hi Jordan,\n\nYour cleaning is confirmed for Tuesday, March 2 at 9:00 AM. The total is $160.00.\n\n${LINK}/booking\n\nReply to this email if you need to change anything.` },
    { id: "proposal", label: "Proposal", to: "customer", message: { purpose: "proposal_sent", opportunityId: "sample" as Id<"salesOpportunities"> }, subject: `Your cleaning proposal from ${c}`, text: `Hi Jordan,\n\nThanks for showing us your home. Here is the proposal for a cleaning every two weeks.\n\n${LINK}/proposal\n\nOpening it doesn't accept anything. Reply with any questions.` },
    { id: "invoice", label: "Invoice", to: "customer", message: { purpose: "invoice_sent", invoiceId: "sample" as Id<"invoices"> }, subject: `Invoice INV-1042 from ${c}`, text: `Hi Jordan,\n\nHere is your invoice for the cleaning on March 2: $160.00, due March 9.\n\n${LINK}/invoice\n\nThank you.` },
    { id: "return_offer", label: "Return offer (marketing)", to: "customer", message: { purpose: "return_offer" }, subject: "We'd love to have you back", text: `Hi Jordan,\n\nIt's been a while since your last cleaning. If you'd like us back, we have times open next week.\n\n${LINK}/offer`, marketing: true },
    { id: "application", label: "To an applicant", to: "people", message: { purpose: "application_invitation", applicationId: "sample" as Id<"applications"> }, subject: `Next step for the House Cleaner role at ${p}`, text: `Hi Sam,\n\nThanks for applying to ${p}. The next step is a few short questions, about 10 minutes:\n${LINK}/apply\n\nReply to this email if you have a question.` },
  ];
  return all.map((sample) => ({
    id: sample.id,
    label: sample.label,
    to: sample.to,
    subject: sample.subject,
    text: sample.text,
    reason: reasonFor(sample.message, company[sample.to]),
    // Only a customer's email turns its link into a button (lib/messaging/companyMail.ts).
    action: sample.to === "customer" ? actionFor(sample.message.purpose) : null,
    attribution: (sample.to === "customer" ? "powered" : "via") as Attribution,
    unsubscribeUrl: sample.marketing ? `${siteOrigin()}/b/unsubscribe` : null,
  }));
}

export const get = managerQuery({
  args: {},
  handler: async (ctx) => {
    const saved = await currentBranding(ctx, ctx.companyId);
    // What the choices are put on: the brand as it is without them.
    const customer = await companyBrand(ctx, ctx.company, undefined, null);
    const people = await companyBrand(ctx, ctx.company, ctx.company.name, null);
    const status = await emailStatus(ctx, ctx.company);
    const shared = (name: string) => {
      const sender = companySender(name);
      return sender.ok ? sender.from : null;
    };
    return {
      canEdit: ctx.role === "owner",
      revision: saved?.revision ?? 0,
      saved: saved?.choices ?? null,
      savedAt: saved?.savedAt ?? null,
      savedBy: saved ? ((await ctx.db.get(saved.savedBy))?.name ?? null) : null,
      brands: { customer, people },
      from: { customer: status.team?.from ?? shared(await publicName(ctx, ctx.company)), people: status.hiring?.from ?? shared(ctx.company.name) },
      signature: status.signature,
      /** Whether a test can go, and why not. */
      test: status.state === "ready" ? { ok: true as const } : { ok: false as const, off: status.state === "off", words: status.why ?? "Business email isn't ready yet." },
      samples: samples({ customer: customer.name, people: people.name }),
    };
  },
});

/** An uploaded logo: held while its check runs, then its address. Only this company's own. */
export const logo = managerQuery({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    if (!(await isOwnImage(ctx, ctx.companyId, args.storageId))) notFound();
    return fileView(ctx, args.storageId);
  },
});

type Choices = Doc<"emailBranding">["choices"];

/** Empty colors dropped, the rest in one form, and no logo kept that isn't used. */
function clean(choices: Choices): Choices {
  const color = (value: string | undefined) => value?.trim().toUpperCase() || undefined;
  const accent = color(choices.accent);
  const button = color(choices.button);
  return {
    logoSource: choices.logoSource,
    ...(choices.logoSource === "custom" && choices.logo ? { logo: choices.logo } : {}),
    ...(accent ? { accent } : {}),
    ...(button ? { button } : {}),
    header: choices.header,
    layout: choices.layout,
    logoAlign: choices.logoAlign,
  };
}

const PARTS = { logoSource: "logo", logo: "logo", accent: "colors", button: "colors", header: "header", layout: "layout", logoAlign: "logo position" } as const;

export const save = ownerMutation({
  args: { baseRevision: v.number(), choices: brandingChoicesValidator },
  handler: async (ctx, args) => {
    const current = await currentBranding(ctx, ctx.companyId);
    const revision = current?.revision ?? 0;
    if (args.baseRevision !== revision) throw userError("Someone else changed your email branding after you opened this page. Discard your changes to see the latest.");
    const choices = clean(args.choices);
    const problems = problemsOf(choices, choices.logo !== undefined);
    if (problems.length) throw userError(problems[0]);
    if (choices.logo) {
      // Never another company's picture or somebody's private file: only one uploaded here, by this company.
      await claimImage(ctx, choices.logo, "email.logo");
      const file = await fileView(ctx, choices.logo);
      if (file.gate === "checking") throw userError("We're still checking that logo. Try again in a moment.");
      if (file.gate !== "ready") throw userError("We couldn't use that logo. Upload it again, or choose another.");
    }
    const keys = Object.keys(PARTS) as (keyof typeof PARTS)[];
    const changed = [...new Set(keys.filter((key) => choices[key] !== current?.choices[key]).map((key) => PARTS[key]))];
    if (current && !changed.length) return { revision };
    await ctx.db.insert("emailBranding", { companyId: ctx.companyId, revision: revision + 1, choices, savedBy: ctx.member._id, savedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "company.email_branding_changed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { revision: revision + 1, changed: changed.join(", ") } });
    return { revision: revision + 1 };
  },
});

export const uploadUrl = ownerMutation({
  args: {},
  handler: async (ctx) => {
    if (!(await allow(ctx, `email-logo:${ctx.companyId}`, 20, HOUR))) throw userError("That's a lot of uploads in one hour. Try again later.");
    return ctx.storage.generateUploadUrl();
  },
});

/** Registers an uploaded logo to this company: a PNG, JPEG or WebP under 2 MB. Its check then starts. */
export const checkLogo = ownerMutation({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    await claimImage(ctx, args.storageId, "email.logo");
    return null;
  },
});
