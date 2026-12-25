"use client";

/**
 * Staff › Subscriptions (the Owner's brief, section 10): the overview, the Expand and Enterprise waitlists, and the plan
 * release controls. Every change here is made by a server function that checks the staff member's capability and records
 * who did it (convex/subscriptions.ts, convex/waitlist.ts, convex/subscriptionsOverview.ts). Staff may see Expand's
 * internal price; nothing on this page is public.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { FoundingPartners } from "@/components/staff/founding-partners";
import { EmptyState, FilterTabs, QueueCard, StatTile } from "@/components/staff/ui";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { RELEASE_STATE_WORDS, type ReleasablePlanId, type ReleaseState } from "../../../convex/lib/subscriptions/plans";

type Tab = "overview" | "waitlist" | "releases" | "partners";
const day = (at: number | null | undefined) => (at ? new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");
const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const PLAN_NAME: Record<ReleasablePlanId, string> = { essentials: "Launch", operate: "Operate", expand: "Expand", enterprise: "Enterprise" };

export function SubscriptionsWorkspace({ tab }: { tab: Tab }) {
  return (
    <>
      <PageHeader title="Subscriptions" crumbs={[{ label: "Subscriptions", href: "/staff/subscriptions" }]} />
      <nav aria-label="Subscriptions sections" className="mb-5 flex flex-wrap gap-2">
        {(["overview", "waitlist", "releases", "partners"] as const).map((id) => (
          <Link key={id} href={`/staff/subscriptions?tab=${id}`} aria-current={id === tab ? "page" : undefined} className={cn("rounded-full px-3.5 py-1.5 text-sm font-medium ring-1", id === tab ? "bg-brand-500/10 text-brand-600 ring-brand-500/30" : "text-muted-foreground ring-border hover:text-strong")}>
            {id === "overview" ? "Overview" : id === "waitlist" ? "Waitlist" : id === "releases" ? "Plan releases" : "Founding partners"}
          </Link>
        ))}
      </nav>
      {tab === "overview" ? <Overview /> : tab === "waitlist" ? <Waitlist /> : tab === "partners" ? <FoundingPartners /> : <Releases />}
    </>
  );
}

function Overview() {
  const data = useQuery(api.subscriptionsOverview.overview, {});
  if (data === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  return (
    <div className="grid gap-5">
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Active subscriptions" value={data.active} hint="Paid plans, trials included" />
        <StatTile label="Monthly recurring revenue" value={usd(data.mrrCents)} hint="Plan prices only; one-time purchases excluded" />
        <StatTile label="Average subscription" value={data.active ? usd(Math.round(data.mrrCents / Math.max(1, data.paying))) : "—"} hint="Per paying company" />
        <StatTile label="Free Recruiter" value={data.byPlan.recruiter_free} />
      </dl>
      <Panel title="Subscriptions by plan">
        <ul className="grid gap-2 sm:grid-cols-3">
          {data.rows.map((row) => (
            <li key={row.id} className="rounded-xl border border-border px-3 py-2.5">
              <p className="text-xs text-muted-foreground">{row.label}</p>
              <p className="font-heading text-2xl text-strong tabular-nums">{row.count}</p>
              <p className="text-xs text-muted-foreground">{row.cents === null ? "No charge" : `${usd(row.cents)} a month each`}</p>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">{data.basis}</p>
      </Panel>
      <div className="grid gap-5 md:grid-cols-2">
        <Panel title="Last 30 days">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <Stat label="Upgrades" value={data.changes.upgrades} />
            <Stat label="Downgrades" value={data.changes.downgrades} />
            <Stat label="Cancellations" value={data.changes.cancellations} />
            <Stat label="New subscriptions" value={data.changes.starts} />
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">From plan changes billing reported (company.plan_changed events).</p>
        </Panel>
        <Panel title="Other revenue, last 30 days">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <Stat label="Credit packs" value={usd(data.cash.creditsCents)} />
            <Stat label="Messaging funds" value={usd(data.cash.messagingCents)} />
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">Paid one-time purchases from invoices billing reported. Never counted in recurring revenue.</p>
        </Panel>
      </div>
      <Panel title="Waitlists">
        <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
          <Stat label="Expand" value={data.waitlists.expand} />
          <Stat label="Enterprise" value={data.waitlists.enterprise} />
          <Stat label="Already customers" value={data.waitlists.customers} />
          <Stat label="Converted" value={data.waitlists.converted} />
        </dl>
      </Panel>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-heading text-xl text-strong tabular-nums">{value}</dd>
    </div>
  );
}

const QUALIFICATION = { new: "New", contacted: "Contacted", qualified: "Qualified", not_a_fit: "Not a fit" } as const;

function Waitlist() {
  const [plan, setPlan] = useState<"all" | "expand" | "enterprise">("all");
  const [qualification, setQualification] = useState<"all" | keyof typeof QUALIFICATION>("all");
  const [search, setSearch] = useState("");
  const [customersOnly, setCustomersOnly] = useState(false);
  const data = useQuery(api.waitlist.entries, { ...(plan === "all" ? {} : { plan }), ...(qualification === "all" ? {} : { qualification }), ...(search.trim() ? { search } : {}), ...(customersOnly ? { customersOnly } : {}) });
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <FilterTabs label="Plan" value={plan} onChange={setPlan} options={[{ value: "all", label: "Both" }, { value: "expand", label: "Expand", count: data?.counts.expand }, { value: "enterprise", label: "Enterprise", count: data?.counts.enterprise }]} />
        <FilterTabs label="Stage" value={qualification} onChange={setQualification} options={[{ value: "all", label: "Any" }, ...Object.entries(QUALIFICATION).map(([value, label]) => ({ value: value as keyof typeof QUALIFICATION, label }))]} />
        <div className="min-w-56 flex-1">
          <TextInput value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, email, company or need" aria-label="Search the waitlist" />
        </div>
        <CheckboxRow checked={customersOnly} onCheckedChange={(value) => setCustomersOnly(value === true)} title="Existing customers only" />
      </div>
      {data === undefined ? (
        <Skeleton className="h-48 rounded-2xl" />
      ) : data.entries.length === 0 ? (
        <EmptyState title="Nobody here yet" body="Entries appear as people join from the pricing page or the app." />
      ) : (
        <ul className="grid gap-3">
          {data.entries.map((entry) => (
            <WaitlistCard key={entry.id} entry={entry} />
          ))}
        </ul>
      )}
    </div>
  );
}

type Entry = NonNullable<ReturnType<typeof useQuery<typeof api.waitlist.entries>>>["entries"][number];

function WaitlistCard({ entry }: { entry: Entry }) {
  const review = useMutation(api.waitlist.review);
  const invite = useMutation(api.waitlist.invite);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  return (
    <li>
      <QueueCard
        tone={entry.conversion ? "success" : entry.invitation.state === "invited" ? "brand" : "neutral"}
        title={
          <span>
            {entry.companyName} <span className="font-normal text-muted-foreground">· {entry.name}</span>
          </span>
        }
        meta={`${entry.plan === "expand" ? "Expand" : "Enterprise"} · ${entry.teamSize} · ${entry.locations} · joined ${day(entry.createdAt)}${entry.customer ? ` · customer on ${entry.customer.plan ?? "no plan"}` : ""}`}
        status={<Badge variant={entry.qualification === "qualified" ? "success" : "outline"}>{entry.conversion ? "Converted" : entry.invitation.state === "invited" ? "Invited" : QUALIFICATION[entry.qualification]}</Badge>}
      >
        <div className="grid gap-2 text-sm">
          <p className="text-strong">Wants: {entry.reasons.join(" · ")}{entry.otherReason ? ` — “${entry.otherReason}”` : ""}</p>
          <p className="text-muted-foreground">
            {entry.email}
            {entry.phone ? ` · ${entry.phone}` : ""} · runs on {entry.platform}
            {entry.revenue ? ` · ${entry.revenue}` : ""} · from {entry.source}
            {entry.attribution?.campaign ? ` (${entry.attribution.campaign})` : ""}
          </p>
          <p className="text-xs text-muted-foreground">
            Consent: availability news{entry.consent.marketing ? ", marketing email" : ""}
            {entry.consent.sms ? ", texts" : ""}. Confirmation email: {entry.confirmation ?? "not sent"}.{entry.owner ? ` Follow-up: ${entry.owner.name}.` : ""}
            {entry.contactedAt ? ` Contacted ${day(entry.contactedAt)}.` : ""}
          </p>
          {entry.notes.length ? (
            <ul className="grid gap-1 rounded-lg bg-muted/50 px-3 py-2 text-xs text-strong">
              {entry.notes.map((row) => (
                <li key={row.at}>
                  {day(row.at)}: {row.text}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-60 flex-1">
              <Field label="Note">
                <TextArea rows={1} value={note} onChange={(event) => setNote(event.target.value)} placeholder="What you learned" />
              </Field>
            </div>
            <Button size="sm" variant="outline" loading={busy} disabled={!note.trim()} onClick={() => void run(async () => { await review({ entryId: entry.id, note }); setNote(""); })}>
              Add note
            </Button>
            {!entry.contactedAt ? (
              <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => review({ entryId: entry.id, contacted: true }))}>
                Mark contacted
              </Button>
            ) : null}
            {entry.qualification !== "qualified" ? (
              <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => review({ entryId: entry.id, qualification: "qualified" }))}>
                Mark qualified
              </Button>
            ) : null}
            {entry.plan === "expand" && entry.invitation.state === "none" ? (
              <Button size="sm" variant="primary" loading={busy} onClick={() => void run(() => invite({ entryId: entry.id }))}>
                Invite to Expand
              </Button>
            ) : null}
            {entry.prospectId ? (
              // A plain link: HQ answers on its own host, so this is a page load.
              <a className="text-sm font-medium text-brand-600 hover:underline" href={`/sales/contacts/${entry.prospectId}`}>
                Open in HQ
              </a>
            ) : null}
          </div>
          <FormError message={error} />
        </div>
      </QueueCard>
    </li>
  );
}

function Releases() {
  const data = useQuery(api.subscriptions.releases, {});
  if (data === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">Who may buy each plan. A release never releases an agent: agents follow their own release. Changing a state needs Billing adjustments and a reason, and is kept below.</p>
      <ul className="grid gap-4 md:grid-cols-2">
        {data.plans.map((row) => (
          <ReleaseCard key={row.plan} row={row} />
        ))}
      </ul>
    </div>
  );
}

type ReleaseRow = NonNullable<ReturnType<typeof useQuery<typeof api.subscriptions.releases>>>["plans"][number];
const ALLOWED: Record<ReleasablePlanId, readonly ReleaseState[]> = {
  essentials: ["draft", "internal_testing", "waitlist", "invitation_only", "public", "retired"],
  operate: ["internal_testing", "public", "retired"],
  expand: ["draft", "internal_testing", "waitlist", "invitation_only", "public", "retired"],
  enterprise: ["draft", "waitlist", "retired"],
};

function ReleaseCard({ row }: { row: ReleaseRow }) {
  const set = useMutation(api.subscriptions.setRelease);
  const { busy, error, run } = useRun();
  const [state, setState] = useState<ReleaseState>(row.state);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const needsEconomics = row.plan === "expand" && (state === "public" || state === "invitation_only");
  const needsCheckout = (row.plan === "essentials" || row.plan === "expand") && state === "public";
  return (
    <li className="rounded-2xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-heading text-lg text-strong">{PLAN_NAME[row.plan]}</h3>
        <Badge variant={row.state === "public" ? "success" : "outline"}>{RELEASE_STATE_WORDS[row.state].label}</Badge>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {row.words.describe}
        {row.isDefault ? " (the starting state; never changed)" : ""}
        {row.firstPublicAt ? ` First public ${day(row.firstPublicAt)}.` : ""}
      </p>
      <div className="mt-3 grid gap-2">
        <Field label="New state">
          <select value={state} onChange={(event) => setState(event.target.value as ReleaseState)} className="h-9 rounded-lg border border-border bg-background px-2 text-sm">
            {ALLOWED[row.plan].map((value) => (
              <option key={value} value={value}>
                {RELEASE_STATE_WORDS[value].label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Reason">
          <TextInput value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Why, kept with the change" />
        </Field>
        {needsEconomics || needsCheckout ? (
          <CheckboxRow
            checked={confirmed}
            onCheckedChange={(value) => setConfirmed(value === true)}
            title={needsEconomics ? "The Owner has reviewed Expand's economics and approved opening it." : "This plan exists in Autumn and a checkout was verified."}
          />
        ) : null}
        <Button size="sm" variant="primary" loading={busy} disabled={state === row.state || reason.trim().length < 10 || ((needsEconomics || needsCheckout) && !confirmed)} onClick={() => void run(async () => { await set({ plan: row.plan, state, reason, ...(needsEconomics ? { expandEconomicsReviewed: confirmed } : {}), ...(needsCheckout ? { checkoutVerified: confirmed } : {}) }); setReason(""); setConfirmed(false); })}>
          Change state
        </Button>
        <FormError message={error} />
      </div>
      {row.history.length ? (
        <ol className="mt-3 grid gap-1 border-t border-border pt-3 text-xs text-muted-foreground">
          {row.history.map((event) => (
            <li key={event.at}>
              {day(event.at)} · {RELEASE_STATE_WORDS[event.from as ReleaseState].label} → {RELEASE_STATE_WORDS[event.to as ReleaseState].label} by {event.by}: {event.reason}
              {event.exemptionsGranted !== null ? ` (${event.exemptionsGranted} companies recorded as exempt from the team limits)` : ""}
            </li>
          ))}
        </ol>
      ) : null}
    </li>
  );
}

export type { Id };
