"use client";

/**
 * One booking surface for the live page and the builder's preview. Both draw these same components with
 * the same server facts; the builder only adds selectable regions and may show unsaved words.
 *
 * The steps shown come from the server's flow for this session, so progress counts only the steps this
 * customer will see. Opening a saved link resumes at the first step still to do.
 */
import { useMutation } from "convex/react";
import { failureKind, messageOf } from "@/lib/app/request-error";
import { askedAgain, IN_TURN_MS } from "@/lib/app/turned-away";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { Definition, StepId } from "../../../convex/lib/booking/definition";
import { WATCHED_KINDS, type FailureKind } from "../../../convex/lib/failures";
import { progress as progressOf, sizeComplete } from "../../../convex/lib/booking/logic";
import { Ctx, type BookingActions, type BookingCtx, type Result, type SessionView } from "./context";
import { BookingFooter, BookingHeader, EditorProvider, Notice, type CompanyFace, type EditorHooks } from "./parts";
import { CheckoutStep, ConfirmationStep, DetailsStep } from "./step-finish";
import { ServiceStep } from "./step-service";
import { LocationStep, SizeStep } from "./step-start";
import { resolveTheme } from "./theme";
import { useStill } from "@/components/still";
import { phoneWords } from "@/lib/app/client-words";

export function words(error: unknown): string {
  return messageOf(error, "This booking is unavailable. Check your link or contact the company.");
}

async function attempt<T>(run: () => Promise<T>, failed?: (error: unknown) => void): Promise<{ ok: true; value: T } | { ok: false; why: string }> {
  try {
    const value = await run();
    if (value && typeof value === "object" && "refused" in value && typeof (value as { refused: unknown }).refused === "string") return { ok: false, why: (value as { refused: string }).refused };
    return { ok: true, value };
  } catch (error) {
    failed?.(error);
    return { ok: false, why: words(error) };
  }
}

/** The payment is in: the customer keeps their booking and finishes it, whatever changed around it. */
function paid(view: SessionView): boolean {
  return view.payment.state === "succeeded" || view.payment.state === "simulated";
}

/** The step a saved session should open on: the first one still to do. */
export function resumeStep(view: SessionView | null, steps: StepId[]): StepId {
  if (!view) return "location";
  if (view.status === "confirmed" || view.status === "requested" || view.status === "needs_attention" || view.status === "cancelled") return "confirmation";
  if (paid(view)) return view.states.answers !== "complete" ? "details" : "checkout";
  if (!view.contact || view.outOfArea) return "location";
  const has = (s: StepId) => steps.includes(s);
  // A link can name the service in advance; the size is still asked before its price means anything. None is an answer.
  if (has("size") && view.size.needed && !sizeComplete(view.size, view.home) && !view.schedule) return "size";
  if (view.oversize && !view.selection) return "size";
  if (!view.selection || !view.schedule || (!view.request && !view.accepted)) return "service";
  const detailsFirst = steps.indexOf("details") < steps.indexOf("checkout");
  if (detailsFirst && (view.states.answers !== "complete" || view.states.agreement === "pending")) return "details";
  return "checkout";
}

/** An answer the server gave in words rather than refused: whether it worked, and why not. */
function answered(value: unknown): Result & { words?: string } {
  const v = value as { ok?: boolean; why?: string; words?: string };
  return v.ok === false ? { ok: false, why: v.why ?? "That didn't work. Please try again." } : { ok: true, ...(v.words ? { words: v.words } : {}) };
}

/** A card the backend took, or why it didn't. */
const taken = (r: { ok: true; value: unknown } | { ok: false; why: string }): Result => {
  if (!r.ok) return r;
  const v = r.value as { ok?: boolean; refused?: string };
  return v.ok ? { ok: true } : { ok: false, why: v.refused ?? "The card couldn't be used. Please try again." };
};

/** A card form that opened, or why it didn't, in the server's own words. */
function opened(r: { ok: true; value: unknown } | { ok: false; why: string }): Result & { formId?: string } {
  if (!r.ok) return r;
  const v = r.value as { formId?: string; refused?: string };
  return v.formId ? { ok: true, formId: v.formId } : { ok: false, why: v.refused ?? "The card form couldn't be opened. Please try again." };
}

