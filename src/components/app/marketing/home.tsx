"use client";

/**
 * Marketing at a glance (docs/marketing/03-pages.md): where the schedule has room and the ad that could fill it, what is waiting
 * on a person, and what the ads they launched led to. It opens when Marketing is chosen, with the chat under it, and is
 * the first view of its operations page. Room comes from the same capacity check Sales books with. Spend is what a
 * platform reported and jobs and money are the company's own records: they sit side by side and are never netted.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";

import { BrandMark } from "@/components/app/integration-mark";
import { WEEK_MS } from "@/components/app/agentic/overview-parts";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Door, Doors, Headline, onViolet, onVioletQuiet, VioletPanel } from "@/components/app/one-answer";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { AlertTriangle, CalendarIcon, ChevronRight, CheckCircle2, Lightbulb, Megaphone, Palette, Rocket, Sparkles, Users } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { longDay, whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Goal, ServiceKind } from "../../../../convex/lib/marketing/spec";
import { StopAdvertising } from "./execution";
import { AdPreview, AdThumb, type Ad, type Room, roomFor, roomOfGoal, Standing, STANDING } from "./look";
import { BasisTag, campaignPath, dollars, isPaused, MARKETING_PATH, OpenLink, plural, reasonOf, RunTrace, type CampaignRow, type MarketingOverview, type Opportunity } from "./shared";

export type Totals = NonNullable<ReturnType<typeof useTotals>>;
/** What the launched ads led to. Asked once here and on Campaigns; the same answer serves both. */
export function useTotals() {
  const { companyId } = useCompany();
  return useStableQuery(api.marketingResults.totals, { companyId });
}

export const VERDICT_WORDS: Record<string, string> = { too_early: "Too early to judge", no_data: "No results yet", keep: "Keep it running", improve: "Improve it", stop: "Consider stopping it" };
const RUN_TITLES: Record<string, string> = { campaign_draft: "Drafting a campaign", content_plan: "Planning a month of posts", results_read: "Reading results", weekly_review: "Weekly review", research: "Gathering research" };
export const runTitle = (kind: string) => RUN_TITLES[kind] ?? "Working";

type Start = (input?: { goal?: Goal; serviceKind?: ServiceKind; postalCodes?: string[] }) => Promise<unknown>;
type Day = NonNullable<MarketingOverview["ahead"]>[number];

/** An example, only while there is no ad of the company's own to show, and named as one. */
const EXAMPLE: Ad = { text: "Your kitchen, but shining. Pick a day in two minutes.", headline: "Book your first deep clean", description: "", button: "Book now", keyword: "", dailyCents: null, host: "", picture: null };

const ROOM_WORDS = { fits: "Room", tight: "Tight", full: "Full" } as const;
function Week({ days, timezone }: { days: Day[]; timezone: string }) {
  const part = (at: number, options: Intl.DateTimeFormatOptions) => new Date(at).toLocaleDateString("en-US", { timeZone: timezone, ...options });
  return (
    <ol aria-label="The next 7 days" className="grid grid-cols-7 gap-1 @md/main:gap-2">
      {days.map((day) => (
        <li
          key={day.at}
          className={cn(
            "flex h-32 min-w-0 flex-col items-center rounded-2xl py-3 @3xl/main:h-44 @3xl/main:rounded-[1.35rem] @3xl/main:py-4",
            day.room === "fits" ? "bg-[linear-gradient(180deg,#ffe28a,#ffc545)] text-[#4e3500]" : "bg-white/15 text-white ring-1 ring-white/20 ring-inset",
          )}
        >
          <span className="text-xs font-medium @3xl/main:text-sm">{part(day.at, { weekday: "short" })}</span>
          <span className="mt-0.5 font-heading text-2xl leading-tight font-semibold tracking-[-0.05em] tabular-nums @3xl/main:text-[2.1rem]">{part(day.at, { day: "numeric" })}</span>
          <span className="mt-auto text-xs font-semibold @3xl/main:text-sm">{ROOM_WORDS[day.room]}</span>
        </li>
      ))}
    </ol>
  );
}

