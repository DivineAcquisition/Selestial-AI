"use client";

/**
 * A launch after the Owner allowed it: what each platform was last seen doing, what it led to, what needs someone, and
 * Pause and Stop. A platform's own counts and Selestial's records are shown apart. "Showing" is said only when the
 * platform reported that people saw the ad, and "paused" only when it confirmed it.
 */
import { useMutation } from "convex/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { onViolet, onVioletQuiet, VioletPanel } from "@/components/app/one-answer";
import { useNow } from "@/components/app/use-now";
import { AlertTriangle, PauseCircleIcon, XCircle } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import { dollars, plural } from "../shared";
import { card, ChannelStanding, LAUNCH_PATH, type Launch, type Step } from "./parts";

const KNOWN = (cents: number | null | undefined) => (cents === null || cents === undefined ? "Not known yet" : dollars(cents));
const DONE: Record<string, string> = { create_paused: "made, paused", activate: "turned on", resume: "turned back on", pause: "paused", adjust_budget: "budget changed" };
/** What was asked for, while it hasn't happened: never worded as done. */
const ASKED: Record<string, string> = { create_paused: "make it, paused", activate: "turn it on", resume: "turn it back on", pause: "pause it", adjust_budget: "change its budget" };
const STEP_STATE: Record<string, string> = { queued: "starting", running: "under way", scheduled: "scheduled", awaiting_approval: "waiting for approval", uncertain: "checking", failed: "didn't happen", cancelled: "cancelled", done: "" };

export function headline(launch: Launch): string {
  const states = launch.channels.map((c) => c.state);
  if (launch.attention) return "This needs you.";
  if (states.includes("pause_pending")) return "Stopping. Not confirmed yet.";
  if (states.every((s) => s === "scheduled")) return "Scheduled.";
  if (states.some((s) => s === "starting" || s === "checking")) return "Turning on.";
  if (states.includes("delivering")) return "Your ads are showing.";
  if (states.includes("in_review")) return "In review.";
  if (states.includes("eligible")) return "On. Nobody has seen it yet.";
  if (states.every((s) => s === "ended")) return "Finished.";
  if (states.every((s) => s === "paused" || s === "ended" || s === "paused_ready")) return launch.stoppedAt ? "Advertising stopped." : "Paused.";
  if (states.includes("rejected")) return "An ad wasn't approved.";
  return "Here's where it stands.";
}

