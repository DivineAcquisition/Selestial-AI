"use client";

import type { FunctionReturnType } from "convex/server";
import { createContext, useContext } from "react";

import type { api } from "../../../convex/_generated/api";
import type { Definition, StepId } from "../../../convex/lib/booking/definition";
import type { CompanyFace } from "./parts";

export type SessionView = Extract<FunctionReturnType<typeof api.bookingSessions.view>, { ended: false }>;

export type Result = { ok: true } | { ok: false; why: string };

/** What a step can ask for. Each answers in words a customer can act on, never a provider's error. */
export type BookingActions = {
  /** Live page only: starts a session with the ZIP code. */
  start: (postalCode: string) => Promise<Result>;
  setLocation: (postalCode: string) => Promise<Result & { inArea?: boolean }>;
  setContact: (c: { firstName: string; lastName: string; email: string; phone: string; textOk: boolean; textVersion?: number }) => Promise<Result>;
  setHome: (facts: { sizeKey?: string; area?: number; bedrooms?: number; bathrooms?: number; halfBaths?: number; beds?: number; units?: number }) => Promise<Result & { oversize?: boolean }>;
  /** `needs`: what still has to be chosen on the card before it has a price, first one first. */
  selectService: (sel: { serviceKey: string; pairId?: string; firstKey?: string; condition?: string; schedule?: string; units?: number; spaces?: { id: string; quantity: number }[]; addOns: { id: string; quantity: number }[]; answers: Record<string, string | number | boolean> }) => Promise<Result & { needs?: string[] }>;
  /** `visit` 2: the second of two visits sold together. */
  chooseTime: (startsAt: number, visit?: 1 | 2) => Promise<Result>;
  /** Accepts exactly what is on screen: the total, the amount due today, the terms behind them and the arrival time. */
  acceptQuote: (shown: { inputHash: string; termsHash?: string | null; grandTotalCents: number; dueNowCents: number }, startsAt: number | undefined, more?: { sameDayVersion?: number; followUpStartsAt?: number }) => Promise<Result>;
  setDetails: (address: { line1: string; line2?: string; city: string; region: string; postalCode: string }, answers: Record<string, string | number | boolean | string[]>) => Promise<Result & { complete?: boolean; outOfArea?: boolean }>;
  sign: (signerName: string, drawn: string | undefined, contentHash: string) => Promise<Result>;
  sendRequest: () => Promise<Result>;
  /** A home past what is priced online: sends what is known, with a size and a note, without a made-up time. */
  askForQuote: (ask: { area?: number; notes?: string }) => Promise<Result>;
  /** The policies ticked on the page, all of them each time. */
  acknowledgePolicies: (ids: string[]) => Promise<Result>;
  joinWaitlist: (email: string) => Promise<Result>;
  /** The box to have the rest charged to today's card, ticked or not, for exactly the words shown. */
  allowAutopay: (allow: boolean, hash: string) => Promise<Result>;
  /** The box for a temporary hold before the visit, ticked or not, for exactly the words shown. */
  agreeHold: (allow: boolean, hash: string) => Promise<Result>;
  /** They would rather arrange payment with the company: the booking becomes a request. False brings it back. */
  arrangePayment: (on: boolean) => Promise<Result>;
  /** Opens Stripe's form to save a card with nothing paid. The same key names the same form. */
  startCardForm: (clientKey: string) => Promise<Result & { formId?: string }>;
  /** After booking: the form for another card, or to approve a hold the bank asked about. */
  openHoldCard: (clientKey: string) => Promise<Result & { formId?: string }>;
  /** Back from a card form: Stripe is asked now. */
  cardReturned: (formId: string) => Promise<void>;
  confirm: () => Promise<Result>;
  startPayment: () => Promise<Result & { paymentId?: string }>;
  /** Asked just before a card is charged or Square opens: may this attempt still be paid? */
  checkPayment: (paymentId: string) => Promise<Result>;
  /** The card typed into Square's own form, as its one-time token: paid with, and kept for the hold. */
  paySquareCard: (paymentId: string, source: string) => Promise<Result>;
  /** The same with nothing to pay today, or for another card later. */
  cardEntered: (formId: string, source: string) => Promise<Result>;
  paymentReturned: (paymentId: string) => Promise<{ ok: boolean }>;
  simulatePayment: () => Promise<Result>;
  updateAccess: (notes: string) => Promise<Result>;
  /** Asks for a code by email. The words are the same whether or not there is credit under that email. */
  askCreditCode: () => Promise<Result & { words?: string }>;
  enterCreditCode: (code: string) => Promise<Result>;
  useCredit: (use: boolean) => Promise<Result>;
  enterReferral: (code: string) => Promise<Result>;
  /** This customer's own code for the public link, or null where the company has no referrals. */
  shareCode: () => Promise<Result & { code?: string | null }>;
  stopCard: () => Promise<Result>;
  requestChange: (kind: "reschedule" | "cancel" | "other", message: string) => Promise<Result>;
};

export type BookingCtx = {
  def: Definition;
  company: CompanyFace & { brandColor: string; accentColor: string; texting?: { consent: string; version: number; terms: string; privacy: string } | null };
  heroUrl: string | null;
  token: string | null;
  view: SessionView | null;
  actions: BookingActions;
  step: StepId;
  steps: StepId[];
  go: (step: StepId) => void;
  next: () => void;
  back: (() => void) | null;
  preview: boolean;
  /** False when this browser keeps nothing: a page that leaves could not find the booking again. */
  persistent: boolean;
  /** Where a phone's bar of buttons is drawn: the end of the page, so it can stick to the bottom of whatever scrolls. */
  bar?: HTMLElement | null;
  /** Live page only: leaves this booking as it is and starts another one. */
  startOver?: () => void;
};

export const Ctx = createContext<BookingCtx | null>(null);

export function useBooking(): BookingCtx {
  const value = useContext(Ctx);
  if (!value) throw new Error("useBooking outside a booking");
  return value;
}

export function copyOf(def: Definition, step: StepId) {
  return def.steps.find((s) => s.id === step)!;
}

export function sectionOn(def: Definition, step: StepId, section: string): boolean {
  return copyOf(def, step).sections.some((s) => s.id === section && !s.hidden);
}

/** Who is paying, for the provider's own check of the card. Only what they typed on this booking. */
export function buyerOf(view: SessionView | null | undefined): { givenName?: string; familyName?: string; email?: string } {
  const contact = view?.contact;
  return contact ? { givenName: contact.firstName, familyName: contact.lastName, email: contact.email } : {};
}
