"use client";

/**
 * The emails, as the people who get them will read them (docs/prospector/05-campaigns.md §4): the email itself large, with the
 * line written for them marked, what it offers, a word to Prospector, and every other one behind a door. Reading and
 * changing them sends nothing.
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Door, Doors, Headline } from "@/components/app/one-answer";
import { CalendarIcon, Check, CheckCircle2, ExternalLink, FileText, Info, ListChecks, MessagesSquare, RefreshCw, Sparkles, TriangleAlert, type LucideIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { CampaignView } from "./campaign-setup";
import { BuildingThumb } from "./look";
import { withReturn } from "./readiness";
import { plural, PROSPECTOR_PATH } from "./shared";

export type Draft = NonNullable<FunctionReturnType<typeof api.prospectorCampaigns.drafts>>["emails"][number];

const first = (name: string | null | undefined) => (name ?? "").trim().split(/\s+/)[0] ?? "";

/** The email as it arrives. The line written for this business in particular is marked; nothing is left out. */
export function EmailPaper({ email, target, large, className }: { email: Draft; target?: string | null; large?: boolean; className?: string }) {
  const [letter, ...foot] = email.body.split("\n—\n");
  const marked = email.facts.length > 0 && email.parts.opening.trim().length > 0 && letter!.includes(email.parts.opening) ? email.parts.opening : null;
  const checked = Boolean(email.recipient?.email);
  return (
    <div className={cn("min-w-0 rounded-[1.75rem] border border-border bg-card shadow-(--elevation-sm)", large ? "p-5 sm:p-8" : "p-5 sm:p-6", className)}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <BuildingThumb target={target} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg leading-tight font-semibold tracking-[-0.02em] text-strong">{email.recipient?.name || email.business}</p>
          <p className="truncate text-sm text-muted-foreground">{[email.recipient?.title, email.recipient?.name ? email.business : null].filter(Boolean).join(", ") || email.recipient?.email}</p>
        </div>
        {checked ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#d3f3e6] px-3 py-1.5 text-sm font-semibold text-[#0a4c39] dark:bg-[#12392f] dark:text-[#a5ecd3]">
            <CheckCircle2 className="size-4" aria-hidden /> <span>
              <span className="max-sm:sr-only">Address </span>checked
            </span>
          </span>
        ) : null}
      </div>
      <div className="mt-5 border-t border-border pt-5">
        <p className={cn("font-heading leading-tight font-semibold tracking-[-0.03em] text-strong", large ? "text-2xl" : "text-xl")}>{email.subject}</p>
        <div className={cn("mt-3 leading-relaxed whitespace-pre-line text-foreground [overflow-wrap:anywhere]", large ? "text-[1.05rem]" : "text-base")}>
          {marked ? (
            <>
              {letter!.slice(0, letter!.indexOf(marked))}
              <mark className="box-decoration-clone rounded-md bg-[#fff0b8] px-1 py-0.5 text-[#3d2f00] dark:bg-[#4a3a12] dark:text-[#ffe9a8]">{marked}</mark>
              <Linked text={letter!.slice(letter!.indexOf(marked) + marked.length).trimEnd()} />
            </>
          ) : (
            <Linked text={letter!.trimEnd()} />
          )}
        </div>
        {foot.length ? <p className="mt-4 border-t border-border pt-3 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{foot.join("\n").replace(/https?:\/\/\S+/g, "the link here")}</p> : null}
      </div>
    </div>
  );
}

/** A long link is shown as the press it is, by the words before it. */
function Linked({ text }: { text: string }) {
  return text.split("\n").map((line, i, all) => {
    const link = /^(.{2,60}): (https?:\/\/\S+)$/.exec(line.trim());
    return (
      <span key={i}>
        {link ? (
          <span className="my-1 inline-flex min-h-11 w-full items-center gap-2.5 rounded-2xl bg-brand-soft px-4 font-semibold text-brand-300">
            <CalendarIcon className="size-5 shrink-0" aria-hidden /> {link[1]}
          </span>
        ) : (
          line
        )}
        {i < all.length - 1 ? "\n" : ""}
      </span>
    );
  });
}

