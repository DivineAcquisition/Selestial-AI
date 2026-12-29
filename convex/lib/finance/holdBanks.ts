/**
 * Asking a provider to place, collect or release a hold, and reading one back (docs/finance/payment-protection.md). Both answer in
 * the same words, so what happens next never depends on which one it is. Nothing here decides anything or writes anything down.
 *
 * The rules are the same for both: a request that may have been made is looked for before it is made again, it is asked again only
 * under its own key, and an answer that didn't arrive is "lost", never a no.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { REFUSAL_WORDS } from "./holdRules";
import { authLost, cancelPayment, completePayment, createPayment, findPayment, getPayment, lowerPayment, squareCardLabel, feeOf, type Answer as SquareAnswer, type RawPayment, type SquareConfig } from "./square";
import { captureHold, holdFacts, listHolds, placeHold, releaseHold, retrievePaymentIntent, type Answer, type HoldAnswer, type RawPaymentIntent } from "./stripe";

/** One request, as the worker that took it reads it. */
export type Claim = {
  kind: Doc<"holdOperations">["kind"];
  provider: "stripe" | "square";
  square?: { connectionId: Id<"squareConnections">; locationId: string };
  /** When the request was written down. */
  since: number;
  /** Nobody asked the provider yet. */
  first: boolean;
  /** Asked so long ago that the provider no longer replays its first answer. */
  late: boolean;
  accountId: string;
  requestKey: string;
  amountCents: number;
  intentId: string | null;
  onSession: boolean;
  customerId: string | null;
  paymentMethodId: string | null;
  description: string;
  tags: { operationId: string; holdId: string; companyId: string; invoiceId: string };
};

export type Asked =
  | { kind: "answer"; answer: HoldAnswer }
  /** `held`: refused, and the provider still holds the money. */
  | { kind: "refused"; status: number; code: string | null; message: string; declineCode?: string; adviceCode?: string; held?: HoldAnswer }
  | { kind: "lost" }
  /** The provider has no record of it, long after it was asked. */
  | { kind: "never" }
  /** The customer has to approve it on their page. */
  | { kind: "opened"; intentId: string; clientSecret: string };

export type Bank = { place: (claim: Claim) => Promise<Asked>; finish: (claim: Claim) => Promise<Asked>; read: (accountId: string, intentId: string) => Promise<Asked> };

// ── Stripe ───────────────────────────────────────────────────────────────────────────────────────────

const toResult = (answer: Answer<RawPaymentIntent>): Asked =>
  answer.kind === "ok"
    ? { kind: "answer", answer: holdFacts(answer.data) }
    : answer.kind === "unavailable"
      ? { kind: "lost" }
      : { kind: "refused", status: answer.status, code: answer.code, message: answer.message, ...(answer.declineCode ? { declineCode: answer.declineCode } : {}), ...(answer.adviceCode ? { adviceCode: answer.adviceCode } : {}) };

async function place(claim: Claim): Promise<Asked> {
  if (!claim.customerId || (!claim.onSession && !claim.paymentMethodId)) return { kind: "refused", status: 400, code: "resource_missing", message: REFUSAL_WORDS.no_card };
  // Asked before: it is looked for first, because the answer that was lost may be a hold.
  if (!claim.first) {
    const list = await listHolds(claim.accountId, claim.customerId);
    if (list.kind === "unavailable") return { kind: "lost" };
    const made = list.kind === "ok" ? list.data.data.find((pi) => pi.metadata?.selestial_hold_operation === claim.tags.operationId) : undefined;
    if (made && claim.onSession && made.status !== "requires_capture" && made.status !== "succeeded") {
      // The customer's time to approve it is over. It is ended at Stripe first, so it can't be approved after this is written.
      const ended = toResult(await releaseHold({ accountId: claim.accountId, intentId: made.id, requestKey: `${claim.requestKey}-tidy` }));
      if (ended.kind !== "answer" || ended.answer.status !== "released") return { kind: "lost" };
      return { kind: "refused", status: 402, code: "authentication_required", message: "The hold wasn't approved in time." };
    }
    if (made) return { kind: "answer", answer: holdFacts(made) };
    if (claim.late) return { kind: "never" };
  }
  const answer = await placeHold({ accountId: claim.accountId, requestKey: claim.requestKey, amountCents: claim.amountCents, customerId: claim.customerId, ...(claim.onSession ? {} : { paymentMethodId: claim.paymentMethodId! }), description: claim.description, tags: claim.tags, onSession: claim.onSession });
  if (claim.onSession && answer.kind === "ok" && answer.data.client_secret && ["requires_payment_method", "requires_confirmation", "requires_action"].includes(answer.data.status)) return { kind: "opened", intentId: answer.data.id, clientSecret: answer.data.client_secret };
  const result = toResult(answer);
  // A payment the bank refused stays open at Stripe with nothing reserved. It is closed, so nothing can ever finish it.
  const left = answer.kind === "refused" ? answer.intentId : result.kind === "answer" && ["declined", "needs_customer"].includes(result.answer.status) ? result.answer.intentId : undefined;
  if (left) await releaseHold({ accountId: claim.accountId, intentId: left, requestKey: `${claim.requestKey}-tidy` });
  return result;
}

