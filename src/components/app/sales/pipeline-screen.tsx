"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { EmptyState } from "@/components/app/agentic/empty";
import { ShowMore } from "@/components/app/agentic/more";
import { AddMenu, ListSearch, ListToolbar, NoMatches, useListSearch, ViewTabs } from "@/components/app/agentic/list-toolbar";
import { RecordSplit, useOpenRecord } from "@/components/app/agentic/record-split";
import { useCompany } from "@/components/app/company";
import { OpportunityRecord } from "@/components/app/screens/sales-agent/drawer";
import { ImportProspectsDialog } from "@/components/app/screens/sales-agent/import-prospects";
import { NewInquiryDialog } from "@/components/app/screens/sales-agent/new-inquiry";
import { useNow } from "@/components/app/use-now";
import { FormError, messageOf } from "@/components/app/form";
import { Select } from "@/components/ui/selection";
import { ActionMenu, type MenuAction } from "@/components/app/clients/menu";
import { Door, Doors, Headline, onViolet, onVioletQuiet, VioletPanel } from "@/components/app/one-answer";
import { BarChart3, Search, XCircle } from "@/components/icons";
import { useReasonPrompt } from "@/components/app/reason-prompt";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { money } from "@/lib/app/format";
import type { FunctionReturnType } from "convex/server";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { fieldClass } from "./kit";
import { Mark, Parts } from "./look";

