"use client";

/**
 * The Expand and Enterprise waitlist form (the Owner's brief, section 09): three short steps, a question at a time, with
 * the follow-up questions shown only when they apply (what "Other" means, whether texts are OK once a number is given).
 * Before the page's script runs, every step is shown at once, so the form works without JavaScript.
 *
 * It imports only the waitlist's word lists (convex/lib/subscriptions/waitlist.ts), never the billing catalog: no price
 * can reach this page's script.
 */
import { startTransition, useActionState, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

import { joinWaitlist } from "@/app/waitlist/actions";
import { ArrowRight, Check } from "@/components/icons";
import { TurnstileNoScript, TurnstileNotice, useOneAtATime, useTurnstile } from "@/components/turnstile/turnstile";
import { buttonVariants } from "@/components/ui/button-variants";
import { WAITLIST_TRAP, type WaitlistState } from "@/lib/pricing/waitlist-submit";
import { marketingField, marketingFieldControl, marketingFieldSelect, marketingFormLabel } from "@/lib/marketing/ui";
import { TOKEN_FIELD, type TurnstileWidget } from "@/lib/turnstile/config";
import { cn } from "@/lib/utils";

import { CONFIRMATION, MARKETING_CONSENT_WORDS, SMS_CONSENT_WORDS, WAITLIST_WORDS, consentWording } from "../../../convex/lib/subscriptions/waitlist";
import { LOCATION_COUNTS, PLATFORMS, REVENUE_BANDS, TEAM_SIZES, WAITLIST_REASONS, type WaitlistPlan } from "../../../convex/lib/subscriptions/waitlistOptions";

const STEPS = ["About you", "Your business", "What you need"] as const;
const noop = () => () => undefined;
/** A customer already on Selestial joins from the workspace, where nothing is asked twice. */
const PUBLIC_PLATFORMS = PLATFORMS.filter((platform) => platform !== "selestial");

function Choice({ name, value, label, type, required, defaultChecked, onChange }: { name: string; value: string; label: string; type: "radio" | "checkbox"; required?: boolean; defaultChecked?: boolean; onChange?: (checked: boolean) => void }) {
  return (
    <label className="group relative inline-flex cursor-pointer">
      <input type={type} name={name} value={value} required={required} defaultChecked={defaultChecked} onChange={(event) => onChange?.(event.target.checked)} className="peer sr-only" />
      <span className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border bg-background px-3.5 py-2 text-[13px] font-medium text-strong transition-colors peer-checked:border-[#6838ef] peer-checked:bg-[#eee8ff] peer-checked:text-[#5126c7] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#6838ef] hover:border-[#6838ef]/50">
        {label}
      </span>
    </label>
  );
}

function Field({ label, optional, children, htmlFor }: { label: string; optional?: boolean; children: React.ReactNode; htmlFor?: string }) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={htmlFor} className={marketingFormLabel}>
        {label}
        {optional ? <span className="text-xs font-normal text-muted-foreground">Optional</span> : null}
      </label>
      {children}
    </div>
  );
}

