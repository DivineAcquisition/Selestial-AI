"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { PageHeader } from "@/components/app/shell";
import { IntegrationMark } from "@/components/app/integration-mark";
import { ArrowLeft, CheckCircle2, ExternalLink, Loader2, Plus, RefreshCw, ShieldCheck, Trash2 } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { FINANCE_PATH, moment } from "@/lib/app/finance";
import { useQuietly } from "@/lib/app/report-failure";
import { cn } from "@/lib/utils";
import { SaveLine, useUnsavedWarning } from "@/components/app/settings/save-bar";

import { api } from "../../../../convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { Notice, Section } from "./kit";
import { ProviderChoice, SquareCard } from "./square-setup";
import { OwnStripeButton, OwnStripeReturn } from "./stripe-own";
import { Checkbox, Select } from "@/components/ui/selection";
import { Disclosure, EmailInput, PercentField, NumberField } from "@/components/ui/fields";

type Settings = FunctionReturnType<typeof api.finance.settings>;

/** Finance › Payments setup: the company's own Stripe or Square account, which one takes new payments, and how its invoices are made. */
/** A starting point the Owner can rename, re-rate, add to or remove before saving. */
/** Tier names to start from. The shares are left empty: what a cleaner earns is the company's to set. */
const SUGGESTED_TIERS = [
  { name: "New", percent: "" },
  { name: "Proven", percent: "" },
  { name: "Lead", percent: "" },
];

export function PaymentsSetup() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Setup />
    </Suspense>
  );
}

function Setup() {
  const { companyId, role } = useCompany();
  const data = useQuery(api.finance.settings, role === "owner" ? { companyId } : "skip");
  if (role !== "owner") {
    return (
      <>
        <PageHeader title="Payments setup" />
        <p className="rounded-2xl border border-dashed border-border bg-card px-5 py-10 text-center text-sm text-muted-foreground">Payments setup is for the company&apos;s Owner.</p>
      </>
    );
  }
  return (
    <>
      <Link href={FINANCE_PATH} className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-strong">
        <ArrowLeft className="size-4" aria-hidden />
        Revenue
      </Link>
      <PageHeader title="Payments setup" lead="Where your customers' payments go, and how your invoices are made. Selestial's own plan is separate, under Settings › Plan & usage." />
      {!data ? (
        <div className="grid gap-5 lg:grid-cols-2">
          <Skeleton className="h-72 rounded-2xl" />
          <Skeleton className="h-72 rounded-2xl" />
        </div>
      ) : (
        <div className="grid items-start gap-5 @3xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="@3xl/main:col-span-2">
            <ProviderChoice data={data} />
          </div>
          <div className="grid gap-5">
            <StripeCard data={data} />
            <SquareCard data={data} />
            <Reminders data={data} />
          </div>
          <InvoiceSettings data={data} />
          <div className="@3xl/main:col-span-2">
            <Disclosure title="More options: team pay and expense categories" summary={moreSummary(data)}>
              <div className="grid gap-5">
                <TeamPaySettings data={data} />
                <ExpenseCategories data={data} />
              </div>
            </Disclosure>
          </div>
        </div>
      )}
    </>
  );
}

/** What the folded settings hold now, so nothing set there is out of sight without a word. */
function moreSummary(data: Settings): string {
  const tiers = data.tiers.length;
  const categories = data.settings.expenseCategories.filter((c) => !c.hidden).length;
  return [tiers ? `${tiers} pay tier${tiers === 1 ? "" : "s"}` : "No pay tiers yet", `customer tips ${data.settings.tipsOn ? "on" : "off"}`, `${categories} expense categor${categories === 1 ? "y" : "ies"} in use`].join(" · ");
}

