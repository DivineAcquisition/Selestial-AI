/**
 * Live chat between a company's Owner and Selestial's team, carried by Crisp (docs/support/01-live-chat.md). The
 * conversation lives with Crisp; the only thing here is who the Owner is and the key that opens their conversation.
 */
import { ownerQuery } from "./lib/builders";
import { hmacHex } from "./lib/developer/webhooks";

/**
 * Who is writing, and the private key that brings back this Owner's conversation with us on any device. Whoever holds
 * the key can read the conversation, so it is only ever given to that person, signed in. It is worked out from a secret
 * under words of its own, for one person in one company: nothing is stored, it can't be guessed from an id or an email,
 * and an Owner of two companies has two conversations.
 *
 * Null when there is no secret to make it with, or in a support session: staff must never write as the Owner.
 */
export const identity = ownerQuery({
  args: {},
  handler: async (ctx) => {
    if (ctx.support) return null;
    const secret = process.env.ACTION_LINK_SECRET?.trim();
    if (!secret || secret.length < 32) return null;
    return {
      key: await hmacHex(secret, `selestial.live-chat.v1:${ctx.companyId}:${ctx.member._id}`),
      person: `${ctx.companyId}:${ctx.member._id}`,
      name: ctx.member.name,
      email: ctx.member.email,
      company: ctx.company.name,
    };
  },
});
