"use client";

/** One plan beside its list: what was agreed, its visits, its money and its history, and what can be done about it. */
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { StatusPill } from "@/components/app/agentic/status";
import { Box, CrewFaces, DIVIDE, H2, MoreMenu, Pills, Small } from "@/components/app/clients/look";
import type { MenuAction } from "@/components/app/clients/menu";
import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { FormError, useRun } from "@/components/app/form";
import { FOCUS, TRACE } from "@/components/app/glass";
import { X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { clientPath } from "@/lib/app/clients";
import { calendarDate, moment, usd } from "@/lib/app/finance";
import { activityWords, BASIS, COLLECT, dayWords, ISSUE, many, NOTICE_STATE, PLAN_SECTIONS, price, STATE, type PlanSection } from "@/lib/app/recurring";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { BillSheet } from "./bill";
import { ChangePlan, type Asked } from "./change";
import { ClientPage } from "./client-page";
import { textLink, type Access } from "./frame";
import { Included } from "./included";
import { useAddress } from "./plans";

export type Plan = FunctionReturnType<typeof api.recurring.plan>;

const clockWords = (minute: number) => new Date(Date.UTC(2000, 0, 1, Math.floor(minute / 60), minute % 60)).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
const hours = (minutes: number) => (minutes < 60 ? `${minutes} min` : `${Math.round(minutes / 6) / 10} h`);

export function PlanPanel({ planRef, access, onClose }: { planRef: string; access: Access; onClose?: () => void }) {
  const { companyId } = useCompany();
  const { params, set } = useAddress();
  const plan = useQuery(api.recurring.plan, { companyId, ref: planRef });
  const wanted = params.get("part") as PlanSection | null;
  const parts = PLAN_SECTIONS.filter((part) => part.id !== "billing" || access.can.money);
  const part = parts.some((one) => one.id === wanted) ? wanted! : "overview";
  const [asked, setAsked] = useState<Asked | null>(null);
  if (!plan)
    return (
      <Box className="grid gap-3">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-64 rounded-2xl" />
      </Box>
    );
  const runs = plan.state === "running" || plan.state === "pending";
  const mayChange = plan.can.change && !plan.held && plan.state !== "ended";
  const full = plan.source === "sales" ? `/app/agents/sales/plans/${plan.planId}` : clientPath(plan.customerId, "services");
  const actions: MenuAction[] = [
    ...(mayChange && !plan.onRequest
      ? [
          ...(plan.next ? [{ label: "Skip the next visit", onSelect: () => setAsked({ kind: "skip", jobId: plan.next!.jobId }) }] : []),
          { label: "Change the schedule", onSelect: () => setAsked({ kind: "series" }) },
          ...(plan.source === "service" && access.can.settings ? [{ label: "Change the price", onSelect: () => setAsked({ kind: "price" }) }] : []),
        ]
      : []),
    ...(mayChange ? [{ label: "End the plan", onSelect: () => setAsked({ kind: "end" }), danger: true }] : []),
    { label: "Open the full record", href: full },
    { label: "Open the client", href: clientPath(plan.customerId) },
  ];
  return (
    <Box className="grid gap-4" label={`${plan.client}'s plan`}>
      <header className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <H2>{plan.client}</H2>
          <Small className="truncate">{plan.address ? `${plan.address.label ?? plan.address.line1}, ${plan.address.city}` : "No address"}</Small>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <StatusPill tone={STATE[plan.state].tone} label={plan.held ? "Brought in, not started" : STATE[plan.state].label} />
            {plan.waiting.length ? <StatusPill tone="attention" label="New price waits for a yes" /> : null}
          </div>
        </div>
        <MoreMenu label="More for this plan" actions={actions} />
        {onClose ? (
          <button type="button" onClick={onClose} aria-label="Close" className={cn("grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-brand-500/[.07] hover:text-strong", FOCUS)}>
            <X aria-hidden className="size-4.5" />
          </button>
        ) : null}
      </header>
      {plan.issues.length ? (
        <ul className={cn("grid gap-2 rounded-2xl p-3.5", TRACE)} aria-label="What needs you">
          {plan.issues.map((issue) => (
            <li key={issue.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 flex-1 text-sm font-medium text-strong">{ISSUE[issue.code].say(issue.facts)}</span>
              {issue.code === "no_cleaner" || issue.code === "visit_overdue" ? <OpenVisit jobId={issue.jobId} label={ISSUE[issue.code].act} /> : ISSUE[issue.code].section !== part ? (
                <button type="button" onClick={() => set({ part: ISSUE[issue.code].section === "overview" ? null : ISSUE[issue.code].section })} className={cn("min-h-8 text-sm pointer-coarse:min-h-11", textLink)}>
                  {ISSUE[issue.code].act}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {mayChange && !plan.onRequest ? (
        <div className="flex flex-wrap gap-2">
          {runs && !plan.pause ? (
            <Button variant="outline" size="sm" className="pointer-coarse:h-11" onClick={() => setAsked({ kind: "pause" })}>
              Pause
            </Button>
          ) : null}
          {plan.pause || plan.state === "paused" ? (
            <Button variant="primary" size="sm" className="pointer-coarse:h-11" onClick={() => setAsked({ kind: "resume" })}>
              {plan.state === "paused" ? "Start it again" : "Take off the pause"}
            </Button>
          ) : null}
          {plan.next ? (
            <Button variant="outline" size="sm" className="pointer-coarse:h-11" onClick={() => setAsked({ kind: "move", jobId: plan.next!.jobId })}>
              Move the next visit
            </Button>
          ) : null}
        </div>
      ) : null}
      <Pills label="About this plan" at={part} onPick={(next) => set({ part: next === "overview" ? null : next })} items={parts.map((one) => ({ id: one.id, label: one.label }))} />
      <div role="tabpanel" aria-label={parts.find((one) => one.id === part)!.label}>
        {part === "overview" ? <Agreed plan={plan} access={access} /> : part === "visits" ? <Visits plan={plan} onAsk={setAsked} mayChange={mayChange} /> : part === "billing" ? <Billing plan={plan} access={access} /> : <Activity plan={plan} />}
      </div>
      <ChangePlan plan={plan} asked={asked} onClose={() => setAsked(null)} />
    </Box>
  );
}

function OpenVisit({ jobId, label }: { jobId: string | null; label: string }) {
  const open = useDetail();
  return jobId ? (
    <button type="button" onClick={() => open({ kind: "job", id: jobId as Id<"jobs"> })} className={cn("min-h-8 text-sm pointer-coarse:min-h-11", textLink)}>
      {label}
    </button>
  ) : null;
}

const Line = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 py-2.5">
    <dt className="text-sm text-muted-foreground">{label}</dt>
    <dd className="text-sm font-medium text-strong">{children}</dd>
  </div>
);

function Agreed({ plan, access }: { plan: Plan; access: Access }) {
  return (
    <div className="grid gap-4">
      <dl className={DIVIDE}>
        <Line label="Service">{plan.service}</Line>
        <Line label="Price">
          {price(plan.cents, plan.unit)}
          <span className="block font-normal text-muted-foreground">{BASIS[plan.basis]}</span>
        </Line>
        <Line label="How often">{plan.frequency}</Line>
        {plan.onRequest ? null : (
          <Line label="Time">
            {clockWords(plan.startMinute)}
            <span className="font-normal text-muted-foreground">
              , {hours(plan.durationMinutes)}, {many(plan.crew, "cleaner")}
              {plan.arrivalWindowMinutes ? `, arriving within ${hours(plan.arrivalWindowMinutes)}` : ""}
            </span>
          </Line>
        )}
        <Line label="Next visit">
          {plan.next ? (
            <span className="flex items-center justify-between gap-2">
              <span className="tabular-nums">{moment(plan.next.at, plan.timezone, true)}</span>
              <span className="font-normal text-muted-foreground">{plan.next.cleaners.length ? plan.next.cleaners.join(", ") : "Nobody yet"}</span>
            </span>
          ) : plan.pause ? (
            plan.pause.until ? `Back ${dayWords(plan.pause.until)}` : "Paused until you start it again"
          ) : (
            "Nothing booked"
          )}
        </Line>
        {plan.lastAt ? <Line label="Last visit">{moment(plan.lastAt, plan.timezone)}</Line> : null}
        <Line label="Runs">
          From {calendarDate(plan.startsOn)}
          {plan.lastDay ? ` to ${calendarDate(plan.lastDay)}` : ""}
        </Line>
        {plan.pause && plan.state !== "ended" ? (
          <Line label="Paused">
            From {calendarDate(plan.pause.from)}
            {plan.pause.until ? `, back ${calendarDate(plan.pause.until)}` : " until you start it again"}
          </Line>
        ) : null}
        {plan.preferred.length ? <Line label="Usually">{plan.preferred.join(", ")}</Line> : null}
        {plan.contract ? <Line label="Contract">{plan.contract.title}</Line> : null}
        <Line label="Agreement">
          {plan.agreement ? (
            <Link href={`/app/agreements/${plan.agreement.id}`} className={textLink}>
              {plan.agreement.title}
            </Link>
          ) : (
            <span className="font-normal text-muted-foreground">None linked</span>
          )}
        </Line>
        {plan.scopeNote ? <Line label="Crew note">{plan.scopeNote}</Line> : null}
      </dl>
      {plan.source === "service" ? <Included planId={plan.planId as Id<"servicePlans">} access={access} /> : null}
      <ClientPage planRef={plan.ref} mayManage={plan.can.manage} ended={plan.state === "ended"} />
      {plan.others.length ? <Small>This client also has {plan.others.map((one) => `${one.service} at ${one.address}`).join("; ")}.</Small> : null}
    </div>
  );
}

const VISIT: Record<string, { label: string; tone: "done" | "neutral" | "info" | "attention" }> = {
  booked: { label: "Booked", tone: "done" },
  in_progress: { label: "Under way", tone: "info" },
  completed: { label: "Done", tone: "done" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  skipped: { label: "Skipped", tone: "neutral" },
  paused: { label: "In the pause", tone: "neutral" },
  undecided: { label: "Day to agree", tone: "attention" },
  expected: { label: "Expected", tone: "neutral" },
};

function Visits({ plan, onAsk, mayChange }: { plan: Plan; onAsk: (asked: Asked) => void; mayChange: boolean }) {
  const { companyId } = useCompany();
  const open = useDetail();
  const data = useQuery(api.recurring.planVisits, { companyId, ref: plan.ref });
  const [past, setPast] = useState(false);
  if (!data) return <Skeleton className="h-64 rounded-2xl" />;
  const rows = past ? data.behind : data.ahead;
  return (
    <div className="grid gap-3">
      <Pills label="Which visits" at={past ? "past" : "ahead"} onPick={(next) => setPast(next === "past")} items={[{ id: "ahead", label: "Coming up" }, { id: "past", label: "Before" }]} />
      {rows.length === 0 ? <Small>{past ? "No visits yet." : "Nothing is booked or expected."}</Small> : null}
      <ul className={DIVIDE}>
        {rows.map((visit) => {
          const look = VISIT[visit.status]!;
          const words = (
            <>
              <span className="min-w-0 flex-1">
                <span className={cn("block text-sm font-semibold tabular-nums", visit.status === "expected" ? "text-muted-foreground" : "text-strong")}>{visit.jobId ? moment(visit.startsAt, data.timezone, true) : dayWords(visit.day)}</span>
                <span className="block text-sm text-muted-foreground">
                  {visit.status === "expected" ? "Not booked yet" : visit.moved && visit.day !== visit.seriesDay ? `Moved from ${dayWords(visit.seriesDay)}` : (visit.words ?? (visit.crew.length ? visit.crew.join(", ") : visit.asked ? "Waiting for an answer" : visit.status === "booked" ? "Nobody yet" : ""))}
                </span>
              </span>
              {visit.status === "booked" ? <CrewFaces names={visit.crew} open={Math.max(0, visit.required - visit.accepted)} /> : <StatusPill tone={look.tone} label={look.label} />}
            </>
          );
          return (
            <li key={visit.key} className="flex items-center gap-2 py-2">
              {visit.jobId ? (
                <button type="button" onClick={() => open({ kind: "job", id: visit.jobId! })} className={cn("flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg text-left hover:bg-brand-500/[.045]", FOCUS)}>
                  {words}
                </button>
              ) : (
                <div className="flex min-h-11 min-w-0 flex-1 items-center gap-3">{words}</div>
              )}
              {mayChange && visit.status === "booked" ? <MoreMenu label={`More for ${dayWords(visit.day)}`} actions={[{ label: "Move this visit", onSelect: () => onAsk({ kind: "move", jobId: visit.jobId! }) }, { label: "Skip this visit", onSelect: () => onAsk({ kind: "skip", jobId: visit.jobId! }) }, { label: "Change this and the ones after", onSelect: () => onAsk({ kind: "series", from: visit.seriesDay }) }]} /> : null}
            </li>
          );
        })}
      </ul>
      {!past && data.bookedThrough ? <Small>Booked through {dayWords(data.bookedThrough)}. The days after that are only expected.</Small> : null}
    </div>
  );
}

function Billing({ plan, access }: { plan: Plan; access: Access }) {
  const { companyId, timezone } = useCompany();
  const data = useQuery(api.recurringMoney.forPlan, { companyId, ref: plan.ref });
  const stop = useMutation(api.recurringMoney.stopCard);
  const { busy, error, run } = useRun();
  const [bill, setBill] = useState<Id<"invoices"> | null>(null);
  const [sure, setSure] = useState(false);
  if (!data) return <Skeleton className="h-64 rounded-2xl" />;
  return (
    <div className="grid gap-4">
      <dl className={DIVIDE}>
        <Line label="Billed">
          {BASIS[data.basis]}
          <span className="block font-normal text-muted-foreground">{COLLECT[data.collect].words}</span>
        </Line>
        {data.billsOn ? (
          <Line label="Next bill">
            {calendarDate(data.billsOn)}, {usd(data.cents ?? 0)}
          </Line>
        ) : null}
        {data.permission ? (
          <Line label="Card">
            {data.permission.status === "active" ? `${data.permission.method}, up to ${usd(data.permission.maxCents)} each time` : data.permission.status === "stopped" ? "Permission taken back" : "No card was saved"}
            {data.permission.status === "active" && access.can.settings ? (
              <span className="mt-1 flex flex-wrap gap-2">
                {sure ? (
                  <>
                    <Button size="sm" variant="destructive-outline" loading={busy} onClick={() => void run(async () => (await stop({ companyId, ref: plan.ref }), setSure(false)))}>
                      Stop charging it
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setSure(false)}>
                      Keep it
                    </Button>
                  </>
                ) : (
                  <button type="button" onClick={() => setSure(true)} className={cn("min-h-8 pointer-coarse:min-h-11", textLink)}>
                    Stop automatic charges
                  </button>
                )}
              </span>
            ) : null}
          </Line>
        ) : null}
        <Line label="Received so far">
          {usd(data.life.netCents)}
          {data.life.refundedCents ? <span className="font-normal text-muted-foreground">, after {usd(data.life.refundedCents)} given back</span> : null}
          {data.life.partial ? <span className="block font-normal text-muted-foreground">From the latest 60 bills</span> : null}
        </Line>
        {data.prices.map((row) => (
          <Line key={row.from} label={`From ${calendarDate(row.from, false)}`}>
            {price(row.monthCents ?? row.visitCents, row.monthCents ? "month" : "visit")}
            <span className="block font-normal text-muted-foreground">{row.agreed}</span>
          </Line>
        ))}
      </dl>
      <FormError message={error} />
      {data.agreed ? (
        <details className="text-sm">
          <summary className={cn("w-fit cursor-pointer", textLink)}>What the client agreed to</summary>
          <p className="mt-2 leading-relaxed text-muted-foreground">{data.agreed}</p>
        </details>
      ) : null}
      <div>
        <h3 className="text-sm font-semibold text-strong">Bills</h3>
        {data.invoices.length === 0 ? <Small>None yet.</Small> : null}
        <ul className={DIVIDE}>
          {data.invoices.map((invoice) => (
            <li key={invoice.id}>
              <button type="button" onClick={() => setBill(invoice.id)} className={cn("flex min-h-12 w-full items-center gap-3 rounded-lg py-2 text-left hover:bg-brand-500/[.045]", FOCUS)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-strong">{invoice.what}</span>
                  <span className="block text-sm text-muted-foreground">
                    {invoice.number ?? "Draft"} · {moment(invoice.issuedAt ?? invoice.createdAt, timezone)}
                  </span>
                </span>
                <span className="text-right">
                  <span className="block text-sm font-semibold text-strong tabular-nums">{usd(invoice.totalCents)}</span>
                  <span className={cn("block text-sm", invoice.state === "overdue" ? "text-destructive-foreground" : "text-muted-foreground")}>{invoice.words}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <BillSheet invoiceId={bill} onClose={() => setBill(null)} />
    </div>
  );
}

const RULES: Record<string, string> = { plan_changed: "A message about the change" };

function Activity({ plan }: { plan: Plan }) {
  const { companyId, timezone } = useCompany();
  const data = useQuery(api.recurring.planActivity, { companyId, ref: plan.ref });
  if (!data) return <Skeleton className="h-64 rounded-2xl" />;
  const rows = [
    ...data.events.map((event) => ({ key: event.id as string, at: event.at, text: `${event.who} ${activityWords(event.type, event.facts).what}`, more: activityWords(event.type, event.facts).more })),
    ...data.notices.map((notice) => ({ key: notice.id as string, at: notice.at, text: `${RULES[notice.rule] ?? "A message"} to the client: ${NOTICE_STATE[notice.state] ?? notice.state.replaceAll("_", " ")}`, more: notice.why })),
  ].sort((a, b) => b.at - a.at);
  if (!rows.length) return <Small>Nothing has changed since it began.</Small>;
  return (
    <ol className={DIVIDE} aria-label="History, newest first">
      {rows.map((row) => (
        <li key={row.key} className="py-2.5">
          <p className="text-sm font-medium text-strong">{row.text}</p>
          <p className="text-sm text-muted-foreground">
            {moment(row.at, timezone, true)}
            {row.more ? ` · ${row.more}` : ""}
          </p>
        </li>
      ))}
    </ol>
  );
}
