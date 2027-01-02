"use client";

/**
 * Publishing approved posts (docs/marketing/02-execution.md): where Marketing can publish, the dialog that publishes or
 * schedules one approved post, and the log of what went out. A post shows as published on a place only once that
 * platform returned the post's id. Anything that isn't connected still works the old way: copy the post and post it
 * yourself.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { BrandMark, IntegrationMark } from "@/components/app/integration-mark";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { useNow } from "@/components/app/use-now";
import { CheckCircle2, ExternalLink, RotateCcw, ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { PublishTarget } from "../../../../convex/lib/marketing/schema";

type Overview = FunctionReturnType<typeof api.marketingExecution.overview>;
type StepRow = Overview["steps"][number];
export type PublishResult = { target: PublishTarget; state: "published" | "failed" | "uncertain"; externalId: string | null; url: string | null; at: number; problem: string | null };

export const TARGET_WORDS: Record<PublishTarget, string> = { facebook: "Facebook Page", instagram: "Instagram", google_business: "Google Business Profile" };
const RESULT_WORDS: Record<PublishResult["state"], string> = { published: "Published", failed: "Not published", uncertain: "Checking whether it went out" };
const STEP_STATE: Record<StepRow["state"], string> = { awaiting_approval: "Waiting for approval", scheduled: "Scheduled", queued: "Starting", running: "Under way", done: "Done", failed: "Didn't happen", cancelled: "Cancelled", uncertain: "Checking with the platform" };
const META_OUTCOME: Record<string, string> = {
  failed: "Meta didn't finish connecting, so nothing was connected. Try again.",
  declined: "Meta wasn't allowed to publish for you, so nothing was connected.",
  expired: "That Meta sign-in took too long or was already used. Start again.",
  no_permission: "Meta didn't grant permission to publish to a Page (pages_manage_posts), so nothing was kept. Start again and allow it.",
};

/** What each place says about a post, from the platform's own answers. */
export function PublishResults({ results }: { results: readonly PublishResult[] }) {
  if (!results.length) return null;
  return (
    <ul className="grid gap-1 text-xs">
      {results.map((r) => (
        <li key={r.target} className="flex flex-wrap items-center gap-1.5">
          <BrandMark words={TARGET_WORDS[r.target]} className="mr-1.5 -mt-0.5 inline-flex align-middle" />
          <span className="font-medium text-strong">{TARGET_WORDS[r.target]}:</span>
          <span className={r.state === "published" ? "text-success-foreground" : r.state === "failed" ? "text-destructive" : "text-warning-foreground"}>{RESULT_WORDS[r.state]}</span>
          {r.url ? (
            <a href={r.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-0.5 font-medium text-brand-300 underline-offset-2 hover:underline">
              <ExternalLink className="size-3" aria-hidden /> View
            </a>
          ) : null}
          {r.problem ? <span className="text-muted-foreground">{r.problem}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** Publish one approved post now, or at a time. The person decides; Selestial checks the post again when it goes. */
export function PublishPost({ open, itemId, onClose }: { open: boolean; itemId: Id<"marketingContentItems">; onClose: () => void }) {
  const { companyId } = useCompany();
  const overview = useQuery(api.marketingExecution.overview, open ? { companyId } : "skip");
  const publish = useMutation(api.marketingExecution.publishPost);
  const { busy, error, run } = useRun();
  const [chosen, setChosen] = useState<PublishTarget[]>([]);
  const [when, setWhen] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const targets = overview?.targets;
  const toggle = (t: PublishTarget, on: boolean) => setChosen((prev) => (on ? [...new Set([...prev, t])] : prev.filter((x) => x !== t)));
  return (
    <Modal open={open} onClose={onClose} title="Publish this post" description="It goes out exactly as approved. Selestial says it's published only once the platform confirms it, and never posts it twice to the same place.">
      {!targets ? (
        <Skeleton className="h-24 rounded-xl" />
      ) : done ? (
        <div className="grid gap-3">
          <p role="status" className="flex items-start gap-2 text-sm text-strong">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-foreground" aria-hidden /> {done}
          </p>
          <Button className="justify-self-end" onClick={onClose}>
            Close
          </Button>
        </div>
      ) : (
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const scheduledFor = when ? new Date(when).getTime() : undefined;
              const result = await publish({ companyId, itemId, targets: chosen, ...(scheduledFor ? { scheduledFor } : {}) });
              setDone(result.state === "scheduled" ? "Scheduled. It's checked again at that time before it goes out." : result.existing ? "Already on its way. Nothing was sent twice." : "Sent to the platform. It shows as published once the platform confirms it.");
            });
          }}
        >
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium text-strong">Where</legend>
            {(Object.keys(TARGET_WORDS) as PublishTarget[]).map((t) => (
              <label key={t} className="flex items-start gap-2 text-sm">
                <Checkbox checked={chosen.includes(t)} disabled={!targets[t].ok} onCheckedChange={(on) => toggle(t, on)} />
                <span>
                  <span className={targets[t].ok ? "text-strong" : "text-muted-foreground"}>{targets[t].label}</span>
                  {!targets[t].ok ? <span className="block text-xs text-muted-foreground">{targets[t].why}</span> : null}
                </span>
              </label>
            ))}
          </fieldset>
          <Field label="When" hint="Leave blank to publish now. Up to 60 days ahead.">
            <TextInput type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} />
          </Field>
          <FormError message={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!chosen.length} loading={busy}>
              {when ? "Schedule" : "Publish now"}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/** Creative Studio › Posts › Where they go: where posts can go, and what went out. */
export function PublishingView() {
  const { companyId, timezone } = useCompany();
  const params = useSearchParams();
  const connection = useStableQuery(api.marketingPublishing.connection, { companyId });
  const overview = useStableQuery(api.marketingExecution.overview, { companyId });
  const now = useNow();
  const outcome = params.get("meta");
  const pending = outcome === "confirm" ? params.get("pending") : null;
  if (!connection || !overview) return <Skeleton className="h-40 rounded-2xl" />;
  const posts = overview.steps.filter((s) => s.kind === "publish_post");
  return (
    <div className="grid gap-4">
      <p className="flex items-start gap-2 rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-sm text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-strong" aria-hidden />
        <span>Only approved posts are published, exactly as approved, to places you connected. Whether Marketing may publish or schedule on its own is set in Agent Controls; it starts on Ask me first. Anywhere not connected, copy the post and post it yourself.</span>
      </p>
      {pending ? <PagesConfirm token={pending} /> : outcome && META_OUTCOME[outcome] ? <p className="rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3.5 py-3 text-sm text-strong">{META_OUTCOME[outcome]}</p> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <MetaPublishingCard connection={connection} />
        <section aria-labelledby="gbp-publishing" className="grid content-start gap-2 rounded-2xl white-box p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 id="gbp-publishing" className="flex items-center gap-2 text-sm font-semibold text-strong">
              <IntegrationMark id="google-business-profile" size="sm" /> Google Business Profile
            </h3>
            <span className="text-xs font-medium text-muted-foreground">{overview.targets.google_business.ok ? "Ready" : "Not ready"}</span>
          </div>
          <p className="text-sm text-muted-foreground">{overview.targets.google_business.ok ? "Posts go to your connected Business Profile location as updates." : overview.targets.google_business.why}</p>
          <Button size="sm" variant="outline" className="justify-self-start" render={<a href="/app/settings/connected-apps" />}>
            Google connections
          </Button>
        </section>
      </div>
      <section aria-labelledby="publish-log" className="grid gap-2">
        <h3 id="publish-log" className="text-sm font-semibold text-strong">
          Recent posts
        </h3>
        {posts.length ? (
          <ul className="grid gap-2">
            {posts.map((step) => (
              <PostStep key={step._id} step={step} timezone={timezone} now={now} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing published through Selestial yet.</p>
        )}
      </section>
    </div>
  );
}

function PostStep({ step, timezone, now }: { step: StepRow; timezone: string; now: number | null }) {
  const { companyId } = useCompany();
  const unschedule = useMutation(api.marketingExecution.unschedule);
  const { busy, error, run } = useRun();
  return (
    <li className="grid gap-1 rounded-xl white-box px-3.5 py-2.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-strong">{step.targets.map((t) => TARGET_WORDS[t]).join(", ")}</span>
        <span className="text-xs font-medium text-muted-foreground">
          {STEP_STATE[step.state]}
          {step.runAt && step.state === "scheduled" && now ? ` · ${whenLabel(step.runAt, now, timezone)}` : ""}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">{step.result ?? step.reason}</p>
      {step.state === "scheduled" || step.state === "awaiting_approval" ? (
        <Button size="xs" variant="ghost" className="justify-self-start" loading={busy} onClick={() => void run(() => unschedule({ companyId, actionId: step._id }))}>
          Don&apos;t publish it
        </Button>
      ) : null}
      <FormError message={error} />
    </li>
  );
}

function MetaPublishingCard({ connection }: { connection: FunctionReturnType<typeof api.marketingPublishing.connection> }) {
  const { companyId } = useCompany();
  const start = useMutation(api.marketingPublishing.startConnect);
  const disconnect = useMutation(api.marketingPublishing.disconnect);
  const { busy, error, run } = useRun();
  const connected = connection.status === "connected" || connection.status === "needs_attention";
  const state = !connection.available ? "Not available yet" : connection.status === "connected" ? "Connected" : connection.status === "needs_attention" ? "Needs attention" : "Not connected";
  return (
    <section aria-labelledby="meta-publishing" className="grid content-start gap-2 rounded-2xl white-box p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 id="meta-publishing" className="flex items-center gap-2 text-sm font-semibold text-strong">
          <IntegrationMark id="meta" size="sm" /> Facebook Page and Instagram
        </h3>
        <span className="text-xs font-medium text-muted-foreground">{state}</span>
      </div>
      {connected && connection.page ? (
        <p className="text-sm text-muted-foreground">
          Publishing to <span className="font-medium text-strong">{connection.page.name}</span>
          {connection.page.instagram ? (connection.instagramAllowed ? ` and Instagram @${connection.page.instagram}` : `. Instagram @${connection.page.instagram} is linked, but Meta didn't allow publishing to it`) : ". No Instagram account is linked to this Page"}
          {connection.person ? `, as ${connection.person}.` : "."}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{connection.available ? "Asks Meta for permission to publish to one Page you manage, and to its linked Instagram account. It asks for nothing about ads." : "Publishing to Facebook and Instagram needs Meta's approval of Selestial first. Until then, copy approved posts and post them yourself."}</p>
      )}
      {connection.problem ? <p className="rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-sm text-strong">{connection.problem}</p> : null}
      <div className="flex flex-wrap gap-2">
        {connection.canConnect && connection.available ? (
          <Button
            size="sm"
            variant={connected ? "outline" : "default"}
            loading={busy}
            onClick={() =>
              void run(async () => {
                const { url } = await start({ companyId, returnTo: window.location.origin });
                window.location.assign(url);
              })
            }
          >
            {connected ? (
              <>
                <RotateCcw className="size-4" aria-hidden /> Reconnect
              </>
            ) : (
              <>
                <ExternalLink className="size-4" aria-hidden /> Connect a Facebook Page
              </>
            )}
          </Button>
        ) : null}
        {connection.canConnect && connected ? (
          <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => disconnect({ companyId }))}>
            Disconnect
          </Button>
        ) : null}
      </div>
      {!connection.canConnect ? <p className="text-xs text-muted-foreground">The Owner connects where Marketing publishes.</p> : null}
      <FormError message={error} />
    </section>
  );
}

function PagesConfirm({ token }: { token: string }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const pending = useQuery(api.marketingPublishing.pending, { companyId, token });
  const confirm = useMutation(api.marketingPublishing.confirmConnect);
  const { busy, error, run } = useRun();
  const [pageId, setPageId] = useState<string | null>(null);
  const done = () => router.replace("/app/agents/marketing/content-creative?view=publishing", { scroll: false });
  if (pending === undefined) return <Skeleton className="h-28 rounded-2xl" />;
  if (pending === null) return <p className="rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3.5 py-3 text-sm text-strong">That Meta sign-in isn&apos;t waiting any more, or someone else started it. Nothing was connected.</p>;
  const chosen = pageId ?? (pending.pages.length === 1 ? pending.pages[0].id : null);
  return (
    <section aria-labelledby="pages-confirm" className="grid gap-3 rounded-2xl border border-brand-500/40 bg-brand-500/[0.04] p-4">
      <h3 id="pages-confirm" className="text-sm font-semibold text-strong">
        Choose the Page to publish to
      </h3>
      <p className="text-sm text-muted-foreground">
        Signed in as <span className="font-medium text-strong">{pending.person || "a Meta user"}</span>. Approved posts go to this Page, and to its Instagram account if one is linked.
      </p>
      {pending.pages.length ? (
        <Field label="Facebook Page">
          <Select value={chosen} onValueChange={setPageId} options={pending.pages.map((p) => ({ value: p.id, label: p.instagramName ? `${p.name} (Instagram @${p.instagramName})` : p.name }))} placeholder="Choose a Page" />
        </Field>
      ) : (
        <p className="text-sm text-strong">Meta listed no Pages this person manages. Sign in as someone who manages the Page.</p>
      )}
      <FormError message={error} />
      <Button
        size="sm"
        className="justify-self-start"
        disabled={!chosen}
        loading={busy}
        onClick={() =>
          void run(async () => {
            await confirm({ companyId, token, pageId: chosen! });
            done();
          })
        }
      >
        Publish to this Page
      </Button>
    </section>
  );
}
