"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { EmptyState } from "@/components/app/agentic/empty";
import { AddMenu, ListSearch, ListToolbar, NoMatches, useListSearch, ViewTabs } from "@/components/app/agentic/list-toolbar";
import { RecordSplit, useOpenRecord } from "@/components/app/agentic/record-split";
import { useCompany } from "@/components/app/company";
import { OpportunityRecord } from "@/components/app/screens/sales-agent/drawer";
import { ImportProspectsDialog } from "@/components/app/screens/sales-agent/import-prospects";
import { NewInquiryDialog } from "@/components/app/screens/sales-agent/new-inquiry";
import { useNow } from "@/components/app/use-now";
import { FormError, messageOf } from "@/components/app/form";
import { Select } from "@/components/ui/selection";
import { PageHeader } from "@/components/app/shell";
import { useReasonPrompt } from "@/components/app/reason-prompt";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { money } from "@/lib/app/format";
import type { FunctionReturnType } from "convex/server";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Chip, fieldClass } from "./kit";

const STAGES = [
  { id: "new", label: "New" },
  { id: "qualifying", label: "Qualifying" },
  { id: "quoting", label: "Quoting" },
  { id: "won", label: "Won" },
  { id: "lost", label: "Lost" },
] as const;
const SEGMENTS = { residential: "Residential", commercial: "Commercial", office: "Office", str: "Short-term rental" } as const;

function due(at: number | null) {
  if (!at) return null;
  const late = at < Date.now();
  return { late, words: `${late ? "Overdue since" : "Due"} ${new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` };
}

type Deal = FunctionReturnType<typeof api.pipeline.list>["opportunities"][number];
type Kind = "all" | keyof typeof SEGMENTS;

/** What the search box looks through on a deal: its title, customer, owner, source and next step. */
export function dealMatches(deal: Pick<Deal, "title" | "customer" | "owner" | "source" | "nextAction">, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [deal.title, deal.customer, deal.owner, deal.source, deal.nextAction].filter(Boolean).join(" ").toLowerCase();
  return words.every((word) => text.includes(word));
}

