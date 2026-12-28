"use client";

/**
 * One campaign (docs/marketing/03-pages.md). A draft opens as a sentence, each part of it a press away, with the ad beside it as a customer
 * will see it. Its stages are four steps, what, offer, where and the ad, and then your yes. Once approved it opens on
 * launching, and once launched on how it is doing. Every stage keeps its own address (`?stage=`). Selestial's status and
 * the platform's are shown apart. Approval makes the launch package; it launches nothing.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { BrandMark } from "@/components/app/integration-mark";
import { ActionMenu } from "@/components/app/clients/menu";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Door, Doors, Headline, onViolet, onVioletQuiet, VioletPanel } from "@/components/app/one-answer";
import { useNow } from "@/components/app/use-now";
import { AlertTriangle, ArrowLeft, BarChart3, ChatIcon, Check, CheckCircle2, CircleDashed, Hand, HistoryIcon, MapPin, Megaphone, MessagesSquare, Palette, PenLine, Rocket, RotateCcw, ShieldCheck, Sparkles, PriceTagIcon, Users, Wallet, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { longDay, whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CHANNEL_WORDS, CHANNELS, GOAL_WORDS, META_CTA_WORDS, SERVICE_KIND_WORDS, STAGES, type Channel, type Stage } from "../../../../convex/lib/marketing/spec";
import { MarketingChat } from "./chat";
import { CampaignResults } from "./campaign-results";
import { RunInGoogleAds, SpendingLimit } from "./execution";
import { LaunchPackageView, RecordLaunch } from "./launch";
import { MetaReadiness, RunInMeta } from "./meta-launch";
import { AdPreview, AdStage, AdThumb, type Ad, type Room, roomFor, Standing } from "./look";
import { CampaignStatePill, campaignPath, dollars, MARKETING_PATH, ManualLaunchNote, PlatformPill, plural, reasonOf, RunTrace, type CampaignDetail, type RunStep } from "./shared";
import { AudienceStage, ChannelStage, CreativeStage, GoalStage, LiveAd, OfferStage, TrackingStage, type LiveChange } from "./stage-forms";

type Tab = Stage | "start" | "launch" | "results" | "limit" | "versions";

const MARK_WORDS: Record<string, string> = { empty: "Not started", drafted: "Drafted by Marketing", edited: "Edited by you", complete: "Complete" };

/** The seven stages as the four things a person decides. Your yes is the review stage, on its own page. */
const STEPS: { id: string; label: string; stages: { id: Stage; label: string; question: string }[] }[] = [
  { id: "what", label: "What", stages: [{ id: "goal", label: "The work", question: "What do you want more of?" }, { id: "audience", label: "Who sees it", question: "Who should see it?" }] },
  { id: "offer", label: "Offer", stages: [{ id: "offer", label: "Offer", question: "What are you offering?" }] },
  { id: "where", label: "Where", stages: [{ id: "channel", label: "Place and budget", question: "Where does it run, and for how much?" }, { id: "tracking", label: "When someone answers", question: "What happens when someone answers?" }] },
  { id: "ad", label: "The ad", stages: [{ id: "creative", label: "Words and picture", question: "What would stop them scrolling?" }] },
];
const ORDER: Stage[] = STEPS.flatMap((step) => step.stages.map((stage) => stage.id));
const NEXT_WORDS: Record<Stage, string> = { goal: "the work", audience: "who sees it", offer: "the offer", channel: "place and budget", tracking: "when someone answers", creative: "words and picture", review: "read it through" };

const opensOn = (state: CampaignDetail["campaign"]["state"]): Tab => (state === "launched" || state === "ended" ? "results" : state === "approved" ? "launch" : state === "in_review" ? "review" : "start");

function useTab(detail: CampaignDetail | undefined): [Tab, (tab: Tab) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const raw = params.get("stage");
  const known = [...STAGES, "start", "launch", "results", "limit", "versions"] as string[];
  const tab = (raw && known.includes(raw) ? raw : detail ? opensOn(detail.campaign.state) : "start") as Tab;
  return [tab, (next) => router.push(`${pathname}?stage=${next}`)];
}

export function CampaignBuilder({ campaignId }: { campaignId: Id<"marketingCampaigns"> }) {
  const { companyId } = useCompany();
  const detail = useStableQuery(api.marketing.campaign, { companyId, campaignId });
  const [tab, setTab] = useTab(detail);
  if (detail === undefined)
    return (
      <div className="grid gap-5" aria-busy="true" aria-label="Loading the campaign">
        <h1 className="sr-only">Campaign</h1>
        <Skeleton className="h-14 w-72 rounded-2xl" />
        <Skeleton className="h-96 rounded-[1.75rem]" />
      </div>
    );
  return <Workspace detail={detail} campaignId={campaignId} tab={tab} setTab={setTab} />;
}

type ViewProps = { detail: CampaignDetail; campaignId: Id<"marketingCampaigns">; canEdit: boolean; room: Room; go: (tab: Tab) => void };

