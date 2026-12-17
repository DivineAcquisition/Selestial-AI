"use server";

/**
 * Sending and revoking invitations for Demo Access (docs/environments/03-access.md). Only an internal site (the demo
 * or the sandbox build) does this, through its OWN sign-in service: the demo's Clerk application invites people to
 * the demo, the sandbox's to the sandbox. A production build refuses before anything else happens.
 *
 * The backend decides every time. This server asks the backend, as the signed-in Founder, for the invitation it may
 * send (api.internalAccess.invitationFor: Founders only, invited people only), sends it, and records it. The demo
 * backend itself never reaches the network, so it cannot send the invitation; this server can, and only this.
 * Every send is one Founder's click. Nothing here runs on a schedule.
 */
import { auth, clerkClient } from "@clerk/nextjs/server";
import { ConvexHttpClient } from "convex/browser";
import { headers } from "next/headers";

import { internalBuild } from "@/lib/app/internal-build";
import { serverBackendUrl } from "@/lib/app/server-backend";
import { recordToken } from "@/lib/auth/record-token";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

export type InvitationResult = { ok: true; words: string } | { ok: false; words: string };

async function asFounder(): Promise<{ client: ConvexHttpClient; origin: string } | InvitationResult> {
  if (internalBuild() === null) return { ok: false, words: "Invitations are sent from the demo or the sandbox only." };
  const url = serverBackendUrl();
  if (!url) return { ok: false, words: "This site has no backend address." };
  const session = await auth();
  if (!session.userId) return { ok: false, words: "Sign in again, then retry." };
  const token = await recordToken((options) => session.getToken(options), false).catch(() => null);
  if (!token) return { ok: false, words: "Sign in again, then retry." };
  const client = new ConvexHttpClient(url);
  client.setAuth(token);
  const list = await headers();
  const host = list.get("x-forwarded-host") ?? list.get("host") ?? "";
  const origin = process.env.NEXT_PUBLIC_SITE_ORIGIN?.trim() || (host ? `https://${host}` : "");
  return { client, origin };
}

function words(error: unknown): string {
  const data = (error as { data?: unknown })?.data;
  if (typeof data === "string") return data;
  if (data && typeof data === "object" && typeof (data as { message?: unknown }).message === "string") return (data as { message: string }).message;
  return error instanceof Error ? error.message.replace(/^\[CONVEX[^\]]*\]\s*/, "").split("\n")[0] : "Something went wrong.";
}

/** Sends (or sends again) the sign-in service's invitation for one invited person. */
export async function sendInternalInvitation(accessId: string): Promise<InvitationResult> {
  const founder = await asFounder();
  if ("ok" in founder) return founder;
  try {
    const invitation = await founder.client.query(api.internalAccess.invitationFor, { accessId: accessId as Id<"internalAccess"> });
    const clerk = await clerkClient();
    const made = await clerk.invitations.createInvitation({
      emailAddress: invitation.email,
      // A re-send replaces the earlier invitation for the same address.
      ignoreExisting: true,
      notify: true,
      ...(founder.origin ? { redirectUrl: `${founder.origin}/sign-up` } : {}),
      publicMetadata: { internalRole: invitation.role, internalEnvironment: invitation.kind },
    });
    await founder.client.mutation(api.internalAccess.recordInvitation, { accessId: accessId as Id<"internalAccess">, invitationId: made.id });
    return { ok: true, words: `Invitation ${invitation.sends ? "sent again" : "sent"} to ${invitation.email}.` };
  } catch (error) {
    return { ok: false, words: words(error) };
  }
}

/**
 * Suspends, restores or revokes someone. On revoke, an invitation they never accepted is withdrawn too, so its link
 * stops working; their access already ended on the backend whatever the sign-in service answers.
 */
export async function changeInternalAccess(accessId: string, status: "suspended" | "restored" | "revoked"): Promise<InvitationResult> {
  const founder = await asFounder();
  if ("ok" in founder) return founder;
  try {
    const changed = await founder.client.mutation(api.internalAccess.setStatus, { accessId: accessId as Id<"internalAccess">, status });
    if (status === "revoked" && changed.invitationId && !changed.signedIn) {
      const clerk = await clerkClient();
      await clerk.invitations.revokeInvitation(changed.invitationId).catch(() => null);
    }
    return { ok: true, words: status === "revoked" ? `${changed.email} no longer has access.` : status === "suspended" ? `${changed.email} is suspended.` : `${changed.email} is restored.` };
  } catch (error) {
    return { ok: false, words: words(error) };
  }
}
