"use client";

/**
 * Creative Studio › Content plan: the month's organic posts, drafted by Marketing or written by a person, each
 * checked against the same rules as the ads (confirmed claims only, generated media labelled, real photos only with
 * the customer's permission). A person approves a post; then it is published through a connected Facebook Page,
 * Instagram account or Google Business Profile (marketing/publishing.tsx, under Agent Controls), or posted by hand and
 * marked posted with the link.
 */
import { useMutation, useQuery } from "convex/react";
import { useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { CheckCircle2, Coins, ExternalLink, Hand, PenLine, Plus, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, ChoiceChips, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import { EmptyState } from "@/components/app/agentic";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CONTENT_CHANNEL_WORDS, CONTENT_CHANNELS, CONTENT_FORMATS, CONTENT_PILLAR_WORDS, CONTENT_PILLARS, type ContentChannel } from "../../../../convex/lib/marketing/spec";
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

export function ContentPlanView({ assets, month, onMonth }: { assets: PlanAsset[]; month: string; onMonth: (month: string) => void }) {
  const { companyId, timezone } = useCompany();
  const plan = useStableQuery(api.marketingContent.plan, { companyId, month });
  const cancel = useMutation(api.marketingWork.cancelRun);
  const cancelling = useRun();
  const [filter, setFilter] = useState<Filter>("open");
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const [drafting, setDrafting] = useState(false);
  const months = useMemo(() => {
    const list = plan?.months ?? [monthNow(timezone)];
    return list.includes(month) ? list : [month, ...list];
  }, [plan?.months, month, timezone]);

  if (!plan || plan.month !== month)
    return (
      <div className="grid gap-3" aria-busy="true" aria-label="Loading the content plan">
        <Skeleton className="h-12 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
      </div>
    );

  const canEdit = plan.canEdit && plan.access.ok;
  const agentBlock = plan.agent.ok ? null : plan.agent.reason;
  const live = plan.run?.state === "queued" || plan.run?.state === "running";
  const plannable = plan.months.includes(month);
  const shown = plan.items.filter((item) => (filter === "open" ? item.state === "draft" || item.state === "approved" : filter === "posted" ? item.state === "posted" : item.state === "skipped" || item.state === "archived"));
  const counts = {
    drafts: plan.items.filter((i) => i.state === "draft").length,
    blocked: plan.items.filter((i) => i.state === "draft" && i.problems.length).length,
    approved: plan.items.filter((i) => i.state === "approved").length,
    posted: plan.items.filter((i) => i.state === "posted").length,
  };

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Month" className="flex flex-wrap gap-0.5 rounded-xl border border-border bg-muted p-0.5">
          {months.map((m) => (
            <button key={m} type="button" role="tab" aria-selected={m === month} onClick={() => onMonth(m)} className={cn("inline-flex h-8 items-center rounded-[10px] px-3 text-sm font-semibold", m === month ? "bg-card text-strong shadow-sm" : "text-muted-foreground hover:text-strong")}>
              {monthWords(m)}
            </button>
          ))}
        </div>
        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
              <Plus className="size-4" aria-hidden /> Add a post
            </Button>
            <Button size="sm" disabled={live || !plannable || !plan.drafterReady || Boolean(agentBlock)} onClick={() => setDrafting(true)}>
              <Sparkles className="size-4" aria-hidden /> {plan.items.length ? "Draft more posts" : "Draft this month's plan"}
            </Button>
          </div>
        ) : null}
      </div>
      {canEdit && (!plan.drafterReady || agentBlock || !plannable) ? (
        <p className="text-xs text-muted-foreground">{!plannable ? "Marketing drafts plans for this month and the next two. You can still add and edit posts here." : !plan.drafterReady ? "Marketing's writer isn't connected on this deployment. Add posts yourself; every rule still applies." : agentBlock}</p>
      ) : null}
      {!plan.access.ok ? <p className="rounded-xl border border-warning/40 bg-warning/5 px-3.5 py-3 text-sm text-strong">{plan.access.reason}</p> : null}
      <p className="flex items-start gap-2 rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
        <Hand className="mt-0.5 size-3.5 shrink-0 text-strong" aria-hidden />
        <span>Approve a post, then publish it to a place you connected (see Publishing), or post it yourself and mark it posted here. A change to an approved post sends it back to draft, so what was approved is what goes out.</span>
      </p>
      {plan.run && (live || plan.run.state === "failed" || plan.run.state === "blocked") ? (
        <RunTrace title={`Content plan for ${monthWords(month)}`} state={plan.run.state} steps={plan.run.steps} error={plan.run.error} result={plan.run.result} cancelling={cancelling.busy} onCancel={plan.canEdit ? () => void cancelling.run(() => cancel({ companyId, runId: plan.run!.id })) : undefined} />
      ) : null}
      <FormError message={cancelling.error} />

      {plan.items.length ? (
        <>
          <p className="text-sm text-muted-foreground">
            {plural(plan.items.length, "post")} in {monthWords(month)}: {counts.drafts} draft{counts.drafts === 1 ? "" : "s"}
            {counts.blocked ? ` (${counts.blocked} with something to fix)` : ""}, {counts.approved} approved, {counts.posted} posted.
          </p>
          <div role="tablist" aria-label="Posts" className="flex w-fit flex-wrap gap-0.5 rounded-xl border border-border bg-muted p-0.5">
            {FILTERS.map((option) => (
              <button key={option.id} type="button" role="tab" aria-selected={filter === option.id} onClick={() => setFilter(option.id)} className={cn("inline-flex h-8 items-center rounded-[10px] px-3 text-sm font-semibold", filter === option.id ? "bg-card text-strong shadow-sm" : "text-muted-foreground hover:text-strong")}>
                {option.label}
              </button>
            ))}
          </div>
          {shown.length ? (
            <ul className="grid gap-3 lg:grid-cols-2">
              {shown.map((item) => (
                <li key={item.id}>
                  <PostCard item={item} canEdit={canEdit} onEdit={() => setEditing(item)} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing here.</p>
          )}
        </>
      ) : (
        <EmptyState art="calendar" title={`No posts planned for ${monthWords(month)}`} detail="Marketing can draft a month of posts from your services, confirmed claims and Creative Studio, or you can add posts yourself. Real-results posts use only your real photos, with the customer's permission." action={
                              canEdit ? (
                                <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
                                  <Plus className="size-4" aria-hidden /> Add a post
                                </Button>
                              ) : undefined
                            } />
      )}
      {editing ? <PostEditor key={editing === "new" ? "new" : `${editing.id}:${editing.revision}`} item={editing === "new" ? null : editing} month={month} assets={assets} onClose={() => setEditing(null)} /> : null}
      <DraftPlan open={drafting} month={month} onClose={() => setDrafting(false)} />
    </div>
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
    <article className="grid gap-2.5 rounded-2xl border border-border bg-card p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">
            {dayWords(item.day)} · {item.channelWords} · {FORMAT_WORDS[item.format]} · {item.pillarWords}
          </p>
          <h4 className="text-sm font-semibold text-strong [overflow-wrap:anywhere]">{item.title}</h4>
        </div>
        <span className={cn("inline-flex h-6 items-center rounded-full border px-2.5 text-xs font-medium whitespace-nowrap", STATE_TONE[item.state])}>{STATE_WORDS[item.state]}</span>
      </header>
      {item.caption ? <p className="line-clamp-6 text-sm whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">{item.caption}</p> : <p className="text-sm text-muted-foreground">No caption yet.</p>}
      {item.assets.length ? (
        <div className="flex flex-wrap gap-1.5">
          {item.assets.map((asset) => (
            <AssetChip key={asset.id} asset={asset} />
          ))}
        </div>
      ) : null}
      <p className="text-2xs text-muted-foreground">{item.origin === "agent" ? "Drafted by Marketing" : "Written by your team"}</p>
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
      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        {item.caption ? <CopyButton value={item.caption} label="Copy caption" /> : null}
        {canEdit && editable ? (
          <Button size="xs" variant="outline" onClick={onEdit}>
            <PenLine className="size-3.5" aria-hidden /> Edit
          </Button>
        ) : null}
        {canEdit && item.state === "draft" ? (
          <Button size="xs" disabled={item.problems.length > 0} loading={busy} onClick={() => void run(() => approve({ companyId, itemId: item.id, revision: item.revision }))} title={item.problems.length ? "Fix what's listed first." : undefined}>
            <CheckCircle2 className="size-3.5" aria-hidden /> Approve
          </Button>
        ) : null}
        {canEdit && item.state === "approved" ? (
          <>
            <Button size="xs" onClick={() => setPublishing(true)}>
              Publish…
            </Button>
            <Button size="xs" variant="outline" onClick={() => setPosting(true)}>
              I posted it
            </Button>
          </>
        ) : null}
        {canEdit && editable ? (
          <Button size="xs" variant="ghost" loading={busy} onClick={() => void run(() => setState({ companyId, itemId: item.id, state: "skipped" }))}>
            Skip
          </Button>
        ) : null}
        {canEdit && item.state !== "archived" ? (
          <Button size="xs" variant="ghost" loading={busy} onClick={() => void run(() => setState({ companyId, itemId: item.id, state: "archived" }))}>
            Archive
          </Button>
        ) : null}
        {canEdit && (item.state === "skipped" || (item.state === "archived" && !item.postedAt)) ? (
          <Button size="xs" variant="outline" loading={busy} onClick={() => void run(() => setState({ companyId, itemId: item.id, state: "draft" }))}>
            Back to draft
          </Button>
        ) : null}
      </div>
      <FormError message={error} />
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
            <p className="text-sm text-muted-foreground">Nothing in Creative Studio yet. Upload real photos or bring in a visit&apos;s photos under Assets.</p>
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