export function PipelineScreen() {
  const { companyId, role } = useCompany();
  const now = useNow();
  const [query, setQuery] = useListSearch();
  const [kind, setKind] = useState<Kind>("all");
  const [inquiring, setInquiring] = useState(false);
  const [importing, setImporting] = useState(false);
  // `?open=<deal>` opens it beside the board; `?opp=`, the other Sales pages' name for it, is read too.
  const { openId, open, close } = useOpenRecord({ legacy: "opp" });
  const data = useQuery(api.pipeline.list, { companyId });
  const create = useMutation(api.pipeline.create);
  const update = useMutation(api.pipeline.update);
  const takeOver = useMutation(api.pipeline.takeOver);
  const reasons = useReasonPrompt();
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ title: "", segment: "residential" as keyof typeof SEGMENTS, source: "" });
  const [error, setError] = useState<string | null>(null);
  const run = (work: () => Promise<unknown>) => {
    setError(null);
    work().catch((caught: unknown) => setError(messageOf(caught)));
  };
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  /** Moves a deal by the menu or by dragging. Losing a deal asks why first. */
  const moveTo = async (opportunityId: string, next: (typeof STAGES)[number]["id"]) => {
    const closedReason = next === "lost" ? ((await reasons.ask({ title: "Why was the deal lost?", hint: "Kept with the deal, for your win and loss reasons.", confirmLabel: "Mark as lost" })) ?? "") : undefined;
    if (next === "lost" && !closedReason) return;
    run(() => update({ companyId, opportunityId: opportunityId as Id<"salesOpportunities">, stage: next, ...(closedReason ? { closedReason } : {}) }));
  };
  if (data === undefined) return <Skeleton className="h-[60vh] rounded-2xl" />;
  const stats = data.last30;
  const ofKind = kind === "all" ? data.opportunities : data.opportunities.filter((row) => row.segment === kind);
  const shown = ofKind.filter((row) => dealMatches(row, query));
  const hidden = data.opportunities.length > 0 && shown.length === 0;
  return (
    <div className="min-w-0">
      {reasons.element}
      <PageHeader
        title="Pipeline"
        lead="Every deal, where it is, who has it, and what happens next. Reminders go to your team; nothing is sent to customers on its own."
        actions={
          <AddMenu
            actions={[
              { label: "A deal by hand", onSelect: () => setAdding(true) },
              { label: "An inquiry for the Sales agent", onSelect: () => setInquiring(true) },
              role !== "office" && { label: "Import open prospects", onSelect: () => setImporting(true) },
            ]}
          />
        }
      />
      {/* One strip of the month's counts, the period said once, rather than five cards each saying it. */}
      <section aria-labelledby="pipeline-30" className="mb-4">
        <h2 id="pipeline-30" className="mb-1.5 type-meta font-medium text-fg-tertiary">Last 30 days</h2>
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line-subtle bg-line-subtle shadow-(--elevation-xs) sm:grid-cols-5">
          {[
            ["Quotes saved", stats.quotes],
            ["Proposals sent", stats.proposalsSent],
            ["Proposals accepted", stats.proposalsAccepted],
            ["Bookings confirmed", stats.bookingsConfirmed],
            ["Bookings waiting", stats.bookingsWaiting],
          ].map(([label, value]) => (
            <div key={label as string} className="min-w-0 bg-card px-4 py-2.5 last:col-span-2 sm:last:col-span-1">
              <dt className="truncate type-support text-fg-secondary">{label}</dt>
              <dd className="font-heading text-xl font-semibold text-strong tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      {adding ? (
        <form
          className="mb-4 grid gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-[2fr_1fr_1fr_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await create({ companyId, title: form.title, segment: form.segment, ...(form.source ? { source: form.source } : {}) });
              setAdding(false);
              setForm({ title: "", segment: "residential", source: "" });
            });
          }}
        >
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium text-strong">Deal</span>
            <input className={fieldClass()} value={form.title} placeholder="For example: Northwind Offices, 3 floors" onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium text-strong">Kind</span>
            <Select value={form.segment} onValueChange={(next) => setForm({ ...form, segment: (next ?? "") as keyof typeof SEGMENTS })} options={Object.entries(SEGMENTS).map(([id, label]) => ({ value: id, label: label }))} />
          </label>
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium text-strong">Source</span>
            <input className={fieldClass()} value={form.source} placeholder="Phone, website, referral" onChange={(e) => setForm({ ...form, source: e.target.value })} />
          </label>
          <div className="flex gap-2 self-end">
            <Button type="submit" disabled={form.title.trim().length < 2}>
              Add
            </Button>
            <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
      <FormError message={error} />
      <NewInquiryDialog open={inquiring} onClose={() => setInquiring(false)} onCreated={open} />
      <ImportProspectsDialog open={importing} onClose={() => setImporting(false)} />
      <ListToolbar
        className="mb-3"
        views={
          <ViewTabs<Kind>
            label="Deal kinds"
            value={kind}
            onChange={setKind}
            views={[{ id: "all", label: "All deals", count: data.opportunities.length }, ...(Object.entries(SEGMENTS) as [keyof typeof SEGMENTS, string][]).map(([id, label]) => ({ id, label, count: data.opportunities.filter((row) => row.segment === id).length }))]}
          />
        }
        search={<ListSearch label="Search deals" placeholder="Search deal, customer, owner or source" value={query} onChange={setQuery} />}
      />
      {data.opportunities.length === 0 ? <EmptyState art="target" className="mb-3" title="No deals yet" detail="A deal lands here when the Sales agent files an inquiry from a text, a call or your booking form, or when you add one from Add." /> : null}
      {hidden ? (
        <NoMatches
          detail={query.trim() ? `No ${kind === "all" ? "" : `${SEGMENTS[kind].toLowerCase()} `}deal matches "${query.trim()}". Search covers the deal, customer, owner, source and next step.` : `No ${SEGMENTS[kind as keyof typeof SEGMENTS].toLowerCase()} deals on the board.`}
          onClear={() => {
            setQuery("");
            setKind("all");
          }}
          inline
        />
      ) : null}
      <RecordSplit
        openId={openId}
        label="Deal"
        onClose={close}
        record={openId ? <DealRecord deal={data.opportunities.find((row) => row._id === openId) ?? null} id={openId} now={now} /> : null}
        list={
          <div className={cn("grid gap-3 overflow-x-auto pb-2", openId ? "grid-flow-col auto-cols-[minmax(16rem,1fr)]" : "lg:grid-cols-[repeat(5,minmax(12.5rem,1fr))]")}>
            {STAGES.map((stage) => {
              const rows = shown.filter((o) => o.stage === stage.id);
              return (
                <section
                  key={stage.id}
                  aria-labelledby={`stage-${stage.id}`}
                  onDragOver={(event) => {
                    if (!dragging) return;
                    event.preventDefault();
                    setOver(stage.id);
                  }}
                  onDragLeave={() => setOver((current) => (current === stage.id ? null : current))}
                  onDrop={(event) => {
                    event.preventDefault();
                    const id = dragging;
                    setDragging(null);
                    setOver(null);
                    const row = data.opportunities.find((o) => o._id === id);
                    // The server checks the stage's condition whoever moves the card; a refusal is shown above.
                    if (row && row.stage !== stage.id) void moveTo(row._id, stage.id);
                  }}
                  className={cn("flex min-w-0 flex-col gap-2 rounded-2xl border p-2.5 transition-colors", over === stage.id ? "border-brand-500 bg-brand-500/5" : "border-border bg-muted/30")}
                >
                  <h2 id={`stage-${stage.id}`} className="flex items-center justify-between px-1 text-sm font-semibold text-strong">
                    {stage.label} <span className="text-xs font-normal text-muted-foreground tabular-nums">{rows.length}</span>
                  </h2>
                  {rows.map((row) => {
                    const when = due(row.nextActionAt);
                    return (
                      <article
                        key={row._id}
                        draggable={stage.id !== "won" && stage.id !== "lost"}
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = "move";
                          setDragging(row._id);
                        }}
                        onDragEnd={() => {
                          setDragging(null);
                          setOver(null);
                        }}
                        aria-current={openId === row._id || undefined}
                        className={cn("grid gap-2 rounded-xl border bg-card p-3 text-sm shadow-xs", openId === row._id ? "border-brand-500 bg-brand-500/5" : "border-border", dragging === row._id ? "opacity-50" : "")}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button type="button" onClick={() => open(row._id)} className="text-left font-medium text-strong underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                            {row.title}
                          </button>
                          {row.estimateCents ? <span className="text-xs text-muted-foreground tabular-nums">{money(row.estimateCents)}</span> : null}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          <Chip>{SEGMENTS[row.segment]}</Chip>
                          {row.milestoneWords ? <Chip tone={row.milestone === "declined" || row.milestone === "expired" ? "danger" : row.milestone === "service_activated" ? "success" : "brand"}>{row.milestoneWords}</Chip> : null}
                          {row.agent ? <Chip tone="brand">Sales agent</Chip> : null}
                          {row.followUps === "paused" ? <Chip tone="warning">Taken over</Chip> : null}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {row.customer ?? "No customer yet"} · {row.owner ?? "Nobody responsible"}
                        </p>
                        {row.nextAction ? (
                          <p className="text-xs">
                            <span className="font-medium text-strong">Next:</span> {row.nextAction}
                            {when ? <span className={cn("block", when.late ? "text-destructive-foreground" : "text-muted-foreground")}>{when.words}</span> : null}
                          </p>
                        ) : null}
                        {stage.id !== "won" && stage.id !== "lost" ? (
                          <div className="flex flex-wrap items-center gap-1 border-t border-line-subtle pt-2">
                            {row.agent ? (
                              <Button size="xs" variant="outline" onClick={() => open(row._id)}>
                                Open conversation
                              </Button>
                            ) : null}
                            {row.draftId ? (
                              <Button size="xs" variant="outline" asChild>
                                <Link href={`/app/agents/sales/book/${row.draftId}?from=pipeline`}>Open workspace</Link>
                              </Button>
                            ) : (
                              <>
                                <Button size="xs" variant="outline" asChild>
                                  <Link href={`/app/agents/sales/new?mode=booking&opportunity=${row._id}&from=pipeline`}>Book</Link>
                                </Button>
                                {row.segment !== "residential" ? (
                                  <Button size="xs" variant="outline" asChild>
                                    <Link href={`/app/agents/sales/new?mode=proposal&opportunity=${row._id}&from=pipeline`}>Proposal</Link>
                                  </Button>
                                ) : null}
                              </>
                            )}
                            <Button size="xs" variant="ghost" onClick={() => run(() => takeOver({ companyId, opportunityId: row._id as Id<"salesOpportunities">, resume: row.followUps === "paused" }))}>
                              {row.followUps === "paused" ? (row.agent ? "Hand back to the agent" : "Resume reminders") : "Take over"}
                            </Button>
                            <label className="sr-only" htmlFor={`stage-of-${row._id}`}>
                              Move to stage
                            </label>
                            <Select value={String("")} onValueChange={(picked) => {
                                const next = (picked ?? "") as (typeof STAGES)[number]["id"];
                                if (next) void moveTo(row._id, next);
                              }} options={STAGES.filter((s) => s.id !== stage.id).map((s) => ({ value: s.id, label: s.label }))} emptyLabel="Move…" placeholder="Move…" id={`stage-of-${row._id}`} searchable="auto" density="compact" />
                          </div>
                        ) : null}
                      </article>
                    );
                  })}
                  {rows.length === 0 ? <p className="px-1 py-3 text-xs text-muted-foreground">{query.trim() || kind !== "all" ? "No matching deals at this stage." : "Nothing here."}</p> : null}
                </section>
              );
            })}
          </div>
        }
      />
    </div>
  );
}

