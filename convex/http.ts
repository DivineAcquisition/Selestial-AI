/**
 * The deployment's HTTP endpoints. Only provider webhooks live here, each verified before it is read
 * (convex/lib/builders.ts `providerWebhook`).
 *
 * POST /webhooks/resend         delivery reports, bounces and complaints for email, and email that arrived for the Sales agent. Needs RESEND_WEBHOOK_SECRET.
 * POST /webhooks/telnyx         delivery reports for texts, texts coming in, and 10DLC registration updates. Needs TELNYX_PUBLIC_KEY.
 * POST /webhooks/quo/<id>       a company's own Quo account: replies, delivery updates, registration changes, signed with that connection's secret.
 * POST /webhooks/autumn         plan, purchase and balance changes from Autumn. Needs AUTUMN_WEBHOOK_SECRET.
 * POST /webhooks/higgsfield     a premium picture or clip finished (creative sets). Needs HF_WEBHOOK_SECRET. Only says where to look: the state is read from Higgsfield.
 * POST /webhooks/cal            Selestial's own demo bookings from Cal.com. Needs CAL_WEBHOOK_SECRET.
 * POST /webhooks/ghl            Selestial's own demo bookings from its GoHighLevel calendar. Secret made in HQ › Sales › Booked calls.
 * POST /webhooks/iclosed?key=…  Selestial's own call bookings from its iClosed scheduler (/ai-team). Needs ICLOSED_WEBHOOK_SECRET.
 *                               Also a hint for the acquisition pipeline, which re-reads the call from iClosed's API.
 * GET  /oauth/google/callback   where Google sends an Owner back after they allowed access: the company's
 *                               Google connection (convex/google.ts) or a Gmail hiring inbox, told apart by the state.
 * GET  /oauth/crm/callback       where HighLevel sends an Owner back after installing Selestial's app (shared by the agents).
 *                                (/oauth/highlevel/callback too, the first address.)
 * POST /webhooks/crm             the Selestial HighLevel app's signed events (/webhooks/highlevel too).
 * POST /webhooks/jobber          Jobber's signed webhooks: a record changed, or an account removed Selestial.
 * GET  /oauth/jobber/callback   where Jobber sends an Owner back after they allowed Selestial to read their clients.
 * GET  /oauth/stripe/callback   where Stripe sends an Owner back after signing in with the account their company already has (Finance).
 * GET  /oauth/square/callback   where Square sends an Owner back after they authorized their Square account (Finance).
 * POST /webhooks/square         payment, refund and authorization events from connected Square accounts, signed
 *                               with SQUARE_WEBHOOK_SIGNATURE_KEY over the exact notification URL and body.
 * POST /webhooks/google/calendar  Calendar push notifications, checked against each channel's own secret token.
 * POST /webhooks/google/pubsub    Gmail and Business Profile notifications through Pub/Sub, with Google's signed OIDC token.
 * POST /webhooks/google/leads     Google Ads lead form leads, with the company's lead key.
 * GET  /webhooks/meta/leadgen     Meta's one-time check of the address. Needs META_WEBHOOK_VERIFY_TOKEN.
 * POST /webhooks/meta/leadgen     a cleaning company's Instant Form leads: signed with the Marketing Meta app's secret over the
 *                               exact body. The lead is written down, Meta is answered, and it is read from Meta afterwards.
 * POST /webhooks/meta/deauthorize   a person removed Selestial in Meta: their connections end.
 * POST /webhooks/meta/data-deletion  a person asked for their Meta data to be deleted. GET shows what was done, by its code.
 * POST /webhooks/pay-release-test  the test payout provider's events (development only). Refused unless
 *                               PAY_RELEASE_TEST_ADAPTER is "on" and signed with PAY_RELEASE_TEST_WEBHOOK_SECRET.
 * POST /notify/unsubscribe       a mail program's own Unsubscribe button on a notice (List-Unsubscribe-Post), with the signed token.
 * GET  /notify/unsubscribe       the same address opened in a browser: sent on to the app's page, which asks first.
 * POST /prospector/unsubscribe   the Unsubscribe button on a Prospector email (List-Unsubscribe-Post), with the thread's key.
 * GET  /prospector/unsubscribe   the opt-out link in a Prospector email: sent on to /p/unsubscribe, which asks first.
 * POST /growth/unsubscribe       a mail program's own Unsubscribe button on a Growth email, with the signed token.
 * GET  /growth/unsubscribe       the same address opened in a browser: sent on to the site's page, which asks first.
 *
 * The Selestial API (convex/developerApi.ts; docs/developer/00-architecture.md) is not a provider webhook: it is
 * the one place customers' and partners' own servers call in, with an API key the Owner made.
 * GET|POST /v1/…                 the API, version 1. Every route, scope and error is in convex/lib/developer/contract.ts.
 */
import { httpRouter } from "convex/server";

import { qualityFileRequestValid } from "./lib/quality/fileLinks";
import { knowledgeFileRequestValid } from "./lib/knowledge/fileLinks";
import { applicantFileRequestValid } from "./lib/recruiter/fileLinks";

import { internal } from "./_generated/api";
import { apiHandler } from "./developerApi";
import { webhookRequest } from "./lib/ai/higgsfield";
import { MAX_BODY_BYTES } from "./lib/developer/contract";
import { retentionInvoiceOf } from "./lib/billing/retention";
import { parseCalEvent, verifyCalSignature } from "./lib/demo/booking";
import { ghlSecretHash, parseGhlEvent } from "./lib/demo/ghl";
import { iclosedSecretOk, parseIclosedEvent } from "./lib/demo/iclosed";
import { signatureValid } from "./lib/finance/release";
import { apiRoute, oauthCallback, oneClickUnsubscribe, providerWebhook, publicStatusRoute, selfCheckRoute, signedFileRoute, signedPersonRequest, webhookChallenge } from "./lib/builders";
import { metaApp } from "./lib/marketing/meta";
import { DEAUTHORIZE_PATH, DELETION_PATH, LEAD_WEBHOOK_PATH, metaAddresses, WEBHOOK_TOKEN } from "./lib/marketing/metaCapabilities";
import { deletionCode, deletionTime, parseLeadNotices, parseSignedRequest, verificationAnswer, verifyMetaSignature } from "./lib/marketing/metaLeads";
import { evidenceRequestValid } from "./lib/texting/evidence";
import { siteOrigin } from "./lib/dispatch/links";
import { exchangeCode, googleApp } from "./lib/recruiter/gmail";
import { parseSquareEvent, squareConfig, verifySquareSignature } from "./lib/finance/square";
import { squareCallback } from "./financeSquare";
import { stripeCallback } from "./stripeSignIn";
import { hashToken, randomToken, seal, unseal } from "./lib/recruiter/secrets";
import { afterConnect, googleRedirectUri, pendingBinding } from "./recruiterMailbox";
import { afterGoogle, pendingBinding as googlePendingBinding } from "./google";
import { jobberCallback } from "./connectors";
import { jobberApp } from "./lib/connectors/jobber";
import { deliveryKey, parseDelivery, verifySignature as verifyJobberSignature } from "./lib/jobber/webhook";
import { quickbooksCallback } from "./quickbooks";
import { highLevelCallback } from "./highlevel";
import { HL_CALLBACK_PATH, HL_LEGACY_CALLBACK_PATH, HL_WEBHOOK_PATH, verifyHighLevel } from "./lib/highlevel/client";
import { exchange as googleExchange, googleApp as googleConnectApp, identityFrom, redirectUri as googleConnectRedirect } from "./lib/google/oauth";
import { endpoints as googleEndpoints } from "./lib/google/platform";
import { googleKeys, pushData, tokenKid, verifyOidc } from "./lib/google/pubsub";
import { clickedEmailId, receivedNotice, verifyWebhook, webhookOutcome } from "./lib/messaging/resend";
import { clerkEvent, isClerkCode } from "./lib/platform/clerk";
import { countSegments } from "./lib/messagingBilling/segments";
import { sendPlatformText } from "./platformSms";
import { parseEvent, signingProvider, verifyBody } from "./lib/agreements/signing";
import { photoRequestValid } from "./lib/dispatch/photoLinks";
import { telnyxEvent, verifyTelnyx } from "./lib/messaging/telnyx";
import { invoiceOfCharge, parseEvent as parseStripeEvent, STRIPE_CALLBACK_PATH, verifyStripeSignature } from "./lib/finance/stripe";
import { parseInvoiceEvent } from "./lib/billing/lock";
import { verifySignature } from "./lib/quo/api";
import { fileRequestValid as supportFileRequestValid, opensInline } from "./lib/support/attachments";
import { fileResponse } from "./lib/files/intake";
import { checkRoute as checkSandboxAi, recordRoute as recordSandboxAi } from "./sandboxAi";