/** Mutations for a session, worded for the customer. `start` and `sign` go through Selestial's server. */
export function useSessionActions(token: string | null, server: { start: (postalCode: string) => Promise<Result & { token?: string }>; sign: (args: { token: string; signerName: string; drawn?: string; contentHash: string }) => Promise<Result>; failed?: (token: string, kind: FailureKind) => void }): BookingActions {
  const setLocation = useMutation(api.bookingSessions.setLocation);
  const setContact = useMutation(api.bookingSessions.setContact);
  const setHome = useMutation(api.bookingSessions.setHome);
  const selectService = useMutation(api.bookingSessions.selectService);
  const chooseTime = useMutation(api.bookingSessions.chooseTime);
  const acceptQuote = useMutation(api.bookingSessions.acceptQuote);
  const setDetails = useMutation(api.bookingSessions.setDetails);
  const sendRequest = useMutation(api.bookingSessions.sendRequest);
  const askForQuote = useMutation(api.bookingSessions.askForQuote);
  const acknowledgePolicies = useMutation(api.bookingSessions.acknowledgePolicies);
  const joinWaitlist = useMutation(api.bookingSessions.joinWaitlist);
  const allowAutopay = useMutation(api.bookingSessions.allowAutopay);
  const agreeHold = useMutation(api.bookingSessions.agreeHold);
  const arrangePayment = useMutation(api.bookingSessions.arrangePayment);
  const startCardForm = useMutation(api.bookingSessions.startCardForm);
  const openHoldCard = useMutation(api.bookingSessions.openHoldCard);
  const cardReturned = useMutation(api.bookingSessions.cardReturned);
  const confirm = useMutation(api.bookingSessions.confirm);
  const startPayment = useMutation(api.bookingSessions.startPayment);
  const checkPayment = useMutation(api.bookingSessions.checkPayment);
  const paySquareCard = useMutation(api.bookingSessions.paySquareCard);
  const cardEntered = useMutation(api.bookingSessions.cardEntered);
  const paymentReturned = useMutation(api.bookingSessions.paymentReturned);
  const simulatePayment = useMutation(api.bookingSessions.simulatePayment);
  const updateAccess = useMutation(api.bookingSessions.updateAccess);
  const requestChange = useMutation(api.bookingSessions.requestChange);
  const askCreditCode = useMutation(api.bookingSessions.askCreditCode);
  const enterCreditCode = useMutation(api.bookingSessions.enterCreditCode);
  const applyCredit = useMutation(api.bookingSessions.useCredit);
  const enterReferral = useMutation(api.bookingSessions.enterReferral);
  const shareCode = useMutation(api.bookingSessions.shareCode);
  const stopCard = useMutation(api.bookingSessions.stopCard);
  const clientKey = useRef<string | null>(null);
  return useMemo<BookingActions>(() => {
    const t = token ?? "";
    // Sending, confirming or paying failed on Selestial's side: the customer is told here, and staff are told which kind.
    const failed = (error: unknown) => {
      const kind = failureKind(error);
      if (t && WATCHED_KINDS.has(kind)) server.failed?.(t, kind);
    };
    const ok = <T,>(r: { ok: true; value: T } | { ok: false; why: string }): Result => (r.ok ? { ok: true } : r);
    return {
      start: async (postalCode) => {
        const r = await server.start(postalCode).catch((caught: unknown) => ({ ok: false as const, why: messageOf(caught) }));
        return r.ok ? { ok: true } : r;
      },
      setLocation: async (postalCode) => {
        const r = await attempt(() => askedAgain(() => setLocation({ token: t, postalCode })));
        return r.ok ? { ok: true, inArea: (r.value as { inArea?: boolean }).inArea } : r;
      },
      setContact: async (c) => ok(await attempt(() => askedAgain(() => setContact({ token: t, ...c })))),
      setHome: async (facts) => {
        const r = await attempt(() => askedAgain(() => setHome({ token: t, ...facts })));
        return r.ok ? { ok: true, oversize: (r.value as { oversize?: boolean } | null)?.oversize === true } : r;
      },
      selectService: async (sel) => {
        const r = await attempt(() => askedAgain(() => selectService({ token: t, ...sel })));
        return r.ok ? { ok: true, needs: (r.value as { needs?: string[] } | null)?.needs ?? [] } : r;
      },
      chooseTime: async (startsAt, visit) => {
        const r = await attempt(() => askedAgain(() => chooseTime({ token: t, startsAt, ...(visit === 2 ? { visit } : {}) }), IN_TURN_MS));
        if (!r.ok) return r;
        const v = r.value as { ok?: boolean; why?: string };
        return v.ok === false ? { ok: false, why: v.why ?? "That time can't be held." } : { ok: true };
      },
      acceptQuote: async (shown, startsAt, more) => {
        const r = await attempt(() => askedAgain(() => acceptQuote({ token: t, inputHash: shown.inputHash, grandTotalCents: shown.grandTotalCents, dueNowCents: shown.dueNowCents, ...(shown.termsHash ? { termsHash: shown.termsHash } : {}), ...(startsAt !== undefined ? { startsAt } : {}), ...(more?.followUpStartsAt !== undefined ? { followUpStartsAt: more.followUpStartsAt } : {}), ...(more?.sameDayVersion !== undefined ? { sameDayVersion: more.sameDayVersion } : {}) })));
        if (!r.ok) return r;
        const v = r.value as { ok?: boolean; why?: string };
        return v.ok === false ? { ok: false, why: v.why ?? "The price changed." } : { ok: true };
      },
      setDetails: async (address, answers) => {
        const r = await attempt(() => askedAgain(() => setDetails({ token: t, address, answers })));
        const v = r.ok ? (r.value as { complete?: boolean; outOfArea?: boolean }) : null;
        return r.ok ? { ok: true, complete: v?.complete, outOfArea: v?.outOfArea } : r;
      },
      sign: async (signerName, drawn, contentHash) => server.sign({ token: t, signerName, drawn, contentHash }).catch((caught: unknown) => ({ ok: false as const, why: messageOf(caught) })),
      sendRequest: async () => ok(await attempt(() => sendRequest({ token: t }), failed)),
      askForQuote: async (ask) => ok(await attempt(() => askForQuote({ token: t, ...ask }), failed)),
      acknowledgePolicies: async (ids) => ok(await attempt(() => askedAgain(() => acknowledgePolicies({ token: t, ids })))),
      joinWaitlist: async (email) => ok(await attempt(() => joinWaitlist({ token: t, email }))),
      allowAutopay: async (allow, hash) => ok(await attempt(() => askedAgain(() => allowAutopay({ token: t, allow, hash })))),
      agreeHold: async (allow, hash) => ok(await attempt(() => askedAgain(() => agreeHold({ token: t, allow, hash })))),
      arrangePayment: async (on) => ok(await attempt(() => arrangePayment({ token: t, on }))),
      startCardForm: async (key) => opened(await attempt(() => startCardForm({ token: t, clientKey: key }), failed)),
      openHoldCard: async (key) => opened(await attempt(() => openHoldCard({ token: t, clientKey: key }), failed)),
      cardReturned: async (formId) => void (await attempt(() => cardReturned({ token: t, formId: formId as Id<"cardForms"> }))),
      confirm: async () => {
        const r = await attempt(() => askedAgain(() => confirm({ token: t })), failed);
        if (!r.ok) return r;
        const v = r.value as { ok?: boolean; blockers?: string[] };
        return v.ok === false ? { ok: false, why: (v.blockers ?? []).join(" ") || "The booking can't be confirmed yet." } : { ok: true };
      },
      startPayment: async () => {
        clientKey.current ??= `bk-${crypto.randomUUID()}`;
        const key = clientKey.current;
        // Where Square's checkout sends the customer back: this booking page (the server checks it is Selestial's own).
        const returnTo = typeof window === "undefined" ? undefined : `${window.location.origin}${window.location.pathname}`;
        const r = await attempt(() => startPayment({ token: t, clientKey: key, returnTo }), failed);
        // Kept when the answer was lost: pressing again names the same attempt, so it can't become a second one.
        if (!r.ok) return r;
        clientKey.current = null;
        return { ok: true, paymentId: (r.value as { paymentId?: string }).paymentId };
      },
      checkPayment: async (paymentId) => {
        const r = await attempt(() => checkPayment({ token: t, paymentId: paymentId as Id<"payments"> }));
        if (!r.ok) return r;
        const v = r.value as { ok: boolean; why?: string };
        return v.ok ? { ok: true } : { ok: false, why: v.why ?? "This checkout can't be used any more. Reload the page." };
      },
      paySquareCard: async (paymentId, source) => taken(await attempt(() => paySquareCard({ token: t, paymentId: paymentId as Id<"payments">, source }))),
      cardEntered: async (formId, source) => taken(await attempt(() => cardEntered({ token: t, formId: formId as Id<"cardForms">, source }))),
      paymentReturned: async (paymentId) => {
        const result = await attempt(() => paymentReturned({ token: t, paymentId: paymentId as Id<"payments"> }));
        return { ok: result.ok && "ok" in result.value && result.value.ok };
      },
      simulatePayment: async () => {
        const r = await attempt(() => simulatePayment({ token: t }));
        if (!r.ok) return r;
        const v = r.value as { blockers?: string[] };
        return v.blockers?.length ? { ok: false, why: v.blockers.join(" ") } : { ok: true };
      },
      updateAccess: async (notes) => ok(await attempt(() => askedAgain(() => updateAccess({ token: t, notes })))),
      askCreditCode: async () => {
        const r = await attempt(() => askCreditCode({ token: t }));
        return r.ok ? answered(r.value) : r;
      },
      enterCreditCode: async (code) => {
        const r = await attempt(() => enterCreditCode({ token: t, code }));
        return r.ok ? answered(r.value) : r;
      },
      useCredit: async (use) => ok(await attempt(() => applyCredit({ token: t, use }))),
      enterReferral: async (code) => {
        const r = await attempt(() => enterReferral({ token: t, code }));
        return r.ok ? answered(r.value) : r;
      },
      shareCode: async () => {
        const r = await attempt(() => shareCode({ token: t }));
        return r.ok ? { ok: true, code: (r.value as { code?: string | null }).code ?? null } : r;
      },
      stopCard: async () => ok(await attempt(() => stopCard({ token: t }))),
      requestChange: async (kind, message) => ok(await attempt(() => askedAgain(() => requestChange({ token: t, kind, message })))),
    };
  }, [token, server, setLocation, setContact, setHome, selectService, chooseTime, acceptQuote, setDetails, sendRequest, askForQuote, acknowledgePolicies, joinWaitlist, allowAutopay, agreeHold, arrangePayment, startCardForm, openHoldCard, cardReturned, cardEntered, confirm, startPayment, checkPayment, paySquareCard, paymentReturned, simulatePayment, updateAccess, requestChange, askCreditCode, enterCreditCode, applyCredit, enterReferral, shareCode, stopCard]);
}

