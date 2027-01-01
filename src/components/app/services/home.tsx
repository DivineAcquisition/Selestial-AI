"use client";

/**
 * Services, the front page (docs/services/00-architecture.md): every service as a card with its price, and the one that needs this
 * person as the big card, with who changed it, who checked it and whose yes is next. The rest of what can be done is behind the dots.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { Answer, BackLink, BIG, FOCUS, IconTile, PRESS, TRACE } from "@/components/app/agreements/look";
import { Flow, NEED, pic, Row as Line, type Stop } from "@/components/app/buildings/look";
import { Box, MoreMenu, Pills, Small } from "@/components/app/clients/look";
import type { MenuAction } from "@/components/app/clients/menu";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { TutorialCard } from "@/components/app/tutorials/offer";
import { useNow } from "@/components/app/use-now";
import { BuildingsIcon, ChevronRight, Info, Plus, ScaleIcon, Search, Upload, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { changeSays, changeSteps, concernOf, draftSteps, frontSays, keepsSay, KIND_ORDER, KIND_WORDS, leadsOf, nameOf, readyDraft, unfinished, type Catalog, type Lead, type Row } from "@/lib/app/service-words";
import { changePath, partPath, REVIEW_ALL_PATH, SERVICES_ROOT, servicePath } from "@/lib/app/services";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Category } from "../../../../convex/lib/services/spec";
import { Big, FIG, Fold, KindTile, Line as Fact, Sel, SelLine, stopsOf, Tag, TellSelestial } from "./look";

type Start = NonNullable<ReturnType<typeof useQuery<typeof api.services.startingPoint>>>;
type Prep = NonNullable<ReturnType<typeof useQuery<typeof api.configure.workspace>>>;
const shortDay = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const STUDIO = `${SERVICES_ROOT}/studio`;
export const STOPPED_PATH = `${SERVICES_ROOT}?view=stopped`;

export function ServicesHome() {
  const { companyId, role } = useCompany();
  const view = useSearchParams()?.get("view");
  const manages = role === "owner" || role === "manager";
  const catalog = useStableQuery(api.services.catalog, { companyId });
  const start = useQuery(api.services.startingPoint, manages ? { companyId } : "skip");
  const prep = useQuery(api.configure.workspace, manages ? { companyId } : "skip");
  if (catalog === undefined) return <Loading />;
  if (view === "stopped") return <Stopped catalog={catalog} />;
  return <Front catalog={catalog} start={start ?? null} prep={prep ?? null} />;
}

const Loading = () => (
  <div className="grid gap-4" role="status" aria-label="Opening your services">
    <Skeleton className="h-12 w-64 rounded-2xl" />
    <div className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-4">
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} className="h-38 rounded-3xl" />
      ))}
    </div>
  </div>
);

function Front({ catalog, start, prep }: { catalog: Catalog; start: Start | null; prep: Prep | null }) {
  const [kind, setKind] = useState<Category | "all">("all");
  const [turn, setTurn] = useState(0);
  const offered = catalog.services.filter((row) => row.status !== "archived" && (catalog.canDraft || row.live));
  const writer = prep?.cards.find((card) => card.kind === "services") ?? null;
  const writing = writer?.status === "preparing";
  const kinds = KIND_ORDER.filter((id) => offered.some((row) => row.category === id));
  const shown = kind === "all" ? offered : offered.filter((row) => row.category === kind);
  const leads = leadsOf(catalog).filter((lead) => lead.kind !== "soon" || leadsOf(catalog).every((other) => other.kind === "soon"));
  const inKind = leads.filter((lead) => shown.includes(lead.row));
  const lead = writing ? null : (inKind[turn % Math.max(1, inKind.length)] ?? null);
  const together = leads.filter((row) => row.kind === "yes" || row.kind === "ready").length > 1;
  const keeps = keepsSay(catalog);
  const example = catalog.canDraft && offered.some((row) => row.draft?.illustrative);
  if (!offered.length && !writing) return <First catalog={catalog} start={start} prep={prep} />;
  const cards = [...shown].filter((row) => row !== lead?.row).sort((a, b) => rank(a, catalog) - rank(b, catalog) || nameOf(a).localeCompare(nameOf(b)));
  // "Try a job" is in the menu too, so it isn't left on a row of its own.
  const alone = (cards.length + (lead ? 4 : 0) + 1) % 4 === 0;
  const coming = writing ? prep!.preparing.filter((name) => !offered.some((row) => nameOf(row).trim().toLowerCase() === name.trim().toLowerCase())) : [];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer
        over="Services"
        title={frontSays(catalog, writing)}
        actions={
          <>
            {together && !writing ? (
              <Link href={REVIEW_ALL_PATH} className={buttonClasses({ variant: "outline", size: "lg" })}>
                {catalog.canPublish ? "Publish several" : "Send several"}
              </Link>
            ) : null}
            <More catalog={catalog} />
          </>
        }
      />
      <TutorialCard placement="services.home" platform={null} title="See how to build a service and check its price" />
      {writing ? <Writing prep={prep!} made={offered.filter((row) => row.prepared).length} /> : null}
      {writer?.status === "failed" && writer.error && catalog.canDraft ? <Line icon={Info} title="Selestial stopped writing" detail={`${writer.error} What you told us is unchanged.`} href="/app/setup/business" /> : null}
      {!writing && kinds.length > 1 ? (
        <Pills
          label="Kind of cleaning"
          items={[{ id: "all" as const, label: "All", count: offered.length }, ...kinds.map((id) => ({ id, label: KIND_WORDS[id], count: offered.filter((row) => row.category === id).length }))]}
          at={kind}
          onPick={(next) => {
            setKind(next);
            setTurn(0);
          }}
        />
      ) : null}
      <ul className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-4">
        {lead ? (
          <li className="col-span-2 @3xl/main:row-span-2">
            <LeadCard key={lead.row.id} lead={lead} catalog={catalog} count={inKind.length} at={(turn % inKind.length) + 1} onNext={() => setTurn((now) => (now + 1) % inKind.length)} />
          </li>
        ) : null}
        {cards.map((row) => (
          <li key={row.id}>
            <Card row={row} catalog={catalog} />
          </li>
        ))}
        {coming.map((name) => (
          <li key={name} className="grid min-h-38 content-between rounded-3xl border-2 border-dotted border-[#cfc3f3] p-4.5 dark:border-white/20">
            <Sel className="size-7 opacity-40" />
            <span>
              <span className="block font-semibold tracking-[-0.02em] text-muted-foreground">{name}</span>
              <span className="block text-sm text-muted-foreground">Up next</span>
            </span>
          </li>
        ))}
        {catalog.canDraft && !writing ? (
          <>
            <li>
              <New icon={Plus} label="Add a service" href={`${SERVICES_ROOT}/new`} />
            </li>
            {alone ? null : (
              <li>
                <New icon={Search} label="Try a job" href={STUDIO} />
              </li>
            )}
          </>
        ) : null}
        {!catalog.canDraft ? (
          <li className="col-span-2">
            <Link href={STUDIO} className={cn("flex h-full min-h-38 items-center gap-4 rounded-3xl p-5", PRESS, TRACE)}>
              <IconTile icon={Search} className="size-12" />
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block text-lg font-semibold tracking-[-0.03em] text-strong">Price a job</span>
                <span className="block text-sm text-muted-foreground">For the customer on the phone</span>
              </span>
              <ChevronRight aria-hidden className="size-5 shrink-0 text-brand-300" />
            </Link>
          </li>
        ) : null}
      </ul>
      {!writing && keeps ? <Line picture={<Sel className="size-10" />} title={keeps.title} detail={keeps.detail} href={keeps.serviceId ? partPath(keeps.serviceId, "costs") : `${SERVICES_ROOT}/setup`} /> : null}
      {example && !writing ? (
        <section aria-label="Your own prices" className="grid gap-2.5 @3xl/main:grid-cols-2">
          <Ways start={start} />
        </section>
      ) : null}
      {start && catalog.canDraft && (writing || offered.filter((row) => row.prepared && !row.live).length > 1) ? <Used start={start} /> : null}
      {!catalog.canDraft ? <Small className="px-1">An Owner or Manager changes these.</Small> : null}
      {catalog.canDraft && !writing ? <TellSelestial chips={chipsFor(lead, catalog)} /> : null}
    </div>
  );
}

/** What waits first, then what isn't finished, then the rest by name. */
const rank = (row: Row, catalog: Catalog) => (!catalog.canDraft ? 3 : row.waiting ? 0 : readyDraft(row) ? 1 : unfinished(row) ? 2 : 3);
const chipsFor = (lead: Lead | null, catalog: Catalog): string[] => {
  if (lead?.kind === "yes") return ["What does this change?", "What do others charge near us?"];
  const first = catalog.services.find((row) => row.status === "active");
  return ["What do others charge near us?", first ? `Raise ${first.name.toLowerCase()} by $10` : "Add window cleaning"];
};

