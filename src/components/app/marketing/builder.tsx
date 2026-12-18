"use client";

/**
 * One campaign: seven stages down the side, the stage being edited, Marketing's work as it runs, versions, the
 * review, the launch package and the launch record, and what it led to. Selestial's status and the platform's are
 * shown apart. Approval makes the launch package; it launches nothing.
 */
import { useMutation, useQuery } from "convex/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { PageHeader } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { AlertTriangle, FolderClosed, ChatIcon, Check, CheckCircle2, CircleDashed, Copy, Hand, PenLine, RotateCcw, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { longDay, whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CHANNEL_WORDS, CHANNELS, STAGES, type Channel, type Stage } from "../../../../convex/lib/marketing/spec";
import { MarketingChat } from "./chat";
import { RunInGoogleAds } from "./execution";
import { LaunchPackageView, RecordLaunch } from "./launch";
import { ReportedResults } from "./reported";
import { CampaignReviews } from "./reviews";
import { CampaignStatePill, campaignPath, dollars, Figure, MARKETING_PATH, ManualLaunchNote, PlatformPill, plural, reasonOf, RunTrace, type CampaignDetail, type RunStep } from "./shared";
import { AudienceStage, ChannelStage, CreativeStage, GoalStage, OfferStage, TrackingStage } from "./stage-forms";

type Tab = Stage | "launch" | "results" | "versions";
const EXTRA: { id: Tab; label: string }[] = [
  { id: "launch", label: "Launch package" },
  { id: "results", label: "Results" },
  { id: "versions", label: "Versions" },
];

const HANDOFF_STATUS: Record<string, string> = { open: "Open", acknowledged: "Being worked", done: "Done", declined: "Declined" };
const MARK_WORDS: Record<string, string> = { empty: "Not started", drafted: "Drafted by Marketing", edited: "Edited by you", complete: "Complete" };
const REPORTED_FROM: Record<string, string> = { google: "Google Ads", meta: "Meta", import: "an imported file", manual: "hand entries" };

function useTab(detail: CampaignDetail | undefined): [Tab, (tab: Tab) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const raw = params.get("stage");
  const known = [...STAGES, "launch", "results", "versions"] as string[];
  const fallback: Tab = detail?.campaign.state === "launched" || detail?.campaign.state === "ended" ? "results" : detail?.campaign.state === "approved" ? "launch" : "goal";
  const tab = (raw && known.includes(raw) ? raw : fallback) as Tab;
  return [tab, (next) => router.replace(`${pathname}?stage=${next}`, { scroll: false })];
}

export function CampaignBuilder({ campaignId }: { campaignId: Id<"marketingCampaigns"> }) {
  const { companyId } = useCompany();
  const detail = useStableQuery(api.marketing.campaign, { companyId, campaignId });
  const [tab, setTab] = useTab(detail);
  const [chat, setChat] = useState(false);

  if (detail === undefined) {
    return (
      <>
        <PageHeader title="Campaign" crumbs={[{ label: "Campaigns", href: `${MARKETING_PATH}/campaigns` }]} />
        <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]" aria-busy="true" aria-label="Loading the campaign">
          <Skeleton className="h-96 rounded-2xl" />
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      </>
    );
  }
  return <Workspace detail={detail} campaignId={campaignId} tab={tab} setTab={setTab} chat={chat} setChat={setChat} />;
}

