/**
 * Recruiter's account of a staffing shortage, read from the records: the hours short, the time ready people still have on
 * those days, and who in the pipeline might be ready later with what stands between them and work. The two are never added
 * together, and no number of hires is worked out from an hours-per-hire nobody has given.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { dayWords, forecastCapacity, HORIZON_DAYS } from "../../intelligence/capacity";
import { loadSupply } from "../../lib/booking/capacity";
import { urgentCandidates } from "../../lib/recruiter/urgent";
import { shortHours } from "../collab/journeys";
import { defineTool, type AgentTool } from "../runtime/tool";

const DAY = 86_400_000;
const hours = (minutes: number) => Math.round((minutes / 60) * 10) / 10;

export const STAFFING_TOOLS: AgentTool[] = [
  defineTool({
    name: "assess_staffing",
    agent: "recruiter",
    description: "Read the open staffing shortage against the team and the pipeline: hours short by day, time ready cleaners still have on those days, applicants who could be ready later and what each still needs. It contacts nobody and opens nothing.",
    risk: "read",
    input: { type: "object", properties: {} },
    async execute(ctx) {
      const situation = await ctx.db
        .query("situations")
        .withIndex("by_company_key_status", (q) => q.eq("companyId", ctx.run.companyId).eq("key", "capacity_shortfall").eq("status", "open"))
        .first();
      if (!situation?.capacity) return { ok: false, why: "No staffing shortage is open now." };
      const short = shortHours(situation.capacity);
      const forecast = forecastCapacity(await loadSupply(ctx as QueryCtx, ctx.company, ctx.now, ctx.now + (HORIZON_DAYS + 1) * DAY), ctx.now);
      const days = short.days.map((row) => {
        const day = forecast.days.find((one) => one.day === row.day);
        return { day: dayWords(row.day), hoursShort: row.hours, hoursReadyCleanersStillHave: day ? hours(Math.max(0, day.availableMinutes - day.committedMinutes)) : null };
      });
      const handoff = situation.handoffId ? await ctx.db.get(situation.handoffId) : null;
      const task: Doc<"tasks"> | null = handoff?.taskId ? await ctx.db.get(handoff.taskId) : null;
      const candidates = task ? (await urgentCandidates(ctx, task)).candidates : [];
      const onboarding = await ctx.db
        .query("cleaners")
        .withIndex("by_company_status", (q) => q.eq("companyId", ctx.run.companyId).eq("status", "onboarding"))
        .take(100);
      let onboardingWithHours = 0;
      let statedMinutes = 0;
      for (const person of onboarding) {
        const windows = await ctx.db
          .query("availabilityWindows")
          .withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.run.companyId).eq("cleanerId", person._id as Id<"cleaners">))
          .take(28);
        if (windows.length) onboardingWithHours += 1;
        statedMinutes += windows.reduce((sum, row) => sum + row.endMinute - row.startMinute, 0);
      }
      const outstanding = new Map<string, number>();
      for (const row of candidates) for (const gap of row.readinessGaps) outstanding.set(gap, (outstanding.get(gap) ?? 0) + 1);
      return {
        ok: true,
        summary: `${short.hours} hours short; ${candidates.length} in the pipeline, ${onboarding.length} onboarding`,
        result: {
          uncoveredLaborHours: short.hours,
          days,
          readyCleaners: forecast.cleaners,
          // People who could work later. Their hours are stated, not available, until a person marks them ready.
          maybeLater: { inOnboarding: onboarding.length, whoSaidWhenTheyWork: onboardingWithHours, hoursAWeekTheyStated: onboardingWithHours ? hours(statedMinutes) : null, applicants: candidates.length, byStage: Object.fromEntries([...new Set(candidates.map((row) => row.stage))].map((stage) => [stage, candidates.filter((row) => row.stage === stage).length])) },
          whatIsStillNeeded: [...outstanding.entries()].slice(0, 8).map(([what, people]) => ({ what, people })),
          hoursPerHire: null,
          notKnown: ["How many hours a week a new hire would work isn't recorded, so a number of hires can't be worked out from the hours short.", ...(onboarding.length > onboardingWithHours ? [`${onboarding.length - onboardingWithHours} of the people onboarding ${onboarding.length - onboardingWithHours === 1 ? "hasn't" : "haven't"} said when they work.`] : [])],
        },
      };
    },
  }),
];
