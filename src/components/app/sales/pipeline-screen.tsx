"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";

import { EmptyState } from "@/components/app/agentic/empty";
import { AddMenu, ListSearch, ListToolbar, NoMatches, useListSearch, ViewTabs } from "@/components/app/agentic/list-toolbar";
import { RecordSplit, useOpenRecord } from "@/components/app/agentic/record-split";
import { useCompany } from "@/components/app/company";
import { OpportunityRecord } from "@/components/app/screens/sales-agent/drawer";
import { ImportProspectsDialog } from "@/components/app/screens/sales-agent/import-prospects";
import { NewInquiryDialog } from "@/components/app/screens/sales-agent/new-inquiry";
import { useNow } from "@/components/app/use-now";
import { FormError, messageOf } from "@/components/app/form";
import { SegmentedControl, Select } from "@/components/ui/selection";
import { ActionMenu, type MenuAction } from "@/components/app/clients/menu";
import { Answer, BIG, Glass, IconTile, TRACE, Way, WHITE } from "@/components/app/white-glass";
import { BarChart3, Search, XCircle } from "@/components/icons";
import { useReasonPrompt } from "@/components/app/reason-prompt";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { money, whenLabel } from "@/lib/app/format";
import type { FunctionReturnType } from "convex/server";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { BOARD_KINDS, boardOf, BOARDS, type BoardKind, type BoardStage } from "../../../../convex/lib/sales/board";
import type { Place } from "../../../../convex/lib/sales/schema";
import { fieldClass } from "./kit";
import { Mark, Parts } from "./look";
import { StageColumns } from "./stage-columns";

