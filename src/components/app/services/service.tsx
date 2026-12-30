"use client";

/**
 * One service (docs/services/00-architecture.md): how it runs, from booking to what it leaves, each step opening its own page, with
 * the one thing that needs a person in the outlined box. The pages under it are ./parts.tsx, the windows over it ./windows.tsx.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useMemo, type ReactNode } from "react";

import { BackLink, BIG, FOCUS, PRESS } from "@/components/app/agreements/look";
import { Agent, Flow, NEED, Row } from "@/components/app/buildings/look";
import { Box, MoreMenu, Small } from "@/components/app/clients/look";
import type { MenuAction } from "@/components/app/clients/menu";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { useNow } from "@/components/app/use-now";
import { Calculator, ChevronRight, CircleDollarSign, Footprints, Globe, HistoryIcon, KeyIcon, ListChecks, MapPin, PenLine, Plus, RollbackIcon, Users, Wallet, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { useConfirm } from "@/components/ui/fields/confirm";
import { Skeleton } from "@/components/ui/skeleton";
import { changeSays, changeSteps, concernOf, concernSays, draftSteps, KIND_WORDS, runOf, serviceSays, type RunStep, type Waiting } from "@/lib/app/service-words";
import { changePath, SERVICES_ROOT, type PartId } from "@/lib/app/services";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { Spec } from "../../../../convex/lib/services/spec";
import { hasPrice } from "../../../../convex/lib/services/store";
import { DeskProvider, Saved, useDesk } from "./desk";
import { FIG, KindTile, Sel, stopsOf, TellSelestial } from "./look";
import { placeWord } from "./own";
import { PartPage } from "./parts";
import { Windows } from "./windows";

export function ServicePage({ serviceId }: { serviceId: string }) {
  const { companyId } = useCompany();
  const view = useQuery(api.services.service, { companyId, serviceId: serviceId as Id<"services"> });
  const profile = useQuery(api.services.profile, { companyId });
  if (view === undefined) return <Loading />;
  if (!view.live && !(view.draft && view.canDraft))
    return (
      <div className="grid gap-5">
        <div className="flex items-center gap-3">
          <BackLink href={SERVICES_ROOT} label="All services" />
          <h1 className={BIG}>{view.service.name} isn’t live yet.</h1>
        </div>
        <Small>An Owner or Manager is still writing it.</Small>
      </div>
    );
  return (
    <DeskProvider view={view} costs={profile?.costs ?? null}>
      <Screen />
      <Windows />
    </DeskProvider>
  );
}

const Loading = () => (
  <div className="grid gap-5" role="status" aria-label="Opening the service">
    <Skeleton className="h-10 w-56 rounded-full" />
    <Skeleton className="h-8 w-72 rounded-xl" />
    <div className="grid gap-3 @4xl/main:grid-cols-5">
      {[0, 1, 2, 3, 4].map((i) => (
        <Skeleton key={i} className="h-24 rounded-3xl @4xl/main:h-40" />
      ))}
    </div>
  </div>
);

function Screen() {
  const { part } = useDesk();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Head />
      {part ? (
        <>
          <Doors />
          <PartPage part={part} />
        </>
      ) : (
        <Hub />
      )}
    </div>
  );
}

const shortDay = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** Whose page this is, on every page of the service: the way back, its name, whether customers can have it, and the rest in the menu. */
function Head() {
  const desk = useDesk();
  const { view, spec, part, href, go } = desk;
  const { ask, element } = useConfirm();
  const { companyId } = useCompany();
  const discard = useMutation(api.services.discardDraft);
  const kind = KIND_WORDS[spec.category];
  const stopped = view.service.status === "archived";
  const says = stopped ? `not offered${view.stoppedAt ? ` since ${shortDay(view.stoppedAt)}` : ""}` : view.live ? `live${desk.changes.length && view.canDraft && !view.waiting ? ", with changes" : ""}` : "not live yet";
  const sent = view.waiting?.kind === "publish";
  const throwAway = () =>
    void ask({
      title: view.live ? "Throw these changes away?" : "Throw this service away?",
      body: view.live ? "What is live stays as it is." : "It was never live, so all of it goes.",
      confirmLabel: "Throw it away",
      cancelLabel: "Keep it",
      tone: "danger",
      action: async () => {
        const { removed } = await discard({ companyId, serviceId: view.service.id });
        if (removed) window.location.assign(SERVICES_ROOT);
        else go(null);
      },
    });
  const actions: MenuAction[] = [
    { label: "What customers see", href: href(part, "customers") },
    { label: "Name and words", href: href("included", "words") },
    { label: "Try a job", href: `${SERVICES_ROOT}/studio?service=${view.service.id}` },
    ...(view.canDraft ? [{ label: "Market prices", href: `${SERVICES_ROOT}/research` }] : []),
    { label: "Every version", href: href("history") },
    ...(view.canDraft && view.draft && !sent ? [{ label: view.live ? "Throw the changes away" : "Throw it away", onSelect: throwAway, danger: true }] : []),
    ...(view.canDraft && view.live && !stopped && view.waiting?.kind !== "archive" ? [{ label: "Stop offering it", href: href(part, "stop"), danger: true }] : []),
    ...(view.canDraft && stopped && view.waiting?.kind !== "restore" ? [{ label: "Offer it again", href: href(part, "restore") }] : []),
  ];
  return (
    <div className="flex items-center gap-3">
      {element}
      <BackLink href={part ? href(part === "when" ? "price" : null) : SERVICES_ROOT} label={part === "when" ? "Back to the price" : part ? `Back to ${view.service.name}` : "All services"} />
      <KindTile kind={spec.category} className="hidden @xs/main:grid" />
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate font-semibold tracking-[-0.02em] text-strong">{spec.name || "New service"}</p>
        <p className="truncate text-sm text-muted-foreground">
          {kind}, {says}
        </p>
      </div>
      {desk.lock === "waiting" || (desk.state?.kind === "saved" && desk.changes.length === 0) ? null : <Saved className="hidden @xl/main:flex" />}
      <MoreMenu label={`More for ${spec.name || "this service"}`} actions={actions} />
    </div>
  );
}