function StripeCard({ data }: { data: Settings }) {
  const quietly = useQuietly();
  const { companyId, timezone } = useCompany();
  const params = useSearchParams();
  const connect = useMutation(api.financeStripe.connect);
  const refresh = useMutation(api.financeStripe.refreshAccount);
  const { busy, error, run, setError } = useRun();
  // When the Owner asked Stripe for an onboarding link. While it is being made the button waits; a
  // failure is read from the record, not kept here.
  const [askedAt, setAskedAt] = useState<number | null>(null);
  const refreshed = useRef(false);
  const stripe = data.stripe;

  // Back from Stripe: read the account again rather than trusting the address.
  useEffect(() => {
    const from = params.get("stripe");
    if ((from === "returned" || from === "refresh") && !refreshed.current) {
      refreshed.current = true;
      quietly(refresh({ companyId }), "finance.setup.refresh");
    }
  }, [params, refresh, companyId, quietly]);

  const asked = askedAt !== null && stripe.onboarding !== null && stripe.onboarding.requestedAt >= askedAt;
  const waiting = askedAt !== null && (!asked || stripe.onboarding?.state === "working" || (stripe.onboarding?.state === "ready" && Boolean(stripe.onboarding.url)));
  const onboardingProblem = asked && stripe.onboarding?.state === "failed" ? (stripe.onboarding.problem ?? "Stripe didn't answer. Try again.") : null;
  // After asking, go to Stripe as soon as its onboarding link is ready.
  const readyUrl = asked && stripe.onboarding?.state === "ready" ? stripe.onboarding.url : null;
  useEffect(() => {
    if (readyUrl) window.location.assign(readyUrl);
  }, [readyUrl]);

  const state = stripe.state;
  /** No account yet, so there is one to choose. */
  const fresh = state === "not_connected" || state === "disconnected";
  const look = {
    not_available: { word: "Not available yet", dot: "bg-muted-foreground/50" },
    not_connected: { word: "Not connected", dot: "bg-muted-foreground/50" },
    disconnected: { word: "Disconnected", dot: "bg-destructive" },
    onboarding: { word: "Setup not finished", dot: "bg-warning" },
    restricted: { word: "Stripe needs something", dot: "bg-destructive" },
    active: { word: "Taking payments", dot: "bg-success" },
  }[state];
  return (
    <Section title="Card and bank payments" description="Through your own Stripe account">
      <div id="stripe" className="grid scroll-mt-20 gap-4">
        <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/30 p-3.5">
          <IntegrationMark id="stripe" size="lg" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-strong">{stripe.businessName ?? "Stripe"}</p>
            <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className={cn("size-2 rounded-full", look.dot)} aria-hidden />
              {look.word}
              {stripe.testMode && state !== "not_available" ? " · test mode" : ""}
              {stripe.checkedAt ? ` · checked ${moment(stripe.checkedAt, timezone, true)}` : ""}
            </p>
          </div>
          {stripe.checkedAt && state !== "not_available" ? (
            <Button size="icon-sm" variant="ghost" aria-label="Check with Stripe again" onClick={() => run(() => refresh({ companyId }))}>
              <RefreshCw aria-hidden />
            </Button>
          ) : null}
        </div>

        {state === "not_available" ? (
          <Notice tone="info" title="Card payments aren't switched on for Selestial yet">
            Selestial&apos;s team is finishing the Stripe setup. Until then you can issue invoices, share them, and record payments you receive.
          </Notice>
        ) : state === "active" ? (
          <ul className="grid gap-2 text-sm">
            <li className="flex items-center gap-2 text-strong">
              <CheckCircle2 className="size-4 text-success-foreground" aria-hidden />
              Customers can pay invoices by card or bank on your pay links
            </li>
            <li className="flex items-center gap-2 text-strong">
              <CheckCircle2 className={cn("size-4", stripe.payoutsEnabled ? "text-success-foreground" : "text-muted-foreground")} aria-hidden />
              {stripe.payoutsEnabled ? "Stripe pays out to your bank" : "Add a bank account in Stripe to receive payouts"}
            </li>
          </ul>
        ) : (
          <div className="grid gap-2 text-sm text-muted-foreground">
            <p>
              {state === "onboarding"
                ? `Stripe still needs ${stripe.requirementsDue ? `${stripe.requirementsDue} detail${stripe.requirementsDue === 1 ? "" : "s"}` : "a few details"} before you can take payments.`
                : state === "restricted"
                  ? (stripe.problem ?? "Stripe has paused payments until it gets more information.")
                  : stripe.canSignIn
                    ? `Already have Stripe? Sign in and use the same account${stripe.paysTeam ? " to pay your contractors too" : ""}. Customers pay you directly: Selestial never holds your money and takes no fee.`
                    : "Connect your own Stripe account. Customers pay you directly: Selestial never holds your money and takes no fee. Stripe charges its usual processing fee."}
            </p>
          </div>
        )}
        <OwnStripeReturn />
        {stripe.canSignIn && fresh ? <OwnStripeButton solid label="Use my Stripe account" /> : null}

        {stripe.openedHere === false && (state === "onboarding" || state === "restricted") ? (
          <Button render={<a href="https://dashboard.stripe.com" target="_blank" rel="noreferrer" />}>
            Finish in Stripe <ExternalLink aria-hidden />
            <span className="sr-only">(opens in a new tab)</span>
          </Button>
        ) : state !== "not_available" && state !== "active" ? (
          <Button
            variant={stripe.canSignIn && fresh ? "outline" : "default"}
            disabled={busy || waiting}
            onClick={() =>
              run(async () => {
                const at = Date.now() - 5_000;
                const result = await connect({ companyId });
                if (result.ok) setAskedAt(at);
                else setError(result.problem);
              })
            }
          >
            {waiting ? <Loader2 className="motion-safe:animate-spin" aria-hidden /> : <ExternalLink aria-hidden />}
            {waiting ? "Opening Stripe…" : fresh ? (stripe.canSignIn ? "Open a new Stripe account" : "Connect Stripe") : "Continue in Stripe"}
          </Button>
        ) : null}
        <FormError message={error ?? onboardingProblem} />
        {stripe.canSignIn && !fresh ? (
          <div className="grid gap-2 border-t border-border pt-4">
            <p className="text-sm text-muted-foreground">
              {stripe.openedHere === false ? "This is your own Stripe account." : stripe.paysTeam ? "Selestial opened this account, and Stripe doesn’t let it pay contractors. One your company opened itself can do both." : "Selestial opened this account. You can use one your company already has instead."}
            </p>
            <OwnStripeButton label={stripe.openedHere === false ? "Use a different account" : "Use my own Stripe account"} />
          </div>
        ) : null}
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          Stripe collects and checks your business details, not Selestial. You manage payouts, disputes and your bank in your Stripe Dashboard.
        </p>
      </div>
    </Section>
  );
}

