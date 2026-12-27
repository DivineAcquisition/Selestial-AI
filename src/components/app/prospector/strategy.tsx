"use client";

/**
 * Prospector's Playbook: how a stranger becomes a walkthrough by email, call or visit, then a door to each part of the
 * strategy: everything its onboarding set, plus the advanced controls. A change that only narrows
 * (fewer industries, a lower limit, a slower pace) applies at once. A change that widens targeting, spending or
 * sending comes back as a preview of exactly what it widens, and applies only when the Owner confirms it.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { HowItWorks, PlaybookSections, type PlaybookSection } from "@/components/app/agentic/sections";
import type { PlaybookFlow } from "@/components/app/agentic/timeline";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel, ReturnBanner } from "@/components/app/shell";
import { CalendarIcon, Check, Clock, FileText, Lock, MapPin, MessagesSquare, Plug, Save, Search, Unplug, Users, Wallet, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import { hoursWords } from "./compose";
import { ProspectorOnboarding } from "./onboarding";
import { Note, PROSPECTOR_PATH, type Onboarding } from "./shared";
import { argsOf, draftFrom, StrategyFields, type ProviderView, type StrategyDraft, type StrategyPart } from "./strategy-form";

/** What Apollo's return to this page means, in words (convex/prospectorProviders.ts afterApollo). */
const APOLLO_RESULT: Record<string, { tone: "info" | "warning"; words: string }> = {
  connected: { tone: "info", words: "Your Apollo account is connected. While Apollo is on below, Prospector searches with it instead of Selestial's, and its searches use your Apollo credits." },
  declined: { tone: "warning", words: "Apollo wasn't connected: access was declined on Apollo's page." },
  expired: { tone: "warning", words: "That connection link expired, or was started by someone who is no longer the Owner. Start again." },
  failed: { tone: "warning", words: "Apollo couldn't be connected. Nothing was stored. Try again shortly." },
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "Mon to Fri", or the days by name when they don't run together. */
function daysWords(weekdays: number[]): string {
  const days = [...new Set(weekdays)].sort((a, b) => a - b);
  return days.length > 2 && days.at(-1)! - days[0]! === days.length - 1 ? `${DAYS[days[0]!]} to ${DAYS[days.at(-1)!]}` : days.map((day) => DAYS[day]).join(", ");
}

const LEAD = "What Prospector approaches, how it writes and what it may spend.";

export function ProspectorStrategyScreen() {
  const { companyId } = useCompany();
  const onboarding = useStableQuery(api.prospector.onboarding, { companyId });
  if (!onboarding) {
    return (
      <>
        <PageHeader title="Playbook" lead={LEAD} />
        <div className="grid gap-5" aria-busy="true" aria-label="Loading Prospector's strategy">
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      </>
    );
  }
  if (onboarding.status !== "active") return <ProspectorOnboarding />;
  return <Strategy onboarding={onboarding} />;
}

function Strategy({ onboarding }: { onboarding: Onboarding }) {
  const { companyId } = useCompany();
  const adjust = useMutation(api.prospector.adjustStrategy);
  const startApollo = useMutation(api.prospectorProviders.startApollo);
  const disconnectApollo = useMutation(api.prospectorProviders.disconnectApollo);
  const params = useSearchParams();
  const returned = params.get("provider") === "apollo" ? APOLLO_RESULT[params.get("result") ?? ""] : undefined;
  const { busy, error, run } = useRun();
  const [draft, setDraft] = useState<StrategyDraft>(() => draftFrom(onboarding));
  const [preview, setPreview] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const canEdit = onboarding.canManage;
  const dirty = JSON.stringify(argsOf(draft)) !== JSON.stringify(argsOf(draftFrom(onboarding)));
  const overview = useStableQuery(api.prospector.overview, { companyId });
  const calls = useStableQuery(api.prospectorTouches.calls, { companyId });
  const hours = useStableQuery(api.salesWalkthroughs.get, { companyId });

  const change = (next: StrategyDraft) => {
    setDraft(next);
    setPreview(null);
    setSaved(false);
  };
  const sourceAction = (view: ProviderView) => {
    if (view.provider !== "apollo" || !onboarding.isOwner) return null;
    if (view.state === "connected")
      return (
        <div className="mt-2 flex justify-end">
          <Button
            size="xs"
            variant="ghost"
            loading={busy}
            onClick={() =>
              void run(async () => {
                await disconnectApollo({ companyId });
              })
            }
          >
            <Unplug className="size-3.5" aria-hidden /> Disconnect Apollo
          </Button>
        </div>
      );
    if (!view.connectable) return null;
    return (
      <div className="mt-2 flex justify-end">
        <Button
          size="xs"
          variant="outline"
          loading={busy}
          onClick={() =>
            void run(async () => {
              const { url } = await startApollo({ companyId, returnTo: window.location.origin });
              window.location.assign(url);
            })
          }
        >
          <Plug className="size-3.5" aria-hidden /> Connect your Apollo account
        </Button>
      </div>
    );
  };
  const submit = (confirmWidening: boolean) =>
    run(async () => {
      const result = await adjust({ companyId, ...argsOf(draft), ...(confirmWidening ? { confirmWidening: true } : {}) });
      if (result.applied) {
        setPreview(null);
        setSaved(true);
      } else setPreview(result.preview);
    });

  const fields = (parts: readonly StrategyPart[]) => (
    <Panel>
      <StrategyFields onboarding={onboarding} draft={draft} onChange={change} full readOnly={!canEdit} sourceAction={sourceAction} parts={parts} />
    </Panel>
  );
  const label = (key: string) => onboarding.segments.find((row) => row.key === key)?.label ?? draft.customSegments.find((row) => `custom:${row.key}` === key)?.label ?? key;
  const names = (list: string[]) => (list.length ? `${list.slice(0, 2).join(", ")}${list.length > 2 ? ` and ${list.length - 2} more` : ""}` : "None chosen");
  const { limits } = draft;
  const offered = onboarding.suggestions.services.filter((row) => draft.serviceIds.includes(row.id)).length;
  const budget = overview?.started ? overview.budget : null;
  const never = calls?.started ? calls.never : [];
  const open = hours?.schedule.enabled ? daysWords(hours.schedule.hours.map((row) => row.weekday)) : "";
  const found = { id: "found", kind: "trigger" as const, title: "Found", summary: names(draft.targets.map(label)) };
  const sales = { id: "sales", kind: "person" as const, title: "Walkthrough", summary: "Sales takes over" };
  const flows: PlaybookFlow[] = [
    {
      id: "email",
      label: "Email",
      title: "From a stranger to a walkthrough",
      steps: [
        found,
        { id: "first", kind: "message", title: "First email", when: `${limits.dailyNew} a day`, summary: "To an address that was checked", details: <p>Weekdays, {hoursWords(limits.sendStartHour, limits.sendEndHour)} where they are. The Owner approves a campaign&apos;s first email before anything goes.</p> },
        ...(limits.followUps ? [{ id: "follow", kind: "message" as const, title: limits.followUps === 1 ? "Follow-up" : `${limits.followUps} follow-ups`, when: `After ${limits.followUpDays.join(", then ")} business days`, summary: "Only if nobody has replied", details: <p>Any reply, from anyone there, stops them. So does a call back or a visit where someone was met.</p> }] : []),
        { id: "yours", kind: "person" as const, title: "Your call", summary: "If they stay quiet", details: <p>A day after an email with no answer, it joins your call list. You call from your own phone.</p> },
        sales,
      ],
    },
    {
      id: "call",
      label: "Call",
      title: "From a number to a walkthrough",
      steps: [
        found,
        { id: "list", kind: "agent", title: "On your list", when: "Up to 12 a day", summary: "With who to ask for and what to say", details: <p>Call backs that are due come first, then anyone who wrote back, then emails with no answer.</p> },
        { id: "ring", kind: "person", title: "You call", summary: "Prospector never dials", details: <p>From your own phone, on a weekday between 8 and 6 where they are.</p> },
        { id: "again", kind: "wait", title: "No answer", when: "After 2 business days", summary: "Three tries, then it stops" },
        sales,
      ],
    },
    {
      id: "visit",
      label: "Visit",
      title: "From a street to a walkthrough",
      steps: [
        found,
        { id: "trip", kind: "agent", title: "Close together", when: "Up to 5 doors", summary: "Picked for you, changed by you" },
        { id: "knock", kind: "person", title: "You knock", summary: "With who to ask for", details: <p>Tick what you see at the door. It goes to Sales with the walkthrough.</p> },
        { id: "rest", kind: "wait", title: "Left alone", when: "For 30 days", summary: "After a visit, whatever came of it" },
        sales,
      ],
    },
  ];
  const sections: PlaybookSection[] = [
    { id: "how", label: "How it works", flows },
    { id: "who", label: "Who to look for", icon: Users, detail: names(draft.targets.map(label)), content: <div className="grid gap-4">{onboarding.sentence ? <p className="rounded-[1.35rem] border border-brand-500/30 bg-brand-soft/50 px-4 py-3 text-sm leading-relaxed text-strong">{onboarding.sentence}</p> : null}{fields(["targets", "roles", "size"])}</div> },
    { id: "where", label: "Where", icon: MapPin, detail: draft.excludedPostalCodes.length ? `Your service area, less ${draft.excludedPostalCodes.length} ZIP ${draft.excludedPostalCodes.length === 1 ? "code" : "codes"}` : "Your whole service area", content: fields(["area"]) },
    { id: "offer", label: "What it may offer", icon: MessagesSquare, detail: `${offered} ${offered === 1 ? "service" : "services"}, ${draft.claims.length} ${draft.claims.length === 1 ? "claim" : "claims"}`, content: fields(["offer"]) },
    {
      id: "hours",
      label: "Walkthrough hours",
      icon: CalendarIcon,
      detail: hours ? (open ? `${open}, ${hours.schedule.durationMinutes} minutes` : "Off, so they ask and you answer") : "When someone can come",
      badge: hours && !hours.saved ? "Not set" : undefined,
      content: (
        <Panel title="Walkthrough hours">
          <div className="grid justify-items-start gap-4">
            <p className="text-base text-foreground">{hours?.ready.ok ? `Someone who opens the link in an email can pick a time. ${hours.openNextTwoWeeks.toLocaleString()} are open in the next two weeks.` : (hours?.ready.why ?? "Who goes, how long it takes and when. The link in Prospector's email offers only those times.")}</p>
            <Button size="lg" variant="outline" render={<Link href={`${PROSPECTOR_PATH}/walkthroughs`} />}>
              {hours?.saved ? "Change the hours" : "Set the hours"}
            </Button>
          </div>
        </Panel>
      ),
    },
    { id: "limit", label: "Monthly limit", icon: Wallet, detail: `${limits.monthlyCreditCap.toLocaleString()} credits${budget ? `, ${budget.used.toLocaleString()} used` : ""}`, content: fields(["spend"]) },
    {
      id: "never",
      label: "Never contact",
      icon: X,
      detail: never.length ? `${never.length} ${never.length === 1 ? "business" : "businesses"}` : "Nobody yet",
      content: (
        <Panel title="Never contact">
          <div className="grid gap-3">
            <p className="text-sm text-muted-foreground">Nobody here is emailed, called or visited again. Your customers and Sales&apos; accounts are always left out too.</p>
            {never.length ? (
              <ul className="grid gap-2">
                {never.map((row) => (
                  <li key={row.id} className="text-sm">
                    <Link className="font-semibold text-strong hover:underline" href={`${PROSPECTOR_PATH}/accounts?account=${row.id}`}>
                      {row.name}
                    </Link>
                    {row.why ? <span className="text-muted-foreground"> {row.why}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="text-sm text-muted-foreground">
              To add one, open it in{" "}
              <Link className="font-medium text-brand-300 hover:underline" href={`${PROSPECTOR_PATH}/accounts`}>
                Accounts
              </Link>{" "}
              and choose not to contact it.
            </p>
          </div>
        </Panel>
      ),
    },
    { id: "pace", group: "detailed", label: "Pace and follow-ups", icon: Clock, detail: `${limits.dailyNew} a day, ${limits.followUps} ${limits.followUps === 1 ? "follow-up" : "follow-ups"}`, content: fields(["pace", "followups"]) },
    { id: "mode", group: "detailed", label: "Focused or broader", icon: Search, detail: onboarding.modes.find((row) => row.key === draft.mode)?.label ?? "", content: fields(["mode"]) },
    { id: "signature", group: "detailed", label: "Who signs the emails", icon: FileText, detail: draft.senderName || "No name yet", content: fields(["signature"]) },
    { id: "sources", group: "detailed", label: "Where it finds businesses", icon: Plug, detail: onboarding.providers.filter((row) => row.usable).map((row) => row.name).join(", ") || "Your own lists", content: fields(["sources"]) },
  ];

  return (
    <>
      <ReturnBanner />
      <div className="grid min-w-0 gap-5">
        <PlaybookSections
          sections={sections}
          initial={returned ? "sources" : undefined}
          actions={
            <Button variant="outline" size="lg" render={<Link href="/app/settings/agents" />}>
              Agent Controls
            </Button>
          }
          notice={
            returned || !canEdit ? (
              <div className="grid gap-3">
                {returned ? <Note tone={returned.tone}>{returned.words}</Note> : null}
                {!canEdit ? <Note>Only an Owner or a manager can change Prospector&apos;s strategy, and only the Owner can widen it.</Note> : null}
              </div>
            ) : null
          }
          how={<HowItWorks does={["Finds businesses in your service area that fit", "Finds who buys cleaning there and checks their address", "Writes, follows up and answers simple questions", "Lists who to call and which doors are close together"]} comesToYou={["The first email, before anything goes", "Every call and every visit", "Anything it isn't sure how to answer", "A wider strategy. Narrowing applies at once. Widening is shown to you first"]} />}
        />

        {canEdit && (dirty || preview || saved || error) ? (
          <div className="sticky bottom-4 z-10 grid gap-3 rounded-2xl border border-border bg-card/95 p-4 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-card/80">
            {preview ? (
              <div className="grid gap-2">
                <p className="text-sm font-medium text-strong">This widens what Prospector may do:</p>
                <ul className="grid gap-1 text-sm text-foreground">
                  {preview.map((line) => (
                    <li key={line} className="flex items-start gap-2">
                      <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-brand-400" />
                      {line}
                    </li>
                  ))}
                </ul>
                {onboarding.isOwner ? (
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button variant="ghost" size="sm" onClick={() => setPreview(null)}>
                      Keep editing
                    </Button>
                    <Button size="sm" loading={busy} onClick={() => void submit(true)}>
                      <Lock className="size-4" aria-hidden /> Confirm these changes
                    </Button>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">Only the Owner can confirm a wider strategy.</p>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">{saved ? "Saved. Prospector uses the new strategy from its next step." : "Narrowing applies at once. Widening is shown to you first."}</p>
                <Button size="sm" loading={busy} onClick={() => void submit(false)}>
                  {saved ? <Check className="size-4" aria-hidden /> : <Save className="size-4" aria-hidden />} Save changes
                </Button>
              </div>
            )}
            <FormError message={error} />
          </div>
        ) : null}
      </div>
    </>
  );
}