export type SurfaceProps = {
  def: Definition;
  company: CompanyFace & { brandColor: string; accentColor: string };
  heroUrl: string | null;
  token: string | null;
  view: SessionView | null;
  actions: BookingActions;
  preview?: boolean;
  editor?: EditorHooks;
  /** The builder can ask to show a step; `n` changes on every ask, so asking twice works. */
  showStep?: { step: StepId; n: number } | null;
  /** The step to open on, when it is one of this session's steps. Absent: the first step still to do. */
  startAt?: StepId;
  /** False when this browser refuses to keep anything (convex token storage in live.tsx). */
  persistent?: boolean;
  startOver?: () => void;
  className?: string;
};

export function BookingSurface({ def, company, heroUrl, token, view, actions, preview = false, editor, showStep, startAt, persistent = true, startOver, className }: SurfaceProps) {
  const steps = useMemo<StepId[]>(() => view?.steps ?? def.steps.map((s) => s.id), [view?.steps, def.steps]);
  const [step, setStep] = useState<StepId>(() => (startAt && steps.includes(startAt) ? startAt : resumeStep(view, steps)));
  // When the record moves on its own (a payment confirmed by Stripe), the page follows it.
  const [seenStatus, setSeenStatus] = useState(view?.status);
  if (view?.status !== seenStatus) {
    setSeenStatus(view?.status);
    if (view && (view.status === "confirmed" || view.status === "requested" || view.status === "needs_attention" || view.status === "cancelled")) setStep("confirmation");
  }
  // If coverage changed while this page was open, a corrected ZIP starts at location again.
  const stopped = view?.status === "active" && view.outOfArea && !paid(view) && view.payment.state !== "processing";
  if (stopped && step !== "location") setStep("location");
  const [seenAsk, setSeenAsk] = useState(showStep?.n);
  if (showStep && showStep.n !== seenAsk) {
    setSeenAsk(showStep.n);
    if (steps.includes(showStep.step)) setStep(showStep.step);
  }
  const top = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const go = useCallback((s: StepId) => {
    setStep(s);
    top.current?.scrollIntoView({ block: "start" });
  }, []);
  const needsDetails = view?.status === "active" && paid(view) && view.states.answers !== "complete" && steps.includes("details");
  const active: StepId = needsDetails ? "details" : steps.includes(step) ? step : steps[0];
  const index = steps.indexOf(active);
  const next = useCallback(() => {
    const i = steps.indexOf(active);
    if (i >= 0 && i < steps.length - 1) go(steps[i + 1]);
  }, [steps, active, go]);
  const back = !needsDetails && index > 0 && active !== "confirmation" ? () => go(steps[index - 1]) : null;
  // A new step starts at its heading, on screen and for a keyboard or a screen reader, not where the last button was. A
  // payment moves the page on by itself, so this is where the customer first sees that they are booked.
  const drawn = useRef(active);
  useEffect(() => {
    if (drawn.current === active) return;
    drawn.current = active;
    if (preview) return;
    top.current?.scrollIntoView({ block: "start" });
    const heading = top.current?.querySelector<HTMLElement>("main h1");
    heading?.setAttribute("tabindex", "-1");
    heading?.focus({ preventScroll: true });
  }, [active, preview]);
  const theme = resolveTheme(def.theme, company);
  // Inside a still (src/components/still.tsx) the page is drawn without its main landmark.
  const Main = useStill() ? "div" : "main";
  const value: BookingCtx = { def, company, heroUrl, token, view, actions, step: active, steps, go, next, back, preview, persistent, startOver, bar };
  const progress = stopped ? null : active === "location" && !view ? { index: 1, total: steps.length, label: "Location" } : progressOf(steps, active);
  // The last step is called "Confirmed", which only a confirmed booking is.
  if (progress && active === "confirmation" && view && view.status !== "confirmed") progress.label = view.status === "requested" ? "Sent" : view.status === "cancelled" ? "Closed" : "Received";

  const body = (
    <Ctx.Provider value={value}>
      <div ref={top} className={cn("bk @container flex min-h-full flex-col", className)} style={theme.style}>
        <BookingHeader company={company} progress={progress} header={def.header} />
        <Main className="flex flex-1 flex-col pb-8" key={active}>
          {/* Each step takes this column's width: left to its content, large text made checkout wider than a phone's screen. */}
          <div className="bk-rise flex flex-1 flex-col [&>*]:w-full">
            {view?.status === "active" && view.eligible?.ok === false && active !== "checkout" ? (
              <div className="mx-auto w-full max-w-xl px-4 pt-6">
                <Notice tone="warn" title={view.eligible.why ?? "Online booking is unavailable right now."}>
                  {company.phone ? `Call ${phoneWords(company.phone)} to book.` : company.email ? `Email ${company.email} to book.` : `Contact ${company.name} to book.`}
                </Notice>
              </div>
            ) : null}
            {active === "location" ? <LocationStep /> : null}
            {active === "size" ? <SizeStep /> : null}
            {active === "service" ? <ServiceStep /> : null}
            {active === "details" ? <DetailsStep /> : null}
            {active === "checkout" ? <CheckoutStep /> : null}
            {active === "confirmation" ? <ConfirmationStep /> : null}
          </div>
        </Main>
        <BookingFooter company={company} note={def.content.footerNote} />
        {/* Sticky, not fixed: it follows whatever scrolls the page, the builder's preview frame included. */}
        <div ref={setBar} className="sticky bottom-0 z-40 @3xl:hidden" />
      </div>
    </Ctx.Provider>
  );
  return editor ? <EditorProvider value={editor}>{body}</EditorProvider> : body;
}