/** The rest of what can be done, behind three dots. */
function More({ catalog }: { catalog: Catalog }) {
  const stopped = catalog.counts.archived;
  const actions: MenuAction[] = [
    ...(catalog.canDraft
      ? [
          { label: "Bring in my prices", href: `${SERVICES_ROOT}/new?mode=import` },
          { label: catalog.canPublish ? "Publish several" : "Send several", href: REVIEW_ALL_PATH },
          { label: "Try a job", href: STUDIO },
          { label: "Market prices", href: `${SERVICES_ROOT}/research` },
        ]
      : [{ label: "Price a job", href: STUDIO }]),
    ...(catalog.canPublish ? [{ label: "Your costs", href: `${SERVICES_ROOT}/setup` }] : []),
    ...(catalog.canDraft ? [{ label: "Every change", href: `${SERVICES_ROOT}/changes` }] : []),
    ...(stopped ? [{ label: `Not offered any more (${stopped})`, href: STOPPED_PATH }] : []),
  ];
  return <MoreMenu label="More for Services" actions={actions} />;
}

const New = ({ icon: Icon, label, href }: { icon: LucideIcon; label: string; href: string }) => (
  <Link href={href} className={cn("grid h-full min-h-38 content-center justify-items-center gap-2 rounded-3xl border-2 border-dashed border-[#d3c5fa] p-4 text-center text-[0.95rem] font-semibold tracking-[-0.02em] text-brand-700 hover:bg-brand-500/[.05] dark:border-white/20 dark:text-brand-200", FOCUS)}>
    <Icon aria-hidden className="size-6" />
    {label}
  </Link>
);