/** The one thing worth doing, from the records: the schedule first, then what sells, then building the first ad. */
function Lead({ overview, canWork, launching, busy, start, onWhy }: { overview: MarketingOverview; canWork: boolean; launching: boolean; busy: boolean; start: Start; onWhy: () => void }) {
  const { timezone } = useCompany();
  const week = overview.ahead?.slice(0, 7) ?? [];
  const card = overview.opportunities.find((row) => row.id === "open_capacity") ?? overview.opportunities.find((row) => row.start) ?? null;
  const room = week.filter((day) => day.room === "fits").length;
  const own = overview.campaigns.find((row) => row.ad && (row.ad.text || row.ad.headline)) ?? null;
  const caution = overview.opportunities.find((row) => row.tone === "caution") ?? null;
  const kind: Room = card?.start?.serviceKind ? roomFor("meta_to_booking", card.start.serviceKind) : "kitchen";
  const ask = room > 0 ? "Want an ad that fills them?" : caution ? caution.title : card ? card.title : "Build the first ad.";
  const why = room > 0 ? (card?.why ?? "Crews are free on those days.") : (caution?.why ?? card?.why ?? "Say what you want more of. Marketing writes the ad and you decide what happens to it.");
  return (
    <VioletPanel label="What to advertise" className="grid items-center gap-8 p-5 @md/main:p-7 @4xl/main:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] @4xl/main:gap-10 @4xl/main:p-9">
      <div className="min-w-0">
        {week.length ? <Week days={week} timezone={timezone} /> : null}
        <h2 className={cn("font-heading text-[1.7rem] leading-[1.08] font-semibold tracking-[-0.04em] text-balance @2xl/main:text-[2.3rem]", week.length && "mt-7")}>{ask}</h2>
        <p className="mt-2.5 max-w-xl text-base leading-relaxed text-white/88">{why}</p>
        <div className="mt-5 flex flex-wrap gap-2">
          {canWork && launching && !(caution && room === 0) ? (
            <Link href={`${MARKETING_PATH}/launch`} className={onViolet}>
              Launch ads
            </Link>
          ) : null}
          {canWork && !(caution && room === 0) ? (
            <button type="button" disabled={busy} onClick={() => void start(card?.start ?? {})} className={launching ? onVioletQuiet : onViolet}>
              Make the ad
            </button>
          ) : null}
          {overview.opportunities.length || overview.missing.length ? (
            <button type="button" onClick={onWhy} className={onVioletQuiet}>
              {overview.opportunities.length ? "See why" : "What it needs"}
            </button>
          ) : null}
        </div>
      </div>
      <div className="mx-auto w-full max-w-xs @4xl/main:max-w-sm">
        <AdPreview channel={own?.channel ?? "meta_to_booking"} ad={own?.ad ?? EXAMPLE} room={own ? roomOfGoal(own.channel, own.goal) : kind} caption={false} />
        <p className="mt-3 text-center text-sm text-white/88">{own ? `Yours: ${own.name}` : "An example. Yours uses your own words and photos."}</p>
      </div>
    </VioletPanel>
  );
}

