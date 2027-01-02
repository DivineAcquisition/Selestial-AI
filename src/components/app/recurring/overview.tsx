"use client";

/** Recurring's front page: four figures, what came in, what needs a person, and the next visits. */
import Link from "next/link";
import { useMutation } from "convex/react";
import { useEffect, useState } from "react";

import { EmptyState } from "@/components/app/agentic/empty";
import { CrewFaces, Day, DIVIDE, Figure, listRow, Named, Pills, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { FormError, useRun } from "@/components/app/form";
import { FOCUS, PRESS } from "@/components/app/glass";
import { Modal } from "@/components/app/modal";
import { ActionMenu } from "@/components/app/clients/menu";
import { Field, TextArea } from "@/components/app/form";
import { MoreHorizontal } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useNow } from "@/components/app/use-now";
import { moment, usd, usdShort } from "@/lib/app/finance";
import { ISSUE, many, planHref, RECURRING_PATH } from "@/lib/app/recurring";
import { useQuietly } from "@/lib/app/report-failure";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { MoneyChart } from "./chart";
import { RecurringPage, textLink, Unknown, type Access } from "./frame";

export function RecurringOverview() {
  return (
    <RecurringPage tab="overview" title="Your repeating clients, and what needs you today" wait>
      {(access) => <Front access={access} />}
    </RecurringPage>
  );
}

function Tile({ label, value, under, href }: { label: string; value: React.ReactNode; under: React.ReactNode; href: string }) {
  return (
    <Link href={href} className={cn("grid content-start gap-1.5 rounded-3xl p-3.5 @2xl/main:gap-2 @2xl/main:p-5", PRESS)}>
      <span className="text-sm font-medium text-muted-foreground">{label}</span>
      <Figure className="text-[1.3rem] @2xl/main:text-[1.75rem]">{value}</Figure>
      <span className="text-sm leading-snug text-muted-foreground">{under}</span>
    </Link>
  );
}

function Front({ access }: { access: Access }) {
  const { companyId } = useCompany();
  const now = useNow();
  const data = useStableQuery(api.recurring.overview, now ? { companyId, asOf: now } : "skip");
  if (!data)
    return (
      <div className="grid gap-4" aria-busy="true" aria-label="Loading">
        <div className="grid grid-cols-1 gap-3 @xs/main:grid-cols-2 @2xl/main:gap-3.5 @4xl/main:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-32 rounded-3xl" />
          ))}
        </div>
        <Skeleton className="h-72 rounded-3xl" />
      </div>
    );
  const { plans, visits, money } = data;
  const limited = "Your access covers some branches, so there is no total here.";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid grid-cols-1 gap-3 @xs/main:grid-cols-2 @2xl/main:gap-3.5 @4xl/main:grid-cols-4">
        {money ? <Tile label="Fixed monthly fees" value={usd(money.monthlyCents)} under={money.visitsMonthCents ? `Plus about ${usdShort(money.visitsMonthCents)} a month billed by the visit` : "A month, before tax"} href={`${RECURRING_PATH}/plans?state=running`} /> : null}
        <Tile label="Running plans" value={plans ? plans.running.toLocaleString("en-US") : <Unknown why={limited} />} under={plans ? [plans.paused ? `${plans.paused} paused` : null, plans.pending ? `${plans.pending} start later` : null].filter(Boolean).join(", ") || "None paused" : "Open the list"} href={`${RECURRING_PATH}/plans?state=running`} />
        <Tile label="Visits in 7 days" value={`${visits.count.toLocaleString("en-US")}${visits.more ? "+" : ""}`} under="Booked with your clients" href={`${RECURRING_PATH}/visits?when=week`} />
        <Tile label="Plans that need you" value={plans ? plans.attention.toLocaleString("en-US") : <Unknown why={limited} />} under={plans?.attention ? "Start with the list below" : "Nothing is waiting"} href={`${RECURRING_PATH}/plans?state=attention`} />
      </div>
      <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-4", access.can.money && "@4xl/main:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]")}>
        {access.can.money ? <ComingIn /> : null}
        {/* On a phone what needs someone comes before how the month went. */}
        <div className="order-first min-w-0 @4xl/main:order-none">
          <NeedsYou access={access} />
        </div>
      </div>
      <NextVisits now={now} />
    </div>
  );
}

function ComingIn() {
  const { companyId, timezone } = useCompany();
  const [range, setRange] = useState<"30" | "90" | "365">("30");
  const data = useStableQuery(api.recurringMoney.series, { companyId, range });
  const prepare = useMutation(api.recurringMoney.prepareMoney);
  const quietly = useQuietly();
  // The days before Recurring was opened are added up once. It reads payments and changes none.
  const known = data?.total.known && data.before.known;
  useEffect(() => {
    if (data && !known) quietly(prepare({ companyId }), "recurring.prepare-money");
  }, [companyId, data === undefined, known, prepare]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Named
      title="What came in"
      action={
        <Pills
          label="How far back"
          at={range}
          onPick={setRange}
          items={[
            { id: "30" as const, label: "30 days" },
            { id: "90" as const, label: "90 days" },
            { id: "365" as const, label: "12 months" },
          ]}
        />
      }
    >
      {!data ? <Skeleton className="h-64 rounded-2xl" /> : <MoneyChart data={data} timezone={timezone} href={`${RECURRING_PATH}/billing?show=paid`} />}
    </Named>
  );
}