/** The pages of the service, beside each other. On a phone the way back goes to the steps, which open the same pages. */
function Doors() {
  const { view, spec, part, href } = useDesk();
  const at = part === "when" ? "price" : part === "guests" ? "included" : part;
  const doors: { id: PartId; label: string; icon: LucideIcon; count?: number }[] = [
    { id: "price", label: "Price", icon: CircleDollarSign, count: view.waiting?.kind === "publish" ? 1 : 0 },
    { id: "included", label: "Included", icon: ListChecks },
    { id: "extras", label: "Extras", icon: Plus },
    { id: "team", label: "Team", icon: Users },
    { id: "booking", label: "Booking", icon: Globe },
    ...(spec.str?.enabled ? [{ id: "guests" as const, label: "Guests", icon: KeyIcon }] : []),
    ...(view.live ? [{ id: "own" as const, label: "Own prices", icon: MapPin, count: view.changes.filter((row) => row.kind === "property_price" && row.state === "in_review").length }] : []),
    ...(view.canPublish ? [{ id: "costs" as const, label: "Costs", icon: Calculator }] : []),
    { id: "history", label: "History", icon: HistoryIcon },
  ];
  return (
    <nav aria-label="Pages of this service" className="hidden gap-2.5 @3xl/main:grid" style={{ gridTemplateColumns: `repeat(${doors.length}, minmax(0, 1fr))` }}>
      {doors.map(({ id, label, icon: Icon, count }) => {
        const here = id === (part === "guests" ? "guests" : at);
        return (
          <Link key={id} href={href(id)} aria-current={here ? "page" : undefined} className={cn("relative grid min-h-16 content-center justify-items-center gap-1 rounded-2xl px-1 text-center text-[0.8rem] font-semibold tracking-[-0.01em]", PRESS, here ? "bg-[#ebe3ff] text-brand-700 hover:bg-[#e6dcff] dark:bg-brand-500/30 dark:text-brand-100 dark:hover:bg-brand-500/35" : "text-strong")}>
            <Icon className="size-5 text-brand-300" aria-hidden />
            {label}
            {count && view.canDraft ? (
              <span className="absolute top-1.5 right-1.5 grid size-4.5 place-items-center rounded-full bg-brand-500 text-[0.7rem] font-bold text-white">
                {count}
                <span className="sr-only"> waiting</span>
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

// ── How it runs ──────────────────────────────────────────────────────────────────────────────────

const Dot = ({ icon: Icon, solid }: { icon: LucideIcon; solid?: boolean }) => (
  <span aria-hidden className={cn("grid size-11 place-items-center rounded-full", solid ? "bg-brand-500 text-white" : "bg-[#ece6ff] text-[#4a20c8] dark:bg-[#33285c] dark:text-brand-100")}>
    <Icon className="size-5" />
  </span>
);
const WHO: Record<RunStep["key"], ReactNode> = { book: <Dot icon={Globe} />, look: <Dot icon={Footprints} />, pay: <Sel className="size-11" />, team: <Agent className="flex size-11" />, clean: <Agent agent="quality" className="flex size-11" />, keep: <Dot icon={Wallet} solid /> };

type Shown = RunStep & { lit?: boolean };
function Run({ steps }: { steps: readonly Shown[] }) {
  const { href } = useDesk();
  return (
    <ol aria-label="How it runs" className={cn("grid gap-3", steps.length === 6 ? "@4xl/main:grid-cols-6" : steps.length === 5 ? "@4xl/main:grid-cols-5" : "@4xl/main:grid-cols-4")}>
      {steps.map((step, i) => (
        <li key={step.key} className="relative">
          <Link href={href(step.part)} className={cn("relative flex h-full items-center gap-4 rounded-3xl p-4 @4xl/main:grid @4xl/main:content-start @4xl/main:gap-5 @4xl/main:p-4.5", step.off ? cn("border-2 border-dashed border-[#c3b0fb] dark:border-white/25", FOCUS) : PRESS, step.lit && "bg-[#ebe3ff] hover:bg-[#e6dcff] dark:bg-brand-500/30 dark:hover:bg-brand-500/35")}>
            <span className={cn("flex", step.off && "opacity-50")}>{WHO[step.key]}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-muted-foreground">{step.title}</span>
              <span className={cn("block text-2xl leading-tight font-semibold tracking-[-0.05em] [overflow-wrap:anywhere]", FIG)}>{step.big}</span>
              <span className="block text-sm text-muted-foreground">{step.detail}</span>
            </span>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300 @4xl/main:hidden" />
          </Link>
          {i < steps.length - 1 ? <span aria-hidden className="absolute top-9.5 -right-3 z-10 hidden w-3 border-t-2 border-brand-500 @4xl/main:block dark:border-brand-400" /> : null}
        </li>
      ))}
    </ol>
  );
}

function Hub() {
  const desk = useDesk();
  const { view, spec, live, costs, changes, gaps } = desk;
  const waiting = view.waiting && !view.waiting.moved ? view.waiting : null;
  const priced = hasPrice(spec);
  const says = serviceSays(view, waiting && view.draft ? view.draft.spec : spec, view.draft && view.canDraft ? { changes: changes.length, left: gaps.length, priced } : null);
  const steps = useMemo<Shown[]>(() => {
    const facts = { forms: view.forms, status: view.service.status, live: view.live !== null, costs, canSeeCosts: view.canPublish };
    const now = runOf(waiting && live ? live : spec, facts);
    if (waiting) {
      // What was sent isn't live, so the steps stay as they are. Only the one an agent isn't sure about shows what was asked for.
      const concern = concernOf(waiting.checks);
      if (!concern || !view.draft) return now;
      const asked = runOf(view.draft.spec, facts).find((step) => step.key === "team");
      return now.map((step) => (step.key === "team" && asked ? { ...asked, lit: true } : step));
    }
    if (!view.live) return now.map((step) => (step.key === "pay" && !priced ? { ...step, lit: true } : step));
    const before = live ? runOf(live, facts) : now;
    return now.map((step) => {
      const was = before.find((row) => row.key === step.key);
      return !was || (was.big === step.big && was.detail === step.detail) || step.key === "keep" ? (was && was.big !== step.big ? { ...step, detail: `was ${was.big}` } : step) : { ...step, detail: was.big === step.big ? step.detail : `was ${was.big}`, lit: true };
    });
  }, [costs, live, priced, spec, view, waiting]);
  return (
    <>
      <h1 className={BIG}>{says}</h1>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Run steps={steps} />
        <NeedsYou waiting={waiting} />
        <Rest />
      </div>
      {view.canDraft && view.service.status !== "archived" ? <TellSelestial chips={chipsFor(view.waiting !== null, priced, changes.length > 0 && view.live !== null, spec)} onSay={(words) => desk.go(null, "assistant", words)} /> : null}
    </>
  );
}

const chipsFor = (waiting: boolean, priced: boolean, changing: boolean, spec: Spec): string[] =>
  waiting ? ["What does this change?", "What do others charge near us?"] : !priced ? ["Help me price it", "What’s missing?"] : changing ? ["What did I change?", "What’s missing?"] : spec.category === "commercial" ? ["What if it’s 3 nights a week?", "Raise the price"] : ["Raise the price", "Write a warmer description"];

// ── The one box that needs someone ───────────────────────────────────────────────────────────────

const Wide = ({ over, title, note, steps, children, more }: { over: string; title: string; note?: string; steps: Parameters<typeof stopsOf>[0]; children: ReactNode; more?: ReactNode }) => (
  <Box trace label={title} className="order-first grid items-center gap-5 @4xl/main:order-none @4xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_auto]">
    <div>
      <p className={cn("text-sm", NEED)}>{over}</p>
      <h2 className="text-lg leading-tight font-semibold tracking-[-0.03em] text-balance text-strong">{title}</h2>
      {note ? <Small className="mt-1">{note}</Small> : null}
      {more}
    </div>
    <Flow stops={stopsOf(steps)} />
    <div className="flex flex-wrap gap-2 @4xl/main:grid @4xl/main:min-w-40">{children}</div>
  </Box>
);

function NeedsYou({ waiting }: { waiting: Waiting | null }) {
  const desk = useDesk();
  const { view, spec, changes, gaps, href } = desk;
  if (waiting) return <Sent waiting={waiting} />;
  if (!view.canDraft) return null;
  if (view.service.status === "archived")
    return (
      <Row
        trace
        className="order-first @4xl/main:order-none"
        icon={RollbackIcon}
        title="Bring it back as it was"
        detail={view.live ? `Version ${view.live.version}, with the same price and tasks` : "With the same price and tasks"}
        stack
        right={
          <Link href={href(null, "restore")} scroll={false} className={buttonClasses({ variant: "primary" })}>
            Bring it back
          </Link>
        }
      />
    );
  if (!view.draft || (view.live && !changes.length)) return null;
  const isNew = !view.live;
  const { by } = view.draft;
  const steps = draftSteps({ by, mine: false, isNew, prepared: view.prepared, priced: hasPrice(spec), left: gaps.length, checks: [], canPublish: view.canPublish, owner: view.owner });
  return (
    <Wide over={isNew && view.prepared ? "Selestial drafted it" : "Saved, not live"} title={gaps.length ? `${gaps.length} ${gaps.length === 1 ? "thing" : "things"} left` : view.canPublish ? "Ready to check" : "Ready to send"} note={view.waiting?.moved ? "What was sent before is out of date." : undefined} steps={steps}>
      <Link href={gaps.length ? href("finish") : href(null, "review")} scroll={gaps.length > 0} className={buttonClasses({ variant: "primary", className: "flex-1" })}>
        {gaps.length ? "Finish it" : "Check it"}
      </Link>
      {view.waiting?.moved ? (
        <Link href={changePath(view.waiting.id)} className={buttonClasses({ variant: "outline" })}>
          See what was sent
        </Link>
      ) : null}
    </Wide>
  );
}

function Sent({ waiting }: { waiting: Waiting }) {
  const { view, href } = useDesk();
  const { companyId } = useCompany();
  const now = useNow();
  const { busy, error, run } = useRun();
  const { ask, element } = useConfirm();
  const approve = useMutation(api.services.approve);
  const publish = useMutation(api.services.publish);
  const withdraw = useMutation(api.services.withdraw);
  const apply = useMutation(api.services.applySuggestion);
  const serviceId = view.service.id;
  const concern = waiting.state === "in_review" ? concernOf(waiting.checks) : null;
  const told = concern && view.draft ? concernSays(concern, view.draft.spec) : null;
  const starts = waiting.effectiveAt !== null && waiting.effectiveAt > now ? shortDay(waiting.effectiveAt) : null;
  const verb = waiting.kind === "archive" ? "stop it" : waiting.kind === "restore" ? "bring it back" : starts ? `publish on ${starts}` : "publish";
  const hold = (
    <HoldButton
      label={`Hold to ${verb}`}
      holdingLabel="Keep holding"
      busy={busy}
      className="min-w-40 flex-1"
      onConfirm={() => void run(async () => (waiting.state === "approved" ? publish({ companyId, changeId: waiting.id, hash: waiting.hash }) : approve({ companyId, changeId: waiting.id, hash: waiting.hash, publish: true })))}
    />
  );
  const takeBack = () => void ask({ title: "Take it back?", body: waiting.kind === "publish" ? "The draft stays, so you can change it and send it again." : "Nothing about the service changes.", confirmLabel: "Take it back", cancelLabel: "Leave it", action: () => withdraw({ companyId, changeId: waiting.id }) });
  const over = view.canPublish ? (waiting.state === "scheduled" ? `Goes live ${starts ?? "soon"}` : waiting.state === "approved" ? "You said yes" : "Needs your yes") : `Sent ${shortDay(waiting.submittedAt)}`;
  const note = !view.canPublish ? "Only the Owner can publish it." : told ? concern!.detail : waiting.kind === "archive" ? "Booked visits stay as they are." : waiting.kind === "restore" ? "Customers can book it again." : "Booked visits keep their price.";
  return (
    <Wide
      over={told ? "Needs you" : over}
      title={told?.fix ? told.fix.title : changeSays(waiting)}
      note={note}
      steps={changeSteps(waiting, { canPublish: view.canPublish, owner: view.owner }, shortDay)}
      more={
        <Link href={changePath(waiting.id)} className={cn("mt-1 inline-flex min-h-9 items-center text-sm font-medium text-brand-700 underline-offset-4 hover:underline pointer-coarse:min-h-11 dark:text-brand-300", FOCUS)}>
          See all of it
        </Link>
      }
    >
      {element}
      {!view.canPublish ? (
        waiting.mine ? (
          <Button variant="outline" className="flex-1" onClick={takeBack}>
            Take it back
          </Button>
        ) : null
      ) : waiting.state === "scheduled" ? (
        <Button variant="outline" className="flex-1" onClick={takeBack}>
          Take it back
        </Button>
      ) : told?.fix ? (
        <>
          <Button variant="primary" loading={busy} className="flex-1" onClick={() => void run(async () => apply({ companyId, serviceId, field: told.fix!.field as "team.crewSize", value: told.fix!.value }))}>
            {told.fix.yes}
          </Button>
          <Link href={changePath(waiting.id)} className={buttonClasses({ variant: "outline" })}>
            {told.fix.no}
          </Link>
        </>
      ) : (
        <>
          {hold}
          <Link href={href(null, "back")} scroll={false} className={cn(buttonClasses({ variant: "outline" }), "grow")}>
            Send it back
          </Link>
        </>
      )}
      <FormError message={error} />
    </Wide>
  );
}

// ── The rest of it ───────────────────────────────────────────────────────────────────────────────

const listed = (names: readonly string[], most = 3) => {
  const shown = names.slice(0, most).join(", ");
  return names.length > most ? `${shown} and ${names.length - most} more` : shown;
};

function Rest() {
  const { view, spec, href } = useDesk();
  const extras = spec.addOns.length;
  const own = view.ownPrices;
  const asked = view.changes.filter((row) => row.kind === "property_price" && row.state === "in_review").length;
  return (
    <div className={cn("grid gap-3", spec.str?.enabled && view.live ? "@3xl/main:grid-cols-2 @6xl/main:grid-cols-4" : "@3xl/main:grid-cols-3")}>
      <Row icon={Plus} title={extras ? `${extras} ${extras === 1 ? "extra" : "extras"}` : "No extras yet"} detail={extras ? listed(spec.addOns.map((extra) => extra.label).filter(Boolean)) : view.canDraft ? "Something they can add" : "Nothing to add"} href={href("extras")} />
      {spec.str?.enabled ? <Row icon={KeyIcon} title="Between two guests" detail="The time, linens and restocking" href={href("guests")} /> : null}
      {view.live ? (
        <>
          <Row icon={MapPin} title={own.length ? `${own.length} ${placeWord(spec, own.length)} ${own.length === 1 ? "has its" : "have their"} own price` : `Every ${placeWord(spec)} pays the same`} detail={asked && view.canDraft ? <span className={NEED}>{asked} more {asked === 1 ? "waits" : "wait"} for {view.canPublish ? "your" : "the Owner’s"} yes</span> : own.length ? listed(own.map((row) => row.property)) : view.canDraft ? "Give one its own price" : "None has its own price"} href={href("own")} />
          <Row icon={HistoryIcon} title={`Version ${view.live.version}`} detail={view.service.publishedAt ? `Live since ${shortDay(view.service.publishedAt)}` : "Every version is kept"} href={href("history")} />
        </>
      ) : (
        <Row icon={PenLine} title="Name and words" detail={spec.summary || "Nothing written yet"} href={href("included", "words")} />
      )}
    </div>
  );
}
