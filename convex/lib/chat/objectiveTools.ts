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
import { composedPlanFor, planFor, type ObjectiveRequest } from "../objectives/plan";
import { interpret, MONEY_MEANINGS, OUTCOMES, type Intent } from "../objectives/compose";
import { CARE_KIND } from "../objectives/care";
import { DISPATCH_KIND } from "../objectives/dispatch";
import { explainWhy } from "../objectives/reassess";
import { MARKETING_KIND } from "../objectives/marketing";
import { PROSPECTOR_KIND } from "../objectives/prospector";
import { QUALITY_KIND } from "../objectives/quality";
import { RECRUITER_KIND } from "../objectives/recruiter";
import { RETENTION_KIND } from "../objectives/retention";
import { dollars, SALES_KIND } from "../objectives/sales";
import { maskMoney, seesAmounts, shareOf } from "../objectives/visibility";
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
  if (args.kind === MARKETING_KIND || args.kind === PROSPECTOR_KIND) {
    const deadline = typeof args.date === "string" && args.date ? { kind: "date" as const, date: args.date } : typeof args.days === "number" ? { kind: "days" as const, days: args.days } : null;
    if (!deadline) return "Ask when this should be done by (a date or a number of days).";
    return { kind: args.kind, target: Number(args.target), deadline, ...(typeof args.request === "string" ? { request: args.request } : {}) };
  }
  if (args.kind === CARE_KIND || args.kind === QUALITY_KIND) {
    const deadline = typeof args.date === "string" && args.date ? { kind: "date" as const, date: args.date } : typeof args.days === "number" ? { kind: "days" as const, days: args.days } : undefined;
    const rest = { ...(deadline ? { deadline } : {}), ...(typeof args.request === "string" ? { request: args.request } : {}) };
    if (args.kind === CARE_KIND) return { kind: CARE_KIND, target: Number(args.target), ...(typeof args.minutes === "number" ? { minutes: args.minutes } : {}), ...rest };
    return { kind: QUALITY_KIND, target: Number(args.target), ...(typeof args.hours === "number" ? { hours: args.hours } : {}), ...rest };
  }
  if (args.kind === SALES_KIND || args.kind === RETENTION_KIND) {
    const deadline = typeof args.date === "string" && args.date ? { kind: "date" as const, date: args.date } : typeof args.days === "number" ? { kind: "days" as const, days: args.days } : null;
    if (!deadline) return "Ask when this should be done by (a date or a number of days).";
    // Amounts come in dollars, as people say them; they're kept in whole cents.
    const amountCents = Math.round(Number(args.amount) * 100);
    if (!Number.isFinite(amountCents) || amountCents <= 0) return "Ask for the amount in dollars.";
    const request = typeof args.request === "string" ? { request: args.request } : {};
    if (args.kind === SALES_KIND) {
      if (args.mode !== "add" && args.mode !== "reach") return 'Ask whether they mean adding that much ("add $5,000") or reaching that total ("reach $40,000").';
      return { kind: SALES_KIND, mode: args.mode, amountCents, deadline, ...(typeof args.allowDiscounts === "boolean" ? { allowDiscounts: args.allowDiscounts } : {}), ...(args.team === true ? { team: true } : {}), ...request };
    }
    return { kind: RETENTION_KIND, amountCents, deadline, ...(typeof args.inactiveDays === "number" ? { inactiveDays: args.inactiveDays } : {}), ...(typeof args.discountCeiling === "number" ? { discountCeiling: args.discountCeiling } : {}), ...request };
  }
  if (args.kind !== RECRUITER_KIND) return "That kind of objective can't be planned here yet: hiring, visit coverage, response times, visit reviews, recurring revenue, winning back past customers, bookings from campaigns and commercial walkthroughs can.";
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
      "Turn a measurable outcome the person asked the team to reach into a plan card, from the company's own records. Kinds: recruiter.ready_cleaners (get N new cleaners ready by a date: target = N, and days or date are required) and dispatch.coverage (keep P% of visits covered H hours ahead, ongoing: target = P, leadHours = H, default 48; days or date only if they gave an end), sales.net_recurring (recurring monthly service value: amount in dollars, mode 'add' for 'add $5,000' or 'reach' for 'reach $40,000 total'; ask which if unclear; days or date required) and retention.recovered_bookings (win back past customers: amount in dollars of bookings, inactiveDays default 60, discountCeiling in percent, default 0; days or date required), care.first_response (answer P% of routine client requests within M business minutes, ongoing: target = P, minutes = M, default 30) and quality.review_coverage (review P% of completed visits within H hours with complete evidence, ongoing: target = P, hours = H, default 24), marketing.campaign_bookings (get N bookings through the company's own campaigns by a date: target = N; Marketing drafts, the Owner launches) and prospector.walkthroughs (book N first walkthroughs with new commercial accounts by a date: target = N). Revenue objectives are the Owner's. Call it only when the person asked for something to be accomplished, not for a question. Never invent a number or a date. If the answer comes back with a question, ask the person that one question with its choices, then call again with the answer. When the plan is complete it is saved as a draft that runs nothing; the card lets the person review and start it.",
    kind: "draft",
    minimumRole: "manager",
    input: {
      type: "object",
      properties: {
        kind: { type: "string", enum: [RECRUITER_KIND, DISPATCH_KIND, SALES_KIND, RETENTION_KIND, CARE_KIND, QUALITY_KIND, MARKETING_KIND, PROSPECTOR_KIND] },
        target: { type: "number", min: 1, max: 200, optional: true, description: "Hiring: how many new cleaners. Campaign bookings or walkthroughs: how many. Coverage, response times and visit reviews: the percentage (50 to 100)." },
        amount: { type: "number", min: 1, max: 1000000, optional: true, description: "Sales and win-back: the amount in dollars, as the person said it." },
        mode: { type: "string", enum: ["add", "reach"], optional: true, description: "Sales only: add that much (net), or reach that total a month." },
        allowDiscounts: { type: "boolean", optional: true, description: "Sales only: whether discounts inside the company's rules are allowed. Default no." },
        team: { type: "boolean", optional: true, description: "Sales only: the whole team on it (Retention keeps current customers, Marketing prepares demand when quotes are short, Dispatch's capacity is read). Only when the person asks for the team or for growth that needs it." },
        inactiveDays: { type: "number", integer: true, min: 14, max: 730, optional: true, description: "Win-back only: customers with no visit in this many days. Default 60." },
        discountCeiling: { type: "number", min: 0, max: 50, optional: true, description: "Win-back only: the largest discount a return offer may carry, in percent. Default 0." },
        leadHours: { type: "number", integer: true, min: 1, max: 168, optional: true, description: "Coverage only: how many hours ahead a visit must be covered." },
        minutes: { type: "number", integer: true, min: 5, max: 480, optional: true, description: "Response times only: business minutes to a first reply." },
        hours: { type: "number", integer: true, min: 1, max: 168, optional: true, description: "Visit reviews only: hours after a visit is done." },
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
    name: "compose_objective",
    label: "Composing the plan",
    description:
      "Turn an open-ended outcome the person asked for into a reviewable plan, from what they said. Read their words into these fields; never invent a number, a date, a place or a meaning they didn't give. outcome: recurring_revenue (monthly recurring service), won_back_bookings, ready_cleaners, visit_coverage, first_response, review_coverage, campaign_bookings, walkthroughs, assessment (research a place or an idea and come back with findings and decisions: no authority to act), or other. moneyMeaning: what a dollar amount means if they said it (monthly_recurring, collected, completed_service, pipeline, contract), or unclear. focus: what to work first if they said (open_quotes, former_customers). adCeiling: an ad budget they mentioned, in dollars: a ceiling for planning, never permission to spend. excluded: what they ruled out. report: how often they want an update. If the answer comes back with a question, ask the person exactly that one question, then call again with their answer. A complete plan is saved as a draft that runs nothing until they start it.",
    kind: "draft",
    minimumRole: "manager",
    input: {
      type: "object",
      properties: {
        request: { type: "string", max: 600, description: "The person's request in their words." },
        outcome: { type: "string", enum: [...OUTCOMES] },
        moneyMeaning: { type: "string", enum: [...MONEY_MEANINGS], optional: true },
        amount: { type: "number", min: 1, max: 1000000, optional: true, description: "Dollars, as said." },
        mode: { type: "string", enum: ["add", "reach"], optional: true },
        target: { type: "number", min: 1, max: 200, optional: true, description: "A count, or a percentage for coverage and standards." },
        leadHours: { type: "number", integer: true, min: 1, max: 168, optional: true },
        days: { type: "number", integer: true, min: 1, max: 366, optional: true },
        date: { type: "string", max: 10, optional: true, description: "YYYY-MM-DD." },
        area: { type: "string", max: 80, optional: true, description: "A place the work is limited to, as said (\"Columbia\")." },
        zips: { type: "array", maxItems: 60, optional: true, items: { type: "string", max: 10 }, description: "ZIP codes the person confirmed." },
        focus: { type: "array", maxItems: 2, optional: true, items: { type: "string", enum: ["open_quotes", "former_customers"] } },
        adCeiling: { type: "number", min: 0, max: 100000, optional: true },
        team: { type: "boolean", optional: true },
        allowDiscounts: { type: "boolean", optional: true },
        excluded: { type: "array", maxItems: 4, optional: true, items: { type: "string", enum: ["discounts", "advertising", "publishing", "cold_outreach"] } },
        report: { type: "object", optional: true, properties: { cadence: { type: "string", enum: ["weekly", "daily"] }, weekday: { type: "string", max: 10, optional: true }, time: { type: "string", max: 5, optional: true, description: "HH:MM on the company's clock." } } },
        assessment: { type: "object", optional: true, properties: { topic: { type: "string", max: 160 }, location: { type: "string", max: 80 }, questions: { type: "array", maxItems: 8, optional: true, items: { type: "string", max: 200 } } } },
      },
    },
    run: async (ctx, args) => {
      const read = interpret(args as unknown as Intent);
      if (read.kind === "question") return { status: "done", summary: "One question before the plan", data: { ask: read.words, choices: read.choices?.map((c) => ({ answer: c.value, label: c.label })) ?? null, answerAs: read.key } };
      if (read.kind === "unsupported") return { status: "done", summary: "Not something an objective can measure", data: { why: read.words, instead: read.instead ?? null, saved: false } };
      const plan = await composedPlanFor(ctx, access(ctx), read.request as unknown as ObjectiveRequest, read.compose, Date.now());
      if (!plan.ok) return refused(plan.why);
      const question = plan.card.needs.find((need) => need.kind === "question");
      if (question && question.kind === "question") return { status: "done", summary: "One question before the plan", data: { ask: question.words, choices: question.choices?.map((c) => ({ answer: c.value, label: c.label })) ?? null, answerAs: question.key, soFar: plan.card.summary } };
      try {
        const saved = await saveDraftObjective(ctx, access(ctx), { request: read.request as never, requestKey: `chat:${ctx.idempotencyKey}`, compose: read.compose });
        const steps = plan.card.steps.map((step) => ({ agent: step.agent, does: step.words, runsNow: !step.dependsOn.length && !(step.startWhen?.length) && step.maxRuns > 0, waitsOn: step.dependsOn }));
        return {
          status: "done",
          summary: "Plan ready to review",
          data: {
            objectiveId: saved.objectiveId,
            title: plan.card.title,
            deadline: plan.card.deadline?.words,
            measuredBy: plan.card.scopeWords,
            startingFacts: plan.card.facts,
            steps,
            needsYou: [...plan.card.approvals.map((a) => `Approve: ${a.label}`), ...plan.card.needs.map((n) => n.words)],
            staysWithYou: plan.card.withYou,
            canStart: plan.card.canStart,
            started: false,
          },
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
        data: {
          objectives: rows.map((row) => {
            const sees = seesAmounts(row, ctx.role);
            const say = (text: string) => (sees ? text : maskMoney(text));
            return { objectiveId: row._id, title: say(row.title), state: row.state, health: HEALTH_WORDS[row.health], progress: sees ? (row.metric.unit === "cents" ? `${dollars(row.actual)} of ${dollars(row.target)}` : `${row.actual} of ${row.target}`) : `${shareOf(row.actual, row.target)}% of the way (amounts are shown to the Owner only)`, measuredAt: row.measuredAt ?? null, needsYou: row.blocker ? say(row.blocker.words) : null };
          }),
        },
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
      const sees = seesAmounts(objective, ctx.role);
      const say = (text: string) => (sees ? text : maskMoney(text));
      const money = objective.metric.unit === "cents";
      const show = (value: number) => (money ? dollars(value) : value);
      return {
        status: "done",
        summary: sees ? `${show(objective.actual)} of ${show(objective.target)}` : `${shareOf(objective.actual, objective.target)}% of the way`,
        data: {
          title: say(objective.title),
          state: objective.state,
          health: objective.state === "closed" && objective.result ? RESULT_WORDS[objective.result] : HEALTH_WORDS[objective.health],
          ...(sees ? { verified: show(objective.actual), target: show(objective.target), startingPoint: objective.baseline ? show(objective.baseline.value) : null } : { progress: `${shareOf(objective.actual, objective.target)}% of the way`, amounts: "Shown to the Owner only." }),
          lastReadFromRecords: objective.measuredAt ?? null,
          needsYou: objective.blocker ? say(objective.blocker.words) : null,
          // The plain answer to "why is it here?" (lib/objectives/reassess.ts). Reading it changes nothing.
          why: explainWhy({
            type: objective.type,
            state: objective.state,
            health: objective.health,
            actual: objective.actual,
            target: objective.target,
            startedAt: objective.activated?.at,
            deadlineAt: objective.deadlineAt,
            now: Date.now(),
            amount: (value) => String(show(value)),
            standing: objective.standing,
            blocker: objective.blocker?.words,
            recent: events.map((row) => ({ type: row.type, words: row.words })),
            recommendation: objective.recommendation?.revision === objective.revision ? objective.recommendation.words : undefined,
          }).map(say),
          suggestedChange: objective.recommendation?.revision === objective.revision && objective.recommendation.change && sees ? objective.recommendation.change : null,
          recent: events.map((row) => ({ at: row.at, what: say(row.words) })),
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
      "Pause, resume, stop, or change the target, date, availability rule, response time, review hours or discounts of an objective (revenue objectives: amount in dollars, allowDiscounts, discountCeiling; changing those is the Owner's). The person approves a preview of what stops, continues or changes first. Stopping an objective cancels nothing else (no applicant, cleaner, booking or message). Ask what they mean first if the scope is unclear.",
    kind: "write",
    minimumRole: "manager",
    confirm: true,
    input: {
      type: "object",
      properties: {
        objectiveId: { type: "string", max: 64 },
        action: { type: "string", enum: ["pause", "resume", "stop", "change"] },
        target: { type: "number", optional: true },
        amount: { type: "number", optional: true, description: "Revenue objectives: the new amount in dollars." },
        allowDiscounts: { type: "boolean", optional: true, description: "Sales: allow discounts inside your rules (false for \"keep the goal but drop discounts\")." },
        discountCeiling: { type: "number", optional: true, min: 0, max: 50, description: "Win-back: the largest discount, in percent." },
        days: { type: "number", optional: true },
        date: { type: "string", optional: true, max: 10 },
        minWeekdays: { type: "number", optional: true },
        leadHours: { type: "number", optional: true },
        minutes: { type: "number", optional: true, description: "Response times: business minutes to a first reply." },
        hours: { type: "number", optional: true, description: "Visit reviews: hours after a visit is done." },
        until: { type: "string", optional: true, max: 10, description: "Pause only: resume by itself on this date, YYYY-MM-DD (\"pause until Monday\")." },
        reason: { type: "string", optional: true, max: 300 },
      },
    },
    preview: async (ctx, args) => {
      const objective = await objectiveFor(ctx, args.objectiveId);
      if (!objective) return refused("There is no such objective in this company.");
      const bindsTo = stableHash({ objective: objective._id, revision: objective.revision, state: objective.state, args });
      const title = seesAmounts(objective, ctx.role) ? objective.title : maskMoney(objective.title);
      if (args.action === "pause") return { status: "needs_approval", preview: { summary: `Pause "${title}"${typeof args.until === "string" && args.until ? ` until ${args.until}` : ""}`, lines: ["Agent work for it stops at its next step.", ...(typeof args.until === "string" && args.until ? ["It resumes by itself at the start of that day, on the same plan."] : []), "Anything already sent stays sent; other agent work carries on."], bindsTo } };
      if (args.action === "resume") return { status: "needs_approval", preview: { summary: `Resume "${title}"`, lines: ["The team picks up from where it stopped, on the same plan."], bindsTo } };
      if (args.action === "stop") return { status: "needs_approval", preview: { summary: `Stop "${title}"`, lines: ["The objective ends. Nothing it touched is cancelled: bookings, recurring plans, applicants, cleaners and anything already sent stay as they are."], bindsTo } };
      try {
        const dry = await reviseObjective(ctx, access(ctx), { objectiveId: objective._id, revision: objective.revision, change: changeFrom(args), reason: String(args.reason ?? "Changed in chat") });
        return { status: "needs_approval", preview: { summary: `Change "${title}"`, lines: [...dry.changes, ...dry.effects], bindsTo } };
      } catch (error) {
        return refused(words(error, "That change isn't possible."));
      }
    },
    run: async (ctx, args) => {
      const objective = await objectiveFor(ctx, args.objectiveId);
      if (!objective) return refused("There is no such objective in this company.");
      const who = access(ctx);
      try {
        if (args.action === "pause") await pauseObjective(ctx, who, { objectiveId: objective._id, note: typeof args.reason === "string" ? args.reason : undefined, until: typeof args.until === "string" && args.until ? args.until : undefined });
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
    ...(typeof args.target === "number" ? { target: args.target } : typeof args.amount === "number" ? { target: Math.round(args.amount * 100) } : {}),
    ...(typeof args.allowDiscounts === "boolean" ? { allowDiscounts: args.allowDiscounts } : {}),
    ...(typeof args.discountCeiling === "number" ? { discountCeiling: args.discountCeiling } : {}),
    ...(typeof args.date === "string" && args.date ? { deadline: { kind: "date" as const, date: args.date } } : typeof args.days === "number" ? { deadline: { kind: "days" as const, days: args.days } } : {}),
    ...(typeof args.minWeekdays === "number" ? { minWeekdays: args.minWeekdays } : {}),
    ...(typeof args.leadHours === "number" ? { leadHours: args.leadHours } : {}),
    ...(typeof args.minutes === "number" ? { minutes: args.minutes } : {}),
    ...(typeof args.hours === "number" ? { hours: args.hours } : {}),
  };
}
