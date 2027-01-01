"use client";

/**
 * Marketing › Campaigns: every campaign as its ad (docs/marketing/03-pages.md). The ones a person launched stand on billboards,
 * lit only while the ad platform says they are on; the rest are cards with the one press each needs. Selestial's own
 * status and the platform's are shown apart. A new one starts as a sentence. The Offers view is where promotions live now.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { BrandMark } from "@/components/app/integration-mark";
import { EmptyState } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { Door, Doors, Headline } from "@/components/app/one-answer";
import { useNow } from "@/components/app/use-now";
import { ArrowRight, BarChart3, FolderClosed, Plus, PriceTagIcon, Rocket } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";
import { calendarDate } from "@/lib/app/finance";

import { api } from "../../../../convex/_generated/api";
import { CHANNEL_WORDS, CHANNELS, GOAL_WORDS, GOALS, SERVICE_KIND_WORDS, SERVICE_KINDS, type Channel, type Goal, type ServiceKind } from "../../../../convex/lib/marketing/spec";
import { type Totals, useTotals } from "./home";
import { AdPicture, AdPreview, AdStage, roomFor, roomOfGoal, Standing, STANDING } from "./look";
import { campaignPath, dollars, ManualLaunchNote, MARKETING_PATH, PlatformPill, plural, type CampaignList, type CampaignRow } from "./shared";

const VIEWS = [
  { id: "active", label: "Campaigns" },
  { id: "offers", label: "Offers" },
  { id: "archived", label: "Archived" },
] as const;
type View = (typeof VIEWS)[number]["id"] | "new";

function useView(): [View, (view: View) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const raw = params.get("view");
  const view: View = raw === "offers" || raw === "archived" || raw === "new" ? raw : "active";
  return [view, (next) => router.replace(next === "active" ? pathname : `${pathname}?view=${next}`, { scroll: false })];
}

const chip = "mx-1 inline-block align-middle";

/** A new campaign, said in a sentence. Marketing never picks a goal; the rest is filled in on its own page. */
export function NewCampaign({ onClose }: { onClose: () => void }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const create = useMutation(api.marketing.createCampaign);
  const { busy, error, run } = useRun();
  const [name, setName] = useState("");
  const [goal, setGoal] = useState<Goal | null>(null);
  const [serviceKind, setServiceKind] = useState<ServiceKind | null>(null);
  const [channel, setChannel] = useState<Channel | null>(null);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const id = await create({ companyId, ...(name.trim() ? { name } : {}), ...(goal ? { goal } : {}), ...(serviceKind ? { serviceKind } : {}), ...(channel ? { channel } : {}) });
          router.push(campaignPath(id));
        });
      }}
    >
      <Headline over="New campaign" title="Say what you want more of." />
      <div className="mt-6 grid items-center gap-8 @4xl/main:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] @4xl/main:gap-12">
        <div className="min-w-0">
          <div className="text-xl leading-[2.7] font-medium tracking-[-0.03em] text-strong @2xl/main:text-[1.75rem] @2xl/main:leading-[2.1]">
            Get me{" "}
            <span className={chip}>
              <Select className="h-12 rounded-2xl border-transparent bg-brand-soft text-lg font-semibold tracking-[-0.02em] text-brand-300 @2xl/main:text-xl" aria-label="Goal" value={goal} onValueChange={setGoal} options={GOALS.map((g) => ({ value: g, label: GOAL_WORDS[g] }))} placeholder="choose what" emptyLabel="Choose later" />
            </span>{" "}
            from{" "}
            <span className={chip}>
              <Select className="h-12 rounded-2xl border-transparent bg-brand-soft text-lg font-semibold tracking-[-0.02em] text-brand-300 @2xl/main:text-xl" aria-label="Service" value={serviceKind} onValueChange={setServiceKind} options={SERVICE_KINDS.map((k) => ({ value: k, label: SERVICE_KIND_WORDS[k] }))} placeholder="any work we do" emptyLabel="Choose later" />
            </span>
            <span className="-ml-1">.</span> Use{" "}
            <span className={chip}>
              <Select className="h-12 rounded-2xl border-transparent bg-brand-soft text-lg font-semibold tracking-[-0.02em] text-brand-300 @2xl/main:text-xl" aria-label="Channel" value={channel} onValueChange={setChannel} options={CHANNELS.map((c) => ({ value: c, label: CHANNEL_WORDS[c] }))} placeholder="choose where" emptyLabel="Choose later" />
            </span>
            <span className="-ml-1">.</span>
          </div>
          <label className="mt-5 grid max-w-md gap-1.5 text-sm font-medium text-strong">
            Name it, if you like
            <TextInput value={name} onChange={(event) => setName(event.target.value)} maxLength={120} placeholder="A name is made for you if you leave this blank" />
          </label>
          <div className="mt-6 flex flex-wrap items-center gap-2.5">
            <Button type="submit" size="lg" variant="primary" loading={busy} className="max-sm:flex-1">
              Make the ad <ArrowRight className="size-4" aria-hidden />
            </Button>
            <Button type="button" size="lg" variant="ghost" onClick={onClose}>
              Not now
            </Button>
          </div>
          <FormError message={error} />
          <p className="mt-3 text-sm text-muted-foreground">Next you set the offer, the area and the budget. Nothing runs or spends until you say so. One channel per campaign, so each has its own results.</p>
        </div>
        <AdStage>
          <AdPreview channel={channel ?? "meta_to_booking"} ad={{ text: "", headline: "", description: "", button: null, keyword: "", dailyCents: null, host: "", picture: null }} room={roomFor(channel, serviceKind)} />
        </AdStage>
      </div>
    </form>
  );
}

