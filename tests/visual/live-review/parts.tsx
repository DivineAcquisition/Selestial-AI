/**
 * What all three options say about a visit, once: the state in one line, who is here and who is expected, what comes next
 * and who does it, and the one action worth offering. The options differ in where these sit, never in what they say.
 */
import { useMutation } from "convex/react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { FormError, useRun } from "@/components/app/form";
import { ArrowUpRight, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, CircleDashed, Clock, TriangleAlert, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { clock } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import { CrewMember } from "../../../src/components/app/screens/dispatch/live/crew";
import { OWNER_WORDS, type Owner } from "../../../src/components/app/screens/dispatch/live/logic";
import { ActivityTab, ProgressTab, QualityTab, VisitTab } from "./app-parts";
import { ahead, TIMEZONE, type Member, type Visit, type VisitDetail } from "./data";
import { type Tab } from "./store";

const MINUTE = 60_000;
const time = (at: number) => clock(at, TIMEZONE);
const first = (name: string) => name.split(" ")[0]!;
export type PanelProps = { data: VisitDetail; now: number; position: { at: number; of: number; previous: (() => void) | null; next: (() => void) | null; outside: boolean }; onClose: () => void };

// ── Where the crew stands ───────────────────────────────────────────────────────────────────────────

export type Presence = { kind: "here" | "expected" | "missing" | "later" | "done"; words: string; note: string | null };
/** From the record only: accepting is not arriving, and the booked time is never given as an ETA. */
export function presence(member: Member, visit: Visit): Presence {
  if (member.completion) return { kind: "done", words: `Submitted ${time(member.completion.submittedAt)}`, note: `Checked in ${time(member.checkedInAt!)}` };
  if (member.checkedInAt !== null) return { kind: "here", words: "On site", note: `Checked in ${time(member.checkedInAt)}` };
  if (member.arrival === "late_with_eta" && member.late) return { kind: "expected", words: `Expected ${time(member.late.etaAt)}`, note: `Running late${member.late.reason ? `: “${member.late.reason}”` : ""}` };
  if (member.arrival === "not_due") return { kind: "later", words: `Due ${time(visit.startsAt)}`, note: "Accepted, not due yet" };
  if (member.arrival === "due") return { kind: "expected", words: `Due by ${time(visit.arrivalEndsAt)}`, note: "No check-in yet" };
  return { kind: "missing", words: "No check-in", note: member.arrival === "cleaner_asked" ? "Dispatch asked them" : null };
}

export type State = { word: string; tone: "live" | "wait" | "bad" | "good" | "plain" };
/** The visit in one word a dispatcher acts on, worked out from the server's own states. */
export function stateOf(visit: Visit): State {
  const { execution, quality } = visit.field.dims;
  if (execution === "completed") return { word: "Completed", tone: "good" };
  if (execution === "submitted") return { word: quality.state === "human_decision" || quality.state === "concern" ? "Needs a decision" : "Waiting for review", tone: "plain" };
  if (visit.openReports.some((r) => r.status === "awaiting_decision")) return { word: "Crew needs an answer", tone: "bad" };
  if (visit.openPlaces > 0) return { word: `${visit.openPlaces} ${visit.openPlaces === 1 ? "place" : "places"} open`, tone: "bad" };
  if (visit.crew.some((m) => m.arrival === "late_with_eta")) return { word: "Crew arriving", tone: "wait" };
  if (execution === "in_progress") return { word: "Working", tone: "live" };
  return { word: "Crew confirmed", tone: "plain" };
}

/** Who is there now. Someone who has submitted is counted as finished, never as still on site. */
export function onSite(visit: Visit): string {
  const finished = visit.crew.filter((m) => m.completion).length;
  if (finished && finished === visit.crew.length) return visit.requiredCrew === 1 ? "Crew submitted" : `${finished} of ${visit.requiredCrew} submitted`;
  return `${visit.crew.filter((m) => m.checkedInAt !== null && !m.completion).length} of ${visit.requiredCrew} on site`;
}

export function StateWord({ visit, className }: { visit: Visit; className?: string }) {
  const { word, tone } = stateOf(visit);
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm font-semibold", tone === "bad" || tone === "wait" ? "text-warning-foreground" : tone === "good" ? "text-success-foreground" : "text-strong", className)}>
      {tone === "bad" || tone === "wait" ? <TriangleAlert aria-hidden className="size-4" /> : tone === "good" ? <CheckCircle2 aria-hidden className="size-4" /> : <span aria-hidden className={cn("size-2 rounded-full", tone === "live" ? "bg-brand-500 shadow-[0_0_0_3px_rgb(104_56_239/0.18),0_0_12px_rgb(104_56_239/0.6)]" : "border-2 border-current opacity-60")} />}
      {word}
    </span>
  );
}

