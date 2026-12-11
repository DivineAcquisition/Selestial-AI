/**
 * Recruiter's setup workspace in Company Chat (and the setup chat beside the workspace). The tools are adapters
 * over Recruiter's shared setup actions (lib/actions/recruiterSetup.ts): the same functions the workspace's own
 * controls and Recruiter's own chat run, so the role, application and wording change the same way wherever the
 * Owner asks. They never send a message, set pay, raise what Recruiter may do on its own, or decline anyone.
 * Publishing and changing an open role need the Owner's approval of the exact preview.
 *
 * A request from the workspace carries the revision that was on screen when it was asked. A change is
 * refused if something moved since, so a late answer never overwrites newer work.
 */
import type { Doc } from "../../_generated/dataModel";
import { agentVerdict } from "../billing/access";
import { chatToolFromAction } from "../actions/chatAdapter";
import { RECRUITER_SETUP_ACTIONS } from "../actions/recruiterSetup";
import { activeOf, ensureSetup, setRoleOpen, type SetupCtx } from "../recruiter/setupWork";
import type { ChatTool, Outcome, ToolCtx } from "./tools";

const refused = (why: string, data?: Record<string, unknown>): Outcome => ({ status: "refused", why, data });
const LINK = { href: "/app/agents/recruiter/setup", label: "Open the setup workspace" };
const asSetup = (ctx: ToolCtx) => ctx as unknown as SetupCtx;

async function setupOf(ctx: ToolCtx): Promise<Doc<"recruiterSetups">> {
  const conversation = await ctx.db.get(ctx.conversationId);
  if (conversation?.origin?.kind === "recruiter_setup") {
    const setup = await ctx.db.get(conversation.origin.setupId);
    if (setup && setup.companyId === ctx.company._id && setup.createdBy === ctx.member._id) return setup;
  }
  return ensureSetup(asSetup(ctx));
}

export const RECRUITER_SETUP_TOOLS: ChatTool[] = [
  ...RECRUITER_SETUP_ACTIONS.map((action) => chatToolFromAction(action, "recruiter")),
  {
    name: "set_role_paused",
    label: "Pausing the role",
    description: "Pause recruiting for the open role, or resume it. Pausing stops Recruiter inviting or matching applicants for it; people already applying keep their links and nothing already sent is recalled.",
    kind: "write",
    minimumRole: "owner",
    specialist: "recruiter",
    input: { type: "object", properties: { paused: { type: "boolean" } } },
    run: async (ctx, args) => {
      const verdict = agentVerdict(ctx.company, "recruiter");
      if (!verdict.ok) return refused(verdict.message);
      const setup = await setupOf(ctx);
      const { need } = await activeOf(ctx, setup);
      if (!need) return refused("There's no role yet.");
      if (need.status === "draft") return refused("The role isn't published yet, so there is nothing to pause.");
      const to = args.paused === true ? "paused" : "open";
      if (need.status === "closed") return refused("This role is closed. Open a new one instead.");
      await setRoleOpen(asSetup(ctx), need, to, "chat");
      return { status: "done", summary: to === "paused" ? `Paused "${need.title}"` : `Resumed "${need.title}"`, data: { status: to, note: to === "paused" ? "Emails already sent are not recalled." : undefined }, link: LINK };
    },
  },
];

