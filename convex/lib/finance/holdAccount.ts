/**
 * Which account a hold is on, and the card it uses there, whichever provider keeps it (docs/finance/payment-protection.md). The
 * rest of Payment Protection asks here and never reads a provider's own fields.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { currentSquareConnection } from "./squareState";
import { currentStripeAccount } from "./stripeState";

export type HoldProvider = "stripe" | "square";
export const PROVIDER_NAME: Record<HoldProvider, string> = { stripe: "Stripe", square: "Square" };

/** `accountId`: Stripe's account, or Square's merchant. */
export type HoldAccount = { provider: HoldProvider; accountId: string; livemode: boolean; square?: { connectionId: Id<"squareConnections">; locationId: string } };
export type HoldCard = HoldAccount & { customerId?: string; paymentMethodId?: string; methodLabel?: string };

type Permission = Doc<"paymentAuthorizations">;

export function cardOf(permission: Pick<Permission, "stripe" | "square">): HoldCard {
  const { square, stripe } = permission;
  if (square) return { provider: "square", accountId: square.merchantId, livemode: square.livemode, square: { connectionId: square.connectionId, locationId: square.locationId }, customerId: square.customerId, paymentMethodId: square.cardId, methodLabel: square.methodLabel };
  if (!stripe) throw new Error("A permission names no account.");
  return { provider: "stripe", accountId: stripe.accountId, livemode: stripe.livemode, customerId: stripe.customerId, paymentMethodId: stripe.paymentMethodId, methodLabel: stripe.methodLabel };
}

/** A new permission's fields for an account, before there is a card. */
export function accountFields(account: HoldAccount): Pick<Permission, "stripe" | "square"> {
  return account.square ? { square: { ...account.square, merchantId: account.accountId, livemode: account.livemode } } : { stripe: { accountId: account.accountId, livemode: account.livemode } };
}

/** The same permission with this card. */
export function withCard(permission: Pick<Permission, "stripe" | "square">, card: { customerId?: string; paymentMethodId?: string; methodLabel?: string }): Pick<Permission, "stripe" | "square"> {
  const label = card.methodLabel ? { methodLabel: card.methodLabel } : {};
  if (permission.square) return { square: { ...permission.square, ...(card.customerId ? { customerId: card.customerId } : {}), ...(card.paymentMethodId ? { cardId: card.paymentMethodId } : {}), ...label } };
  return { stripe: { ...permission.stripe!, ...(card.customerId ? { customerId: card.customerId } : {}), ...(card.paymentMethodId ? { paymentMethodId: card.paymentMethodId } : {}), ...label } };
}

/** Whether Selestial can still reach the account this money is held on. Another one, even the same company's, isn't used instead. */
export async function stillReached(ctx: QueryCtx | MutationCtx, hold: Pick<Doc<"paymentHolds">, "companyId" | "provider" | "accountId" | "livemode">): Promise<boolean> {
  if (hold.provider === "square") {
    const connection = await currentSquareConnection(ctx, hold.companyId, hold.livemode ? "production" : "sandbox");
    return Boolean(connection && connection.merchantId === hold.accountId && ["ready", "needs_location"].includes(connection.status));
  }
  const live = await currentStripeAccount(ctx, hold.companyId);
  return Boolean(live && live.accountId === hold.accountId && live.livemode === hold.livemode && live.status !== "disconnected");
}
