/**
 * Configuration in an agent's own chat. Shared actions (convex/lib/actions) become runtime tools for the agents
 * each action names, so Recruiter prepares its own setup from Recruiter chat with exactly the functions Company
 * Chat and the setup workspace use.
 *
 * Who acts: the person whose message the run works on (agentRuns.requestedBy), read again with their current role
 * and access at every call; for an approved step, the person who approved it. A run the agent started on its own
 * has no person behind it, and nobody is invented for it: every change is refused there.
 *
 * The gate still decides (gate.ts): each change names its catalog action, so the Owner's level for it applies
 * (Off, Ask me first, Act). An action that changes what applicants or customers see is always held for the Owner's
 * approval of its exact preview, whatever the level, and carried out only if the setup is unchanged since.
 */
import { performAction, authorize, type ActionCtx, type AppAction, type Origin } from "../../lib/actions/contract";
import { CONFIGURATION_ACTIONS } from "../../lib/actions/registry";
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { Role } from "../../lib/roles";
import type { Agent } from "../../lib/statuses";
import { MEMORY_TOOLS } from "./memory";
import { defineTool, type AgentTool, type Display, type Review, type ToolCtx } from "../runtime/tool";

const MEMORY_TOOL_NAMES = new Set(MEMORY_TOOLS.map((tool) => tool.name));

/** The person this call acts for, read now, or why there is none. */
async function actorOf(ctx: ToolCtx): Promise<{ ok: true; actx: ActionCtx } | { ok: false; why: string }> {
  const memberId = ctx.approvedBy ?? ctx.run.requestedBy?.memberId;
  const origin: Origin = ctx.run.requestedBy ? { kind: "agent_chat", agent: ctx.run.agent, agentRunId: ctx.run._id } : { kind: "background", agent: ctx.run.agent, agentRunId: ctx.run._id };
  if (!memberId) {
    // No person: authorize() refuses every change from a background origin; a read still needs someone to read for.
    return { ok: false, why: "This changes setup, so it needs a person's request. Agents don't change setup on their own." };
  }
  const member = await ctx.db.get(memberId);
  if (!member || member.companyId !== ctx.company._id) return { ok: false, why: "That person isn't part of this company." };
  const actx = Object.assign(Object.create(null), ctx, { db: ctx.db, scheduler: ctx.scheduler, storage: ctx.storage, auth: ctx.auth, company: ctx.company, member, role: member.role as Role, origin }) as ActionCtx;
  return { ok: true, actx };
}

function displayOf(summary: string, data: Record<string, unknown>, link?: { href: string; label: string }): Display[] {
  const items: { label: string; value: string }[] = [];
  if (typeof data.revision === "number") items.push({ label: "Setup revision", value: String(data.revision) });
  if (typeof data.publicLink === "string") items.push({ label: "Public link", value: data.publicLink });
  if (typeof data.status === "string") items.push({ label: "Status", value: data.status });
  const out: Display[] = [{ kind: "records", items: [{ title: summary.slice(0, 160), ...(link ? { href: link.href, badge: link.label } : {}) }] }];
  if (items.length) out.push({ kind: "stats", items });
  return out;
}

export function runtimeToolFromAction(action: AppAction, agent: Agent): AgentTool {
  const changes = action.risk !== "read";
  return defineTool({
    name: action.tool,
    agent,
    description: action.description,
    input: action.input,
    risk: changes ? "internal_write" : "read",
    ...(changes ? { action: action.catalogAction } : {}),
    async review(ctx, input): Promise<Review> {
      const who = await actorOf(ctx);
      if (!who.ok) return { summary: action.label, refuse: who.why };
      const blocked = authorize(who.actx, action);
      if (blocked) return { summary: action.label, refuse: blocked };
      if (action.approval !== "exact_preview") return { summary: `${action.label} (asked by ${who.actx.member.name || "a manager"})` };
      const shown = await action.preview!(who.actx, input);
      if (!shown.ok) return { summary: action.label, refuse: shown.why };
      const effects = shown.preview.effects;
      const facts = [
        effects.becomesPublic ? "Becomes public." : "Stays private.",
        effects.sendsMessages ? "Sends messages." : "Sends no messages.",
        effects.spendsMoney ? "Spends money." : "Spends no money.",
        ...(effects.irreversible.length ? [`Can't be undone: ${effects.irreversible.join("; ")}`] : []),
      ];
      return {
        summary: [shown.preview.summary, ...shown.preview.lines, ...facts].join("\n").slice(0, 1000),
        propose: "This changes what applicants or customers see, so the Owner approves this exact preview first. It applies only if nothing changed since.",
        ownerOnly: action.minimumRole === "owner",
      };
    },
    async execute(ctx, input) {
      const who = await actorOf(ctx);
      if (!who.ok) return { ok: false, why: who.why };
      const result = await performAction(who.actx, action, input);
      if (!result.ok) return { ok: false, why: result.why };
      const verified = result.verified;
      return {
        ok: true,
        summary: verified && !verified.ok ? `${result.summary} (check: ${verified.detail})` : result.summary,
        result: { ...result.data, ...(result.link ? { link: result.link } : {}), ...(verified ? { verified } : {}) },
        display: displayOf(result.summary, result.data, result.link),
      };
    },
  });
}

/** The configuration tools an agent's runs are offered: the actions that name it. */
export function configurationToolsFor(agent: Agent): AgentTool[] {
  return CONFIGURATION_ACTIONS.filter((action) => action.agents.includes(agent)).map((action) => runtimeToolFromAction(action, agent));
}

const SETUP_TOOLS = new Set(CONFIGURATION_ACTIONS.filter((action) => action.domain === "recruiter").map((action) => action.tool));

/**
 * Whether a finished run was Recruiter setup work only, so the free initial Recruiter setup may pay for it
 * (lib/billing/allowance.ts): Recruiter's run, asked for by a person, that used at least one setup action and no
 * other tool besides its own memory. Anything else it did (reading or writing to applicants) makes it ordinary work.
 */
export async function isSetupRun(ctx: MutationCtx, run: Doc<"agentRuns">): Promise<boolean> {
  if (run.agent !== "recruiter" || !run.requestedBy) return false;
  const steps = await ctx.db
    .query("agentRunSteps")
    .withIndex("by_run_index", (q) => q.eq("runId", run._id))
    .take(500);
  const tools = steps.filter((step) => step.kind === "tool" && step.tool && step.decision !== "invalid");
  if (!tools.some((step) => SETUP_TOOLS.has(step.tool!))) return false;
  return tools.every((step) => SETUP_TOOLS.has(step.tool!) || MEMORY_TOOL_NAMES.has(step.tool!));
}