// ── A service's card ─────────────────────────────────────────────────────────────────────────────

/** The price in one figure, what it buys, and a word when something about it waits. */
function Card({ row, catalog }: { row: Row; catalog: Catalog }) {
  const waiting = row.waiting?.kind === "publish" ? row.waiting : null;
  const amount = waiting?.now?.amount ?? row.price?.amount ?? null;
  const left = catalog.canDraft && unfinished(row);
  const ready = catalog.canDraft && readyDraft(row);
  const own = catalog.canDraft ? row.ownPriceWaiting : 0;
  const detail = waiting ? (waiting.was?.amount && waiting.was.amount !== waiting.now?.amount ? `was ${waiting.was.amount}, ${waiting.was.unit}` : (waiting.now?.unit ?? row.price?.unit)) : row.waiting ? changeSays(row.waiting) : left ? (row.live ? "Its changes aren’t finished" : "Finish it") : ready ? (row.live ? "Changes to check" : "Ready to check") : own ? `${own} own ${own === 1 ? "price waits" : "prices wait"}` : row.live || catalog.canDraft ? row.price?.unit : "Not live yet";
  const needs = Boolean(left || ready || own) && !waiting;
  const short = left && !row.live && amount === null;
  return (
    <Link href={left && !row.live ? partPath(row.id, "finish") : own && !waiting ? partPath(row.id, "own") : servicePath(row.id)} className={cn("grid h-full min-h-38 content-between gap-3 rounded-3xl p-4.5", PRESS)}>
      <span className="flex items-start justify-between gap-2">
        <KindTile kind={row.category} />
        {row.waiting ? <span className={cn("text-sm", NEED)}>{row.waiting.state === "scheduled" && row.waiting.effectiveAt ? shortDay(row.waiting.effectiveAt) : "New"}</span> : row.prepared && !row.live ? <Sel className="size-7" /> : null}
      </span>
      <span>
        <span className={cn("block leading-none font-semibold tracking-[-0.05em] tabular-nums", amount ? cn("text-[1.7rem]", FIG) : "text-lg text-muted-foreground")}>{amount ?? "No price yet"}</span>
        <span className="mt-1.5 block text-[0.95rem] leading-tight font-semibold tracking-[-0.02em] text-strong [overflow-wrap:anywhere]">{nameOf(row) || "New service"}</span>
        <span className={cn("block text-sm", needs && !short ? NEED : "text-muted-foreground")}>{detail}</span>
      </span>
    </Link>
  );
}