const http = httpRouter();

// The sandbox's live-AI budget, asked by the backend's own network door (lib/presenter/sandboxAi.ts). 404 on every
// other backend and without SANDBOX_AI_SECRET.
http.route({ path: "/sandbox/ai/check", method: "POST", handler: checkSandboxAi });
http.route({ path: "/sandbox/ai/record", method: "POST", handler: recordSandboxAi });

http.route({
  path: "/webhooks/resend",
  method: "POST",
  handler: providerWebhook({
    verify: async (request, body) => {
      const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
      if (!secret) return false;
      return verifyWebhook({ secret, id: request.headers.get("svix-id"), timestamp: request.headers.get("svix-timestamp"), signature: request.headers.get("svix-signature"), body, now: Date.now() });
    },
    handler: async (ctx, body, request) => {
      // An email that arrived at the receiving domain. The notice has no body: it is written down first (once per
      // email, whatever svix-id a retry carries), then fetched, filed and routed in the background (convex/emailInbound.ts).
      const received = receivedNotice(body);
      if (received) {
        await ctx.runMutation(internal.emailInbound.record, received);
        return;
      }
      // Only product news counts clicks, and only that there was one (convex/releaseWorker.ts).
      const clicked = clickedEmailId(body);
      if (clicked) {
        await ctx.runMutation(internal.releaseWorker.clicked, { providerMessageId: clicked });
        return;
      }
      const outcome = webhookOutcome(body);
      if (!outcome) return;
      // The same report delivered twice is recognised by its event id and changes nothing the second time.
      await ctx.runMutation(internal.messaging.receipt, { provider: "resend", eventId: request.headers.get("svix-id")!, providerMessageId: outcome.providerMessageId, outcome: outcome.outcome });
    },
  }),
});

const unsubscribeRoute = oneClickUnsubscribe({
  post: async (ctx, token) => {
    await ctx.runMutation(internal.notifications.oneClick, { token });
  },
  page: (token) => `${siteOrigin()}/n/unsubscribe#${token}`,
});
// Team Pay's test payout provider (convex/payRelease.ts). No live provider exists; see that file.
// Refused unless PAY_RELEASE_TEST_ADAPTER is "on" and the body is signed with PAY_RELEASE_TEST_WEBHOOK_SECRET.
http.route({
  path: "/webhooks/pay-release-test",
  method: "POST",
  handler: providerWebhook({
    verify: async (request, body) =>
      process.env.PAY_RELEASE_TEST_ADAPTER === "on" && (await signatureValid(process.env.PAY_RELEASE_TEST_WEBHOOK_SECRET, body, request.headers.get("x-selestial-test-signature"))),
    handler: async (ctx, body) => {
      let parsed: { id?: unknown; type?: unknown; operationKey?: unknown };
      try {
        parsed = JSON.parse(body);
      } catch {
        return 400;
      }
      if (typeof parsed.id !== "string" || typeof parsed.type !== "string" || typeof parsed.operationKey !== "string") return 400;
      // Applied once per event id, in order, and only to the company that owns the payout.
      await ctx.runMutation(internal.payRelease.applyProviderEvent, { eventId: parsed.id, type: parsed.type, operationKey: parsed.operationKey });
    },
  }),
});
http.route({ path: "/notify/unsubscribe", method: "POST", handler: unsubscribeRoute });
http.route({ path: "/notify/unsubscribe", method: "GET", handler: unsubscribeRoute });

// Prospector's emails (convex/prospectorOptOut.ts): the mail program's one-click POST opts out; a browser is sent to the page, which asks first.
const prospectorUnsubscribe = oneClickUnsubscribe({
  post: async (ctx, token) => {
    await ctx.runMutation(internal.prospectorOptOut.oneClick, { token });
  },
  page: (token) => `${siteOrigin()}/p/unsubscribe#${token}`,
});
http.route({ path: "/prospector/unsubscribe", method: "POST", handler: prospectorUnsubscribe });
http.route({ path: "/prospector/unsubscribe", method: "GET", handler: prospectorUnsubscribe });

/** A company's marketing email (convex/lib/booking/unsubscribe.ts): the mail program's button POSTs; a browser goes to the page, which asks. */
const bookingUnsubscribe = oneClickUnsubscribe({
  post: async (ctx, token) => {
    await ctx.runMutation(internal.bookingPublic.oneClickUnsubscribe, { token });
  },
  page: (token) => `${siteOrigin()}/b/unsubscribe#${token}`,
});
http.route({ path: "/booking/unsubscribe", method: "POST", handler: bookingUnsubscribe });
http.route({ path: "/booking/unsubscribe", method: "GET", handler: bookingUnsubscribe });

/** A Growth email's Unsubscribe (convex/lib/growth/unsubscribe.ts): the mail program's button POSTs; a browser goes to the page. */
const growthUnsubscribeRoute = oneClickUnsubscribe({
  post: async (ctx, token) => {
    await ctx.runMutation(internal.growthUnsubscribe.oneClick, { token });
  },
  page: (token) => `${siteOrigin()}/g/unsubscribe#${token}`,
});
http.route({ path: "/growth/unsubscribe", method: "POST", handler: growthUnsubscribeRoute });
http.route({ path: "/growth/unsubscribe", method: "GET", handler: growthUnsubscribeRoute });

/**
 * Clerk, Selestial's sign-in service (docs/sms/00-architecture.md §4.6). Needs CLERK_WEBHOOK_SECRET (Svix,
 * "whsec_…"). `sms.created` with "Delivered by Clerk" turned off for its template: Selestial texts Clerk's own
 * words (the code included) from its code sender, after its limits. The words go straight to Telnyx from
 * here and are never stored or logged. Clerk keeps the code, checks it, and makes the session: a text
 * Selestial delivers grants nothing by itself.
 */
