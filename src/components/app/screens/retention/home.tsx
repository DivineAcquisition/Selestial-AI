"use client";

/**
 * Retention's home: who to look after, in one list with small pills to narrow it. A row is a case waiting on a person, a
 * commitment past its deadline, or something the records show that nobody has picked up. Everything else the agent holds is a
 * small link under the list, saying what is behind it; four of them open in place. (docs/retention/02-pages.md)
 */
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { BarChart3, CalendarIcon, CheckCircle2, HistoryIcon, Hourglass, Link2, Mail } from "@/components/icons";
import { money } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import { CaseRow, ClientRow, NoneYet, Part, Pills, Rows, SignalRow, SmallHeadline, SmallLinks, type Filter } from "./rows";
import { NotConnected, plural, RETENTION_PATH, type CaseCard, type Measure, type Overview, type Signal } from "./shared";

type Way = "fix" | "schedule" | "renew" | "back";
const WAY: Record<Way, string> = { fix: "Put right", schedule: "Keep on schedule", renew: "Renew", back: "Ask back" };
const CASE_WAY: Record<CaseCard["kind"], Way> = { recovery: "fix", follow_through: "fix", continuity: "schedule", renewal: "renew", reactivation: "back" };
const SIGNAL_WAY: Record<Signal["kind"], Way> = {
  repeat_complaint: "fix",
  commitment_overdue: "fix",
  company_cancellation: "fix",
  readiness_at_risk: "fix",
  repeated_reschedule: "schedule",
  plan_missing_visit: "schedule",
  paid_without_service: "schedule",
  service_paused_billing_open: "schedule",
  cancel_request: "schedule",
  reduce_request: "schedule",
  invoice_dispute: "schedule",
  renewal_approaching: "renew",
  decision_maker_changed: "renew",
};

type Item = { key: string; way: Way; customer: string } & ({ card: CaseCard } | { signal: Signal });

/** Everything that waits on a person, once each: cases first in the server's order, then late ones still being worked, then the records. */
export function lookAfter(overview: Pick<Overview, "needsOwner" | "overdue">, signals: readonly Signal[]): Item[] {
  const cards = [...overview.needsOwner, ...overview.overdue.filter((late) => !overview.needsOwner.some((card) => card.caseId === late.caseId))];
  return [
    ...cards.map((card) => ({ key: card.caseId as string, way: CASE_WAY[card.kind], customer: card.customer, card })),
    ...signals.filter((signal) => signal.status === "open").map((signal) => ({ key: signal.signalId as string, way: SIGNAL_WAY[signal.kind], customer: signal.customer, signal })),
  ];
}

export const figureOf = (measure: Measure) =>
  measure.empty !== null && measure.numerator === null && measure.value === null
    ? null
    : measure.unit === "ratio"
      ? `${measure.numerator} of ${measure.denominator}`
      : measure.unit === "days"
        ? `${measure.value} ${measure.value === 1 ? "day" : "days"}`
        : measure.unit === "cents"
          ? money(measure.value ?? 0)
          : String(measure.value);