/** Collects or releases. Asked again, or refused, the hold is read first: it can only ever be collected once. */
async function finish(claim: Claim): Promise<Asked> {
  const intentId = claim.intentId;
  if (!intentId) return { kind: "never" };
  const read = async () => toResult(await retrievePaymentIntent(claim.accountId, intentId));
  if (!claim.first) {
    const now = await read();
    if (now.kind !== "answer" || now.answer.status !== "held") return now;
  }
  const result = toResult(claim.kind === "capture" ? await captureHold({ accountId: claim.accountId, intentId, amountCents: claim.amountCents, requestKey: claim.requestKey }) : await releaseHold({ accountId: claim.accountId, intentId, requestKey: claim.requestKey }));
  if (result.kind !== "refused") return result;
  const now = await read();
  if (now.kind === "lost") return now;
  if (now.kind === "answer" && now.answer.status !== "held") return now;
  return now.kind === "answer" ? { ...result, held: now.answer } : result;
}

export const stripeBank: Bank = { place, finish, read: async (accountId, intentId) => toResult(await retrievePaymentIntent(accountId, intentId)) };

// ── Square ───────────────────────────────────────────────────────────────────────────────────────────

/** Square's reasons, in the words the shared rules know (holdRules.refusalOf). Square doesn't say which may be tried again, so only the ones that pass by themselves are. */
const REASONS: Record<string, string> = { INSUFFICIENT_FUNDS: "insufficient_funds", TRANSACTION_LIMIT: "card_velocity_exceeded", CARD_DECLINED_VERIFICATION_REQUIRED: "authentication_required", CARD_EXPIRED: "expired_card", INVALID_EXPIRATION: "expired_card", CVV_FAILURE: "incorrect_cvc", ADDRESS_VERIFICATION_FAILURE: "incorrect_zip" };
/** The saved card itself is gone, at Square. */
const NO_CARD = new Set(["NOT_FOUND", "CARD_NOT_FOUND", "CUSTOMER_NOT_FOUND", "MISSING_REQUIRED_PARAMETER"]);

export function squareRefusal(answer: { status: number; code: string | null; message: string }): Extract<Asked, { kind: "refused" }> {
  const code = answer.code ?? "";
  if (NO_CARD.has(code)) return { kind: "refused", status: 400, code: "resource_missing", message: answer.message };
  const account = answer.status === 401 || answer.status === 403 || /LOCATION|MERCHANT|SCOPE|UNAUTHORIZED|FORBIDDEN/.test(code);
  // Any other answer about the card is the bank's no. What isn't about the card is the request's fault, and says so.
  const card = /DECLINE|CARD|FUNDS|LIMIT|EXPIR|CVV|ADDRESS_VERIFICATION|PAN_|VOICE|ACCOUNT|PIN_/.test(code);
  return { kind: "refused", status: account ? 403 : card ? 402 : answer.status, code: account ? "account_invalid" : code || null, message: answer.message, ...(!account && card ? { declineCode: REASONS[code] ?? "generic_decline" } : {}) };
}

const usd = (money: { amount?: number; currency?: string } | undefined) => (typeof money?.amount === "number" ? money.amount : 0);

