/**
 * Objectives in chat (convex/objectives.ts): Selestial AI drafts a plan from the records, explains where an
 * objective stands, and starts, pauses, resumes, changes or stops one only after the person approves the exact
 * preview. Asking how something is going never changes anything. The same functions back the screens, so chat
 * and the objective page make the same checks.
 */
import type { Id } from "../../_generated/dataModel";
import type { Access } from "../../agents/chat/start";
import { cancelObjective, objectiveHref, ownedObjective, pauseObjective, resumeObjective, reviseObjective, saveDraftObjective, startObjective } from "../objectives/actions";
import { currentRevision } from "../objectives/engine";
import { HEALTH_WORDS, RESULT_WORDS } from "../objectives/lifecycle";
import { planFor, type ObjectiveRequest } from "../objectives/plan";
import { DISPATCH_KIND } from "../objectives/dispatch";
import { RECRUITER_KIND } from "../objectives/recruiter";
import { stableHash } from "./fields";
import type { ChatTool, Outcome, ToolCtx } from "./tools";

const access = (ctx: ToolCtx): Access => ({ member: ctx.member, role: ctx.role, company: ctx.company, companyId: ctx.company._id });
const refused = (why: string): Outcome => ({ status: "refused", why });
const words = (error: unknown, fallback: string) => {
  const message = (error as { data?: { message?: unknown } }).data?.message;
  return typeof message === "string" ? message : fallback;
};

function requestFrom(args: Record<string, unknown>): ObjectiveRequest | string {
  if (args.kind === DISPATCH_KIND) {
    const deadline = typeof args.date === "string" && args.date ? { kind: "date" as const, date: args.date } : typeof args.days === "number" ? { kind: "days" as const, days: args.days } : undefined;
    return { kind: DISPATCH_KIND, target: Number(args.target), ...(typeof args.leadHours === "number" ? { leadHours: args.leadHours } : {}), ...(deadline ? { deadline } : {}), ...(typeof args.request === "string" ? { request: args.request } : {}) };
  }
  if (args.kind !== RECRUITER_KIND) return "That kind of objective can't be planned here yet: hiring (cleaners ready) and visit coverage can.";
  const target = Number(args.target);
  const deadline = typeof args.date === "string" && args.date ? { kind: "date" as const, date: args.date } : typeof args.days === "number" ? { kind: "days" as const, days: args.days } : null;
  if (!deadline) return "Ask when this should be done by (a date or a number of days).";
  return {
    kind: RECRUITER_KIND,
    target,
    deadline,
    ...(typeof args.needId === "string" && args.needId ? { needId: args.needId as Id<"hiringNeeds"> } : {}),
    ...(Array.isArray(args.zips) ? { zips: args.zips.map(String) } : {}),
    ...(typeof args.minWeekdays === "number" ? { minWeekdays: args.minWeekdays } : {}),
    ...(typeof args.request === "string" ? { request: args.request } : {}),
  };
}

async function objectiveFor(ctx: ToolCtx, raw: unknown) {
  const id = ctx.db.normalizeId("objectives", String(raw ?? ""));
  if (!id) return null;
  try {
    return await ownedObjective(ctx, access(ctx), id);
  } catch {
    return null;
  }
}

