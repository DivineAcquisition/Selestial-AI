/**
 * Team objective: several agents work one goal, in order (docs/presenter/02-scenarios.md, Team objective).
 *
 * The Owner asks for more recurring revenue with the team. The plan is the product's own (lib/objectives/plan.ts
 * teamFor), with the step order from lib/objectives/graph.ts: Sales and Retention start together, Marketing prepares
 * demand, Dispatch's capacity check is read from the schedule, and Marketing's launch waits on that check, a
 * checkpoint and an open gap. The presenter starts the plan, sets the ad planning ceiling and books the recurring
 * plan that moves the result, each in the product. Advance only reads where the objective stands.
 *
 * Nothing here is faked: a step reads "waiting" because the plan says so, and the result moves only when a real
 * recurring booking is counted. Marketing never turns ads on or spends: that needs its own ad-spend authorization.
 */
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { Kit, Scenario } from "../kit";

async function objective(kit: Kit) {
  const id = kit.refs.objectiveId as Id<"objectives"> | undefined;
  if (!id) return null;
  return kit.ctx.runQuery(internal.presenterTeam.objectiveState, { companyId: kit.companyId, runId: kit.runId, objectiveId: id });
}

const open = (refs: Record<string, string>) => (refs.objectiveId ? `/app/objectives/${refs.objectiveId}` : "/app/objectives");

export const teamScenario: Scenario = {
  id: "team",
  title: "Team objective: Sales, Retention, Dispatch and Marketing on one goal",
  summary: "The Owner asks for more recurring revenue; Sales and Retention start together, Dispatch confirms room, Marketing waits for the checkpoint and the Owner's budget, and the result moves on a real booking.",
  agents: ["Sales", "Retention", "Dispatch", "Marketing"],
  setup: async (kit) => {
    const request = { kind: "sales.net_recurring" as const, mode: "add" as const, amountCents: 300_000, deadline: { kind: "days" as const, days: 90 }, team: true, focus: ["former_customers" as const] };
    const { objectiveId } = await kit.ctx.runMutation(api.objectives.saveDraft, { companyId: kit.companyId, request, requestKey: `presenter-team-${kit.runId}-${Date.now()}` });
    kit.remember("objectiveId", objectiveId);
    return "Drafted a team objective: $3,000 more recurring revenue a month within 90 days, former customers first. It waits for the Owner to read the plan and start it.";
  },
  steps: [
    {
      key: "start",
      title: "The Owner reads the plan and starts it",
      who: "presenter",
      explain: "Open the objective, read who does what and in what order, then start it. Nothing runs before you do.",
      open,
      done: async (kit) => (await objective(kit))?.state === "active",
    },
    {
      key: "together",
      title: "Sales and Retention start together",
      who: "agent",
      explain: "Independent steps start at once: Sales works open quotes, Retention keeps current customers, and Marketing prepares demand for approval.",
      open,
      done: async (kit) => {
        const now = await objective(kit);
        return Boolean(now && now.agents.includes("sales") && now.agents.includes("retention"));
      },
    },
    {
      key: "capacity",
      title: "Dispatch confirms there is room",
      who: "agent",
      explain: "Dispatch's check reads the schedule for open cleaner time over the next two weeks. It changes nothing.",
      open,
      done: async (kit) => (await objective(kit))?.steps.capacity?.state === "completed",
    },
    {
      key: "waits",
      title: "Marketing's launch waits",
      who: "agent",
      explain: "Launch depends on Dispatch's check, a 14-day checkpoint that gives open quotes and returning customers their chance first, and a gap still open. It shows as waiting, with the reason.",
      open,
      done: async (kit) => (await objective(kit))?.steps.launch?.state === "waiting",
    },
    {
      key: "budget",
      title: "The Owner sets the ad planning ceiling",
      who: "presenter",
      explain: "On the objective, choose Change, set an ad planning ceiling, preview and confirm. Marketing plans within it; turning ads on and spending still need their own authorization.",
      open,
      done: async (kit) => ((await objective(kit))?.revision ?? 1) > 1,
    },
    {
      key: "result",
      title: "A recurring plan is booked and the result moves",
      who: "presenter",
      explain: "Book a recurring plan for a client in Sales. The objective counts it once, whichever agent helped.",
      open: () => "/app/agents/sales/pipeline",
      done: async (kit) => ((await objective(kit))?.actual ?? 0) > 0,
    },
  ],
};