const STAGES = [
  { id: "new", label: "New", ink: "text-[#1f63b8] dark:text-[#8fc1ff]", wash: "bg-[#e4f0ff] dark:bg-[#12233b]", on: "bg-[#2f7fe0] text-white" },
  { id: "qualifying", label: "Details", ink: "text-[#8a5200] dark:text-[#f5c469]", wash: "bg-[#fff1d6] dark:bg-[#33270f]", on: "bg-[#a86508] text-white" },
  { id: "quoting", label: "Quote", ink: "text-[#4f26c6] dark:text-[#c3b0ff]", wash: "bg-[#ede6ff] dark:bg-[#241a45]", on: "bg-[#5a2bdc] text-white" },
  { id: "won", label: "Won", ink: "text-[#0b6a50] dark:text-[#7fe0bb]", wash: "bg-[#dcf5ea] dark:bg-[#0f2c23]", on: "bg-[#128a65] text-white" },
  { id: "lost", label: "Lost", ink: "text-fg-secondary", wash: "bg-muted", on: "bg-fg-secondary text-white" },
] as const;
type StageId = (typeof STAGES)[number]["id"];
/** Sent to the customer, so the money is waiting on their answer. */
const WAITING = new Set(["quote_sent", "proposal_sent"]);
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
  // `?open=<deal>` opens it in the board's place; `?opp=`, the other Sales pages' name for it, is read too.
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
  const [part, setPart] = useState<"find" | "month" | "lost" | null>(null);
  // On a phone one stage shows at a time: the first that has something waiting, until someone chooses.
  const [chosen, setChosen] = useState<StageId | null>(null);
  if (data === undefined) return <Skeleton className="h-[60vh] rounded-2xl" />;
  const stats = data.last30;
  const ofKind = kind === "all" ? data.opportunities : data.opportunities.filter((row) => row.segment === kind);
  const shown = ofKind.filter((row) => dealMatches(row, query));
  const hidden = data.opportunities.length > 0 && shown.length === 0;
  const waiting = data.opportunities.filter((row) => row.stage === "quoting" && row.milestone && WAITING.has(row.milestone));
  const waitingCents = waiting.reduce((sum, row) => sum + (row.estimateCents ?? 0), 0);
  const going = data.opportunities.filter((row) => row.stage !== "won" && row.stage !== "lost").length;
  const lost = shown.filter((row) => row.stage === "lost");
  const narrowed = query.trim() !== "" || kind !== "all";
  const finding = part === "find" || narrowed;
  const onBoard = STAGES.filter((stage) => stage.id !== "lost");
  const phone = chosen ?? onBoard.find((stage) => stage.id === "quoting" && shown.some((row) => row.stage === "quoting"))?.id ?? onBoard.find((stage) => shown.some((row) => row.stage === stage.id))?.id ?? "new";
  const door = (id: "find" | "month" | "lost") => ({ onPress: () => setPart((current) => (current === id ? null : id)), expanded: part === id, current: part === id });

  const card = (row: Deal) => {
    const when = due(row.nextActionAt);
    const over = row.stage === "won" || row.stage === "lost";
    const name = row.customer ?? row.title;
    const actions: MenuAction[] = [
      ...(row.agent ? [{ label: "Open conversation", onSelect: () => open(row._id) }] : []),
      ...(over
        ? []
        : row.draftId
          ? [{ label: "Open workspace", href: `/app/agents/sales/book/${row.draftId}?from=pipeline` }]
          : [
              { label: "Book", href: `/app/agents/sales/new?mode=booking&opportunity=${row._id}&from=pipeline` },
              ...(row.segment !== "residential" ? [{ label: "Proposal", href: `/app/agents/sales/new?mode=proposal&opportunity=${row._id}&from=pipeline` }] : []),
            ]),
      ...(over
        ? []
        : [
            { label: row.followUps === "paused" ? (row.agent ? "Hand back to the agent" : "Resume reminders") : "Take over", onSelect: () => run(() => takeOver({ companyId, opportunityId: row._id as Id<"salesOpportunities">, resume: row.followUps === "paused" })) },
            ...STAGES.filter((stage) => stage.id !== row.stage).map((stage) => ({ label: `Move to ${stage.label}`, onSelect: () => void moveTo(row._id, stage.id) })),
          ]),
    ];
    return (
      <article
        key={row._id}
        draggable={!over}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "move";
          setDragging(row._id);
        }}
        onDragEnd={() => {
          setDragging(null);
          setOver(null);
        }}
        className={cn("group relative min-w-0 rounded-[1.25rem] bg-card p-4 shadow-[0_0_0_1px_rgb(60_35_140/.07),0_14px_24px_-20px_rgb(43_24_102/.5)] transition-shadow hover:shadow-[0_0_0_1.5px_rgb(104_56_239/.45),0_16px_26px_-18px_rgb(43_24_102/.55)] motion-reduce:transition-none dark:shadow-[0_0_0_1px_rgb(255_255_255/.09)]", dragging === row._id && "opacity-50")}
      >
        <div className="flex items-start gap-3">
          <Mark name={name} segment={row.segment} />
          <div className="min-w-0 flex-1 pt-0.5">
            {/* The name presses the whole card; the menu sits above it. */}
            <button type="button" onClick={() => open(row._id)} className="block w-full text-left text-base leading-tight font-semibold tracking-[-0.02em] text-strong after:absolute after:inset-0 after:rounded-[1.25rem] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-brand-500">
              {name}
            </button>
            <p className="mt-0.5 line-clamp-2 text-sm leading-snug text-muted-foreground first-letter:uppercase">{row.customer && row.title !== row.customer ? row.title.replace(`${row.customer}, `, "") : SEGMENTS[row.segment]}</p>
          </div>
          {actions.length ? <ActionMenu label={`More for ${name}`} actions={actions} className="relative z-[1] -mt-1 -mr-1.5" /> : null}
        </div>
        <div className="mt-3 flex items-end justify-between gap-3">
          <p className="min-w-0 text-sm leading-snug text-muted-foreground">
            {row.followUps === "paused" && !over ? <span className="block font-semibold text-warning-foreground">Taken over</span> : null}
            {row.milestoneWords && !over ? <span className="block">{row.milestoneWords}</span> : null}
            {over ? (
              (row.milestoneWords ?? (row.stage === "won" ? "Won" : "Lost"))
            ) : (
              <>
                <span className={cn("block", when?.late ? "font-semibold text-destructive-foreground" : "text-strong")}>{row.nextAction ?? "No next step set"}</span>
                {when ? <span className={when.late ? "text-destructive-foreground" : ""}>{when.words}</span> : null}
              </>
            )}
          </p>
          {row.estimateCents ? <span className="shrink-0 text-lg leading-none font-semibold tracking-[-0.03em] text-strong tabular-nums">{money(row.estimateCents)}</span> : null}
        </div>
      </article>
    );
  };

  const board = (
    <>
      <div role="group" aria-label="Stage to show" className="mb-3 flex gap-1.5 @3xl/main:hidden">
        {onBoard.map((stage) => {
          const count = shown.filter((row) => row.stage === stage.id).length;
          const on = stage.id === phone;
          return (
            <button key={stage.id} type="button" aria-pressed={on} onClick={() => setChosen(stage.id)} className={cn("min-w-0 flex-1 rounded-2xl px-1 py-2.5 text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500", on ? stage.on : cn(stage.wash, stage.ink))}>
              <span className="block text-xl leading-none font-semibold tabular-nums">{count}</span>
              <span className="mt-1 block truncate text-xs font-semibold">{stage.label}</span>
            </button>
          );
        })}
      </div>
      <div className="grid gap-3 @3xl/main:grid-cols-4 @5xl/main:gap-3.5">
        {onBoard.map((stage) => {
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
              className={cn("min-w-0 content-start gap-2.5 rounded-[1.75rem] p-3 transition-shadow @5xl/main:p-3.5", stage.id === phone ? "grid" : "hidden @3xl/main:grid", stage.wash, over === stage.id && "shadow-[inset_0_0_0_2.5px_var(--color-brand-500)]")}
            >
              <h2 id={`stage-${stage.id}`} className={cn("flex items-baseline justify-between px-1.5 pt-1 pb-1 text-lg font-semibold tracking-[-0.025em]", stage.ink)}>
                {stage.label} <span className="text-2xl leading-none tabular-nums">{rows.length}</span>
              </h2>
              <ShowMore as="ul" className="grid gap-2.5" first={8} noun="deals" items={rows} itemKey={(row) => row._id} render={card} />
              {rows.length === 0 ? <p className="px-1.5 pb-3 text-sm text-fg-secondary">{narrowed ? "No matching deals at this stage." : "Nothing here."}</p> : null}
            </section>
          );
        })}
      </div>
      <Doors label="More from the pipeline" className="mt-4 @2xl/main:grid-cols-3">
        <Door icon={Search} title="Find a deal" detail="By name, person, source or kind" {...door("find")} expanded={finding} current={finding} />
        <Door icon={BarChart3} title="Last 30 days" detail={`${stats.quotes} quote${stats.quotes === 1 ? "" : "s"} saved, ${stats.bookingsConfirmed} booked`} {...door("month")} />
        <Door icon={XCircle} title="Lost" detail={lost.length ? `${lost.length}, each with its reason` : "None"} {...door("lost")} />
      </Doors>
      {part === "month" ? (
        <dl aria-label="Last 30 days" className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-[1.35rem] border border-border bg-line-subtle @3xl/main:grid-cols-5">
          {[
            ["Quotes saved", stats.quotes],
            ["Proposals sent", stats.proposalsSent],
            ["Proposals accepted", stats.proposalsAccepted],
            ["Bookings confirmed", stats.bookingsConfirmed],
            ["Bookings waiting", stats.bookingsWaiting],
          ].map(([label, value]) => (
            <div key={label as string} className="min-w-0 bg-card px-5 py-4 last:col-span-2 @3xl/main:last:col-span-1">
              <dd className="font-heading text-[1.75rem] leading-none font-semibold tracking-[-0.04em] text-strong tabular-nums">{value}</dd>
              <dt className="mt-1.5 text-sm text-muted-foreground">{label}</dt>
            </div>
          ))}
        </dl>
      ) : null}
      {part === "lost" ? (
        <section aria-label="Lost deals" className="mt-3 rounded-[1.75rem] bg-muted p-3 @5xl/main:p-3.5">
          {lost.length ? <div className="grid gap-2.5 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3">{lost.map(card)}</div> : <p className="p-3 text-sm text-muted-foreground">No deal has been lost.</p>}
        </section>
      ) : null}
      <p className="mt-4 px-1 text-xs text-muted-foreground">Reminders go to your team; nothing is sent to customers on its own.</p>
    </>
  );

  return (
    <div className="min-w-0">
      {reasons.element}
      {openId ? null : (
        <Headline
          over="Pipeline"
          title={waitingCents > 0 ? `${money(waitingCents)} waiting on a yes.` : going === 0 ? "Nothing on the go." : `${going} on the go.`}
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
      )}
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
      {finding && !openId ? (
        <ListToolbar
          className="mb-4"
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
      ) : null}
      {data.opportunities.length === 0 && !openId ? <EmptyState art="target" className="mb-3" title="No deals yet" detail="A deal lands here when the Sales agent files an inquiry from a text, a call or your booking form, or when you add one from Add." /> : null}
      {hidden && !openId ? (
        <NoMatches
          detail={query.trim() ? `No ${kind === "all" ? "" : `${SEGMENTS[kind].toLowerCase()} `}deal matches "${query.trim()}". Search covers the deal, customer, owner, source and next step.` : `No ${SEGMENTS[kind as keyof typeof SEGMENTS].toLowerCase()} deals yet.`}
          onClear={() => {
            setQuery("");
            setKind("all");
          }}
          inline
        />
      ) : null}
      <RecordSplit openId={openId} label="Deal" back="Pipeline" onClose={close} record={openId ? <DealRecord deal={data.opportunities.find((row) => row._id === openId) ?? null} id={openId} now={now} /> : null} list={board} />
    </div>
  );
}