/**
 * The deal opened beside the board. A deal the Sales agent works (it came in as an inquiry) opens the full
 * opportunity: conversation, quote, booking and what Sales did. A deal added by hand has no conversation
 * or agent history to show, so its panel says what the board knows and links to its workspace.
 */
function DealRecord({ deal, id, now }: { deal: Deal | null; id: string; now: number }) {
  if (deal === null) {
    return (
      <div className="p-5">
        <EmptyState title="This deal isn't on the board" detail="It may have been removed, or it is older than the 300 most recently updated deals the board shows." />
      </div>
    );
  }
  if (deal.agent) return <OpportunityRecord opportunityId={id} now={now} />;
  const when = due(deal.nextActionAt);
  const stage = STAGES.find((entry) => entry.id === deal.stage)?.label ?? deal.stage;
  return (
    <div className="grid gap-4 p-5">
      <header className="grid gap-1">
        <p className="text-xs text-muted-foreground">
          {stage} · {SEGMENTS[deal.segment]}
          {deal.milestoneWords ? ` · ${deal.milestoneWords}` : ""}
        </p>
        <h2 className="font-heading text-xl tracking-tight text-strong">{deal.title}</h2>
      </header>
      <dl className="grid gap-2 text-sm">
        {[
          ["Customer", deal.customer ?? "No customer yet"],
          ["Responsible", deal.owner ?? "Nobody responsible"],
          ["Estimate", deal.estimateCents ? money(deal.estimateCents) : "No estimate yet"],
          ["Source", deal.source ?? "Not recorded"],
          ["Next", deal.nextAction ? `${deal.nextAction}${when ? ` · ${when.words}` : ""}` : "No next step set"],
          ["Reminders", deal.followUps === "paused" ? "Paused: a person has taken over" : "On, to your team"],
        ].map(([label, value]) => (
          <div key={label} className="grid gap-0.5 @md/record:grid-cols-[7rem_minmax(0,1fr)]">
            <dt className="text-xs font-semibold text-muted-foreground">{label}</dt>
            <dd className="text-strong">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">Added by hand, so there is no conversation or Sales history to show. The booking or proposal workspace holds the quote and what the customer agreed.</p>
      <div className="flex flex-wrap gap-2">
        {deal.draftId ? (
          <Button size="sm" variant="outline" asChild>
            <Link href={`/app/agents/sales/book/${deal.draftId}?from=pipeline`}>Open workspace</Link>
          </Button>
        ) : deal.stage !== "won" && deal.stage !== "lost" ? (
          <>
            <Button size="sm" variant="outline" asChild>
              <Link href={`/app/agents/sales/new?mode=booking&opportunity=${deal._id}&from=pipeline`}>Book</Link>
            </Button>
            {deal.segment !== "residential" ? (
              <Button size="sm" variant="outline" asChild>
                <Link href={`/app/agents/sales/new?mode=proposal&opportunity=${deal._id}&from=pipeline`}>Proposal</Link>
              </Button>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
