"use client";

/**
 * The shared booking rules: the company's booking address and public profile, scheduling, payment
 * policies and booking agreements. Every experience chooses from these; none keeps its own copy, so a
 * deposit or an agreement is one rule the Owner can see and change in one place.
 */
import { Plus, Trash, UploadSimple, X } from "@phosphor-icons/react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { AddressSearchInput } from "@/components/address-search";
import { Field, FormError, TextArea, TextInput, textInputClass, useRun } from "@/components/app/form";
import { IntegrationMark } from "@/components/app/integration-mark";
import { Notice, Segmented } from "@/components/app/services/shared";
import { buttonVariants } from "@/components/ui/button-variants";
import { dueNow } from "../../../../convex/lib/booking/settings";
import { CheckboxRow, Consequence, Select, type Option } from "@/components/ui/selection";
import { DEFAULT_HOLD, withPreset } from "@/lib/app/protection";

import { api } from "../../../../convex/_generated/api";
import { ProtectionPanel } from "./protection";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CentsField, Disclosure, EmailInput, PhoneInput, StoredNumberField } from "@/components/ui/fields";

type Policy = { id: string; label: string; kind: "none" | "deposit_percent" | "deposit_fixed" | "full"; percent?: number; cents?: number; balanceTerms: string; offerAutopay?: boolean; hold?: { leadHours: 24 | 48 | 72; declined: "pay_link" | "ask_us"; version?: number } };
type Agreement = { id: string; label: string; templateId: Id<"agreementTemplates">; standing: Record<string, string | number | boolean> };

const PAY_KINDS: Option<Policy["kind"]>[] = [
  { value: "deposit_percent", label: "A percentage deposit", description: "A share of the price is paid by card when they book." },
  { value: "deposit_fixed", label: "A fixed deposit", description: "The same amount is paid by card when they book, whatever the price." },
  { value: "full", label: "The full amount", description: "The whole price is paid by card when they book." },
  { value: "none", label: "Nothing (invoice later)", description: "Nothing is paid when booking. Everything is invoiced after the visit." },
];

const YES_NO: Option<"true" | "false">[] = [
  { value: "true", label: "Yes" },
  { value: "false", label: "No" },
];

/** Sets or clears one standing answer. `undefined` removes it, so an unanswered question is never stored as "No". */
const SCHEDULING_MAIN = [
  ["noticeHours", "Notice", "hours"],
  ["horizonDays", "Up to", "days ahead"],
  ["defaultWindowMinutes", "Arrival window", "minutes"],
] as const;
const SCHEDULING_MORE = [
  ["slotMinutes", "Offer a time every", "minutes", "How far apart the start times customers see are."],
  ["holdMinutes", "Hold a chosen time for", "minutes", "How long a time stays theirs while they finish booking."],
] as const;