function Workspace({ detail, campaignId, tab, setTab }: { detail: CampaignDetail; campaignId: Id<"marketingCampaigns">; tab: Tab; setTab: (tab: Tab) => void }) {
  const { timezone } = useCompany();
  const now = useNow();
  const [chat, setChat] = useState(false);
  const c = detail.campaign;
  const current = detail.current;
  const canEdit = detail.canEdit && detail.access.workspace.ok && c.state !== "archived";
  const latest = detail.runs[0] ?? null;
  const showRun = latest && (latest.state === "queued" || latest.state === "running" || (latest.finishedAt && now && now - latest.finishedAt < 10 * 60_000));
  const stages = current?.stages;
  const room = roomFor(stages?.channel.channel ?? c.channel, stages?.goal.serviceKind);
  const view: ViewProps = { detail, campaignId, canEdit, room, go: setTab };
  const inSteps = (ORDER as string[]).includes(tab);
  const home = opensOn(c.state);
  return (
    <>
      <header className="mb-5 flex flex-wrap items-center gap-x-3.5 gap-y-3">
        <Link href={tab === home ? `${MARKETING_PATH}/campaigns` : campaignPath(campaignId)} aria-label={tab === home ? "Campaigns" : `Back to ${c.name}`} className="grid size-11 shrink-0 place-items-center rounded-xl text-muted-foreground hover:bg-state-hover hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <AdThumb picture={detail.ad?.picture ?? null} room={room} />
        <div className="min-w-0 flex-1 basis-44">
          <h1 className="truncate text-xl leading-tight font-semibold tracking-[-0.03em] text-strong">{c.name}</h1>
          <p className="line-clamp-2 text-sm text-muted-foreground">
            <BrandMark words={c.channelWords} className="mr-1.5 -mt-0.5 inline-flex align-middle" />
            {c.channelWords}. Tracking code <code className="font-mono text-strong">{c.trackingCode}</code>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {c.state === "launched" || c.state === "ended" ? (
            <>
              <CampaignStatePill state={c.state} words={c.stateWords} />
              <PlatformPill platform={c.platform} now={now} />
            </>
          ) : (
            <Standing state={c.state} />
          )}
          <Button variant="outline" size="sm" className="max-sm:h-11" onClick={() => setChat(true)} disabled={!detail.access.workspace.ok}>
            <ChatIcon className="size-4" aria-hidden /> Ask Marketing
          </Button>
          <CampaignMenu detail={detail} campaignId={campaignId} />
        </div>
      </header>
      <div className="grid min-w-0 gap-5">
        {!detail.access.workspace.ok ? <p className="rounded-2xl bg-warning/10 px-4 py-3 text-sm text-strong">{detail.access.workspace.reason}</p> : null}
        {current?.note && current.state === "draft" ? (
          <p className="flex items-start gap-2.5 rounded-2xl bg-warning/10 px-4 py-3 text-sm text-strong">
            <Hand className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
            <span>
              <b className="font-semibold">Sent back to change:</b> {current.note}
            </span>
          </p>
        ) : null}
        {showRun && latest ? <RunCard run={latest} /> : null}

        {!current && !["launch", "results", "versions", "limit"].includes(tab) ? <p className="text-sm text-muted-foreground">This campaign has no version to work on.</p> : null}
        {current && tab === "start" ? <Sentence {...view} /> : null}
        {current && inSteps ? <Steps {...view} tab={tab as Stage} /> : null}
        {current && tab === "review" ? <Review {...view} /> : null}
        {tab === "launch" ? <Launch {...view} timezone={timezone} /> : null}
        {tab === "results" ? <CampaignResults detail={detail} campaignId={campaignId} room={room} timezone={timezone} now={now} onLimit={() => setTab("limit")} /> : null}
        {tab === "limit" ? <SpendingLimit campaignId={campaignId} name={c.name} onDone={() => setTab("launch")} /> : null}
        {tab === "versions" ? <VersionsTab detail={detail} campaignId={campaignId} canEdit={canEdit} now={now} /> : null}

        <MoreAbout {...view} tab={tab} />
      </div>
      <MarketingChat open={chat} onClose={() => setChat(false)} campaignId={campaignId} campaignName={c.name} />
    </>
  );
}

/** The campaign's other pages, wherever you are in it. */
function MoreAbout({ detail, campaignId, tab }: ViewProps & { tab: Tab }) {
  const c = detail.campaign;
  const at = (stage: Tab) => `${campaignPath(campaignId)}?stage=${stage}`;
  const blocks = detail.problems.filter((p) => p.level === "block").length;
  const f = detail.funnel;
  const doors: { id: Tab; icon: LucideIcon; title: string; detail: string; flag?: string | null }[] = [
    { id: "start", icon: Megaphone, title: "The ad", detail: detail.current ? `Version ${detail.current.number}, in one sentence` : "Nothing written yet" },
    { id: "review", icon: CheckCircle2, title: "Your yes", detail: blocks ? `${plural(blocks, "thing")} to fix first` : detail.current?.state === "approved" ? "You approved this version" : "Nothing stops you", flag: blocks ? `${blocks} to fix` : null },
    { id: "launch", icon: Rocket, title: "Launch package", detail: detail.package ? `Ready, from version ${detail.package.version}` : "Made once you approve it" },
    { id: "results", icon: BarChart3, title: "Results", detail: f ? `${plural(f.matched.booked, "job")} booked` : "Start once it is launched" },
    { id: "versions", icon: HistoryIcon, title: "Versions", detail: `${plural(detail.versions.length, "version")} kept` },
  ];
  if (detail.package?.channel === "google_search" && c.state !== "ended" && c.state !== "archived") doors.splice(4, 0, { id: "limit", icon: Wallet, title: "Spending limit", detail: "What Google may spend, and until when" });
  return (
    <Doors label="More about this campaign" className="@2xl/main:grid-cols-2 @5xl/main:grid-cols-3">
      {doors
        // A campaign followed from the ad account was never written here: it has results and nothing else.
        .filter((door) => door.id !== tab && (detail.versions.length > 0 || door.id === "results"))
        .map((door) => (
          <Door key={door.id} icon={door.icon} title={door.title} detail={door.detail} flag={door.flag} href={at(door.id)} />
        ))}
    </Doors>
  );
}

