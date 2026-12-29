/**
 * Recruiter building the hiring setup itself when there is nothing to send applicants to (the Owner's direction,
 * December 10, 2026: "Recruiter should build the application with the Owner's approval and preference").
 *
 * The role, application questions and message wording are drafted through the workspace tools (look_up
 * recruiter_setup_state, then prepare_draft save_role_draft / edit_application / save_message_wording), the same
 * functions the Owner's Recruiter setup workspace runs, so the workspace shows each change. Pay, contractor or
 * employee, and the number of openings are never chosen for the Owner.
 *
 * Publishing is this tool: it always waits for the Owner's approval of the exact role (recruiter.publish_application
 * is fixed at "propose"), and publishing sends nothing to anyone.
 */
import type { Doc } from "../../_generated/dataModel";
import { agentVerdict } from "../../lib/billing/access";
import { activeOf, ensureSetup, publicLink, publishSetup, readiness, workspaceRevision, type SetupCtx } from "../../lib/recruiter/setupWork";
import { defineTool, type AgentTool, type ToolCtx } from "../runtime/tool";
import { ownerOf } from "./workspace";

async function setupCtx(ctx: ToolCtx): Promise<SetupCtx | null> {
  const owner = await ownerOf(ctx);
  if (!owner) return null;
  return { ...ctx, company: ctx.company, member: owner, role: "owner" as const };
}

export const RECRUITER_SETUP_TOOLS: AgentTool[] = [
  defineTool({
    name: "publish_application",
    agent: "recruiter",
    description:
      "Publish the role and application you prepared, so applicants can apply and you can send them the link. The Owner always approves it first; publishing emails no one. Prepare the role and questions first with prepare_draft (save_role_draft, edit_application), using what the Owner told you and the company's records.",
    risk: "internal_write",
    action: "recruiter.publish_application",
    input: { type: "object", properties: {} },
    async review(ctx) {
      const verdict = agentVerdict(ctx.company, "recruiter");
      if (!verdict.ok) return { summary: "Publish the application", refuse: verdict.message };
      const sctx = await setupCtx(ctx);
      if (!sctx) return { summary: "Publish the application", refuse: "The company has no Owner on record to approve it." };
      const setup = await ensureSetup(sctx);
      const { need, form } = await activeOf(ctx, setup);
      if (!need || !form) return { summary: "Publish the application", refuse: "There is no role and application to publish yet. Prepare them first with prepare_draft (save_role_draft, then edit_application)." };
      if (need.status !== "draft") return { summary: `Publish "${need.title}"`, refuse: `"${need.title}" is already ${need.status === "open" ? "open" : need.status}.` };
      const ready = await readiness(ctx, ctx.company, setup);
      if (ready.blockers.length) return { summary: `Publish "${need.title}"`, refuse: `Not ready to publish yet: ${ready.blockers.join(" ")} Ask the Owner for what's missing (notify_owner), or draft it.` };
      const questions = form.draft.sections.reduce((count, section) => count + section.fields.length, 0);
      return {
        summary: `Publish the "${need.title || "new role"}" application (${questions} question${questions === 1 ? "" : "s"}) and open the role. Nothing is emailed by this.${ready.open.length ? ` Still open: ${ready.open.join(" ")}` : ""}`.slice(0, 600),
        propose: "Publishing an application is always the Owner's decision.",
        ownerOnly: true,
        // The role and questions as they were when this was asked: an edit since is reviewed before it is published.
        bindsTo: `${need._id}:${workspaceRevision(setup, need, form)}`,
      };
    },
    async execute(ctx) {
      const sctx = await setupCtx(ctx);
      if (!sctx) return { ok: false, why: "The company has no Owner on record." };
      const setup = await ensureSetup(sctx);
      const result = await publishSetup(sctx, setup, { via: "agent" });
      if (!result.ok) return { ok: false, why: result.why };
      const { need } = await activeOf(ctx, (await ctx.db.get(setup._id)) as Doc<"recruiterSetups">);
      const link = await publicLink(ctx, ctx.company, need);
      return { ok: true, summary: `Published the application (version ${result.version}) and opened the role`, result: { version: result.version, publicLink: link.url, linkNote: link.why } };
    },
  }),
];