function answer(standing: Agreement["standing"], key: string, value: string | number | boolean | undefined): Agreement["standing"] {
  const next = { ...standing };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

/** Names a policy after what it does, until the person names it themselves. */
const KIND_NAMES: Record<Policy["kind"], string> = { deposit_percent: "Deposit", deposit_fixed: "Fixed deposit", full: "Full payment", none: "Invoice later" };
const named = (p: Policy, kind: Policy["kind"]) => (Object.values(KIND_NAMES).includes(p.label) ? KIND_NAMES[kind] : p.label);

/** What a payment policy does at booking, from its actual values. It describes; it doesn't change how anything is charged. */
function policyEffect(p: Policy): string {
  const rest = p.balanceTerms.trim() ? ` The rest: ${p.balanceTerms.trim().replace(/\.?$/, ".")}` : "";
  if (p.kind === "full") return "Customers pay the whole price by card when they book.";
  if (p.kind === "none") return `Customers aren't charged when they book.${rest}`;
  if (p.kind === "deposit_percent") return p.percent ? `Customers pay ${p.percent}% of the price by card when they book.${rest}` : "Enter the percentage customers pay when they book.";
  return p.cents ? `Customers pay $${(p.cents / 100).toFixed(2)} by card when they book.${rest}` : "Enter the deposit customers pay when they book.";
}

const uid = (p: string) => `${p}-${Math.random().toString(36).slice(2, 7)}`;

/** The same policy on one round booking, so an amount can be checked at a glance. Worked out by the rule checkout uses. */
function policyExample(p: Policy): string {
  if (p.kind === "none" || p.kind === "full") return "";
  const due = dueNow(p, 140_00);
  if (due <= 0) return "";
  return ` For example, on a $140.00 booking: $${(due / 100).toFixed(2)} when they book, $${((140_00 - due) / 100).toFixed(2)} later.`;
}

/** Which addresses can book online, from what is saved. A list of ZIP codes is the whole answer; a distance needs the address. */
export function onlineAreaWords(counts: { listed: number; excluded: number; radii: number }): string {
  const never = counts.excluded ? ` ${counts.excluded} ZIP code${counts.excluded === 1 ? " is" : "s are"} never served.` : "";
  if (counts.listed) return `Only your ${counts.listed} saved ZIP code${counts.listed === 1 ? "" : "s"} can book online.${counts.radii ? " Your distance applies to bookings your team makes." : ""}${never}`;
  if (counts.radii) return `An address inside your distance can book online, once it is found on the map.${never}`;
  return `Every ZIP code can book online: no ZIP codes or distance are saved.${never}`;
}

type RulesData = NonNullable<FunctionReturnType<typeof api.bookingExperiences.rules>>;

export function BookingRules({ onClose }: { onClose: () => void }) {
  const { companyId } = useCompany();
  const rules = useQuery(api.bookingExperiences.rules, { companyId });
  if (!rules) return <div className="h-72 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />;
  return <RulesForm rules={rules} onClose={onClose} />;
}

function RulesForm({ rules, onClose }: { rules: RulesData; onClose: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.bookingExperiences.saveRules);
  const uploadUrl = useMutation(api.bookingExperiences.uploadUrl);
  const { busy, error, run } = useRun();
  const [saved, setSaved] = useState(false);
  const recommend = rules.revision === 0 && rules.canChange && rules.holds.ready;
  const [state, setState] = useState(() => ({
    handle: rules.handle ?? "",
    profile: { displayName: rules.profile.displayName, phone: rules.profile.phone ?? "", email: rules.profile.email ?? "", website: rules.profile.website ?? "", logo: rules.profile.logo as Id<"_storage"> | undefined, brandColor: rules.profile.brandColor, accentColor: rules.profile.accentColor, mailingAddress: rules.profile.mailingAddress ?? "" },
    scheduling: rules.scheduling,
    // Never saved, and able to: the recommended preset is filled in, for the Owner to look over and save.
    capabilities: { ...rules.capabilities, ...(recommend ? { holds: true } : {}) },
    referrals: rules.referrals as RulesData["referrals"],
    policies: recommend ? withPreset(rules.paymentPolicies as Policy[], "protected", DEFAULT_HOLD) : (rules.paymentPolicies as Policy[]),
    agreements: rules.agreements as Agreement[],
    revision: rules.revision,
    logoUrl: rules.profile.logoUrl as string | null,
  }));
  const can = rules.canChange;
  const set = (patch: Partial<typeof state>) => {
    setSaved(false);
    setState({ ...state, ...patch });
  };

  return (
    <section className="rounded-2xl border border-border bg-card p-4 md:p-5" aria-labelledby="booking-rules">
      <header className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 id="booking-rules" className="font-heading text-lg tracking-tight text-strong">Booking rules</h2>
          <p className="text-sm text-muted-foreground">Shared by every booking experience. {can ? "" : "Only the Owner changes these."}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close booking rules" className={buttonVariants({ variant: "ghost", size: "icon-sm" })}>
          <X aria-hidden />
        </button>
      </header>
      <fieldset disabled={!can || busy} className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <h3 className="font-medium text-strong">Booking address and public profile</h3>
          <Field label="Booking address" hint={`Pages live at …/b/${state.handle || "your-name"}/<page>. Lower-case letters, numbers and dashes.`}>
            <TextInput value={state.handle} maxLength={40} onChange={(e) => set({ handle: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") })} />
          </Field>
          <Field label="Name customers see">
            <TextInput value={state.profile.displayName} maxLength={80} onChange={(e) => set({ profile: { ...state.profile, displayName: e.target.value } })} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Public phone">
              <PhoneInput value={state.profile.phone} onChange={(text) => set({ profile: { ...state.profile, phone: text } })} />
            </Field>
            <Field label="Public email">
              <EmailInput value={state.profile.email} onChange={(text) => set({ profile: { ...state.profile, email: text } })} />
            </Field>
          </div>
          <Field label="Website">
            <TextInput value={state.profile.website} placeholder="https://" onChange={(e) => set({ profile: { ...state.profile, website: e.target.value } })} />
          </Field>
          <Field label="Mailing address" hint="Printed in marketing email, like return offers and reminders to finish a booking. Those can't go without it.">
            <AddressSearchInput
              label="Mailing address"
              value={state.profile.mailingAddress}
              placeholder="Street, city, state ZIP"
              className={textInputClass}
              onChange={(text) => set({ profile: { ...state.profile, mailingAddress: text } })}
              onPick={(picked) => set({ profile: { ...state.profile, mailingAddress: `${[picked.line1, picked.line2].filter(Boolean).join(" ")}, ${picked.city}, ${picked.region} ${picked.postalCode}` } })}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            {(["brandColor", "accentColor"] as const).map((k) => (
              <Field key={k} label={k === "brandColor" ? "Brand color" : "Accent color"}>
                <span className="flex items-center gap-2">
                  <input type="color" aria-label={k === "brandColor" ? "Brand color" : "Accent color"} value={state.profile[k]} onChange={(e) => set({ profile: { ...state.profile, [k]: e.target.value } })} className="h-10 w-12 cursor-pointer rounded-lg border border-border" />
                  <TextInput aria-label={`${k === "brandColor" ? "Brand color" : "Accent color"} code`} value={state.profile[k]} maxLength={7} onChange={(e) => set({ profile: { ...state.profile, [k]: e.target.value } })} />
                </span>
              </Field>
            ))}
          </div>
          <div className="flex items-center gap-3">
            {state.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={state.logoUrl} alt="Current logo" className="size-12 rounded-lg border border-border object-contain" />
            ) : (
              <span className="grid size-12 place-items-center rounded-lg border border-dashed border-border text-xs text-muted-foreground">Logo</span>
            )}
            <label className={buttonVariants({ variant: "outline", size: "sm" })}>
              <UploadSimple aria-hidden /> Upload logo
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  void run(async () => {
                    const url = await uploadUrl({ companyId });
                    const res = await fetch(url, { method: "POST", headers: { "Content-Type": file.type }, body: file });
                    const { storageId } = (await res.json()) as { storageId: Id<"_storage"> };
                    set({ profile: { ...state.profile, logo: storageId }, logoUrl: URL.createObjectURL(file) });
                  });
                }}
              />
            </label>
            {state.profile.logo ? (
              <button type="button" onClick={() => set({ profile: { ...state.profile, logo: undefined }, logoUrl: null })} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                Remove
              </button>
            ) : null}
          </div>

          <h3 className="pt-2 font-medium text-strong">Scheduling</h3>
          <Segmented label="Times customers pick" value={state.scheduling.mode} options={[{ id: "capacity", label: "Open times, held for them" }, { id: "request", label: "Preferred times, you confirm" }]} onChange={(mode) => set({ scheduling: { ...state.scheduling, mode } })} />
          <div className="grid gap-3 sm:grid-cols-3">
            {SCHEDULING_MAIN.map(([k, label, unit]) => (
              <Field key={k} label={label}>
                <StoredNumberField min={0} suffix={unit} number={state.scheduling[k]} onNumber={(n) => set({ scheduling: { ...state.scheduling, [k]: n ?? 0 } })} />
              </Field>
            ))}
          </div>
          <Disclosure title="Time slots and holds" summary={`Times every ${state.scheduling.slotMinutes} minutes · a chosen time is held ${state.scheduling.holdMinutes} minutes`}>
            <div className="grid gap-3 sm:grid-cols-2">
              {SCHEDULING_MORE.map(([k, label, unit, hint]) => (
                <Field key={k} label={label} hint={hint}>
                  <StoredNumberField min={0} suffix={unit} number={state.scheduling[k]} onNumber={(n) => set({ scheduling: { ...state.scheduling, [k]: n ?? 0 } })} />
                </Field>
              ))}
            </div>
          </Disclosure>
          {state.scheduling.mode === "capacity" ? <SameDayRule value={state.scheduling.sameDay} services={rules.services} notice={state.scheduling.noticeHours} onChange={(sameDay) => set({ scheduling: { ...state.scheduling, sameDay } })} /> : null}
          <div className="space-y-1 text-sm text-muted-foreground">
            <p>
              <span className="font-medium text-strong">Service area: </span>
              {onlineAreaWords(rules.areaCounts)}
            </p>
            <p>
              <span className="font-medium text-strong">Open times: </span>
              {state.scheduling.mode === "request" ? "Customers ask for a time and you confirm it." : rules.hasTimes ? "Counted from your ready cleaners' working hours." : state.scheduling.payForPreferred !== false ? "Your opening hours, one visit at a time, until a ready cleaner says when they work." : "No ready cleaner has said when they work, so customers can only ask for a time."}
            </p>
            <p className="flex flex-wrap gap-x-4 gap-y-1">
              <Link href="/app/settings/business" className="font-medium text-brand-300 hover:underline">Review ZIP codes and hours</Link>
              <Link href="/app/cleaners" className="font-medium text-brand-300 hover:underline">Review cleaners&apos; working hours</Link>
            </p>
          </div>
        </div>

        <div className="space-y-4">
          <h3 className="font-medium text-strong">Payment policies</h3>
          <div className="flex items-start gap-2.5 text-sm text-muted-foreground">
            <IntegrationMark id={rules.paymentProvider} size="sm" />
            <div className="space-y-1">
              <p className="text-strong">
                <span className="font-medium">{rules.paymentProvider === "square" ? "Square's hosted checkout" : "Stripe's card form"}</span> · {rules.paymentReady ? "Ready to take payments" : "Not ready"}
                {rules.paymentTestMode ? " · Test mode: no real money moves" : ""}
              </p>
              <p>Every booking on a published form that books instantly pays a deposit, or the full price. Choose a percentage or a fixed amount below. Estimate and walkthrough requests, and test bookings, never take a payment.</p>
              <Link href="/app/finance/setup" className="font-medium text-brand-300 hover:underline">{rules.paymentReady ? "Payment setup in Revenue" : "Finish payment setup in Revenue"}</Link>
            </div>
          </div>
          <ProtectionPanel
            policies={state.policies}
            on={state.capabilities.holds === true}
            holds={rules.holds}
            provider={rules.paymentProvider}
            testMode={rules.paymentTestMode}
            forms={rules.forms}
            firstTime={rules.revision === 0}
            canChange={can && !busy}
            onChange={(next) => set({ policies: next.policies as Policy[], capabilities: { ...state.capabilities, holds: next.on || undefined } })}
          />
          {!rules.paymentReady && state.policies.some((p) => p.kind !== "none") ? (
            <Notice tone="warning" title={`${rules.paymentProvider === "square" ? "Square" : "Stripe"} can't take payments yet`}>Published forms that ask for a payment stop at checkout until this is fixed. Selestial never switches to another provider for you.</Notice>
          ) : null}
          {state.scheduling.mode === "capacity" && state.policies.some((p) => p.kind !== "none") ? (
            <CheckboxRow
              checked={state.scheduling.payForPreferred !== false}
              onCheckedChange={(checked) => set({ scheduling: { ...state.scheduling, payForPreferred: checked } })}
              disabled={!can || busy}
              title="Take paid bookings when no cleaner is active"
              description="Customers choose a time in your opening hours and pay, and that time is confirmed right away. Only one visit is booked at a time. Assign a cleaner to it afterwards, in Dispatch."
              bordered
            />
          ) : null}
          {state.policies.some((p) => p.kind !== "none") && (state.scheduling.mode === "request" || (!rules.hasTimes && state.scheduling.payForPreferred === false)) ? (
            <Notice tone="warning" title="Customers aren't asked to pay right now">{state.scheduling.mode === "request" ? "Preferred times skip payment. Choose “Open times, held for them” to take a payment when customers book." : "There are no open times to hold, so every booking is a request. Add working hours to a ready cleaner, or take paid bookings without one, above."}</Notice>
          ) : null}
          {rules.forms
            .filter((f) => [...(f.published && f.liveInstant ? f.livePolicies : []), ...f.policies].some((id) => !rules.paymentPolicies.some((p) => p.id === id)))
            .map((f) => (
              <Notice key={f.id} tone="warning" title={`${f.name} uses a payment policy that no longer exists`}>
                {f.published ? "Customers can't finish booking on it. " : ""}
                <Link href={`/app/agents/sales/booking-forms/${f.id}`} className="font-medium text-brand-300 hover:underline">Open the form</Link>, choose how customers pay, then publish.
              </Notice>
            ))}
          <CheckboxRow
            checked={state.policies.some((p) => p.kind === "none")}
            onCheckedChange={(checked) => set({ policies: checked ? [...state.policies, { id: uid("later"), label: "Pay after the visit", kind: "none", balanceTerms: "Invoiced after the visit." }] : state.policies.filter((p) => p.kind !== "none") })}
            disabled={!can || busy}
            title="Allow pay after the visit"
            description="Off by default: customers can't book online without paying. When it's on, you can choose it on a form, and customers book there without paying anything."
            bordered
          />
          {state.policies.map((p, i) => (
            <div key={p.id} className="space-y-3 rounded-xl border border-border p-3">
              <div className="flex gap-2">
                <TextInput aria-label="Policy name" value={p.label} onChange={(e) => set({ policies: state.policies.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                <button type="button" aria-label={`Remove ${p.label}`} onClick={() => set({ policies: state.policies.filter((_, j) => j !== i) })} className={buttonVariants({ variant: "ghost", size: "icon-sm" })}>
                  <Trash aria-hidden />
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="What's paid when booking">
                  <Select value={p.kind} options={p.kind === "none" ? PAY_KINDS.filter((k) => k.value === "none") : PAY_KINDS.filter((k) => k.value !== "none")} onValueChange={(kind) => (kind ? set({ policies: state.policies.map((x, j) => (j === i ? { ...x, kind, label: named(x, kind) } : x)) }) : undefined)} />
                </Field>
                {p.kind === "deposit_percent" ? (
                  <Field label="Deposit" hint="1 to 99 percent of the visit price.">
                    <StoredNumberField min={1} max={99} suffix="%" number={p.percent} onNumber={(n) => set({ policies: state.policies.map((x, j) => (j === i ? { ...x, percent: n ?? undefined } : x)) })} />
                  </Field>
                ) : p.kind === "deposit_fixed" ? (
                  <Field label="Deposit amount">
                    <CentsField cents={p.cents} onCents={(cents) => set({ policies: state.policies.map((x, j) => (j === i ? { ...x, cents: cents || undefined } : x)) })} />
                  </Field>
                ) : null}
              </div>
              <Consequence>
                {policyEffect(p)}
                {policyExample(p)}
              </Consequence>
              {(p.kind === "deposit_fixed" && p.cents !== undefined && p.cents < rules.paymentMinCents) ? <p role="alert" className="text-sm text-destructive-foreground">{`The least ${rules.paymentProvider === "square" ? "Square" : "Stripe"} takes online is $${(rules.paymentMinCents / 100).toFixed(2)}.`}</p> : null}
              {JSON.stringify(rules.paymentPolicies.find((x) => x.id === p.id)) !== JSON.stringify(p) && rules.forms.some((f) => f.published && f.livePolicies.includes(p.id)) ? (
                <p className="text-sm font-medium text-warning-foreground">Saving this changes what customers pay right away on your published forms that use it. Anyone part-way through booking is asked to accept the new amount first. Payments already made stay as they are.</p>
              ) : null}
              <PolicyForms policyId={p.id} saved={rules.paymentPolicies.some((x) => x.id === p.id)} forms={rules.forms} canChange={can} />
              {p.hold && state.capabilities.holds ? <p className="text-sm text-muted-foreground">Payment Protection is on for this policy: the rest is held {p.hold.leadHours} hours before the visit.</p> : null}
              {(p.kind === "deposit_percent" || p.kind === "deposit_fixed") && state.capabilities.auto_balance && !(p.hold && state.capabilities.holds) ? (
                <CheckboxRow
                  checked={p.offerAutopay === true}
                  onCheckedChange={(on) => set({ policies: state.policies.map((x, j) => (j === i ? { ...x, offerAutopay: on || undefined } : x)) })}
                  title="Offer to charge the rest to their card"
                  description="Customers see a box they can tick when they pay the deposit. If they leave it empty, they get a pay link as usual."
                  bordered
                />
              ) : null}
              {p.kind !== "full" ? (
                <Field label="How the rest is collected" hint="Shown to customers word for word.">
                  <TextInput value={p.balanceTerms} maxLength={200} placeholder="Invoiced after the visit." onChange={(e) => set({ policies: state.policies.map((x, j) => (j === i ? { ...x, balanceTerms: e.target.value } : x)) })} />
                </Field>
              ) : null}
            </div>
          ))}
          <button type="button" onClick={() => set({ policies: [...state.policies, { id: uid("pay"), label: "Deposit", kind: "deposit_percent", percent: 25, balanceTerms: "Invoiced after the visit." }] })} className={buttonVariants({ variant: "outline", size: "xs" })}>
            <Plus aria-hidden /> Add a payment policy
          </button>

          <h3 className="pt-2 font-medium text-strong">More than one visit</h3>
          <p className="text-sm text-muted-foreground">Each is its own switch. Turning one off stops new sales at once; what customers already bought carries on.</p>
          <CheckboxRow
            checked={state.capabilities.pairs === true}
            onCheckedChange={(pairs) => set({ capabilities: { ...state.capabilities, pairs } })}
            title="Two visits sold together"
            description="A first visit and a second one within the days you set, on one invoice. Both times are held together, and neither is confirmed without the other. Add the offer on a form, under Services."
            bordered
          />

          <CheckboxRow
            checked={state.capabilities.auto_balance === true}
            onCheckedChange={(auto_balance) => set({ capabilities: { ...state.capabilities, auto_balance } })}
            title="Charge the rest after the visit"
            description="For customers who agree to it when they pay a deposit. Their saved card is charged once, after you review the finished visit. A declined card goes to the pay link. Choose it on each deposit above."
            bordered
          />
          <CheckboxRow
            checked={state.capabilities.plans === true}
            onCheckedChange={(plans) => set({ capabilities: { ...state.capabilities, plans } })}
            title="Recurring visits and monthly plans"
            description="Customers can start a plan online for the services you choose on a form. Their first visit is booked, their agreement is kept word for word, and the plan appears in Clients, where you pause, change or end it."
            bordered
          />
          {(state.capabilities.auto_balance || state.capabilities.plans) && !rules.savedCards.ready ? <Notice tone="warning" title="Cards can't be saved yet">{rules.savedCards.why}</Notice> : null}

          <h3 className="pt-2 font-medium text-strong">Credit and referrals</h3>
          <CheckboxRow
            checked={state.capabilities.credits === true}
            onCheckedChange={(credits) => set({ capabilities: { ...state.capabilities, credits } })}
            title="Customers can use their credit"
            description="Credit you give on a client's Billing tab, or a referral earned. They type back a code sent to the email on their record before they see or use any of it."
            bordered
          />
          {state.capabilities.credits && !rules.canEmail ? <Notice tone="warning" title="Email isn't connected">Codes can&apos;t be sent, so credit isn&apos;t offered on your pages yet.</Notice> : null}
          <CheckboxRow
            checked={state.capabilities.referrals === true}
            onCheckedChange={(referrals) => set({ capabilities: { ...state.capabilities, referrals } })}
            title="Referrals"
            description="Customers get a public link to share after they book. It counts once for each new customer, never for themselves. It is apart from your campaigns and says nothing about who shared it."
            bordered
          />
          {state.capabilities.referrals ? (
            <div className="grid gap-3 rounded-xl border border-border bg-muted/20 p-3">
              <Field label="Credit for whoever referred them" hint="Given once, after the new customer's first visit is finished and you have reviewed it. $0 gives none.">
                <CentsField cents={state.referrals.rewardCents} onCents={(cents) => set({ referrals: { ...state.referrals, rewardCents: cents ?? 0 } })} />
              </Field>
              {state.referrals.rewardCents > 0 ? (
                <Field label="Days they have to use it" hint="0 means it doesn't end.">
                  <StoredNumberField number={state.referrals.rewardDays ?? 0} onNumber={(days) => set({ referrals: { ...state.referrals, rewardDays: days || undefined } })} suffix="days" />
                </Field>
              ) : null}
              {state.referrals.rewardCents > 0 && !state.capabilities.credits ? <Notice tone="warning" title="Rewards can't be used online yet">Turn on “Customers can use their credit” so they can spend what they earn.</Notice> : null}
              <Field label="Discount for the new customer" hint="An approved promotion from Services. It follows its own dates and limits there, and isn't added to another promotion: the larger one counts.">
                <Select
                  value={state.referrals.friendPromotionId ?? ""}
                  onValueChange={(id) => set({ referrals: { ...state.referrals, friendPromotionId: id || undefined } })}
                  options={rules.promotions.map((p) => ({ value: p.id, label: p.label }))}
                  emptyLabel="None"
                  placeholder="None"
                />
              </Field>
            </div>
          ) : null}

          <h3 className="pt-2 font-medium text-strong">Booking agreements</h3>
          {rules.templates.length === 0 ? <Notice tone="info" title="No approved customer templates">Approve a customer agreement template in Company Agreements first.</Notice> : null}
          {state.agreements.map((a, i) => (
            <AgreementRule key={a.id} rule={a} templates={rules.templates} onChange={(next) => set({ agreements: state.agreements.map((x, j) => (j === i ? next : x)) })} onRemove={() => set({ agreements: state.agreements.filter((_, j) => j !== i) })} />
          ))}
          {rules.templates.length ? (
            <button type="button" onClick={() => set({ agreements: [...state.agreements, { id: uid("agr"), label: rules.templates[0].title, templateId: rules.templates[0].id, standing: {} }] })} className={buttonVariants({ variant: "outline", size: "xs" })}>
              <Plus aria-hidden /> Add a booking agreement
            </button>
          ) : null}
        </div>
      </fieldset>
      <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
        {saved ? <span role="status" className="text-sm text-muted-foreground">Saved.</span> : null}
        <FormError message={error} />
        {can ? (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const result = await save({
                  companyId,
                  expectedRevision: state.revision,
                  handle: state.handle || undefined,
                  profile: { displayName: state.profile.displayName, phone: state.profile.phone || undefined, email: state.profile.email || undefined, website: state.profile.website || undefined, logo: state.profile.logo, brandColor: state.profile.brandColor, accentColor: state.profile.accentColor, mailingAddress: state.profile.mailingAddress || undefined },
                  scheduling: state.scheduling,
                  capabilities: state.capabilities,
                  referrals: state.referrals,
                  paymentPolicies: state.policies,
                  agreements: state.agreements,
                });
                setState({ ...state, revision: result.revision });
                setSaved(true);
              })
            }
            className={buttonVariants({ variant: "primary", size: "sm" })}
          >
            {busy ? "Saving…" : "Save booking rules"}
          </button>
        ) : null}
      </div>
    </section>
  );
}

type SameDay = NonNullable<RulesData["scheduling"]["sameDay"]>;
const clockOf = (minute: number) => `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

/** Visits for the same day: off until the Owner chooses the services, the cutoff and the words customers accept. */
function SameDayRule({ value, services, notice, onChange }: { value: SameDay | undefined; services: RulesData["services"]; notice: number; onChange: (next: SameDay | undefined) => void }) {
  const chosen = services.filter((s) => value?.serviceKeys.includes(s.key));
  const free = chosen.filter((s) => !s.rush);
  return (
    <Disclosure title="Same-day visits" summary={value ? `${chosen.length} service${chosen.length === 1 ? "" : "s"} until ${new Date(`2000-01-01T${clockOf(value.cutoffMinute)}:00`).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "Off"}>
      <div className="grid gap-3">
        <CheckboxRow
          checked={value !== undefined}
          onCheckedChange={(on) => onChange(on ? { serviceKeys: [], cutoffMinute: 12 * 60, noticeHours: 3, terms: "", termsVersion: 0 } : undefined)}
          title="Let customers book for today"
          description="Only as a time a cleaner can really be held for. Today is never sold as a request."
          bordered
        />
        {value ? (
          <>
            <div className="grid gap-1.5">
              <p className="text-sm font-medium text-strong">Services that can be booked for today</p>
              {services.map((s) => (
                <CheckboxRow key={s.key} checked={value.serviceKeys.includes(s.key)} onCheckedChange={(on) => onChange({ ...value, serviceKeys: on ? [...value.serviceKeys, s.key] : value.serviceKeys.filter((key) => key !== s.key) })} title={s.name} description={s.rush ? "Adds its rush charge from Services, once." : "No rush charge set in Services, so today costs the same."} />
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Today closes at" hint="On your company's clock.">
                <input type="time" className={textInputClass} value={clockOf(value.cutoffMinute)} onChange={(e) => { const [h, m] = e.target.value.split(":").map(Number); if (Number.isFinite(h) && Number.isFinite(m)) onChange({ ...value, cutoffMinute: h * 60 + m || 24 * 60 }); }} />
              </Field>
              <Field label="Notice for today" hint={value.noticeHours === undefined ? `Empty: your usual ${notice} hours, which may leave nothing today.` : "Only for today. Every other day keeps your usual notice."}>
                <StoredNumberField min={0} suffix="hours" number={value.noticeHours ?? null} onNumber={(n) => { const next = { ...value }; if (n === null || n === undefined) delete next.noticeHours; else next.noticeHours = n; onChange(next); }} />
              </Field>
            </div>
            <Field label="What customers accept" hint="Shown beside a box they tick. Say how the charge and changes work. Don't promise a refund you don't give.">
              <TextArea value={value.terms} maxLength={600} rows={3} onChange={(e) => onChange({ ...value, terms: e.target.value })} />
            </Field>
            {free.length ? <p className="text-sm text-muted-foreground">To charge more for today, turn on the rush charge for {free.map((s) => s.name).join(", ")} in <Link href="/app/services" className="font-medium text-brand-300 hover:underline">Services</Link>.</p> : null}
          </>
        ) : null}
      </div>
    </Disclosure>
  );
}

/** Which forms use a payment policy, and one press to use it on every form that books instantly. A policy alone charges nobody. */
function PolicyForms({ policyId, saved, forms, canChange }: { policyId: string; saved: boolean; forms: RulesData["forms"]; canChange: boolean }) {
  const { companyId } = useCompany();
  const apply = useMutation(api.bookingExperiences.applyPaymentPolicy);
  const { busy, error, run } = useRun();
  if (!saved) return <p className="text-sm text-muted-foreground">Save the booking rules, then choose which forms use this.</p>;
  const live = forms.filter((f) => f.published && f.liveInstant && f.livePolicies.includes(policyId));
  const underWay = live.reduce((sum, f) => sum + f.underWay, 0);
  const older = live.reduce((sum, f) => sum + f.onOlderVersions, 0);
  const using = forms.filter((f) => f.policies.includes(policyId));
  const others = forms.filter((f) => f.instant && f.policyId !== policyId);
  const unpublished = using.filter((f) => !f.published || f.draftDiffers);
  return (
    <div className="space-y-2 text-sm">
      <p className={live.length ? "text-muted-foreground" : "font-medium text-warning-foreground"}>{live.length ? `Customers pay this way now on ${live.map((f) => `${f.name} (version ${f.publishedVersion})`).join(", ")}.` : "No published form uses this, so no customer pays this way yet."}</p>
      {underWay ? (
        <p className="text-muted-foreground">
          {underWay} customer{underWay === 1 ? " is" : "s are"} part-way through booking{older ? `, ${older} on an earlier version. They keep the version they started with` : ""}.
        </p>
      ) : null}
      {unpublished.length ? (
        <p className="text-muted-foreground">
          Chosen in the draft. Open and publish to use it with customers:{" "}
          {unpublished.map((f, i) => (
            <span key={f.id}>
              {i ? ", " : ""}
              <Link href={`/app/agents/sales/booking-forms/${f.id}`} className="font-medium text-brand-300 hover:underline">{f.name}</Link>
            </span>
          ))}
        </p>
      ) : null}
      {canChange && others.length ? (
        <button type="button" disabled={busy} onClick={() => void run(() => apply({ companyId, policyId }))} className={buttonVariants({ variant: "secondary", size: "sm" })}>
          {busy ? "Setting…" : using.length ? `Use on ${others.length} more instant form${others.length === 1 ? "" : "s"}` : "Use on my instant booking forms"}
        </button>
      ) : null}
      <FormError message={error} />
    </div>
  );
}

function AgreementRule({ rule, templates, onChange, onRemove }: { rule: Agreement; templates: { id: Id<"agreementTemplates">; title: string }[]; onChange: (next: Agreement) => void; onRemove: () => void }) {
  const { companyId } = useCompany();
  const needs = useQuery(api.bookingExperiences.agreementNeeds, { companyId, templateId: rule.templateId });
  return (
    <div className="space-y-3 rounded-xl border border-border p-3">
      <div className="flex gap-2">
        <TextInput aria-label="Agreement name" value={rule.label} onChange={(e) => onChange({ ...rule, label: e.target.value })} />
        <button type="button" aria-label={`Remove ${rule.label}`} onClick={onRemove} className={buttonVariants({ variant: "ghost", size: "icon-sm" })}>
          <Trash aria-hidden />
        </button>
      </div>
      <Field label="Approved template">
        <Select value={rule.templateId} options={templates.map((t) => ({ value: t.id, label: t.title }))} onValueChange={(templateId) => (templateId ? onChange({ ...rule, templateId: templateId as Id<"agreementTemplates">, standing: {} }) : undefined)} emptyText="No approved customer templates yet." />
      </Field>
      {needs === undefined ? null : !needs.ok ? (
        <Notice tone="warning" title={needs.why ?? "This template can't be used."}>{" "}</Notice>
      ) : needs.needs.length === 0 ? (
        <p className="text-sm text-muted-foreground">Every answer comes from the booking itself.</p>
      ) : (
        <details className="rounded-lg border border-border p-2.5" open>
          <summary className="cursor-pointer text-sm font-medium text-strong">Company answers this agreement needs ({needs.needs.filter((n) => rule.standing[n.key] !== undefined && rule.standing[n.key] !== "").length}/{needs.needs.length})</summary>
          <p className="mt-1 text-xs text-muted-foreground">The customer&apos;s name, address, service, price, deposit and date are filled from each booking.</p>
          <div className="mt-3 space-y-3">
            {needs.needs.map((n) => (
              <Field key={n.key} label={n.label} hint={n.ask}>
                {n.type === "longtext" ? (
                  <TextArea value={String(rule.standing[n.key] ?? "")} onChange={(e) => onChange({ ...rule, standing: { ...rule.standing, [n.key]: e.target.value } })} />
                ) : n.type === "bool" ? (
                  // Unanswered stays unanswered: choosing "Not answered" removes the answer instead of storing "No".
                  <Select value={rule.standing[n.key] === undefined ? "" : String(rule.standing[n.key]) as "true" | "false"} options={YES_NO} emptyLabel="Not answered" onValueChange={(next) => onChange({ ...rule, standing: answer(rule.standing, n.key, next === null ? undefined : next === "true") })} />
                ) : n.choices.length ? (
                  <Select value={String(rule.standing[n.key] ?? "")} options={n.choices.map((c) => ({ value: c, label: c }))} emptyLabel="Not answered" onValueChange={(next) => onChange({ ...rule, standing: answer(rule.standing, n.key, next ?? undefined) })} />
                ) : n.type === "money" ? (
                  <CentsField cents={typeof rule.standing[n.key] === "number" ? (rule.standing[n.key] as number) : null} onCents={(cents) => onChange({ ...rule, standing: answer(rule.standing, n.key, cents ?? undefined) })} />
                ) : n.type === "int" ? (
                  <StoredNumberField min={0} number={typeof rule.standing[n.key] === "number" ? (rule.standing[n.key] as number) : null} onNumber={(value) => onChange({ ...rule, standing: answer(rule.standing, n.key, value ?? undefined) })} />
                ) : (
                  <TextInput value={String(rule.standing[n.key] ?? "")} onChange={(e) => onChange({ ...rule, standing: { ...rule.standing, [n.key]: e.target.value } })} />
                )}
              </Field>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