// ── The campaign as one sentence ───────────────────────────────────────────────────────────────────

const chipClass =
  "inline rounded-xl bg-brand-soft box-decoration-clone px-2.5 py-1 text-brand-300 shadow-[inset_0_-2px_0_rgb(122_80_245/.28)] transition-colors hover:bg-brand-500/20 focus-visible:outline-2 focus-visible:outline-brand-500 motion-reduce:transition-none";
const CHANNEL_SHORT: Record<Channel, string> = { meta_lead_form: "Facebook, with a form", meta_to_booking: "Facebook and Instagram", google_search: "Google Search", google_lsa: "Google Local Services", organic: "my own pages, unpaid" };
const GOAL_LINE: Record<string, string> = { more_bookings: "more booked cleanings", more_recurring: "more recurring customers", fill_open_dates: "my open dates filled", new_area: "known in a new area", commercial_accounts: "commercial and office accounts", rental_hosts: "short-term rental hosts", promote_service: "more of one service" };

/** The offer in a few words, from its own fields. */
export function offerWords(offer: NonNullable<CampaignDetail["current"]>["stages"]["offer"]): string | null {
  if (offer.kind === "dollar_off_first" && offer.amountCents) return `${dollars(offer.amountCents)} off the first clean`;
  if (offer.kind === "percent_off_recurring" && offer.percent) return `${offer.percent}% off a recurring plan`;
  if (offer.kind === "free_add_on" && offer.addOn) return `a free ${offer.addOn}`;
  if (offer.kind === "fast_quote") return "a fast quote, no discount";
  if (offer.kind === "none") return "no discount";
  return offer.headline || null;
}

function placeWords(audience: NonNullable<CampaignDetail["current"]>["stages"]["audience"]): string | null {
  const zips = audience.postalCodes.length;
  if (audience.cities.length) return audience.cities.slice(0, 2).join(" and ") + (audience.cities.length > 2 ? ` and ${audience.cities.length - 2} more` : "");
  if (zips) return zips <= 2 ? audience.postalCodes.join(" and ") : `${zips} ZIP codes`;
  return audience.radiusMiles ? `${audience.radiusMiles} miles around` : null;
}

function Sentence({ detail, campaignId, canEdit, room, go }: ViewProps) {
  const { stages } = detail.current!;
  const at = (stage: Stage) => `${campaignPath(campaignId)}?stage=${stage}`;
  const services = stages.goal.serviceKeys.map((key) => detail.services.find((service) => service.key === key)?.name).filter(Boolean);
  const work = services.length ? services.slice(0, 2).join(" and ") + (services.length > 2 ? ` and ${services.length - 2} more` : "") : stages.goal.serviceKind ? SERVICE_KIND_WORDS[stages.goal.serviceKind].toLowerCase() : null;
  const paid = stages.channel.channel !== "organic";
  const daily = stages.channel.dailyBudgetCents;
  const blocks = detail.problems.filter((p) => p.level === "block");
  const chip = (stage: Stage, words: string | null, empty: string) => (
    <Link href={at(stage)} className={cn(chipClass, !words && "bg-transparent text-muted-foreground shadow-[inset_0_0_0_1.5px_rgb(122_80_245/.45)] hover:text-strong")}>
      {words ?? empty}
    </Link>
  );
  const first = blocks[0] ? (blocks[0].stage as Stage) : null;
  return (
    <>
      <div className="grid items-center gap-8 @4xl/main:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] @4xl/main:gap-12">
        <div className="min-w-0">
          <Headline heading="h2" over={detail.current!.origin === "agent" ? `Version ${detail.current!.number}, drafted by Marketing` : `Version ${detail.current!.number}`} title="Say what you want more of." className="mb-0" />
          <p data-campaign-sentence className="mt-5 text-[1.45rem] leading-[1.75] font-medium tracking-[-0.035em] text-strong @2xl/main:text-[1.95rem] @2xl/main:leading-[1.68]">
            Get me {chip("goal", stages.goal.goal ? (GOAL_LINE[stages.goal.goal] ?? GOAL_WORDS[stages.goal.goal]) : null, "choose what")} from {chip("goal", work, "choose the work")} in {chip("audience", placeWords(stages.audience), "choose where")}. Offer {chip("offer", offerWords(stages.offer), "choose an offer")}. Show it on{" "}
            {chip("channel", stages.channel.channel ? CHANNEL_SHORT[stages.channel.channel] : null, "choose a place")}
            {paid ? <> for {chip("channel", daily ? `${dollars(daily)} a day` : null, "choose a budget")}</> : null}.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-2.5">
            {first ? (
              <Button size="lg" variant="primary" className="max-sm:flex-1" onClick={() => go(first)}>
                Finish it: {NEXT_WORDS[first]}
              </Button>
            ) : (
              <Button size="lg" variant="primary" className="max-sm:flex-1" onClick={() => go("review")}>
                Looks right
              </Button>
            )}
            {canEdit ? <DraftButton detail={detail} campaignId={campaignId} /> : null}
          </div>
          <p className="mt-3 text-sm text-muted-foreground">{blocks.length ? `${plural(blocks.length, "thing")} left before you can say yes. ` : ""}Nothing runs or spends until you say so.</p>
        </div>
        <AdStage>
          <AdPreview channel={stages.channel.channel} ad={detail.ad ?? EMPTY} room={room} />
        </AdStage>
      </div>
      <Doors label="Parts of this ad" className="@2xl/main:grid-cols-3">
        <Door icon={Users} title="Who sees it" detail={stages.audience.who || "Not written yet"} href={at("audience")} />
        <Door icon={Palette} title="Words and picture" detail={[stages.creative.primaryTexts.length ? plural(stages.creative.primaryTexts.length, "text") : null, stages.creative.headlines.length ? plural(stages.creative.headlines.length, "headline") : null, stages.creative.assetIds.length ? plural(stages.creative.assetIds.length, "picture") : null].filter(Boolean).join(", ") || "Nothing written yet"} href={at("creative")} />
        <Door icon={MessagesSquare} title="When someone answers" detail={stages.tracking.speedToLeadMinutes ? `Sales replies within ${plural(stages.tracking.speedToLeadMinutes, "minute")}` : "Sales gets every inquiry"} href={at("tracking")} />
      </Doors>
    </>
  );
}