/** Whether Selestial prepares reminders on the schedule, and where customers' email replies go. */
function Reminders({ data }: { data: Settings }) {
  const { companyId } = useCompany();
  const save = useMutation(api.financeMessages.saveReminders);
  const { busy, error, run } = useRun();
  const [on, setOn] = useState(data.settings.remindersOn);
  const [balance, setBalance] = useState(data.settings.requestBalance);
  const [replyTo, setReplyTo] = useState(data.settings.replyTo ?? "");
  // What was last saved here, so words the server tidies on save are not taken for a new edit.
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const now = JSON.stringify([on, balance, replyTo]);
  const dirty = now !== (savedAs ?? JSON.stringify([data.settings.remindersOn, data.settings.requestBalance, data.settings.replyTo ?? ""]));
  const leave = useUnsavedWarning(dirty, undefined, "invoice reminders");
  return (
    <Section title="Invoices and reminders to customers" description="Selestial prepares; you approve every message before it goes">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await save({ companyId, remindersOn: on, requestBalance: balance, replyTo: replyTo || null });
            setSavedAs(now);
          });
        }}
      >
        <label className="flex items-start gap-2.5 text-sm text-strong">
          <Checkbox checked={on} onCheckedChange={(checked) => setOn(checked)} className="mt-0.5" />
          <span>
            Prepare payment reminders on a schedule
            <span className="block text-xs text-muted-foreground">3 days before the due date, then 1, 7 and 14 days late. After that, Selestial flags the invoice for you instead.</span>
          </span>
        </label>
        <label className="flex items-start gap-2.5 text-sm text-strong">
          <Checkbox checked={balance} onCheckedChange={(checked) => setBalance(checked)} className="mt-0.5" />
          <span>
            Ask for the rest when a visit is closed
            <span className="block text-xs text-muted-foreground">After a deposit, the pay link asks for the balance as soon as the visit is closed. Selestial prepares the message and you approve it. An open concern or a dispute leaves it to you, and a saved card is charged instead when the customer agreed to that.</span>
          </span>
        </label>
        <Field label="Replies go to" hint="Leave empty to use your own email. Emails go out under your company's name.">
          <EmailInput value={replyTo} onChange={(text) => setReplyTo(text)} placeholder="billing@yourcompany.com" />
        </Field>
        <p className="text-xs text-muted-foreground">
          Email or text, the shared sending rules apply: your sending setup (Settings › Email &amp; texting), each customer&apos;s recorded permission, the do-not-contact list and quiet hours.
        </p>
        <FormError message={error} />
        <div className="flex items-center justify-end gap-3">
          <SaveLine saving={busy} dirty={dirty} saved={savedAs !== null} failed={Boolean(error)} />
          <Button type="submit" variant="default" disabled={busy || !dirty}>
            Save
          </Button>
        </div>
        {leave}
      </form>
    </Section>
  );
}

