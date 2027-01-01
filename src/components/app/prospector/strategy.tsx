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

import { HowItWorks, PlaybookSections, PlaybookWaiting, type PlaybookSection } from "@/components/app/agentic/sections";
import type { PlaybookFlow } from "@/components/app/agentic/timeline";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel, ReturnBanner } from "@/components/app/shell";
import { CalendarIcon, Check, Clock, Lock, MessagesSquare, Save, Search, Users, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import { names, outreachFlows, segmentName } from "./flows";
import { ProspectorOnboarding } from "./onboarding";
import { ACCOUNTS_PATH, Note, type Onboarding } from "./shared";
import { argsOf, draftFrom, StrategyFields, type StrategyDraft, type StrategyPart } from "./strategy-form";
import { WalkthroughHours, WalkthroughHoursScreen } from "./walkthrough-hours";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "Mon to Fri", or the days by name when they don't run together. */
function daysWords(weekdays: number[]): string {
  const days = [...new Set(weekdays)].sort((a, b) => a - b);
  return days.length > 2 && days.at(-1)! - days[0]! === days.length - 1 ? `${DAYS[days[0]!]} to ${DAYS[days.at(-1)!]}` : days.map((day) => DAYS[day]).join(", ");
}

export function ProspectorStrategyScreen() {
  const { companyId } = useCompany();
  const hoursOnly = useSearchParams().get("part") === "hours";
  const onboarding = useStableQuery(api.prospector.onboarding, { companyId });
  if (!onboarding) {
    return <PlaybookWaiting agent="prospector" />;
  }
  // Walkthrough hours can be set before anything is confirmed: a first campaign asks for them.
  if (onboarding.status !== "active") return hoursOnly ? <WalkthroughHoursScreen /> : <ProspectorOnboarding />;
  return <Strategy onboarding={onboarding} />;
}

function Strategy({ onboarding }: { onboarding: Onboarding }) {
  const { companyId } = useCompany();
  const adjust = useMutation(api.prospector.adjustStrategy);
  const params = useSearchParams();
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
  const submit = (confirmWidening: boolean) =>
    run(async () => {
      const result = await adjust({ companyId, ...argsOf(draft), ...(confirmWidening ? { confirmWidening: true } : {}) });
      if (result.applied) {
        setPreview(null);
        setSaved(true);
      } else setPreview(result.preview);
    });

  const fields = (parts: readonly StrategyPart[], more: { open?: readonly StrategyPart[]; used?: React.ReactNode } = {}) => (
    <StrategyFields onboarding={onboarding} draft={draft} onChange={change} readOnly={!canEdit} parts={parts} {...more} />
  );
  const label = (key: string) => segmentName(onboarding, draft, key);
  const { limits } = draft;
  const offered = onboarding.suggestions.services.filter((row) => draft.serviceIds.includes(row.id)).map((row) => row.name);
  const budget = overview?.started ? overview.budget : null;
  const never = calls?.started ? calls.never : [];
  const open = hours?.schedule.enabled ? daysWords(hours.schedule.hours.map((row) => row.weekday)) : "";
  const flows = outreachFlows(onboarding, draft);
  const sections: PlaybookSection[] = [
    { id: "how", label: "Step by step", flows },
    { id: "who", label: "Who and where", icon: Users, detail: names(draft.targets.map(label)), content: fields(["targets", "roles", "area", "size"]) },
    { id: "offer", label: "What it says", icon: MessagesSquare, detail: offered.length ? names(offered) : "Nothing chosen yet", content: fields(["offer", "signature"], { open: ["offer"] }) },
    {
      id: "pace",
      aliases: ["limit"],
      label: "Pace and limit",
      icon: Clock,
      detail: `${limits.dailyNew} a day, ${limits.followUps} ${limits.followUps === 1 ? "follow-up" : "follow-ups"}`,
      content: fields(["pace", "followups", "spend", "mode"], {
        used: budget ? (
          <>
            <span className="mb-1.5 block h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className="block h-full rounded-full bg-[linear-gradient(90deg,#6838ef,#a688ff)]" style={{ width: `${budget.cap ? Math.min(100, ((budget.used + budget.reserved) / budget.cap) * 100) : 0}%` }} />
            </span>
            {budget.used.toLocaleString()} used this month{budget.reserved ? `, ${budget.reserved.toLocaleString()} held for work in progress` : ""}
          </>
        ) : undefined,
      }),
    },
    { id: "hours", label: "Walkthrough hours", icon: CalendarIcon, detail: hours ? (open.length ? open : "Off, so they ask and you answer") : "When someone can come", badge: hours && !hours.saved ? "Not set" : undefined, content: <WalkthroughHours /> },
    {
      id: "never",
      group: "detailed",
      label: "Never contact",
      icon: X,
      detail: never.length ? `${never.length} ${never.length === 1 ? "business" : "businesses"}` : "Nobody yet",
      content: (
        <Panel title="Never contact">
          <div className="grid gap-3">
            <p className="text-sm text-muted-foreground">Not emailed, called or visited again. Customers and Sales&apos; accounts are always left out too.</p>
            {never.length ? (
              <ul className="grid gap-2">
                {never.map((row) => (
                  <li key={row.id} className="text-sm">
                    <Link className="font-semibold text-strong hover:underline" href={`${ACCOUNTS_PATH}?account=${row.id}`}>
                      {row.name}
                    </Link>
                    {row.why ? <span className="text-muted-foreground"> {row.why}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="text-sm text-muted-foreground">
              To add one, open it in{" "}
              <Link className="font-medium text-brand-300 hover:underline" href={ACCOUNTS_PATH}>
                Accounts
              </Link>{" "}
              and choose not to contact it.
            </p>
          </div>
        </Panel>
      ),
    },
    { id: "sources", group: "detailed", label: "Where it looks", icon: Search, detail: onboarding.providers.filter((row) => row.usable).map((row) => row.name).join(", ") || "Your own lists", content: fields(["sources"]) },
  ];

  return (
    <>
      <ReturnBanner />
      <div className="grid min-w-0 gap-5">
        <PlaybookSections agent="prospector"
          sections={sections}
          initial={params.get("part") === "hours" ? "hours" : undefined}
          status={
            !canEdit ? <Note>Only an Owner or a manager can change Prospector&apos;s strategy, and only the Owner can widen it.</Note> : null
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