http.route({
  path: "/webhooks/clerk",
  method: "POST",
  handler: providerWebhook({
    verify: async (request, body) => {
      const secret = process.env.CLERK_WEBHOOK_SECRET?.trim();
      if (!secret) return false;
      return verifyWebhook({ secret, id: request.headers.get("svix-id"), timestamp: request.headers.get("svix-timestamp"), signature: request.headers.get("svix-signature"), body, now: Date.now() });
    },
    handler: async (ctx, body, request) => {
      const event = clerkEvent(body);
      if (event.kind !== "sms" || event.deliveredByClerk) return;
      // Clerk's security notices (password changed, passkey added or removed) carry no code: they go from the
      // notice sender, kept as Selestial's own security notice. Only codes go from the code sender.
      if (!isClerkCode(event.slug, event.message)) {
        // A password, passkey or factor change on an account: filed for the staff Security view by its kind only.
        await ctx.runMutation(internal.securityEvents.note, { signal: "sign_in.account_notice", detail: event.slug.slice(0, 80), ...(event.userId ? { account: event.userId } : {}) }).catch(() => undefined);
        await ctx.runMutation(internal.platformSms.queueNotice, { kind: "security_notice", reason: event.slug, dedupeKey: `clerk:${request.headers.get("svix-id")!}`, to: event.to, body: event.message, ...(event.userId ? { userId: event.userId } : {}) });
        return;
      }
      const decision = await ctx.runMutation(internal.platformSms.codeRequested, { deliveryId: request.headers.get("svix-id")!, to: event.to, ...(event.userId ? { userId: event.userId } : {}), reason: event.slug, segments: countSegments(event.message).segments });
      if (decision.decision === "send") await sendPlatformText(ctx, { id: decision.id, to: event.to, body: event.message, sender: decision.sender });
    },
  }),
});

/**
 * Autumn tells Selestial something changed for a customer. The body only says who; the record itself is
 * read back from Autumn, so a webhook can never grant anything by what it claims.
 */
http.route({
  path: "/webhooks/autumn",
  method: "POST",
  handler: providerWebhook({
    verify: async (request, body) => {
      const secret = process.env.AUTUMN_WEBHOOK_SECRET?.trim();
      if (!secret) return false;
      return verifyWebhook({ secret, id: request.headers.get("svix-id"), timestamp: request.headers.get("svix-timestamp"), signature: request.headers.get("svix-signature"), body, now: Date.now() });
    },
    handler: async (ctx, body, request) => {
      let parsed: { type?: unknown; data?: { customer_id?: unknown; feature_id?: unknown; quantity_granted?: unknown; reason?: unknown; invoice?: { stripe_id?: unknown; hosted_invoice_url?: unknown } } } = {};
      try {
        parsed = JSON.parse(body) as typeof parsed;
      } catch {
        return;
      }
      const customerId = typeof parsed.data?.customer_id === "string" ? parsed.data.customer_id : undefined;
      const data = parsed.data ?? {};
      const str = (value: unknown) => (typeof value === "string" ? value.slice(0, 200) : undefined);
      await ctx.runMutation(internal.billing.webhookReceived, {
        deliveryId: request.headers.get("svix-id")!,
        type: typeof parsed.type === "string" ? parsed.type : "unknown",
        customerId,
        featureId: str(data.feature_id),
        quantity: typeof data.quantity_granted === "number" && Number.isFinite(data.quantity_granted) ? data.quantity_granted : undefined,
        invoiceId: str(data.invoice?.stripe_id),
        invoiceUrl: str(data.invoice?.hosted_invoice_url),
        reason: str(data.reason),
      });
    },
  }),
});

/**
 * Higgsfield says a request finished (Standard Webhooks, signed over the exact body, five-minute freshness). The notice
 * is written down once by its id and only makes Selestial look now: what happened is read from Higgsfield itself.
 */
http.route({
  path: "/webhooks/higgsfield",
  method: "POST",
  handler: providerWebhook({
    verify: async (request, body) => {
      const secret = process.env.HF_WEBHOOK_SECRET?.trim();
      if (!secret) return false;
      return verifyWebhook({ secret, id: request.headers.get("webhook-id"), timestamp: request.headers.get("webhook-timestamp"), signature: request.headers.get("webhook-signature"), body, now: Date.now() });
    },
    handler: async (ctx, body, request) => {
      const requestId = webhookRequest(body);
      if (requestId) await ctx.runMutation(internal.higgsfieldJobs.noticed, { deliveryId: request.headers.get("webhook-id")!.slice(0, 200), requestId });
    },
  }),
});

/**
 * Cal.com, the calendar Selestial's demos are booked on (/book-a-call). Needs CAL_WEBHOOK_SECRET, the secret of
 * the webhook set on that event type (BOOKING_CREATED, BOOKING_REQUESTED, BOOKING_RESCHEDULED,
 * BOOKING_CANCELLED, BOOKING_REJECTED). Only a delivery signed with it is read; it is the only source of a demo
 * booking's details (convex/demoBookings.ts).
 */
http.route({
  path: "/webhooks/cal",
  method: "POST",
  handler: providerWebhook({
    verify: async (request, body) => {
      const secret = process.env.CAL_WEBHOOK_SECRET?.trim();
      if (!secret) return false;
      return verifyCalSignature({ secret, header: request.headers.get("x-cal-signature-256"), body });
    },
    handler: async (ctx, body) => {
      const event = parseCalEvent(body);
      if (event) await ctx.runMutation(internal.demoBookings.webhookReceived, { event });
    },
  }),
});

/**
 * GoHighLevel, the calendar Selestial's demos are booked on (/book-a-call). A GHL workflow's Custom Webhook
 * action posts each booking, reschedule and cancellation with the header `x-selestial-secret`: the secret a
 * Selestial admin created in HQ › Sales › Booked calls. It is checked against the stored hash (convex/demoBookings.ts
 * ghlReceived), so the check needs the database: a delivery without the right secret is answered 401 there.
 */
http.route({
  path: "/webhooks/ghl",
  method: "POST",
  handler: providerWebhook({
    verify: async () => true,
    handler: async (ctx, body, request) => {
      const secretHash = ghlSecretHash(request.headers.get("x-selestial-secret"));
      if (!secretHash) return 401;
      const result = await ctx.runMutation(internal.demoBookings.ghlReceived, { secretHash, event: parseGhlEvent(body) });
      return result === "ok" ? 200 : 401;
    },
  }),
});

/**
 * iClosed, the scheduler on /ai-team for its first seven days (docs/marketing/ai-team-campaign.md). iClosed's
 * webhooks are not signed, so a delivery is read only when it carries ICLOSED_WEBHOOK_SECRET: as the last part of
 * the address iClosed posts to (/webhooks/iclosed?key=<secret>; a query, so failure records, which keep only the
 * path, never hold it), or in the header `x-selestial-secret`. Without the
 * setting every delivery is refused. Call booked, Call rescheduled and Call cancelled each update one booking.
 */
const iclosedWebhook = providerWebhook({
  verify: async (request) => {
    const fromQuery = new URL(request.url).searchParams.get("key");
    return iclosedSecretOk(process.env.ICLOSED_WEBHOOK_SECRET, fromQuery ?? request.headers.get("x-selestial-secret"));
  },
  handler: async (ctx, body) => {
    const event = parseIclosedEvent(body);
    if (!event) return;
    await ctx.runMutation(internal.demoBookings.iclosedReceived, { event });
    // Selestial's acquisition pipeline (docs/sales/acquisition.md): the delivery is only a hint there. The person's
    // calls are read back from iClosed's API with the server-side key before the prospect record changes.
    const email = event.attendeeEmail?.trim().toLowerCase() ?? null;
    if (!email) return;
    const key = `iclosed:${event.uid}:${event.key}`.slice(0, 240);
    const seen = await ctx.runMutation(internal.prospects.inboxSeen, { key, provider: "iclosed", kind: event.status === "cancelled" ? "call cancelled" : "call booked" });
    if (seen === "new") await ctx.scheduler.runAfter(0, internal.iclosedSync.hint, { key, email, contactId: null, inviteeUuid: null, attempt: 0 });
  },
});
http.route({ path: "/webhooks/iclosed", method: "POST", handler: iclosedWebhook });