const on = (row: CampaignRow) => row.platform.status === "active";

/** Billboards for what a person launched. Lit means the platform reports it on; dark means it doesn't, or isn't known. */
function Billboards({ rows, totals, now, timezone }: { rows: CampaignRow[]; totals: Totals | undefined; now: number; timezone: string }) {
  return (
    <section aria-label="Launched by you" className="relative isolate overflow-hidden rounded-[1.75rem] bg-[linear-gradient(180deg,#22105c,#5a30cf_64%,#9d7bf0)] px-4 pt-5 sm:px-8 sm:pt-7">
      <span aria-hidden className="absolute inset-x-0 bottom-0 -z-10 h-28 bg-[repeating-linear-gradient(90deg,#3f1da3_0_3.5rem,transparent_3.5rem_5rem)] opacity-60" />
      <span aria-hidden className="absolute inset-x-0 bottom-0 -z-10 h-9 bg-[#32157f]" />
      <ul className="-mx-4 flex snap-x scroll-px-4 gap-7 overflow-x-auto px-6 pt-3 [scrollbar-width:none] sm:-mx-8 sm:gap-10 sm:px-10 [&::-webkit-scrollbar]:hidden">
        {rows.map((row) => {
          const lit = on(row);
          const result = totals?.campaigns.find((c) => c.id === row.id);
          return (
            <li key={row.id} className="flex w-[15.5rem] shrink-0 snap-start flex-col pt-4 sm:w-[20rem]">
              <Link href={campaignPath(row.id)} className="group block rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
                <span className="relative block">
                  {lit ? (
                    <span aria-hidden className="absolute -top-4 right-0 left-0 flex justify-around">
                      {[0, 1].map((lamp) => (
                        <span key={lamp} className="block h-4 w-1 bg-white/80 before:block before:size-3.5 before:-translate-x-[.32rem] before:-translate-y-1.5 before:rounded-full before:bg-[#ffe28a] before:shadow-[0_0_18px_6px_rgb(255_226_138/.55)]" />
                      ))}
                    </span>
                  ) : null}
                  <AdPicture picture={row.ad?.picture ?? null} room={roomOfGoal(row.channel, row.goal)} quiet className={cn("aspect-[4/3] w-full rounded-xl ring-[7px] transition-transform group-hover:-translate-y-0.5 motion-reduce:transition-none", lit ? "ring-white" : "ring-[#7a5fd0] brightness-[.62] saturate-[.7]")} />
                </span>
                <span className="mt-4 block rounded-xl bg-[#1d0c52]/92 px-3 py-2.5 text-white">
                  <span className="block truncate text-base font-semibold tracking-[-0.015em]">{row.name}</span>
                  <span className="block text-sm text-white/88">{result ? `${plural(result.booked, "job")} booked${result.costPerBookedCents !== null ? `, ${dollars(result.costPerBookedCents)} each` : ""}` : row.channelWords}</span>
                  <span className="mt-1 block text-xs text-white/80">
                    Launched by you. {lit ? "The platform says it's on" : `Platform: ${row.platform.words}`}
                    {row.platform.checkedAt && now ? `, checked ${whenLabel(row.platform.checkedAt, now, timezone)}` : ""}. Tracking code <code className="font-mono">{row.trackingCode}</code>
                  </span>
                </span>
              </Link>
              <span aria-hidden className="mx-auto flex min-h-14 w-3/5 flex-1 justify-between">
                <span className="w-2.5 bg-[#1d0c52]" />
                <span className="w-2.5 bg-[#1d0c52]" />
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function AdCard({ row, now, timezone, lead }: { row: CampaignRow; now: number; timezone: string; lead: boolean }) {
  const look = STANDING[row.state];
  return (
    <Link
      href={campaignPath(row.id)}
      className={cn("group flex h-full min-w-0 overflow-hidden rounded-[1.75rem] border bg-card shadow-(--elevation-xs) transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-[0_22px_40px_-26px_rgb(43_24_102/.6)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none motion-reduce:hover:translate-y-0 @md/main:flex-col", lead ? "border-brand-500 ring-2 ring-brand-500/50" : "border-border")}
    >
      <span className="relative w-28 shrink-0 @md/main:w-full">
        <AdPicture picture={row.ad?.picture ?? null} room={roomOfGoal(row.channel, row.goal)} quiet className="h-full w-full @md/main:aspect-[4/3] @md/main:h-auto" />
        <Standing state={row.state} className="absolute top-3 left-3 hidden @md/main:inline-flex" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col p-3.5 @md/main:p-4.5">
        <Standing state={row.state} className="mb-2 self-start @md/main:hidden" />
        <span className="line-clamp-2 text-lg leading-tight font-semibold tracking-[-0.025em] text-strong [overflow-wrap:anywhere]">{row.name}</span>
        <span className="mt-1 text-sm text-muted-foreground">
          <BrandMark words={row.channelWords} className="mr-1.5 -mt-0.5 inline-flex align-middle" />
          {row.channelWords}
          {row.ad?.dailyCents ? `, ${dollars(row.ad.dailyCents)} a day planned` : ""}
        </span>
        <span className="mt-1 text-xs text-muted-foreground">
          {row.version ? `Version ${row.version.number}${row.version.origin === "agent" ? ", drafted by Marketing" : ""}` : "Nothing written yet"}
          {now ? `, updated ${whenLabel(row.updatedAt, now, timezone)}` : ""}
        </span>
        <span className="mt-1 text-xs text-muted-foreground">
          Tracking code <code className="font-mono text-strong">{row.trackingCode}</code>
        </span>
        {row.state === "launched" || row.state === "ended" ? (
          <span className="mt-2">
            <PlatformPill platform={row.platform} now={now} />
          </span>
        ) : null}
        <span className="min-h-3.5 flex-1" />
        <span className={cn("inline-flex h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold @md/main:w-full", lead || row.state === "approved" ? "ui-btn-primary bg-brand-500 text-white" : "bg-brand-soft text-brand-300")}>{look.press}</span>
      </span>
    </Link>
  );
}

const ORDER: Record<CampaignRow["state"], number> = { in_review: 0, approved: 1, launched: 2, draft: 3, ended: 4, archived: 5 };

export function CampaignsScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const [view, setView] = useView();
  const list = useStableQuery(api.marketing.campaigns, { companyId, view: view === "archived" ? "archived" : "active" });
  const totals = useTotals();
  const canWork = Boolean(list?.canEdit && list.access.ok);
  const launches = useQuery(api.marketingLaunches.home, { companyId });
  if (view === "new" && (!list || canWork)) return <NewCampaign onClose={() => setView("active")} />;

  const rows = [...(list?.campaigns ?? [])].sort((a, b) => ORDER[a.state] - ORDER[b.state]);
  const count = (state: CampaignRow["state"]) => rows.filter((row) => row.state === state).length;
  const launched = rows.filter((row) => row.state === "launched");
  const lit = launched.filter(on).length;
  const cards = view === "active" ? rows.filter((row) => row.state !== "launched" && row.state !== "ended") : rows;
  const ended = view === "active" ? rows.filter((row) => row.state === "ended") : [];
  const offers = rows.filter((row) => (row as CampaignList["campaigns"][number]).offer).length;
  const title = !list
    ? "Campaigns"
    : view === "archived"
      ? rows.length
        ? `${rows.length} put away.`
        : "Nothing archived."
      : view === "offers"
        ? offers
          ? `${plural(offers, "offer")} on the go.`
          : "No offers yet."
        : count("in_review")
          ? `${plural(count("in_review"), "ad")} need${count("in_review") === 1 ? "s" : ""} your yes.`
          : count("approved")
            ? `${plural(count("approved"), "ad")} ready to launch.`
            : lit
              ? `${plural(lit, "ad")} running.`
              : launched.length
                ? `${plural(launched.length, "ad")} launched by you.`
                : rows.length
                  ? `${plural(rows.length, "ad")} in the works.`
                  : "No ads yet.";

  return (
    <>
      <Headline
        over="Campaigns"
        title={title}
        className="mb-6"
        actions={
          <>
            <div role="tablist" aria-label="Campaign views" className={trayGroup}>
              {VIEWS.map((option) => (
                <button key={option.id} type="button" role="tab" aria-selected={view === option.id} onClick={() => setView(option.id)} className={cn("inline-flex h-10 items-center rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-3 text-sm font-medium sm:h-9", view === option.id ? trayOn : "text-muted-foreground hover:text-strong")}>
                  {option.label}
                </button>
              ))}
            </div>
            {canWork ? (
              <>
                {launches?.open ? (
                  <Button variant="primary" render={<Link href={`${MARKETING_PATH}/launch`} />} className="max-sm:h-11">
                    <Rocket className="size-4" aria-hidden /> Launch or reuse
                  </Button>
                ) : null}
                <Button variant={launches?.open ? "outline" : "primary"} onClick={() => setView("new")} className="max-sm:h-11">
                  <Plus className="size-4" aria-hidden /> New campaign
                </Button>
              </>
            ) : null}
          </>
        }
      />
      <div className="grid gap-5">
        {list && !list.access.ok ? <p className="rounded-xl border border-warning/40 bg-warning/5 px-3.5 py-3 text-sm text-strong">{list.access.reason}</p> : null}
        {!list ? (
          <div className="grid gap-4 @2xl/main:grid-cols-3" aria-busy="true" aria-label="Loading campaigns">
            {[0, 1, 2].map((key) => (
              <Skeleton key={key} className="h-72 rounded-[1.75rem]" />
            ))}
          </div>
        ) : view === "offers" ? (
          <Offers campaigns={list.campaigns} />
        ) : rows.length === 0 ? (
          <EmptyState
            art="megaphone"
            title={view === "archived" ? "Nothing archived" : "No campaigns yet"}
            detail={view === "archived" ? "Campaigns you archive stay here, readable, with their versions and results." : "Say what you want more of and Marketing drafts the ad from your own records. You read it, change it and decide."}
            action={
              view !== "archived" && canWork ? (
                <Button size="sm" onClick={() => setView("new")}>
                  <Plus className="size-4" aria-hidden /> Build my first campaign
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            {view === "active" && launched.length ? <Billboards rows={launched} totals={totals} now={now} timezone={timezone} /> : null}
            {cards.length ? (
              <ul className="grid gap-4 @md/main:grid-cols-2 @3xl/main:grid-cols-3 @6xl/main:grid-cols-4">
                {cards.map((row, index) => (
                  <li key={row.id} className="min-w-0">
                    <AdCard row={row} now={now} timezone={timezone} lead={index === 0 && row.state === "in_review"} />
                  </li>
                ))}
              </ul>
            ) : null}
            {ended.length ? (
              <section aria-label="Ended" className="grid gap-3">
                <h2 className="font-heading type-section text-strong">Ended</h2>
                <ul className="grid gap-4 @md/main:grid-cols-2 @3xl/main:grid-cols-3 @6xl/main:grid-cols-4">
                  {ended.map((row) => (
                    <li key={row.id} className="min-w-0">
                      <AdCard row={row} now={now} timezone={timezone} lead={false} />
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        )}
        {view === "active" && list && rows.length ? (
          <Doors label="More about campaigns" className="@2xl/main:grid-cols-3">
            <Door icon={PriceTagIcon} title="Offers" detail={offers ? `${offers} in your campaigns` : "None written yet"} href={`${MARKETING_PATH}/campaigns?view=offers`} />
            <Door icon={BarChart3} title="Results" detail={launched.length ? "What each ad led to" : "Start once you launch one"} href={`${MARKETING_PATH}/results`} />
            <Door icon={FolderClosed} title="Archived" detail="Put away, still readable" href={`${MARKETING_PATH}/campaigns?view=archived`} />
          </Doors>
        ) : null}
        <ManualLaunchNote />
      </div>
    </>
  );
}

function Offers({ campaigns }: { campaigns: CampaignList["campaigns"] }) {
  const withOffers = campaigns.filter((c) => c.offer);
  if (!withOffers.length) return <EmptyState art="pricing" title="No offers yet" detail="An offer is part of a campaign: a dollar amount off the first clean, a recurring-plan discount, a free add-on, or a fast quote. Build a campaign and choose its offer there." />;
  return (
    <ul className="grid gap-4 @2xl/main:grid-cols-2 @4xl/main:grid-cols-3">
      {withOffers.map((c) => {
        const o = c.offer!;
        const value = o.amountCents !== null ? `${dollars(o.amountCents)} off` : o.percent !== null ? `${o.percent}% off` : o.addOn ? `Free ${o.addOn}` : null;
        return (
          <li key={c.id}>
            <Link href={`${campaignPath(c.id)}?stage=offer`} className="flex h-full flex-col rounded-[1.75rem] border border-border bg-card p-5 shadow-(--elevation-xs) hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
              <span className="font-heading text-[2rem] leading-none font-semibold tracking-[-0.05em] text-strong [overflow-wrap:anywhere]">{value ?? o.kindWords ?? "Offer"}</span>
              {o.headline ? <span className="mt-2.5 text-base leading-snug font-medium text-strong">{o.headline}</span> : null}
              <span className="mt-1.5 text-sm text-muted-foreground">
                {c.name}
                {o.expiresOn ? `, until ${calendarDate(o.expiresOn)}` : ", no end date"}
              </span>
              {o.terms ? <span className="mt-3 text-sm text-foreground [overflow-wrap:anywhere]">Terms: {o.terms}</span> : <span className="mt-3 text-sm text-warning-foreground">No terms written yet</span>}
              <Standing state={c.state} className="mt-4 self-start" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
