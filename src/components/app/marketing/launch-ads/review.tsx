"use client";

/**
 * Launch ads, third screen: the Owner's two decisions, one after the other (docs/marketing/07-launch.md).
 *   1. Approve ads and prepare: makes each campaign paused. It can't spend.
 *   2. Authorize spend and launch, or schedule it: allows spending on what was made, in the exact words above the button.
 * A Manager sees the same page and sends it to the Owner.
 */
import { useMutation } from "convex/react";
import { useEffect, useRef, useState } from "react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { CheckCircle2, ExternalLink, Lock, RefreshCw, ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { longDay } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import { AdStage } from "../look";
import { dollars } from "../shared";
import { headline } from "./live";
import { card, ChannelStanding, Checks, GoogleAccount, isMeta, MetaChoices, Preview, type Editing, type Launch, type LaunchChannel, type Step } from "./parts";
import { title } from "./plan";

const MADE = new Set(["paused_ready", "scheduled", "starting", "paused", "changed", "in_review", "eligible", "delivering", "rejected", "ended"]);

function ChannelCard({ launch, channel, editing, onStep }: { launch: Launch; channel: LaunchChannel; editing: Editing; onStep: (step: Step) => void }) {
  const { companyId } = useCompany();
  const again = useMutation(api.marketingLaunches.prepareAgain);
  const checkAgain = useMutation(api.marketingLaunches.checkAgain);
  const { busy, error, run } = useRun();
  const accounts = useRef<HTMLDivElement>(null);
  const can = launch.can.edit;
  const retry = channel.state === "failed" && launch.can.decide && launch.approval && !launch.approval.problem;
  const redo = channel.state === "blocked" && channel.ready.prepare && launch.approval && !launch.approval.problem;
  return (
    <section aria-label={channel.name} data-channel={channel.channel} className={cn(card, "grid gap-5")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold tracking-[-0.02em] text-strong">
          <IntegrationMark id={isMeta(channel.channel) ? "meta" : "google"} size="sm" /> {channel.name}
        </h2>
        <ChannelStanding channel={channel} />
      </div>
      <p aria-live="polite" className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {channel.words}
      </p>
      <dl className="grid gap-x-6 gap-y-2.5 text-sm sm:grid-cols-2">
        <Row label="Runs in" value={channel.account ? `${channel.account.name}, ${channel.account.masked}` : "No ad account chosen"} />
        {channel.page ? <Row label="Runs as" value={`${channel.page.name}${channel.page.instagramUsed ? ` and @${channel.page.instagram}` : ""}`} /> : null}
        <Row label="Planned" value={`${dollars(channel.dailyCents)} a day, ${dollars(channel.dailyCents * launch.brief.days)} over ${launch.brief.days} days`} />
        <Row label="People go to" value={channel.form ? `"${channel.form.name}" on Meta` : launch.brief.destination.label} />
      </dl>
      {channel.applied.length ? (
        <p className="flex items-start gap-2 text-sm text-foreground">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-foreground" aria-hidden />
          <span>Seen in {channel.platform === "google" ? "Google Ads" : "Meta"}: {channel.applied.join(", ")}.</span>
        </p>
      ) : null}
      {channel.differences.length ? (
        <ul className="grid gap-1 rounded-2xl bg-brand-500/[.06] dark:bg-brand-500/15 p-3 text-sm text-strong">
          {channel.differences.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      ) : null}
      {channel.differences.length && !channel.running && can ? <LookAgain launch={launch} channel={channel} /> : null}
      <div ref={accounts}>{can && !launch.ran ? channel.platform === "google" ? <GoogleAccount channel={channel} editing={editing} /> : <MetaChoices channel={channel} editing={editing} /> : null}</div>
      <Checks channel={channel} can={can} busy={busy || editing.busy} onFix={(action) => (action === "check_again" ? void run(() => checkAgain({ companyId, launchId: launch.id })) : action === "edit" || action === "choose_photo" ? onStep("plan") : accounts.current?.scrollIntoView({ block: "center" }))} />
      {retry || (redo && launch.can.decide) ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" loading={busy} className="max-sm:h-11 max-sm:w-full" onClick={() => void run(() => again({ companyId, launchId: launch.id, campaignId: channel.campaignId }))}>
            <RefreshCw className="size-4" aria-hidden /> Try again
          </Button>
          {launch.channels.length > 1 ? (
            <Button variant="ghost" disabled={editing.busy} className="max-sm:h-11 max-sm:w-full" onClick={() => void editing.edit({ op: "channels", channels: [isMeta(channel.channel) ? "google" : "meta"] })}>
              Go on without {channel.name}
            </Button>
          ) : null}
        </div>
      ) : null}
      {MADE.has(channel.state) ? (
        <a href={channel.providerLink} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-9 items-center gap-1.5 justify-self-start text-sm font-medium text-brand-300 underline-offset-2 hover:underline">
          Look at it in {channel.platform === "google" ? "Google Ads" : "Ads Manager"} <ExternalLink className="size-3.5" aria-hidden />
        </a>
      ) : null}
      <FormError message={error} />
    </section>
  );
}
/** How long the page waits for the platform's answer before it says so. The queue starts a check within a minute. */
const ANSWER_MS = 150_000;
/**
 * What is in the ad account isn't what was approved. Once it is put back there, this asks the platform again. The answer
 * is the time the campaign was last seen: until that moves, nothing new is known, and the page says it is waiting.
 */
function LookAgain({ launch, channel }: { launch: Launch; channel: LaunchChannel }) {
  const { companyId } = useCompany();
  const checkAgain = useMutation(api.marketingLaunches.checkAgain);
  const { busy, error, run } = useRun();
  const [asked, setAsked] = useState<{ seenAt: number | null; late: boolean } | null>(null);
  const answered = asked !== null && asked.seenAt !== channel.seenAt;
  const waiting = asked !== null && !answered && !asked.late;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setAsked((a) => (a ? { ...a, late: true } : a)), ANSWER_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  const where = channel.platform === "google" ? "Google Ads" : "Meta";
  return (
    <div className="grid gap-2.5" data-look-again>
      <p className="text-sm text-foreground">
        Put it back in {where}, then check again. Or change the plan here and approve it again.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          loading={busy || waiting}
          className="max-sm:h-11 max-sm:w-full"
          onClick={() => {
            const { seenAt } = channel;
            void run(async () => {
              await checkAgain({ companyId, launchId: launch.id });
              setAsked({ seenAt, late: false });
            });
          }}
        >
          <RefreshCw className="size-4" aria-hidden /> Check again
        </Button>
        <p role="status" className="min-w-0 flex-1 basis-44 text-sm text-muted-foreground">
          {waiting ? `Asking ${where}. This can take a minute or two.` : answered ? "Checked again. It's still different." : asked?.late ? `${where} hasn't answered yet. Try again.` : null}
        </p>
      </div>
      <FormError message={error} />
    </div>
  );
}
function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium text-strong [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}

export function ReviewScreen({ launch, editing, onStep, timezone }: { launch: Launch; editing: Editing; onStep: (step: Step) => void; timezone: string }) {
  const { companyId } = useCompany();
  const approve = useMutation(api.marketingLaunches.approve);
  const authorize = useMutation(api.marketingLaunches.authorize);
  const send = useMutation(api.marketingLaunches.sendToOwner);
  const { busy, error, run } = useRun();
  const { brief, plan, terms, can } = launch;
  const approved = launch.approval !== null && !launch.approval.problem;
  const working = launch.channels.some((c) => c.state === "preparing" || c.state === "checking" || c.state === "starting");
  const made = launch.channels.every((c) => c.state === "paused_ready" || c.state === "paused");
  // Past both decisions: on, about to be, or over. The page then says what the live page says, and offers no second go.
  const on = launch.channels.some((c) => c.running);
  const settled = on || launch.channels.some((c) => c.state === "scheduled" || c.state === "starting") || launch.channels.every((c) => c.state === "ended");
  const ready = approved && made && launch.channels.every((c) => c.ready.spend) && !launch.problems.length;
  const stops = launch.channels.flatMap((c) => c.checks.filter((k) => k.state === "blocked").map((k) => `${c.name}: ${k.words}`));
  const cantApprove = launch.problems[0] ?? launch.channels.flatMap((c) => c.checks.filter((k) => k.state === "blocked" && (k.id === "content" || k.id === "photo")).map((k) => `${c.name}: ${k.words}`))[0] ?? (launch.channels.some((c) => c.ready.prepare) ? null : (stops[0] ?? null));
  const press = <T,>(work: () => Promise<T>) => void run(work);
  return (
    <div className="grid min-w-0 gap-6">
      <header>
        <p className="text-sm font-medium text-muted-foreground">{launch.name}</p>
        <h1 className={cn(title, "mt-1")}>{settled ? headline(launch) : ready ? "Ready when you are." : approved ? (working ? "Getting it ready, paused." : "Prepared. A few things left.") : "Read it, then decide."}</h1>
        <p className="mt-2 max-w-2xl text-base text-foreground">
          {brief.hardLimit ? `${dollars(plan.totalCents)} at most` : `${dollars(plan.totalCents)} planned`} over {brief.days} days, {brief.startWords} to {brief.endWords}. New requests go to {launch.leadsGo}.
        </p>
      </header>

      <div className="grid min-w-0 items-start gap-6 @4xl/main:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] @4xl/main:gap-8">
        <div className="grid min-w-0 gap-5">
          {launch.channels.map((c) => (
            <ChannelCard key={c.campaignId} launch={launch} channel={c} editing={editing} onStep={onStep} />
          ))}
          <FormError message={editing.error} />
        </div>
        <div className="grid min-w-0 gap-5 @4xl/main:sticky @4xl/main:top-20">
          <section aria-labelledby="decide-1" data-decision="approve" className={cn(card, "grid gap-3", !approved && "border-brand-500 ring-2 ring-brand-500/40")}>
            <p className="text-sm font-medium text-muted-foreground">First</p>
            <h2 id="decide-1" className="text-xl leading-tight font-semibold tracking-[-0.03em] text-strong">
              {approved ? "The ads are approved" : "Approve the ads"}
            </h2>
            {approved ? (
              <p className="flex items-start gap-2 text-sm text-foreground">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-foreground" aria-hidden />
                By {launch.approval!.by}, {longDay(launch.approval!.at, timezone)}. Exactly as shown here.
              </p>
            ) : (
              <>
                <p className="text-sm text-foreground">Selestial makes {launch.channels.length > 1 ? "each campaign" : "the campaign"} in your ad account, <b className="font-semibold text-strong">paused</b>, and checks it against this page. It can&apos;t spend.{launch.channels.some((c) => isMeta(c.channel)) ? " You are also saying these ads are for your cleaning services, not for jobs, housing, credit or politics." : ""}</p>
                {launch.approval?.problem ? <p className="rounded-xl bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-sm text-strong">{launch.approval.problem}</p> : null}
                {can.decide ? (
                  <>
                    <Button size="lg" variant="primary" loading={busy} disabled={cantApprove !== null} onClick={() => press(() => approve({ companyId, launchId: launch.id, key: launch.key }))}>
                      Approve ads and prepare
                    </Button>
                    {cantApprove ? <p className="text-sm text-strong">{cantApprove}</p> : null}
                  </>
                ) : can.edit ? (
                  <>
                    <Button size="lg" variant="primary" loading={busy} disabled={launch.sentToOwner !== null || launch.brief.questions.length > 0} onClick={() => press(() => send({ companyId, launchId: launch.id }))}>
                      {launch.sentToOwner ? "Sent to the Owner" : "Send to the Owner"}
                    </Button>
                    <p className="text-sm text-muted-foreground">Only the Owner approves ads and spending. They get a link to this page.</p>
                  </>
                ) : null}
              </>
            )}
          </section>
          <section aria-labelledby="decide-2" data-decision="authorize" className={cn(card, "grid gap-3", ready && "border-brand-500 ring-2 ring-brand-500/40", !approved && "opacity-75")}>
            <p className="text-sm font-medium text-muted-foreground">Then, separately</p>
            <h2 id="decide-2" className="text-xl leading-tight font-semibold tracking-[-0.03em] text-strong">
              {settled ? (launch.authorization ? "The spending is allowed" : on ? "The spending isn't allowed now" : "This launch is over") : terms.scheduled ? "Allow the spending and schedule it" : "Allow the spending and launch"}
            </h2>
            <div className="rounded-2xl bg-muted/50 p-3.5">
              <p className="text-sm font-medium text-muted-foreground">{settled ? "What was allowed" : "You are allowing"}</p>
              <p data-terms className="mt-1 text-base leading-relaxed whitespace-pre-line text-strong">
                {settled && launch.authorization ? launch.authorization.summary : terms.summary}
              </p>
            </div>
            <ul className="grid gap-1.5 text-sm text-muted-foreground">
              <li className="flex gap-2">
                <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>{brief.hardLimit ? "Each platform stops at its total. " : `${launch.watching} `}Anyone who manages Marketing can stop the ads at any time.</span>
              </li>
              <li className="flex gap-2">
                <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>{launch.channels.map((c) => (c.platform === "google" ? "Google" : "Meta")).join(" and ")} charge{launch.channels.length > 1 ? "" : "s"} your ad account directly. It isn&apos;t part of your Selestial plan or credits. Selestial never raises a budget or moves money between places by itself.</span>
              </li>
            </ul>
            {settled ? (
              <Button size="lg" variant="outline" className="w-full" onClick={() => onStep("live")}>
                {on ? "See, pause or stop them" : "See how it went"}
              </Button>
            ) : can.decide ? (
              <>
                <HoldButton label={terms.scheduled ? "Hold to authorize and schedule" : "Hold to authorize spend and launch"} holdingLabel="Keep holding" busy={busy} disabled={!ready} className="w-full" onConfirm={() => press(async () => (await authorize({ companyId, launchId: launch.id, key: launch.key, summary: terms.summary }), onStep("live")))} />
                {!ready ? <p className="text-sm text-strong">{!approved ? "Approve the ads first." : working ? "Waiting for the ads to be prepared and checked." : (launch.problems[0] ?? stops[0] ?? launch.channels.find((c) => c.state !== "paused_ready" && c.state !== "paused")?.words)}</p> : null}
              </>
            ) : (
              <p className="text-sm font-medium text-strong">Only the Owner allows ad spending.</p>
            )}
          </section>
          <FormError message={error} />
        </div>
      </div>
      <details className={card}>
        <summary className="flex min-h-11 cursor-pointer items-center text-base font-semibold text-strong">See the ads again</summary>
        <AdStage className={cn("mt-4 w-full gap-7", launch.channels.length > 1 && "@2xl/main:grid-cols-2")}>
          {launch.channels.map((c) => (
            <Preview key={c.campaignId} channel={c} launch={launch} />
          ))}
        </AdStage>
      </details>
    </div>
  );
}