/**
 * Stripe, Selestial's own account (the one Autumn charges through), needs STRIPE_BILLING_WEBHOOK_SECRET:
 *  - refunds of messaging top-ups: a refunded top-up takes its funds back from the messaging balance, once
 *    per event (convex/messagingFunds.ts).
 *  - disputes (charge.dispute.*): recorded and matched to the company, funds held back, staff told (convex/billingDisputes.ts).
 *  - plan invoices that fail, are paid or are voided (invoice.payment_failed, invoice.paid, invoice.voided,
 *    invoice.marked_uncollectible): the second failed attempt locks the account until it's paid
 *    (convex/billingLock.ts).
 */
http.route({
  path: "/webhooks/stripe-billing",
  method: "POST",
  handler: providerWebhook({
    verify: async (request, body) => {
      const secret = process.env.STRIPE_BILLING_WEBHOOK_SECRET?.trim();
      if (!secret) return false;
      return verifyStripeSignature({ secret, header: request.headers.get("stripe-signature"), body, now: Date.now() });
    },
    handler: async (ctx, body) => {
      // Plan invoices and refunds under an accepted retention offer: what Stripe discounted and collected (convex/cancellation.ts).
      const retained = retentionInvoiceOf(body);
      if (retained) await ctx.runMutation(internal.cancellation.invoiceEvent, retained);
      const invoiceEvent = parseInvoiceEvent(body);
      if (invoiceEvent) {
        // A paid invoice is also looked at for acquisition: read back from Stripe, classified, recorded once (convex/acquisition.ts).
        if (invoiceEvent.type === "invoice.paid") await ctx.runMutation(internal.acquisition.invoicePaidSeen, { eventId: invoiceEvent.eventId, invoiceId: invoiceEvent.invoiceId, stripeCustomerId: invoiceEvent.stripeCustomerId, customerHint: invoiceEvent.customerHint });
        await ctx.runAction(internal.billingLock.received, { event: invoiceEvent });
        return;
      }
      let parsed: { id?: unknown; type?: unknown; created?: unknown; data?: { object?: { invoice?: unknown; amount_refunded?: unknown; currency?: unknown } } } = {};
      try {
        parsed = JSON.parse(body) as typeof parsed;
      } catch {
        return;
      }
      const object = parsed.data?.object;
      // A chargeback on a payment to Selestial: recorded, read back from Stripe, with funds held back and staff told (convex/billingDisputes.ts).
      if (typeof parsed.type === "string" && parsed.type.startsWith("charge.dispute.") && typeof parsed.id === "string") {
        const disputeId = (parsed.data?.object as { id?: unknown } | undefined)?.id;
        if (typeof disputeId === "string") await ctx.runAction(internal.billingDisputes.received, { eventId: parsed.id.slice(0, 100), disputeId: disputeId.slice(0, 100) });
      }
      // A chargeback on a plan payment closed: a lost one reverses the referring partner's commission (convex/partners.ts).
      if (parsed.type === "charge.dispute.closed") {
        const dispute = parsed.data?.object as { id?: unknown; charge?: unknown; payment_intent?: unknown; status?: unknown; amount?: unknown } | undefined;
        if (typeof dispute?.id === "string" && typeof dispute.charge === "string" && typeof dispute.status === "string" && typeof dispute.amount === "number") {
          await ctx.runAction(internal.partners.disputeEvent, { disputeId: dispute.id.slice(0, 100), chargeId: dispute.charge.slice(0, 100), ...(typeof dispute.payment_intent === "string" ? { paymentIntentId: dispute.payment_intent.slice(0, 100) } : {}), status: dispute.status.slice(0, 40), amountCents: Math.round(dispute.amount) });
        }
        return;
      }
      // A partner payout transfer Stripe reversed: the payout is marked returned and its balance is available again (convex/partners.ts).
      if (parsed.type === "transfer.reversed") {
        const transfer = parsed.data?.object as { id?: unknown; amount?: unknown; amount_reversed?: unknown; reversed?: unknown } | undefined;
        // A partial reversal arrives as the same event: the amounts say which it was (convex/partners.ts transferReversed).
        if (typeof transfer?.id === "string")
          await ctx.runMutation(internal.partners.transferReversedEvent, {
            transferId: transfer.id.slice(0, 100),
            ...(typeof transfer.amount === "number" && typeof transfer.amount_reversed === "number" ? { amountCents: Math.round(transfer.amount), reversedCents: Math.round(transfer.amount_reversed), full: transfer.reversed === true } : {}),
          });
        return;
      }
      if (parsed.type !== "charge.refunded" || typeof parsed.id !== "string" || typeof object?.amount_refunded !== "number") return;
      // Newer Stripe API versions (2025-03-31 "basil" on) no longer put the invoice on a charge: it is looked up from the
      // charge's payment, the same way disputes are (convex/lib/finance/stripe.ts invoiceOfCharge). A charge that paid no
      // invoice is not a plan or top-up payment and is ignored, as before.
      const charge = object as { id?: unknown; invoice?: unknown; payment_intent?: unknown };
      const invoiceId =
        typeof charge.invoice === "string"
          ? charge.invoice
          : typeof charge.id === "string"
            ? await invoiceOfCharge(charge.id.slice(0, 100), typeof charge.payment_intent === "string" ? charge.payment_intent.slice(0, 100) : undefined)
            : null;
      if (!invoiceId) return;
      // Refunds stay visible in acquisition records, against the payment they refund (convex/acquisition.ts).
      await ctx.runMutation(internal.acquisition.refundSeen, { eventId: parsed.id.slice(0, 100), invoiceId: invoiceId.slice(0, 100), refundedCents: object.amount_refunded, currency: typeof object.currency === "string" ? object.currency : "usd", at: typeof parsed.created === "number" ? parsed.created * 1000 : Date.now() });
      await ctx.runMutation(internal.messagingFunds.paymentEventReceived, { invoiceId: invoiceId.slice(0, 100), eventId: parsed.id.slice(0, 100), kind: "refund", cents: Math.round(object.amount_refunded) });
    },
  }),
});

/**
 * Stripe Connect: events from the cleaning companies' own Stripe accounts (Finance). The event only says
 * which object changed; financeStripe reads the object back from Stripe, so an event can never set a
 * payment's state by what it claims, and the same event delivered twice changes nothing.
 */
http.route({
  path: "/webhooks/stripe",
  method: "POST",
  handler: providerWebhook({
    verify: async (request, body) => {
      const secret = process.env.STRIPE_CONNECT_WEBHOOK_SECRET?.trim();
      if (!secret) return false;
      return verifyStripeSignature({ secret, header: request.headers.get("stripe-signature"), body, now: Date.now() });
    },
    handler: async (ctx, body) => {
      const event = parseStripeEvent(body);
      if (!event) return;
      await ctx.runMutation(internal.financeStripe.webhookReceived, { event });
    },
  }),
});

/**
 * Stripe: the Owner's browser back from signing in with the account their company already has. Nothing is connected here; the
 * signed-in Owner confirms the business in Finance (convex/stripeSignIn.ts).
 */
http.route({
  path: STRIPE_CALLBACK_PATH,
  method: "GET",
  handler: oauthCallback({ neverMoved: true, handler: (ctx, params) => stripeCallback(ctx, params) }),
});

/**
 * Square: the Owner's browser back from Square's authorization page. Nothing is connected here; the
 * signed-in Owner confirms the business in Finance (convex/financeSquare.ts).
 */
http.route({
  path: "/oauth/square/callback",
  method: "GET",
  handler: oauthCallback({ handler: (ctx, params) => squareCallback(ctx, params) }),
});

