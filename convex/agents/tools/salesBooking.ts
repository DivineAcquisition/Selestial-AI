/**
 * Sales publishing a booking form it built (production, December 2026: asked twice to "create a booking form", Sales
 * answered that building and publishing happen only on the Booking Forms page).
 *
 * Sales creates and edits the draft through use_app_action (create_booking_experience, edit_booking_experience: the
 * builder's own functions). Publishing is this tool, and it always waits for the Owner's approval
 * (sales.publish_booking_form is fixed at propose): the same full publish check the builder runs, as one new version.
 */
import type { UserIdentity } from "convex/server";
import { publishDefinition } from "../../bookingExperiences";
import type { MemberAccess } from "../../lib/builders";
import { stableHash } from "../../lib/chat/fields";
import { defineTool, type AgentTool } from "../runtime/tool";
import { idField, own } from "./common";
import { ownerOf } from "./workspace";

export const SALES_BOOKING_TOOLS: AgentTool[] = [
  defineTool({
    name: "publish_booking_form",
    agent: "sales",
    description: "Publish a booking form (booking experience) you prepared, so customers can book from it. The Owner always approves first. Build or change it before this with use_app_action (create_booking_experience, edit_booking_experience).",
    risk: "internal_write",
    action: "sales.publish_booking_form",
    input: { type: "object", properties: { experienceId: idField("booking experience") } },
    async review(ctx, input) {
      const experience = await own(ctx, "bookingExperiences", input.experienceId);
      if (!experience) return { summary: "Publish a booking form", refuse: "There is no such booking form." };
      if (experience.status === "archived") return { summary: `Publish "${experience.name}"`, refuse: "That booking form is archived. Restore it on the Booking Forms page first." };
      return { summary: `Publish the booking form "${experience.name}" so customers can book from it`, propose: "Publishing a booking form is the Owner's decision.", ownerOnly: true, bindsTo: stableHash([experience.name, experience.draft]) };
    },
    async execute(ctx, input) {
      const experience = await own(ctx, "bookingExperiences", input.experienceId);
      if (!experience) return { ok: false, why: "There is no such booking form." };
      const owner = await ownerOf(ctx);
      if (!owner) return { ok: false, why: "The company has no Owner on record." };
      const access = { ...ctx, identity: {} as UserIdentity, member: owner, company: ctx.company, companyId: ctx.run.companyId, role: "owner" as const } as unknown as Parameters<typeof publishDefinition>[0] & MemberAccess;
      try {
        const { version } = await publishDefinition(access, experience, experience.draft, "Published by Sales with the Owner's approval.");
        return { ok: true, summary: `Published "${experience.name}" (version ${version})`, result: { version } };
      } catch (error) {
        const data = (error as { data?: { message?: unknown } }).data;
        return { ok: false, why: typeof data?.message === "string" ? data.message : error instanceof Error ? error.message : "It couldn't be published." };
      }
    },
  }),
];