const MARK: Record<Presence["kind"], string> = { here: "bg-brand-500 text-white", done: "bg-success text-white", expected: "border border-dashed border-warning bg-warning/10 text-warning-foreground", missing: "border border-destructive bg-destructive/10 text-destructive-foreground", later: "border border-line-strong bg-card text-muted-foreground" };

/** Everyone on the visit and every open place, each with where they are. Opening a person shows the app's own arrival actions. */
export function CrewList({ visit, now, openMember, dense }: { visit: Visit; now: number; openMember?: string | null; dense?: boolean }) {
  const [open, setOpen] = useState<string | null>(openMember ?? null);
  const base = useId();
  return (
    <ul className="divide-y divide-line-subtle">
      {visit.crew.map((m) => {
        const p = presence(m, visit);
        const shown = open === m.assignmentId;
        return (
          <li key={m.assignmentId}>
            <button type="button" aria-expanded={shown} aria-controls={`${base}-${m.assignmentId}`} onClick={() => setOpen(shown ? null : m.assignmentId)} className={cn("group flex w-full items-center gap-3 rounded-lg text-left hover:bg-state-hover focus-visible:outline-2 focus-visible:outline-brand-500", dense ? "py-2" : "py-2.5")}>
              <span aria-hidden className={cn("grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold", MARK[p.kind])}>
                {p.kind === "here" || p.kind === "done" ? <Check className="size-4" /> : p.kind === "expected" ? <Clock className="size-4" /> : m.name.split(" ").map((part) => part[0]).join("")}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-strong">
                  {m.name}
                  {m.role === "lead" ? <span className="font-normal text-muted-foreground"> · lead</span> : null}
                </span>
                {p.note ? <span className="block text-xs text-muted-foreground tabular-nums">{p.note}</span> : null}
              </span>
              <span className={cn("shrink-0 text-sm font-semibold tabular-nums", p.kind === "expected" ? "text-warning-foreground" : p.kind === "missing" ? "text-destructive-foreground" : p.kind === "later" ? "text-muted-foreground" : "text-strong")}>{p.words}</span>
              <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-fast) motion-reduce:transition-none", shown && "rotate-180")} />
            </button>
            {shown ? (
              <ul id={`${base}-${m.assignmentId}`} className="pb-3">
                <CrewMember job={visit as never} member={m as never} now={now} timezone={TIMEZONE} />
              </ul>
            ) : null}
          </li>
        );
      })}
      {visit.offers.map((o) => (
        <li key={o.assignmentId} className={cn("flex items-center gap-3", dense ? "py-2" : "py-2.5")}>
          <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full border border-dashed border-line-strong text-muted-foreground">
            <CircleDashed className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-strong">Open place</span>
            <span className="block text-xs text-muted-foreground tabular-nums">Offered to {o.name} at {time(o.offeredAt)}, not accepted</span>
          </span>
          <span className="shrink-0 text-sm font-semibold text-warning-foreground tabular-nums">Answer by {time(o.respondBy)}</span>
        </li>
      ))}
    </ul>
  );
}

/** "3 of 12 tasks", from what the crew marked. It says how far the list is, never that the visit is finished. */
export function TaskBar({ visit, label = true }: { visit: Visit; label?: boolean }) {
  const { done, skipped, total } = visit.checklist;
  if (total === 0) return <p className="text-sm text-muted-foreground">No checklist on this visit.</p>;
  return (
    <div className="grid gap-1.5">
      {label ? (
        <p className="flex items-baseline justify-between text-sm">
          <span className="font-semibold text-strong tabular-nums">
            {done} of {total} tasks done
          </span>
          {skipped ? <span className="text-xs text-muted-foreground tabular-nums">{skipped} skipped</span> : null}
        </p>
      ) : null}
      <div role="progressbar" aria-label="Checklist" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-valuetext={`${done} of ${total} tasks done`} className="h-2 overflow-hidden rounded-full bg-surface-tertiary">
        <span className="block h-full rounded-full bg-brand-500 transition-[width] duration-(--duration-slow) motion-reduce:transition-none" style={{ width: `${(done / total) * 100}%` }} />
      </div>
    </div>
  );
}