/**
 * Square: events from every connected Square account, for one application. The signature covers the exact
 * notification URL registered with Square and the raw body. The event only names an object; it is read back
 * from Square with the company's own token. An event for a Square account no company has connected is noted
 * for Selestial's team (operations checks), never matched by guessing.
 */
http.route({
  path: "/webhooks/square",
  method: "POST",
  handler: providerWebhook({
    verify: async (request, body) => {
      const config = squareConfig();
      return verifySquareSignature({ key: config?.webhookKey ?? null, notificationUrl: config?.webhookUrl ?? null, body, header: request.headers.get("x-square-hmacsha256-signature") });
    },
    handler: async (ctx, body) => {
      const event = parseSquareEvent(body);
      if (!event) return;
      const result = await ctx.runMutation(internal.financeSquarePay.webhookReceived, { event });
      if (result.unmatched) await ctx.runMutation(internal.operations.webhookFailed, { source: "/webhooks/square", detail: `An event (${event.type}) arrived for a Square account no company has connected.` });
    },
  }),
});

http.route({
  path: "/webhooks/telnyx",
  method: "POST",
  handler: providerWebhook({
    verify: async (request, body) => {
      const publicKey = process.env.TELNYX_PUBLIC_KEY?.trim();
      if (!publicKey) return false;
      return verifyTelnyx({ publicKey, signature: request.headers.get("telnyx-signature-ed25519"), timestamp: request.headers.get("telnyx-timestamp"), body, now: Date.now() });
    },
    handler: async (ctx, body) => {
      const event = telnyxEvent(body);
      if (event.kind === "receipt") {
        await ctx.runMutation(internal.messaging.receipt, { provider: "telnyx", eventId: event.eventId, providerMessageId: event.providerMessageId, outcome: event.outcome, problem: event.problem ?? undefined, ...(event.costUnits !== null ? { providerCost: event.costUnits } : {}), ...(event.errorCode ? { errorCode: event.errorCode } : {}), ...(event.beforeCarrier ? { beforeCarrier: true } : {}) });
      } else if (event.kind === "registration") {
        await ctx.runMutation(internal.texting.registrationEvent, { eventId: event.eventId, type: event.type, ...(event.brandId ? { brandId: event.brandId } : {}), ...(event.campaignId ? { campaignId: event.campaignId } : {}), ...(event.phoneNumber ? { phoneNumber: event.phoneNumber } : {}) });
      } else if (event.kind === "inbound") {
        await ctx.runMutation(internal.inbound.telnyxArrived, { eventId: event.eventId, to: event.to, from: event.from, body: event.text, receivedAt: event.receivedAt, ...(event.providerMessageId ? { providerMessageId: event.providerMessageId } : {}), ...(event.parts ? { parts: event.parts } : {}), media: event.media, ...(event.mediaItems.length ? { mediaItems: event.mediaItems } : {}), ...(event.autoresponseType ? { autoresponseType: event.autoresponseType } : {}), ...(event.messagingProfileId ? { messagingProfileId: event.messagingProfileId } : {}) });
      } else if (event.kind === "sent") {
        await ctx.runMutation(internal.demoSequence.textSent, { providerMessageId: event.providerMessageId });
      }
    },
  }),
});

/**
 * GET /photos/<evidence id>?exp=…&sig=…  one crew photo, for an address signed by the deployment that
 * has not expired. Anything else is a plain 404, whatever was wrong with it.
 */
http.route({
  pathPrefix: "/photos/",
  method: "GET",
  handler: signedFileRoute({
    verify: async (request, now) => {
      const url = new URL(request.url);
      const evidenceId = url.pathname.slice("/photos/".length);
      return /^[a-z0-9]{10,64}$/i.test(evidenceId) && photoRequestValid(evidenceId, url.searchParams.get("exp"), url.searchParams.get("sig"), now);
    },
    handler: async (ctx, request, now) => {
      const url = new URL(request.url);
      const storageId = await ctx.runQuery(internal.dispatchViews.photoFile, { evidenceId: url.pathname.slice("/photos/".length) });
      const file = storageId && (await ctx.runQuery(internal.fileChecks.servableFile, { storageId })) ? await ctx.storage.get(storageId) : null;
      if (!file) return null;
      return fileResponse(file, { name: "photo", maxAgeSeconds: (Number(url.searchParams.get("exp")) - now) / 1000 });
    },
  }),
});

/**
 * GET /quality-files/<file id>?exp=…&sig=…  one file uploaded through a Quality link, for an address this
 * deployment signed for someone allowed to see its case. Anything else is a plain 404.
 */
http.route({
  pathPrefix: "/quality-files/",
  method: "GET",
  handler: signedFileRoute({
    verify: async (request, now) => {
      const url = new URL(request.url);
      const fileId = url.pathname.slice("/quality-files/".length);
      return /^[a-z0-9]{10,64}$/i.test(fileId) && qualityFileRequestValid(fileId, url.searchParams.get("exp"), url.searchParams.get("sig"), now);
    },
    handler: async (ctx, request, now) => {
      const url = new URL(request.url);
      const storageId = await ctx.runQuery(internal.qualityLinks.fileStorage, { fileId: url.pathname.slice("/quality-files/".length) });
      const file = storageId && (await ctx.runQuery(internal.fileChecks.servableFile, { storageId })) ? await ctx.storage.get(storageId) : null;
      if (!file) return null;
      return fileResponse(file, { name: "file", maxAgeSeconds: (Number(url.searchParams.get("exp")) - now) / 1000 });
    },
  }),
});

/**
 * GET /knowledge-files/<source id>?exp=…&sig=…  a Company Knowledge original a Manager chose to keep, for an address
 * this deployment signed for them. The source is checked again here: removed, not kept or not cleared by file intake
 * is a plain 404. Served like every other upload: only images and PDFs in place, sandboxed; everything else downloads.
 */
http.route({
  pathPrefix: "/knowledge-files/",
  method: "GET",
  handler: signedFileRoute({
    verify: async (request, now) => {
      const url = new URL(request.url);
      const sourceId = url.pathname.slice("/knowledge-files/".length);
      return /^[a-z0-9]{10,64}$/i.test(sourceId) && knowledgeFileRequestValid(sourceId, url.searchParams.get("exp"), url.searchParams.get("sig"), now);
    },
    handler: async (ctx, request, now) => {
      const url = new URL(request.url);
      const found = await ctx.runQuery(internal.knowledgeSources.fileForLink, { sourceId: url.pathname.slice("/knowledge-files/".length) });
      const file = found ? await ctx.storage.get(found.storageId) : null;
      if (!found || !file) return null;
      return fileResponse(file, { contentType: found.contentType, name: found.label, maxAgeSeconds: (Number(url.searchParams.get("exp")) - now) / 1000 });
    },
  }),
});

/**
 * GET /applicant-files/<document id>?exp=…&sig=…  one applicant file added for an Applicant Brief, for an
 * address signed for an Owner or Manager allowed to see it (a sensitive file: the Owner only). PDFs and
 * photos open inline under a sandboxing policy, with the type Selestial found in the file's own bytes; a
 * Word or text file is downloaded, never rendered. A removed file is a plain 404.
 */