function Workspace({ detail, campaignId, tab, setTab, chat, setChat }: { detail: CampaignDetail; campaignId: Id<"marketingCampaigns">; tab: Tab; setTab: (tab: Tab) => void; chat: boolean; setChat: (open: boolean) => void }) {
  const { timezone } = useCompany();
  const now = useNow();
  const c = detail.campaign;
  const current = detail.current;
  const canEdit = detail.canEdit && detail.access.workspace.ok && c.state !== "archived";
  const blocks = detail.problems.filter((p) => p.level === "block");
  const latest = detail.runs[0] ?? null;
  const showRun = latest && (latest.state === "queued" || latest.state === "running" || (latest.finishedAt && now && now - latest.finishedAt < 10 * 60_000));
  const locked = !current ? null : current.state === "in_review" ? "This version is waiting for approval." : current.state === "approved" ? `Version ${current.number} is approved.` : null;

  return (
    <>
      <PageHeader
        title={c.name}
        crumbs={[{ label: "Campaigns", href: `${MARKETING_PATH}/campaigns` }, { label: c.name }]}
        lead={`${c.goalWords ?? "No goal yet"} · ${c.channelWords}` === c.name ? undefined : `${c.goalWords ?? "No goal yet"} · ${c.channelWords}`}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setChat(true)} disabled={!detail.access.workspace.ok}>
              <ChatIcon className="size-4" aria-hidden /> Ask Marketing
            </Button>
            <CampaignMenu detail={detail} campaignId={campaignId} />
          </>
        }
      />
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">In Selestial:</span>
          <CampaignStatePill state={c.state} words={c.stateWords} />
          {c.state === "launched" || c.state === "ended" ? <PlatformPill platform={c.platform} now={now} /> : null}
          <span className="text-xs text-muted-foreground">
            Tracking code <code className="font-mono text-strong">{c.trackingCode}</code>
          </span>
        </div>
        {!detail.access.workspace.ok ? <p className="rounded-xl border border-warning/40 bg-warning/5 px-3.5 py-3 text-sm text-strong">{detail.access.workspace.reason}</p> : null}
        {current?.note && current.state === "draft" ? (
          <p className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/5 px-3.5 py-3 text-sm text-strong">
            <Hand className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
            {current.note}
          </p>
        ) : null}
        {showRun && latest ? <RunCard run={latest} /> : null}

        <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
          <nav aria-label="Campaign stages" className="grid content-start gap-3">
            <ol className="grid gap-1 rounded-2xl border border-border bg-card p-2">
              {STAGES.map((stage, index) => {
                const mark = current?.marks[stage];
                const ok = detail.complete[stage];
                const stageBlocks = detail.problems.filter((p) => p.stage === stage && p.level === "block").length;
                return (
                  <li key={stage}>
                    <button
                      type="button"
                      onClick={() => setTab(stage)}
                      aria-current={tab === stage ? "step" : undefined}
                      className={cn("flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left focus-visible:outline-2 focus-visible:outline-brand-500", tab === stage ? "bg-brand-500/10" : "hover:bg-muted/50")}
                    >
                      <span className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-2xs font-semibold", ok ? "border-success/40 bg-success/15 text-success-foreground" : stageBlocks ? "border-warning/40 bg-warning/10 text-warning-foreground" : "border-border text-muted-foreground")}>
                        {ok ? <Check className="size-3" aria-hidden /> : index + 1}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-strong">{detail.stageWords[stage].label}</span>
                        <span className="block text-2xs text-muted-foreground">
                          {stageBlocks ? `${plural(stageBlocks, "thing")} to fix` : ok && (mark?.state ?? "empty") === "empty" ? MARK_WORDS.complete : MARK_WORDS[mark?.state ?? "empty"]}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
            <ol className="grid gap-1 rounded-2xl border border-border bg-card p-2">
              {EXTRA.map((extra) => (
                <li key={extra.id}>
                  <button type="button" onClick={() => setTab(extra.id)} aria-current={tab === extra.id ? "page" : undefined} className={cn("flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500", tab === extra.id ? "bg-brand-500/10" : "hover:bg-muted/50")}>
                    {extra.label}
                    {extra.id === "launch" && detail.package ? <CheckCircle2 className="size-4 text-success-foreground" aria-hidden /> : null}
                  </button>
                </li>
              ))}
            </ol>
            {canEdit ? <DraftButton detail={detail} campaignId={campaignId} /> : null}
          </nav>

          <section className="min-w-0 rounded-2xl border border-border bg-card p-4 sm:p-5" aria-labelledby="stage-title">
            {current && (STAGES as readonly string[]).includes(tab) ? (
              <>
                <header className="mb-4 grid gap-1">
                  <h2 id="stage-title" className="text-lg font-semibold text-strong">
                    {detail.stageWords[tab as Stage].label}
                  </h2>
                  <p className="text-sm text-muted-foreground">{detail.stageWords[tab as Stage].question}</p>
                  <p className="text-xs text-muted-foreground">
                    Version {current.number}
                    {current.origin === "agent" ? ", drafted by Marketing" : current.origin === "copy" ? ", copied" : ""}
                    {current.origin === "agent" && current.marks[tab as Stage].state === "drafted" ? "" : ` · ${MARK_WORDS[current.marks[tab as Stage].state]}`}
                  </p>
                </header>
                <StageEditor key={`${current.id}:${current.revision}:${tab}`} tab={tab as Stage} detail={detail} campaignId={campaignId} canEdit={canEdit} locked={locked} />
              </>
            ) : null}
            {tab === "launch" ? <LaunchTab detail={detail} campaignId={campaignId} timezone={timezone} /> : null}
            {tab === "results" ? <ResultsTab detail={detail} campaignId={campaignId} timezone={timezone} now={now} /> : null}
            {tab === "versions" ? <VersionsTab detail={detail} campaignId={campaignId} canEdit={canEdit} now={now} /> : null}
          </section>
        </div>
        {blocks.length && tab !== "review" ? (
          <p className="text-xs text-muted-foreground">
            {plural(blocks.length, "thing")} to fix before approval. The review stage lists them all.
          </p>
        ) : null}
      </div>
      <MarketingChat open={chat} onClose={() => setChat(false)} campaignId={campaignId} campaignName={c.name} />
    </>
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
      return <ReviewStage detail={detail} campaignId={campaignId} canEdit={canEdit} />;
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
    <div className="grid gap-2 rounded-2xl border border-border bg-card p-3">
      <Button variant="outline" size="sm" disabled={live || Boolean(agentBlock) || !detail.drafterReady || detail.current?.state === "in_review"} onClick={() => setOpen(true)}>
        <Sparkles className="size-4" aria-hidden /> {live ? "Marketing is drafting…" : "Draft with Marketing"}
      </Button>
      <p className="text-2xs text-muted-foreground">{!detail.drafterReady ? "Marketing's writer isn't connected on this deployment. Fill in the stages yourself." : agentBlock ? agentBlock : detail.current?.state === "in_review" ? "Waiting for approval: approve it or send it back first." : `Fills the stages you haven't written. ${credits !== null ? `${plural(credits, "credit")} when it finishes; nothing if it fails.` : ""}`}</p>
      {message ? (
        <p role="status" className="text-2xs text-strong">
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
    </div>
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

// ── Review and manual launch ───────────────────────────────────────────────────────────────────────

const REVIEW_CHECKS = [
  { id: "offer_true", label: "The offer and terms are ones Sales will honor" },
  { id: "claims_true", label: "Every claim is true and confirmed: no made-up reviews, results or guarantees" },
  { id: "photos_ok", label: "Real photos have the customer's permission; generated images are labelled" },
  { id: "capacity_ok", label: "We have crews free for the work this could bring" },
];

function ReviewStage({ detail, campaignId, canEdit }: { detail: CampaignDetail; campaignId: Id<"marketingCampaigns">; canEdit: boolean }) {
  const { companyId } = useCompany();
  const current = detail.current!;
  const save = useMutation(api.marketing.saveStage);
  const submit = useMutation(api.marketing.submitForReview);
  const approve = useMutation(api.marketing.approve);
  const sendBack = useMutation(api.marketing.requestChanges);
  const { busy, error, run } = useRun();
  const [notes, setNotes] = useState(current.stages.review.notes);
  const [checked, setChecked] = useState<string[]>(current.stages.review.checked);
  const [back, setBack] = useState("");
  const blocks = detail.problems.filter((p) => p.level === "block");
  const warns = detail.problems.filter((p) => p.level === "warn");
  const dirty = notes !== current.stages.review.notes || JSON.stringify(checked) !== JSON.stringify(current.stages.review.checked);
  const approvedHere = current.state === "approved";
  return (
    <div className="grid gap-5">
      <div className="grid gap-2">
        <h3 className="text-sm font-semibold text-strong">{blocks.length ? `${plural(blocks.length, "thing")} to fix before approval` : "Nothing stops approval"}</h3>
        {blocks.length || warns.length ? (
          <ul className="grid gap-1.5">
            {[...blocks, ...warns].map((p) => (
              <li key={`${p.stage}:${p.words}`} className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-sm", p.level === "block" ? "border-warning/40 bg-warning/5" : "border-border bg-muted/40")}>
                {p.level === "block" ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden /> : <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />}
                <span className="min-w-0">
                  <span className="font-medium text-strong">{detail.stageWords[p.stage].label}: </span>
                  <span className={p.level === "block" ? "text-strong" : "text-muted-foreground"}>{p.words}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="flex items-center gap-2 text-sm text-success-foreground">
            <CheckCircle2 className="size-4" aria-hidden /> Every stage meets the rules. You still decide.
          </p>
        )}
      </div>

      <fieldset disabled={!canEdit} className="grid gap-3">
        <legend className="text-sm font-semibold text-strong">Your own check</legend>
        <ul className="grid gap-2">
          {REVIEW_CHECKS.map((item) => (
            <li key={item.id}>
              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={checked.includes(item.id)} onCheckedChange={(on) => setChecked((prev) => (on ? [...prev, item.id] : prev.filter((id) => id !== item.id)))} />
                <span className="text-strong">{item.label}</span>
              </label>
            </li>
          ))}
        </ul>
        <Field label="Notes">
          <TextArea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={600} />
        </Field>
        {dirty && canEdit ? (
          <Button type="button" variant="outline" size="sm" className="justify-self-start" loading={busy} onClick={() => void run(() => save({ companyId, campaignId, versionId: current.id, revision: current.revision, edit: { stage: "review", value: { notes, checked } } }))}>
            Save the review notes
          </Button>
        ) : null}
      </fieldset>

      <FormError message={error} />
      {canEdit ? (
        <div className="grid gap-3 rounded-2xl border border-border bg-background p-4">
          {current.state === "draft" ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button disabled={blocks.length > 0 || dirty} loading={busy} onClick={() => void run(() => approve({ companyId, campaignId, versionId: current.id, revision: current.revision }))}>
                <CheckCircle2 className="size-4" aria-hidden /> Approve version {current.number}
              </Button>
              <Button variant="outline" disabled={blocks.length > 0 || dirty} loading={busy} onClick={() => void run(() => submit({ companyId, campaignId, versionId: current.id }))}>
                Ask another manager to approve
              </Button>
              <span className="text-xs text-muted-foreground">{dirty ? "Save the review notes first." : "Approving makes the launch package. It launches nothing."}</span>
            </div>
          ) : current.state === "in_review" ? (
            <div className="grid gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button disabled={blocks.length > 0} loading={busy} onClick={() => void run(() => approve({ companyId, campaignId, versionId: current.id, revision: current.revision }))}>
                  <CheckCircle2 className="size-4" aria-hidden /> Approve version {current.number}
                </Button>
                <span className="text-xs text-muted-foreground">Waiting for approval since {current.submittedAt ? new Date(current.submittedAt).toLocaleDateString() : "it was sent"}.</span>
              </div>
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                <Field label="Or send it back with what should change">
                  <TextInput value={back} onChange={(event) => setBack(event.target.value)} maxLength={300} />
                </Field>
                <Button variant="outline" disabled={!back.trim()} loading={busy} onClick={() => void run(() => sendBack({ companyId, campaignId, versionId: current.id, note: back }))}>
                  Send back
                </Button>
              </div>
            </div>
          ) : approvedHere ? (
            <p className="flex items-center gap-2 text-sm text-success-foreground">
              <CheckCircle2 className="size-4" aria-hidden /> Version {current.number} is approved{detail.approved?.approvedBy ? ` by ${detail.approved.approvedBy}` : ""}. Its launch package is ready.
            </p>
          ) : null}
        </div>
      ) : null}
      <ManualLaunchNote />
    </div>
  );
}

function LaunchTab({ detail, campaignId, timezone }: { detail: CampaignDetail; campaignId: Id<"marketingCampaigns">; timezone: string }) {
  const { companyId } = useCompany();
  const end = useMutation(api.marketing.markEnded);
  const { busy, error, run } = useRun();
  if (!detail.package || !detail.approved) {
    return (
      <div className="grid gap-3">
        <h2 id="stage-title" className="text-lg font-semibold text-strong">
          Launch package
        </h2>
        <p className="text-sm text-muted-foreground">The launch package is made from an approved version, so what you launch is exactly what was approved. Finish the stages and approve the campaign in Review.</p>
        <ManualLaunchNote />
      </div>
    );
  }
  const c = detail.campaign;
  const canEdit = detail.canEdit && detail.access.workspace.ok;
  return (
    <div className="grid gap-5">
      <h2 id="stage-title" className="sr-only">
        Launch package
      </h2>
      {!detail.approved.same ? (
        <p className="flex items-start gap-2 rounded-xl border border-info/30 bg-info/5 px-3.5 py-3 text-sm text-strong">
          <PenLine className="mt-0.5 size-4 shrink-0 text-info-foreground" aria-hidden />
          You&apos;re working on a newer draft. This package is from approved version {detail.approved.number}; approve the new version to change it.
        </p>
      ) : null}
      {detail.package.channel === "google_search" && c.state !== "ended" && c.state !== "archived" ? <RunInGoogleAds campaignId={campaignId} approved={detail.approved.same} /> : null}
      <LaunchPackageView pkg={detail.package} campaignId={campaignId} versionId={detail.approved.id} />
      {c.state !== "ended" && c.state !== "archived" ? <RecordLaunch campaignId={campaignId} pkg={detail.package} launch={c.launch} canEdit={canEdit} timezone={timezone} /> : null}
      {c.state === "launched" && canEdit ? (
        <div className="grid gap-2 rounded-2xl border border-border p-4">
          <p className="text-sm text-strong">Stopped it in the ad platform? Mark it ended here. Results stay; nothing is changed on the platform.</p>
          <Button variant="outline" size="sm" className="justify-self-start" loading={busy} onClick={() => void run(() => end({ companyId, campaignId }))}>
            Mark ended
          </Button>
          <FormError message={error} />
        </div>
      ) : null}
      {c.endedAt ? <p className="text-sm text-muted-foreground">Ended {longDay(c.endedAt, timezone)}. Duplicate it to launch it again.</p> : null}
    </div>
  );
}

function ResultsTab({ detail, campaignId, timezone, now }: { detail: CampaignDetail; campaignId: Id<"marketingCampaigns">; timezone: string; now: number | null }) {
  const f = detail.funnel;
  return (
    <div className="grid gap-5">
      <h2 id="stage-title" className="text-lg font-semibold text-strong">
        Results
      </h2>
      {!f ? (
        <p className="text-sm text-muted-foreground">Results start once you record the launch. Bookings and inquiries are matched by the tracking code; spend and clicks come from the ad platform, a file or what you enter in Results.</p>
      ) : (
        <>
          {f.readiness.why ? <p className="rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-sm text-strong">{f.readiness.why}</p> : null}
          <div className="grid gap-4 lg:grid-cols-2">
            <section aria-labelledby="reported" className="grid content-start gap-2">
              <h3 id="reported" className="text-sm font-semibold text-strong">
                What the platform reported
              </h3>
              <p className="text-xs text-muted-foreground">{f.reported.days ? `${plural(f.reported.days, "day")} from ${f.reported.sources.map((source) => REPORTED_FROM[source] ?? source).join(" and ")}, ${f.reported.firstDay} to ${f.reported.lastDay}.` : "Nothing reported yet."}</p>
              <div className="grid grid-cols-2 gap-2">
                <Figure label="Spend" value={f.reported.days ? dollars(f.reported.spendCents) : "—"} />
                <Figure label="Clicks" value={f.reported.days ? f.reported.clicks.toLocaleString() : "—"} />
                <Figure label="Impressions" value={f.reported.days ? f.reported.impressions.toLocaleString() : "—"} />
                <Figure label="Leads the platform counted" value={f.reported.days ? String(f.reported.platformLeads) : "—"} hint="Never added to what Selestial matched" />
              </div>
            </section>
            <section aria-labelledby="matched" className="grid content-start gap-2">
              <h3 id="matched" className="text-sm font-semibold text-strong">
                What your records show
              </h3>
              <p className="text-xs text-muted-foreground">Matched by the tracking code. Each booking counts once.</p>
              <div className="grid grid-cols-2 gap-2">
                <Figure label="Booking pages opened" value={String(f.matched.visits)} />
                <Figure label="Inquiries" value={String(f.matched.inquiries)} />
                <Figure label="Qualified" value={String(f.matched.qualified)} hint="Reached a quote" />
                <Figure label="Booked" value={String(f.matched.booked)} />
                <Figure label="Completed" value={String(f.matched.completed)} />
                <Figure label="Revenue from completed jobs" value={dollars(f.matched.revenueCents)} />
              </div>
            </section>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Figure label="Cost per qualified lead" value={f.costPerQualifiedCents !== null ? dollars(f.costPerQualifiedCents) : "—"} tone={f.costPerQualifiedCents === null ? "muted" : undefined} />
            <Figure label="Cost per booked job" value={f.costPerBookedCents !== null ? dollars(f.costPerBookedCents) : "—"} tone={f.costPerBookedCents === null ? "muted" : undefined} />
          </div>
          {f.notes.length ? (
            <ul className="grid list-disc gap-1 pl-5 text-xs text-muted-foreground">
              {f.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          ) : null}
          <ReportedResults campaignId={campaignId} canRead={detail.canEdit && detail.access.agent.ok} />
        </>
      )}
      {f ? <CampaignReviews reviews={detail.reviews} campaignId={campaignId} canEdit={detail.canEdit} canReview={detail.canEdit && detail.access.agent.ok && detail.campaign.state === "launched"} /> : null}
      {detail.handoffs.length ? (
        <section aria-labelledby="handoffs" className="grid gap-2">
          <h3 id="handoffs" className="text-sm font-semibold text-strong">
            Asked of other agents
          </h3>
          <ul className="grid gap-2">
            {detail.handoffs.map((h) => (
              <li key={h.id} className="rounded-xl border border-border px-3.5 py-2.5 text-sm">
                <span className="font-medium text-strong">{h.toName}: </span>
                {h.request} <span className="text-xs text-muted-foreground">· {HANDOFF_STATUS[h.status] ?? h.status}{now ? `, ${whenLabel(h.createdAt, now, timezone)}` : ""}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function VersionsTab({ detail, campaignId, canEdit, now }: { detail: CampaignDetail; campaignId: Id<"marketingCampaigns">; canEdit: boolean; now: number | null }) {
  const { companyId, timezone } = useCompany();
  const restore = useMutation(api.marketing.restoreVersion);
  const { busy, error, run } = useRun();
  const STATE: Record<string, string> = { draft: "Draft", in_review: "Waiting for approval", approved: "Approved", superseded: "Kept for the record" };
  return (
    <div className="grid gap-3">
      <h2 id="stage-title" className="text-lg font-semibold text-strong">
        Versions
      </h2>
      <p className="text-sm text-muted-foreground">An approved version never changes: editing it starts a new draft. Restoring an earlier version starts a new draft from it; nothing in between is lost.</p>
      <FormError message={error} />
      <ol className="grid gap-2">
        {detail.versions.map((ver) => {
          const isCurrent = ver.id === detail.current?.id;
          const isApproved = ver.id === detail.approved?.id;
          return (
            <li key={ver.id} className={cn("grid gap-1 rounded-xl border px-3.5 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center", isCurrent ? "border-brand-500/40" : "border-border")}>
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
      <Button variant="ghost" size="sm" onClick={() => setRenaming(true)}>
        <PenLine className="size-4" aria-hidden /> Rename
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setCopying(true)}>
        <Copy className="size-4" aria-hidden /> Duplicate
      </Button>
      {c.state === "archived" ? (
        <Button variant="ghost" size="sm" loading={busy} onClick={() => void run(() => restore({ companyId, campaignId }))}>
          <RotateCcw className="size-4" aria-hidden /> Restore
        </Button>
      ) : c.state !== "launched" ? (
        <Button variant="ghost" size="sm" loading={busy} onClick={() => void run(() => archive({ companyId, campaignId }))}>
          <FolderClosed className="size-4" aria-hidden /> Archive
        </Button>
      ) : null}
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