// ── The steps ──────────────────────────────────────────────────────────────────────────────────────

const EMPTY: Ad = { text: "", headline: "", description: "", button: null, keyword: "", dailyCents: null, host: "", picture: null };

function Steps({ detail, campaignId, canEdit, go, tab }: ViewProps & { tab: Stage }) {
  const current = detail.current!;
  const version = `${current.id}:${current.revision}`;
  // What is typed and not saved yet, only for the version it was typed on.
  const [typing, setTyping] = useState<{ on: string; change: LiveChange }>({ on: version, change: {} });
  const change = typing.on === version ? typing.change : {};
  const stages = { ...current.stages, ...change };
  const ad: Ad = {
    ...(detail.ad ?? EMPTY),
    text: stages.creative.primaryTexts[0] ?? "",
    headline: stages.creative.headlines[0] ?? stages.offer.headline,
    description: stages.creative.descriptions[0] ?? "",
    button: stages.creative.cta ? META_CTA_WORDS[stages.creative.cta] : null,
    keyword: stages.creative.keywords[0] ?? "",
    ...("picture" in change ? { picture: change.picture ?? null } : {}),
  };
  const step = STEPS.find((row) => row.stages.some((stage) => stage.id === tab))!;
  const stage = step.stages.find((row) => row.id === tab)!;
  const next = ORDER[ORDER.indexOf(tab) + 1] ?? ("review" as const);
  const locked = current.state === "in_review" ? "This version is waiting for approval." : current.state === "approved" ? `Version ${current.number} is approved.` : null;
  const left = (id: Stage) => detail.problems.filter((p) => p.stage === id && p.level === "block").length;
  const answer: Record<string, string | null> = {
    what: current.stages.goal.serviceKind ? SERVICE_KIND_WORDS[current.stages.goal.serviceKind] : null,
    offer: offerWords(current.stages.offer),
    where: current.stages.channel.channel ? CHANNEL_SHORT[current.stages.channel.channel] : null,
    ad: current.stages.creative.headlines[0] ?? current.stages.creative.primaryTexts[0] ?? null,
  };
  return (
    <div className="grid min-w-0 gap-6">
      <nav aria-label="Steps" className="grid grid-cols-4 gap-1.5 @2xl/main:gap-2.5">
        {STEPS.map((row) => {
          const on = row.id === step.id;
          const blocks = row.stages.reduce((sum, s) => sum + left(s.id), 0);
          const done = row.stages.every((s) => detail.complete[s.id]);
          return (
            <Link
              key={row.id}
              href={`${campaignPath(campaignId)}?stage=${row.stages[0].id}`}
              aria-current={on ? "step" : undefined}
              className={cn(
                "min-w-0 rounded-2xl px-2 py-2.5 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none @2xl/main:px-4 @2xl/main:py-3 @2xl/main:text-left",
                on ? "bg-[linear-gradient(176deg,#7a4df7,#5729d2)] text-white" : done ? "bg-success/12 text-success-foreground hover:bg-success/18" : "bg-brand-500/8 text-muted-foreground hover:bg-brand-500/14 hover:text-strong",
              )}
            >
              <span className="flex items-center justify-center gap-1 text-sm font-semibold @2xl/main:justify-start @2xl/main:text-base">
                {row.label}
                {done && !on ? <Check aria-hidden className="size-3.5" /> : null}
              </span>
              <span className={cn("hidden truncate text-sm @2xl/main:block", on && "text-white/90")}>{answer[row.id] ?? (blocks ? `${blocks} to do` : done ? "Done" : "To do")}</span>
              <span className="sr-only">{done ? ", nothing left to fix" : blocks ? `, ${plural(blocks, "thing")} to fix` : ""}</span>
            </Link>
          );
        })}
      </nav>
      <div className="grid items-start gap-6 @4xl/main:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] @4xl/main:gap-8">
        <section aria-labelledby="stage-title" className="min-w-0">
          <h2 id="stage-title" className="font-heading text-[2rem] leading-[1.05] font-semibold tracking-[-0.045em] text-balance text-strong @2xl/main:text-[2.75rem]">
            {stage.question}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Version {current.number}. {MARK_WORDS[current.marks[tab].state]}
          </p>
          {step.stages.length > 1 ? (
            <nav aria-label={`${step.label}, two parts`} className="mt-4 flex flex-wrap gap-2">
              {step.stages.map((row) => (
                <Link key={row.id} href={`${campaignPath(campaignId)}?stage=${row.id}`} aria-current={row.id === tab ? "page" : undefined} className={cn("inline-flex h-11 items-center gap-1.5 rounded-xl px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 sm:h-10", row.id === tab ? "bg-brand-soft text-brand-300" : "text-muted-foreground hover:bg-state-hover hover:text-strong")}>
                  {row.label}
                  {detail.complete[row.id] ? <Check aria-hidden className="size-3.5 text-success-foreground" /> : null}
                </Link>
              ))}
            </nav>
          ) : null}
          <div className="mt-5 rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-6">
            <LiveAd.Provider value={{ typed: (more) => setTyping((before) => ({ on: version, change: { ...(before.on === version ? before.change : {}), ...more } })), next: { label: next === "review" ? NEXT_WORDS.review : NEXT_WORDS[next], go: () => go(next) } }}>
              <StageEditor key={`${version}:${tab}`} tab={tab} detail={detail} campaignId={campaignId} canEdit={canEdit} locked={locked} />
            </LiveAd.Provider>
          </div>
        </section>
        <AdStage className="@4xl/main:sticky @4xl/main:top-20">
          <AdPreview channel={stages.channel.channel} ad={ad} room={roomFor(stages.channel.channel, stages.goal.serviceKind)} />
        </AdStage>
      </div>
    </div>
  );
}