export const OBJECTIVE_TOOLS: ChatTool[] = [
  {
    name: "plan_objective",
    label: "Planning the objective",
    description:
      "Turn a measurable outcome the person asked the team to reach into a plan card, from the company's own records. Kinds: recruiter.ready_cleaners (get N new cleaners ready by a date: target = N, and days or date are required) and dispatch.coverage (keep P% of visits covered H hours ahead, ongoing: target = P, leadHours = H, default 48; days or date only if they gave an end). Call it only when the person asked for something to be accomplished, not for a question. Never invent a number or a date. If the answer comes back with a question, ask the person that one question with its choices, then call again with the answer. When the plan is complete it is saved as a draft that runs nothing; the card lets the person review and start it.",
    kind: "draft",
    minimumRole: "manager",
    input: {
      type: "object",
      properties: {
        kind: { type: "string", enum: [RECRUITER_KIND, DISPATCH_KIND] },
        target: { type: "number", min: 1, max: 200, description: "Hiring: how many new cleaners. Coverage: the percentage (50 to 100)." },
        leadHours: { type: "number", integer: true, min: 1, max: 168, optional: true, description: "Coverage only: how many hours ahead a visit must be covered." },
        days: { type: "number", integer: true, min: 1, max: 366, optional: true, description: "Within this many days, on the company's clock." },
        date: { type: "string", optional: true, max: 10, description: "By this date, YYYY-MM-DD." },
        needId: { type: "string", optional: true, max: 64, description: "The hiring role, once the person chose one." },
        zips: { type: "array", optional: true, maxItems: 200, items: { type: "string", max: 10 }, description: "ZIP codes the person confirmed, when they differ from the role's." },
        minWeekdays: { type: "number", integer: true, min: 0, max: 5, optional: true, description: "Weekdays a cleaner must be available to count (0 to 5), as the person chose." },
        request: { type: "string", optional: true, max: 400, description: "The person's request in their words." },
      },
    },
    run: async (ctx, args) => {
      const request = requestFrom(args);
      if (typeof request === "string") return refused(request);
      const plan = await planFor(ctx, access(ctx), request, Date.now());
      if (!plan.ok) return refused(plan.why);
      const question = plan.card.needs.find((need) => need.kind === "question");
      if (question && question.kind === "question") {
        return { status: "done", summary: "One question before the plan", data: { ask: question.words, choices: question.choices?.map((choice) => ({ answer: choice.value, label: choice.label })) ?? null, answerAs: question.key, soFar: plan.card.summary } };
      }
      try {
        const saved = await saveDraftObjective(ctx, access(ctx), { request: request as never, requestKey: `chat:${ctx.idempotencyKey}` });
        return {
          status: "done",
          summary: "Plan ready to review",
          data: { objectiveId: saved.objectiveId, title: plan.card.title, deadline: plan.card.deadline?.words, canStart: plan.card.canStart, blockers: plan.card.needs.map((need) => need.words), started: false },
          link: { href: saved.href, label: "Review plan" },
          objective: { objectiveId: saved.objectiveId, revision: saved.revision },
        };
      } catch (error) {
        return refused(words(error, "The plan couldn't be saved."));
      }
    },
  },
  {
    name: "list_objectives",
    label: "Checking objectives",
    description: "The company's active and paused objectives: each one's progress against its target, deadline, health and anything waiting on a person. Read-only.",
    kind: "read",
    minimumRole: "manager",
    input: { type: "object", properties: {} },
    run: async (ctx) => {
      const rows = [];
      for (const state of ["active", "paused"] as const) {
        const found = await ctx.db
          .query("objectives")
          .withIndex("by_company_state_updated", (q) => q.eq("companyId", ctx.company._id).eq("state", state))
          .order("desc")
          .take(20);
        rows.push(...found);
      }
      return {
        status: "done",
        summary: rows.length ? `${rows.length} active or paused` : "No active objectives",
        data: { objectives: rows.map((row) => ({ objectiveId: row._id, title: row.title, state: row.state, health: HEALTH_WORDS[row.health], actual: row.actual, target: row.target, measuredAt: row.measuredAt ?? null, needsYou: row.blocker?.words ?? null })) },
        link: { href: "/app/objectives", label: "View all objectives" },
      };
    },
  },
  {
    name: "explain_objective",
    label: "Looking at the objective",
    description: "Why an objective is where it is: the verified count and starting point, what the team did recently, what's next and what is waiting on the person. Read-only; use it for questions like \"why are we behind?\".",
    kind: "read",
    minimumRole: "manager",
    input: { type: "object", properties: { objectiveId: { type: "string", max: 64 } } },
    run: async (ctx, args) => {
      const objective = await objectiveFor(ctx, args.objectiveId);
      if (!objective) return refused("There is no such objective in this company.");
      const events = await ctx.db
        .query("objectiveEvents")
        .withIndex("by_objective_at", (q) => q.eq("objectiveId", objective._id))
        .order("desc")
        .take(12);
      return {
        status: "done",
        summary: `${objective.actual} of ${objective.target}`,
        data: {
          title: objective.title,
          state: objective.state,
          health: objective.state === "closed" && objective.result ? RESULT_WORDS[objective.result] : HEALTH_WORDS[objective.health],
          verified: objective.actual,
          target: objective.target,
          startingPoint: objective.baseline?.value ?? null,
          lastReadFromRecords: objective.measuredAt ?? null,
          needsYou: objective.blocker?.words ?? null,
          recent: events.map((row) => ({ at: row.at, what: row.words })),
        },
        link: { href: objectiveHref(objective._id), label: "Open objective" },
      };
    },
  },
  {
    name: "start_objective",
    label: "Starting the objective",
    description: "Start a drafted objective, exactly as the person reviewed it. The person approves the preview first. Only when they asked to start it.",
    kind: "write",
    minimumRole: "manager",
    confirm: true,
    input: { type: "object", properties: { objectiveId: { type: "string", max: 64 } } },
    preview: async (ctx, args) => {
      const objective = await objectiveFor(ctx, args.objectiveId);
      if (!objective) return refused("There is no such objective in this company.");
      if (objective.state !== "draft") return refused("Only a draft can be started.");
      const revision = await currentRevision(ctx, objective);
      if (!revision) return refused("This objective has no plan.");
      return {
        status: "needs_approval",
        preview: {
          summary: `Start "${objective.title}"`,
          lines: [...revision.steps.map((step) => step.words), `Stays with you: ${revision.withYou.join(" ")}`, "Anything that needs approval still comes to you first."],
          bindsTo: stableHash({ objective: objective._id, revision: objective.revision }),
        },
      };
    },
    run: async (ctx, args) => {
      const objective = await objectiveFor(ctx, args.objectiveId);
      if (!objective) return refused("There is no such objective in this company.");
      try {
        await startObjective(ctx, access(ctx), { objectiveId: objective._id, revision: objective.revision });
        return { status: "done", summary: "Started", data: { objectiveId: objective._id }, link: { href: objectiveHref(objective._id), label: "Open objective" }, objective: { objectiveId: objective._id, revision: objective.revision } };
      } catch (error) {
        return refused(words(error, "It couldn't be started."));
      }
    },
  },
  {
    name: "change_objective",
    label: "Changing the objective",
    description:
      "Pause, resume, stop, or change the target, date or availability rule of an objective. The person approves a preview of what stops, continues or changes first. Stopping an objective cancels nothing else (no applicant, cleaner, booking or message). Ask what they mean first if the scope is unclear.",
    kind: "write",
    minimumRole: "manager",
    confirm: true,
    input: {
      type: "object",
      properties: {
        objectiveId: { type: "string", max: 64 },
        action: { type: "string", enum: ["pause", "resume", "stop", "change"] },
        target: { type: "number", optional: true },
        days: { type: "number", optional: true },
        date: { type: "string", optional: true, max: 10 },
        minWeekdays: { type: "number", optional: true },
        leadHours: { type: "number", optional: true },
        reason: { type: "string", optional: true, max: 300 },
      },
    },
    preview: async (ctx, args) => {
      const objective = await objectiveFor(ctx, args.objectiveId);
      if (!objective) return refused("There is no such objective in this company.");
      const bindsTo = stableHash({ objective: objective._id, revision: objective.revision, state: objective.state, args });
      if (args.action === "pause") return { status: "needs_approval", preview: { summary: `Pause "${objective.title}"`, lines: ["Agent work for it stops at its next step.", "Anything already sent stays sent; other agent work carries on."], bindsTo } };
      if (args.action === "resume") return { status: "needs_approval", preview: { summary: `Resume "${objective.title}"`, lines: ["The team picks up from where it stopped, on the same plan."], bindsTo } };
      if (args.action === "stop") return { status: "needs_approval", preview: { summary: `Stop "${objective.title}"`, lines: ["The objective ends. Applicants, cleaners and anything already sent are unchanged."], bindsTo } };
      try {
        const dry = await reviseObjective(ctx, access(ctx), { objectiveId: objective._id, revision: objective.revision, change: changeFrom(args), reason: String(args.reason ?? "Changed in chat") });
        return { status: "needs_approval", preview: { summary: `Change "${objective.title}"`, lines: [...dry.changes, ...dry.effects], bindsTo } };
      } catch (error) {
        return refused(words(error, "That change isn't possible."));
      }
    },
    run: async (ctx, args) => {
      const objective = await objectiveFor(ctx, args.objectiveId);
      if (!objective) return refused("There is no such objective in this company.");
      const who = access(ctx);
      try {
        if (args.action === "pause") await pauseObjective(ctx, who, { objectiveId: objective._id, note: typeof args.reason === "string" ? args.reason : undefined });
        else if (args.action === "resume") await resumeObjective(ctx, who, { objectiveId: objective._id });
        else if (args.action === "stop") await cancelObjective(ctx, who, { objectiveId: objective._id, note: typeof args.reason === "string" ? args.reason : undefined });
        else await reviseObjective(ctx, who, { objectiveId: objective._id, revision: objective.revision, change: changeFrom(args), reason: String(args.reason ?? "Changed in chat"), confirm: true });
        return { status: "done", summary: "Done", data: { objectiveId: objective._id, action: args.action }, link: { href: objectiveHref(objective._id), label: "Open objective" } };
      } catch (error) {
        return refused(words(error, "That change couldn't be made."));
      }
    },
  },
];

function changeFrom(args: Record<string, unknown>) {
  return {
    ...(typeof args.target === "number" ? { target: args.target } : {}),
    ...(typeof args.date === "string" && args.date ? { deadline: { kind: "date" as const, date: args.date } } : typeof args.days === "number" ? { deadline: { kind: "days" as const, days: args.days } } : {}),
    ...(typeof args.minWeekdays === "number" ? { minWeekdays: args.minWeekdays } : {}),
    ...(typeof args.leadHours === "number" ? { leadHours: args.leadHours } : {}),
  };
}