/** What Square says about one payment that waits to be completed, in Selestial's words. */
export function squareFacts(payment: RawPayment, livemode: boolean): HoldAnswer {
  const until = payment.delayed_until ? Date.parse(payment.delayed_until) : NaN;
  const amount = usd(payment.amount_money);
  const status: HoldAnswer["status"] = payment.status === "APPROVED" ? "held" : payment.status === "COMPLETED" ? "captured" : payment.status === "CANCELED" ? "released" : payment.status === "FAILED" ? "declined" : "processing";
  const fee = feeOf(payment);
  return {
    intentId: payment.id ?? "",
    status,
    amountCents: amount,
    // Less than was asked for is never taken for all of it.
    capturableCents: status === "held" ? (payment.approved_money ? Math.min(amount, usd(payment.approved_money)) : amount) : 0,
    receivedCents: status === "captured" ? amount : 0,
    currency: (payment.amount_money?.currency ?? "").toLowerCase(),
    livemode,
    ...(status === "held" && Number.isFinite(until) ? { captureBefore: until } : {}),
    ...(squareCardLabel(payment.card_details?.card) ? { methodLabel: squareCardLabel(payment.card_details?.card) } : {}),
    ...(fee !== null ? { feeCents: fee } : {}),
    ...(payment.customer_id ? { customerId: payment.customer_id } : {}),
    ...(payment.reference_id ? { operationId: payment.reference_id } : {}),
    ...(status === "declined" ? { problem: "The card was declined." } : {}),
  };
}

/** `lostAccess`: told once when Square no longer accepts the company's authorization. */
export function squareBank(config: SquareConfig, token: string, locationId: string, lostAccess: () => Promise<void>): Bank {
  const livemode = config.environment === "production";
  const heard = async (answer: SquareAnswer<{ payment?: RawPayment }>): Promise<Asked> => {
    if (answer.kind === "ok") return answer.data.payment?.id ? { kind: "answer", answer: squareFacts(answer.data.payment, livemode) } : { kind: "lost" };
    if (answer.kind === "unavailable") return { kind: "lost" };
    // The key was used for this request in slightly different words: Square has it from an earlier try. Never a no.
    if (answer.code === "IDEMPOTENCY_KEY_REUSED") return { kind: "lost" };
    if (authLost(answer)) await lostAccess();
    return squareRefusal(answer);
  };
  const read = async (id: string) => heard(await getPayment(config, token, id));
  return {
    read: (_account, id) => read(id),
    async place(claim) {
      if (!claim.customerId || !claim.paymentMethodId) return { kind: "refused", status: 400, code: "resource_missing", message: REFUSAL_WORDS.no_card };
      // Asked before: looked for first. Square lists a new payment some seconds late, so not finding it only means asking again with the same key.
      if (!claim.first) {
        const made = await findPayment(config, token, { reference: claim.tags.operationId, locationId, since: claim.since - 60_000 });
        if (made === "unknown") return { kind: "lost" };
        if (made) return made.status === "FAILED" ? { kind: "refused", status: 402, code: "GENERIC_DECLINE", message: "The card was declined.", declineCode: "generic_decline" } : { kind: "answer", answer: squareFacts(made, livemode) };
        if (claim.late) return { kind: "never" };
      }
      return heard(await createPayment(config, token, { key: `ha-${claim.tags.operationId}`, source: claim.paymentMethodId, customerId: claim.customerId, locationId, amountCents: claim.amountCents, reference: claim.tags.operationId, note: claim.description, hold: true, byCustomer: false }));
    },
    async finish(claim) {
      const id = claim.intentId;
      if (!id) return { kind: "never" };
      const raw = await getPayment(config, token, id);
      const now = await heard(raw);
      if (now.kind !== "answer" || now.answer.status !== "held" || raw.kind !== "ok") return now;
      let version = raw.data.payment?.version_token;
      if (claim.kind === "capture" && now.answer.amountCents !== claim.amountCents) {
        // Completing takes no amount, so what isn't owed is let go first. A card that doesn't allow it is left as it is, for a person.
        if (now.answer.amountCents < claim.amountCents) return { kind: "refused", status: 400, code: "AMOUNT_TOO_HIGH", message: "Less is held than is being collected.", held: now.answer };
        const lowered = await lowerPayment(config, token, { key: `hl-${claim.tags.operationId}`, paymentId: id, amountCents: claim.amountCents, version });
        const after = await heard(lowered);
        if (after.kind === "refused") return { ...after, message: `Square couldn't lower the hold to what is owed. ${after.message}`, held: now.answer };
        if (after.kind !== "answer" || lowered.kind !== "ok") return after;
        if (after.answer.amountCents !== claim.amountCents) return { kind: "refused", status: 400, code: "AMOUNT_UNCHANGED", message: "Square kept another amount than the one asked for.", held: after.answer };
        version = lowered.data.payment?.version_token;
      }
      const done = await heard(claim.kind === "capture" ? await completePayment(config, token, id, version) : await cancelPayment(config, token, id));
      if (done.kind !== "refused") return done;
      const left = await read(id);
      if (left.kind !== "answer" || left.answer.status !== "held") return left;
      return { ...done, held: left.answer };
    },
  };
}