function InvoiceSettings({ data }: { data: Settings }) {
  const { companyId } = useCompany();
  const save = useMutation(api.finance.saveSettings);
  const { busy, error, run } = useRun();
  const s = data.settings;
  const [tax, setTax] = useState(s.taxRateBps === null ? "" : String(s.taxRateBps / 100));
  const [taxLabel, setTaxLabel] = useState(s.taxLabel);
  const [taxable, setTaxable] = useState<string[]>(s.taxableServiceIds);
  const [terms, setTerms] = useState(String(s.paymentTermsDays));
  const [partial, setPartial] = useState(s.allowPartialPayments);
  const [prefix, setPrefix] = useState(s.invoicePrefix);
  const [note, setNote] = useState(s.invoiceNote ?? "");
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const taxBps = tax.trim() === "" ? null : /^\d{1,2}(\.\d{1,2})?$/.test(tax.trim()) ? Math.round(Number(tax) * 100) : NaN;
  const snapshot = (v: { taxBps: number | null; taxLabel: string; taxable: string[]; terms: number; partial: boolean; prefix: string; note: string }) => JSON.stringify({ ...v, taxable: [...v.taxable].sort() });
  const now = snapshot({ taxBps, taxLabel, taxable, terms: Number(terms), partial, prefix, note });
  const dirty = now !== (savedAs ?? snapshot({ taxBps: s.taxRateBps, taxLabel: s.taxLabel, taxable: s.taxableServiceIds, terms: s.paymentTermsDays, partial: s.allowPartialPayments, prefix: s.invoicePrefix, note: s.invoiceNote ?? "" }));
  const leave = useUnsavedWarning(dirty, undefined, "invoice settings");
  return (
    <Section title="Invoices" description="Applied to new drafts. Issued invoices keep what they were made with.">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (Number.isNaN(taxBps)) return;
          void run(async () => {
            await save({ companyId, revision: s.revision, taxRateBps: taxBps, taxLabel, taxableServiceIds: taxable, paymentTermsDays: Number(terms), allowPartialPayments: partial, invoiceNote: note || null, invoicePrefix: prefix });
            setSavedAs(now);
          });
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Sales tax rate" hint="Leave empty if you don't charge tax. Selestial doesn't file tax." error={Number.isNaN(taxBps) ? "Enter a percentage like 8.25" : null}>
            <PercentField value={tax} onChange={(text) => setTax(text)} placeholder="8.25" precision={3} />
          </Field>
          <Field label="Tax name on invoices">
            <TextInput value={taxLabel} maxLength={40} onChange={(e) => setTaxLabel(e.target.value)} />
          </Field>
        </div>
        {data.services.length ? (
          <fieldset className="grid gap-1.5">
            <legend className="mb-1 text-sm font-medium text-strong">Taxed services</legend>
            <div className="flex flex-wrap gap-2">
              {data.services.map((service) => {
                const on = taxable.includes(service.id);
                return (
                  <label key={service.id} className={cn("inline-flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm", on ? "border-brand-500/50 bg-brand-500/8 text-strong" : "border-border text-muted-foreground")}>
                    <Checkbox checked={on} onCheckedChange={(checked) => setTaxable((c) => (checked ? [...c, service.id] : c.filter((id) => id !== service.id)))} />
                    {service.name}
                  </label>
                );
              })}
            </div>
            <span className="text-xs text-muted-foreground">Your published services from Services. You can still change each line on a draft.</span>
          </fieldset>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Payment terms" hint="How long after issuing an invoice is due">
            <NumberField min={0} max={120} suffix="days" value={terms} onChange={setTerms} />
          </Field>
          <Field label="Invoice number prefix" hint={`Next: ${prefix || "INV"}-${s.nextInvoiceNumber}`}>
            <TextInput value={prefix} maxLength={8} onChange={(e) => setPrefix(e.target.value.toUpperCase())} />
          </Field>
        </div>
        <label className="flex items-start gap-2.5 text-sm text-strong">
          <Checkbox checked={partial} onCheckedChange={(checked) => setPartial(checked)} className="mt-0.5" />
          <span>
            Let customers pay part of a balance
            <span className="block text-xs text-muted-foreground">They choose the amount on the pay page. Deposits are always paid in full.</span>
          </span>
        </label>
        <Field label="Note on every invoice" hint="For example, how to pay by check">
          <TextArea value={note} maxLength={500} rows={2} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <FormError message={error} />
        <div className="flex items-center justify-end gap-3">
          <SaveLine saving={busy} dirty={dirty} saved={savedAs !== null} failed={Boolean(error)} />
          <Button type="submit" variant="default" disabled={busy || !dirty || Number.isNaN(taxBps)}>
            Save invoice settings
          </Button>
        </div>
        {leave}
      </form>
    </Section>
  );
}

/** Pay tiers the Owner names and rates, and whether customers can tip their crew on the pay page. */
function TeamPaySettings({ data }: { data: Settings }) {
  const { companyId } = useCompany();
  const saveTiers = useMutation(api.teamPay.saveTiers);
  const saveTips = useMutation(api.teamPay.saveTips);
  const { busy, error, run } = useRun();
  const [rows, setRows] = useState(() => data.tiers.map((t) => ({ id: t.id as string | null, name: t.name, percent: String(t.shareBps / 100), cleaners: t.cleaners })));
  const [tipsOn, setTipsOn] = useState(data.settings.tipsOn);
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const snapshot = (tiers: { id: string | null; name: string; percent: string }[], tips: boolean) => JSON.stringify([tips, tiers.map((r) => [r.id, r.name, Number(r.percent)])]);
  const dirty = snapshot(rows, tipsOn) !== (savedAs ?? snapshot(data.tiers.map((t) => ({ id: t.id, name: t.name, percent: String(t.shareBps / 100) })), data.settings.tipsOn));
  const leave = useUnsavedWarning(dirty, undefined, "team pay");
  const bad = rows.find((r) => !r.name.trim() || !/^\d{1,3}(\.\d{1,2})?$/.test(r.percent.trim()) || Number(r.percent) > 100);
  const change = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((list) => list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Section title="Team pay" description="How contractors on a percentage are paid, and tips">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (bad) return;
          void run(async () => {
            const result = await saveTiers({ companyId, tiers: rows.map((r) => ({ id: r.id, name: r.name, sharePercent: Number(r.percent) })) });
            if (tipsOn !== data.settings.tipsOn) await saveTips({ companyId, tipsOn });
            const next = result.tiers.map((t) => ({ id: t.id as string | null, name: t.name, percent: String(t.shareBps / 100), cleaners: rows.find((r) => r.id === t.id)?.cleaners ?? 0 }));
            setRows(next);
            setSavedAs(snapshot(next, tipsOn));
          });
        }}
      >
        <div className="grid items-start gap-6 @3xl/main:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium text-strong">Pay tiers</legend>
          <p className="text-xs text-muted-foreground">A share of each job&apos;s price before tax. Put a cleaner on a tier from their page in Team Pay, or give them their own %. Changing a tier&apos;s share applies to jobs worked out from now on.</p>
          {rows.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border px-3.5 py-3 text-sm text-muted-foreground">
              No tiers yet.
              <Button size="sm" variant="outline" onClick={() => setRows(SUGGESTED_TIERS.map((t) => ({ id: null, name: t.name, percent: t.percent, cleaners: 0 })))}>
                Start with New, Proven and Lead tiers
              </Button>
            </div>
          ) : (
            <ul className="grid gap-2">
              {rows.map((row, i) => (
                <li key={row.id ?? `new-${i}`} className="grid grid-cols-[minmax(0,1fr)_6.5rem_auto] items-center gap-2">
                  <TextInput aria-label="Tier name" value={row.name} maxLength={30} onChange={(e) => change(i, { name: e.target.value })} />
                  <PercentField aria-label={`${row.name || "Tier"} share`} value={row.percent} onChange={(text) => change(i, { percent: text })} precision={2} />
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={row.cleaners ? `${row.name} has ${row.cleaners} cleaner${row.cleaners === 1 ? "" : "s"}; move them first` : `Remove ${row.name || "tier"}`}
                    disabled={row.cleaners > 0}
                    onClick={() => setRows((list) => list.filter((_, j) => j !== i))}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                  {row.cleaners ? <span className="col-span-3 -mt-1 text-xs text-muted-foreground">{row.cleaners} cleaner{row.cleaners === 1 ? "" : "s"} on this tier</span> : null}
                </li>
              ))}
            </ul>
          )}
          {rows.length > 0 && rows.length < 12 ? (
            <Button size="sm" variant="ghost" className="w-fit" onClick={() => setRows((list) => [...list, { id: null, name: "", percent: "", cleaners: 0 }])}>
              <Plus aria-hidden />
              Add a tier
            </Button>
          ) : null}
        </fieldset>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium text-strong">Tips</legend>
          <label className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/30 px-3.5 py-3 text-sm text-strong">
            <Checkbox checked={tipsOn} onCheckedChange={(checked) => setTipsOn(checked)} className="mt-0.5" />
            <span>
              Let customers add a tip when they pay
              <span className="block text-xs text-muted-foreground">Offered on the pay page once a job is done, never chosen for them. All of it goes to that job&apos;s crew, split evenly; your company covers Stripe&apos;s fee on it.</span>
            </span>
          </label>
          <p className="text-xs text-muted-foreground">Cash or other tips can be recorded on a job in Team Pay, and are split the same way.</p>
        </fieldset>
        </div>
        <FormError message={error ?? (bad ? "Give each tier a name and a share between 0% and 100%." : null)} />
        <div className="flex items-center justify-end gap-3">
          <SaveLine saving={busy} dirty={dirty} saved={savedAs !== null} failed={Boolean(error)} />
          <Button type="submit" variant="default" disabled={busy || !dirty || Boolean(bad)}>
            Save team pay
          </Button>
        </div>
        {leave}
      </form>
    </Section>
  );
}