// ── What needs attention, what is next, and what can be done ────────────────────────────────────────

/** The exception in one sentence, or null on a visit that is going to plan. */
export function exceptionOf(visit: Visit): { title: string; words: string } | null {
  const report = visit.openReports.find((r) => r.status === "awaiting_decision");
  if (report) return { title: `${first(visit.crew[0]?.name ?? "The crew")} reported an issue at ${time(report.createdAt)}`, words: `“${report.text}”${report.canContinue ? " They can carry on with the rest." : ""}` };
  const late = visit.crew.find((m) => m.arrival === "late_with_eta" && m.late);
  if (late) return { title: `${first(late.name)} is running late`, words: late.late!.etaAt <= visit.arrivalEndsAt ? `Their ETA is ${time(late.late!.etaAt)}, before the arrival window ends at ${time(visit.arrivalEndsAt)}.` : `Their ETA is ${time(late.late!.etaAt)}, after the arrival window ends at ${time(visit.arrivalEndsAt)}.` };
  if (visit.openPlaces > 0) return { title: `${visit.acceptedCrew} of ${visit.requiredCrew} cleaners accepted`, words: visit.offers[0] ? `${visit.offers[0].name} has the offer and until ${time(visit.offers[0].respondBy)} to answer.` : "Nobody has been asked for the open place." };
  return null;
}

/** The next step, who does it, and when, where the record says when. */
export function nextOf(visit: Visit, now: number): { owner: string; words: string; at: string | null; sentence: string } {
  const said = (owner: string, words: string, at: string | null, sentence?: string) => ({ owner, words, at, sentence: sentence ?? `${words}${at ? `, ${at}` : ""}.` });
  const check = ahead(visit, now).find((step) => step.when === "Only if there's no check-in");
  const late = visit.crew.find((m) => m.arrival === "late_with_eta");
  if (late && check) return said("Dispatch", `Text ${first(late.name)} if they haven't checked in`, time(check.at!), `Dispatch texts ${first(late.name)} at ${time(check.at!)} if they haven't checked in.`);
  const offer = visit.offers[0];
  if (offer) return said("Dispatch", `Ask the next cleaner if ${first(offer.name)} hasn't answered`, time(offer.respondBy), `Dispatch asks the next cleaner at ${time(offer.respondBy)} if ${first(offer.name)} hasn't answered.`);
  if (!visit.field.next) return said("Nobody", "Nothing is waiting on anyone", null);
  return said(OWNER_WORDS[visit.field.next.owner as Owner] ?? visit.field.next.owner, visit.field.next.words.replace(/\.$/, ""),  visit.field.dims.execution === "scheduled" ? `from ${time(visit.startsAt)}` : visit.field.dims.execution === "in_progress" && !visit.openReports.some((r) => r.status === "awaiting_decision") ? `by ${time(visit.endsAt)}` : null);
}

export type Primary = { kind: "text"; label: string; member: Member } | { kind: "section"; label: string; tab: Tab; focus: "issue" | null } | { kind: "record"; label: string };
/** The one action worth putting first: the same on every option, and only what this role may do. */
export function primaryOf(visit: Visit, manager: boolean): Primary | null {
  if (visit.openReports.some((r) => r.status === "awaiting_decision")) return { kind: "section", label: manager ? "Answer the issue" : "Read the issue", tab: "progress", focus: "issue" };
  const late = visit.crew.find((m) => m.arrival === "late_with_eta");
  if (late) return manager && late.hasPhone ? { kind: "text", label: `Text ${first(late.name)}`, member: late } : null;
  if (visit.openPlaces > 0) return { kind: "record", label: "See the offer" };
  if (visit.field.dims.execution === "submitted") return { kind: "section", label: "See what they submitted", tab: "progress", focus: null };
  return null;
}