/** Change the words of one email. The greeting, links, signature, address and opt-out are always added. */
export function EmailEditor({ campaignId, email, onDone }: { campaignId: Id<"prospectorCampaigns">; email: Draft; onDone: () => void }) {
  const { companyId } = useCompany();
  const edit = useMutation(api.prospectorCampaigns.editDraft);
  const { busy, error, run } = useRun();
  const [parts, setParts] = useState(email.parts);
  return (
    <form
      className="grid min-w-0 gap-4 rounded-[1.75rem] border border-brand-500/50 bg-card p-5 sm:p-6"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await edit({ companyId, id: campaignId, organizationId: email.organizationId as Id<"prospectorOrganizations">, ...parts });
          onDone();
        });
      }}
    >
      <Field label="Subject">
        <TextInput value={parts.subject} maxLength={90} onChange={(e) => setParts({ ...parts, subject: e.target.value })} />
      </Field>
      <Field label="Opening" hint="Why you're writing to them in particular.">
        <TextArea rows={2} value={parts.opening} onChange={(e) => setParts({ ...parts, opening: e.target.value })} />
      </Field>
      <Field label="What you offer">
        <TextArea rows={2} value={parts.offer} onChange={(e) => setParts({ ...parts, offer: e.target.value })} />
      </Field>
      <Field label="Closing" hint="The greeting, the links, your signature, postal address and opt-out are added for you.">
        <TextArea rows={2} value={parts.closing} onChange={(e) => setParts({ ...parts, closing: e.target.value })} />
      </Field>
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="lg" variant="primary" loading={busy}>
          Save edit
        </Button>
        <Button type="button" size="lg" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** What to know about one email before it goes: whether a person should read it, and what it was written from. */