/**
 * The deal, on a page of its own with the way back to the board. A deal the Sales agent works (it came in as an inquiry) opens the full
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
  const stage = STAGES.find((entry) => entry.id === deal.stage);
  const name = deal.customer ?? deal.title;
  const over = deal.stage === "won" || deal.stage === "lost";
  const workspace = deal.draftId ? `/app/agents/sales/book/${deal.draftId}?from=pipeline` : null;
  return (
    <div className="grid gap-4 p-1">
      <header className="flex flex-wrap items-center gap-3.5">
        <Mark name={name} segment={deal.segment} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 className="font-heading text-2xl leading-tight font-semibold tracking-[-0.035em] text-strong">{name}</h2>
          <p className="text-sm text-muted-foreground">
            {deal.title === name ? SEGMENTS[deal.segment] : deal.title}
            {deal.milestoneWords ? ` · ${deal.milestoneWords}` : ""}
          </p>
        </div>
      </header>
      <VioletPanel className="p-5 @xl/record:p-7">
        <p className="text-sm font-medium text-white/85">{over ? stage?.label : when ? when.words : "Next"}</p>
        <p className="mt-1.5 font-heading text-[2rem] leading-[1.06] font-semibold tracking-[-0.045em] text-balance @3xl/record:text-[2.9rem]">{over ? (deal.stage === "won" ? "Won." : "Lost.") : (deal.nextAction ?? "No next step set.")}</p>
        {deal.stage === "lost" ? null : <Parts onViolet label="How far along" parts={["New", "Details", "Quote", "Won"]} done={["new", "qualifying", "quoting"].indexOf(deal.stage) < 0 ? 4 : ["new", "qualifying", "quoting"].indexOf(deal.stage)} current={over ? undefined : ["new", "qualifying", "quoting"].indexOf(deal.stage)} className="mt-6 max-w-xl" />}
        {workspace || !over ? (
          <div className="mt-6 flex flex-wrap gap-2">
            {workspace ? (
              <Link href={workspace} className={onViolet}>
                Open workspace
              </Link>
            ) : (
              <>
                <Link href={`/app/agents/sales/new?mode=booking&opportunity=${deal._id}&from=pipeline`} className={onViolet}>
                  Book
                </Link>
                {deal.segment !== "residential" ? (
                  <Link href={`/app/agents/sales/new?mode=proposal&opportunity=${deal._id}&from=pipeline`} className={onVioletQuiet}>
                    Proposal
                  </Link>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </VioletPanel>
      <dl className="grid gap-px overflow-hidden rounded-[1.35rem] border border-border bg-line-subtle text-sm @xl/record:grid-cols-2 @4xl/record:grid-cols-4">
        {[
          ["Responsible", deal.owner ?? "Nobody responsible"],
          ["Estimate", deal.estimateCents ? money(deal.estimateCents) : "No estimate yet"],
          ["Source", deal.source ?? "Not recorded"],
          ["Reminders", deal.followUps === "paused" ? "Paused: a person has taken over" : "On, to your team"],
        ].map(([label, value]) => (
          <div key={label} className="bg-card px-5 py-4">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 text-base font-semibold text-strong">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">Added by hand, so there is no conversation or Sales history to show. The booking or proposal workspace holds the quote and what the customer agreed.</p>
    </div>
  );
}
