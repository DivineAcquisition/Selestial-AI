"use client";

/**
 * Property details and the agreement, checkout, and confirmation: the reference's last three screens.
 * Checkout is one centered column of stacked cards; payment goes through the company's own provider (payment.tsx); and
 * the confirmation says exactly which state the booking is in, never more.
 */
import { ArrowLeft, Bank, CalendarBlank, CalendarCheck, CheckCircle, Clock, Envelope, House, Lock, MapPin, PencilSimple, Receipt, ShieldCheck, Sparkle, WarningCircle } from "@phosphor-icons/react";
import { useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";

import { AddressSearchInput, type SuggestionLook } from "@/components/address-search";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { CustomQuestion } from "../../../convex/lib/booking/definition";
import { nextStepsFor } from "../../../convex/lib/booking/nextSteps";
import { buyerOf, copyOf, sectionOn, useBooking } from "./context";
import { AgreementText, CalendarLinks, CreditBox, MoneyBox, ReferralBox, ShareBox, SignedAgreement } from "./extras";
import { BottomBar, Editable, Field, focusField, Notice, Pill, StepHeading } from "./parts";
import { Payment } from "./payment";
import { dueWords, Faqs } from "./step-service";
import { TrustRow } from "./step-start";
import { SummaryDetails, useSlow } from "./summary";
import { moneyExact } from "./theme";

import { CardForm, returnedForm, type CardFormView, type HoldLook } from "@/components/pay/card-hold";
import { Checkbox, ChoiceChips, RadioButtonGroup, Select } from "@/components/ui/selection";
import { useStill } from "@/components/still";
import { phoneWords } from "@/lib/app/client-words";

// ── Details and agreement ────────────────────────────────────────────────────────────────────────

function QuestionInput({ q, value, onChange }: { q: CustomQuestion; value: unknown; onChange: (v: string | number | boolean | string[] | undefined) => void }) {
  const id = `bk-q-${q.id}`;
  const chip = (active: boolean) => cn("rounded-lg border px-3 py-2 text-sm", active ? "border-[var(--bk-brand)] bg-[rgb(var(--bk-brand-rgb)/0.1)] font-medium text-[color:var(--bk-brand-text)]" : "border-[color:var(--bk-hairline)] hover:border-[rgb(var(--bk-brand-rgb)/0.4)]");
  return (
    <Field id={id} label={q.label} required={q.required} help={q.help}>
      {q.type === "long_text" ? (
        <textarea id={id} className="bk-input resize-none" maxLength={q.max} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />
      ) : q.type === "short_text" ? (
        <input id={id} className="bk-input" maxLength={q.max} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />
      ) : q.type === "number" ? (
        <input id={id} className="bk-input" inputMode="numeric" value={value === undefined ? "" : String(value)} onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value.replace(/\D/g, "")))} />
      ) : q.type === "date" ? (
        <input id={id} type="date" className="bk-input" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />
      ) : q.type === "yes_no" ? (
        <RadioButtonGroup id={id} className="flex gap-2">
          {[true, false].map((b) => (
            <button key={String(b)} type="button" role="radio" aria-checked={value === b} className={chip(value === b)} onClick={() => onChange(b)}>
              {b ? "Yes" : "No"}
            </button>
          ))}
        </RadioButtonGroup>
      ) : q.type === "choice" ? (
        <Select value={(value as string) ?? ""} onValueChange={(next) => onChange(next || undefined)} options={q.options.map((o) => ({ value: o, label: o }))} emptyLabel="Choose…" placeholder="Choose…" className="bk-input" id={id} searchable="auto" />
      ) : (
        <ChoiceChips aria-label={q.label} options={q.options.map((o) => ({ value: o, label: o }))} value={(value as string[]) ?? []} onValueChange={onChange} />
      )}
    </Field>
  );
}

/** Draws with a finger or mouse; keeps the strokes as an SVG path. Typing the name is always enough. */
function SignaturePad({ onChange }: { onChange: (path: string | undefined) => void }) {
  const ref = useRef<SVGSVGElement>(null);
  const [path, setPath] = useState("");
  const drawing = useRef(false);
  const point = (e: React.PointerEvent) => {
    const box = ref.current!.getBoundingClientRect();
    return `${Math.round(((e.clientX - box.left) / box.width) * 400)} ${Math.round(((e.clientY - box.top) / box.height) * 120)}`;
  };
  return (
    <div>
      <svg
        ref={ref}
        viewBox="0 0 400 120"
        role="img"
        aria-label="Signature drawing area (optional)"
        className="h-28 w-full touch-none rounded-lg border border-dashed border-[color:var(--bk-hairline)] bg-white"
        onPointerDown={(e) => {
          drawing.current = true;
          (e.target as Element).setPointerCapture?.(e.pointerId);
          setPath((p) => `${p} M ${point(e)}`);
        }}
        onPointerMove={(e) => drawing.current && setPath((p) => `${p} L ${point(e)}`)}
        onPointerUp={() => {
          drawing.current = false;
          onChange(path.trim() || undefined);
        }}
      >
        <path d={path} fill="none" stroke="#0b0a11" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {path ? (
        <button
          type="button"
          className="mt-1 text-xs text-[color:var(--bk-muted-text)] underline"
          onClick={() => {
            setPath("");
            onChange(undefined);
          }}
        >
          Clear drawing
        </button>
      ) : null}
    </div>
  );
}

function Agreement() {
  const { view, actions } = useBooking();
  const agreement = view?.agreement;
  const [name, setName] = useState(view?.contact ? `${view.contact.firstName} ${view.contact.lastName}` : "");
  const [drawn, setDrawn] = useState<string | undefined>(undefined);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!agreement) return null;
  return (
    <Editable id="agreement" label="the agreement" className="space-y-4 border-t border-[color:var(--bk-hairline)] pt-6 text-left">
      <div className="flex items-center gap-2">
        <Sparkle className="h-5 w-5 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" />
        <h3 className="text-base font-semibold @3xl:text-lg">Sign your service agreement</h3>
      </div>
      {agreement.accepted ? (
        <Notice tone="good" title={`Signed by ${agreement.signerName}`}>
          A copy of exactly what you signed is kept with your booking.
        </Notice>
      ) : agreement.markdown ? (
        <>
          <div tabIndex={0} aria-label={agreement.title} className="max-h-64 overflow-y-auto rounded-lg border border-[color:var(--bk-hairline)] bg-[var(--bk-muted)] p-4 text-[13px] leading-relaxed">
            <AgreementText markdown={agreement.markdown} />
          </div>
          <Field id="bk-sign-name" label="Type your full name to sign" required>
            <input id="bk-sign-name" className="bk-input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">Draw your signature (optional)</p>
            <SignaturePad onChange={setDrawn} />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox className="mt-1" checked={agreed} onCheckedChange={(checked) => setAgreed(checked)} />
            <span>I have read and agree to the {agreement.title}.</span>
          </label>
          {error ? <Notice tone="bad" title={error} /> : null}
          <button
            type="button"
            disabled={!agreed || name.trim().split(/\s+/).length < 2 || busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              const result = await actions.sign(name.trim(), drawn, agreement.hash!);
              setBusy(false);
              if (!result.ok) setError(result.why);
            }}
            className="bk-btn h-11 w-full"
          >
            {busy ? "Signing…" : "Sign agreement"}
          </button>
        </>
      ) : (
        <Notice tone="info" title="The agreement appears once your details are saved." />
      )}
    </Editable>
  );
}