/** Text a cleaner, with what it does said before it goes. A second press while it is going does nothing (useRun). */
function TextCleaner({ member, label, size }: { member: Member; label: string; size: "sm" | "default" }) {
  const { companyId } = useCompany();
  const ask = useMutation(api.dispatchOps.askCleaner);
  const { busy, error, run } = useRun();
  const [step, setStep] = useState<"idle" | "confirm" | "sent">("idle");
  const send = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (step === "confirm") send.current?.focus({ preventScroll: true });
  }, [step]);
  if (step === "sent")
    return (
      <p role="status" className="flex items-center gap-1.5 text-sm font-medium text-strong">
        <Check aria-hidden className="size-4 text-success-foreground" /> Text queued to {first(member.name)}
      </p>
    );
  if (step === "idle")
    return (
      <Button ref={opener} variant="primary" size={size} onClick={() => setStep("confirm")}>
        {label}
      </Button>
    );
  return (
    <div role="group" aria-label={`Confirm: text ${member.name}`} className="grid w-full gap-2 rounded-xl border border-brand-500/30 bg-brand-soft/60 p-3 dark:bg-brand-soft/30">
      <p className="text-sm text-strong">
        Text {first(member.name)} now? It asks them to check in, send a new ETA, or say they can&apos;t come. Only {first(member.name)} gets it.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          ref={send}
          variant="primary"
          size="sm"
          loading={busy}
          onClick={() =>
            void run(async () => {
              await ask({ companyId, assignmentId: member.assignmentId });
              setStep("sent");
            })
          }
        >
          Send the text
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setStep("idle");
            requestAnimationFrame(() => opener.current?.focus());
          }}
        >
          Never mind
        </Button>
      </div>
      <FormError message={error} />
    </div>
  );
}

export function PrimaryAction({ visit, onSection, size = "sm" }: { visit: Visit; onSection: (tab: Tab, focus: "issue" | null) => void; size?: "sm" | "default" }) {
  const { role } = useCompany();
  const open = useDetail();
  const action = primaryOf(visit, canManage(role));
  if (!action) return visit.crew.some((m) => m.arrival === "late_with_eta") ? <p className="text-xs text-muted-foreground">An Owner or Manager can text or call them.</p> : null;
  if (action.kind === "text") return <TextCleaner key={visit.jobId} member={action.member} label={action.label} size={size} />;
  return (
    <Button variant="primary" size={size} onClick={() => (action.kind === "record" ? open({ kind: "job", id: visit.jobId }) : onSection(action.tab, action.focus))}>
      {action.label}
    </Button>
  );
}

/** What needs attention, in amber only when something does. */
export function Exception({ visit, compact }: { visit: Visit; compact?: boolean }) {
  const found = exceptionOf(visit);
  if (!found) return null;
  return (
    <div role="note" className={cn("flex gap-2.5 rounded-xl border border-warning/40 bg-warning/10", compact ? "px-3 py-2" : "px-3.5 py-3")}>
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
      <div className="min-w-0">
        <p className="text-sm font-semibold text-strong">{found.title}</p>
        <p className={cn("text-strong/85 tabular-nums", compact ? "text-xs" : "text-sm")}>{found.words}</p>
      </div>
    </div>
  );
}

/** While a panel blocks the page, the page behind it is inert: no key, click or screen reader reaches it. */
export function useInertBehind(on: boolean) {
  useLayoutEffect(() => {
    const behind = document.querySelector<HTMLElement>("[data-behind]");
    if (behind) behind.inert = on;
    return () => {
      if (behind) behind.inert = false;
    };
  }, [on]);
}

// ── Moving about ────────────────────────────────────────────────────────────────────────────────────

export function Steps({ position }: { position: PanelProps["position"] }) {
  const button = "inline-flex size-8 items-center justify-center rounded-lg text-strong hover:bg-state-hover focus-visible:outline-2 focus-visible:outline-brand-500 disabled:text-fg-disabled disabled:hover:bg-transparent pointer-coarse:size-10";
  return (
    <div className="flex items-center gap-0.5">
      <button type="button" aria-label="Previous job" disabled={!position.previous} onClick={() => position.previous?.()} className={button}>
        <ChevronLeft aria-hidden className="size-4" />
      </button>
      <button type="button" aria-label="Next job" disabled={!position.next} onClick={() => position.next?.()} className={button}>
        <ChevronRight aria-hidden className="size-4" />
      </button>
      <span className="ml-1 text-xs text-muted-foreground tabular-nums">{position.outside ? "Outside current filters" : `${position.at} of ${position.of}`}</span>
    </div>
  );
}

