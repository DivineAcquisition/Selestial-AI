"use client";

import { useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";

import { DeskCard } from "@/components/app/approvals/desk";
import { BulkBar } from "@/components/app/approvals/bulk-bar";
import { DecisionResults } from "@/components/app/approvals/decision-result";
import { ReviewAllDialog } from "@/components/app/approvals/review-all-dialog";
import { EarnedOffers } from "@/components/app/approvals/earned-offers";
import { StandingRules } from "@/components/app/approvals/standing-rules";
import { canManage, useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { LiveGroup, LiveRow, useArrivals } from "@/components/motion/live";
import { DecisionCard, NoDecisions } from "@/components/app/overview/decision-card";
import { useApprove } from "@/components/app/screens/overview";
import { PageHeader } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { until } from "@/lib/app/format";
import { focusRing, trayGroup, trayItem } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Decision } from "../../../../convex/overview";

type Urgency = "all" | "late" | "soon";

const URGENCY: { id: Urgency; label: string }[] = [
  { id: "all", label: "Any deadline" },
  { id: "late", label: "Overdue" },
  { id: "soon", label: "Due within 4 hours" },
];

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cn(trayItem(on), focusRing)}>
      {children}
    </button>
  );
}

/** Approvals: the one queue of decisions from every department, soonest deadline first. Notices do not appear here. */
export function DecisionsScreen({ department }: { department?: string }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const open = useDetail();
  const all = useQuery(api.overview.decisions, now ? { companyId, asOf: now } : "skip");
  const { approve, skip, approving, error, results, dismiss } = useApprove();
  const [pickedDepartment, setPickedDepartment] = useState<string | null>(null);
  const [urgency, setUrgency] = useState<Urgency>("all");
  const shownDepartment = department ?? pickedDepartment;
  const matches = (decision: Decision) => {
    if (shownDepartment && decision.department !== shownDepartment) return false;
    if (urgency === "all" || !now) return true;
    const due = until(decision.deadline, now);
    return urgency === "late" ? due.late : due.soon;
  };
  const decisions = all?.filter(matches);
  const departments = all ? [...new Set(all.map((decision) => decision.department))].sort() : [];
  const filtering = pickedDepartment !== null || urgency !== "all";
  const full = !department;

  // Selection and the keyboard are the full page's: the queue embedded in a department stays simple.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [skipRequest, setSkipRequest] = useState<{ id: string; n: number } | null>(null);
  const shownIds = (decisions ?? []).map((decision) => decision.ref.id as string);
  // Arrivals are read from the whole queue, so changing a filter never looks like news; a new filter also
  // starts a fresh group, so rows it hides do not play a "decided" exit.
  const arrivedIds = useArrivals((all ?? []).map((decision) => decision.ref.id as string));
  const selected = (decisions ?? []).filter((decision) => decision.ref.kind === "approval" && selectedIds.has(decision.ref.id));
  const focused = focusedId && shownIds.includes(focusedId) ? focusedId : null;
  const toggle = (id: string, on: boolean) =>
    setSelectedIds((before) => {
      const next = new Set(before);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const keys = useRef<(event: KeyboardEvent) => void>(() => {});
  const onKey = (event: KeyboardEvent) => {
    if (!full || !decisions || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, form, [contenteditable=true], [role=dialog]")) return;
    const index = focused ? shownIds.indexOf(focused) : -1;
    const at = index >= 0 ? decisions[index] : null;
    const move = (to: number) => {
      const id = shownIds[Math.max(0, Math.min(shownIds.length - 1, to))];
      if (!id) return;
      setFocusedId(id);
      document.querySelector(`[data-decision="${id}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    };
    if (event.key === "j") move(index + 1);
    else if (event.key === "k") move(index < 0 ? 0 : index - 1);
    else if (event.key === "x" && at?.ref.kind === "approval") toggle(at.ref.id, !selectedIds.has(at.ref.id));
    else if (event.key === "s" && at?.ref.kind === "approval") setSkipRequest((before) => ({ id: at.ref.id, n: (before?.n ?? 0) + 1 }));
    else if (event.key === "o" && at) open(at.ref);
    else if (event.key === "Escape" && selectedIds.size > 0) setSelectedIds(new Set());
    else return;
    event.preventDefault();
  };
  useEffect(() => {
    keys.current = onKey;
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const list =
    decisions === undefined ? (
      <Skeleton className="h-48 rounded-2xl" />
    ) : decisions.length === 0 ? (
      filtering ? (
        <div className="rounded-2xl border border-dashed border-border bg-card px-5 py-8 text-center">
          <p className="text-sm font-medium text-strong">Nothing matches these filters.</p>
          <button type="button" className="mt-1 text-xs font-medium text-brand-300 underline-offset-4 hover:underline" onClick={() => {
              setPickedDepartment(null);
              setUrgency("all");
            }}
          >
            Show every decision
          </button>
        </div>
      ) : (
        <NoDecisions />
      )
    ) : (
      // Soonest first, in the order j and k move through them: a desk on the full page, one column inside a department.
      <div className={full ? "grid items-stretch gap-x-6 gap-y-10 md:grid-cols-2 xl:grid-cols-3" : "grid max-w-3xl gap-3"} data-desk={full || undefined}>
        <LiveGroup key={`${pickedDepartment ?? ""}|${urgency}`} initial={false} mode="popLayout">
        {decisions.map((decision, index) => {
          const shared = { decision, now, timezone, busy: approving.has(decision.ref.id), error: error?.id === decision.ref.id ? error.message : null, onApprove: (item: Decision) => void approve(item), onSkip: skip, onOpen: open };
          return (
            <LiveRow as="div" key={decision.ref.id} arrived={arrivedIds.has(decision.ref.id)} className="min-w-0">
              {full ? (
                <DeskCard {...shared} index={index} selected={selectedIds.has(decision.ref.id)} onSelect={(on) => toggle(decision.ref.id, on)} focused={focused === decision.ref.id} skipRequest={skipRequest?.id === decision.ref.id ? skipRequest.n : 0} />
              ) : (
                <DecisionCard {...shared} />
              )}
            </LiveRow>
          );
        })}
        </LiveGroup>
      </div>
    );
  const outcome = <DecisionResults results={results} shown={new Set(shownIds)} onDismiss={dismiss} />;
  if (department)
    return (
      <>
        {outcome}
        {list}
      </>
    );
  return (
    <>
      <PageHeader title="Approvals" lead="The soonest is first. Hold the button to say yes; a tap does nothing." />
      {all && (all.length >= FILTERS_FROM || filtering) ? (
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2" aria-label="Filter approvals">
          {departments.length > 1 ? (
            <div role="group" aria-label="Department" className={trayGroup}>
              <Chip on={pickedDepartment === null} onClick={() => setPickedDepartment(null)}>
                Every department
              </Chip>
              {departments.map((name) => (
                <Chip key={name} on={pickedDepartment === name} onClick={() => setPickedDepartment(pickedDepartment === name ? null : name)}>
                  {name}<span className="ms-1.5 font-normal tabular-nums text-muted-foreground">{all.filter((decision) => decision.department === name).length}</span>
                </Chip>
              ))}
            </div>
          ) : null}
          <div role="group" aria-label="Deadline" className={trayGroup}>
            {URGENCY.map((option) => (
              <Chip key={option.id} on={urgency === option.id} onClick={() => setUrgency(option.id)}>
                {option.label}
              </Chip>
            ))}
          </div>
        </div>
      ) : null}
      <EarnedOffers />
      <ReviewAll
        loaded={all?.length ?? 0}
        onReviewGroup={(group) => {
          setPickedDepartment(group.department);
          setUrgency("all");
        }}
      />
      <BulkBar selected={selected} onClear={() => setSelectedIds(new Set())} />
      <div className="max-w-3xl">{outcome}</div>
      {list}
      {decisions && decisions.length > 0 ? (
        <p className="mt-4 hidden text-xs text-muted-foreground sm:block">
          Keyboard: <Key>j</Key> <Key>k</Key> move between cards, <Key>x</Key> select, <Key>s</Key> skip, <Key>o</Key> open details, <Key>Esc</Key> clear the selection. Approving always takes a held press.
        </p>
      ) : null}
      <StandingRules />
    </>
  );
}

/** A desk with fewer than this on it needs no filters. */
const FILTERS_FROM = 5;

/** Above this many, the page offers the grouped review rather than card by card. */
const BUSY_QUEUE = 25;

/** The way into the grouped review: a banner when the queue is long or longer than the page shows, otherwise a quiet button. */
function ReviewAll({ loaded, onReviewGroup }: { loaded: number; onReviewGroup: (group: { department: string }) => void }) {
  const { companyId, role } = useCompany();
  const [asOf] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const approvals = useQuery(api.approvals.queueSummary, canManage(role) ? { companyId, asOf } : "skip");
  const handoffs = useQuery(api.tasks.handoffSummary, { companyId, asOf });
  const total = (approvals?.total ?? 0) + (handoffs?.total ?? 0);
  if (!handoffs || total === 0) return null;
  const overdue = (approvals?.overdue ?? 0) + handoffs.overdue;
  const groupCount = (approvals?.groups.length ?? 0) + handoffs.groups.length;
  const busy = total >= BUSY_QUEUE || total > loaded;
  const dialog = (
    <ReviewAllDialog
      open={open}
      onOpenChange={setOpen}
      onReviewGroup={(group) => {
        setOpen(false);
        onReviewGroup(group);
      }}
    />
  );
  if (!busy) {
    return (
      <div className="mb-3 flex justify-end">
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          Review all in groups
        </Button>
        {dialog}
      </div>
    );
  }
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-500/40 bg-brand-500/[0.05] px-4 py-3">
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-strong">
          {total.toLocaleString("en-US")} waiting on you{overdue > 0 ? `, ${overdue} past their deadline` : ""}.
        </span>
        <span className="block text-xs text-muted-foreground">
          {total > loaded ? `Showing the first ${loaded} below. ` : ""}Review them in {groupCount} {groupCount === 1 ? "group" : "groups"} and decide or close a whole group at once.
        </span>
      </span>
      <Button variant="primary" size="sm" onClick={() => setOpen(true)}>
        Review all
      </Button>
      {dialog}
    </div>
  );
}

function Key({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded border border-border bg-muted px-1 py-0.5 font-mono text-2xs text-strong">{children}</kbd>;
}