/** A count with what it is out of; what it means and leaves out is one press away. */
function MeasureRow({ measure }: { measure: Measure }) {
  const figure = figureOf(measure);
  return (
    <li>
      <details className="group">
        <summary className="flex min-h-10 cursor-pointer list-none items-center gap-3 px-3.5 py-2 text-sm hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1 text-strong">{measure.label}</span>
          <span className={cn("shrink-0 tabular-nums", figure ? "font-semibold text-strong" : "text-[13px] text-muted-foreground")}>{figure ?? "No figure yet"}</span>
        </summary>
        <div className="grid gap-1.5 px-3.5 pb-3 text-[13px] leading-snug text-muted-foreground">
          <p>{figure ? measure.meaning : measure.empty}</p>
          {measure.breakdown.length ? (
            <ul className="grid max-w-md gap-0.5">
              {measure.breakdown.map((row) => (
                <li key={row.label} className="flex justify-between gap-3">
                  <span>{row.label}</span>
                  <span className="font-medium text-strong tabular-nums">{measure.unit === "cents" ? money(row.count) : row.count}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <p>
            {measure.period}
            {measure.unit === "days" && measure.denominator ? `, across ${plural(measure.denominator, "case")}` : ""}
          </p>
        </div>
      </details>
    </li>
  );
}

type Open = "first" | "ended" | "numbers" | "setup";

export function RetentionHome({ overview, now, actions, onOpen, heading, children }: { overview: Overview; now: number; actions?: ReactNode; onOpen: (id: string) => void; /** h2 under another page's title. */ heading?: "h1" | "h2"; /** The chat, or requests to start one with: under the list. */ children?: ReactNode }) {
  const { companyId, timezone } = useCompany();
  const [way, setWay] = useState<Way | "all">("all");
  const [part, setPart] = useState<Open | null>(null);
  const signals = useStableQuery(api.retentionAgent.signals, now ? { companyId, asOf: now } : "skip");
  const plans = useStableQuery(api.retentionAgent.continuity, now ? { companyId, asOf: now } : "skip");
  const former = useStableQuery(api.retentionAgent.reengagement, now ? { companyId, asOf: now } : "skip");
  const report = useStableQuery(api.retentionAgent.outcomes, now && part === "numbers" ? { companyId, asOf: now } : "skip");

  const { counts } = overview;
  const items = lookAfter(overview, signals ?? []);
  const ways = (Object.keys(WAY) as Way[]).map((id) => ({ id, label: WAY[id], count: items.filter((item) => item.way === id).length })).filter((row) => row.count > 0);
  // A pill whose last row was dealt with is gone; the list goes back to everyone.
  const chosen = ways.some((row) => row.id === way) ? way : "all";
  const shown = chosen === "all" ? items : items.filter((item) => item.way === chosen);
  const pills: Filter<Way | "all">[] = [{ id: "all", label: "Everyone", count: items.length }, ...ways];
  const more = counts.needsOwner > overview.needsOwner.length || counts.overdue > overview.overdue.length;
  const clients = new Set(items.map((item) => item.customer)).size;
  const first = overview.working.filter((card) => card.kind === "follow_through");
  const gaps = overview.readiness.filter((row) => !row.ok);
  const eligible = former?.candidates.filter((candidate) => candidate.eligible).length;
  const fixes = counts.recovering ?? overview.working.filter((card) => card.kind === "recovery").length;
  const link = (id: Open) => ({ onPress: () => setPart((current) => (current === id ? null : id)), expanded: part === id });
  const row = { now, timezone, onOpen };
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <SmallHeadline heading={heading} over={overview.paused ? "Retention. Paused" : "Retention"} title={items.length === 0 ? "Nobody is waiting on you." : more ? "Clients to look after." : `${plural(clients, "client")} to look after.`} actions={actions} />
      {overview.paused ? <p className="rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3.5 py-2.5 text-sm text-strong">Retention is paused. It reads nothing and sends nothing; completed visits and customer texts wait until you resume it.</p> : null}
      {ways.length > 1 ? <Pills label="Show" options={pills} value={chosen} onChange={setWay} /> : null}
      {items.length ? (
        <Rows label="Who to look after">
          {shown.map((item, index) => ("card" in item ? <CaseRow key={item.key} card={item.card} lead={index === 0} {...row} /> : <SignalRow key={item.key} signal={item.signal} {...row} />))}
        </Rows>
      ) : (
        <NoneYet
          title={counts.open > 0 ? `${plural(counts.open, "case")} under way, none waiting on you` : "No case is open"}
          detail={counts.open > 0 ? "Retention is waiting on customers, Dispatch or a deadline." : "Retention starts when a first service is completed, a customer reports a problem, or the records disagree. It does not mean every customer is satisfied."}
        />
      )}
      {more ? (
        <Link href={`${RETENTION_PATH}/needs-attention`} className="justify-self-start rounded text-sm font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
          See all that need attention
        </Link>
      ) : null}
      {children}
      <SmallLinks
        label="More from Retention"
        links={[
          { icon: HistoryIcon, label: "Recovery", note: fixes ? `${fixes} under way` : null, href: `${RETENTION_PATH}/recovery` },
          { icon: Hourglass, label: "First visits", note: `${counts.firstVisits ?? first.length} asked`, ...link("first") },
          { icon: CalendarIcon, label: "Plans and renewals", note: plans ? String(plans.plans.length + plans.renewals.length) : null, href: `${RETENTION_PATH}/continuity-renewals` },
          { icon: Mail, label: "Ask back", note: eligible === undefined ? null : String(eligible), href: `${RETENTION_PATH}/re-engagement` },
          { icon: CheckCircle2, label: "How cases ended", note: String(overview.outcomes.length), ...link("ended") },
          { icon: BarChart3, label: "The numbers", ...link("numbers") },
          { icon: Link2, label: "Set up", note: gaps.length ? `${gaps.length} to look at` : null, flag: gaps.length > 0, ...link("setup") },
        ]}
      />
      {part === "first" ? (
        <Part title="First visits" note="After a client's first visit, Retention asks once how it went.">
          {first.length ? (
            <Rows>
              {first.map((card) => (
                <CaseRow key={card.caseId} card={card} {...row} />
              ))}
            </Rows>
          ) : (
            <NoneYet title="Nobody is being asked right now" detail="A client appears here after their first completed visit." />
          )}
        </Part>
      ) : null}
      {part === "ended" ? (
        <Part title="How cases ended, the last 30 days" note="Each keeps what actually happened. No answer is never counted as satisfied.">
          {overview.outcomes.length ? (
            <Rows>
              {overview.outcomes.map((card) => (
                <ClientRow key={card.caseId} name={card.customer} segment={card.segment} line={card.outcome?.words} meta={card.outcome?.verified ? "Verified" : "Not verified"} href={`${RETENTION_PATH}/recovery?case=${card.caseId}`} onOpen={() => onOpen(card.caseId)} openLabel={`${card.title}: open the case`} />
              ))}
            </Rows>
          ) : (
            <NoneYet title="No case closed in the last 30 days" detail="A case closes with what actually happened: confirmed, not answered, cancelled, or unknown." />
          )}
        </Part>
      ) : null}
      {part === "numbers" ? (
        <Part title="What the records show" note="Recurring retention, repeat purchases and returning customers are measured separately and never added together. Nothing here is a forecast, and no figure claims a customer stayed because of an intervention.">
          {report ? (
            <Rows>
              {report.measures.map((measure) => (
                <MeasureRow key={measure.key} measure={measure} />
              ))}
            </Rows>
          ) : (
            <p aria-busy="true" className="h-40 rounded-xl bg-muted" aria-label="Loading the numbers" />
          )}
        </Part>
      ) : null}
      {part === "setup" ? (
        <Part
          title="What Retention needs, and what it cannot see"
          note={
            <>
              What Retention may do without asking is set per action in{" "}
              <Link href={`${RETENTION_PATH}/playbook`} className="font-medium text-brand-300 underline-offset-4 hover:underline">
                its Playbook
              </Link>
              .
            </>
          }
        >
          <Rows>
            {overview.readiness.map((need) => (
              <li key={need.key} className="flex items-start gap-3 px-3.5 py-2 text-sm">
                <span className="w-32 shrink-0 font-medium text-strong">{need.label}</span>
                <span className="min-w-0 flex-1 text-[13px] leading-snug text-muted-foreground">{need.detail}</span>
                <span className={cn("shrink-0 text-xs font-semibold", need.ok ? "text-success-foreground" : "text-warning-foreground")}>{need.ok ? "Ready" : "To look at"}</span>
              </li>
            ))}
          </Rows>
          <NotConnected items={overview.missing} />
        </Part>
      ) : null}
    </div>
  );
}
