"use client";

/**
 * Creative Studio › Posts: the month's organic posts, drafted by Marketing or written by a person, each
 * checked against the same rules as the ads (confirmed claims only, generated media labelled, real photos only with
 * the customer's permission). A person approves a post; then it is published through a connected Facebook Page,
 * Instagram account or Google Business Profile (marketing/publishing.tsx, under Agent Controls), or posted by hand and
 * marked posted with the link. It opens on the next seven days, each post as it will look, with the month as a calendar and
 * every post as a list one press away.
 */
import { useMutation, useQuery } from "convex/react";
import { useMemo, useState } from "react";

import { BrandMark } from "@/components/app/integration-mark";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Headline } from "@/components/app/one-answer";
import { useNow } from "@/components/app/use-now";
import { Check, CheckCircle2, Coins, ExternalLink, Hand, PenLine, Plus, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, ChoiceChips, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import { EmptyState } from "@/components/app/agentic";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CONTENT_CHANNEL_WORDS, CONTENT_CHANNELS, CONTENT_FORMATS, CONTENT_PILLAR_WORDS, CONTENT_PILLARS, type ContentChannel } from "../../../../convex/lib/marketing/spec";
import { AdPicture, type Room } from "../marketing/look";
import { PublishPost, PublishResults } from "../marketing/publishing";
import { CopyButton, plural, RunTrace, type ContentPlan as Plan } from "../marketing/shared";

/** What the plan needs to know about a Creative Studio asset. */
export type PlanAsset = {
  assetId: string;
  kind: "image" | "video" | "logo";
  origin: "original" | "composed" | "generated";
  realWork: boolean;
  label: string;
  url: string | null;
  marketingPermission: { at: number; note: string } | null;
  adApproval?: { state: "approved" | "not_for_ads"; at: number; note: string | null } | null;
};

type Item = Plan["items"][number];
type Format = (typeof CONTENT_FORMATS)[number];
type Pillar = (typeof CONTENT_PILLARS)[number];

const FORMAT_WORDS: Record<Format, string> = { photo: "Photo", carousel: "Carousel", video: "Video", text: "Text only" };
const STATE_WORDS: Record<Item["state"], string> = { draft: "Draft", approved: "Approved, not posted", posted: "Posted", skipped: "Skipped", archived: "Archived" };
const STATE_TONE: Record<Item["state"], string> = {
  draft: "border-border bg-muted text-strong",
  approved: "border-success/30 bg-success/10 text-success-foreground",
  posted: "border-brand-500/30 bg-brand-500/10 text-brand-300",
  skipped: "border-border bg-background text-muted-foreground",
  archived: "border-border bg-background text-muted-foreground",
};
const FILTERS = [
  { id: "open", label: "To do" },
  { id: "posted", label: "Posted" },
  { id: "set_aside", label: "Skipped & archived" },
] as const;
type Filter = (typeof FILTERS)[number]["id"];

/** YYYY-MM on the company's clock. */
export function monthNow(timezone: string, now = Date.now()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit" }).formatToParts(new Date(now));
  return `${parts.find((p) => p.type === "year")?.value}-${parts.find((p) => p.type === "month")?.value}`;
}

export const monthWords = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
};

const monthOnly = (month: string) => monthWords(month).split(" ")[0];

const dayWords = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
};

/** Real work and generated work never look alike, here as everywhere in Creative Studio. */
function AssetChip({ asset }: { asset: { label: string; generated: boolean; real: boolean; kind: string } }) {
  return (
    <span className={cn("inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-2xs font-medium", asset.generated ? "border-brand-500/40 bg-brand-500/10 text-brand-300" : asset.real ? "border-success/40 bg-success/10 text-success-foreground" : "border-border bg-muted text-muted-foreground")}>
      <span className="truncate">{asset.label}</span>
      <span className="shrink-0 opacity-80">· {asset.generated ? "AI generated" : asset.real ? `real ${asset.kind === "video" ? "footage" : "photo"}` : asset.kind}</span>
    </span>
  );
}