/** The address suggestions in the booking page's own colors. */
const BOOKING_LOOK: SuggestionLook = {
  list: "border-[#dedbe6] bg-white",
  active: "bg-[rgba(var(--bk-brand-rgb),0.08)]",
  main: "text-[color:var(--bk-ink)]",
  muted: "text-[color:var(--bk-muted-text)]",
};

export function DetailsStep() {
  const { def, view, actions, next, back } = useBooking();
  const copy = copyOf(def, "details").copy;
  const [address, setAddress] = useState({ line1: view?.address?.line1 ?? "", line2: view?.address?.line2 ?? "", city: view?.address?.city ?? "", region: view?.address?.region ?? "", postalCode: view?.address?.postalCode ?? view?.postalCode ?? "" });
  const [answers, setAnswers] = useState<Record<string, string | number | boolean | string[]>>(() => ({ ...(view?.answers ?? {}) }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A picked address in another ZIP than the one this booking was priced for: it is not filled in. */
  const [zipNote, setZipNote] = useState<string | null>(null);
  if (!view) return null;
  const questions = view.questions.filter((q) => !q.showIf || (q.showIf.kind === "answer_equals" ? String(answers[q.showIf.questionId]) === q.showIf.value : true));
  const missing = [
    ...(address.line1.trim() ? [] : [{ id: "bk-line1", label: "Street address" }]),
    ...(address.city.trim() ? [] : [{ id: "bk-city", label: "City" }]),
    ...(address.region.trim() ? [] : [{ id: "bk-state", label: "State" }]),
    ...questions.filter((q) => q.required && (answers[q.id] === undefined || answers[q.id] === "" || (Array.isArray(answers[q.id]) && (answers[q.id] as string[]).length === 0)) && !(q.purpose === "access" && view.accessSaved)).map((q) => ({ id: `bk-q-${q.id}`, label: q.label })),
  ];
  const paidFor = view.payment.state === "succeeded" || view.payment.state === "simulated";
  const agreementPending = Boolean(view.agreement && !view.agreement.accepted);
  const saveLabel = agreementPending ? "Save details" : paidFor ? "Finish my booking" : copy.button || "Continue";
  const save = async () => {
    if (missing.length) {
      setError(`Please add: ${missing.map((m) => m.label).join(", ")}.`);
      focusField(missing[0]!.id);
      return;
    }
    setBusy(true);
    setError(null);
    const clean: Record<string, string | number | boolean | string[]> = {};
    for (const [k, value] of Object.entries(answers)) if (value !== undefined && value !== "") clean[k] = value;
    const result = await actions.setDetails({ line1: address.line1, ...(address.line2.trim() ? { line2: address.line2 } : {}), city: address.city, region: address.region, postalCode: address.postalCode }, clean);
    setBusy(false);
    if (!result.ok) return setError(result.why);
    // Paid already: finishing the details finishes the booking, and the page follows its new state by itself.
    if (paidFor || result.outOfArea) return;
    if (result.complete && (!view.agreement || view.agreement.accepted)) next();
  };
  return (
    <div className="flex flex-1 items-start justify-center px-3 py-8 @3xl:px-4 @3xl:py-12">
      <div className="bk-card w-full max-w-lg overflow-hidden">
        <div className="h-1.5 w-full bk-solid" />
        <div className="space-y-3 px-5 pb-4 pt-6 text-center @3xl:px-6">
          <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[rgb(var(--bk-brand-rgb)/0.1)]">
            <House className="h-7 w-7 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" />
          </div>
          <Editable id="copy:details" label="the heading">
            <h1 data-editable-text className="text-lg font-semibold tracking-tight @3xl:text-xl">{copy.title}</h1>
            <p data-editable-text className="mx-auto max-w-sm text-sm text-[color:var(--bk-muted-text)]">{paidFor ? "Payment received. Your time is held for you: add these details to finish your booking. You won't be asked to pay again." : copy.subtitle}</p>
          </Editable>
        </div>
        <form
          id="bk-details"
          className="space-y-6 px-5 pb-6 @3xl:px-6"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="space-y-4 text-left">
            <h3 className="text-base font-semibold @3xl:text-lg">Service address</h3>
            <Field id="bk-line1" label="Street address" required>
              <AddressSearchInput
                id="bk-line1"
                label="Street address"
                className="bk-input"
                look={BOOKING_LOOK}
                messageClassName="text-[color:var(--bk-muted-text)]"
                value={address.line1}
                onChange={(line1) => {
                  setZipNote(null);
                  setAddress({ ...address, line1 });
                }}
                onPick={(picked) => {
                  // The price and coverage were worked out for the ZIP code given first, which stays fixed here.
                  const zip = picked.postalCode.slice(0, 5);
                  if (address.postalCode && zip && zip !== address.postalCode.slice(0, 5)) {
                    setZipNote(`That address is in ${zip}, but this booking is for ${address.postalCode}. Choose an address in ${address.postalCode}, or go back to change the ZIP code.`);
                    return;
                  }
                  setZipNote(null);
                  setAddress({ ...address, line1: picked.line1, line2: picked.line2 || address.line2, city: picked.city, region: picked.region });
                }}
              />
              {zipNote ? (
                <p role="alert" className="mt-1.5 text-xs text-[color:var(--bk-ink)]">
                  {zipNote}
                </p>
              ) : null}
            </Field>
            <Field id="bk-line2" label="Apartment, suite or unit">
              <input id="bk-line2" className="bk-input" autoComplete="address-line2" value={address.line2} onChange={(e) => setAddress({ ...address, line2: e.target.value })} />
            </Field>
            <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-3">
              <Field id="bk-city" label="City" required>
                <input id="bk-city" className="bk-input" autoComplete="address-level2" value={address.city} onChange={(e) => setAddress({ ...address, city: e.target.value })} />
              </Field>
              <Field id="bk-state" label="State" required>
                <input id="bk-state" className="bk-input" autoComplete="address-level1" maxLength={40} value={address.region} onChange={(e) => setAddress({ ...address, region: e.target.value })} />
              </Field>
              <Field id="bk-postal" label="ZIP code">
                <input id="bk-postal" className="bk-input bg-[var(--bk-muted)]" readOnly value={address.postalCode} />
              </Field>
            </div>
          </div>
          {questions.length ? (
            <Editable id="questions" label="your questions" className="space-y-4 border-t border-[color:var(--bk-hairline)] pt-6 text-left">
              <h3 className="text-base font-semibold @3xl:text-lg">About the property</h3>
              {questions.map((q) => (
                <QuestionInput key={q.id} q={q} value={answers[q.id]} onChange={(value) => setAnswers((all) => ({ ...all, [q.id]: value as never }))} />
              ))}
              {view.accessSaved ? <p className="text-xs text-[color:var(--bk-muted-text)]">Access details are saved and shown only to your assigned team. Enter them again to replace them.</p> : null}
            </Editable>
          ) : null}
          {error ? <Notice tone="bad" title={error} /> : null}
          <div className="hidden @3xl:block">
            <button type="submit" disabled={busy} className="bk-btn h-14 w-full text-base">
              {busy ? "Saving…" : saveLabel}
            </button>
          </div>
          {view.address ? <Agreement /> : null}
          {view.address && !agreementPending && !paidFor && view.states.answers === "complete" ? (
            <div className="hidden @3xl:block">
              <button type="button" onClick={next} className="bk-btn-outline h-11 w-full">
                Continue to checkout
              </button>
            </div>
          ) : null}
        </form>
      </div>
      <BottomBar onBack={back ?? undefined} form="bk-details" continueLabel={saveLabel} busy={busy} />
    </div>
  );
}

// ── Checkout ─────────────────────────────────────────────────────────────────────────────────────

function Row({ icon, label, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <span className="flex items-center gap-1.5 text-[color:var(--bk-muted-text)]">
        {icon}
        {label}
      </span>
      <span className="text-right font-semibold">{value}</span>
    </div>
  );
}

function NextSteps({ title = "What happens next" }: { title?: string }) {
  const { def, view } = useBooking();
  const steps = nextStepsFor(def.content.nextSteps, { agreed: view?.hold?.accepted, state: view?.confirmation.hold?.state });
  return (
    <Editable id="section:next_steps" label="next steps" className="bk-card p-5 text-left @2xl:p-6">
      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--bk-brand-text)]">{title}</p>
      <ol className="mt-5">
        {steps.map((s, i) => (
          <li key={s.id} className="relative flex gap-3 pb-5 last:pb-0">
            {i < steps.length - 1 ? <span aria-hidden className="absolute left-[17px] top-9 h-[calc(100%-2.25rem)] w-px bg-[rgb(var(--bk-brand-rgb)/0.25)]" /> : null}
            <span className="relative z-[1] grid h-9 w-9 shrink-0 place-items-center rounded-xl bk-solid">
              <CheckCircle className="h-4 w-4" aria-hidden weight="bold" />
            </span>
            <div className="pt-1">
              <p className="text-[14.5px] font-medium">{s.title}</p>
              {s.body ? <p className="mt-0.5 text-[13.5px] leading-relaxed text-[color:var(--bk-muted-text)]">{s.body}</p> : null}
            </div>
          </li>
        ))}
      </ol>
    </Editable>
  );
}

