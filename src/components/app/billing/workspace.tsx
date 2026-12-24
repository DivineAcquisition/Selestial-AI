"use client";

/**
 * Plan & Usage › Billing: the Owner manages Selestial billing here instead of in Stripe's portal (convex/billingWorkspace.ts).
 * It covers what is owed and paying it, the current plan and next payment, payment methods, the business details Stripe
 * prints on invoices, and the invoice history with a detail drawer and Stripe's own PDFs.
 */
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { CardForm, CARD_SETUP_PARAM } from "@/components/app/billing/card-form";
import { PayInvoice } from "@/components/app/billing/pay-invoice";
import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { FormError, useRun } from "@/components/app/form";
import { useHostedCardPage } from "@/components/app/billing/hosted-card";
import { coalescedRefresh } from "@/components/app/billing/use-billing-refresh";
import { Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { Sheet, SheetPanel, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { money } from "@/lib/app/format";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type Overview = Extract<NonNullable<ReturnType<typeof useQuery<typeof api.billingWorkspace.overview>>>, { available: true }>;
type Method = Overview["methods"][number];
type Details = NonNullable<Overview["details"]>;

const PAGE = 10;
const STALE_MS = 5 * 60_000;
const BRANDS: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover", diners: "Diners Club", jcb: "JCB", unionpay: "UnionPay", cartes_bancaires: "Cartes Bancaires" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const day = (at: number | null | undefined) => (at ? new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");
const amount = (cents: number, currency: string) => `${money(cents)}${currency && currency.toLowerCase() !== "usd" ? ` ${currency.toUpperCase()}` : ""}`;
const STATUS: Record<string, { label: string; tone: string }> = {
  paid: { label: "Paid", tone: "bg-success/10 text-success-foreground ring-success/30" },
  open: { label: "Due", tone: "bg-warning/10 text-warning-foreground ring-warning/30" },
  draft: { label: "Draft", tone: "bg-muted text-muted-foreground ring-border" },
  void: { label: "Voided", tone: "bg-muted text-muted-foreground ring-border" },
  uncollectible: { label: "Unpaid", tone: "bg-destructive/10 text-destructive-foreground ring-destructive/30" },
};

export function methodWords(method: Pick<Method, "kind" | "brand" | "last4">): string {
  if (method.kind === "link") return "Stripe Link";
  if (method.kind === "bank") return `Bank account •••• ${method.last4}`;
  const brand = BRANDS[method.brand] ?? method.brand.charAt(0).toUpperCase() + method.brand.slice(1);
  return `${brand} •••• ${method.last4}`;
}

function expiryWords(method: Method, now: number): { text: string; expired: boolean } | null {
  if (method.expMonth === null || method.expYear === null) return null;
  const expired = now >= Date.UTC(method.expYear, method.expMonth, 1);
  return { text: `${expired ? "Expired" : "Expires"} ${MONTHS[method.expMonth - 1]} ${method.expYear}`, expired };
}

/** Watches one billing request and reports how it ended. */
function useRequest() {
  const { companyId } = useCompany();
  const [requestId, setRequestId] = useState<Id<"billingRequests"> | null>(null);
  const request = useQuery(api.billingWorkspace.request, requestId ? { companyId, requestId } : "skip");
  return { track: setRequestId, pending: request?.status === "pending", failed: request?.status === "failed" ? request.problem : null, done: request?.status === "done" };
}

export function BillingWorkspace({ plan, fallback }: { plan: { name: string | null; monthlyCents: number | null; periodEnd: number | null; endsAt: number | null; trialEndsAt: number | null; free: boolean }; fallback: React.ReactNode }) {
  const { companyId } = useCompany();
  const overview = useQuery(api.billingWorkspace.overview, { companyId });
  const refresh = useMutation(api.billingWorkspace.refresh);
  const asked = useRef(false);
  // One request at a time across screens, and a failure is said, not thrown away (audit finding 02).
  const [refreshProblem, setRefreshProblem] = useState<string | null>(null);
  const ask = useCallback((force: boolean) => void coalescedRefresh(`workspace:${companyId}`, () => refresh({ companyId }), { force, onProblem: setRefreshProblem }), [companyId, refresh]);
  useEffect(() => {
    if (!overview?.available || asked.current) return;
    if (overview.fetchedAt && Date.now() - overview.fetchedAt < STALE_MS) return;
    asked.current = true;
    ask(false);
  }, [overview, ask]);
  if (overview === undefined) return <Panel title="Billing"><div className="h-40 animate-pulse rounded-xl bg-muted" /></Panel>;
  if (!overview.available) return <>{fallback}</>;
  const reload = () => ask(true);
  return (
    <div className="grid gap-4">
      {overview.outstanding.length ? <Outstanding overview={overview} onPaid={reload} /> : null}
      <PlanSummary plan={plan} method={overview.methods.find((row) => row.isDefault) ?? null} />
      <PaymentMethods overview={overview} />
      <BillingInformation details={overview.details} taxStatus={overview.taxStatus} hasCustomer={overview.hasCustomer} />
      <InvoiceCenter moreOnStripe={overview.moreInvoices} onPaid={reload} />
      {overview.problem ? <p className="text-xs text-warning-foreground">{overview.problem}</p> : null}
      {refreshProblem ? (
        <p role="status" className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span>We couldn&rsquo;t refresh your billing details, so they may be a few minutes old. {refreshProblem}</span>
          <button type="button" onClick={reload} className="font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
            Try again
          </button>
        </p>
      ) : null}
    </div>
  );
}

function Outstanding({ overview, onPaid }: { overview: Overview; onPaid: () => void }) {
  const total = overview.outstanding.reduce((sum, row) => sum + row.dueCents, 0);
  return (
    <section role="alert" className="rounded-2xl border border-destructive/40 bg-destructive/[0.06] p-4 sm:p-5">
      <p className="text-sm font-semibold text-strong">Outstanding balance: {money(total)}</p>
      <p className="mt-0.5 text-sm text-muted-foreground">{overview.locked ? "Your account is locked until this is paid. It reopens as soon as Stripe confirms the payment." : "A payment didn't go through. Pay it here with your card on file, or add a different card first."}</p>
      <ul className="mt-3 grid gap-2">
        {overview.outstanding.map((row) => (
          <li key={row.invoiceId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm">
            <span className="text-strong">
              {row.label} · {row.number ?? "Invoice"} · {day(row.createdAt)}
            </span>
            <PayInvoice invoiceId={row.invoiceId} label={`Pay ${amount(row.dueCents, row.currency)}`} onPaid={onPaid} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function PlanSummary({ plan, method }: { plan: { name: string | null; monthlyCents: number | null; periodEnd: number | null; endsAt: number | null; trialEndsAt: number | null; free: boolean }; method: Method | null }) {
  const now = useNow();
  const next = plan.endsAt ? null : plan.trialEndsAt && plan.trialEndsAt > now ? plan.trialEndsAt : plan.periodEnd;
  return (
    <Panel title="Billing">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-border bg-muted/30 px-4 py-3">
          <p className="text-xs text-muted-foreground">Current plan</p>
          <p className="mt-0.5 text-lg font-semibold text-strong">{plan.name ?? "No plan yet"}</p>
          {plan.monthlyCents !== null && !plan.free ? <p className="text-sm text-muted-foreground">{money(plan.monthlyCents)} / month</p> : plan.free ? <p className="text-sm text-muted-foreground">Free</p> : null}
        </div>
        <div className="rounded-xl border border-border bg-muted/30 px-4 py-3">
          <p className="text-xs text-muted-foreground">{plan.endsAt ? "Plan ends" : "Next payment"}</p>
          {plan.endsAt ? (
            <p className="mt-0.5 text-lg font-semibold text-strong">{day(plan.endsAt)}</p>
          ) : next && plan.monthlyCents && !plan.free ? (
            <>
              <p className="mt-0.5 text-lg font-semibold text-strong">{money(plan.monthlyCents)}</p>
              <p className="text-sm text-muted-foreground">
                {day(next)}
                {method ? ` · ${methodWords(method)}` : ""}
              </p>
            </>
          ) : (
            <p className="mt-0.5 text-sm text-muted-foreground">Nothing scheduled.</p>
          )}
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Before taxes. Your invoice shows the exact amount, including any discount or plan change.</p>
    </Panel>
  );
}

function PaymentMethods({ overview }: { overview: Overview }) {
  const { companyId } = useCompany();
  const setDefault = useMutation(api.billingWorkspace.setDefault);
  const remove = useMutation(api.billingWorkspace.removeMethod);
  const { busy, error, run } = useRun();
  const request = useRequest();
  const page = useHostedCardPage(companyId);
  const openPage = page.open;
  // Back from a card that needed a redirect to verify: the form reopens and checks the card with Stripe.
  const [resume] = useState(() => (typeof window === "undefined" ? null : (new URLSearchParams(window.location.search).get(CARD_SETUP_PARAM) as Id<"billingCardSetups"> | null)));
  const [adding, setAdding] = useState(resume !== null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const now = useNow();
  const hosted = useCallback(() => {
    setAdding(false);
    openPage();
  }, [openPage]);
  const first = overview.methods.length === 0;
  return (
    <Panel title="Payment methods">
      {overview.methods.length === 0 && !adding ? <p className="text-sm text-muted-foreground">No payment method on file. Add one so plans, credit packs and messaging funds can be paid without leaving Selestial.</p> : null}
      <ul className="grid gap-2">
        {overview.methods.map((method) => {
          const expiry = expiryWords(method, now);
          return (
            <li key={method.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 py-2.5">
              <div className="flex min-w-0 items-center gap-3">
                <span aria-hidden className="grid h-8 w-12 shrink-0 place-items-center rounded-md border border-border bg-muted text-2xs font-semibold text-strong">
                  {method.kind === "card" ? (BRANDS[method.brand] ?? method.brand).slice(0, 4) : method.kind === "link" ? "Link" : "Bank"}
                </span>
                <div className="min-w-0 text-sm">
                  <p className="font-medium text-strong">
                    {methodWords(method)}
                    {method.isDefault ? <span className="ml-2 rounded-full bg-brand-500/10 px-2 py-0.5 text-xs font-medium text-brand-600 ring-1 ring-brand-500/25">Default</span> : null}
                  </p>
                  {expiry ? <p className={expiry.expired ? "text-xs text-warning-foreground" : "text-xs text-muted-foreground"}>{expiry.text}</p> : null}
                </div>
              </div>
              <div className="flex gap-2">
                {!method.isDefault ? (
                  <Button size="sm" variant="outline" loading={busy || request.pending} onClick={() => void run(async () => request.track(await setDefault({ companyId, methodId: method.id })))}>
                    Make default
                  </Button>
                ) : null}
                {confirmRemove === method.id ? (
                  <>
                    <Button size="sm" variant="destructive" loading={busy || request.pending} onClick={() => void run(async () => {
                      setConfirmRemove(null);
                      request.track(await remove({ companyId, methodId: method.id }));
                    })}>
                      Remove it
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirmRemove(null)}>
                      Keep
                    </Button>
                  </>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => setConfirmRemove(method.id)}>
                    Remove
                  </Button>
                )}
                {expiry?.expired && method.isDefault ? (
                  <Button size="sm" variant="primary" onClick={() => setAdding(true)}>
                    Update card
                  </Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {adding ? (
        <div className="mt-3">
          <CardForm companyId={companyId} resume={resume} makeDefault={first || overview.methods.every((row) => !row.isDefault || (expiryWords(row, now)?.expired ?? false))} title={first ? "Add a payment method" : "Add a card"} onClose={() => {
            setAdding(false);
            if (resume) {
              const url = new URL(window.location.href);
              for (const key of [CARD_SETUP_PARAM, "setup_intent", "setup_intent_client_secret", "redirect_status"]) url.searchParams.delete(key);
              window.history.replaceState(null, "", url.toString());
            }
          }} onFallback={hosted} />
        </div>
      ) : (
        <Button className="mt-3" size="sm" variant={first ? "primary" : "outline"} onClick={() => setAdding(true)}>
          Add payment method
        </Button>
      )}
      {request.failed ? <p role="alert" className="mt-2 text-sm text-destructive-foreground">{request.failed}</p> : null}
      {page.waiting ? <p role="status" className="mt-2 text-sm text-muted-foreground">Opening Stripe&rsquo;s secure card page…</p> : null}
      {page.problem ? <p role="alert" className="mt-2 text-sm text-destructive-foreground">{page.problem}</p> : null}
      <FormError message={error} />
    </Panel>
  );
}

const EMPTY_ADDRESS = { line1: "", line2: "", city: "", state: "", postalCode: "", country: "US" };
const TAX_TYPES = [
  { id: "us_ein", label: "US EIN" },
  { id: "ca_bn", label: "Canadian BN" },
  { id: "ca_gst_hst", label: "Canadian GST/HST" },
  { id: "eu_vat", label: "EU VAT" },
  { id: "gb_vat", label: "UK VAT" },
  { id: "au_abn", label: "Australian ABN" },
];

const LANGUAGES = [
  { id: "", label: "Default (English)" },
  { id: "en", label: "English" },
  { id: "es", label: "Spanish" },
  { id: "fr", label: "French" },
];

function BillingInformation({ details, taxStatus, hasCustomer }: { details: Details | null; taxStatus: string | null; hasCustomer: boolean }) {
  const { companyId } = useCompany();
  const save = useMutation(api.billingWorkspace.saveDetails);
  const { busy, error, run } = useRun();
  const request = useRequest();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", address: EMPTY_ADDRESS, language: "", reference: "", taxType: "us_ein", taxValue: "", removeTaxIds: [] as string[] });
  const open = () => {
    setForm({ name: details?.name ?? "", email: details?.email ?? "", address: details ? { ...details.address, country: details.address.country || "US" } : EMPTY_ADDRESS, language: details?.language ?? "", reference: details?.reference ?? "", taxType: "us_ein", taxValue: "", removeTaxIds: [] });
    request.track(null);
    setEditing(true);
  };
  // Saved: the form closes. Opening it again starts a new request.
  const showForm = editing && !request.done;
  const field = (label: string, value: string, set: (value: string) => void, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="grid gap-1 text-sm">
      <span className="text-xs text-muted-foreground">{label}</span>
      <input className="h-9 rounded-lg border border-field bg-(--field-bg) px-3 text-strong placeholder:text-placeholder" value={value} onChange={(event) => set(event.target.value)} {...props} />
    </label>
  );
  const address = details?.address;
  return (
    <Panel title="Billing information">
      {!hasCustomer ? (
        <p className="text-sm text-muted-foreground">Billing details can be added once you have a plan or a payment method on file.</p>
      ) : !showForm ? (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-0.5 text-sm">
            <p className="font-medium text-strong">{details?.name || "Business name not set"}</p>
            <p className="text-muted-foreground">{details?.email || "No billing email"}</p>
            {address?.line1 ? (
              <p className="text-muted-foreground">
                {[address.line1, address.line2, address.city, [address.state, address.postalCode].filter(Boolean).join(" "), address.country].filter(Boolean).join(", ")}
              </p>
            ) : (
              <p className="text-warning-foreground">No billing address. Sales tax is worked out from it.</p>
            )}
            {details?.taxIds.length ? <p className="text-muted-foreground">Tax ID: {details.taxIds.map((row) => row.value).join(", ")}</p> : null}
            {details?.reference ? <p className="text-muted-foreground">Reference on invoices: {details.reference}</p> : null}
            {details?.language ? <p className="text-muted-foreground">Invoices and receipts in {LANGUAGES.find((row) => row.id === details.language)?.label ?? details.language}</p> : null}
            {taxStatus === "unrecognized_location" ? <p className="text-xs text-warning-foreground">Stripe can&apos;t place this address for sales tax. Check it.</p> : null}
          </div>
          <Button size="sm" variant="outline" onClick={open}>
            Edit
          </Button>
        </div>
      ) : (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => request.track(await save({ companyId, name: form.name, email: form.email, address: form.address, language: form.language, reference: form.reference, ...(form.taxValue.trim() ? { taxId: { type: form.taxType, value: form.taxValue } } : {}), removeTaxIds: form.removeTaxIds })));
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {field("Legal business name", form.name, (name) => setForm({ ...form, name }), { autoComplete: "organization", required: true })}
            {field("Billing email (invoices and receipts)", form.email, (email) => setForm({ ...form, email }), { type: "email", autoComplete: "email", required: true })}
            {field("Street address", form.address.line1, (line1) => setForm({ ...form, address: { ...form.address, line1 } }), { autoComplete: "address-line1", required: true })}
            {field("Suite, unit (optional)", form.address.line2, (line2) => setForm({ ...form, address: { ...form.address, line2 } }), { autoComplete: "address-line2" })}
            {field("City", form.address.city, (city) => setForm({ ...form, address: { ...form.address, city } }), { autoComplete: "address-level2" })}
            {field("State / province", form.address.state, (state) => setForm({ ...form, address: { ...form.address, state } }), { autoComplete: "address-level1" })}
            {field("Postal code", form.address.postalCode, (postalCode) => setForm({ ...form, address: { ...form.address, postalCode } }), { autoComplete: "postal-code", required: true })}
            {field("Country (2 letters)", form.address.country, (country) => setForm({ ...form, address: { ...form.address, country: country.toUpperCase().slice(0, 2) } }), { autoComplete: "country", required: true, maxLength: 2 })}
          </div>
          <div className="grid gap-2 rounded-xl border border-border bg-muted/30 p-3">
            <p className="text-xs font-medium text-strong">Tax ID (optional)</p>
            {details?.taxIds.map((row) => (
              <label key={row.id} className="flex items-center gap-2 text-sm text-strong">
                <input type="checkbox" checked={form.removeTaxIds.includes(row.id)} onChange={(event) => setForm({ ...form, removeTaxIds: event.target.checked ? [...form.removeTaxIds, row.id] : form.removeTaxIds.filter((id) => id !== row.id) })} />
                Remove {row.value}
              </label>
            ))}
            <div className="flex flex-wrap gap-2">
              <select aria-label="Tax ID type" className="h-9 rounded-lg border border-field bg-card px-2 text-sm" value={form.taxType} onChange={(event) => setForm({ ...form, taxType: event.target.value })}>
                {TAX_TYPES.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.label}
                  </option>
                ))}
              </select>
              <input aria-label="Tax ID" className="h-9 min-w-0 flex-1 rounded-lg border border-field bg-(--field-bg) px-3 text-base sm:text-sm placeholder:text-placeholder" placeholder="Add a tax ID" value={form.taxValue} onChange={(event) => setForm({ ...form, taxValue: event.target.value })} />
            </div>
          </div>
          <div className="grid gap-3 rounded-xl border border-border bg-muted/30 p-3 sm:grid-cols-2">
            <p className="text-xs font-medium text-strong sm:col-span-2">Receipts</p>
            <label className="grid gap-1 text-sm">
              <span className="text-xs text-muted-foreground">Language of invoices and receipts</span>
              <select className="h-9 rounded-lg border border-field bg-card px-2 text-sm" value={form.language} onChange={(event) => setForm({ ...form, language: event.target.value })}>
                {LANGUAGES.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.label}
                  </option>
                ))}
              </select>
            </label>
            {field("Reference on every invoice (optional)", form.reference, (reference) => setForm({ ...form, reference }), { maxLength: 60, placeholder: "PO number or cost center" })}
          </div>
          <p className="text-xs text-muted-foreground">Saved on your billing record with Stripe and printed on future invoices and receipts. Stripe emails each receipt to the billing email.</p>
          <div className="flex gap-2">
            <Button size="sm" type="submit" loading={busy || request.pending}>
              Save billing details
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {request.failed ? <p role="alert" className="mt-2 text-sm text-destructive-foreground">{request.failed}</p> : null}
      <FormError message={error} />
    </Panel>
  );
}

function InvoiceCenter({ moreOnStripe, onPaid }: { moreOnStripe: boolean; onPaid: () => void }) {
  const { companyId } = useCompany();
  // Every stored invoice, a page at a time with no ceiling; older ones are read from Stripe once these run out.
  const { results: shown, status, loadMore: showOlder } = usePaginatedQuery(api.billingWorkspace.invoicePage, { companyId }, { initialNumItems: PAGE });
  const loadMore = useMutation(api.billingWorkspace.loadMoreInvoices);
  const { busy, error, run } = useRun();
  // A purchase's receipt links here with ?invoice=<Stripe invoice id>; the drawer only ever shows this company's own invoices.
  const [open, setOpen] = useState<string | null>(() => (typeof window === "undefined" ? null : (new URLSearchParams(window.location.search).get("invoice")?.match(/^in_\w{1,64}$/)?.[0] ?? null)));
  const more = status === "CanLoadMore" || status === "LoadingMore" || (status === "Exhausted" && moreOnStripe);
  return (
    <Panel title="Invoice history">
      {status === "LoadingFirstPage" ? (
        <div className="h-24 animate-pulse rounded-xl bg-muted" />
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">No invoices yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {shown.map((row) => {
            const status = STATUS[row.status] ?? { label: row.status, tone: "bg-muted text-muted-foreground ring-border" };
            return (
              <li key={row.invoiceId}>
                <button type="button" className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-[#6838ef]" onClick={() => setOpen(row.invoiceId)}>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-strong">{row.label}</span>
                    <span className="block text-xs text-muted-foreground">
                      {row.number ?? "Invoice"} · {day(row.createdAt)}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="text-sm tabular-nums text-strong">{amount(row.totalCents, row.currency)}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${status.tone}`}>{row.refundedCents > 0 ? (row.refundedCents >= row.totalCents ? "Refunded" : "Partly refunded") : status.label}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {more ? (
        <Button
          className="mt-3"
          size="sm"
          variant="outline"
          loading={busy || status === "LoadingMore"}
          onClick={() =>
            void run(async () => {
              if (status === "CanLoadMore") showOlder(PAGE);
              else if (status === "LoadingMore") return;
              else if (moreOnStripe) await loadMore({ companyId });
            })
          }
        >
          Show more invoices
        </Button>
      ) : null}
      <FormError message={error} />
      <Sheet open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
        <SheetPopup side="right" className="max-w-[28rem] bg-card">{open ? <InvoiceDrawer invoiceId={open} onPaid={onPaid} /> : null}</SheetPopup>
      </Sheet>
    </Panel>
  );
}

function InvoiceDrawer({ invoiceId, onPaid }: { invoiceId: string; onPaid: () => void }) {
  const { companyId } = useCompany();
  const invoice = useQuery(api.billingWorkspace.invoice, { companyId, invoiceId });
  if (invoice === undefined) return <SheetPanel className="p-5"><div className="h-40 animate-pulse rounded-xl bg-muted" /></SheetPanel>;
  if (invoice === null) return <SheetPanel className="p-5"><p className="text-sm text-muted-foreground">This invoice wasn&apos;t found.</p></SheetPanel>;
  const status = STATUS[invoice.status] ?? { label: invoice.status, tone: "bg-muted text-muted-foreground ring-border" };
  const row = (label: string, cents: number, strong = false) => (
    <div className={`flex justify-between gap-3 text-sm ${strong ? "font-semibold text-strong" : "text-muted-foreground"}`}>
      <span>{label}</span>
      <span className="tabular-nums">{amount(cents, invoice.currency)}</span>
    </div>
  );
  return (
    <SheetPanel className="grid gap-4 p-5">
      <div>
        <SheetTitle className="text-lg">{invoice.label}</SheetTitle>
        <p className="text-sm text-muted-foreground">
          {invoice.number ?? "Invoice"} · {day(invoice.createdAt)} <span className={`ml-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${status.tone}`}>{status.label}</span>
        </p>
        {invoice.periodStart && invoice.periodEnd && invoice.periodEnd > invoice.periodStart ? (
          <p className="text-xs text-muted-foreground">
            Billing period {day(invoice.periodStart)} – {day(invoice.periodEnd)}
          </p>
        ) : null}
      </div>
      <div className="grid gap-1.5 rounded-xl border border-border p-3">
        {invoice.lines.map((line, index) => (
          <div key={index} className="flex justify-between gap-3 text-sm">
            <span className="text-strong">
              {line.label}
              {line.quantity && line.quantity > 1 ? <span className="text-muted-foreground"> × {line.quantity.toLocaleString("en-US")}</span> : null}
            </span>
            <span className="tabular-nums text-strong">{amount(line.cents, invoice.currency)}</span>
          </div>
        ))}
      </div>
      <div className="grid gap-1">
        {row("Subtotal", invoice.subtotalCents)}
        {invoice.discountCents ? row("Discount", -invoice.discountCents) : null}
        {row("Tax", invoice.taxCents)}
        {row("Total", invoice.totalCents, true)}
        {invoice.paidCents ? row("Paid", invoice.paidCents) : null}
        {invoice.refundedCents ? row("Refunded", invoice.refundedCents) : null}
        {invoice.dueCents ? row("Amount due", invoice.dueCents, true) : null}
      </div>
      {invoice.status === "open" && invoice.dueCents > 0 ? <PayInvoice invoiceId={invoice.invoiceId} label={`Pay ${amount(invoice.dueCents, invoice.currency)}`} onPaid={onPaid} /> : null}
      <div className="flex flex-wrap gap-3 text-sm">
        {invoice.pdfUrl ? (
          <a className="font-medium underline underline-offset-2" href={invoice.pdfUrl} target="_blank" rel="noreferrer">
            Download PDF
          </a>
        ) : null}
        {invoice.hostedUrl ? (
          <a className="text-muted-foreground underline underline-offset-2" href={invoice.hostedUrl} target="_blank" rel="noreferrer">
            Receipt and payment page
          </a>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">Invoices are issued by Stripe for Selestial. The PDF is the official document.</p>
    </SheetPanel>
  );
}