http.route({
  pathPrefix: "/applicant-files/",
  method: "GET",
  handler: signedFileRoute({
    verify: async (request, now) => {
      const url = new URL(request.url);
      const documentId = url.pathname.slice("/applicant-files/".length);
      return /^[a-z0-9]{10,64}$/i.test(documentId) && applicantFileRequestValid(documentId, url.searchParams.get("exp"), url.searchParams.get("sig"), now);
    },
    handler: async (ctx, request, now) => {
      const url = new URL(request.url);
      const found = await ctx.runQuery(internal.applicantBriefs.fileForLink, { documentId: url.pathname.slice("/applicant-files/".length) });
      const file = found ? await ctx.storage.get(found.storageId) : null;
      if (!found || !file) return null;
      const seconds = Math.max(0, Math.floor((Number(url.searchParams.get("exp")) - now) / 1000));
      const inline = found.mimeType === "application/pdf" || found.mimeType === "image/jpeg" || found.mimeType === "image/png";
      const disposition = inline ? "inline" : `attachment; filename="${found.fileName.replace(/[^\w .()-]/g, "_")}"`;
      const headers: Record<string, string> = { "content-type": inline ? found.mimeType : "application/octet-stream", "content-disposition": disposition, "cache-control": `private, max-age=${seconds}`, "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" };
      // Photos under a sandbox. A sandboxed PDF won't open in the browser's own viewer, so a PDF is sent without one.
      if (found.mimeType !== "application/pdf") headers["content-security-policy"] = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox";
      return new Response(file, { status: 200, headers });
    },
  }),
});

/**
 * GET /texting-evidence/<evidence id>?exp=…&sig=…  one texting evidence file, for an address signed by this
 * deployment within the last 15 minutes. Anything else is a plain 404. Never cached beyond its expiry.
 */
http.route({
  pathPrefix: "/texting-evidence/",
  method: "GET",
  handler: signedFileRoute({
    verify: async (request, now) => {
      const url = new URL(request.url);
      const evidenceId = url.pathname.slice("/texting-evidence/".length);
      return /^[a-z0-9]{10,64}$/i.test(evidenceId) && evidenceRequestValid(evidenceId, url.searchParams.get("exp"), url.searchParams.get("sig"), now);
    },
    handler: async (ctx, request, now) => {
      const url = new URL(request.url);
      const storageId = await ctx.runQuery(internal.textingCase.evidenceFile, { evidenceId: url.pathname.slice("/texting-evidence/".length) });
      const file = storageId && (await ctx.runQuery(internal.fileChecks.servableFile, { storageId })) ? await ctx.storage.get(storageId) : null;
      if (!file) return null;
      return fileResponse(file, { name: "evidence", maxAgeSeconds: (Number(url.searchParams.get("exp")) - now) / 1000 });
    },
  }),
});

/**
 * GET /support-files/<attachment id>?exp=…&sig=…  one file on a Help & Support request, for an address this
 * deployment signed within the last 15 minutes for someone allowed to see the request. Anything else is a plain
 * 404. Images open under a sandboxing policy; every other type is downloaded, never rendered.
 */
http.route({
  pathPrefix: "/support-files/",
  method: "GET",
  handler: signedFileRoute({
    verify: async (request, now) => {
      const url = new URL(request.url);
      const attachmentId = url.pathname.slice("/support-files/".length);
      return /^[a-z0-9]{10,64}$/i.test(attachmentId) && supportFileRequestValid(attachmentId, url.searchParams.get("exp"), url.searchParams.get("sig"), now);
    },
    handler: async (ctx, request, now) => {
      const url = new URL(request.url);
      const row = await ctx.runQuery(internal.supportMail.attachmentFile, { attachmentId: url.pathname.slice("/support-files/".length) });
      const file = row && (await ctx.runQuery(internal.fileChecks.servableFile, { storageId: row.storageId })) ? await ctx.storage.get(row.storageId) : null;
      if (!row || !file) return null;
      const seconds = Math.max(0, Math.floor((Number(url.searchParams.get("exp")) - now) / 1000));
      const disposition = opensInline(row.contentType) ? "inline" : `attachment; filename="${row.name.replace(/[^A-Za-z0-9._ -]/g, "_")}"`;
      return new Response(file, { status: 200, headers: { "content-type": row.contentType, "content-disposition": disposition, "cache-control": `private, max-age=${seconds}`, "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" } });
    },
  }),
});

/**
 * GET /texting-review/<token>  a blank or redacted review copy the owner approved showing to carrier
 * reviewers, and Selestial accepted. Never an original. Withdrawn or replaced copies are a plain 404.
 */
http.route({
  pathPrefix: "/texting-review/",
  method: "GET",
  handler: signedFileRoute({
    verify: async (request) => /^[A-Za-z0-9_-]{32}$/.test(new URL(request.url).pathname.slice("/texting-review/".length)),
    handler: async (ctx, request) => {
      const storageId = await ctx.runQuery(internal.textingCase.reviewCopyFile, { token: new URL(request.url).pathname.slice("/texting-review/".length) });
      const file = storageId && (await ctx.runQuery(internal.fileChecks.servableFile, { storageId })) ? await ctx.storage.get(storageId) : null;
      if (!file) return null;
      return new Response(file, { status: 200, headers: { "content-type": file.type || "application/octet-stream", "cache-control": "public, max-age=300", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "x-robots-tag": "noindex", "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" } });
    },
  }),
});

/**
 * GET /oauth/crm/callback  where HighLevel sends the Owner back after installing Selestial's app on a
 * sub-account (convex/highlevel.ts). The one-time state names the company; the code is exchanged for tokens, sealed
 * at once. A cleaning company's own HighLevel: not Selestial's acquisition account (/webhooks/ghl).
 */
const highLevelReturn = oauthCallback({ handler: (ctx, params) => highLevelCallback(ctx, params) });
// HighLevel's Marketplace refuses a redirect URL containing "highlevel": the app is registered with /oauth/crm/callback
// (on Selestial's own domain, passed through by next.config.ts). The first address stays for installs aimed at it.
http.route({ path: HL_CALLBACK_PATH, method: "GET", handler: highLevelReturn });
http.route({ path: HL_LEGACY_CALLBACK_PATH, method: "GET", handler: highLevelReturn });

/**
 * POST /webhooks/highlevel  the Selestial app's events from HighLevel (one address for every installation):
 * InboundMessage, OutboundMessage, LocationUpdate, UNINSTALL. Accepted only with HighLevel's Ed25519 signature over
 * the exact body (lib/highlevel/client.ts); the location in the event names the company (convex/highlevelSync.ts).
 */
const highLevelEvents = providerWebhook({
  verify: (request, body) => verifyHighLevel(body, request.headers.get("x-ghl-signature"), request.headers.get("x-ghl-signature-kid")),
  handler: async (ctx, body) => {
    await ctx.runMutation(internal.highlevelSync.webhook, { body });
  },
});
// Registered on the app as /webhooks/crm (the same "highlevel" rule); /webhooks/highlevel kept for earlier settings.
http.route({ path: HL_WEBHOOK_PATH, method: "POST", handler: highLevelEvents });
http.route({ path: "/webhooks/highlevel", method: "POST", handler: highLevelEvents });

/**
 * GET /oauth/quickbooks/callback  where Intuit sends the Owner back after they allowed Selestial to use their
 * QuickBooks Online company (convex/quickbooks.ts). The one-time state is checked before anything else.
 */
http.route({
  path: "/oauth/quickbooks/callback",
  method: "GET",
  handler: oauthCallback({ handler: (ctx, params) => quickbooksCallback(ctx, params) }),
});

http.route({
  path: "/oauth/jobber/callback",
  method: "GET",
  handler: oauthCallback({ handler: (ctx, params) => jobberCallback(ctx, params) }),
});

