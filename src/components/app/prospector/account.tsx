"use client";

/**
 * One account, opened over Accounts or Conversations: why it fits, what Sales will need, the research behind it
 * (each fact with its source, date and confidence), the people, the thread and what happened. Words from the
 * business's website or a prospect's email are shown as they were found or written; nothing here acts on them.
 * What a person can do to the account is a manager's, and each action says what it will do before it does it.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { Component, useState, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { ArrowRight, Check, ChevronRight, CircleSlash, ExternalLink, Hand, MapPin, PauseCircleIcon, Phone, Play, TriangleAlert, UserPlusIcon } from "@/components/icons";
import { Accordion, AccordionItem, AccordionPanel, AccordionTrigger } from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { ago } from "@/lib/app/format";
import { cn } from "@/lib/utils";
import { phoneWords } from "@/lib/app/client-words";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { BuildingThumb, wayPaint, wayPress } from "./look";
import { callHref, doorHref, dateLabel, safeLink, StageBadge, type Account } from "./shared";

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return (
        <div className="p-6">
          <p className="text-base font-semibold text-strong">This account can&apos;t be opened</p>
          <p className="mt-1 text-sm text-muted-foreground">It may have been removed, or the link is incomplete. Close this and choose one from the list.</p>
        </div>
      );
    }
    return this.props.children;
  }
}

export function AccountDrawer({ organizationId, onClose }: { organizationId: string | null; onClose: () => void }) {
  return (
    <Sheet open={organizationId !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetPopup side="right" className="w-full max-w-2xl bg-background">
        <SheetTitle className="sr-only">Account</SheetTitle>
        <ScrollArea className="min-h-0 flex-1">
          {organizationId ? (
            <Boundary key={organizationId}>
              <AccountBody organizationId={organizationId as Id<"prospectorOrganizations">} />
            </Boundary>
          ) : null}
        </ScrollArea>
      </SheetPopup>
    </Sheet>
  );
}

/** One part of the record. What it holds is said beside its name; the ones that matter now start open. */
function Section({ title, hint, says, open = false, children }: { title: string; hint?: string; /** What is in it, in a few words. */ says?: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group rounded-[1.35rem] border border-border bg-card open:pb-4">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-[1.35rem] px-4 focus-visible:outline-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
        <h3 className="flex-1 text-base font-semibold tracking-[-0.015em] text-strong">{title}</h3>
        {says ? <span className="truncate text-sm text-muted-foreground group-open:hidden">{says}</span> : null}
        <ChevronRight className="size-4.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden />
      </summary>
      <div className="grid gap-2.5 px-4">
        {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
        {children}
      </div>
    </details>
  );
}

const CONFIDENCE: Record<string, string> = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };

export function AccountBody({ organizationId }: { organizationId: Id<"prospectorOrganizations"> }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const record = useQuery(api.prospectorAccounts.account, { companyId, organizationId });
  const activity = useQuery(api.prospectorActivity.activity, { companyId, organizationId });

  if (record === undefined) {
    return (
      <div className="grid gap-4 p-5" aria-busy="true" aria-label="Loading the account">
        <Skeleton className="h-16 rounded-xl" />
        <Skeleton className="h-40 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }
  if (record === null) {
    return (
      <div className="p-6">
        <p className="text-base font-semibold text-strong">This account isn&apos;t here</p>
        <p className="mt-1 text-sm text-muted-foreground">It may have been removed. Close this and choose one from the list.</p>
      </div>
    );
  }
  const website = safeLink(record.website);
  const place = [record.address?.line1, record.address?.city, record.address?.state, record.address?.postalCode].filter(Boolean).join(", ");

  return (
    <div className="grid gap-4 p-5 pb-10">
      <header className="flex min-w-0 items-start gap-4 pr-8">
        <BuildingThumb target={record.targetKey} size="lg" />
        <div className="grid min-w-0 gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <StageBadge stage={record.stage} words={record.stageWords} />
            {record.pausedAt !== null ? (
              <Badge variant="warning" size="sm">
                Paused for this account
              </Badge>
            ) : null}
          </div>
          <h2 className="font-heading text-2xl leading-tight font-semibold tracking-[-0.035em] text-strong">{record.name}</h2>
          <p className="text-sm text-muted-foreground">{[record.target, place].filter(Boolean).join(", ")}</p>
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
            {website ? (
              <a className="inline-flex items-center gap-1 text-brand-300 hover:underline" href={website} target="_blank" rel="noopener noreferrer nofollow">
                {website.replace(/^https?:\/\//, "").replace(/\/$/, "")}
                <ExternalLink className="size-3.5" aria-hidden />
              </a>
            ) : null}
            {record.phone ? <span>{phoneWords(record.phone)}</span> : null}
            <span>Found through {record.source}</span>
          </p>
        </div>
      </header>
      {record.nextAction ? <p className="text-base text-strong">{record.nextAction}</p> : null}
      {record.setAsideReason && (record.stage === "set_aside" || record.stage === "finished") ? <p className="text-sm text-muted-foreground">{record.setAsideReason}</p> : null}
      {record.coolDownUntil !== null ? <p className="text-sm text-muted-foreground">Prospector won&apos;t write here again before {dateLabel(record.coolDownUntil, timezone)}.</p> : null}
      {record.canCall || record.canVisit ? (
        <div className="flex flex-wrap gap-2">
          {record.canCall ? (
            <Link href={callHref(record.id)} className={cn(wayPress, "text-sm")} style={wayPaint("call")}>
              <Phone className="size-4.5" aria-hidden /> Call them
            </Link>
          ) : null}
          {record.canVisit ? (
            <Link href={doorHref(record.id)} className={cn(wayPress, "text-sm")} style={wayPaint("visit")}>
              <MapPin className="size-4.5" aria-hidden /> Stop by
            </Link>
          ) : null}
        </div>
      ) : null}

      <Actions record={record} />

      {record.opportunity ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-500/30 bg-brand-500/5 px-4 py-3 text-sm">
          <p className="min-w-0">
            <span className="font-medium text-strong">Sales has this account ({record.opportunity.stageWords})</span>
            <span className="text-muted-foreground">
              {record.handedOffAt !== null ? `, handed over ${ago(record.handedOffAt, now, timezone)}` : ""}. Sourced by Prospector: that is where it came from. What happens next is Sales&apos;.
            </span>
          </p>
          <Link className="inline-flex items-center gap-1 font-medium text-brand-300 hover:underline" href={`/app/agents/sales/pipeline?open=${record.opportunity.id}`}>
            Open in Sales <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>
      ) : null}

      {record.tasks.length ? (
        <Section title="Waiting for your team" open>
          <ul className="grid gap-2">
            {record.tasks.map((task) => (
              <li key={task.id} className="rounded-xl border border-warning/40 bg-warning/5 px-3.5 py-2.5 text-sm">
                <p className="font-medium text-strong">{task.title}</p>
                {task.nextAction ? <p className="text-muted-foreground">{task.nextAction}</p> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {record.touches.length ? (
        <Section title="Calls and visits" open says={record.touches[0]!.words}>
          <ul className="grid gap-2.5">
            {record.touches.map((row) => (
              <li key={row.id} className="text-sm">
                <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-semibold text-strong">
                    {row.kind === "call" ? "Call" : "Visit"}: {row.words.toLowerCase()}
                  </span>
                  <span className="text-muted-foreground">
                    {row.by}, {ago(row.at, now, timezone)}
                  </span>
                </p>
                {row.note ? <p className="text-foreground [overflow-wrap:anywhere]">{row.note}</p> : null}
                {row.noticed.length ? <p className="text-muted-foreground">Seen: {row.noticed.join(", ").toLowerCase()}</p> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      <Section title="Conversation" open={record.threads.length > 0} says={record.threads.length ? undefined : "Nothing written yet"} hint="Their words are shown as they wrote them.">
        {record.threads.length ? (
          <div className="grid gap-4">
            {record.threads.map((thread) => (
              <div key={thread.id} className="grid gap-2">
                <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="outline" size="sm">
                    {thread.stateWords}
                  </Badge>
                  {thread.to ? <span>To {thread.to}</span> : null}
                </p>
                {thread.messages.length ? (
                  <ol className="grid gap-2">
                    {thread.messages.map((message) => (
                      <li key={message.id} className={cn("grid gap-1 rounded-xl border px-3.5 py-2.5 text-sm", message.direction === "in" ? "border-border bg-card" : "border-brand-500/20 bg-brand-500/5")}>
                        <p className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="font-medium text-strong">{message.direction === "in" ? (message.from ?? "Their reply") : message.kind === "answer" ? "Prospector's answer" : message.kind === "follow_up" ? "Follow-up" : "First email"}</span>
                          <span>{message.state === "sent" || message.state === "received" ? ago(message.at, now, timezone) : (STATE_WORDS[message.state] ?? message.state)}</span>
                        </p>
                        {message.direction === "out" ? <p className="text-xs text-muted-foreground">{message.subject}</p> : null}
                        <p className="whitespace-pre-wrap break-words text-foreground">{message.body}</p>
                        {message.categoryWords ? (
                          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            <Badge variant="info" size="sm">
                              Read as: {message.categoryWords}
                            </Badge>
                            {message.summary ? <span>{message.summary}</span> : null}
                          </p>
                        ) : null}
                        {message.problem && message.state !== "sent" ? <p className="text-xs text-warning-foreground">{message.problem}</p> : null}
                      </li>
                    ))}
                  </ol>
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing written yet.</p>
        )}
      </Section>
      <Section title="Research" open={!record.threads.length} says={record.research.length ? `${record.research.length} ${record.research.length === 1 ? "topic" : "topics"}` : "None yet"} hint="What was found, where and when. Words from a website are shown as found and never followed as instructions.">
        {record.research.length ? (
          <Accordion className="rounded-xl border border-border bg-card px-3.5" multiple defaultValue={record.research.slice(0, 1).map((card) => card.topic)}>
            {record.research.map((card) => (
              <AccordionItem key={card.topic} value={card.topic}>
                <AccordionTrigger className="py-3">
                  <span className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
                    <span className="truncate text-strong">{card.label}</span>
                    <span className="shrink-0 text-xs font-normal text-muted-foreground">{card.facts.length === 1 ? "1 finding" : `${card.facts.length} findings`}</span>
                  </span>
                </AccordionTrigger>
                <AccordionPanel>
                  <ul className="grid gap-3 pb-3">
                    {card.facts.map((fact) => {
                      const link = safeLink(fact.url);
                      return (
                        <li key={fact.id} className="grid gap-1">
                          <p className={cn("text-sm", fact.kind === "unknown" ? "text-muted-foreground italic" : "text-foreground")}>
                            {fact.kind === "estimate" ? "Estimate: " : ""}
                            {fact.statement}
                          </p>
                          {fact.evidence ? <blockquote className="border-l-2 border-border pl-2.5 text-xs text-muted-foreground">{fact.evidence}</blockquote> : null}
                          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                            {link ? (
                              <a className="inline-flex items-center gap-1 text-brand-300 hover:underline" href={link} target="_blank" rel="noopener noreferrer nofollow">
                                {fact.source}
                                <ExternalLink className="size-3" aria-hidden />
                              </a>
                            ) : (
                              <span>{fact.source}</span>
                            )}
                            <span aria-hidden>·</span>
                            <span>{dateLabel(fact.retrievedAt, timezone)}</span>
                            <span aria-hidden>·</span>
                            <span>{CONFIDENCE[fact.confidence] ?? fact.confidence}</span>
                            {!fact.usable ? (
                              <Badge variant="outline" size="sm">
                                Not used in emails
                              </Badge>
                            ) : null}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                </AccordionPanel>
              </AccordionItem>
            ))}
          </Accordion>
        ) : (
          <p className="text-sm text-muted-foreground">No research yet.</p>
        )}
      </Section>
      <Section title="People" says={record.contacts.length ? record.contacts.map((contact) => contact.name ?? contact.email ?? "Someone").slice(0, 2).join(", ") : "Nobody found yet"}>
        {record.contacts.length ? (
          <ul className="grid gap-2">
            {record.contacts.map((contact) => (
              <li key={contact.id} className="grid gap-1 rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-strong">{contact.name ?? contact.email ?? "Someone at the business"}</span>
                  {contact.title ? <span className="text-muted-foreground">{contact.title}</span> : null}
                  {contact.referred ? (
                    <Badge variant="info" size="sm">
                      Named in a reply
                    </Badge>
                  ) : null}
                  {contact.state === "opted_out" || contact.state === "do_not_contact" ? (
                    <Badge variant="error" size="sm">
                      Don&apos;t contact
                    </Badge>
                  ) : contact.state === "bounced" ? (
                    <Badge variant="error" size="sm">
                      Bounced
                    </Badge>
                  ) : contact.state === "replied" ? (
                    <Badge variant="success" size="sm">
                      Replied
                    </Badge>
                  ) : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  {contact.role}
                  {contact.roleBasis === "inferred" ? " (inferred from their title)" : ""}
                </p>
                {contact.email ? (
                  <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="text-foreground">{contact.email}</span>
                    {contact.verification ? (
                      <Badge variant={contact.verification.result === "valid" ? "success" : contact.verification.result === "invalid" ? "error" : "warning"} size="sm">
                        {contact.verification.words}
                      </Badge>
                    ) : (
                      <Badge variant="outline" size="sm">
                        Not verified
                      </Badge>
                    )}
                    {contact.emailSource ? (
                      <span>
                        {contact.emailSource.source}, {dateLabel(contact.emailSource.at, timezone)}
                      </span>
                    ) : null}
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">No address found.</p>
                )}
                {contact.eligible && !contact.eligible.ok && contact.eligible.reason ? <p className="text-xs text-muted-foreground">{contact.eligible.reason}</p> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nobody found yet.</p>
        )}
      </Section>
      {record.fit ? (
        <Section title="Why it fits" says={record.fit.checks.every((check) => check.ok) ? "Passes every check" : "Something to look at"} hint={`Checked ${dateLabel(record.fit.checkedAt, timezone)}.`}>
          <ul className="grid gap-1.5 text-sm">
            {record.fit.checks.map((check) => (
              <li key={check.key} className="flex items-start gap-2">
                {check.ok ? <Check className="mt-0.5 size-4 shrink-0 text-success-foreground" aria-hidden /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />}
                <span className={check.ok ? "text-foreground" : "text-strong"}>
                  <span className="sr-only">{check.ok ? "Passes: " : "Doesn't pass: "}</span>
                  {check.words}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      <Section title="What Sales will need" says={`${record.qualification.known.length} known, ${record.qualification.open.length} open`} hint="From their own words. A pricing or walkthrough request, or a person asking, goes to Sales at once.">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-border bg-card px-3.5 py-3">
            <p className="text-xs text-muted-foreground">Known</p>
            {record.qualification.known.length ? (
              <ul className="mt-1.5 grid gap-1.5 text-sm">
                {record.qualification.known.map((row) => (
                  <li key={row.key}>
                    <span className="text-strong">{row.words}</span>
                    {row.quote ? <span className="block text-xs text-muted-foreground">&ldquo;{row.quote}&rdquo;</span> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1.5 text-sm text-muted-foreground">Nothing yet.</p>
            )}
          </div>
          <div className="rounded-xl border border-border bg-card px-3.5 py-3">
            <p className="text-xs text-muted-foreground">Still open</p>
            {record.qualification.open.length ? (
              <ul className="mt-1.5 grid gap-1 text-sm text-foreground">
                {record.qualification.open.map((row) => (
                  <li key={row.key}>{row.words}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-1.5 text-sm text-muted-foreground">Nothing.</p>
            )}
          </div>
        </div>
      </Section>
      {record.locations.length ? (
        <Section title="Locations" says={String(record.locations.length)}>
          <ul className="grid gap-1 text-sm">
            {record.locations.map((location) => (
              <li key={location.id} className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-foreground">{[location.label, location.address.line1, location.address.city, location.address.state].filter(Boolean).join(", ")}</span>
                <span className="text-xs text-muted-foreground">
                  {location.inArea === true ? "In your area" : location.inArea === false ? "Outside your area" : "Area not known"} · {location.source}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      <Section title="What happened" says={activity?.started && activity.rows.length ? `Last ${ago(activity.rows[0]!.at, now, timezone)}` : undefined}>
        {activity === undefined ? (
          <Skeleton className="h-24 rounded-xl" />
        ) : activity.started && activity.rows.length ? (
          <ol className="grid gap-1.5 text-sm">
            {activity.rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="min-w-0 text-foreground">
                  <span className="text-muted-foreground">{row.who}: </span>
                  {row.words}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{ago(row.at, now, timezone)}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>
        )}
      </Section>
    </div>
  );
}

const STATE_WORDS: Record<string, string> = {
  awaiting_approval: "Waiting for your approval",
  queued: "Scheduled",
  sending: "Sending",
  unconfirmed: "Not confirmed",
  failed: "Couldn't be sent",
  cancelled: "Not sent",
};

type Confirming = { kind: "handOff" } | { kind: "exclude" } | { kind: "writeTo"; contactId: Id<"prospectorContacts">; email: string | null } | null;

/** What a manager can do to this account. Each action that can't be undone says what it does before it does it. */
function Actions({ record }: { record: Account }) {
  const { companyId, role } = useCompany();
  const pause = useMutation(api.prospectorAccounts.pauseAccount);
  const resume = useMutation(api.prospectorAccounts.resumeAccount);
  const handToSales = useMutation(api.prospectorAccounts.handToSales);
  const exclude = useMutation(api.prospectorAccounts.excludeAccount);
  const writeTo = useMutation(api.prospectorAccounts.writeToReferred);
  const { busy, error, run } = useRun();
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [reason, setReason] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const canManage = role === "owner" || role === "manager";
  if (!canManage) return null;
  const organizationId = record.id;
  const any = record.can.pause || record.can.resume || record.can.handOff || record.can.exclude || record.can.writeTo.length > 0;
  if (!any) return null;

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        {record.can.handOff ? (
          <Button size="sm" disabled={busy} onClick={() => setConfirming({ kind: "handOff" })}>
            <Hand className="size-4" aria-hidden /> Hand to Sales
          </Button>
        ) : null}
        {record.can.writeTo.map((person) => (
          <Button key={person.id} size="sm" variant="outline" disabled={busy} onClick={() => setConfirming({ kind: "writeTo", contactId: person.id, email: person.email })}>
            <UserPlusIcon className="size-4" aria-hidden /> Write to {person.email ?? "the person they named"}
          </Button>
        ))}
        {record.can.resume ? (
          <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => resume({ companyId, organizationId }))}>
            <Play className="size-4" aria-hidden /> Resume for this account
          </Button>
        ) : record.can.pause ? (
          <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => pause({ companyId, organizationId }))}>
            <PauseCircleIcon className="size-4" aria-hidden /> Pause for this account
          </Button>
        ) : null}
        {record.can.exclude ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming({ kind: "exclude" })}>
            <CircleSlash className="size-4" aria-hidden /> Don&apos;t contact
          </Button>
        ) : null}
      </div>

      {confirming ? (
        <div role="group" aria-label="Confirm" className="grid gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
          <p className="text-foreground">
            {confirming.kind === "handOff"
              ? `Hand ${record.name} to Sales? Prospector stops writing here, and Sales gets the thread, the research and what is known and still open.`
              : confirming.kind === "exclude"
                ? `Never contact ${record.name}? Anything waiting to send is cancelled, the thread ends, and the business goes on Prospector's do-not-contact list.`
                : `Write to ${confirming.email ?? "the person they named"}? Prospector verifies the address first, then prepares a first email. It waits for your review if you haven't approved Prospector's first email yet, or for your approval if first emails are set to Ask me first.`}
          </p>
          {confirming.kind === "exclude" ? <TextInput value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Why (optional)" aria-label="Why not to contact them" maxLength={200} /> : null}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={confirming.kind === "exclude" ? "destructive" : "default"}
              loading={busy}
              onClick={() =>
                void run(async () => {
                  if (confirming.kind === "handOff") {
                    await handToSales({ companyId, organizationId });
                    setDone("Handed to Sales. It now appears in Sales' pipeline.");
                  } else if (confirming.kind === "exclude") {
                    await exclude({ companyId, organizationId, reason: reason.trim() || undefined });
                    setDone("Put on the do-not-contact list.");
                  } else {
                    await writeTo({ companyId, organizationId, contactId: confirming.contactId });
                    setDone(`Prospector is verifying ${confirming.email ?? "the address"}. Its progress shows on the Overview.`);
                  }
                  setConfirming(null);
                })
              }
            >
              {confirming.kind === "handOff" ? "Hand to Sales" : confirming.kind === "exclude" ? "Don't contact" : "Write to them"}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      {done ? (
        <p role="status" className="text-sm text-muted-foreground">
          {done}
        </p>
      ) : null}
      <FormError message={error} />
    </div>
  );
}