/** Money in, jobs out. Three different records in a row: what was spent, what was booked, what finished jobs were priced at. */
export function MoneyToJobs({ totals, showMoney }: { totals: Totals; showMoney: boolean }) {
  const { timezone } = useCompany();
  const steps = [
    ...(showMoney ? [{ label: "Spent on ads", value: totals.spendCents === null ? "Not known" : dollars(totals.spendCents), hint: totals.spendCents === null ? "No spend reported yet" : "What the platforms reported", tone: "bg-[linear-gradient(155deg,#8258f2,#4c20c6)]" }] : []),
    { label: "Jobs booked", value: String(totals.booked), hint: "Matched in your records", tone: "bg-[linear-gradient(155deg,#3b82e6,#1d56b0)]" },
    ...(showMoney ? [{ label: "Earned so far", value: dollars(totals.revenueCents), hint: `${plural(totals.completed, "job")} finished`, tone: "bg-[linear-gradient(155deg,#1c9f79,#0c6e52)]" }] : []),
  ];
  return (
    <section aria-label="What your launched ads led to">
      <Link href={`${MARKETING_PATH}/results`} className="group block rounded-[1.75rem] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500">
        <dl className="grid gap-2 overflow-hidden rounded-[1.75rem] text-white @2xl/main:auto-cols-fr @2xl/main:grid-flow-col @2xl/main:gap-0">
          {steps.map((step, index) => (
            <div key={step.label} className={cn("relative flex flex-col rounded-[1.35rem] px-5 py-4 @2xl/main:rounded-none @2xl/main:py-6", index ? "@2xl/main:pl-11" : "@2xl/main:pl-7", step.tone)}>
              <dt className="text-base font-medium">{step.label}</dt>
              <dd className="mt-2 font-heading text-[2.6rem] leading-none font-semibold tracking-[-0.055em] tabular-nums @4xl/main:text-[3.6rem]">{step.value}</dd>
              <dd className="mt-2.5 text-sm text-white/90">{step.hint}</dd>
              {index ? (
                <span aria-hidden className="absolute top-1/2 -left-5 hidden size-10 -translate-y-1/2 place-items-center rounded-full bg-white text-[#4f26c6] shadow-[0_10px_20px_-10px_rgb(20_8_60/.7)] @2xl/main:grid">
                  <ChevronRight className="size-5" />
                </span>
              ) : null}
            </div>
          ))}
        </dl>
      </Link>
      {totals.since ? <p className="mt-2 text-sm text-muted-foreground">The {totals.campaigns.length === 1 ? "ad you launched" : `${totals.campaigns.length} ads you launched`}, since {longDay(totals.since, timezone)}. {showMoney ? "Spend and earnings come from different records, so one is not taken from the other." : ""}</p> : null}
    </section>
  );
}

/** One campaign as a line: its ad, where it stands, and the one press it needs. */
export function CampaignLine({ row, detail }: { row: CampaignRow; detail?: ReactNode }) {
  const look = STANDING[row.state];
  return (
    <Link href={campaignPath(row.id)} className="group flex min-w-0 items-center gap-3.5 rounded-2xl p-2 hover:bg-state-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:p-2.5">
      <AdThumb picture={row.ad?.picture ?? null} room={roomOfGoal(row.channel, row.goal)} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-semibold tracking-[-0.015em] text-strong">{row.name}</span>
        <span className="block truncate text-sm text-muted-foreground">
          <BrandMark words={row.channelWords} className="mr-1.5 -mt-0.5 inline-flex align-middle" />
          {detail ?? row.channelWords}
        </span>
        <Standing state={row.state} className="mt-1.5 h-6 sm:hidden" />
      </span>
      <Standing state={row.state} className="hidden sm:inline-flex" />
      <span className="shrink-0 text-sm font-semibold text-brand-300">{look.press}</span>
    </Link>
  );
}