/** The big card: what changes, the steps so far with who did each, and the one press. */
function LeadCard({ lead, catalog, count, at, onNext }: { lead: Lead; catalog: Catalog; count: number; at: number; onNext: () => void }) {
  const { companyId } = useCompany();
  const now = useNow();
  const approve = useMutation(api.services.approve);
  const publish = useMutation(api.services.publish);
  const withdraw = useMutation(api.services.withdraw);
  const { busy, error, run } = useRun();
  const { row, kind } = lead;
  const waiting = row.waiting;
  const to = servicePath(row.id);
  const concern = waiting && waiting.state === "in_review" ? concernOf(waiting.checks) : null;
  const starts = waiting?.effectiveAt && waiting.effectiveAt > now ? shortDay(waiting.effectiveAt) : null;
  const steps = waiting ? changeSteps(waiting, { canPublish: catalog.canPublish, owner: catalog.owner }, shortDay) : draftSteps({ by: row.draft!.by, mine: false, isNew: !row.live, prepared: row.prepared, priced: row.draft!.priced, left: 0, checks: [], canPublish: catalog.canPublish, owner: catalog.owner });
  const next = waiting?.kind === "publish" ? waiting.now : waiting ? null : row.price;
  const same = waiting?.kind === "publish" && waiting.was?.amount === waiting.now?.amount;
  const word = kind === "yes" ? "Needs your yes" : kind === "sent" ? `Sent ${shortDay(waiting!.submittedAt)}` : kind === "soon" ? "Has a date" : "Ready to check";
  const note = kind === "sent" ? "Only the Owner can publish it." : waiting?.moved ? "It changed since it was sent." : concern ? `${concern.agent === "recruiter" ? "Recruiter" : "Dispatch"} isn’t sure about it.` : null;
  const canHold = kind === "yes" && waiting && !concern && !waiting.moved;
  const verb = waiting?.kind === "archive" ? "stop it" : waiting?.kind === "restore" ? "bring it back" : starts ? `publish on ${starts}` : "publish";
  return (
    <Box trace label={nameOf(row)} className="grid h-full content-between gap-5">
      <div className="flex min-h-10 items-center gap-3">
        <KindTile kind={row.category} />
        <h2 className="min-w-0 flex-1 font-semibold tracking-[-0.02em] text-strong [overflow-wrap:anywhere]">{nameOf(row)}</h2>
        {count > 1 ? (
          <span className="flex shrink-0 items-center gap-1 text-sm text-muted-foreground">
            {at} of {count}
            <button type="button" aria-label="Next one" onClick={onNext} className={cn("grid size-9 cursor-pointer place-items-center rounded-full text-brand-700 hover:bg-brand-500/[.08] pointer-coarse:size-11 dark:text-brand-200", FOCUS)}>
              <ChevronRight className="size-4" aria-hidden />
            </button>
          </span>
        ) : (
          <span className={cn("shrink-0 text-sm", kind === "sent" ? "text-muted-foreground" : NEED)}>{word}</span>
        )}
      </div>
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {next?.amount ? (
          <>
            <Big>{next.amount}</Big>
            <span className="text-muted-foreground">{waiting ? (same ? changeSays(waiting) : waiting.was?.amount ? `was ${waiting.was.amount}, ${next.unit}` : next.unit) : next.unit}</span>
          </>
        ) : (
          <span className="text-2xl font-semibold tracking-[-0.045em] text-strong">{waiting ? changeSays(waiting) : "No price yet"}</span>
        )}
      </p>
      <Flow stops={stopsOf(steps)} />
      {note ? <Small>{note}</Small> : null}
      <div className="grid gap-2">
        <div className="flex gap-2">
          {canHold ? (
            <HoldButton label={`Hold to ${verb}`} holdingLabel="Keep holding" busy={busy} className="min-w-0 flex-1" onConfirm={() => void run(async () => (waiting.state === "approved" ? publish({ companyId, changeId: waiting.id, hash: waiting.hash }) : approve({ companyId, changeId: waiting.id, hash: waiting.hash, publish: true })))} />
          ) : null}
          {kind === "ready" ? (
            <Link href={partPath(row.id, null, "review")} className={buttonClasses({ variant: "primary", className: "flex-1" })}>
              Check it
            </Link>
          ) : null}
          <Link href={kind === "yes" && waiting?.moved ? changePath(waiting.id) : to} className={buttonClasses({ variant: canHold || kind === "ready" || kind === "sent" || kind === "soon" ? "outline" : "primary", className: canHold || kind === "ready" ? undefined : "flex-1" })}>
            See it<span className="sr-only">: {nameOf(row)}</span>
          </Link>
          {kind === "sent" && waiting?.mine ? (
            <Button variant="ghost" loading={busy} onClick={() => void run(async () => withdraw({ companyId, changeId: waiting.id }))}>
              Take it back
            </Button>
          ) : null}
        </div>
        <FormError message={error} />
      </div>
    </Box>
  );
}