/** Whether the rest may be charged to today's card once the work is done. Its own box: paying today never means yes to it. */
function LaterCharge() {
  const { view, actions } = useBooking();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const offer = view?.autopay;
  // A plan's own terms are with the plan, above the payment, and aren't optional.
  if (!offer || offer.required) return null;
  return (
    <div className="mb-4 rounded-lg border border-[color:var(--bk-hairline)] bg-white p-3 text-sm">
      <label className="flex cursor-pointer items-start gap-2">
        <Checkbox
          className="mt-0.5 shrink-0"
          checked={offer.accepted}
          disabled={busy}
          onCheckedChange={async (on) => {
            setBusy(true);
            setError(null);
            const result = await actions.allowAutopay(on, offer.hash);
            setBusy(false);
            if (!result.ok) setError(result.why);
          }}
        />
        <span>{offer.words}</span>
      </label>
      <p className="mt-2 text-xs text-[color:var(--bk-muted-text)]">This is optional. Leave it empty and you get a link to pay the rest yourself.</p>
      {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
    </div>
  );
}

const HOLD_LOOK: HoldLook = { button: "bk-btn h-12 w-full text-base", quiet: "bk-btn-outline h-11 w-full text-sm", box: "rounded-lg border border-[color:var(--bk-hairline)] bg-white p-4", muted: "text-sm text-[color:var(--bk-muted-text)]", bad: "text-sm text-red-700" };

/**
 * The temporary hold before the visit: what is paid today, what is held and when, when it is collected and what cancelling
 * does, then the box beside the exact words. It starts empty. Where the company needs one, the other way out is right here.
 */
function HoldTerms() {
  const { view, actions, company } = useBooking();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hold = view?.hold;
  if (!hold || !view.quote) return null;
  const act = async (run: () => Promise<{ ok: true } | { ok: false; why: string }>) => {
    setBusy(true);
    setError(null);
    const result = await run();
    setBusy(false);
    if (!result.ok) setError(result.why);
  };
  return (
    <section aria-label="Card hold before your visit" className="mb-4 space-y-3 rounded-lg border border-[color:var(--bk-hairline)] bg-white p-4 text-sm">
      <div className="space-y-2">
        <Row icon={null} label="Total" value={moneyExact(view.quote.grandTotalCents ?? 0)} />
        <Row icon={null} label="Charged today" value={moneyExact(hold.paidNowCents)} />
        <Row icon={null} label="Temporary hold" value={`Up to ${moneyExact(hold.capCents)}`} />
        <Row icon={null} label="Placed" value={hold.soon ? "Once your booking is confirmed" : `Around ${hold.placedLabel}`} />
        <Row icon={null} label="Collected" value="After your visit is reviewed" />
        <Row icon={null} label="If you cancel" value="The hold is released" />
      </div>
      <label className="flex cursor-pointer items-start gap-2 border-t border-[color:var(--bk-hairline)] pt-3">
        <Checkbox className="mt-0.5 shrink-0" checked={hold.accepted} disabled={busy || hold.cardSaved} onCheckedChange={(on) => void act(() => actions.agreeHold(on, hold.hash))} />
        <span className="[overflow-wrap:anywhere]">{hold.words}</span>
      </label>
      {hold.declined === "pay_link" ? (
        <p className="text-xs text-[color:var(--bk-muted-text)]">This is optional. Leave it empty and {company.name} sends you a link to pay the rest.</p>
      ) : hold.accepted ? null : (
        <div className="space-y-2">
          <p className="text-xs text-[color:var(--bk-muted-text)]">{company.name} asks for this hold to book online. Rather not? Send your booking as a request and agree another way to pay with them. Nothing is charged.</p>
          <button type="button" disabled={busy} className="bk-btn-outline h-11 w-full text-sm" onClick={() => void act(() => actions.arrangePayment(true))}>
            Arrange another way to pay
          </button>
        </div>
      )}
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    </section>
  );
}

/** Nothing is paid today, so the card is saved on a form of its own. The booking is made when Stripe says it was. */
function HoldCard() {
  const { view, actions, company, token } = useBooking();
  const [formId, setFormId] = useState<string | null>(returnedForm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef<string | null>(null);
  const form = useQuery(api.bookingSessions.cardForm, token && formId ? { token, formId: formId as Id<"cardForms"> } : "skip") as CardFormView | null | undefined;
  useEffect(() => {
    if (formId && returnedForm() === formId) void actions.cardReturned(formId);
    // Asked once, for the address the bank sent them back to.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const begin = async () => {
    setBusy(true);
    setError(null);
    key.current ??= `card-${crypto.randomUUID()}`;
    const answer = await actions.startCardForm(key.current);
    setBusy(false);
    if (!answer.ok) return setError(answer.why);
    key.current = null;
    setFormId(answer.formId ?? null);
  };
  if (view?.hold?.cardSaved) return <Notice tone="info" title="Your card is saved">Confirming your booking…</Notice>;
  // A test shows what comes next without a real form.
  if (view?.test) return <Notice tone="info" title="A customer saves their card here">A test booking never saves a real card. Everything after this works the same.</Notice>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-[color:var(--bk-muted-text)]">First your card is saved, with nothing charged. The hold comes later, and is separate.</p>
      {formId ? (
        <CardForm form={form} look={HOLD_LOOK} brand={company.brandColor} label="Save my card and book" buyer={buyerOf(view)} onReturned={() => actions.cardReturned(formId)} onSource={(source) => actions.cardEntered(formId, source)} onAgain={() => { setFormId(null); void begin(); }} />
      ) : (
        <button type="button" disabled={busy} onClick={() => void begin()} className="bk-btn h-14 w-full text-lg">
          {busy ? "Opening…" : "Add my card"}
        </button>
      )}
      {error ? <Notice tone="bad" title={error} /> : null}
    </div>
  );
}

/** They asked to arrange payment with the company instead of agreeing to a hold: the way back. */
function BackFromArranging() {
  const { view, actions } = useBooking();
  const [busy, setBusy] = useState(false);
  if (!view?.arranging) return null;
  return (
    <button type="button" disabled={busy} className="mt-3 text-sm underline underline-offset-2" onClick={async () => { setBusy(true); await actions.arrangePayment(false); setBusy(false); }}>
      Go back to booking online
    </button>
  );
}

/** Starting a plan: what is for today, what comes after, when, how it ends, and the box without which nothing starts. */
function PlanTerms() {
  const { view, actions } = useBooking();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const plan = view?.plan;
  const terms = view?.autopay?.required ? view.autopay : null;
  if (!plan || !view.quote) return null;
  const total = view.quote.grandTotalCents;
  return (
    <section aria-label="Your plan" className="bk-card space-y-3 p-5 text-left">
      <p className="text-base font-semibold">Your plan</p>
      {view.schedule ? <Row icon={null} label="First visit" value={`${view.schedule.label}${plan.first ? `, ${plan.first}` : ""}`} /> : null}
      <Row icon={null} label="How often" value={view.summary?.cadence.visits ?? "—"} />
      {total !== null ? <Row icon={null} label={plan.kind === "monthly" ? "First month" : "First visit's price"} value={moneyExact(total)} /> : null}
      {view.quote.dueNowCents > 0 ? <Row icon={null} label="Paid today" value={moneyExact(view.quote.dueNowCents)} /> : null}
      {view.quote.balanceCents > 0 ? <Row icon={null} label="After the first visit" value={moneyExact(view.quote.balanceCents)} /> : null}
      {plan.later ? <Row icon={null} label="After that" value={plan.later} /> : null}
      {plan.next ? <Row icon={null} label="First renewal" value={plan.next} /> : null}
      <Row icon={null} label="Paid with" value={plan.collect === "card" ? "The card you pay with today" : `A link ${view.company.name} sends you`} />
      <div className="text-sm">
        <p className="text-[color:var(--bk-muted-text)]">To end it</p>
        <p className="font-medium [overflow-wrap:anywhere]">{plan.cancellation}</p>
      </div>
      {terms ? (
        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-[color:var(--bk-hairline)] bg-white p-3 text-sm">
          <Checkbox
            className="mt-0.5 shrink-0"
            checked={terms.accepted}
            disabled={busy}
            onCheckedChange={async (on) => {
              setBusy(true);
              setError(null);
              const result = await actions.allowAutopay(on, terms.hash);
              setBusy(false);
              if (!result.ok) setError(result.why);
            }}
          />
          <span className="[overflow-wrap:anywhere]">{terms.words}</span>
        </label>
      ) : null}
      {error ? <Notice tone="bad" title={error} /> : null}
    </section>
  );
}

const lengthWords = (minutes: number, crew = 1) => `${Math.round((minutes / 60) * 2) / 2} hours${crew > 1 ? `, ${crew} cleaners` : ""}`;

/** When the team comes: one visit, or each of two with its own service, length and time. */
function Times() {
  const { view } = useBooking();
  if (!view?.schedule) return null;
  const day = <CalendarBlank className="h-3.5 w-3.5" aria-hidden />;
  const clock = <Clock className="h-3.5 w-3.5" aria-hidden />;
  if (!view.pair) {
    return (
      <>
        <Row icon={day} label="Date" value={view.schedule.label} />
        <Row icon={clock} label="Arrival" value={view.schedule.windowLabel} />
      </>
    );
  }
  const visits = [
    { time: view.schedule, minutes: view.quote?.elapsedMinutes, crew: view.quote?.crew },
    { time: view.followUp, minutes: view.pair.elapsedMinutes, crew: view.pair.crew },
  ];
  return (
    <>
      {visits.map(({ time, minutes, crew }, i) => (
        <section key={i} aria-label={i === 0 ? "First visit" : "Second visit"} className="space-y-2 rounded-lg border border-[color:var(--bk-hairline)] bg-white/70 p-3">
          <p className="text-sm font-semibold">
            {i === 0 ? "First visit" : "Second visit"}: {view.summary?.visits?.[i]?.name}
          </p>
          <Row icon={day} label="Date" value={time?.label ?? "Not chosen yet"} />
          {time ? <Row icon={clock} label="Arrival" value={time.windowLabel} /> : null}
          {minutes ? <Row icon={clock} label="About" value={lengthWords(minutes, crew)} /> : null}
        </section>
      ))}
    </>
  );
}

/** How often, what one price buys, and what comes after the first one. Said only from the summary, never guessed. */
function HowOften() {
  const cadence = useBooking().view?.summary?.cadence;
  if (!cadence) return null;
  return (
    <>
      <Row icon={null} label="How often" value={cadence.visits} />
      {cadence.kind !== "one_time" ? <Row icon={null} label="Priced" value={cadence.price} /> : null}
      {cadence.renews ? <Row icon={null} label={`After ${cadence.first?.replace(/^The/, "the") ?? "that"}`} value={cadence.renews} /> : null}
      {cadence.extras ? <p className="text-xs text-[color:var(--bk-muted-text)]">{cadence.extras}</p> : null}
    </>
  );
}

/** The company's own policies: to read, and to tick where the page asks. Kept apart from the signed agreement. */
function Policies() {
  const { view, actions } = useBooking();
  const [error, setError] = useState<string | null>(null);
  const [ticked, setTicked] = useState<string[] | null>(null);
  const policies = view?.policies ?? [];
  if (!policies.length) return null;
  const accepted = ticked ?? policies.filter((p) => p.accepted).map((p) => p.id);
  const tick = async (id: string, on: boolean) => {
    const next = on ? [...accepted, id] : accepted.filter((x) => x !== id);
    setTicked(next);
    setError(null);
    const result = await actions.acknowledgePolicies(next);
    setTicked(null);
    if (!result.ok) setError(result.why);
  };
  const link = (p: (typeof policies)[number]) => (
    <a href={p.url} target="_blank" rel="noopener noreferrer" className="font-medium text-[color:var(--bk-brand-text)] underline underline-offset-2 [overflow-wrap:anywhere]">
      {p.label}
    </a>
  );
  const plain = policies.filter((p) => !p.acknowledge || view!.request);
  return (
    <div className="bk-card space-y-3 p-5 text-left text-sm">
      <p className="text-base font-semibold">Policies</p>
      {policies.filter((p) => !plain.includes(p)).map((p) => (
        <label key={p.id} className="flex cursor-pointer items-start gap-2">
          <Checkbox className="mt-0.5 shrink-0" checked={accepted.includes(p.id)} onCheckedChange={(on) => void tick(p.id, on)} />
          <span>I have read and accept the {link(p)}.</span>
        </label>
      ))}
      {plain.length ? <p className="flex flex-wrap gap-x-4 gap-y-1">{plain.map((p) => <span key={p.id}>{link(p)}</span>)}</p> : null}
      {error ? <Notice tone="bad" title={error} /> : null}
    </div>
  );
}

export function CheckoutStep() {
  const { def, view, actions, go, back, company } = useBooking();
  const copy = copyOf(def, "checkout").copy;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const holdLeft = useHoldLeft(view?.holdExpiresAt ?? null);
  const lookupSlow = useSlow(view?.areaLookup?.state === "pending", 25_000);
  const paying = useOnScreen("bk-finish");
  if (!view) return null;
  const quote = view.quote;
  const summary = view.summary;
  const name = summary?.name ?? "—";
  const pays = view.payment.required;
  const request = view.request;
  const checkingArea = request && view.areaLookup?.state === "pending" && !lookupSlow;
  const changed = view.states.quote === "changed" && quote !== null && quote.grandTotalCents !== null;
  // Which part to accept again, as the server saw it (outcome.ts whatChanged).
  const moved = changed ? (view.changed ?? (view.accepted?.grandTotalCents === quote!.grandTotalCents ? "due" : "price")) : null;
  const dueChanged = moved === "due";

  const finish = async () => {
    setBusy(true);
    setError(null);
    const result = request ? await actions.sendRequest() : await actions.confirm();
    setBusy(false);
    if (!result.ok) setError(result.why);
  };
  const accept = async () => {
    setBusy(true);
    setError(null);
    const result = await actions.acceptQuote({ ...quote!, grandTotalCents: quote!.grandTotalCents! }, view.schedule?.startsAt, { followUpStartsAt: view.pair ? view.followUp?.startsAt : undefined });
    setBusy(false);
    if (!result.ok) setError(result.why);
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-6">
      <StepHeading id="copy:checkout" title={copy.title} subtitle={request ? (view.requestWords ?? copy.subtitle) : pays && quote ? `${quote.policyWords}.${quote.balanceCents > 0 && quote.balanceTerms ? ` The rest: ${quote.balanceTerms.replace(/\.?$/, ".")}` : ""}` : copy.subtitle} size="lg" />
      {(moved === "time" || moved === "service" || moved === "terms") && !request ? (
        <Notice tone="warn" title={moved === "time" && view.schedule ? (view.pair && view.followUp ? `Your visits are now ${view.schedule.label} and ${view.followUp.label}` : `Your arrival time is now ${view.schedule.label}`) : "Your booking changed"}>
          <p>
            {moved === "time" && view.schedule ? `${view.schedule.windowLabel}. ${view.pair && view.followUp ? `Then ${view.followUp.windowLabel[0]!.toLowerCase()}${view.followUp.windowLabel.slice(1)}. ` : ""}` : "Check the service, what's included and the terms below. "}
            Your total is {moneyExact(quote!.grandTotalCents!)}, with {quote!.dueNowCents > 0 ? moneyExact(quote!.dueNowCents) : "nothing"} due today. Nothing is charged until you accept.
          </p>
          <button type="button" disabled={busy} className="bk-btn mt-3 h-11 w-full" onClick={() => void accept()}>
            {busy ? "Saving…" : moved === "time" ? "Accept this time" : "Accept these changes"}
          </button>
        </Notice>
      ) : changed && !request ? (
        <Notice tone="warn" title={dueChanged ? `The amount due today is now ${moneyExact(quote!.dueNowCents)}` : `The price is now ${moneyExact(quote!.grandTotalCents!)}`}>
          <p>
            {dueChanged && view.accepted ? `It was ${moneyExact(view.accepted.dueNowCents)}. Your total is still ${moneyExact(quote!.grandTotalCents!)}` : `${view.accepted ? `It was ${moneyExact(view.accepted.grandTotalCents)}. ` : ""}${moneyExact(quote!.dueNowCents)} is due today`}
            {quote!.balanceCents > 0 ? `, with ${moneyExact(quote!.balanceCents)} due later.` : "."} Nothing is charged until you accept.
          </p>
          <button type="button" disabled={busy} className="bk-btn mt-3 h-11 w-full" onClick={() => void accept()}>
            {busy ? "Saving…" : dueChanged ? `Accept ${moneyExact(quote!.dueNowCents)} due today` : `Accept ${moneyExact(quote!.grandTotalCents!)}`}
          </button>
        </Notice>
      ) : null}
      {view.states.capacity === "expired" && !request ? (
        <Notice tone="warn" title="Your held time ended">
          Please choose a time again.
          <button type="button" className="bk-btn-outline mt-3 h-10 w-full" onClick={() => go("service")}>
            Choose a time
          </button>
        </Notice>
      ) : holdLeft && !request ? (
        <p className="text-center text-xs text-[color:var(--bk-muted-text)]" aria-live="polite">
          Your time is held for {holdLeft}.
        </p>
      ) : null}

      <div className="bk-card p-5">
        <p className="mb-3 flex items-center gap-2 text-base font-semibold">
          <Sparkle className="h-4 w-4 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" /> {request ? "Your request" : "Your booking"}
        </p>
        <div className="space-y-3">
          <Row icon={null} label="Service" value={name} />
          <HowOften />
          {quote && !view.pair ? <Row icon={<Clock className="h-3.5 w-3.5" aria-hidden />} label="About" value={lengthWords(quote.elapsedMinutes, quote.crew)} /> : null}
          <hr className="border-[color:var(--bk-hairline)]" />
          <Times />
          <Row icon={<MapPin className="h-3.5 w-3.5" aria-hidden />} label="Location" value={view.address ? `${view.address.line1}, ${view.address.city}` : `ZIP ${view.postalCode}`} />
        </div>
      </div>

      {quote && quote.grandTotalCents !== null ? (
        <div className="space-y-3 rounded-[var(--bk-radius)] border-2 border-[rgb(var(--bk-brand-rgb)/0.3)] bg-[rgb(var(--bk-brand-rgb)/0.04)] p-4 @3xl:p-5">
          <div className="space-y-2 text-sm" aria-label="Price breakdown">
            {quote.lines.filter((l) => l.kind !== "billed_later").map((line) => (
              <div key={line.key} className="flex items-baseline justify-between gap-4">
                <span>
                  {line.kind === "base" && !line.key.startsWith("space:") ? (line.visit ? `${line.visit === 2 ? "Second" : "First"} visit: ${summary?.visits?.[line.visit - 1]?.name ?? name}` : (summary?.firstName ?? name)) : line.label}
                  {(line.kind === "add_on" || line.key.startsWith("space:")) && line.detail && !line.detail.startsWith("1 × ") ? <span className="block text-xs text-[color:var(--bk-muted-text)]">{line.detail}</span> : null}
                </span>
                <span className="font-medium tabular-nums">{line.amountCents < 0 ? "−" : ""}{moneyExact(Math.abs(line.amountCents))}</span>
              </div>
            ))}
            {quote.taxCents ? (
              <div className="flex items-baseline justify-between">
                <span>{quote.taxLabel ?? "Tax"}</span>
                <span className="font-medium tabular-nums">{moneyExact(quote.taxCents)}</span>
              </div>
            ) : null}
            <div className="flex items-baseline justify-between border-t border-[rgb(var(--bk-brand-rgb)/0.15)] pt-2">
              <span className="font-semibold">{request ? (quote.outcome === "firm" ? "Price" : "Estimate") : "Total"}{summary && summary.cadence?.kind !== "one_time" && summary.cadence ? <span className="font-normal text-[color:var(--bk-muted-text)]"> {summary.cadence.price}</span> : null}</span>
              <span className="font-semibold tabular-nums">{moneyExact(quote.grandTotalCents)}</span>
            </div>
            {quote.creditCents > 0 ? (
              <>
                <div className="flex items-baseline justify-between">
                  <span>Your credit</span>
                  <span className="font-medium tabular-nums">−{moneyExact(quote.creditCents)}</span>
                </div>
                <div className="flex items-baseline justify-between">
                  <span className="font-semibold">Left to pay</span>
                  <span className="font-semibold tabular-nums">{moneyExact(quote.grandTotalCents - quote.creditCents)}</span>
                </div>
              </>
            ) : null}
          </div>
          {pays ? (
            <>
              <div className="flex items-baseline justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <Pill tone="solid">{quote.balanceCents > 0 ? "Deposit" : quote.creditCents > 0 ? "The rest" : "Full payment"}</Pill>
                    <span className="text-base font-bold">Pay now</span>
                  </div>
                  <p className="mt-0.5 text-xs text-[color:var(--bk-muted-text)]">Charged when you pay</p>
                </div>
                <span className="text-2xl font-extrabold tabular-nums text-[color:var(--bk-brand-text)] @3xl:text-3xl">{moneyExact(quote.dueNowCents)}</span>
              </div>
              {quote.balanceCents > 0 ? (
                <div className="flex items-baseline justify-between rounded-md border border-[rgb(var(--bk-brand-rgb)/0.15)] bg-white/60 px-3 py-2">
                  <div>
                    <div className="text-sm font-semibold">Remaining balance</div>
                    <p className="mt-0.5 text-xs text-[color:var(--bk-muted-text)]">{quote.balanceTerms || "Due after the visit"}</p>
                  </div>
                  <span className="text-lg font-bold tabular-nums @3xl:text-xl">{moneyExact(quote.balanceCents)}</span>
                </div>
              ) : null}
            </>
          ) : !request ? (
            <p className="text-xs text-[color:var(--bk-muted-text)]">Nothing is due today. {quote.creditCents > 0 && quote.balanceCents === 0 ? "Your credit pays for all of it." : view.outcome?.laterWords || quote.balanceTerms || "You'll get an invoice after the visit."}</p>
          ) : null}
        </div>
      ) : null}

      {!request ? <CreditBox /> : null}
      <ReferralBox />

      {summary && (summary.property.length || summary.extras.length || (sectionOn(def, "checkout", "included") && (summary.itemCount || summary.excluded.length))) ? (
        <Editable id="section:included" label="what's included" className="bk-card p-5 text-left">
          <SummaryDetails summary={summary} showIncluded={sectionOn(def, "checkout", "included")} />
        </Editable>
      ) : null}

      {sectionOn(def, "checkout", "next_steps") && def.content.nextSteps.length ? <NextSteps /> : null}
      {sectionOn(def, "checkout", "faq") && def.content.faqs.length ? <Faqs /> : null}

      <PlanTerms />
      <Policies />
      <div id="bk-finish" className="scroll-mt-28">
      <Editable id="payment" label="payment" className="bk-card p-5 text-left @2xl:p-6">
        <p className="flex items-center gap-2 text-lg font-semibold">
          {pays ? <Bank className="h-5 w-5 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" /> : <Receipt className="h-5 w-5 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" />}
          {pays ? "Payment details" : request ? "Send your request" : "Confirm your booking"}
        </p>
        <p className="mb-4 mt-1 text-sm text-[color:var(--bk-muted-text)]">{pays && quote ? `Pay ${moneyExact(quote.dueNowCents)} now${quote.balanceCents > 0 ? ` · ${moneyExact(quote.balanceCents)} later` : ""}` : request ? "Nothing is charged." : "Nothing is charged now."}</p>
        {view.eligible?.ok === false && view.payment.state !== "succeeded" && view.payment.state !== "processing" ? (
          <Notice tone="warn" title={view.eligible.why ?? "Online booking is unavailable right now."}>
            Nothing was charged and your booking isn&apos;t confirmed.
          </Notice>
        ) : pays ? (
          <>
            {view.addressUnplaced && view.address ? (
              <div className="mb-4">
                <Notice tone="warn" title="Is this address right?">
                  <p>We couldn&apos;t find {[view.address.line1, view.address.city].join(", ")} on the map. If it&apos;s right, go ahead and pay. If not, go back and correct it.</p>
                </Notice>
              </div>
            ) : null}
            <LaterCharge />
            <HoldTerms />
            {view.hold?.declined === "ask_us" && !view.hold.accepted ? null : <Payment />}
          </>
        ) : (
          <>
            {request ? null : <HoldTerms />}
            {!request && view.blockers.length && !(view.hold && view.blockers.length === 1) ? <Notice tone="info" title="Before confirming">{view.blockers.join(" ")}</Notice> : null}
            {error ? <div className="mt-3"><Notice tone="bad" title={error} /></div> : null}
            {request ? (
              checkingArea ? (
                <Notice tone="info" title="Checking your address">
                  <p>We&apos;re making sure {company.name} serves it. This takes a few seconds.</p>
                </Notice>
              ) : (
                <Notice tone="info" title="This sends a request, not a booking">
                  <p>No card is needed and no time is reserved. {company.name} replies to agree the next step with you.</p>
                </Notice>
              )
            ) : null}
            {!request && view.hold?.needsCard && view.hold.accepted && view.blockers.length <= 1 ? <HoldCard /> : <button type="button" disabled={busy || checkingArea || (!request && view.blockers.length > 0)} onClick={() => void finish()} className="bk-btn mt-3 h-14 w-full text-lg">
              {busy ? "Sending…" : checkingArea ? "Checking your address…" : request ? "Send request" : copy.button || "Confirm booking"}
            </button>}
            <BackFromArranging />
          </>
        )}
        <div className="mt-4 flex items-center justify-center gap-4 border-t border-[color:var(--bk-hairline)] pt-4 text-xs text-[color:var(--bk-muted-text)]">
          <span className="flex items-center gap-1">
            <Lock className="h-3.5 w-3.5" aria-hidden /> Private link
          </span>
          {pays ? (
            <span className="flex items-center gap-1">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Secure {view.payment.provider === "square" ? "Square" : "Stripe"} checkout
            </span>
          ) : null}
        </div>
      </Editable>
      </div>
      {sectionOn(def, "checkout", "trust") ? <TrustRow /> : null}
      {back ? (
        <div className="hidden @3xl:block">
          <button type="button" onClick={back} className="bk-btn-outline h-10 px-4 text-sm">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Back
          </button>
        </div>
      ) : null}
      <BottomBar onBack={back ?? undefined} onContinue={paying ? undefined : () => document.getElementById("bk-finish")?.scrollIntoView({ block: "start" })} continueLabel={pays ? "Go to payment" : request ? "Go to send request" : "Go to confirm"} priceCents={pays && view.payment.state !== "succeeded" ? quote?.grandTotalCents : undefined} priceNote={dueWords(view.outcome)} />
    </div>
  );
}

/** Whether that part of the page can be seen now: with the payment on screen, a button leading to it is one too many. */
function useOnScreen(id: string): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const part = document.getElementById(id);
    if (!part || typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver(([entry]) => setSeen(entry!.isIntersecting), { rootMargin: "0px 0px -140px 0px" });
    watch.observe(part);
    return () => watch.disconnect();
  }, [id]);
  return seen;
}