/** What a post about this would show, when it has no picture yet. */
const ROOM: Record<Pillar, Room> = { proof: "window", tips: "bath", behind_the_scenes: "kitchen", offer: "move", local: "living", team: "office", faq: "kitchen" };
const LOOKS = [
  { id: "week", label: "Next 7 days" },
  { id: "month", label: "Month" },
  { id: "all", label: "Every post" },
] as const;
type Look = (typeof LOOKS)[number]["id"];

const dayKey = (at: number, timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
const DAY = 86_400_000;

export function ContentPlanView({ assets, month, onMonth, look: opensOn }: { assets: PlanAsset[]; month: string; onMonth: (month: string) => void; /** Opens on this view instead of the one the month calls for. */ look?: Look }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const plan = useStableQuery(api.marketingContent.plan, { companyId, month });
  const cancel = useMutation(api.marketingWork.cancelRun);
  const cancelling = useRun();
  const approve = useMutation(api.marketingContent.approveItem);
  const all = useRun();
  const [filter, setFilter] = useState<Filter>("open");
  const [picked, setPicked] = useState<Look | null>(opensOn ?? null);
  const [day, setDay] = useState<string | null>(null);
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const [drafting, setDrafting] = useState(false);
  const months = useMemo(() => {
    const list = plan?.months ?? [monthNow(timezone)];
    return list.includes(month) ? list : [month, ...list];
  }, [plan?.months, month, timezone]);

  if (!plan || plan.month !== month)
    return (
      <div className="grid gap-4" aria-busy="true" aria-label="Loading the content plan">
        <Skeleton className="h-16 w-72 rounded-2xl" />
        <Skeleton className="h-96 rounded-[1.75rem]" />
      </div>
    );

  const canEdit = plan.canEdit && plan.access.ok;
  const agentBlock = plan.agent.ok ? null : plan.agent.reason;
  const live = plan.run?.state === "queued" || plan.run?.state === "running";
  const plannable = plan.months.includes(month);
  const kept = plan.items.filter((item) => item.state !== "archived" && item.state !== "skipped");
  const today = now ? dayKey(now, timezone) : "";
  const until = now ? dayKey(now + 6 * DAY, timezone) : "";
  const week = kept.filter((item) => item.day >= today && item.day <= until && item.state !== "posted");
  // This month opens on the days ahead when they hold something; any other month opens on its calendar.
  const look: Look = picked ?? (today.startsWith(month) && week.length ? "week" : "month");
  const shown = plan.items.filter((item) => (filter === "open" ? item.state === "draft" || item.state === "approved" : filter === "posted" ? item.state === "posted" : item.state === "skipped" || item.state === "archived"));
  const counts = {
    drafts: plan.items.filter((i) => i.state === "draft").length,
    blocked: plan.items.filter((i) => i.state === "draft" && i.problems.length).length,
    approved: plan.items.filter((i) => i.state === "approved").length,
    posted: plan.items.filter((i) => i.state === "posted").length,
  };
  // Only posts drawn in full on this view, so nobody says yes to something they haven't seen.
  const yes = week.filter((item) => item.state === "draft" && !item.problems.length);
  const title = !plan.items.length ? `No posts in ${monthOnly(month)} yet.` : look === "week" ? `${plural(week.length, "post")} in the next 7 days.` : `${plural(kept.length, "post")} in ${monthOnly(month)}.`;

  return (
    <div className="grid min-w-0 gap-5">
      <Headline
        over={`Posts, ${monthWords(month)}`}
        title={title}
        className="mb-0"
        actions={
          canEdit ? (
            <>
              <Button variant="outline" className="max-sm:h-11" onClick={() => setEditing("new")}>
                <Plus className="size-4" aria-hidden /> Add a post
              </Button>
              {look === "week" && yes.length > 1 ? (
                <Button variant="primary" className="max-sm:h-11" loading={all.busy} onClick={() => void all.run(async () => { for (const item of yes) await approve({ companyId, itemId: item.id, revision: item.revision }); })}>
                  <CheckCircle2 className="size-4" aria-hidden /> Yes to these {yes.length}
                </Button>
              ) : (
                <Button className="max-sm:h-11" disabled={live || !plannable || !plan.drafterReady || Boolean(agentBlock)} onClick={() => setDrafting(true)}>
                  <Sparkles className="size-4" aria-hidden /> {plan.items.length ? "Draft more posts" : "Draft this month's plan"}
                </Button>
              )}
            </>
          ) : null
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Month" className={trayGroup}>
          {months.map((m) => (
            <button key={m} type="button" role="tab" aria-selected={m === month} onClick={() => { setPicked(null); setDay(null); onMonth(m); }} className={cn("inline-flex h-10 items-center rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-3 text-sm font-medium sm:h-8", m === month ? trayOn : "text-muted-foreground hover:text-strong")}>
              {monthOnly(m)}
              <span className="sr-only"> {m.slice(0, 4)}</span>
            </button>
          ))}
        </div>
        {plan.items.length ? (
          <div role="tablist" aria-label="How to see them" className={trayGroup}>
            {LOOKS.filter((option) => option.id !== "week" || today.startsWith(month)).map((option) => (
              <button key={option.id} type="button" role="tab" aria-selected={look === option.id} onClick={() => setPicked(option.id)} className={cn("inline-flex h-10 items-center rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-3 text-sm font-medium sm:h-8", look === option.id ? trayOn : "text-muted-foreground hover:text-strong")}>
                {option.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <FormError message={all.error} />
      {canEdit && (!plan.drafterReady || agentBlock || !plannable) ? (
        <p className="text-sm text-muted-foreground">{!plannable ? "Marketing drafts plans for this month and the next two. You can still add and edit posts here." : !plan.drafterReady ? "Marketing's writer isn't connected on this deployment. Add posts yourself; every rule still applies." : agentBlock}</p>
      ) : null}
      {!plan.access.ok ? <p className="rounded-2xl bg-warning/10 px-4 py-3 text-sm text-strong">{plan.access.reason}</p> : null}
      {plan.run && (live || plan.run.state === "failed" || plan.run.state === "blocked") ? (
        <RunTrace title={`Content plan for ${monthWords(month)}`} state={plan.run.state} steps={plan.run.steps} error={plan.run.error} result={plan.run.result} cancelling={cancelling.busy} onCancel={plan.canEdit ? () => void cancelling.run(() => cancel({ companyId, runId: plan.run!.id })) : undefined} />
      ) : null}
      <FormError message={cancelling.error} />

      {!plan.items.length ? (
        <EmptyState
          art="calendar"
          title={`No posts planned for ${monthWords(month)}`}
          detail="Marketing can draft a month of posts from your services, confirmed claims and Creative Studio, or you can add posts yourself. Real-results posts use only your real photos, with the customer's permission."
          action={
            canEdit ? (
              <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
                <Plus className="size-4" aria-hidden /> Write one yourself
              </Button>
            ) : undefined
          }
        />
      ) : look === "month" ? (
        <>
          <MonthGrid month={month} items={kept} today={today} day={day} onDay={(next) => setDay((before) => (before === next ? null : next))} />
          {day ? <Posts items={kept.filter((item) => item.day === day)} label={dayWords(day)} canEdit={canEdit} onEdit={setEditing} /> : <p className="text-sm text-muted-foreground">Press a day to read its post.</p>}
        </>
      ) : look === "week" ? (
        week.length ? (
          <Posts items={week} canEdit={canEdit} onEdit={setEditing} />
        ) : (
          <p className="text-sm text-muted-foreground">Nothing in the next 7 days.</p>
        )
      ) : (
        <>
          <div role="tablist" aria-label="Posts" className={cn(trayGroup, "justify-self-start")}>
            {FILTERS.map((option) => (
              <button key={option.id} type="button" role="tab" aria-selected={filter === option.id} onClick={() => setFilter(option.id)} className={cn("inline-flex h-10 items-center rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-3 text-sm font-medium sm:h-8", filter === option.id ? trayOn : "text-muted-foreground hover:text-strong")}>
                {option.label}
              </button>
            ))}
          </div>
          {shown.length ? <Posts items={shown} canEdit={canEdit} onEdit={setEditing} /> : <p className="text-sm text-muted-foreground">Nothing here.</p>}
        </>
      )}
      {plan.items.length ? (
        <p className="text-sm text-muted-foreground">
          {plural(plan.items.length, "post")} in {monthWords(month)}: {counts.drafts} draft{counts.drafts === 1 ? "" : "s"}
          {counts.blocked ? ` (${counts.blocked} with something to fix)` : ""}, {counts.approved} approved, {counts.posted} posted.
        </p>
      ) : null}
      <p className="flex items-start gap-2.5 rounded-2xl bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
        <Hand className="mt-0.5 size-4 shrink-0 text-strong" aria-hidden />
        <span>Approve a post, then publish it to a place you connected (see Where they go), or post it yourself and mark it posted here. A change to an approved post sends it back to draft, so what was approved is what goes out.</span>
      </p>
      {editing ? <PostEditor key={editing === "new" ? "new" : `${editing.id}:${editing.revision}`} item={editing === "new" ? null : editing} month={month} assets={assets} onClose={() => setEditing(null)} /> : null}
      <DraftPlan open={drafting} month={month} onClose={() => setDrafting(false)} />
    </div>
  );
}

function Posts({ items, label, canEdit, onEdit }: { items: Item[]; label?: string; canEdit: boolean; onEdit: (item: Item) => void }) {
  return (
    <section aria-label={label ?? "Posts"}>
      <ul className="grid gap-4 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3">
        {items.map((item) => (
          <li key={item.id} className="min-w-0">
            <PostCard item={item} canEdit={canEdit} onEdit={() => onEdit(item)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** The month, with each day's first post as its picture. A tick is posted, a hand is waiting on you. */
function MonthGrid({ month, items, today, day, onDay }: { month: string; items: Item[]; today: string; day: string | null; onDay: (day: string) => void }) {
  const [year, number] = month.split("-").map(Number);
  const days = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(year, number - 1, 1)).getUTCDay() + 6) % 7;
  return (
    <section aria-label={monthWords(month)} className="rounded-[1.75rem] border border-border bg-card p-2.5 shadow-(--elevation-xs) @2xl/main:p-5">
      <div aria-hidden className="grid grid-cols-7 gap-1 pb-2 text-center text-xs font-medium text-muted-foreground @2xl/main:gap-2.5 @2xl/main:text-sm">
        {WEEKDAYS.map((name) => (
          <span key={name}>
            {name.slice(0, 1)}
            <span className="hidden @2xl/main:inline">{name.slice(1, 3)}</span>
          </span>
        ))}
      </div>
      <ol className="grid grid-cols-7 gap-1 @2xl/main:gap-2.5">
        {Array.from({ length: days }, (_, index) => {
          const key = `${month}-${String(index + 1).padStart(2, "0")}`;
          const posts = items.filter((item) => item.day === key);
          const first = posts[0];
          const place = index === 0 ? { gridColumnStart: lead + 1 } : undefined;
          const chip = <span className={cn("absolute top-1 left-1 grid h-5 min-w-5 place-items-center rounded-md px-1 text-2xs font-semibold tabular-nums @2xl/main:top-2 @2xl/main:left-2 @2xl/main:h-7 @2xl/main:min-w-7 @2xl/main:rounded-lg @2xl/main:text-sm", first ? "bg-white text-[#2a1a55] dark:bg-[#1d1833] dark:text-[#ece6ff]" : key === today ? "bg-brand-500 text-white" : "text-muted-foreground")}>{index + 1}</span>;
          if (!first)
            return (
              <li key={key} style={place} className="relative aspect-square rounded-xl bg-muted/45 @2xl/main:aspect-[4/3] @2xl/main:rounded-2xl">
                {chip}
              </li>
            );
          const waiting = posts.some((item) => item.state === "draft");
          const posted = posts.every((item) => item.state === "posted");
          return (
            <li key={key} style={place}>
              <button type="button" aria-pressed={day === key} aria-label={`${dayWords(key)}: ${posts.map((item) => `${item.title}, ${STATE_WORDS[item.state].toLowerCase()}`).join("; ")}`} onClick={() => onDay(key)} className={cn("group relative block aspect-square w-full overflow-hidden rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 @2xl/main:aspect-[4/3] @2xl/main:rounded-2xl", day === key && "ring-3 ring-brand-500 ring-offset-2 ring-offset-card")}>
                <AdPicture quiet picture={first.picture} room={ROOM[first.pillar]} className="size-full" />
                {chip}
                {posts.length > 1 ? <span aria-hidden className="absolute bottom-1 left-1 rounded-md bg-[#22104f] px-1.5 text-2xs font-semibold text-white @2xl/main:bottom-2 @2xl/main:left-2">+{posts.length - 1}</span> : null}
                {posted || waiting ? (
                  <span aria-hidden className={cn("absolute right-1 bottom-1 grid size-4.5 place-items-center rounded-full @2xl/main:top-2 @2xl/main:right-2 @2xl/main:bottom-auto @2xl/main:size-7", posted ? "bg-[#19916b] text-white" : "bg-[#ffd666] text-[#5d3f00]")}>{posted ? <Check className="size-3 @2xl/main:size-4" /> : <Hand className="size-3 @2xl/main:size-4" />}</span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function PostCard({ item, canEdit, onEdit }: { item: Item; canEdit: boolean; onEdit: () => void }) {
  const { companyId } = useCompany();
  const approve = useMutation(api.marketingContent.approveItem);
  const setState = useMutation(api.marketingContent.setItemState);
  const { busy, error, run } = useRun();
  const [posting, setPosting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const editable = item.state === "draft" || item.state === "approved";
  return (
    <article className="flex h-full flex-col overflow-hidden rounded-[1.75rem] border border-border bg-card shadow-(--elevation-xs)">
      <header className="flex items-center justify-between gap-2 px-4 pt-4 pb-3 sm:px-5">
        <h3 className="min-w-0">
          <span className="block text-lg leading-tight font-semibold tracking-[-0.03em] text-strong">{dayWords(item.day)}</span>
          <span className="block truncate text-sm text-muted-foreground">
            <BrandMark words={item.channelWords} className="mr-1.5 -mt-0.5 inline-flex align-middle" />
            {item.channelWords}, {FORMAT_WORDS[item.format].toLowerCase()}, {item.pillarWords.toLowerCase()}
          </span>
        </h3>
        <span className={cn("inline-flex h-7 shrink-0 items-center rounded-full border px-2.5 text-xs font-semibold whitespace-nowrap", STATE_TONE[item.state])}>{STATE_WORDS[item.state]}</span>
      </header>
      {item.format === "text" && !item.picture ? null : <AdPicture picture={item.picture} room={ROOM[item.pillar]} className="aspect-[5/4] w-full" />}
      <div className="flex flex-1 flex-col gap-2.5 px-4 pt-3.5 pb-4 sm:px-5">
      <p className="text-xs font-medium text-muted-foreground [overflow-wrap:anywhere]">{item.title}</p>
      {item.caption ? <p className={cn("line-clamp-6 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]", item.format === "text" ? "text-lg leading-snug font-medium tracking-[-0.02em]" : "text-base leading-snug")}>{item.caption}</p> : <p className="text-sm text-muted-foreground">No caption yet.</p>}
      {item.assets.length ? (
        <div className="flex flex-wrap gap-1.5">
          {item.assets.map((asset) => (
            <AssetChip key={asset.id} asset={asset} />
          ))}
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">{item.origin === "agent" ? "Drafted by Marketing" : "Written by your team"}</p>
      {item.needs.length ? (
        <ul className="grid gap-0.5 text-xs text-muted-foreground">
          {item.needs.map((need) => (
            <li key={need}>Needs: {need}</li>
          ))}
        </ul>
      ) : null}
      {item.problems.length ? (
        <ul className="grid gap-1 rounded-xl border border-warning/40 bg-warning/5 px-3 py-2 text-xs text-strong">
          {item.problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      <PublishResults results={item.published} />
      {item.scheduledFor && item.state === "approved" ? <p className="text-xs text-muted-foreground">Scheduled to publish {new Date(item.scheduledFor).toLocaleString()}.</p> : null}
      {item.state === "posted" && item.postedUrl && !item.published.length ? (
        <a href={item.postedUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-xs font-medium text-brand-300 underline-offset-2 hover:underline">
          <ExternalLink className="size-3.5" aria-hidden /> The post, as you shared it
        </a>
      ) : null}
      <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-2">
        {canEdit && item.state === "draft" ? (
          <Button size="sm" className="max-sm:h-11" disabled={item.problems.length > 0} loading={busy} onClick={() => void run(() => approve({ companyId, itemId: item.id, revision: item.revision }))} title={item.problems.length ? "Fix what's listed first." : undefined}>
            <CheckCircle2 className="size-3.5" aria-hidden /> Approve
          </Button>
        ) : null}
        {canEdit && item.state === "approved" ? (
          <>
            <Button size="sm" className="max-sm:h-11" onClick={() => setPublishing(true)}>
              Publish…
            </Button>
            <Button size="sm" className="max-sm:h-11" variant="outline" onClick={() => setPosting(true)}>
              I posted it
            </Button>
          </>
        ) : null}
        {item.caption ? <CopyButton value={item.caption} label="Copy caption" className="h-11 sm:h-8" /> : null}
        {canEdit && editable ? (
          <Button size="sm" className="max-sm:h-11" variant="outline" onClick={onEdit}>
            <PenLine className="size-3.5" aria-hidden /> Edit
          </Button>
        ) : null}
        {canEdit && editable ? (
          <Button size="sm" className="max-sm:h-11" variant="ghost" loading={busy} onClick={() => void run(() => setState({ companyId, itemId: item.id, state: "skipped" }))}>
            Skip
          </Button>
        ) : null}
        {canEdit && item.state !== "archived" ? (
          <Button size="sm" className="max-sm:h-11" variant="ghost" loading={busy} onClick={() => void run(() => setState({ companyId, itemId: item.id, state: "archived" }))}>
            Archive
          </Button>
        ) : null}
        {canEdit && (item.state === "skipped" || (item.state === "archived" && !item.postedAt)) ? (
          <Button size="sm" className="max-sm:h-11" variant="outline" loading={busy} onClick={() => void run(() => setState({ companyId, itemId: item.id, state: "draft" }))}>
            Back to draft
          </Button>
        ) : null}
      </div>
      <FormError message={error} />
      </div>
      <MarkPosted open={posting} item={item} onClose={() => setPosting(false)} />
      {publishing ? <PublishPost open itemId={item.id} onClose={() => setPublishing(false)} /> : null}
    </article>
  );
}

function MarkPosted({ open, item, onClose }: { open: boolean; item: Item; onClose: () => void }) {
  const { companyId } = useCompany();
  const mark = useMutation(api.marketingContent.markPosted);
  const { busy, error, run } = useRun();
  const [url, setUrl] = useState("");
  return (
    <Modal open={open} onClose={onClose} title="Mark it posted" description="You posted it yourself. Selestial records that you did; it doesn't check or read your social accounts.">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await mark({ companyId, itemId: item.id, ...(url.trim() ? { url: url.trim() } : {}) });
            onClose();
          });
        }}
      >
        <Field label="Link to the post" hint="Optional. A full https:// address.">
          <TextInput type="url" placeholder="https://" value={url} onChange={(event) => setUrl(event.target.value)} />
        </Field>
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            Mark posted
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function PostEditor({ item, month, assets, onClose }: { item: Item | null; month: string; assets: PlanAsset[]; onClose: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.marketingContent.saveItem);
  const { busy, error, run } = useRun();
  const [day, setDay] = useState(item?.day ?? `${month}-01`);
  const [channel, setChannel] = useState<ContentChannel>(item?.channel ?? "facebook");
  const [format, setFormat] = useState<Format>(item?.format ?? "photo");
  const [pillar, setPillar] = useState<Pillar>(item?.pillar ?? "tips");
  const [title, setTitle] = useState(item?.title ?? "");
  const [caption, setCaption] = useState(item?.caption ?? "");
  const [chosen, setChosen] = useState<string[]>(item?.assets.map((a) => a.id) ?? []);
  const [needs, setNeeds] = useState((item?.needs ?? []).join("\n"));
  const usable = assets.filter((a) => a.adApproval?.state !== "not_for_ads");
  // An asset the post names that isn't on the loaded page of the library still shows, so it is never dropped silently.
  const missing = (item?.assets ?? []).filter((a) => chosen.includes(a.id) && !usable.some((u) => u.assetId === a.id));
  const toggle = (id: string, on: boolean) => setChosen((before) => (on ? [...new Set([...before, id])].slice(0, 10) : before.filter((x) => x !== id)));
  return (
    <Modal open onClose={onClose} title={item ? "Edit post" : "Add a post"} description={item?.state === "approved" ? "Saving a change sends it back to draft for approval again." : "Claims only from your confirmed list. Generated images stay labelled generated and never stand in for real results."}>
      <form
        className="grid max-h-[70vh] gap-4 overflow-y-auto pr-1"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await save({
              companyId,
              ...(item ? { itemId: item.id, revision: item.revision } : {}),
              day,
              channel,
              format,
              pillar,
              title,
              caption,
              assetIds: chosen,
              needs: needs.split("\n").map((n) => n.trim()).filter(Boolean),
              ...(item?.campaignId ? { campaignId: item.campaignId as Id<"marketingCampaigns"> } : {}),
            });
            onClose();
          });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Day">
            <TextInput type="date" value={day} onChange={(event) => setDay(event.target.value)} required />
          </Field>
          <Field label="Where">
            <Select value={channel} onValueChange={(next) => next && setChannel(next)} options={CONTENT_CHANNELS.map((c) => ({ value: c, label: CONTENT_CHANNEL_WORDS[c] }))} />
          </Field>
          <Field label="Format">
            <Select value={format} onValueChange={(next) => next && setFormat(next)} options={CONTENT_FORMATS.map((f) => ({ value: f, label: FORMAT_WORDS[f] }))} />
          </Field>
          <Field label="Kind of post">
            <Select value={pillar} onValueChange={(next) => next && setPillar(next)} options={CONTENT_PILLARS.map((p) => ({ value: p, label: CONTENT_PILLAR_WORDS[p] }))} />
          </Field>
        </div>
        <Field label="Title" hint="For your plan; not posted.">
          <TextInput value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} required />
        </Field>
        <Field label="Caption" aside={<span className="text-xs text-muted-foreground tabular-nums">{caption.length}/2200</span>}>
          <TextArea rows={6} value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={2200} />
        </Field>
        <fieldset className="grid gap-2">
          <legend className="text-sm font-medium text-strong">Images or video from Creative Studio</legend>
          {usable.length || missing.length ? (
            <ul className="grid max-h-56 gap-1.5 overflow-y-auto rounded-xl border border-border p-2">
              {missing.map((a) => (
                <li key={a.id}>
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked onCheckedChange={(on) => toggle(a.id, on)} />
                    <AssetChip asset={a} />
                  </label>
                </li>
              ))}
              {usable.map((a) => {
                const generated = a.origin === "generated";
                const needsPermission = a.realWork && a.origin === "original" && !a.marketingPermission;
                return (
                  <li key={a.assetId}>
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox checked={chosen.includes(a.assetId)} onCheckedChange={(on) => toggle(a.assetId, on)} />
                      {a.url && a.kind !== "video" ? (
                        // eslint-disable-next-line @next/next/no-img-element -- stored files, tiny preview
                        <img src={a.url} alt="" className="size-8 shrink-0 rounded-md object-cover" />
                      ) : null}
                      <span className="min-w-0">
                        <span className="block truncate text-strong">{a.label}</span>
                        <span className={cn("block text-2xs", needsPermission ? "text-warning-foreground" : "text-muted-foreground")}>
                          {generated ? "AI generated, labelled as such" : a.realWork ? (needsPermission ? "Real photo, no marketing permission yet" : "Real work, permission recorded") : a.kind === "logo" ? "Logo" : "Composed"}
                          {a.adApproval?.state === "approved" ? " · approved for ads and posts" : ""}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing in Creative Studio yet. Upload real photos or bring in a visit&apos;s photos under Pictures.</p>
          )}
        </fieldset>
        <Field label="Still needs" hint="One per line: a photo to take, a fact to confirm.">
          <TextArea rows={2} value={needs} onChange={(event) => setNeeds(event.target.value)} />
        </Field>
        <FormError message={error} />
        <div className="sticky bottom-0 flex justify-end gap-2 bg-card pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            {item ? "Save" : "Add to plan"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function DraftPlan({ open, month, onClose }: { open: boolean; month: string; onClose: () => void }) {
  const { companyId } = useCompany();
  const start = useMutation(api.marketingWork.startPlan);
  const estimate = useQuery(api.billingUsage.estimate, open ? { companyId, task: "campaign_generation", units: 1 } : "skip");
  const { busy, error, run } = useRun();
  const [channels, setChannels] = useState<ContentChannel[]>(["facebook", "instagram"]);
  const [perWeek, setPerWeek] = useState("3");
  const [request, setRequest] = useState("");
  const credits = estimate && estimate.ok ? estimate.credits : null;
  return (
    <Modal open={open} onClose={onClose} title={`Draft a plan for ${monthWords(month)}`} description="Marketing drafts posts from your services, confirmed claims, real photos with permission and what has worked for you. Each post is a draft until you approve it.">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await start({ companyId, month, channels, postsPerWeek: Number(perWeek), ...(request.trim() ? { request: request.trim() } : {}) });
            onClose();
          });
        }}
      >
        <div className="grid gap-1.5 text-sm">
          <span className="font-medium text-strong">Where you post</span>
          <ChoiceChips aria-label="Where you post" density="compact" value={channels} onValueChange={setChannels} options={CONTENT_CHANNELS.map((c) => ({ value: c, label: CONTENT_CHANNEL_WORDS[c] }))} />
        </div>
        <Field label="Posts a week" hint="Between one and seven, across all channels.">
          <TextInput inputMode="numeric" value={perWeek} onChange={(event) => setPerWeek(event.target.value.replace(/\D/g, "").slice(0, 1))} />
        </Field>
        <Field label="Anything to focus on" hint="Optional. For example: move-out cleans before the end of the month.">
          <TextArea rows={2} value={request} onChange={(event) => setRequest(event.target.value)} maxLength={500} />
        </Field>
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <Coins className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {credits !== null ? `Uses ${plural(credits, "credit")} from your plan when it finishes, at the Marketing rate. Nothing is charged if it fails or is stopped before it starts.` : "Checking the cost…"}
        </p>
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={!channels.length || !perWeek}>
            <Sparkles className="size-4" aria-hidden /> Draft posts
          </Button>
        </div>
      </form>
    </Modal>
  );
}
