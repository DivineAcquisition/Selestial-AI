"use client";

/**
 * What the Owner has now. It leads with what they can send today (two booking links, two hiring links, the support
 * address), and "Your business is ready" appears only when every part that applies was checked. Every state, count and
 * time is the server's (convex/launch.ts status); nothing here estimates or animates by itself.
 */
import { useMutation } from "convex/react";
import Link from "next/link";

import { StatusPill } from "@/components/app/agentic/status";
import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { ArrowUpRight, RefreshCw } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/fields/disclosure";
import { useConfirm } from "@/components/ui/fields/confirm";

import { api } from "../../../../../convex/_generated/api";
import { CHECKLIST } from "../../../../../convex/lib/launch/checklist";
import { CopyText, Frame, ITEM_TONE, PublicLink, RowPill, Section, when, type Status, type StatusItem } from "./shared";

const WHO = { owner: "You", selestial: "Selestial", reviewer: "A qualified reviewer", provider: "The service it uses" } as const;

function Item({ item, isOwner }: { item: StatusItem; isOwner: boolean }) {
  const { companyId } = useCompany();
  const retry = useMutation(api.launch.retry);
  const { busy, error, run } = useRun();
  const inside = item.links.filter((link) => !link.public);
  return (
    <li className="grid min-w-0 gap-1.5 border-t border-border py-3 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1.5">
        <div className="min-w-0 flex-1 basis-60">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-strong">
            <span className="min-w-0 break-words">{item.title}</span>
            <StatusPill tone={ITEM_TONE[item.state]} label={item.stateWords} />
            {item.how === "reused" && item.state === "done" ? <span className="text-xs font-normal text-muted-foreground">Already yours</span> : null}
          </p>
          <p className="text-sm break-words text-muted-foreground">{item.words}</p>
          {item.live?.published && item.live.running === false ? <p className="text-xs text-warning-foreground">Published, not running{item.live.why ? `: ${item.live.why}` : "."}</p> : null}
          {item.blocker ? <p className="text-xs text-muted-foreground">{WHO[item.blocker.who]} can sort this out.</p> : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {item.blocker?.action ? (
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" render={<Link href={item.blocker.action.href} />}>
              {item.blocker.action.label}
            </Button>
          ) : null}
          {inside.slice(0, 1).map((link) => (
            <Button key={link.href} variant="ghost" size="sm" className="min-h-11 sm:min-h-8" render={<Link href={link.href} />} aria-label={`${link.label}: ${item.title}`}>
              {link.label}
              <ArrowUpRight className="size-3.5" aria-hidden />
            </Button>
          ))}
          {isOwner && item.canRetry && item.state !== "done" ? (
            <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" loading={busy} onClick={() => void run(() => retry({ companyId, key: item.key }))} aria-label={`Try again: ${item.title}`}>
              <RefreshCw className="size-3.5" aria-hidden />
              Try again
            </Button>
          ) : null}
        </div>
      </div>
      {item.facts.length ? (
        <dl className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs">
          {item.facts.map((fact) => (
            <div key={fact.label} className="flex min-w-0 gap-1">
              <dt className="shrink-0 text-muted-foreground">{fact.label}:</dt>
              <dd className="min-w-0 break-words text-strong">{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <FormError message={error} />
    </li>
  );
}

function Counts({ status }: { status: Status }) {
  const { headline, creative } = status;
  const marketing = status.rows.find((row) => row.row === "marketing");
  const parts = [`${headline.rowsReady} of ${headline.rowsThatApply} parts ready`];
  if (headline.working) parts.push(`${headline.working} still being worked on`);
  if (headline.needsYou) parts.push(`${headline.needsYou} ${headline.needsYou === 1 ? "needs" : "need"} you`);
  if (marketing?.state === "working") parts.push(`${creative.images} of 8 images and ${creative.videos} of 2 videos ready`);
  if (headline.notOnPlan) parts.push(`${headline.notOnPlan} not on your plan`);
  return <p role="status">{parts.join(" · ")}.</p>;
}

export function LaunchResult({ status }: { status: Status }) {
  const { companyId } = useCompany();
  const recheck = useMutation(api.launch.recheck);
  const retry = useMutation(api.launch.retry);
  const takeBack = useMutation(api.launch.undo);
  const { busy, error, run } = useRun();
  const { ask, element } = useConfirm();
  const booking = status.publicLinks.filter((row) => row.key.startsWith("form:") && row.state !== "private");
  const hiring = status.publicLinks.filter((row) => row.key.startsWith("apply:") && row.state !== "private");
  const links = (rows: typeof booking) =>
    rows.map((row) =>
      row.open && row.url ? (
        <PublicLink key={row.key} title={row.title} url={row.url}>
          {row.message ? (
            <div className="grid gap-2 rounded-lg bg-brand-subtle p-3">
              <p className="text-sm break-words text-strong">{row.message}</p>
              <span>
                <CopyText value={row.message} label={`the post for ${row.title.toLowerCase()}`} idle="Copy post" />
              </span>
            </div>
          ) : null}
        </PublicLink>
      ) : (
        <li key={row.key} className="rounded-xl border border-dashed border-border px-3.5 py-3 text-sm">
          <span className="block font-medium text-strong">{row.title}</span>
          <span className="block text-muted-foreground">{row.words}</span>
        </li>
      ),
    );

  return (
    <Frame
      eyebrow={status.company}
      title={status.headline.title}
      back={{ label: "Home", href: "/app" }}
      lead={<Counts status={status} />}
      aside={
        status.isOwner ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" render={<Link href="/app/setup/launch?edit=1" />}>
              Change what you approved
            </Button>
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" loading={busy} onClick={() => void run(() => recheck({ companyId }))}>
              <RefreshCw className="size-3.5" aria-hidden />
              Check everything
            </Button>
          </div>
        ) : null
      }
    >
      <FormError message={error} />
      <Section id="links" title="Links you can send today" lead="Each one was opened from outside Selestial before it was shown here.">
        <div className="grid min-w-0 gap-4 lg:grid-cols-2">
          <div className="grid min-w-0 content-start gap-2">
            <h3 className="text-xs font-semibold text-muted-foreground">For customers</h3>
            <ul className="grid min-w-0 gap-2">{links(booking)}</ul>
          </div>
          <div className="grid min-w-0 content-start gap-2">
            <h3 className="text-xs font-semibold text-muted-foreground">For people who want to work with you</h3>
            <ul className="grid min-w-0 gap-2">{links(hiring)}</ul>
          </div>
        </div>
        <div className="grid gap-2 rounded-xl border border-border px-3.5 py-3">
          {status.support ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 basis-60">
                <span className="block text-sm font-medium text-strong">Customer support email</span>
                <span className="block text-sm break-all text-strong">{status.support}</span>
                <span className="block text-xs text-muted-foreground">Use this address for customer questions, changes and service concerns.</span>
              </span>
              <CopyText value={status.support} label="the support address" idle="Copy address" />
              <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" render={<Link href="/app/inbox?tab=email" />}>
                Open inbox
              </Button>
              {status.isOwner ? (
                <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" loading={busy} onClick={() => void run(() => retry({ companyId, key: "care:address" }))}>
                  Test support
                </Button>
              ) : null}
            </div>
          ) : (
            <p className="text-sm">
              <span className="block font-medium text-strong">Customer support email</span>
              <span className="block text-muted-foreground">{status.supportWords ?? "Not set up yet."} The address is shown here once a test email has come back.</span>
            </p>
          )}
        </div>
      </Section>

      <div className="grid gap-3">
        {status.rows
          .filter((row) => row.items.length)
          .map((row) => {
            const agent = CHECKLIST[row.row].agent as AgentId | null;
            return (
              <Disclosure
                key={row.row}
                defaultOpen={row.state === "blocked" || row.state === "partly"}
                title={
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    {agent ? <AgentAvatar agent={agent} size="sm" /> : null}
                    <span className="font-semibold text-strong">{row.title}</span>
                    <RowPill state={row.state} />
                  </span>
                }
                summary={row.total ? `${row.ready} of ${row.total} ready. ${row.outcome}` : row.outcome}
              >
                <div className="grid gap-3">
                  <ul className="grid min-w-0">
                    {row.items.map((item) => (
                      <Item key={item.key} item={item} isOwner={status.isOwner} />
                    ))}
                  </ul>
                  <Link href={row.home.href} className="inline-flex min-h-11 w-fit items-center gap-1 text-xs font-medium text-brand-300 underline-offset-4 hover:underline sm:min-h-0">
                    {row.home.label}
                    <ArrowUpRight className="size-3.5" aria-hidden />
                  </Link>
                </div>
              </Disclosure>
            );
          })}
      </div>

      <Disclosure title={<span className="font-semibold text-strong">What happened</span>} summary={`Last checked ${when(status.checkedAt)}`}>
        <ol className="grid gap-2 text-sm">
          {status.log.map((row) => (
            <li key={row.id} className="flex flex-wrap gap-x-2">
              <time dateTime={new Date(row.at).toISOString()} className="shrink-0 text-xs leading-5 text-muted-foreground">
                {when(row.at)}
              </time>
              <span className="min-w-0 flex-1 basis-60 break-words text-strong">{row.words}</span>
            </li>
          ))}
        </ol>
      </Disclosure>

      {status.isOwner ? (
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <span className="min-w-0 flex-1 basis-60">Taking this back closes the pages, roles, workflows and services it opened. Bookings, applications and signed agreements are kept.</span>
          <Button
            variant="outline"
            size="sm"
            className="min-h-11 sm:min-h-8"
            onClick={() =>
              void ask({
                title: "Take this launch back?",
                body: "The pages, roles, workflows and services it opened close now, and its drafts are archived. Bookings, applications, messages and signed agreements stay. Anything that was yours before, or that you changed since, is left alone.",
                confirmLabel: "Take it back",
                cancelLabel: "Keep it",
                tone: "danger",
                action: () => takeBack({ companyId, confirm: true }),
              })
            }
          >
            Take this launch back
          </Button>
        </div>
      ) : null}
      {element}
    </Frame>
  );
}