// ── Selestial is writing them ────────────────────────────────────────────────────────────────────

function Writing({ prep, made }: { prep: Prep; made: number }) {
  const all = Math.max(prep.preparing.length, made);
  const stops: Stop[] = [
    { key: "read", picture: pic.done, label: "Read your setup", at: "done" },
    { key: "write", picture: pic.count(all ? `${made}/${all}` : "…", true), label: "Writing them", at: "now" },
    { key: "price", picture: pic.count(all ? String(all) : "?"), label: "You set prices", at: "next" },
    { key: "live", picture: pic.ahead, label: "Live", at: "next" },
  ];
  return (
    <Box trace label="Selestial" className="grid gap-5">
      <div role="status">
        <SelLine title={made ? `${made} of ${all} ${made === 1 ? "is" : "are"} ready` : "Writing the first one"} state="Writing" tone="wait" />
      </div>
      <Flow stops={stops} className="mx-auto w-full max-w-2xl" />
      <Small>You can leave this page. Nothing goes live by itself.</Small>
    </Box>
  );
}

// ── 9.18: the first visit ────────────────────────────────────────────────────────────────────────

function First({ catalog, start, prep }: { catalog: Catalog; start: Start | null; prep: Prep | null }) {
  const { companyId } = useCompany();
  const regenerate = useMutation(api.configure.regenerate);
  const { busy, error, run } = useRun();
  if (!catalog.canDraft)
    return (
      <div className="grid gap-4">
        <Answer over="Services" title="Nothing to offer yet." />
        <Small>An Owner or Manager adds your services. You’ll see the prices here.</Small>
      </div>
    );
  const count = prep?.preparing.length ?? 0;
  const knows = Boolean(prep?.ready);
  const failed = prep?.cards.find((card) => card.kind === "services" && card.status === "failed")?.error ?? null;
  const fact = (key: string) => start?.known.find((row) => row.key === key)?.value ?? null;
  const cleans = fact("services.categories");
  const area = fact("company.areas");
  const told = [cleans ? cleans.charAt(0).toLowerCase() + cleans.slice(1) : null, area ? `in ${area}` : null].filter((row): row is string => row !== null);
  const press = buttonClasses({ variant: "primary", size: "lg", className: "min-w-52" });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer over="Services" title="What do you sell?" actions={catalog.counts.archived ? <More catalog={catalog} /> : undefined} />
      <TutorialCard placement="services.home" platform={null} title="See how to build a service and check its price" />
      {catalog.legacyWaiting ? <Line icon={BuildingsIcon} title={`${catalog.legacyWaiting} ${catalog.legacyWaiting === 1 ? "service is" : "services are"} in Settings`} detail={catalog.canPublish ? "They move here when you open this page" : "They come here when the Owner opens this page"} /> : null}
      <Box trace label="Selestial" className="grid justify-items-center gap-4 py-9 text-center @2xl/main:py-11">
        <Sel className="size-14" />
        <div>
          <h2 className="text-xl leading-tight font-semibold tracking-[-0.035em] text-balance text-strong">{knows && count ? `Selestial can write your first ${count === 1 ? "service" : `${count} services`}` : "Selestial can write your services"}</h2>
          <p className="mt-1 text-muted-foreground">{knows ? (told.length ? `From what you told it: ${told.join(", ")}.` : "From what you told it.") : catalog.canPublish ? "It needs to know who you clean for. That takes a minute." : "Tell it what you clean, in your own words."}</p>
        </div>
        <Flow
          className="w-full max-w-md"
          stops={[
            { key: "write", picture: pic.count("1", true), label: "It writes them", at: "now" },
            { key: "price", picture: pic.count("2"), label: "You set prices", at: "next" },
            { key: "live", picture: pic.ahead, label: "Live", at: "next" },
          ]}
        />
        {catalog.canPublish && knows ? (
          <Button variant="primary" size="lg" className="min-w-52" loading={busy} onClick={() => void run(() => regenerate({ companyId, kind: "services" }))}>
            Write them for me
          </Button>
        ) : (
          <Link href={catalog.canPublish ? "/app/setup" : `${SERVICES_ROOT}/new?mode=selestial`} className={press}>
            {catalog.canPublish ? "Tell it who you clean for" : "Tell Selestial"}
          </Link>
        )}
        <FormError message={error ?? (failed ? `${failed} Nothing was changed. Try again.` : null)} />
      </Box>
      <div className="grid gap-2.5 @3xl/main:grid-cols-3">
        <Ways start={start} />
        <Line icon={Plus} title="Start empty" detail="Fill it in yourself" href={`${SERVICES_ROOT}/new?mode=blank`} />
      </div>
      {start ? <Used start={start} /> : null}
      <TellSelestial chips={["What will you use?", "How do I set a price?"]} />
    </div>
  );
}