export function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" aria-label="Close the visit" onClick={onClose} className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-strong hover:bg-state-hover focus-visible:outline-2 focus-visible:outline-brand-500 pointer-coarse:size-10">
      <X aria-hidden className="size-4.5" />
    </button>
  );
}

export function OpenRecord({ visit, variant = "outline", size = "sm" }: { visit: Visit; variant?: "outline" | "ghost"; size?: "xs" | "sm" | "default" }) {
  const open = useDetail();
  return (
    <Button variant={variant} size={size} onClick={() => open({ kind: "job", id: visit.jobId })}>
      Open the full visit <ArrowUpRight aria-hidden />
    </Button>
  );
}

/** Puts the crew's open issue in front of the person and the keyboard on its first button. */
export function showIssue(root: HTMLElement | null) {
  requestAnimationFrame(() => {
    const heading = [...(root?.querySelectorAll("h3") ?? [])].find((h) => h.textContent === "Issues from the crew");
    const section = heading?.closest("section");
    section?.scrollIntoView({ block: "center" });
    section?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  });
}

const TABS: { id: Tab; label: string }[] = [
  { id: "visit", label: "Visit" },
  { id: "progress", label: "Progress" },
  { id: "quality", label: "Quality" },
  { id: "activity", label: "Activity" },
];

/** The Visit section without what every option already shows above it: the reasons, the next step and the crew. */
function VisitRest(props: { data: VisitDetail; now: number; timezone: string }) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    for (const section of root.current?.querySelectorAll("section") ?? []) section.hidden = /^(Needs attention|Next|Crew ·)/.test(section.querySelector("h3")?.textContent ?? "");
  });
  return (
    <div ref={root}>
      <VisitTab {...props} />
    </div>
  );
}

/** The app's own four sections, unchanged inside. */
export function TabBody({ tab, data, now }: { tab: Tab; data: VisitDetail; now: number }) {
  return tab === "visit" ? <VisitRest data={data} now={now} timezone={TIMEZONE} /> : tab === "progress" ? <ProgressTab data={data} timezone={TIMEZONE} /> : tab === "quality" ? <QualityTab data={data} timezone={TIMEZONE} /> : <ActivityTab data={data} timezone={TIMEZONE} />;
}

export function Tabs({ tab, onTab, only, className }: { tab: Tab; onTab: (tab: Tab) => void; only?: Tab[]; className?: string }) {
  const base = useId();
  const shown = TABS.filter((t) => !only || only.includes(t.id));
  return (
    <div role="tablist" aria-label="Visit details" className={cn("flex gap-1 border-b border-line", className)}>
      {shown.map((t, i) => (
        <button
          key={t.id}
          id={`${base}-${t.id}`}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          tabIndex={tab === t.id ? 0 : -1}
          onClick={() => onTab(t.id)}
          onKeyDown={(event) => {
            const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
            if (!by) return;
            const next = shown[(i + by + shown.length) % shown.length]!;
            onTab(next.id);
            document.getElementById(`${base}-${next.id}`)?.focus();
          }}
          className={cn("-mb-px border-b-2 px-2.5 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 pointer-coarse:py-3", tab === t.id ? "border-brand-500 text-strong" : "border-transparent text-muted-foreground hover:text-strong")}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Heading({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h3 className="text-sm font-semibold text-strong">{children}</h3>
      {aside ? <span className="text-xs text-muted-foreground tabular-nums">{aside}</span> : null}
    </div>
  );
}

export const serviceTime = (visit: Visit) => `${time(visit.startsAt)} to ${time(visit.endsAt)}`;
export const windowWords = (visit: Visit) => (visit.arrivalEndsAt > visit.startsAt ? `${time(visit.startsAt)} to ${time(visit.arrivalEndsAt)}` : `At ${time(visit.startsAt)}`);
export const addressWords = (data: VisitDetail) => (data.visit.address ? [data.visit.address.line1, `${data.visit.address.city}, ${data.visit.address.region} ${data.visit.address.postalCode}`.trim()] : ["No address"]);
export { MINUTE, time };
