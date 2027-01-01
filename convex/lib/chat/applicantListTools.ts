/**
 * Company Chat over Recruiter's pipeline: who is at which stage, and who is waiting on a person. It reads
 * the same records the Applicants page lists and links to it. It never moves, messages or decides on an
 * applicant: those are done on the Applicants page or through Recruiter's own tools, under its permission.
 *
 * Applicants' words are not returned here. Only names, roles, stages and the next step.
 */
import type { Doc } from "../../_generated/dataModel";
import { memberMayUse, outsideAreaWords } from "../areas";
import { isReady, scanAll, searchState } from "../recruiter/match/search";
import { STAGES, type Stage } from "../recruiter/schema";
import type { ChatTool, Outcome } from "./tools";

const refused = (why: string): Outcome => ({ status: "refused", why });
const when = (at: number, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));

/** The same words the Applicants page uses for each stage. */
export const STAGE_WORDS: Record<Stage, string> = {
  received: "Received",
  contact_needed: "Needs contact details",
  invitation_awaiting_approval: "Invitation awaiting approval",
  invited: "Invited",
  application_started: "Application started",
  application_submitted: "Application submitted",
  screening: "Screened",
  interview: "Interview",
  decision_pending: "Decision pending",
  offer_sent: "Offer sent",
  accepted: "Offer accepted",
  onboarding_handoff: "Onboarding",
  withdrawn: "Withdrawn",
  closed: "Closed",
};
const CLOSED: readonly Stage[] = ["withdrawn", "closed"];
const OPEN = STAGES.filter((stage) => !CLOSED.includes(stage));

/** Who acts next, as the Applicants page's "Next step" filter says it. */
export function whoActs(application: Pick<Doc<"applications">, "withPersonSince" | "questionSince" | "nextAction">): "a person at the company" | "the applicant" | "Recruiter" {
  if (application.withPersonSince !== undefined || application.nextAction?.by === "owner") return "a person at the company";
  if (application.questionSince !== undefined || application.nextAction?.by === "applicant") return "the applicant";
  return "Recruiter";
}

/** Reads "interview", "Decision pending" or "offer-sent" as a stage, or null. */
export function stageFrom(input: unknown): Stage | null {
  if (typeof input !== "string") return null;
  const wanted = input.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const byId = (STAGES as readonly string[]).includes(wanted) ? (wanted as Stage) : null;
  return byId ?? (Object.entries(STAGE_WORDS).find(([, words]) => words.toLowerCase().replace(/[\s-]+/g, "_") === wanted)?.[0] as Stage | undefined) ?? null;
}

export const APPLICANT_LIST_TOOLS: ChatTool[] = [
  {
    name: "list_applicants",
    label: "Reading the applicants",
    description:
      "Recruiter's applicants from the company's own records: each with role, stage (Received, Invited, Application started, Application submitted, Screened, Interview, Decision pending, Offer sent, Offer accepted, Onboarding), who acts next and when. Optionally one stage, or only those waiting on a person at the company. Include closed to see Withdrawn and Closed. Use it for questions like \"who is at the interview step?\" or \"who is waiting on me?\". Read only: moving, messaging and deciding are done on the Applicants page or with Recruiter's own tools.",
    kind: "read",
    minimumRole: "office",
    specialist: "recruiter",
    input: {
      type: "object",
      properties: {
        stage: { type: "string", max: 40, optional: true, description: "A stage id or its words, e.g. interview or \"Decision pending\"." },
        waitingOnPerson: { type: "boolean", optional: true, description: "Only applicants whose next step is a person's at the company." },
        includeClosed: { type: "boolean", optional: true, description: "Also include Withdrawn and Closed." },
      },
    },
    run: async (ctx, args) => {
      // The Applicants page is in the Recruiting area; Chat keeps to the same access.
      if (!memberMayUse(ctx.member, ctx.role, "recruiting")) return refused(outsideAreaWords("recruiting"));
      const wanted = args.stage === undefined ? null : stageFrom(args.stage);
      if (args.stage !== undefined && !wanted) return refused(`There is no stage called "${String(args.stage)}". The stages are: ${STAGES.map((stage) => STAGE_WORDS[stage]).join(", ")}.`);
      const stages: readonly Stage[] = wanted ? [wanted] : args.includeClosed === true ? STAGES : OPEN;
      const tz = ctx.company.timezone;
      const counts: Record<string, number> = {};
      const listed = [];
      let more = false;
      // Where the company's search copy is whole, the counts are everyone's, the same as the Applicants page's.
      const whole = isReady(await searchState(ctx, ctx.company._id));
      if (whole) {
        const all = await scanAll(ctx, ctx.company._id, { filter: { ...(wanted ? { stages: [wanted] } : args.includeClosed === true ? {} : { open: true }) }, sort: "newest", now: Date.now() });
        for (const stage of stages) counts[STAGE_WORDS[stage]] = 0;
        for (const row of all.rows) counts[STAGE_WORDS[row.stage]] = (counts[STAGE_WORDS[row.stage]] ?? 0) + 1;
        if (!all.exact) more = true;
      }
      for (const stage of stages) {
        const rows = await ctx.db
          .query("applications")
          .withIndex("by_company_stage", (q) => q.eq("companyId", ctx.company._id).eq("stage", stage))
          .order("desc")
          .take(200);
        if (!whole) counts[STAGE_WORDS[stage]] = rows.length;
        if (rows.length === 200) more = true;
        for (const application of rows) {
          const next = whoActs(application);
          if (args.waitingOnPerson === true && next !== "a person at the company") continue;
          if (listed.length >= 60) {
            more = true;
            continue;
          }
          const applicant = await ctx.db.get(application.applicantId);
          const need = application.needId ? await ctx.db.get(application.needId) : null;
          listed.push({
            applicationId: application._id,
            name: application.redactedAt !== undefined ? "Details removed" : (applicant?.name ?? "Name not known"),
            role: need?.title ?? (application.roleSeen ? `"${application.roleSeen}" (not matched to a role)` : null),
            stage: STAGE_WORDS[application.stage],
            applied: when(application.appliedAt, tz),
            nextStep: application.nextAction ? { what: application.nextAction.what, due: application.nextAction.dueAt ? when(application.nextAction.dueAt, tz) : null } : null,
            whoActsNext: next,
          });
        }
      }
      return {
        status: "done",
        summary: `${more ? `The first ${listed.length} of more than ${listed.length}` : listed.length} applicant${listed.length === 1 ? "" : "s"}${wanted ? ` in ${STAGE_WORDS[wanted]}` : ""}${args.waitingOnPerson === true ? " waiting on a person" : ""}`,
        link: { href: args.waitingOnPerson === true ? "/app/agents/recruiter/applicants?who=you" : "/app/agents/recruiter/applicants", label: "Open Applicants" },
        data: { counts, applicants: listed, more, recruiterPaused: ctx.company.pausedAgents.includes("recruiter"), note: `${whole ? "Counts are of everyone in each stage" : "Counts are of the most recent applications in each stage"}, as they stand now. A stage is how far an application has come; who acts next is separate. For days, hours, role match or what is missing, use find_applicants.` },
      };
    },
  },
];
