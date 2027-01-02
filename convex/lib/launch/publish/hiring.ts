/**
 * One public application per kind of cleaner, each with its own role, its own form and its own address, so changing the
 * default form never breaks either. A role opens only as the Owner described it: whether it is a job or a list for later,
 * and whether people would be employees or contractors, are never assumed. Pay is never written here.
 */
import type { Doc } from "../../../_generated/dataModel";
import { insertForm, publishDefinition } from "../../../applicationForms";
import { changePublicApply, changeStatus, draftNeed } from "../../../hiringNeeds";
import { bookingSettingsOf } from "../../booking/settings";
import { linksConfigured, siteOrigin } from "../../dispatch/links";
import { byMember } from "../../events";
import { applicationForm, roleFor } from "../applications";
import type { Line } from "../creative/concepts";
import { LINE_WORDS } from "../plan";
import { ensurePublicProfile } from "./forms";
import { keptPrivate, needsYou, notOnPlan, waitingOn, type Env, type Outcome } from "./env";

const SLUG: Record<Line, string> = { residential: "home-cleaner", commercial: "commercial-cleaner" };

/** A role made for this line by a launch, or one the Owner already opened to the public for only this kind of work. */
async function roleOf(env: Env, line: Line): Promise<Doc<"hiringNeeds"> | null> {
  const rows: Doc<"hiringNeeds">[] = [];
  for (const status of ["open", "paused", "draft"] as const) rows.push(...(await env.ctx.db.query("hiringNeeds").withIndex("by_company_status", (q) => q.eq("companyId", env.ctx.companyId).eq("status", status)).take(200)));
  const ours = rows.find((row) => row.launchLine === line && row.status !== "closed");
  if (ours) return ours;
  const other = line === "residential" ? "commercial" : "residential";
  return rows.find((row) => row.status === "open" && row.publicApply === true && row.formId !== undefined && row.serviceTypes.includes(line) && !row.serviceTypes.includes(other)) ?? null;
}

export async function publishApplication(env: Env): Promise<Outcome> {
  const { ctx, item, d } = env;
  const line = item.about.line as Line;
  if (!env.f.included.recruiter) return notOnPlan("Application pages come with Recruiter, which isn't on your plan.");
  const choice = d.hiring[line];
  const existing = await roleOf(env, line);
  if (choice.mode === "private" && !existing) return keptPrivate("You didn't open this kind of hiring, so nobody can apply here. Turn it on in the review when you're ready.");
  if (!linksConfigured()) return waitingOn("selestial", "Applicants' private links aren't switched on for this deployment, so an application couldn't be finished.");
  const { handle } = await ensurePublicProfile(env);
  const share = (need: Doc<"hiringNeeds">) => [{ label: LINE_WORDS[line].role, href: `${siteOrigin()}/apply/${handle}/${need.slug}`, public: true }, { label: "Open role", href: "/app/agents/recruiter/playbook#roles" }];

  if (existing && existing.status === "open" && existing.publicApply && existing.formId && existing.slug)
    return { state: "working", how: "reused", words: "Already open. Checking that it opens.", ref: { table: "hiringNeeds", id: existing._id }, links: share(existing), facts: [{ label: "Role", value: existing.title }], live: { published: true, running: true }, watch: { kind: "apply", id: existing._id, until: env.now + 10 * 60_000 }, log: { what: "reused", words: `${existing.title} was already open.` } };
  if (existing && (existing.status === "paused" || existing.publicApply === false) && existing.launchLine === line && !d.restore.includes(item.key) && existing.status !== "draft")
    return needsYou(`You paused ${existing.title}, so it was left that way. Bring it back in the review if you want it.`, "Open the review", undefined, { ref: { table: "hiringNeeds", id: existing._id } });

  if (!choice.engagement) return needsYou("Would these cleaners be employees or independent contractors? They get different questions and different paperwork.", "Choose");
  if (choice.mode === "opening" && !choice.openings) return needsYou("How many people are you hiring?", "Add the number");
  const location = choice.location?.trim() || env.f.location;
  if (!location) return needsYou("Where would they work? Applicants see this first.", "Add the place");

  const settings = await bookingSettingsOf(ctx, env.company);
  const company = settings.profile.displayName || env.company.name;
  const role = roleFor({ line, mode: choice.mode === "opening" ? "opening" : "talent_pool", engagement: choice.engagement, openings: choice.openings ?? 1, location, days: choice.days, shift: choice.shift, company });
  let need = existing;
  let how: Outcome["how"] = "changed";
  if (!need) {
    const id = await draftNeed(ctx, ctx.companyId, ctx.member, role.fields, byMember(ctx));
    await ctx.db.patch(id, { launchLine: line, ...(role.talentPool ? { talentPool: true } : {}), schedule: role.schedule });
    need = (await ctx.db.get(id))!;
    how = "created";
  }
  let form = need.formId ? await ctx.db.get(need.formId) : null;
  if (!form) {
    const formId = await insertForm(ctx, { name: LINE_WORDS[line].role, template: line === "residential" ? "launch_residential" : "launch_commercial", draft: applicationForm({ line, engagement: choice.engagement, talentPool: role.talentPool }), isDefault: false });
    form = (await ctx.db.get(formId))!;
  }
  if (form.publishedVersion === undefined) await publishDefinition(ctx, form, form.draft, "Published from your setup.");
  await ctx.db.patch(need._id, { formId: form._id });
  await changeStatus(ctx, (await ctx.db.get(need._id))!, "open");
  let slug: string | undefined = need.slug ? undefined : SLUG[line];
  if (slug) { const taken = await ctx.db.query("hiringNeeds").withIndex("by_company_slug", (q) => q.eq("companyId", ctx.companyId).eq("slug", slug!)).first(); if (taken && taken._id !== need._id) slug = undefined; }
  await changePublicApply(ctx, (await ctx.db.get(need._id))!, { publicApply: true, ...(slug ? { slug } : {}) });
  const open = (await ctx.db.get(need._id))!;
  return {
    state: "working", how, words: "Open. Checking that it opens from outside.", ref: { table: "hiringNeeds", id: open._id }, links: share(open),
    facts: [{ label: "Role", value: open.title }, { label: "Kind", value: role.talentPool ? "A list for later, not a job opening" : `${open.openings} opening${open.openings === 1 ? "" : "s"}` }, { label: "Its own form", value: form.name }],
    live: { published: true, running: true }, watch: { kind: "apply", id: open._id, until: env.now + 10 * 60_000 },
    undo: [...(item.undo ?? []), { how: how === "created" ? "made" : "changed", table: "hiringNeeds", id: open._id, before: { status: need.status, publicApply: need.publicApply ?? false } }],
    log: { what: "published", words: `${open.title} is open to applicants.` },
  };
}