export function WaitlistForm({ plan, source, attribution, turnstile = null }: { plan: WaitlistPlan; source: string; attribution: { utm_source?: string; utm_medium?: string; utm_campaign?: string; landingPage?: string }; turnstile?: TurnstileWidget | null }) {
  const [state, action, pending] = useActionState<WaitlistState, FormData>(joinWaitlist, { status: "idle" });
  // Turnstile, only when the page says this form takes part (src/lib/turnstile/server.ts). Without it the form submits
  // exactly as it always has.
  const verifier = useTurnstile(turnstile);
  const [checking, setChecking] = useState(false);
  const oneAtATime = useOneAtATime();
  // Until the script runs (on the server and before hydration), every step shows: the form works without JavaScript.
  const enhanced = useSyncExternalStore(noop, () => true, () => false);
  const [step, setStep] = useState(0);
  const [phone, setPhone] = useState("");
  const [other, setOther] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  useEffect(() => {
    if (state.status === "done") heading.current?.focus();
  }, [state.status]);
  // A token is good for one check: after any answer from the server, the next submission gets a fresh one.
  const { reset: resetVerifier } = verifier;
  useEffect(() => {
    if (state.status === "error") resetVerifier();
  }, [state, resetVerifier]);

  /**
   * With Turnstile: the check runs at the moment of sending, then the form is sent by hand. Sent this way React does
   * not clear the form afterwards, so a refused or failed request keeps every answer. A second click while the first
   * is still checking or sending does nothing.
   */
  const submit = turnstile
    ? async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (pending) return;
        const data = new FormData(event.currentTarget);
        await oneAtATime(async () => {
          setChecking(true);
          const token = await verifier.token();
          setChecking(false);
          if (!token && turnstile.mode === "enforce") return;
          if (token) data.set(TOKEN_FIELD, token);
          startTransition(() => action(data));
        });
      }
    : undefined;
  const busy = pending || checking;
  if (state.status === "done") {
    return (
      <div role="status" className="rounded-[20px] border border-[#6838ef]/25 bg-card p-6 text-center shadow-[0_24px_60px_-40px_rgba(104,56,239,0.6)] sm:p-8">
        <span className="mx-auto grid size-12 place-items-center rounded-full bg-[#eee8ff] text-[#5126c7]">
          <Check aria-hidden className="size-6" />
        </span>
        <h2 ref={heading} tabIndex={-1} className="mt-4 font-heading text-2xl tracking-tight text-strong outline-none">
          {CONFIRMATION.title}
        </h2>
        <p className="mx-auto mt-2 max-w-sm text-[15px] leading-relaxed text-muted-foreground">{CONFIRMATION.body}</p>
        <p className="mt-3 text-sm text-muted-foreground">{state.already ? "You were already on this list: we’ve updated your answers." : "A confirmation is on its way to your inbox."}</p>
      </div>
    );
  }

  /** Moves to the next step only when this step's own fields are filled in, as the browser checks them. */
  const next = () => {
    const fieldset = form.current?.querySelectorAll("fieldset")[step];
    const fields = fieldset ? Array.from(fieldset.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea")) : [];
    const invalid = fields.find((field) => !field.checkValidity());
    if (invalid) {
      invalid.reportValidity();
      return;
    }
    if (step === 1 && fieldset && !fieldset.querySelector('input[name="teamSize"]:checked')) return;
    setStep((current) => Math.min(current + 1, STEPS.length - 1));
  };
  const shown = (index: number) => !enhanced || step === index;
  const planName = WAITLIST_WORDS.plans[plan];

  return (
    <form ref={form} action={action} onSubmit={submit} aria-busy={busy || undefined} className="rounded-[20px] border border-border bg-card p-5 shadow-[0_24px_60px_-40px_rgba(33,26,53,0.5)] sm:p-7" noValidate={false}>
      <TurnstileNoScript widget={turnstile} />
      <input type="hidden" name="plan" value={plan} />
      <input type="hidden" name="source" value={source} />
      {attribution.utm_source ? <input type="hidden" name="utm_source" value={attribution.utm_source} /> : null}
      {attribution.utm_medium ? <input type="hidden" name="utm_medium" value={attribution.utm_medium} /> : null}
      {attribution.utm_campaign ? <input type="hidden" name="utm_campaign" value={attribution.utm_campaign} /> : null}
      {attribution.landingPage ? <input type="hidden" name="landingPage" value={attribution.landingPage} /> : null}
      <div aria-hidden className="absolute left-[-9999px]">
        <label>
          Fax
          <input type="text" name={WAITLIST_TRAP} tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      {enhanced ? (
        <ol className="mb-6 flex items-center gap-2" aria-label="Steps">
          {STEPS.map((label, index) => (
            <li key={label} aria-current={index === step ? "step" : undefined} className="flex min-w-0 flex-1 items-center gap-2">
              <span className={cn("grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold", index < step ? "bg-[#6838ef] text-white" : index === step ? "bg-[#eee8ff] text-[#5126c7] ring-1 ring-[#6838ef]/40" : "bg-muted text-muted-foreground")}>{index < step ? <Check aria-hidden className="size-3.5" /> : index + 1}</span>
              <span className={cn("truncate text-[12px] font-medium", index === step ? "text-strong" : "text-muted-foreground")}>{label}</span>
            </li>
          ))}
        </ol>
      ) : null}

      <fieldset hidden={!shown(0)} className="grid gap-4">
        <legend className="mb-1 font-heading text-lg tracking-tight text-strong">Tell us who you are</legend>
        <Field label="Full name" htmlFor={`${id}-name`}>
          <div className={marketingField}>
            <input id={`${id}-name`} name="name" required maxLength={120} autoComplete="name" className={marketingFieldControl} />
          </div>
        </Field>
        <Field label="Business email" htmlFor={`${id}-email`}>
          <div className={marketingField}>
            <input id={`${id}-email`} name="email" type="email" required maxLength={200} autoComplete="email" className={marketingFieldControl} />
          </div>
        </Field>
        <Field label="Cleaning company name" htmlFor={`${id}-company`}>
          <div className={marketingField}>
            <input id={`${id}-company`} name="companyName" required maxLength={160} autoComplete="organization" className={marketingFieldControl} />
          </div>
        </Field>
        <Field label="Phone number" optional htmlFor={`${id}-phone`}>
          <div className={marketingField}>
            <input id={`${id}-phone`} name="phone" type="tel" maxLength={40} autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} className={marketingFieldControl} />
          </div>
        </Field>
      </fieldset>

      <fieldset hidden={!shown(1)} className={cn("grid gap-5", !enhanced && "mt-8")}>
        <legend className="mb-1 font-heading text-lg tracking-tight text-strong">About your business</legend>
        <div className="grid gap-2">
          <p className={marketingFormLabel} id={`${id}-team`}>
            How many cleaners work with you?
          </p>
          <div role="radiogroup" aria-labelledby={`${id}-team`} className="flex flex-wrap gap-2">
            {TEAM_SIZES.map((value, index) => (
              <Choice key={value} type="radio" name="teamSize" value={value} label={WAITLIST_WORDS.teamSize[value]} required={index === 0} />
            ))}
          </div>
        </div>
        <div className="grid gap-2">
          <p className={marketingFormLabel} id={`${id}-locations`}>
            How many locations do you operate?
          </p>
          <div role="radiogroup" aria-labelledby={`${id}-locations`} className="flex flex-wrap gap-2">
            {LOCATION_COUNTS.map((value, index) => (
              <Choice key={value} type="radio" name="locations" value={value} label={WAITLIST_WORDS.locations[value]} required={index === 0} defaultChecked={plan === "expand" ? value === "1" : value === "4_10"} />
            ))}
          </div>
        </div>
        <Field label="What do you run your operations on today?" htmlFor={`${id}-platform`}>
          <div className={marketingField}>
            <select id={`${id}-platform`} name="platform" required defaultValue="" className={marketingFieldSelect}>
              <option value="" disabled>
                Choose one
              </option>
              {PUBLIC_PLATFORMS.map((value) => (
                <option key={value} value={value}>
                  {WAITLIST_WORDS.platform[value]}
                </option>
              ))}
            </select>
          </div>
        </Field>
        <Field label="Approximate monthly revenue" optional htmlFor={`${id}-revenue`}>
          <div className={marketingField}>
            <select id={`${id}-revenue`} name="revenue" defaultValue="" className={marketingFieldSelect}>
              <option value="">Prefer not to say</option>
              {REVENUE_BANDS.map((value) => (
                <option key={value} value={value}>
                  {WAITLIST_WORDS.revenue[value]}
                </option>
              ))}
            </select>
          </div>
        </Field>
      </fieldset>

      <fieldset hidden={!shown(2)} className={cn("grid gap-5", !enhanced && "mt-8")}>
        <legend className="mb-1 font-heading text-lg tracking-tight text-strong">What would you like {planName} to help with?</legend>
        <div className="flex flex-wrap gap-2">
          {WAITLIST_REASONS.map((value) => (
            <Choice key={value} type="checkbox" name="reasons" value={value} label={WAITLIST_WORDS.reasons[value]} onChange={value === "other" ? setOther : undefined} />
          ))}
        </div>
        {other || !enhanced ? (
          <Field label="Tell us more" optional={!other} htmlFor={`${id}-other`}>
            <div className={marketingField}>
              <textarea id={`${id}-other`} name="otherReason" rows={3} maxLength={300} required={other} className={cn(marketingFieldControl, "resize-none")} />
            </div>
          </Field>
        ) : null}
        <div className="grid gap-2.5 rounded-xl bg-[#f8f9fc] p-3.5 text-[13px] leading-snug text-muted-foreground ring-1 ring-border">
          <p>{consentWording(plan)}</p>
          <label className="flex items-start gap-2.5">
            <input type="checkbox" name="marketing" value="yes" className="mt-0.5 size-4 accent-[#6838ef]" />
            <span>{MARKETING_CONSENT_WORDS}</span>
          </label>
          {phone.trim() || !enhanced ? (
            <label className="flex items-start gap-2.5">
              <input type="checkbox" name="sms" value="yes" className="mt-0.5 size-4 accent-[#6838ef]" />
              <span>{SMS_CONSENT_WORDS}</span>
            </label>
          ) : null}
        </div>
      </fieldset>

      {turnstile ? <div className="mt-5">{verifier.slot}</div> : null}
      {state.status === "error" && !checking && !(verifier.status === "failed" && turnstile?.mode === "enforce") ? (
        <p role="alert" className="mt-5 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-strong">
          {state.message}
        </p>
      ) : null}
      {turnstile ? <TurnstileNotice status={verifier.status} enforce={turnstile.mode === "enforce"} onRetry={() => form.current?.requestSubmit()} /> : null}

      <div className="mt-6 flex items-center justify-between gap-3">
        {enhanced && step > 0 ? (
          <button type="button" onClick={() => setStep((current) => current - 1)} className="text-sm font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
            Back
          </button>
        ) : (
          <span />
        )}
        {enhanced && step < STEPS.length - 1 ? (
          // Keyed apart from the submit button below: React must make a new element, never turn this one into "submit"
          // in the middle of the click that moves to the last step (which would send the form at once).
          <button key="continue" type="button" onClick={next} className={buttonVariants({ variant: "gradient", size: "lg" })}>
            Continue
            <ArrowRight aria-hidden className="size-4" />
          </button>
        ) : (
          <button key="submit" type="submit" disabled={busy} className={buttonVariants({ variant: "gradient", size: "lg" })}>
            {checking ? "Checking…" : pending ? "Joining…" : `Join the ${planName} Waitlist`}
          </button>
        )}
      </div>
    </form>
  );
}