function StageEditor({ tab, detail, campaignId, canEdit, locked }: { tab: Stage; detail: CampaignDetail; campaignId: Id<"marketingCampaigns">; canEdit: boolean; locked: string | null }) {
  const current = detail.current!;
  const problems = detail.problems.filter((p) => p.stage === tab).map((p) => ({ level: p.level, words: p.words }));
  const props = { campaignId, current, detail, canEdit, locked, problems };
  switch (tab) {
    case "goal":
      return <GoalStage {...props} />;
    case "audience":
      return <AudienceStage {...props} />;
    case "offer":
      return <OfferStage {...props} />;
    case "channel":
      return <ChannelStage {...props} />;
    case "creative":
      return <CreativeStage {...props} />;
    case "tracking":
      return <TrackingStage {...props} />;
    case "review":
      return null;
  }
}

// ── Marketing's draft ──────────────────────────────────────────────────────────────────────────────

function DraftButton({ detail, campaignId }: { detail: CampaignDetail; campaignId: Id<"marketingCampaigns"> }) {
  const { companyId } = useCompany();
  const start = useMutation(api.marketingWork.startDraft);
  const estimate = useQuery(api.billingUsage.estimate, { companyId, task: "campaign_generation", units: 1 });
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const live = detail.runs.some((r) => r.state === "queued" || r.state === "running");
  const agentBlock = reasonOf(detail.access.agent);
  const personStages = STAGES.filter((stage) => detail.current?.marks[stage].by === "person" && detail.current?.marks[stage].state !== "empty");
  const credits = estimate && estimate.ok ? estimate.credits : null;
  return (
    <>
      <Button variant="outline" size="lg" className="max-sm:flex-1" disabled={live || Boolean(agentBlock) || !detail.drafterReady || detail.current?.state === "in_review"} onClick={() => setOpen(true)}>
        <Sparkles className="size-4" aria-hidden /> {live ? "Marketing is drafting…" : "Draft with Marketing"}
      </Button>
      <p className="basis-full text-sm text-muted-foreground">{!detail.drafterReady ? "Marketing's writer isn't connected on this deployment. Fill in the stages yourself." : agentBlock ? agentBlock : detail.current?.state === "in_review" ? "Waiting for approval: approve it or send it back first." : `Fills the stages you haven't written. ${credits !== null ? `${plural(credits, "credit")} when it finishes; nothing if it fails.` : ""}`}</p>
      {message ? (
        <p role="status" className="basis-full text-sm text-strong">
          {message}
        </p>
      ) : null}
      <Modal open={open} onClose={() => setOpen(false)} title="Draft with Marketing" description="Marketing reads your records, setup and confirmed claims and drafts the stages you haven't written. It runs in the background; you can leave this page.">
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const result = await start({ companyId, campaignId, ...(request.trim() ? { request } : {}) });
              setMessage(result.message);
              setOpen(false);
            });
          }}
        >
          <Field label="Anything to tell it" hint="Optional. What you want it to lean on or avoid.">
            <TextArea value={request} onChange={(event) => setRequest(event.target.value)} maxLength={600} />
          </Field>
          {personStages.length ? <p className="text-xs text-muted-foreground">It won&apos;t change what you wrote: {personStages.map((stage) => detail.stageWords[stage].label).join(", ")}.</p> : null}
          <p className="text-xs text-muted-foreground">{credits !== null ? `Uses ${plural(credits, "credit")} from your plan when it finishes, at the Marketing rate. A draft that fails or is stopped before it starts costs nothing.` : "Checking the cost…"}</p>
          <FormError message={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy} disabled={credits === null}>
              Start the draft
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

function RunCard({ run }: { run: CampaignDetail["runs"][number] }) {
  const { companyId } = useCompany();
  const cancel = useMutation(api.marketingWork.cancelRun);
  const { busy, error, run: go } = useRun();
  return (
    <div className="grid gap-1">
      <RunTrace title={run.kind === "campaign_draft" ? "Marketing is drafting this campaign" : "Marketing is working"} state={run.state} steps={run.steps as RunStep[]} error={run.error} result={run.result} onCancel={() => void go(() => cancel({ companyId, runId: run.id }))} cancelling={busy} />
      <FormError message={error} />
    </div>
  );
}

// ── Your yes ───────────────────────────────────────────────────────────────────────────────────────

const REVIEW_CHECKS = [
  { id: "offer_true", label: "The offer and terms are ones Sales will honor" },
  { id: "claims_true", label: "Every claim is true and confirmed: no made-up reviews, results or guarantees" },
  { id: "photos_ok", label: "Real photos have the customer's permission; generated images are labelled" },
  { id: "capacity_ok", label: "We have crews free for the work this could bring" },
];