/**
 * POST /webhooks/jobber  Jobber's webhooks for every connected account (convex/jobberSync.ts). Accepted only
 * with Jobber's X-Jobber-Hmac-SHA256 signature over the exact body, made with the app's client secret. The
 * delivery is stored and answered at once (Jobber wants an answer within a second); the changed record is
 * read from Jobber afterwards. The account in the delivery names the company.
 */
http.route({
  path: "/webhooks/jobber",
  method: "POST",
  handler: providerWebhook({
    verify: (request, body) => verifyJobberSignature(jobberApp()?.clientSecret ?? "", body, request.headers.get("x-jobber-hmac-sha256")),
    handler: async (ctx, body) => {
      const delivery = parseDelivery(body);
      // Signed but not a delivery Selestial understands: accepted, so Jobber doesn't keep sending it.
      if (!delivery) return;
      await ctx.runMutation(internal.jobberSync.receive, { ...delivery, key: deliveryKey(delivery) });
    },
  }),
});

http.route({
  path: "/oauth/google/callback",
  method: "GET",
  handler: oauthCallback({
    handler: async (ctx, params) => {
      const state = params.get("state");
      const code = params.get("code");
      // The Owner said no at Google, or the address was not one Google sent: nothing is stored.
      if (!state || state.length > 200) return afterConnect("failed");
      const stateHash = await hashToken(state);
      // The company's Google connection first; a state it does not know belongs to the Gmail inbox flow.
      const google = await ctx.runMutation(internal.google.takeState, { stateHash });
      if (google.kind === "expired") return afterGoogle("expired", google.returnOrigin, google.feature);
      if (google.kind === "ok") {
        const app = googleConnectApp();
        const redirect = googleConnectRedirect();
        if (!code || params.get("error") || !app || !redirect) return afterGoogle(params.get("error") === "access_denied" ? "declined" : "failed", google.returnOrigin, google.features[0]);
        let tokens;
        try {
          tokens = await googleExchange(app, code, redirect);
        } catch {
          return afterGoogle("failed", google.returnOrigin, google.features[0]);
        }
        const who = identityFrom(tokens.idToken);
        if (!who?.email) return afterGoogle("failed", google.returnOrigin, google.features[0]);
        // As for the Gmail inbox below: this request has no session, so nothing is connected here. The
        // authorization waits, sealed to the state record, until the signed-in Owner who started confirms the
        // Google account in the app (google.confirmConnect). Unconfirmed, it is deleted after fifteen minutes.
        let sealed: string | null = null;
        if (tokens.refreshToken) {
          sealed = await seal(tokens.refreshToken, googlePendingBinding(google.stateId));
          if (!sealed) return afterGoogle("failed", google.returnOrigin, google.features[0]);
        }
        const confirm = await randomToken();
        const held = await ctx.runMutation(internal.google.holdPending, { stateId: google.stateId, googleSub: who.sub, email: who.email, scopes: tokens.scopes, sealedRefreshToken: sealed, confirmHash: await hashToken(confirm) });
        if (!held.ok) return afterGoogle(held.reason, google.returnOrigin, google.features[0]);
        return afterGoogle("confirm", google.returnOrigin, google.features[0], confirm);
      }
      const taken = await ctx.runMutation(internal.recruiterMailbox.takeState, { stateHash });
      if (!taken) return afterConnect("expired");
      // Connected from Connected apps with purposes: the Owner goes back there.
      // Connected from Recruiter's guided setup: back to its inbox step.
      const shared = taken.page === "onboarding" ? ("onboarding" as const) : taken.purposes !== null;
      const app = googleApp();
      const redirectUri = googleRedirectUri();
      if (!code || params.get("error") || !app || !redirectUri) return afterConnect("failed", taken.returnOrigin, shared, undefined, params.get("error") === "access_denied" ? "denied" : undefined);
      const tokens = await exchangeCode(app, code, redirectUri);
      if (!tokens) return afterConnect("failed", taken.returnOrigin, shared);
      const scopes = tokens.scope.split(" ").filter(Boolean);
      if (!scopes.includes("https://www.googleapis.com/auth/gmail.readonly")) return afterConnect("failed", taken.returnOrigin, shared, undefined, "permissions");
      // The mailbox is whichever address the Owner signed in with at Google, read from Gmail itself.
      const profile = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers: { Authorization: `Bearer ${tokens.accessToken}` } })
        .then((response) => (response.ok ? (response.json() as Promise<{ emailAddress?: string }>) : null))
        .catch(() => null);
      if (!profile?.emailAddress) return afterConnect("failed", taken.returnOrigin, shared);
      // This request has no session: the state proves who STARTED, not whose browser came back from Google.
      // So nothing is connected here. The authorization waits, sealed to the state record, and the browser
      // goes on to the app with a one-time value; there the signed-in member who started sees the address
      // and confirms it (recruiterMailbox.confirmConnect). Unconfirmed, it is deleted after fifteen minutes.
      const sealed = await seal(tokens.refreshToken, pendingBinding(taken.stateId));
      if (!sealed) return afterConnect("failed", taken.returnOrigin, shared);
      const confirm = await randomToken();
      const held = await ctx.runMutation(internal.recruiterMailbox.holdPending, { stateId: taken.stateId, address: profile.emailAddress, sealedRefreshToken: sealed, scopes, confirmHash: await hashToken(confirm) });
      return held ? afterConnect("confirm", taken.returnOrigin, shared, confirm) : afterConnect("failed", taken.returnOrigin, shared);
    },
  }),
});

/**
 * Meta, for Marketing's read-only Results: the Owner's browser back from Meta's sign-in. Nothing is connected here;
 * the signed-in Owner who started confirms the Meta person and ad account in the app (convex/marketingMeta.ts).
 */
http.route({
  path: "/oauth/meta/callback",
  method: "GET",
  handler: oauthCallback({ handler: (ctx, params) => ctx.runAction(internal.marketingMeta.callback, { state: params.get("state"), code: params.get("code"), error: params.get("error") }) }),
});

/**
 * Meta publishing for Marketing: the Owner's browser back from Meta's publishing consent, on its own path so it is
 * never confused with the read-only reporting sign-in. Nothing is connected here (convex/marketingPublishing.ts).
 */
http.route({
  path: "/oauth/meta/pages/callback",
  method: "GET",
  handler: oauthCallback({ handler: (ctx, params) => ctx.runAction(internal.marketingPublishing.callback, { state: params.get("state"), code: params.get("code"), error: params.get("error") }) }),
});

/**
 * Meta Instant Form leads (convex/marketingLeadDelivery.ts). One address for every connected Page. The app's secret signs the
 * exact body; the notice only says that a lead exists on a Page's form, and which company that is comes from the Page that
 * company connected. Meta is answered once the notice is written down, and sends again for 36 hours if it isn't.
 */
http.route({ path: LEAD_WEBHOOK_PATH, method: "GET", handler: webhookChallenge({ answer: (params) => verificationAnswer(params, process.env[WEBHOOK_TOKEN]) }) });
http.route({
  path: LEAD_WEBHOOK_PATH,
  method: "POST",
  handler: providerWebhook({
    verify: (request, body) => verifyMetaSignature(metaApp()?.appSecret, body, request.headers.get("x-hub-signature-256")),
    handler: async (ctx, body) => {
      const notices = parseLeadNotices(body);
      // Signed, but about something else or not readable: accepted, so Meta doesn't keep sending it.
      if (!notices?.length) return;
      const out = await ctx.runMutation(internal.marketingLeadDelivery.receive, { notices });
      if (out.unknown) await ctx.runMutation(internal.operations.webhookFailed, { source: LEAD_WEBHOOK_PATH, detail: `${out.unknown} lead notice(s) arrived for a Facebook Page no company has connected.` });
    },
  }),
});