/** The customer turned it down, or it ran out: it still stands with what was sent, but no money is waiting on it. */
const ANSWERED = new Set(["declined", "expired"]);
const SEGMENTS = { residential: "Residential", commercial: "Commercial", office: "Office", str: "Short-term rental" } as const;
const KINDS = ["commercial", "office", "str"] as const;
const PIPELINES = { residential: "Residential", commercial: "Commercial" } as const;
/** What a deal the Sales agent works can't be moved to by hand: each follows something the customer does. */
const FOLLOWS: ReadonlySet<Place> = new Set(["won", "changes", "startup"]);
/** Off both pipelines, behind its own door. */
const LOST: BoardStage = { id: "lost", label: "Lost", means: "Closed, with its reason" };
const listed = (words: readonly string[]) => (words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/** The pipeline someone chose, kept in the address (`?pipeline=commercial`) so a copied link and Back show the same one. Null until they do. */
function usePipelineChoice(): [BoardKind | null, (next: BoardKind) => void] {
  const params = useSearchParams();
  const [value, setValue] = useState<BoardKind | null>(() => BOARD_KINDS.find((id) => id === params.get("pipeline")) ?? null);
  const choose = useCallback((next: BoardKind) => {
    setValue(next);
    const url = new URL(window.location.href);
    url.searchParams.set("pipeline", next);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);
  return [value, choose];
}

function due(at: number | null) {
  if (!at) return null;
  const late = at < Date.now();
  return { late, words: `${late ? "Overdue since" : "Due"} ${new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` };
}

type Deal = FunctionReturnType<typeof api.pipeline.list>["opportunities"][number];
type Kind = "all" | (typeof KINDS)[number];

/** What the search box looks through on a deal: its title, customer, owner, source and next step. */
export function dealMatches(deal: Pick<Deal, "title" | "customer" | "owner" | "source" | "nextAction">, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [deal.title, deal.customer, deal.owner, deal.source, deal.nextAction].filter(Boolean).join(" ").toLowerCase();
  return words.every((word) => text.includes(word));
}

export function PipelineScreen() {
  const { companyId, role, timezone } = useCompany();
  const now = useNow();
  const [query, setQuery] = useListSearch();
  const [kind, setKind] = useState<Kind>("all");
  const [chosen, setChosen] = usePipelineChoice();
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
  /** Moves a deal by the menu or by dragging. Losing a deal asks why first. */
  const moveTo = async (opportunityId: string, next: Place) => {
    const closedReason = next === "lost" ? ((await reasons.ask({ title: "Why was the deal lost?", hint: "Kept with the deal, for your win and loss reasons.", confirmLabel: "Mark as lost" })) ?? "") : undefined;
    if (next === "lost" && !closedReason) return;
    run(() => update({ companyId, opportunityId: opportunityId as Id<"salesOpportunities">, place: next, ...(closedReason ? { closedReason } : {}) }));
  };
  const [part, setPart] = useState<"find" | "month" | "lost" | null>(null);
  if (data === undefined) return <Skeleton className="h-[60vh] rounded-2xl" />;
  const stats = data.last30;
  const narrowed = query.trim() !== "" || kind !== "all";
  const matching = data.opportunities.filter((row) => dealMatches(row, query));
  const isGoing = (row: Deal) => row.place !== "won" && row.place !== "lost";
  // Until someone chooses: the pipeline of the deal that is open, or the one with what was searched for, or with work in it.
  const opened = data.opportunities.find((row) => row._id === openId);
  const first = (rows: Deal[]) => BOARD_KINDS.find((id) => rows.some((row) => boardOf(row.segment) === id));
  const pipeline = chosen ?? (opened ? boardOf(opened.segment) : ((query.trim() ? first(matching) : undefined) ?? first(data.opportunities.filter(isGoing)) ?? first(data.opportunities) ?? "residential"));
  const deals = data.opportunities.filter((row) => boardOf(row.segment) === pipeline);
  const shown = matching.filter((row) => boardOf(row.segment) === pipeline && (pipeline === "residential" || kind === "all" || row.segment === kind));
  const other = pipeline === "residential" ? "commercial" : "residential";
  const elsewhere = matching.filter((row) => boardOf(row.segment) === other).length;
  const hidden = deals.length > 0 && shown.length === 0;
  const waitingCents = deals.filter((row) => row.place === "sent" && !ANSWERED.has(row.milestone ?? "")).reduce((sum, row) => sum + (row.estimateCents ?? 0), 0);
  const going = deals.filter(isGoing).length;
  const lost = shown.filter((row) => row.place === "lost");
  const finding = part === "find" || narrowed;
  const stages = BOARDS[pipeline];
  const way = (id: "find" | "month" | "lost") => ({ onPress: () => setPart((current) => (current === id ? null : id)), expanded: part === id });
  // The deal to get to next wears the outline: the one whose next step is due first.
  const nextUp = shown.filter((row) => isGoing(row) && row.nextActionAt).reduce<Deal | null>((soonest, row) => (soonest && soonest.nextActionAt! <= row.nextActionAt! ? soonest : row), null);

  const card = (row: Deal) => {
    const when = due(row.nextActionAt);
    const over = !isGoing(row);
    const name = row.customer ?? row.title;
    const moves = [...stages, LOST].filter((stage) => stage.id !== row.place && (row.held ? stage.id === "lost" || stage.id === "won" : true) && !(row.agent && FOLLOWS.has(stage.id)));
    // What happened, when the stage's own name doesn't already say it. A person's hand on the card speaks for itself.
    const label = stages.find((stage) => stage.id === row.place)?.label ?? "";
    const said = over || row.byHand || row.milestoneWords?.startsWith(label) ? null : row.milestoneWords;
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
            ...moves.map((stage) => ({ label: `Move to ${stage.label}`, onSelect: () => void moveTo(row._id, stage.id) })),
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
        onDragEnd={() => setDragging(null)}
        className={cn("group relative min-w-0 rounded-2xl p-3 transition-colors hover:bg-white motion-reduce:transition-none dark:hover:bg-white/[.08]", WHITE, row._id === nextUp?._id && TRACE, dragging === row._id && "opacity-50")}
      >
        <div className="flex items-start gap-2.5">
          <Mark name={name} segment={row.segment} size="sm" className="@max-[13rem]/stage:hidden" />
          <div className="min-w-0 flex-1 pt-0.5">
            {/* The name presses the whole card; the menu sits above it. */}
            <button type="button" onClick={() => open(row._id)} className="block w-full text-left text-base leading-tight font-semibold tracking-[-0.02em] text-strong after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-brand-500">
              {name}
            </button>
            <p className="mt-0.5 line-clamp-2 text-sm leading-snug text-muted-foreground first-letter:uppercase">{row.customer && row.title !== row.customer ? row.title.replace(`${row.customer}, `, "") : SEGMENTS[row.segment]}</p>
          </div>
          {actions.length ? <ActionMenu label={`More for ${name}`} actions={actions} className="relative z-[1] -mt-1 -mr-1.5" /> : null}
        </div>
        <div className="mt-2.5 flex flex-wrap items-end justify-between gap-x-3 gap-y-1.5">
          <p className="min-w-0 text-sm leading-snug text-muted-foreground">
            {/* A client's answer to a proposal pauses reminders too. That is nobody taking it over. */}
            {row.followUps === "paused" && !over && !row.held ? <span className="block font-semibold text-state-selected-ink">Taken over</span> : null}
            {said ? <span className="block">{said}</span> : null}
            {row.walkthroughAt ? <span className="block font-medium text-state-selected-ink">Walkthrough {whenLabel(row.walkthroughAt, now, timezone)}</span> : null}
            {row.stillNeeded.length ? <span className="block">Still needed: {listed(row.stillNeeded)}</span> : null}
            {over ? (
              (row.milestoneWords ?? (row.place === "won" ? "Won" : "Lost"))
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
      <StageColumns
        key={pipeline}
        stages={stages}
        rows={shown}
        narrowed={narrowed}
        card={card}
        dragging={dragging !== null}
        onDrop={(place) => {
          const row = data.opportunities.find((deal) => deal._id === dragging);
          setDragging(null);
          // The server decides whoever moves the card: a stage that follows a proposal or a booking is refused, with why, above.
          if (row && row.place !== place) void moveTo(row._id, place);
        }}
      />
      {data.more ? <p className="mt-3 px-1 text-sm text-muted-foreground">Showing the {data.more} deals under way that changed most recently, in both pipelines. Win or lose the ones that are over to see the rest.</p> : null}
      <nav aria-label="More from the pipeline" className="mt-4 grid gap-2 @2xl/main:grid-cols-3">
        <Way picture={<IconTile icon={Search} />} title="Find a deal" detail={pipeline === "commercial" ? "By name, person, source or kind" : "By name, person or source"} {...way("find")} expanded={finding} />
        <Way picture={<IconTile icon={BarChart3} />} title="Last 30 days" detail={`Both pipelines: ${stats.quotes} quote${stats.quotes === 1 ? "" : "s"} saved, ${stats.bookingsConfirmed} booked`} {...way("month")} />
        <Way picture={<IconTile icon={XCircle} />} title="Lost" detail={lost.length ? `${lost.length}, each with its reason` : "None"} {...way("lost")} />
      </nav>
      {part === "month" ? (
        <dl aria-label="Last 30 days, both pipelines" className={cn("mt-3 grid grid-cols-2 rounded-3xl p-1.5 @3xl/main:grid-cols-5", WHITE)}>
          {[
            ["Quotes saved", stats.quotes],
            ["Proposals sent", stats.proposalsSent],
            ["Proposals accepted", stats.proposalsAccepted],
            ["Bookings confirmed", stats.bookingsConfirmed],
            ["Bookings waiting", stats.bookingsWaiting],
          ].map(([label, value]) => (
            <div key={label as string} className="min-w-0 px-4 py-3.5 last:col-span-2 @3xl/main:last:col-span-1">
              <dd className="font-heading text-[1.75rem] leading-none font-semibold tracking-[-0.04em] text-strong tabular-nums">{value}</dd>
              <dt className="mt-1.5 text-sm text-muted-foreground">{label}</dt>
            </div>
          ))}
        </dl>
      ) : null}
      {part === "lost" ? (
        <section aria-label="Lost deals" className="mt-3">
          {lost.length ? <div className="grid gap-2 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3">{lost.map(card)}</div> : <p className="px-1 text-sm text-muted-foreground">No deal has been lost.</p>}
        </section>
      ) : null}
      <p className="mt-4 px-1 text-xs text-muted-foreground">Reminders go to your team; nothing is sent to customers on its own.</p>
    </>
  );

  return (
    <div className="min-w-0">
      {reasons.element}
      {openId ? null : (
        <div className="mb-4">
        <Answer
          over="Pipeline"
          title={waitingCents > 0 ? `${money(waitingCents)} waiting on a yes.` : going === 0 ? "Nothing on the go." : `${going} on the go.`}
          actions={
            <>
            <SegmentedControl
              label="Pipeline"
              hideLabel
              value={pipeline}
              onChange={(next) => {
                setChosen(next);
                setKind("all");
              }}
              options={BOARD_KINDS.map((id) => ({ id, label: PIPELINES[id], hint: String((narrowed ? matching : data.opportunities.filter(isGoing)).filter((row) => boardOf(row.segment) === id).length) }))}
            />
            <AddMenu
              variant={adding ? "outline" : "primary"}
              actions={[
                {
                  label: "A deal by hand",
                  onSelect: () => {
                    setForm((current) => ({ ...current, segment: pipeline }));
                    setAdding(true);
                  },
                },
                { label: "An inquiry for the Sales agent", onSelect: () => setInquiring(true) },
                role !== "office" && { label: "Import open prospects", onSelect: () => setImporting(true) },
              ]}
            />
            </>
          }
        />
        </div>
      )}
      {adding ? (
        <form
          className={cn("mb-4 grid gap-3 rounded-3xl p-4 sm:grid-cols-[2fr_1fr_1fr_auto]", WHITE)}
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await create({ companyId, title: form.title, segment: form.segment, ...(form.source ? { source: form.source } : {}) });
              setAdding(false);
              // Shown where it landed.
              setChosen(boardOf(form.segment));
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
            pipeline === "commercial" ? (
              <ViewTabs<Kind>
                label="Deal kinds"
                value={kind}
                onChange={setKind}
                views={[{ id: "all", label: "All", count: deals.length }, ...KINDS.map((id) => ({ id, label: SEGMENTS[id], count: deals.filter((row) => row.segment === id).length }))]}
              />
            ) : undefined
          }
          search={<ListSearch label="Search deals" placeholder="Search deal, customer, owner or source" value={query} onChange={setQuery} />}
        />
      ) : null}
      {data.opportunities.length === 0 && !openId ? <EmptyState art="target" className="mb-3" title="No deals yet" detail="A deal lands here when the Sales agent files an inquiry from a text, a call or your booking form, or when you add one from Add." /> : null}
      {hidden && !openId ? (
        <NoMatches
          detail={
            query.trim()
              ? `No ${kind === "all" ? PIPELINES[pipeline].toLowerCase() : SEGMENTS[kind].toLowerCase()} deal matches "${query.trim()}".${elsewhere ? ` ${elsewhere === 1 ? "One does" : `${elsewhere} do`} on the ${PIPELINES[other]} pipeline.` : ""} Search covers the deal, customer, owner, source and next step.`
              : `No ${SEGMENTS[kind as keyof typeof SEGMENTS].toLowerCase()} deals yet.`
          }
          onClear={() => {
            setQuery("");
            setKind("all");
          }}
          inline
        />
      ) : null}
      <RecordSplit openId={openId} label="Deal" back="Pipeline" onClose={() => {
        // Back to the pipeline the deal is on.
        if (opened && !chosen) setChosen(boardOf(opened.segment));
        close();
      }} record={openId ? <DealRecord deal={data.opportunities.find((row) => row._id === openId) ?? null} id={openId} now={now} /> : null} list={board} />
    </div>
  );
}

/**
 * The deal, on a page of its own with the way back to the board. A deal the Sales agent works (it came in as an inquiry) opens the full
 * opportunity: conversation, quote, booking and what Sales did. A deal added by hand has no conversation
 * or agent history to show, so its panel says what the board knows and links to its workspace.
 */
function DealRecord({ deal, id, now }: { deal: Deal | null; id: string; now: number }) {
  const { timezone } = useCompany();
  if (deal === null) {
    return (
      <div className="p-5">
        <EmptyState title="This deal isn't on the board" detail="It may have been removed, or it is older than the 300 most recently updated deals the board shows." />
      </div>
    );
  }
  const stages = BOARDS[boardOf(deal.segment)];
  const stage = stages.find((entry) => entry.id === deal.place) ?? LOST;
  const at = stages.findIndex((entry) => entry.id === deal.place);
  if (deal.agent) return <OpportunityRecord opportunityId={id} now={now} road={{ parts: stages.map((entry) => entry.label), done: at }} />;
  const when = due(deal.nextActionAt);
  const name = deal.customer ?? deal.title;
  const over = deal.place === "won" || deal.place === "lost";
  const workspace = deal.draftId ? `/app/agents/sales/book/${deal.draftId}?from=pipeline` : null;
  return (
    <div className="grid gap-4 p-1">
      <header className="flex flex-wrap items-center gap-3.5">
        <Mark name={name} segment={deal.segment} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 className="font-heading text-2xl leading-tight font-semibold tracking-[-0.035em] text-strong">{name}</h2>
          <p className="text-sm text-muted-foreground">
            {deal.title === name ? SEGMENTS[deal.segment] : deal.title}
            {deal.byHand || !deal.milestoneWords ? ` · ${stage.label}` : ` · ${deal.milestoneWords}`}
          </p>
        </div>
      </header>
      <Glass trace className="p-5 @xl/record:p-6">
        <p className="text-sm font-medium text-muted-foreground">{over ? PIPELINES[boardOf(deal.segment)] : when ? when.words : "Next"}</p>
        <p className={cn("mt-1", BIG)}>{over ? `${stage.label}.` : (deal.nextAction ?? "No next step set.")}</p>
        {deal.place === "lost" ? null : <Parts long={stages.length > 6} label="How far along" parts={stages.map((entry) => entry.label)} done={deal.place === "won" ? stages.length : at} current={over ? undefined : at} className={cn("mt-6", stages.length > 6 ? "max-w-5xl" : "max-w-2xl")} />}
        {deal.walkthroughAt || deal.stillNeeded.length ? <p className="mt-4 text-sm font-medium text-strong">{deal.walkthroughAt ? `Walkthrough ${whenLabel(deal.walkthroughAt, now, timezone)}.` : `Still needed: ${listed(deal.stillNeeded)}.`}</p> : null}
        {workspace || !over ? (
          <div className="mt-6 flex flex-wrap gap-2">
            {workspace ? (
              <Link href={workspace} className={buttonClasses({ variant: "primary", size: "lg" })}>
                Open workspace
              </Link>
            ) : (
              <>
                <Link href={`/app/agents/sales/new?mode=booking&opportunity=${deal._id}&from=pipeline`} className={buttonClasses({ variant: "primary", size: "lg" })}>
                  Book
                </Link>
                {deal.segment !== "residential" ? (
                  <Link href={`/app/agents/sales/new?mode=proposal&opportunity=${deal._id}&from=pipeline`} className={buttonClasses({ variant: "outline", size: "lg" })}>
                    Proposal
                  </Link>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </Glass>
      <dl className={cn("grid rounded-3xl p-1.5 text-sm @xl/record:grid-cols-2 @4xl/record:grid-cols-4", WHITE)}>
        {[
          ["Responsible", deal.owner ?? "Nobody responsible"],
          ["Estimate", deal.estimateCents ? money(deal.estimateCents) : "No estimate yet"],
          ["Source", deal.source ?? "Not recorded"],
          ["Reminders", deal.followUps === "paused" ? "Paused: a person has taken over" : "On, to your team"],
        ].map(([label, value]) => (
          <div key={label} className="px-4 py-3.5">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 text-base font-semibold text-strong">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">Added by hand, so there is no conversation or Sales history to show. The booking or proposal workspace holds the quote and what the customer agreed.</p>
    </div>
  );
}