export function LiveScreen({ launch, onStep, timezone }: { launch: Launch; onStep: (step: Step) => void; timezone: string }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const now = useNow();
  const pause = useMutation(api.marketingLaunches.pause);
  const stop = useMutation(api.marketingLaunches.stop);
  const goOn = useMutation(api.marketingLaunches.continueWith);
  const reuse = useMutation(api.marketingLaunches.reuse);
  const budget = useMutation(api.marketingLaunches.changeBudget);
  const { busy, error, run } = useRun();
  const [asking, setAsking] = useState(false);
  type Rows = { campaignId: Launch["channels"][number]["campaignId"]; name: string; fromCents: number; toCents: number }[];
  const [review, setReview] = useState<Rows | null>(null);
  const base = { companyId, launchId: launch.id };
  const running = launch.channels.some((c) => c.running);
  const waiting = launch.channels.some((c) => c.state === "scheduled" || c.state === "starting" || c.state === "checking");
  // Paused from another tab while this one was asking: the question doesn't wait there for the next time they run.
  if (asking && !running && !waiting) setAsking(false);
  const next = launch.channels.map((c) => c.nextLookAt).filter((t): t is number => t !== null).sort((a, b) => a - b)[0];
  const r = launch.results;
  const act = (action: NonNullable<Launch["alerts"][number]["action"]>) => {
    if (action.do === "pause") void run(() => pause(base));
    if (action.do === "stop") setAsking(true);
    if (action.do === "reuse") void run(async () => router.push(`${LAUNCH_PATH}/${await reuse(base)}?step=plan`));
    if (action.do === "change_budget" && action.rows) setReview(action.rows);
    if (action.do === "continue") document.getElementById("decide")?.scrollIntoView({ block: "center" });
  };
  const alerts = launch.alerts.filter((a) => a.id !== "partial");
  return (
    <div className="grid min-w-0 gap-6">
      <VioletPanel label="Where it stands" className="p-5 sm:p-8">
        <p className="text-sm font-medium text-white/88">{launch.name}</p>
        <h1 aria-live="polite" className="mt-1 font-heading text-[2.1rem] leading-[1.04] font-semibold tracking-[-0.045em] text-balance @2xl/main:text-[3rem]">
          {headline(launch)}
        </h1>
        <p className="mt-2.5 max-w-2xl text-base text-white/92">
          {launch.stoppedAt && !running ? "The permission to spend has ended. Only the Owner can give a new one. " : launch.authorization ? `${launch.authorization.by} allowed ${dollars(launch.terms.totalCents)} until ${launch.brief.endWords}. ` : ""}New requests go to {launch.leadsGo}.
          {next && now ? ` Marketing looks again ${next <= now ? "in a few minutes" : whenLabel(next, now, timezone).toLowerCase()}.` : ""}
        </p>
        <ul className="mt-5 grid gap-2.5 @2xl/main:grid-cols-2">
          {launch.channels.map((c) => (
            <li key={c.campaignId} data-live={c.channel} className="rounded-2xl bg-card p-4 text-strong">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-base font-semibold">{c.name}</span>
                <ChannelStanding channel={c} />
              </div>
              <p className="mt-1.5 text-sm text-foreground [overflow-wrap:anywhere]">{c.words}</p>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {dollars(c.runningDailyCents ?? c.dailyCents)} a day{c.seenAt && now ? `. Last seen ${whenLabel(c.seenAt, now, timezone).toLowerCase()}` : ""}
              </p>
            </li>
          ))}
        </ul>
        {launch.can.edit && (running || waiting) ? (
          <div className="mt-5 flex flex-wrap gap-2.5">
            {asking ? (
              <>
                <button type="button" disabled={busy} className={onViolet} onClick={() => void run(() => stop(base)).then(() => setAsking(false))}>
                  Yes, stop advertising
                </button>
                <button type="button" className={onVioletQuiet} onClick={() => setAsking(false)}>
                  Keep going
                </button>
                <p className="w-full text-sm text-white/92">Every ad here is paused and its permission to spend ends now. The Owner can start it again later.</p>
              </>
            ) : (
              <>
                {running ? (
                  <button type="button" disabled={busy} className={onVioletQuiet} onClick={() => void run(() => pause(base))}>
                    <PauseCircleIcon className="size-4" aria-hidden /> Pause
                  </button>
                ) : null}
                <button type="button" disabled={busy} className={onVioletQuiet} onClick={() => setAsking(true)}>
                  Stop advertising
                </button>
              </>
            )}
          </div>
        ) : null}
      </VioletPanel>
      <FormError message={error} />

      {launch.attention ? (
        <section id="decide" aria-labelledby="decide-title" className={cn(card, "grid gap-3 border-destructive/50")}>
          <h2 id="decide-title" className="text-xl font-semibold tracking-[-0.03em] text-strong">
            {launch.channels.length > 1 ? "One of the two couldn't start" : "It couldn't start"}
          </h2>
          <p className="text-base text-foreground [overflow-wrap:anywhere]">{launch.attention.words}</p>
          {launch.can.decide ? (
            <>
              <p className="text-sm text-muted-foreground">Fix the problem and review both again, or go on with one at its own amount. Either way you approve and allow the spending again.</p>
              <div className="flex flex-wrap gap-2.5">
                <Button variant="primary" className="max-sm:h-11 max-sm:w-full" onClick={() => onStep("review")}>
                  Review {launch.channels.length > 1 ? "both" : "it"} again
                </Button>
                {launch.channels.length > 1
                  ? launch.channels.map((c) => (
                      <Button key={c.campaignId} variant="outline" loading={busy} disabled={running} className="max-sm:h-11 max-sm:w-full" onClick={() => void run(async () => (await goOn({ ...base, campaignId: c.campaignId }), onStep("review")))}>
                        {c.name} only, {dollars(c.dailyCents)} a day
                      </Button>
                    ))
                  : null}
              </div>
              {running ? <p className="text-sm text-strong">Waiting for the other ad to be confirmed paused.</p> : null}
            </>
          ) : (
            <p className="text-sm font-medium text-strong">The Owner decides how to go on.</p>
          )}
        </section>
      ) : null}

      {alerts.length ? (
        <section aria-labelledby="attention" className="grid gap-3">
          <h2 id="attention" className="font-heading type-section text-strong">
            Needs attention
          </h2>
          <ul className="grid gap-2.5">
            {alerts.map((a) => {
              const Icon = a.tone === "stop" ? XCircle : AlertTriangle;
              return (
                <li key={a.id} data-alert={a.id.split(":")[0]} className={cn("flex flex-wrap items-start gap-3 rounded-[1.35rem] border bg-card p-4", a.tone === "stop" ? "border-destructive/50" : "border-warning/40")}>
                  <Icon className={cn("mt-0.5 size-5 shrink-0", a.tone === "stop" ? "text-destructive-foreground" : "text-warning-foreground")} aria-hidden />
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block text-base font-semibold text-strong">{a.title}</span>
                    <span className="block text-sm text-muted-foreground [overflow-wrap:anywhere]">{a.detail}</span>
                  </span>
                  {a.action && (launch.can.edit || a.action.href) && !(a.action.do === "change_budget" && !launch.can.decide) ? (
                    a.action.href ? (
                      <Button variant="outline" className="max-sm:h-11 max-sm:w-full" render={<a href={a.action.href} {...(a.action.href.startsWith("http") ? { target: "_blank", rel: "noreferrer noopener" } : {})} />}>
                        {a.action.label}
                      </Button>
                    ) : (
                      <Button variant="outline" disabled={busy} className="max-sm:h-11 max-sm:w-full" onClick={() => act(a.action!)}>
                        {a.action.label}
                      </Button>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {review ? (
        <section aria-labelledby="review-change" className={cn(card, "grid gap-3 border-brand-500 ring-2 ring-brand-500/40")}>
          <h2 id="review-change" className="text-xl font-semibold tracking-[-0.03em] text-strong">
            Review changes
          </h2>
          <ul className="grid gap-1.5 text-base">
            {review.map((row) => (
              <li key={row.campaignId} className="flex flex-wrap justify-between gap-2">
                <span className="text-muted-foreground">{row.name}</span>
                <span className="font-medium text-strong">
                  <s className="font-normal text-muted-foreground">{dollars(row.fromCents)}</s> → {dollars(row.toCents)} a day
                </span>
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">You are allowing these daily amounts until {launch.brief.endWords}. They are averages; a day can cost more.</p>
          <div className="flex flex-wrap items-center gap-2.5">
            <HoldButton label="Hold to change the budgets" holdingLabel="Keep holding" busy={busy} onConfirm={() => void run(async () => (await budget({ ...base, rows: review.map(({ campaignId, fromCents, toCents }) => ({ campaignId, fromCents, toCents })) }), setReview(null)))} />
            <Button variant="ghost" onClick={() => setReview(null)} className="max-sm:h-11">
              Not now
            </Button>
          </div>
        </section>
      ) : null}

      {r ? (
        <section aria-labelledby="results" className={cn(card, "grid gap-5")}>
          <div>
            <h2 id="results" className="text-xl font-semibold tracking-[-0.03em] text-strong">
              What it led to
            </h2>
            <p className="text-sm text-muted-foreground">Spend is what the platforms reported{r.together.partial ? ", and part of it isn't known yet" : ""}. Everything after it is from your own records.</p>
          </div>
          <dl className="grid grid-cols-2 gap-2.5 @2xl/main:grid-cols-4">
            {[
              ["Spent", KNOWN(r.together.spendCents)],
              ["Asked", String(r.together.inquiries)],
              ["Qualified", String(r.together.qualified)],
              ["Walkthroughs", String(r.together.walkthroughs)],
              ["Jobs booked", String(r.together.booked)],
              ["Customers who paid", String(r.together.paidCustomers)],
              ["Collected, after refunds", r.together.collectedCents === null ? "For Owners and Managers" : dollars(r.together.collectedCents)],
              ["Cost per booked job", r.together.costPerBookedCents === null ? "Not enough yet" : dollars(r.together.costPerBookedCents)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-2xl bg-muted/45 px-3.5 py-3">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="mt-0.5 text-lg font-semibold tracking-[-0.02em] text-strong tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Each place on its own">
            <table className="w-full min-w-[34rem] text-left text-sm">
              <thead className="text-muted-foreground">
                <tr className="border-b border-line-subtle">
                  <th className="py-2 pr-3 font-medium">Place</th>
                  <th className="px-3 py-2 font-medium">Spent</th>
                  <th className="px-3 py-2 font-medium">Clicks</th>
                  <th className="px-3 py-2 font-medium">Leads, it says</th>
                  <th className="px-3 py-2 font-medium">Asked, in your records</th>
                  <th className="px-3 py-2 font-medium">Booked</th>
                </tr>
              </thead>
              <tbody>
                {r.channels.map((c) => (
                  <tr key={c.campaignId} className="border-b border-line-subtle last:border-0">
                    <th scope="row" className="py-2.5 pr-3 font-medium text-strong">
                      {c.name}
                    </th>
                    <td className="px-3 py-2.5 tabular-nums">{KNOWN(c.reported.spendCents)}</td>
                    <td className="px-3 py-2.5 tabular-nums">{c.reported.spendCents === null ? "Not known yet" : c.reported.clicks}</td>
                    <td className="px-3 py-2.5 tabular-nums">{c.reported.leads ?? "Not known yet"}</td>
                    <td className="px-3 py-2.5 tabular-nums">{c.inquiries}</td>
                    <td className="px-3 py-2.5 tabular-nums">{c.booked}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-sm text-muted-foreground">
            The two lead counts are never added together. Someone who came through both places is counted once above.{r.unmatched ? ` ${plural(r.unmatched, "lead")} came from other ads or forms and ${r.unmatched === 1 ? "isn't" : "aren't"} counted here.` : ""}
          </p>
        </section>
      ) : null}

      <section aria-labelledby="did" className={cn(card, "grid gap-3")}>
        <h2 id="did" className="text-xl font-semibold tracking-[-0.03em] text-strong">
          What Marketing did
        </h2>
        <ul className="grid gap-2 text-sm">
          {launch.steps.map((s) => (
            <li key={s.id} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 border-b border-line-subtle pb-2 last:border-0 last:pb-0">
              <span className="min-w-0 flex-1 basis-56">
                <span className="font-medium text-strong">
                  {s.name}: {(s.state === "done" ? DONE : ASKED)[s.kind] ?? s.kind}
                  {STEP_STATE[s.state] ? `, ${STEP_STATE[s.state]}` : ""}
                </span>
                {s.result ? <span className="block text-muted-foreground [overflow-wrap:anywhere]">{s.result}</span> : null}
              </span>
              <span className="text-muted-foreground">{now ? whenLabel(s.at, now, timezone) : ""}</span>
            </li>
          ))}
        </ul>
        {launch.can.edit ? (
          <div className="flex flex-wrap gap-2.5 border-t border-line-subtle pt-3.5">
            {!running && !waiting && launch.can.decide && !launch.attention ? (
              <Button variant="outline" className="max-sm:h-11" onClick={() => onStep("review")}>
                Review and start again
              </Button>
            ) : null}
            <Button variant="ghost" loading={busy} className="max-sm:h-11" onClick={() => void run(async () => router.push(`${LAUNCH_PATH}/${await reuse(base)}?step=plan`))}>
              Run it again with new dates
            </Button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