/** A person removed Selestial in Meta, or asked for their Meta data to be deleted: their connections end in every company. */
http.route({
  path: DEAUTHORIZE_PATH,
  method: "POST",
  handler: signedPersonRequest({
    read: (value) => parseSignedRequest(metaApp()?.appSecret, value),
    handler: async (ctx, person) => {
      await ctx.runMutation(internal.marketingMetaAccess.personLeft, { metaUserId: person.userId, erase: false });
      return null;
    },
  }),
});
const metaDeletion = signedPersonRequest({
  read: (value) => parseSignedRequest(metaApp()?.appSecret, value),
  handler: async (ctx, person) => {
    await ctx.runMutation(internal.marketingMetaAccess.personLeft, { metaUserId: person.userId, erase: true });
    const code = await deletionCode(metaApp()!.appSecret, Date.now());
    return { url: `${metaAddresses()?.dataDeletion ?? ""}?code=${code}`, confirmation_code: code };
  },
  status: async (params) => {
    const secret = metaApp()?.appSecret;
    const at = secret ? await deletionTime(secret, params.get("code")) : null;
    return at === null
      ? "Selestial doesn't recognise this code. Write to the address on selestial.io/privacy and we will check your request."
      : `Done on ${new Date(at).toISOString().slice(0, 10)}. Selestial removed your name and its access to your Meta account, and ended every Meta connection you had made. Leads and results already in a cleaning company's own records belong to that company; ask them to remove those.`;
  },
});
http.route({ path: DELETION_PATH, method: "POST", handler: metaDeletion });
http.route({ path: DELETION_PATH, method: "GET", handler: metaDeletion });

/** Calendar push: the channel id and token are checked against the stored channel; anything else is ignored. */
http.route({
  path: "/webhooks/google/calendar",
  method: "POST",
  handler: providerWebhook({
    verify: async (request) => /^selestial-[0-9a-f-]{36}$/.test(request.headers.get("x-goog-channel-id") ?? "") && (request.headers.get("x-goog-channel-token") ?? "").length >= 20,
    handler: async (ctx, _body, request) => {
      await ctx.runMutation(internal.googleCalendar.notified, {
        channelId: request.headers.get("x-goog-channel-id")!,
        tokenHash: await hashToken(request.headers.get("x-goog-channel-token")!),
        state: request.headers.get("x-goog-resource-state") ?? "",
        resourceId: request.headers.get("x-goog-resource-id") ?? undefined,
      });
    },
  }),
});

/**
 * Pub/Sub push for Gmail and Business Profile. Only a request carrying Google's signed token for this
 * address and Selestial's push service account is read. A notification only starts a read; the timers
 * catch anything missed.
 */
http.route({
  path: "/webhooks/google/pubsub",
  method: "POST",
  handler: providerWebhook({
    verify: async (request) => {
      const audience = googleEndpoints().pubsubPush;
      const email = process.env.GOOGLE_PUBSUB_PUSH_SERVICE_ACCOUNT?.trim();
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
      if (!audience || !email || !token) return false;
      return (await verifyOidc(token, await googleKeys(tokenKid(token)), { audience, email })) !== null;
    },
    handler: async (ctx, body) => {
      const message = pushData(body);
      if (!message) return 400;
      const data = message.data as { emailAddress?: unknown; location?: unknown; review?: unknown };
      if (typeof data.emailAddress === "string") await ctx.runMutation(internal.recruiterGmailWatch.notified, { emailAddress: data.emailAddress });
      else if (typeof data.location === "string") await ctx.runMutation(internal.googleBusiness.notified, { location: data.location });
      else if (typeof data.review === "string") await ctx.runMutation(internal.googleBusiness.notified, { location: data.review.replace(/\/reviews\/.*$/, "") });
      // Anything else is acknowledged so Pub/Sub does not redeliver it forever.
    },
  }),
});

/** Google Ads lead forms. The key Google sends must be the company's current key (403 otherwise). */
http.route({
  path: "/webhooks/google/leads",
  method: "POST",
  handler: providerWebhook({
    verify: async (_request, body) => body.length > 0 && body.length < 64 * 1024,
    handler: async (ctx, body) => (await ctx.runMutation(internal.googleAds.leadFormWebhook, { body })).status,
  }),
});

/**
 * POST /webhooks/signature  reports from the e-signature provider. The body must carry a valid
 * `x-selestial-signature` (HMAC-SHA256 of the body with SIGNATURE_WEBHOOK_SECRET). With no secret, or no
 * provider connected, nothing is believed. A report delivered twice is recognised by its event id.
 */
http.route({
  path: "/webhooks/signature",
  method: "POST",
  handler: providerWebhook({
    verify: (request, body) => verifyBody(process.env.SIGNATURE_WEBHOOK_SECRET, request.headers.get("x-selestial-signature"), body),
    handler: async (ctx, body) => {
      const provider = signingProvider();
      const event = parseEvent(body);
      if (!provider || !event) return;
      await ctx.runMutation(internal.agreementSigning.receipt, { provider: provider.name, event });
    },
  }),
});

/**
 * GET /health  for an outside uptime monitor (docs/operations/06-heartbeat.md): 200 {"ok":true} only while
 * the operations checks are finishing and staff alerts are reaching someone; 503 with reason codes otherwise.
 * It answers for this backend itself and is never forwarded.
 */
/** GET /status  what status.selestial.io shows: a state for each part, no detail (docs/operations/06-heartbeat.md). */
http.route({ path: "/status", method: "GET", handler: publicStatusRoute({ handler: (ctx) => ctx.runQuery(internal.operations.publicStatus, {}) }) });
http.route({ path: "/health", method: "GET", handler: selfCheckRoute({ handler: (ctx) => ctx.runQuery(internal.operations.health, {}) }) });

/**
 * A company's own Quo account (convex/quo.ts). The address names the connection; the event must carry a signature
 * made with that connection's own webhook secret (lib/quo/api.ts `verifySignature`), so no company's events can be
 * delivered as another's. A verified event is handled once, in one transaction: if handling fails, Quo is answered
 * with an error and sends it again (it retries for about a day), so a temporary failure loses no reply.
 */
http.route({
  pathPrefix: "/webhooks/quo/",
  method: "POST",
  handler: providerWebhook({
    verify: async (request, body) => body.length > 0 && body.length < 256 * 1024 && request.headers.get("webhook-id") !== null,
    handler: async (ctx, body, request) => {
      const raw = new URL(request.url).pathname.slice("/webhooks/quo/".length);
      const connectionId = await ctx.runQuery(internal.quoWebhook.connectionFor, { raw });
      if (!connectionId) return 404;
      const row = await ctx.runQuery(internal.quo.sealedFor, { connectionId });
      const secret = row?.sealedWebhookSecret ? await unseal(row.sealedWebhookSecret, connectionId) : null;
      if (!secret) return 401;
      const ok = await verifySignature({ secret, id: request.headers.get("webhook-id"), timestamp: request.headers.get("webhook-timestamp"), signature: request.headers.get("webhook-signature"), body, nowMs: Date.now() });
      if (!ok) return 401;
      await ctx.runMutation(internal.quo.ingest, { connectionId, eventId: request.headers.get("webhook-id")!, event: body });
    },
  }),
});

// The Selestial API, version 1. One handler answers every method, so an unsupported one gets the API's own JSON error.
const developerApiV1 = apiRoute({ maxBodyBytes: MAX_BODY_BYTES, handler: apiHandler });
for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"] as const) http.route({ pathPrefix: "/v1/", method, handler: developerApiV1 });

export default http;