/** The two ways to get real prices in: the ones already charged, or worked out from what the work costs. What fits what they told us comes first. */
function Ways({ start }: { start: Start | null }) {
  const bring = <Line key="bring" icon={Upload} title="Bring in my prices" detail="Paste a list, or a spreadsheet" href={`${SERVICES_ROOT}/new?mode=import`} />;
  const work = <Line key="work" icon={ScaleIcon} title="Work them out from my costs" detail={start && !start.canConfigure ? "The Owner puts in the costs" : "What you pay, and what you want to keep"} href={start && !start.canConfigure ? `${SERVICES_ROOT}/new?mode=selestial` : `${SERVICES_ROOT}/setup`} />;
  return <>{start?.pricing === "help" ? [work, bring] : [bring, work]}</>;
}

const FROM = { confirmed: "You said so", imported: "From your file", suggested: "Its best guess", unknown: "Not known yet" } as const;
/** What Selestial works from, with where each part came from. Two answers that don't match are both shown, never picked. */
function Used({ start }: { start: Start }) {
  const known = start.known.filter((fact) => fact.value).length + (start.costs === "confirmed" ? 1 : 0);
  return (
    <Fold icon={Info} title="What Selestial used" detail={known ? `${known} of ${start.known.length + 1} things it asks for` : "Nothing yet"}>
      <ul>
        {start.known.map((fact) => (
          <Fact key={fact.key} label={fact.label} detail={fact.conflict ? `${fact.conflict.from} says “${fact.conflict.value}”. Pick one in your setup` : `${FROM[fact.provenance]}${fact.from && fact.provenance === "suggested" ? `, from ${fact.from}` : ""}`}>
            <span className="max-w-[55%] text-right text-strong">{fact.value ?? "Not yet"}</span>
          </Fact>
        ))}
        <Fact label="What you pay and keep" detail={start.costs === "confirmed" ? "You said so" : "Not known yet"}>
          {start.costs === "confirmed" ? (
            <Tag on>Have it</Tag>
          ) : start.canConfigure ? (
            <Link href={`${SERVICES_ROOT}/setup`} className={buttonClasses({ variant: "outline" })}>
              Add it
            </Link>
          ) : null}
        </Fact>
      </ul>
      {start.canConfigure ? (
        <Link href="/app/setup/business" className={cn("w-fit rounded-md text-sm font-medium text-brand-700 underline-offset-4 hover:underline dark:text-brand-300", FOCUS)}>
          Change these
        </Link>
      ) : null}
    </Fold>
  );
}

// ── Not offered any more ─────────────────────────────────────────────────────────────────────────

function Stopped({ catalog }: { catalog: Catalog }) {
  const rows = catalog.services.filter((row) => row.status === "archived");
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex items-center gap-3">
        <BackLink href={SERVICES_ROOT} label="Services" />
        <h1 className={BIG}>{rows.length ? `${rows.length} you stopped offering.` : "You offer everything."}</h1>
      </div>
      <ul className="grid gap-2.5 @3xl/main:grid-cols-2">
        {rows.map((row) => (
          <li key={row.id}>
            <Line picture={<KindTile kind={row.category} className="opacity-60" />} title={row.name} detail={row.waiting?.kind === "restore" ? <span className={NEED}>Asked to bring it back</span> : row.price?.amount ? `It was ${row.price.amount} ${row.price.unit}` : "No price"} href={servicePath(row.id)} />
          </li>
        ))}
      </ul>
      <Small className="px-1">{rows.length ? "Booked visits kept their price. Open one to bring it back." : "Nothing here."}</Small>
    </div>
  );
}