/** What was checked for you, each from the stage rules: ticked only when nothing in that part stops approval. */
function checkedForYou(detail: CampaignDetail): { icon: LucideIcon; words: string; ok: boolean; stage: Stage }[] {
  const { audience, offer, channel } = detail.current!.stages;
  const ok = (stage: Stage) => !detail.problems.some((p) => p.stage === stage && p.level === "block");
  const place = placeWords(audience);
  const daily = channel.dailyBudgetCents;
  return [
    { icon: MapPin, stage: "audience", ok: ok("audience"), words: place ? `Shown in ${place}` : "Where it is shown isn't set" },
    { icon: PriceTagIcon, stage: "offer", ok: ok("offer"), words: ok("offer") ? `The offer fits your limits${offerWords(offer) ? `: ${offerWords(offer)}` : ""}` : "The offer needs a look" },
    { icon: ShieldCheck, stage: "creative", ok: ok("creative"), words: ok("creative") ? "Says only what you've confirmed" : "The words or picture need a look" },
    { icon: Wallet, stage: "channel", ok: ok("channel"), words: channel.channel === "organic" ? "No ad spend" : daily ? `${dollars(daily)} a day, once you start it` : "No budget planned yet" },
  ];
}

function Review({ detail, campaignId, canEdit, room, go }: ViewProps) {
  const { companyId, timezone } = useCompany();
  const current = detail.current!;
  const save = useMutation(api.marketing.saveStage);
  const submit = useMutation(api.marketing.submitForReview);
  const approve = useMutation(api.marketing.approve);
  const sendBack = useMutation(api.marketing.requestChanges);
  const { busy, error, run } = useRun();
  const [notes, setNotes] = useState(current.stages.review.notes);
  const [checked, setChecked] = useState<string[]>(current.stages.review.checked);
  const [back, setBack] = useState("");
  const [sending, setSending] = useState(false);
  const blocks = detail.problems.filter((p) => p.level === "block");
  const warns = detail.problems.filter((p) => p.level === "warn");
  const dirty = notes !== current.stages.review.notes || JSON.stringify(checked) !== JSON.stringify(current.stages.review.checked);
  const open = current.state === "draft" || current.state === "in_review";
  const yes = () => run(async () => {
    await approve({ companyId, campaignId, versionId: current.id, revision: current.revision });
    go("launch");
  });
  return (
    <div className="grid gap-5">
      <VioletPanel label="Approve this ad" className="grid items-center gap-8 p-5 @md/main:p-8 @4xl/main:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] @4xl/main:gap-14 @4xl/main:p-11">
        <AdPreview channel={current.stages.channel.channel} ad={detail.ad ?? EMPTY} room={room} />
        <div className="min-w-0">
          <h2 className="font-heading text-[2.3rem] leading-[1.03] font-semibold tracking-[-0.05em] text-balance @3xl/main:text-[3.4rem]">{!open ? "You said yes." : blocks.length ? "Almost ready." : "Happy with this ad?"}</h2>
          <ul aria-label="Checked for you" className="mt-6 grid gap-3">
            {checkedForYou(detail).map((row) => (
              <li key={row.stage} className="flex items-center gap-3.5 text-base font-medium @3xl/main:text-lg">
                <span aria-hidden className={cn("grid size-10 shrink-0 place-items-center rounded-2xl", row.ok ? "bg-white/16 ring-1 ring-white/25 ring-inset" : "bg-[#ffd666] text-[#5d3f00]")}>{row.ok ? <row.icon className="size-5" /> : <AlertTriangle className="size-5" />}</span>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {row.words}
                  {row.ok ? null : (
                    <>
                      {". "}
                      <Link href={`${campaignPath(campaignId)}?stage=${row.stage}`} className="font-semibold underline underline-offset-4">
                        Fix it
                      </Link>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {canEdit && open ? (
            <div className="mt-7 flex flex-wrap gap-2.5">
              <button type="button" disabled={blocks.length > 0 || dirty || busy} onClick={() => void yes()} className={cn(onViolet, "min-h-13 px-7 text-base max-sm:flex-1")}>
                Yes, it&apos;s good
              </button>
              <button type="button" onClick={() => (current.state === "in_review" ? setSending(true) : go(blocks[0] ? (blocks[0].stage as Stage) : "start"))} className={cn(onVioletQuiet, "min-h-13 px-6 text-base")}>
                Change it
              </button>
            </div>
          ) : null}
          <p className="mt-3.5 text-sm text-white/88">
            {!open
              ? `Version ${current.number} is approved${detail.approved?.approvedBy ? ` by ${detail.approved.approvedBy}` : ""}. Its launch package is ready.`
              : dirty
                ? "Save your own check below first."
                : `Approving version ${current.number} makes the launch package. It launches nothing and spends nothing.`}
            {current.state === "in_review" && current.submittedAt ? ` Waiting since ${longDay(current.submittedAt, timezone)}.` : ""}
          </p>
          {!open ? (
            <button type="button" onClick={() => go("launch")} className={cn(onViolet, "mt-5")}>
              Launch it
            </button>
          ) : null}
        </div>
      </VioletPanel>
      <FormError message={error} />

      {current.state === "in_review" && canEdit && sending ? (
        <form
          className="grid gap-3 rounded-[1.75rem] border border-border bg-card p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end sm:p-5"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => sendBack({ companyId, campaignId, versionId: current.id, note: back }));
          }}
        >
          <Field label="What should change?">
            <TextInput autoFocus value={back} onChange={(event) => setBack(event.target.value)} maxLength={300} />
          </Field>
          <Button type="submit" disabled={!back.trim()} loading={busy} className="max-sm:h-11">
            Send back
          </Button>
        </form>
      ) : null}

      {blocks.length || warns.length ? (
        <section aria-labelledby="review-left" className="rounded-[1.75rem] border border-border bg-card p-4 sm:p-5">
          <h2 id="review-left" className="font-heading type-section text-strong">
            {blocks.length ? `${plural(blocks.length, "thing")} to fix before approval` : "Worth checking"}
          </h2>
          <ul className="mt-3 grid gap-1.5">
            {[...blocks, ...warns].map((p) => (
              <li key={`${p.stage}:${p.words}`}>
                <Link href={`${campaignPath(campaignId)}?stage=${p.stage}`} className={cn("flex items-start gap-2.5 rounded-2xl px-3.5 py-2.5 text-sm hover:brightness-97 focus-visible:outline-2 focus-visible:outline-brand-500", p.level === "block" ? "bg-warning/10" : "bg-muted/60")}>
                  {p.level === "block" ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden /> : <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />}
                  <span className="min-w-0">
                    <span className="font-semibold text-strong">{detail.stageWords[p.stage].label}: </span>
                    <span className={p.level === "block" ? "text-strong" : "text-muted-foreground"}>{p.words}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="own-check" className="rounded-[1.75rem] border border-border bg-card p-4 sm:p-5">
        <h2 id="own-check" className="font-heading type-section text-strong">
          Your own check
        </h2>
        <fieldset disabled={!canEdit} className="mt-3 grid gap-3.5" aria-labelledby="own-check">
          <ul className="grid gap-1 @3xl/main:grid-cols-2">
            {REVIEW_CHECKS.map((item) => (
              <li key={item.id}>
                <label className="flex min-h-11 items-center gap-3 rounded-xl px-2 text-sm hover:bg-state-hover">
                  <Checkbox checked={checked.includes(item.id)} onCheckedChange={(on) => setChecked((prev) => (on ? [...prev, item.id] : prev.filter((id) => id !== item.id)))} />
                  <span className="text-strong">{item.label}</span>
                </label>
              </li>
            ))}
          </ul>
          <Field label="Notes">
            <TextArea rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={600} />
          </Field>
          <div className="flex flex-wrap gap-2">
            {dirty && canEdit ? (
              <Button type="button" loading={busy} onClick={() => void run(() => save({ companyId, campaignId, versionId: current.id, revision: current.revision, edit: { stage: "review", value: { notes, checked } } }))}>
                Save the review notes
              </Button>
            ) : null}
            {canEdit && current.state === "draft" ? (
              <Button type="button" variant="outline" disabled={blocks.length > 0 || dirty} loading={busy} onClick={() => void run(() => submit({ companyId, campaignId, versionId: current.id }))}>
                Ask another manager to approve
              </Button>
            ) : null}
          </div>
        </fieldset>
        {canEdit ? null : <p className="mt-2 text-sm text-muted-foreground">Only Owners and Managers can approve a campaign.</p>}
      </section>
      <ManualLaunchNote />
    </div>
  );
}

// ── Launching ──────────────────────────────────────────────────────────────────────────────────────

function Launch({ detail, campaignId, room, timezone, go }: ViewProps & { timezone: string }) {
  const { companyId } = useCompany();
  const end = useMutation(api.marketing.markEnded);
  const { busy, error, run } = useRun();
  if (!detail.package || !detail.approved)
    return (
      <div className="grid gap-4">
        <Headline heading="h2" over="Launch package" title="Say yes to it first." className="mb-0" actions={<Button variant="primary" onClick={() => go("review")}>Read it through</Button>} />
        <p className="max-w-xl text-sm text-muted-foreground">The launch package is made from an approved version, so what you launch is exactly what was approved.</p>
        <ManualLaunchNote />
      </div>
    );
  const c = detail.campaign;
  const canEdit = detail.canEdit && detail.access.workspace.ok;
  const pkg = detail.package;
  const ad = detail.approvedAd ?? detail.ad ?? EMPTY;
  return (
    <div className="grid gap-5">
      {!detail.approved.same ? (
        <p className="flex items-start gap-2 rounded-2xl bg-info/8 px-4 py-3 text-sm text-strong">
          <PenLine className="mt-0.5 size-4 shrink-0 text-info-foreground" aria-hidden />
          You&apos;re working on a newer draft. This package is from approved version {detail.approved.number}; approve the new version to change it.
        </p>
      ) : null}
      {pkg.channel === "google_search" && c.state !== "ended" && c.state !== "archived" ? <RunInGoogleAds campaignId={campaignId} approved={detail.approved.same} onLimit={() => go("limit")} /> : null}
      {pkg.platform === "meta" && c.state !== "ended" && c.state !== "archived" ? (
        <>
          <RunInMeta campaignId={campaignId} approved={detail.approved.same} lead={pkg.channel === "meta_lead_form"} onLimit={() => go("limit")} />
          <MetaReadiness lead={pkg.channel === "meta_lead_form"} />
        </>
      ) : null}
      <LaunchPackageView
        pkg={pkg}
        campaignId={campaignId}
        versionId={detail.approved.id}
        launched={c.launch !== null}
        aside={
          <AdStage>
            <AdPreview channel={pkg.channel} ad={ad} room={room} />
          </AdStage>
        }
      />
      {c.state !== "ended" && c.state !== "archived" ? <RecordLaunch campaignId={campaignId} pkg={pkg} launch={c.launch} canEdit={canEdit} timezone={timezone} /> : null}
      {c.state === "launched" && canEdit ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[1.75rem] border border-border bg-card p-4 sm:p-5">
          <p className="min-w-0 flex-1 basis-64 text-sm text-strong">Stopped it in the ad platform? Mark it ended here. Results stay; nothing is changed on the platform.</p>
          <Button variant="outline" className="max-sm:h-11 max-sm:w-full" loading={busy} onClick={() => void run(() => end({ companyId, campaignId }))}>
            Mark ended
          </Button>
          <FormError message={error} />
        </div>
      ) : null}
      {c.endedAt ? <p className="text-sm text-muted-foreground">Ended {longDay(c.endedAt, timezone)}. Duplicate it to launch it again.</p> : null}
      <ManualLaunchNote />
    </div>
  );
}

// ── Versions ───────────────────────────────────────────────────────────────────────────────────────

function VersionsTab({ detail, campaignId, canEdit, now }: { detail: CampaignDetail; campaignId: Id<"marketingCampaigns">; canEdit: boolean; now: number | null }) {
  const { companyId, timezone } = useCompany();
  const restore = useMutation(api.marketing.restoreVersion);
  const { busy, error, run } = useRun();
  const STATE: Record<string, string> = { draft: "Draft", in_review: "Waiting for approval", approved: "Approved", superseded: "Kept for the record" };
  return (
    <div className="grid gap-3">
      <h2 className="font-heading text-[2rem] leading-tight font-semibold tracking-[-0.045em] text-strong @2xl/main:text-[2.75rem]">{plural(detail.versions.length, "version")} kept.</h2>
      <p className="text-sm text-muted-foreground">An approved version never changes: editing it starts a new draft. Restoring an earlier version starts a new draft from it; nothing in between is lost.</p>
      <FormError message={error} />
      <ol className="grid gap-2">
        {detail.versions.map((ver) => {
          const isCurrent = ver.id === detail.current?.id;
          const isApproved = ver.id === detail.approved?.id;
          return (
            <li key={ver.id} className={cn("grid gap-1 rounded-[1.35rem] border bg-card px-4 py-3.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center", isCurrent ? "border-brand-500/40" : "border-border")}>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-strong">
                  Version {ver.number} · {STATE[ver.state] ?? ver.state}
                  {isCurrent ? " · being worked on" : ""}
                  {isApproved && !isCurrent ? " · the launch package's version" : ""}
                </span>
                <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {ver.origin === "agent" ? "Drafted by Marketing" : ver.origin === "copy" ? "Copied" : `By ${ver.createdBy ?? "a person"}`}
                  {now ? `, ${whenLabel(ver.createdAt, now, timezone)}` : ""}
                  {ver.note ? `. ${ver.note}` : ""}
                </span>
              </span>
              {canEdit && !isCurrent ? (
                <Button size="xs" variant="outline" loading={busy} onClick={() => void run(() => restore({ companyId, campaignId, versionId: ver.id }))}>
                  <RotateCcw className="size-3.5" aria-hidden /> Start a draft from it
                </Button>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// ── Duplicate, archive, restore ────────────────────────────────────────────────────────────────────

function CampaignMenu({ detail, campaignId }: { detail: CampaignDetail; campaignId: Id<"marketingCampaigns"> }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const duplicate = useMutation(api.marketing.duplicate);
  const archive = useMutation(api.marketing.archive);
  const restore = useMutation(api.marketing.restore);
  const rename = useMutation(api.marketing.rename);
  const { busy, error, run } = useRun();
  const [copying, setCopying] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [channel, setChannel] = useState<Channel | null>(null);
  const [name, setName] = useState(detail.campaign.name);
  if (!detail.canEdit || !detail.access.workspace.ok) return null;
  const c = detail.campaign;
  return (
    <>
      <ActionMenu
        label="More for this campaign"
        className="size-11 sm:size-9"
        actions={[
          { label: "Rename", onSelect: () => setRenaming(true) },
          { label: "Duplicate for another channel", onSelect: () => setCopying(true) },
          ...(c.state === "archived" ? [{ label: "Restore", disabled: busy, onSelect: () => void run(() => restore({ companyId, campaignId })) }] : c.state !== "launched" ? [{ label: "Archive", disabled: busy, onSelect: () => void run(() => archive({ companyId, campaignId })) }] : []),
        ]}
      />
      {error ? (
        <p role="alert" className="basis-full text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
      <Modal open={copying} onClose={() => setCopying(false)} title="Duplicate for another channel" description="The copy gets its own tracking code, launch package and results, so nothing is counted twice.">
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!channel) return;
            void run(async () => {
              const id = await duplicate({ companyId, campaignId, channel });
              setCopying(false);
              router.push(campaignPath(id));
            });
          }}
        >
          <Field label="Channel">
            <Select value={channel} onValueChange={setChannel} options={CHANNELS.map((option) => ({ value: option, label: CHANNEL_WORDS[option] }))} placeholder="Choose a channel" />
          </Field>
          <FormError message={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setCopying(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!channel} loading={busy}>
              Duplicate
            </Button>
          </div>
        </form>
      </Modal>
      <Modal open={renaming} onClose={() => setRenaming(false)} title="Rename the campaign" description="The tracking code stays the same, so results keep matching.">
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await rename({ companyId, campaignId, name });
              setRenaming(false);
            });
          }}
        >
          <Field label="Name">
            <TextInput value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
          </Field>
          <FormError message={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setRenaming(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