/** An id for a category added here, in the form the server keeps (convex/expenses.ts saveCategories). */
const newCategoryId = () => `cat-${crypto.randomUUID().slice(0, 8)}`;

/** The categories expenses are filed under: rename, add, choose job cost or overhead, hide. A used category is hidden, never removed. */
function ExpenseCategories({ data }: { data: Settings }) {
  const { companyId } = useCompany();
  const save = useMutation(api.expenses.saveCategories);
  const { busy, error, run } = useRun();
  // The saved categories, until edited. A new category gets its id here, in the form the server keeps, so a
  // second save updates it instead of adding it again, even when it was edited while the first save ran.
  const stored = data.settings.expenseCategories.map((c) => ({ ...c, hidden: Boolean(c.hidden) }));
  const [edits, setEdits] = useState<typeof stored | null>(null);
  const [saved, setSaved] = useState(false);
  const rows = edits ?? stored;
  const setRows = (update: (list: typeof stored) => typeof stored) => setEdits(update(rows));
  const change = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((list) => list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const bad = rows.some((r) => !r.name.trim());
  const dirty = edits !== null && JSON.stringify(edits) !== JSON.stringify(stored);
  const leave = useUnsavedWarning(dirty, undefined, "expense categories");
  return (
    <Section title="Expense categories" description="Job costs can be linked to a visit and compared with Services' estimates; overhead is the cost of running the business">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (bad) return;
          const sent = edits;
          void run(async () => {
            await save({ companyId, categories: rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, costKey: r.costKey, accountName: r.accountName, hidden: r.hidden || undefined })) });
            // Typing that went on while the save ran is kept; otherwise show the list as saved.
            setEdits((current) => (current === sent ? null : current));
            setSaved(true);
          });
        }}
      >
        <ul className="grid gap-2 lg:grid-cols-2 lg:gap-x-6">
          {rows.map((row, i) => (
            <li key={row.id || `row-${i}`} className={cn("grid grid-cols-[minmax(0,1fr)_8.5rem_auto] items-center gap-2", row.hidden && "opacity-60")}>
              <TextInput aria-label="Category name" value={row.name} maxLength={40} onChange={(e) => change(i, { name: e.target.value })} />
              <Select value={row.kind} onValueChange={(next) => change(i, { kind: (next ?? "") as "job" | "overhead" })} options={[{ value: "job", label: "Job cost" }, { value: "overhead", label: "Overhead" }]} aria-label={`${row.name || "Category"} kind`} density="compact" />
              <Button size="xs" variant="ghost" aria-label={`${row.hidden ? "Show" : "Hide"} ${row.name || "this category"}`} onClick={() => change(i, { hidden: !row.hidden })}>
                {row.hidden ? "Show" : "Hide"}
              </Button>
            </li>
          ))}
        </ul>
        {rows.length < 60 ? (
          <Button size="sm" variant="ghost" className="w-fit" onClick={() => setRows((list) => [...list, { id: newCategoryId(), name: "", kind: "overhead" as const, hidden: false }])}>
            <Plus aria-hidden />
            Add a category
          </Button>
        ) : null}
        <p className="text-xs text-muted-foreground">Hidden categories stay on the expenses already filed under them.</p>
        <FormError message={error ?? (bad ? "Give each category a name." : null)} />
        <div className="flex items-center justify-end gap-3">
          <SaveLine saving={busy} dirty={dirty} saved={saved} failed={Boolean(error)} />
          <Button type="submit" variant="default" disabled={busy || !dirty || bad}>
            Save categories
          </Button>
        </div>
        {leave}
      </form>
    </Section>
  );
}
