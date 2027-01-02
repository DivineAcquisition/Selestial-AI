/**
 * Making the visit a confirmed booking or a recurring plan promised. The job has the same shape a person
 * gets from jobs.create: the published service's snapshot, its saved quote, the checklist, and Dispatch
 * looking at it in the same step. The price was settled when the booking was confirmed; nothing here
 * reprices it.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { addItems, type ChecklistSeed } from "../commercial/contracts";
import { visitWords } from "../commercial/scope";
import { issueAreas, rulesFor } from "../checklist/records";
import { applyTemplate, currentTemplate } from "../dispatch/templates";
import { coverJob } from "../dispatch/workflow";
import { visitBooked } from "../clients/directory";
import { recordEvent, type Actor } from "../events";
import { visitScope } from "../services/operations";
import { cents, optionalText } from "../text";

export type VisitInput = {
  company: Doc<"companies">;
  customerId: Id<"customers">;
  propertyId: Id<"properties">;
  versionId: Id<"serviceVersions">;
  serviceKey: string;
  serviceQuoteId?: Id<"serviceQuotes">;
  priceCents: number;
  startsAt: number;
  endsAt: number;
  crew: number;
  arrivalWindowMinutes: number;
  instructions?: string;
  /** The property's details for this visit (lib/properties/requirements.ts). */
  placeDetails?: Doc<"jobs">["placeDetails"];
  /** Must be finished by: a short-term rental's next check-in. */
  hardDeadlineAt?: number;
  actor: Actor;
  /** Asked first when they qualify. */
  preferredCleanerIds?: Id<"cleaners">[];
  /** What a service contract owes on this visit. It is the whole checklist: the service's own template is not added. */
  checklist?: readonly ChecklistSeed[];
  /** Words for the event: where the visit came from. */
  from: "booking" | "plan";
};

export async function createVisit(ctx: MutationCtx, input: VisitInput): Promise<Id<"jobs">> {
  const version = await ctx.db.get(input.versionId);
  if (!version || version.companyId !== input.company._id) throw new Error("The service version is missing.");
  const spec = version.spec;
  // A contract's visit says what is due that day, as its checklist does. The service's own list would name other work.
  const scope = input.checklist ? visitWords(spec, input.checklist) : visitScope(spec).slice(0, 2000);
  const jobId = await ctx.db.insert("jobs", {
    companyId: input.company._id,
    customerId: input.customerId,
    propertyId: input.propertyId,
    serviceType: spec.name.slice(0, 80),
    scope,
    requiredSkills: spec.team.skills,
    serviceSnapshot: {
      serviceId: input.serviceKey,
      name: spec.name,
      scope,
      durationMinutes: Math.max(15, Math.round((input.endsAt - input.startsAt) / 60_000)),
      defaultCrew: spec.team.crewSize,
      skills: spec.team.skills,
      capturedAt: Date.now(),
      versionId: version._id,
      version: version.version,
      priceSource: "quote",
      ...(input.serviceQuoteId ? { quoteId: input.serviceQuoteId } : {}),
    },
    priceCents: cents(input.priceCents, "The price"),
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    status: "scheduled",
    ...(input.crew > 1 ? { requiredCrew: input.crew } : {}),
    ...(input.arrivalWindowMinutes > 0 ? { arrivalWindowMinutes: input.arrivalWindowMinutes } : {}),
    ...(input.instructions?.trim() ? { instructions: optionalText(input.instructions, "Instructions", 4000) } : {}),
    ...(input.placeDetails && Object.keys(input.placeDetails).length ? { placeDetails: input.placeDetails } : {}),
    ...(input.hardDeadlineAt !== undefined && input.hardDeadlineAt > input.endsAt - 1 ? { hardDeadlineAt: input.hardDeadlineAt } : {}),
    ...(input.preferredCleanerIds?.length ? { preferredCleanerIds: input.preferredCleanerIds } : {}),
    createdAt: Date.now(),
  });
  if (input.checklist) {
    // The contract says which tasks; the service's checklist says which zones need photos or the lead's confirmation.
    const rules = rulesFor((await currentTemplate(ctx, input.company._id, spec.name, input.serviceKey))?.areas, input.checklist.map((item) => item.section));
    if (rules.length) await issueAreas(ctx, { _id: jobId, companyId: input.company._id }, rules);
    await addItems(ctx, input.company._id, jobId, input.checklist);
  }
  const template = input.checklist ? null : await applyTemplate(ctx, (await ctx.db.get(jobId))!);
  await recordEvent(ctx, { companyId: input.company._id, type: "job.created", actor: input.actor, subject: { table: "jobs", id: jobId }, data: { from: input.from, ...(template ? { checklistVersion: template.version } : {}) } });
  await coverJob(ctx, jobId);
  // Booking makes a prospect a client, and the client's directory views follow the work.
  await visitBooked(ctx, input.customerId, input.actor);
  return jobId;
}