export function AboutEmail({ email }: { email: Draft }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="grid gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {email.first ? (
          <Badge variant="info" size="sm">
            The one you approve
          </Badge>
        ) : null}
        {email.needsReview ? (
          <Badge variant="warning" size="sm">
            Read this one
          </Badge>
        ) : null}
        {email.edited ? (
          <Badge variant="outline" size="sm">
            Edited
          </Badge>
        ) : null}
        {email.stale ? (
          <Badge variant="outline" size="sm">
            Written before your last change
          </Badge>
        ) : null}
        <span className="text-muted-foreground">
          {email.words} words{email.words < 60 || email.words > 100 ? ", aim for 60 to 100" : ""}
        </span>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="min-h-9 font-semibold text-brand-300 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
          Why this email?
        </button>
      </div>
      {email.needsReview ? <p className="text-warning-foreground">{email.needsReview}</p> : null}
      {email.problems.length ? <p className="text-destructive-foreground">{email.problems.join(" ")}</p> : null}
      {open ? (
        <div className="grid gap-1.5 rounded-2xl border border-border bg-card p-4">
          <p className="text-foreground">{email.why}</p>
          {email.facts.length ? (
            <ul className="grid gap-1 text-muted-foreground">
              {email.facts.map((fact, i) => (
                <li key={i}>
                  “{fact.statement}” {fact.source}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-muted-foreground">Written by {email.writer === "ai" ? "Prospector's writer" : "Prospector's rules writer"} from your approved services and claims only. It states no price, discount or promise.</p>
        </div>
      ) : null}
    </div>
  );
}

const OFFERS = (campaign: CampaignView): { key: CampaignView["ask"]; icon: LucideIcon; title: string; body: string }[] => [
  { key: "walkthrough", icon: CalendarIcon, title: "A walkthrough", body: campaign.walkthroughs.ok ? `They choose a ${campaign.walkthroughs.durationMinutes}-minute time from your walkthrough hours.` : "They send a request and your team answers with a time." },
  { key: "quote", icon: FileText, title: "A quote", body: "They describe the site and how often. Sales prepares it. No price is ever in the email." },
  { key: "both", icon: Sparkles, title: "Let them pick", body: "A walkthrough, with a quote as the other way to answer." },
];

/** The offer, chosen with one press and saved. The emails are written again to match. */
export function OfferPicker({ campaign, onPick, busy }: { campaign: CampaignView; onPick: (ask: CampaignView["ask"]) => void; busy: boolean }) {
  const offers = OFFERS(campaign);
  const chosen = offers.find((offer) => offer.key === campaign.ask)!;
  return (
    <fieldset className="min-w-0 rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-5" disabled={busy || !campaign.canManage}>
      <legend className="float-left mb-3 text-base font-semibold tracking-[-0.015em] text-strong">What should it offer?</legend>
      <div className="clear-both grid gap-2">
        {offers.map(({ key, icon: Icon, title }) => {
          const on = key === campaign.ask;
          return (
            <label key={key} className={cn("flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl px-4 text-base font-semibold focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-500", on ? "ui-btn-primary bg-[#6838ef] text-white" : "bg-muted/60 text-strong hover:bg-muted")}>
              <input type="radio" name="offer" className="sr-only" checked={on} onChange={() => onPick(key)} />
              <Icon className="size-5 shrink-0" aria-hidden />
              <span className="flex-1">{title}</span>
              {on ? <Check className="size-5" aria-hidden /> : null}
            </label>
          );
        })}
      </div>
      <p className="mt-3 text-sm text-muted-foreground">{chosen.body}</p>
    </fieldset>
  );
}

export function ReadIt({ campaign, onBack, onNext }: { campaign: CampaignView; onBack: () => void; onNext: () => void }) {
  const { companyId } = useCompany();
  const saveAsk = useMutation(api.prospectorCampaigns.saveAsk);
  const prepare = useMutation(api.prospectorCampaigns.prepareDrafts);
  const chooseFirst = useMutation(api.prospectorCampaigns.chooseFirst);
  const exclude = useMutation(api.prospectorCampaigns.exclude);
  const drafts = useStableQuery(api.prospectorCampaigns.drafts, { companyId, id: campaign.id });
  const { busy, error, run } = useRun();
  const [shownId, setShownId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [part, setPart] = useState<"tell" | "others" | null>(null);
  const [guidance, setGuidance] = useState(campaign.guidance);
  const [problems, setProblems] = useState<string[]>([]);
  const back = `${PROSPECTOR_PATH}/campaigns/${campaign.id}?step=ask`;
  const sending = campaign.readiness.checks.find((c) => c.area === "sending");
  const emails = drafts?.emails ?? [];
  const email = emails.find((row) => row.organizationId === shownId) ?? emails.find((row) => row.first) ?? emails[0] ?? null;
  const others = emails.filter((row) => row !== email);
  const target = campaign.targets.length === 1 ? campaign.targets[0] : null;

  const write = (change: { ask?: CampaignView["ask"]; guidance?: string } = {}) =>
    run(async () => {
      if (change.ask !== undefined || change.guidance !== undefined) await saveAsk({ companyId, id: campaign.id, ask: change.ask ?? campaign.ask, guidance: change.guidance ?? campaign.guidance });
      if (!campaign.review.recipients) return;
      const result = await prepare({ companyId, id: campaign.id, regenerate: false });
      setProblems(result.problems);
      setEditing(false);
    });

  return (
    <div className="grid min-w-0 gap-5">
      <Headline heading="h2" className="mb-0" over={email ? (campaign.mailbox ? `From ${campaign.mailbox.address}` : "No outreach Gmail connected yet") : "The emails"} title={email ? `Here's what ${first(email.recipient?.name) || email.business} gets.` : "Nothing written yet."} />
      <div className="grid min-w-0 items-start gap-4 @4xl/main:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] @4xl/main:gap-5">
        <div className="grid min-w-0 gap-3">
          {!drafts ? (
            <Skeleton className="h-96 rounded-[1.75rem]" />
          ) : email ? (
            <>
              {editing ? <EmailEditor key={email.organizationId} campaignId={campaign.id} email={email} onDone={() => setEditing(false)} /> : <EmailPaper email={email} target={target} large />}
              <AboutEmail key={email.organizationId} email={email} />
              {campaign.canManage && !editing ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="lg" variant="primary" disabled={busy} onClick={onNext}>
                    Looks good
                  </Button>
                  <Button size="lg" variant="outline" onClick={() => setEditing(true)}>
                    Edit
                  </Button>
                  <Button size="lg" variant="outline" loading={busy} onClick={() => void run(() => prepare({ companyId, id: campaign.id, organizationId: email.organizationId as Id<"prospectorOrganizations">, regenerate: true }))}>
                    <RefreshCw className="size-4.5" aria-hidden /> Write again
                  </Button>
                  {!email.first ? (
                    <Button size="lg" variant="ghost" disabled={busy} onClick={() => void run(() => chooseFirst({ companyId, id: campaign.id, organizationId: email.organizationId as Id<"prospectorOrganizations"> }))}>
                      Approve this one first
                    </Button>
                  ) : null}
                  <Button
                    size="lg"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await exclude({ companyId, id: campaign.id, organizationIds: [email.organizationId as Id<"prospectorOrganizations">] });
                        setShownId(null);
                      })
                    }
                  >
                    Leave them out
                  </Button>
                </div>
              ) : null}
            </>
          ) : (
            <div className="grid justify-items-start gap-4 rounded-[1.75rem] border border-dashed border-border bg-card p-6 sm:p-8">
              <p className="text-base text-foreground">{campaign.review.recipients ? "Prospector writes one for each business you chose. Reading them sends nothing." : "Choose a few businesses first, and Prospector writes to each of them here."}</p>
              {campaign.review.recipients ? (
                <Button size="lg" variant="primary" loading={busy} disabled={!campaign.canManage} onClick={() => void write()}>
                  Write the emails
                </Button>
              ) : (
                <Button size="lg" variant="primary" onClick={onBack}>
                  Choose businesses
                </Button>
              )}
            </div>
          )}
          {problems.length ? (
            <ul className="grid gap-1 text-sm text-muted-foreground">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : null}
          <FormError message={error} />
        </div>

        <div className="grid min-w-0 gap-3">
          <OfferPicker campaign={campaign} busy={busy} onPick={(ask) => void write({ ask })} />
          {!campaign.walkthroughs.ok && campaign.ask !== "quote" ? (
            <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
              <Info className="size-4 shrink-0" aria-hidden /> {campaign.walkthroughs.why}{" "}
              <Link className="font-medium text-brand-300 hover:underline" href={withReturn(`${PROSPECTOR_PATH}/strategy?part=hours`, back)}>
                Set up walkthroughs
              </Link>
            </p>
          ) : null}
          {sending && sending.status !== "ready" ? (
            <p className="flex items-start gap-2 text-sm text-foreground">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
              <span>
                {campaign.mailbox && !campaign.mailbox.ok ? campaign.mailbox.words : sending.reason}{" "}
                {sending.next?.href ? (
                  <Link className="font-medium text-brand-300 hover:underline" href={withReturn(sending.next.href, back)}>
                    {sending.next.label}
                  </Link>
                ) : null}
              </span>
            </p>
          ) : null}
          <Doors label="More about the emails">
            <Door icon={MessagesSquare} title="Tell Prospector" detail={campaign.guidance ? `“${campaign.guidance}”` : "“Mention we work evenings”"} onPress={() => setPart(part === "tell" ? null : "tell")} expanded={part === "tell"} current={part === "tell"} />
            {part === "tell" ? (
              <form
                className="grid gap-3 rounded-[1.35rem] border border-border bg-card p-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void write({ guidance }).then(() => setPart(null));
                }}
              >
                <Field label="Anything Prospector should keep in mind?" hint="Plain English. For example: Focus on after-hours cleaning. Don't mention discounts.">
                  <TextArea rows={3} value={guidance} maxLength={500} onChange={(e) => setGuidance(e.target.value)} />
                </Field>
                <Button type="submit" variant="primary" className="justify-self-start" loading={busy} disabled={!campaign.canManage || guidance.trim() === campaign.guidance}>
                  Write them this way
                </Button>
              </form>
            ) : null}
            {others.length ? <Door icon={ListChecks} title={others.length === 1 ? "Read the other one" : `Read the other ${others.length}`} detail="Each one is written for that business" onPress={() => setPart(part === "others" ? null : "others")} expanded={part === "others"} current={part === "others"} /> : null}
            {part === "others" && others.length ? (
              <ul className="grid max-h-[28rem] gap-1 overflow-y-auto rounded-[1.35rem] border border-border bg-card p-2">
                {others.map((row) => (
                  <li key={row.organizationId}>
                    <button
                      type="button"
                      onClick={() => {
                        setShownId(row.organizationId);
                        setEditing(false);
                      }}
                      className="flex w-full min-w-0 items-center gap-3 rounded-2xl p-2 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-brand-500"
                    >
                      <BuildingThumb target={target} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-strong">{row.business}</span>
                        <span className="block truncate text-sm text-muted-foreground">{row.recipient?.name ?? row.recipient?.email}</span>
                      </span>
                      {row.needsReview ? <span className="shrink-0 text-xs font-semibold text-warning-foreground">Read this one</span> : null}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </Doors>
          {drafts?.preview?.walkthrough || drafts?.preview?.quote ? (
            <p className="flex flex-wrap gap-x-4 gap-y-1 px-1 text-sm font-medium">
              {drafts.preview.walkthrough ? (
                <a className="inline-flex items-center gap-1 text-brand-300 hover:underline" href={drafts.preview.walkthrough.url} target="_blank" rel="noreferrer noopener">
                  See the walkthrough page they open <ExternalLink className="size-3.5" aria-hidden />
                </a>
              ) : null}
              {drafts.preview.quote ? (
                <a className="inline-flex items-center gap-1 text-brand-300 hover:underline" href={drafts.preview.quote} target="_blank" rel="noreferrer noopener">
                  See the quote page they open <ExternalLink className="size-3.5" aria-hidden />
                </a>
              ) : null}
            </p>
          ) : null}
          <p className="px-1 text-sm text-muted-foreground">Replies come back to your inbox, in the same thread. Every email carries your business name, postal address and a one-click opt-out.</p>
        </div>
      </div>
      {emails.length > 1 ? <p className="sr-only">{plural(emails.length, "email")} written.</p> : null}
    </div>
  );
}