function NeedsYou({ access }: { access: Access }) {
  const { companyId } = useCompany();
  const data = useStableQuery(api.recurring.issues, { companyId, limit: 8 });
  const [aside, setAside] = useState<{ id: Id<"recurringIssues">; what: string } | null>(null);
  return (
    <Named title="Needs you" action={data?.things ? <Small>{data.things === data.plans ? many(data.plans, "plan") : `${many(data.things, "thing")} on ${many(data.plans, "plan")}`}</Small> : undefined}>
      {!data ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : data.rows.length === 0 ? (
        <EmptyState inline caughtUp title="Every client is taken care of" detail="Visits are booked and covered, and nothing is waiting for an answer." />
      ) : (
        <ul className={cn("-mx-5 @2xl/main:-mx-6", DIVIDE)}>
          {data.rows.map((row) => {
            const issue = ISSUE[row.code];
            return (
              <li key={row.id} className="flex items-start gap-3 px-5 py-3 @2xl/main:px-6">
                <span aria-hidden className={cn("mt-1.5 size-2.5 shrink-0 rounded-full", row.urgency === "now" ? "bg-brand-500" : "border-2 border-brand-300")} />
                <div className="min-w-0 flex-1">
                  <Link href={planHref(row.ref, issue.section)} className={cn("font-semibold tracking-[-0.02em] text-strong underline-offset-4 hover:underline", FOCUS)}>
                    {row.client}
                  </Link>
                  <p className="text-sm leading-snug text-muted-foreground">
                    {row.urgency === "now" ? <span className="sr-only">Urgent: </span> : null}
                    {issue.say(row.facts)}
                    {row.owner ? `. ${row.owner} has it` : ""}
                  </p>
                  <Link href={planHref(row.ref, issue.section)} className={cn("mt-1 inline-flex min-h-8 items-center text-sm pointer-coarse:min-h-11", textLink)}>
                    {issue.act}
                    <span className="sr-only"> for {row.client}</span>
                  </Link>
                </div>
                {access.can.manage && row.code !== "payment_unknown" ? <ActionMenu label={`More for ${row.client}`} trigger={<MoreHorizontal aria-hidden className="size-4.5" />} actions={[{ label: "Set aside", onSelect: () => setAside({ id: row.id, what: `${row.client}: ${issue.say(row.facts)}` }) }]} /> : null}
              </li>
            );
          })}
        </ul>
      )}
      {data && data.things > data.rows.length ? (
        <Link href={`${RECURRING_PATH}/plans?state=attention`} className={cn("justify-self-start text-sm", textLink)}>
          See all {data.things}
        </Link>
      ) : null}
      <SetAside issue={aside} onClose={() => setAside(null)} />
    </Named>
  );
}

function SetAside({ issue, onClose }: { issue: { id: Id<"recurringIssues">; what: string } | null; onClose: () => void }) {
  const { companyId } = useCompany();
  const put = useMutation(api.recurring.setIssueAside);
  const { busy, error, run } = useRun();
  const [reason, setReason] = useState("");
  return (
    <Modal open={issue !== null} onClose={onClose} title="Set this aside" description={issue?.what}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await put({ companyId, issueId: issue!.id, reason });
            setReason("");
            onClose();
          });
        }}
      >
        <Field label="Why" hint="Only this one is set aside. The next visit or bill is asked about again.">
          <TextArea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} required />
        </Field>
        <FormError message={error} />
        <div className="flex gap-2">
          <Button type="submit" variant="primary" loading={busy} disabled={!reason.trim()}>
            Set aside
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function NextVisits({ now }: { now: number }) {
  const { companyId, timezone } = useCompany();
  const open = useDetail();
  const page = useStableQuery(api.recurring.visits, now ? { companyId, from: now, to: now + 7 * 86_400_000, paginationOpts: { numItems: 5, cursor: null } } : "skip");
  return (
    <Named
      title="Coming up"
      action={
        <Link href={`${RECURRING_PATH}/visits?when=week`} className={cn("text-sm", textLink)}>
          All visits
        </Link>
      }
    >
      {!page ? (
        <Skeleton className="h-40 rounded-2xl" />
      ) : page.page.length === 0 ? (
        <Small>No visits in the next seven days.</Small>
      ) : (
        <ul className="-mx-5 @2xl/main:-mx-6">
          {page.page.map((visit) => (
            <li key={visit.jobId} className={listRow}>
              <button type="button" onClick={() => open({ kind: "job", id: visit.jobId })} className={cn("flex w-full items-center gap-3.5 px-5 py-2.5 text-left hover:bg-brand-500/[.045] @2xl/main:px-6", FOCUS, "focus-visible:-outline-offset-2")}>
                <Day at={visit.startsAt} timezone={timezone} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold tracking-[-0.02em] text-strong">{visit.customer}</span>
                  <span className="block truncate text-sm text-muted-foreground">
                    {moment(visit.startsAt, timezone, true)} · {visit.place}
                  </span>
                </span>
                <CrewFaces names={visit.crew} open={Math.max(0, visit.requiredCrew - visit.acceptedCrew)} className="hidden @md/main:flex" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Named>
  );
}