/** What needs a person, most pressing first. Nothing pressing: nothing shown. */
function NeedsYou({ overview, canWork }: { overview: MarketingOverview; canWork: boolean }) {
  const { timezone } = useCompany();
  const now = useNow();
  const c = overview.counts;
  const updated = (row: CampaignRow) => `${row.channelWords}${now ? `, updated ${whenLabel(row.updatedAt, now, timezone)}` : ""}`;
  const by = (state: CampaignRow["state"]) => overview.campaigns.filter((row) => row.state === state);
  const waiting = by("in_review");
  const ready = by("approved");
  const drafts = by("draft");
  const reason = reasonOf(overview.access.agent);
  const notes: { id: string; title: string; detail: ReactNode; href?: string; press?: string }[] = [];
  for (const review of overview.reviews) notes.push({ id: `week-${review.id}`, title: `${review.campaign}: ${VERDICT_WORDS[review.verdict] ?? review.verdict}`, detail: `Weekly review, week of ${review.week}. ${review.recommendation}`, href: `${campaignPath(review.campaignId)}?stage=results`, press: "Read it" });
  if (!overview.setup.done) notes.push({ id: "setup", title: "Confirm Marketing's Playbook", detail: "Your services, areas and offer limits are filled in from your records. Check them, and confirm any claim an ad may make.", href: `${MARKETING_PATH}/setup`, press: "Open it" });
  if (!overview.drafterReady && canWork) notes.push({ id: "writer", title: "Marketing can't draft on this deployment", detail: "Its writer isn't connected. You can still write every part yourself." });
  if (reason && overview.access.workspace.ok && !isPaused(overview.access.agent)) notes.push({ id: "agent", title: "Marketing can't start its own work", detail: reason });
  if (!waiting.length && !ready.length && !drafts.length && !notes.length) return null;
  const more = (state: "in_review" | "approved" | "draft", shown: number) => c[state] - shown;
  const hidden = more("in_review", waiting.length) + more("approved", ready.length) + more("draft", drafts.length);
  const headline = c.in_review ? `${plural(c.in_review, "ad")} waiting for your yes` : c.approved ? `${plural(c.approved, "ad")} ready for you to launch` : c.draft ? `${plural(c.draft, "ad")} to finish` : "Needs you";
  return (
    <section aria-labelledby="marketing-needs" className="grid gap-3">
      <h2 id="marketing-needs" className="font-heading type-section text-strong">
        {headline}
      </h2>
      <div className="rounded-[1.75rem] border border-border bg-card p-1.5 shadow-(--elevation-xs) sm:p-2">
        <ul className="grid gap-0.5">
          {[...waiting, ...ready, ...drafts].map((row) => (
            <li key={row.id} data-attention={row.state}>
              <CampaignLine row={row} detail={updated(row)} />
            </li>
          ))}
          {notes.map((note) => (
            <li key={note.id} data-attention={note.id} className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-2xl p-2 sm:flex-nowrap sm:p-2.5">
              <span aria-hidden className="grid size-14 shrink-0 place-items-center rounded-2xl bg-warning/12 text-warning-foreground">
                <AlertTriangle className="size-5" />
              </span>
              <span className="min-w-0 flex-1 basis-48">
                <span className="block text-base font-semibold tracking-[-0.015em] text-strong">{note.title}</span>
                <span className="block text-sm text-muted-foreground">{note.detail}</span>
              </span>
              {note.href ? (
                <Button variant="outline" size="sm" className="max-sm:h-11 max-sm:w-full" render={<Link href={note.href} />}>
                  {note.press}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
      {hidden > 0 ? <OpenLink href={`${MARKETING_PATH}/campaigns`}>{`${hidden} more in Campaigns`}</OpenLink> : null}
      {ready.length ? <p className="text-sm text-muted-foreground">You launch it. An ad runs only from an ad account you connected, inside an ad-spend authorization from the Owner and its daily limit.</p> : null}
    </section>
  );
}

function Idea({ card, canWork, busy, start, run }: { card: Opportunity; canWork: boolean; busy: boolean; start: Start; run: (work: () => Promise<unknown>) => Promise<unknown> }) {
  const { companyId } = useCompany();
  const handOff = useMutation(api.marketing.handOff);
  const [asked, setAsked] = useState(false);
  const Icon = card.tone === "caution" ? AlertTriangle : Lightbulb;
  return (
    <li className="grid content-start gap-2.5 rounded-[1.35rem] border border-border bg-card p-4">
      <h3 className="flex items-start gap-2.5 text-base leading-snug font-semibold tracking-[-0.015em] text-strong">
        <Icon aria-hidden className={cn("mt-0.5 size-4.5 shrink-0", card.tone === "caution" ? "text-warning-foreground" : "text-brand-300")} />
        {card.title}
      </h3>
      <p className="text-sm text-foreground">{card.why}</p>
      <ul className="grid gap-1.5" aria-label="Evidence">
        {card.evidence.map((finding) => (
          <li key={finding.statement} className="flex items-start gap-2 text-xs text-muted-foreground">
            <BasisTag basis={finding.basis} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{finding.statement}</span>
          </li>
        ))}
      </ul>
      {(card.start || card.handOff) && canWork ? (
        <div className="mt-1 flex flex-wrap gap-2">
          {card.start ? (
            <Button size="sm" variant="outline" loading={busy} onClick={() => void start(card.start!)} className="max-sm:h-11">
              Build this campaign
            </Button>
          ) : null}
          {card.handOff ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={asked}
              className="max-sm:h-11"
              onClick={() =>
                void run(async () => {
                  await handOff({ companyId, to: card.handOff!.to, request: card.handOff!.request, evidence: card.evidence.map((e) => e.statement) });
                  setAsked(true);
                })
              }
            >
              <Users className="size-3.5" aria-hidden />
              {asked ? "Asked" : `Ask ${card.handOff.to === "recruiter" ? "Recruiter" : card.handOff.to === "retention" ? "Retention" : "Dispatch"}`}
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

type Part = "ideas" | "done" | "works";

export function MarketingHome({ overview, canWork, actions, heading, children }: { overview: MarketingOverview; canWork: boolean; actions?: ReactNode; /** Under another page's title, as an h2. */ heading?: "h1" | "h2"; /** What sits between who needs a person and the doors, such as the chat. */ children?: ReactNode }) {
  const { companyId, timezone } = useCompany();
  const router = useRouter();
  const now = useNow();
  const create = useMutation(api.marketing.createCampaign);
  const execution = useQuery(api.marketingExecution.overview, { companyId });
  const totals = useTotals();
  const { busy, error, run } = useRun();
  const [part, setPart] = useState<Part | null>(null);
  const c = overview.counts;
  const start: Start = (input = {}) =>
    run(async () => {
      const id = await create({ companyId, ...(input.goal ? { goal: input.goal } : {}), ...(input.serviceKind ? { serviceKind: input.serviceKind } : {}), ...(input.postalCodes?.length ? { postalCodes: input.postalCodes } : {}) });
      router.push(campaignPath(id));
    });
  const active = overview.runs.filter((row) => row.state === "queued" || row.state === "running");
  const done = overview.runs.filter((row) => !active.includes(row) && now > 0 && now - (row.finishedAt ?? row.queuedAt) <= WEEK_MS);
  const room = (overview.ahead ?? []).slice(0, 7).filter((day) => day.room === "fits").length;
  const all = c.draft + c.in_review + c.approved + c.launched + c.ended + c.archived;
  const title = room > 0 ? `Room on ${plural(room, "day")} this week.` : overview.ahead?.length ? "The week is full." : all ? `${plural(c.launched, "ad")} launched.` : "No ads yet.";
  const { planned, approved, posted } = overview.content;
  const launches = useQuery(api.marketingLaunches.home, { companyId });
  const canPublish = execution ? Object.values(execution.targets).some((target) => target.ok) : null;
  const door = (id: Part) => ({ onPress: () => setPart((current) => (current === id ? null : id)), expanded: part === id, current: part === id });
  const ideas = overview.opportunities.length;
  const parts = useRef<HTMLDivElement>(null);
  const why = () => {
    setPart("ideas");
    requestAnimationFrame(() => parts.current?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
  };
  return (
    <div className="grid min-w-0 gap-6">
      <div className="min-w-0">
        <Headline heading={heading} className="mb-5" over={`Marketing, the next 7 days${isPaused(overview.access.agent) ? ". Paused" : ""}`} title={title} actions={actions} />
        <FormError message={error} />
        <Lead launching={launches?.open ?? false} overview={overview} canWork={canWork} busy={busy} start={start} onWhy={why} />
      </div>

      <StopAdvertising />
      <NeedsYou overview={overview} canWork={canWork} />
      {totals?.campaigns.length ? <MoneyToJobs totals={totals} showMoney={overview.canEdit} /> : null}
      {active.length ? (
        <section aria-labelledby="marketing-working" className="grid gap-3">
          <h2 id="marketing-working" className="font-heading type-section text-strong">
            Working on now
          </h2>
          <div className="grid gap-3 @3xl/main:grid-cols-2">
            {active.map((row) => (
              <div key={row.id} className="grid content-start gap-1">
                <RunTrace title={runTitle(row.kind)} state={row.state} steps={row.steps} error={row.error} />
                {row.campaignId ? <OpenLink href={campaignPath(row.campaignId)}>Open the campaign</OpenLink> : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {children}

      <Doors label="More from Marketing" className="@2xl/main:grid-cols-2 @5xl/main:grid-cols-3">
        {launches?.open || launches?.launches.length ? <Door icon={Rocket} title="Launch ads" href={`${MARKETING_PATH}/launch`} detail={launches?.launches.some((l) => l.state === "on") ? `${launches.launches.filter((l) => l.state === "on").length} on now` : launches?.launches.length ? "Carry on, or plan new ones" : "Say what you want more of"} flag={launches?.launches.some((l) => l.state === "attention") ? "Needs you" : null} /> : null}
        <Door icon={Megaphone} title="Campaigns" href={`${MARKETING_PATH}/campaigns`} detail={all ? [c.launched ? `${c.launched} launched` : null, c.approved ? `${c.approved} ready` : null, c.draft ? plural(c.draft, "draft") : null, c.in_review ? `${c.in_review} waiting` : null].filter(Boolean).join(", ") || "None on the go" : "Nothing yet"} />
        <Door icon={CalendarIcon} title="Posts this month" href={`${MARKETING_PATH}/content-creative?view=plan&month=${overview.content.month}`} detail={planned + approved + posted ? `${planned} planned, ${approved} approved, ${posted} posted` : "None planned"} flag={canPublish === false && planned + approved > 0 ? "Not connected" : null} />
        <Door icon={Palette} title="Creative Studio" href={`${MARKETING_PATH}/content-creative`} detail="Your photos, and what ads may use" />
        <Door icon={Lightbulb} title="Worth marketing now" detail={ideas ? plural(ideas, "idea") + " from your records" : "Not enough in your records yet"} {...door("ideas")} />
        <Door icon={CheckCircle2} title="What Marketing did" detail={done.length ? `${plural(done.length, "thing")} in the last 7 days` : "Nothing in the last 7 days"} {...door("done")} />
        <Door icon={Sparkles} title="What has worked" detail="For cleaning companies like yours" {...door("works")} />
      </Doors>
      {canPublish === false && part === null ? (
        <p className="text-sm text-muted-foreground">
          Publishing isn&apos;t connected, so approved posts can&apos;t be published from here yet. Planning and drafting still work. <OpenLink href={`${MARKETING_PATH}/content-creative?view=publishing`}>Connect a page</OpenLink>
        </p>
      ) : null}

      <div ref={parts} className="scroll-mt-24 empty:hidden">
        {part === "ideas" ? (
          <section aria-labelledby="marketing-worth" className="grid gap-3">
            <h2 id="marketing-worth" className="font-heading type-section text-strong">
              Worth marketing now
            </h2>
            {ideas ? (
              <ul className="grid gap-3 @3xl/main:grid-cols-2">
                {overview.opportunities.map((card) => (
                  <Idea key={card.id} card={card} canWork={canWork} busy={busy} start={start} run={run} />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Ideas appear when your schedule, services, areas or reviews show something worth acting on.</p>
            )}
          </section>
        ) : null}
        {part === "ideas" && overview.missing.length ? (
          <details className="mt-3 rounded-[1.35rem] border border-dashed border-border px-4 py-2.5 text-sm">
            <summary className="flex min-h-9 cursor-pointer items-center font-medium text-strong">What would make these sharper ({overview.missing.length})</summary>
            <ul className="mt-2 grid list-disc gap-1 pl-5 text-muted-foreground">
              {overview.missing.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </details>
        ) : null}
        {part === "done" ? (
          <Panel title="What Marketing did, the last 7 days" action={<OpenLink href={`${MARKETING_PATH}?view=activity`}>Every step and its cost</OpenLink>}>
            {done.length ? (
              <ul className="grid gap-2 text-sm">
                {done.map((row) => (
                  <li key={row.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <span className="min-w-0">
                      <span className="font-medium text-strong">{runTitle(row.kind)}</span>
                      <span className="text-muted-foreground">
                        {row.state === "failed" ? ", didn't finish" : ", done"} {whenLabel(row.finishedAt ?? row.queuedAt, now, timezone)}
                      </span>
                    </span>
                    {row.campaignId ? <OpenLink href={campaignPath(row.campaignId)}>Open the campaign</OpenLink> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Marketing finished nothing in the last 7 days.</p>
            )}
          </Panel>
        ) : null}
        {part === "works" ? (
          <Panel title="What has worked for cleaning companies like yours">
            <p className="text-sm text-muted-foreground">Selestial&apos;s experience with cleaning companies. It guides drafts; it is not evidence from your own records.</p>
            <ul className="mt-3 grid list-disc gap-1 pl-5 text-sm text-foreground">
              {overview.playbook.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </Panel>
        ) : null}
      </div>
    </div>
  );
}