function useHoldLeft(expiresAt: number | null): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);
  if (!expiresAt || expiresAt <= now) return null;
  const minutes = Math.max(1, Math.round((expiresAt - now) / 60_000));
  return `${minutes} more minute${minutes === 1 ? "" : "s"}`;
}

// ── Confirmation ─────────────────────────────────────────────────────────────────────────────────

export function ConfirmationStep() {
  const { def, view, company, actions, startOver } = useBooking();
  const copy = copyOf(def, "confirmation").copy;
  const [access, setAccess] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [change, setChange] = useState("");
  // Inside a still (src/components/still.tsx) the title is not the page's heading.
  const Title = useStill() ? "p" : "h1";
  if (!view) return null;
  const status = view.status;
  const confirmed = status === "confirmed";
  const requested = status === "requested";
  const attention = status === "needs_attention";
  // The company gave the money back before there was a visit. Nothing is left to wait for or to finish.
  const refunded = status === "cancelled";
  const paidWaiting = !confirmed && !refunded && view.payment.state === "succeeded" && !attention;
  const processing = !confirmed && view.payment.state === "processing";
  // A question about an area the company doesn't serve is neither a booking nor a request for one.
  const inquiry = requested && view.outOfArea;
  const summary = view.summary;
  const paidCents = view.test ? (view.payment.state === "simulated" ? (view.quote?.dueNowCents ?? 0) : 0) : view.payment.paidCents;
  const total = view.quote?.grandTotalCents ?? null;
  // Once there is an invoice, it says what was paid and what is left.
  const money = refunded || requested ? null : view.confirmation.money;
  const tone = confirmed
    ? { pill: "good" as const, label: view.test ? "Test confirmed" : "Booking confirmed" }
    : refunded
      ? { pill: "muted" as const, label: "Payment refunded" }
    : inquiry
      ? { pill: "brand" as const, label: "Question sent" }
      : requested
        ? { pill: "brand" as const, label: "Request received" }
        : attention
          ? { pill: "warn" as const, label: "Needs attention" }
          : paidWaiting
            ? { pill: "warn" as const, label: "Payment received — details needed" }
            : processing
              ? { pill: "muted" as const, label: "Payment processing" }
              : { pill: "muted" as const, label: "In progress" };
  const title = confirmed ? copy.title : refunded ? "This booking was closed." : inquiry ? "Thanks. We've got your question." : requested ? def.content.requestTitle : attention ? "Your payment is received. We're confirming your booking." : paidWaiting ? "Your payment is received." : processing ? "Your payment is processing." : "Almost there.";
  const body = confirmed
    ? copy.subtitle
    : refunded
      ? `${company.name} refunded your payment, and no visit is booked. It can take your bank several days to show the refund.`
    : inquiry
      ? `This isn't a booking: nothing is reserved and nothing is charged. ${company.name} will contact you if they can serve ${view.postalCode}.`
      : requested
        ? `${def.content.requestBody} No time is reserved until ${company.name} confirms it with you.`
        : attention
          ? `Something needs a person before your visit is set. ${company.name} has your payment and will contact you. Please don't pay or book again.`
          : paidWaiting
            ? "Add the missing details to finish your booking. You won't be asked to pay again."
            : processing
              ? "This page updates when it clears. Please don't pay again."
              : "";
  return (
    <div className="px-2 py-4 @3xl:px-4 @3xl:py-12">
      <div className="mx-auto max-w-3xl">
        <div className="bk-card overflow-hidden bk-rise">
          <div className="h-1.5 w-full bk-solid" />
          <div className="space-y-3 px-6 pb-4 pt-6 text-center @3xl:space-y-4 @3xl:pb-8 @3xl:pt-8">
            <div className={cn("mx-auto mb-2 grid h-16 w-16 place-items-center rounded-2xl shadow-md @3xl:mb-4 @3xl:h-20 @3xl:w-20", confirmed ? "bg-emerald-50" : "bg-amber-50")}>
              {confirmed || requested ? <CheckCircle className="h-9 w-9 text-emerald-600 @3xl:h-12 @3xl:w-12" aria-hidden weight="duotone" /> : <WarningCircle className="h-9 w-9 text-amber-600 @3xl:h-12 @3xl:w-12" aria-hidden weight="duotone" />}
            </div>
            <div className="flex justify-center">
              <Pill tone={tone.pill}>{tone.label}</Pill>
            </div>
            <Editable id="copy:confirmation" label="the confirmation words">
              <Title data-editable-text className="text-xl font-bold tracking-tight @3xl:text-3xl">{title}</Title>
              <p data-editable-text className="mx-auto mt-2 max-w-md text-xs text-[color:var(--bk-muted-text)] @3xl:text-base">{body}</p>
            </Editable>
          </div>
          <div className="space-y-4 px-4 pb-6 @3xl:space-y-8 @3xl:px-6">
            <div className="rounded-[var(--bk-radius)] border border-[rgb(var(--bk-brand-rgb)/0.2)] bg-[rgb(var(--bk-brand-rgb)/0.05)] p-4 text-left @3xl:p-6">
              <p className="mb-3 flex items-center gap-2 text-base font-semibold @3xl:text-xl">
                <CalendarCheck className="h-5 w-5 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" /> {inquiry ? "Your question" : requested || refunded ? "What you asked for" : "Your booking details"}
              </p>
              <div className="grid gap-3">
                {refunded ? null : <Times />}
                {summary ? <Row icon={<House className="h-4 w-4" aria-hidden />} label="Service" value={summary.name} /> : null}
                {summary && !inquiry ? <HowOften /> : null}
                {summary && view.quote && !view.pair && !inquiry ? <Row icon={<Clock className="h-4 w-4" aria-hidden />} label="About" value={lengthWords(view.quote.elapsedMinutes)} /> : null}
                {inquiry ? <Row icon={<MapPin className="h-4 w-4" aria-hidden />} label="ZIP code" value={view.postalCode ?? "—"} /> : null}
                {view.address ? <Row icon={<MapPin className="h-4 w-4" aria-hidden />} label="Location" value={`${view.address.line1}, ${view.address.city}, ${view.address.region}`} /> : null}
                {total !== null && !inquiry && !money ? <Row icon={<Receipt className="h-4 w-4" aria-hidden />} label={requested ? (view.quote?.outcome === "firm" ? "Price" : "Estimate") : "Total"} value={moneyExact(total)} /> : null}
                {paidCents > 0 && !money ? <Row icon={<Receipt className="h-4 w-4" aria-hidden />} label={view.test ? "Paid (test)" : refunded ? "Refunded" : "Paid"} value={moneyExact(paidCents)} /> : null}
                {total !== null && !requested && !refunded && !money && total > paidCents ? <Row icon={<Receipt className="h-4 w-4" aria-hidden />} label="Due later" value={moneyExact(total - paidCents)} /> : null}
                <Row icon={<Envelope className="h-4 w-4" aria-hidden />} label="Reference" value={view.confirmation.reference} />
              </div>
              {confirmed && !view.test ? <CalendarLinks /> : null}
            </div>
            {!inquiry && !requested ? <MoneyBox /> : null}
            {confirmed && !view.test ? <ShareBox /> : null}
            {!inquiry ? <SignedAgreement /> : null}
            {view.plan && !inquiry && !refunded && !requested ? <PlanTerms /> : null}
            {summary && !inquiry ? (
              <div className="bk-card p-5">
                <SummaryDetails summary={summary} showIncluded={sectionOn(def, "checkout", "included")} />
              </div>
            ) : null}
            {!inquiry && !refunded && sectionOn(def, "confirmation", "next_steps") && def.content.nextSteps.length ? <NextSteps title="What happens next" /> : null}
            {confirmed && view.prep ? (
              <section aria-labelledby="bk-prep-title" className="bk-card p-5 text-left @2xl:p-6">
                <h2 id="bk-prep-title" className="flex items-center gap-2 font-semibold">
                  <House className="h-4 w-4 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" /> Before we arrive
                </h2>
                <p className="mt-2 text-[14px] leading-relaxed whitespace-pre-line text-[color:var(--bk-muted-text)]">{view.prep}</p>
              </section>
            ) : null}
            {sectionOn(def, "confirmation", "trust") ? <TrustRow /> : null}
            {confirmed && !view.test ? (
              <div className="bk-card space-y-4 p-5 text-left">
                <p className="flex items-center gap-2 font-semibold">
                  <PencilSimple className="h-4 w-4 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" /> Manage your booking
                </p>
                <Field id="bk-access-update" label="Update how the team gets in" help="Only your assigned team sees this.">
                  <textarea id="bk-access-update" className="bk-input resize-none" maxLength={600} value={access} onChange={(e) => setAccess(e.target.value)} />
                </Field>
                <button type="button" disabled={!access.trim()} onClick={async () => { const r = await actions.updateAccess(access); setSaved(r.ok ? "Access details saved." : r.why); }} className="bk-btn-outline h-10 w-full text-sm">
                  Save access details
                </button>
                <Field id="bk-change" label="Need to change or cancel?" help={`${company.name} will reply. Nothing changes until they confirm.`}>
                  <textarea id="bk-change" className="bk-input resize-none" maxLength={500} value={change} onChange={(e) => setChange(e.target.value)} />
                </Field>
                <button type="button" disabled={!change.trim()} onClick={async () => { const r = await actions.requestChange("other", change); setSaved(r.ok ? "Your request was sent." : r.why); }} className="bk-btn-outline h-10 w-full text-sm">
                  Send request
                </button>
                {saved ? <p role="status" className="text-sm text-[color:var(--bk-muted-text)]">{saved}</p> : null}
              </div>
            ) : null}
            {startOver && (confirmed || requested || refunded) && !view.test ? (
              <button type="button" onClick={startOver} className="mx-auto block min-h-11 text-sm font-medium text-[color:var(--bk-brand-text)] underline underline-offset-2">
                {inquiry ? "Try another ZIP code" : "Book another visit"}
              </button>
            ) : null}
            <p className="text-center text-xs text-[color:var(--bk-muted-text)] @3xl:text-sm">{company.email ? `Questions? Email ${company.email}` : company.phone ? `Questions? Call ${phoneWords(company.phone)}` : null}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
