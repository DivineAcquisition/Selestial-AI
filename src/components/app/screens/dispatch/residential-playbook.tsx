"use client";

/**
 * The Residential playbook in Dispatch's Playbook: one set of rules for visits at homes that an Owner looks over, edits
 * and turns on. Everything it would do is shown first, from the server's own timing (api.dispatchPlaybook.preview), with
 * nothing sent. Off, homes run on the rules in the other sections; turning it off puts them back there at once.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, useRun } from "@/components/app/form";
import { useUnsavedWarning } from "@/components/app/settings/save-bar";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/fields";
import { ConfirmDialog, type ConfirmOptions } from "@/components/ui/fields/confirm";
import { SegmentedControl, Select, SwitchRow } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { minutesWords } from "@/lib/app/agentic";
import { clock, dayName, localDayStart } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import { draftOf, rulesOf, sameRules, type Draft } from "./residential-draft";

type View = FunctionReturnType<typeof api.dispatchPlaybook.view>;
type Preview = Extract<FunctionReturnType<typeof api.dispatchPlaybook.preview>, { ok: true }>;
type Entry = Preview["examples"][number]["entries"][number];

const STATE: Record<Entry["state"], string> = { goes: "Sent", if_needed: "Only if needed", records: "Recorded", skipped: "Skipped", office: "You're told" };
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** The same thing to several cleaners at the same moment is one line, naming each of them. */
function together(entries: Entry[]): (Entry & { names: string[] })[] {
  const out: (Entry & { names: string[] })[] = [];
  for (const entry of entries) {
    const same = entry.to === "cleaner" || entry.step === "departure_flag" ? out.find((row) => row.at === entry.at && row.step === entry.step && row.state === entry.state && row.detail === entry.detail) : undefined;
    if (same && entry.name) same.names.push(entry.name);
    else out.push({ ...entry, names: entry.name ? [entry.name] : [] });
  }
  return out;
}

/** One example morning, in order. The words carry the meaning; the marks only repeat it. */
function Timeline({ entries, timezone, day }: { entries: Entry[]; timezone: string; day: number }) {
  return (
    <ol className="grid" aria-label="What happens, in order">
      {together(entries).map((entry, index) => {
        const quiet = entry.state === "skipped" || entry.state === "if_needed";
        return (
          <li key={`${entry.at}-${entry.step}-${entry.name}-${index}`} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-3 border-b border-border py-2 last:border-b-0">
            <span className="text-xs leading-5 text-muted-foreground tabular-nums">
              {entry.at < day ? <span className="block">{dayName(entry.at, timezone)}</span> : null}
              {clock(entry.at, timezone)}
            </span>
            <span className="min-w-0">
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className={cn("text-sm font-medium", quiet ? "text-muted-foreground" : "text-strong", entry.state === "skipped" && "line-through")}>
                  {entry.title}
                  {(entry.to === "cleaner" || entry.step === "departure_flag") && entry.names.length ? ` · ${entry.names.join(", ")}` : ""}
                </span>
                <span className="text-2xs font-semibold text-muted-foreground">{entry.to === "customer" ? "Customer" : STATE[entry.state]}</span>
              </span>
              <span className="block text-xs leading-relaxed text-muted-foreground">{entry.detail}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Group({ title, lead, children }: { title: string; lead?: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-4 border-t border-border pt-5 first:border-t-0 first:pt-0">
      <div>
        <h3 className="text-sm font-semibold text-strong">{title}</h3>
        {lead ? <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{lead}</p> : null}
      </div>
      {children}
    </section>
  );
}

const LEVEL: Record<View["reminders"], string> = {
  off: "Dispatch isn't allowed to text cleaners about visits, so none of these texts go. Change that under Permissions.",
  propose: "“Send reminders and confirmations” is on Ask me first, so each of these texts waits for your approval.",
  execute: "These texts go on their own, as your permission for reminders allows.",
  execute_and_report: "These texts go on their own and Dispatch reports each one, as your permission for reminders allows.",
  paused: "Dispatch is paused, so nothing goes until you resume it.",
};

const PHOTO_CHOICES = [
  { value: "off", label: "Off" },
  { value: "ask", label: "Ask, not required" },
  { value: "require", label: "Required" },
];

export function ResidentialPlaybook() {
  const { companyId } = useCompany();
  const view = useQuery(api.dispatchPlaybook.view, { companyId });
  if (view === undefined) return <Skeleton className="h-96 rounded-2xl" />;
  // A save made here or elsewhere starts the form again from what is saved.
  return <Editor key={view.applied?.revision ?? 0} view={view} />;
}

function Editor({ view }: { view: View }) {
  const { companyId, timezone } = useCompany();
  const apply = useMutation(api.dispatchPlaybook.apply);
  const turnOff = useMutation(api.dispatchPlaybook.turnOff);
  const { busy, error, run } = useRun();
  const now = useNow();
  const on = view.applied?.on === true;
  const start = useMemo(() => draftOf(on ? view.rules : (view.saved ?? view.preset)), [on, view]);
  const [draft, setDraft] = useState<Draft>(start);
  const [asking, setAsking] = useState<"apply" | "off" | null>(null);
  const [example, setExample] = useState<Preview["examples"][number]["key"]>("plan");
  const [done, setDone] = useState<string | null>(null);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDone(null);
    setDraft((current) => ({ ...current, [key]: value }));
  };
  const changed = on && !sameRules(rulesOf(draft), rulesOf(start));
  const leave = useUnsavedWarning(view.canEdit && changed, undefined, "the Residential playbook");

  // The preview follows the form a moment after typing stops, and the last one stays up while the next is worked out.
  const [asked, setAsked] = useState(() => rulesOf(start));
  useEffect(() => {
    const timer = setTimeout(() => setAsked(rulesOf(draft)), 350);
    return () => clearTimeout(timer);
  }, [draft]);
  const day = now ? localDayStart(now, timezone) : null;
  const result = useQuery(api.dispatchPlaybook.preview, day === null ? "skip" : { companyId, ...asked, asOf: day });
  const [last, setLast] = useState<Preview | null>(null);
  if (result?.ok && result !== last) setLast(result);
  const preview = result?.ok ? result : last;
  const problem = result && !result.ok ? result.problem : null;

  const save = () =>
    run(async () => {
      await apply({ companyId, ...rulesOf(draft), expectedRevision: view.applied?.revision ?? null });
      setAsking(null);
      setDone(on ? "Saved. It applies from now on." : "On for visits at homes.");
    });
  const edit = view.canEdit;
  const limit = view.limits;
  const minutes = (key: "offerWindow" | "backupWindow" | "reminderLead" | "departureLead" | "flagLead" | "contactAfter" | "alertAfter" | "noShowAfter" | "travelBuffer", label: string, hint: string, bounds: { min: number; max: number }) => (
    <Field label={label} hint={hint}>
      <NumberField value={draft[key]} onChange={(text) => set(key, text)} disabled={!edit} min={bounds.min} max={bounds.max} suffix="min" className="w-32" />
    </Field>
  );
  const body = preview?.examples.find((one) => one.key === example);
  const exampleDay = preview ? localDayStart(preview.examples[0].entries.find((entry) => entry.step === "checked_in")?.at ?? 0, timezone) : 0;

  const confirm: ConfirmOptions | null =
    asking === "apply"
      ? {
          title: "Turn on for visits at homes?",
          body: "It applies from now on to visits at homes, including ones already booked. A text whose time has already passed isn't sent. Offices, commercial sites and short-term rentals keep your own rules, and you can turn it off at any time.",
          details: preview
            ? [
                { label: "Texts", value: `Up to ${preview.counts.then.most} to each cleaner for a visit. Now it's up to ${preview.counts.now.most}.` },
                { label: "Approval", value: view.reminders === "propose" ? "Each reminder and question waits for you" : view.reminders === "off" || view.reminders === "paused" ? "Not sent as permissions stand" : "Go on their own" },
                { label: "Who's asked", value: preview.travel.cleanersAffected ? `${plural(preview.travel.cleanersAffected, "cleaner")} left out of ${plural(preview.travel.visitsAffected, "visit")} in the next two weeks` : "Nobody is left out of a visit in the next two weeks" },
              ]
            : undefined,
          confirmLabel: "Turn on",
        }
      : asking === "off"
        ? { title: "Turn off the Residential playbook?", body: "Visits at homes go back to your own rules at once, including visits already booked. Offers already out keep the time they gave. What you set here is kept, so you can turn it on again.", confirmLabel: "Turn off" }
        : null;

  return (
    <div className="grid gap-5">
      {leave}
      <Panel>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid min-w-0 gap-1">
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-strong">
              Visits at homes
              <Badge variant={on ? "success" : "outline"} size="sm">
                {on ? "On" : "Off"}
              </Badge>
            </p>
            <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
              {on
                ? `On since ${dayName(view.applied!.appliedAt, timezone)}. Last changed ${dayName(view.applied!.updatedAt, timezone)}${view.applied!.by ? ` by ${view.applied!.by}` : ""}.`
                : "Homes follow your own rules in the other sections. This is a set of rules for homes only. Look at what it would do, change anything, then turn it on."}
            </p>
            <p className="max-w-prose text-xs leading-relaxed text-muted-foreground">{LEVEL[view.reminders]}</p>
          </div>
          {edit ? (
            <div className="flex flex-wrap items-center gap-2">
              {/* Side by side on a wide screen; below that the examples come after a long form, so they are one press away. */}
              <Button variant="ghost" size="sm" className="max-sm:h-11 xl:hidden" onClick={() => document.getElementById("homes-preview")?.scrollIntoView({ block: "start" })}>
                See what it would do
              </Button>
              {on ? (
                <>
                  <Button variant="primary" size="sm" onClick={() => void save()} loading={busy && asking === null} disabled={!changed || problem !== null} className="max-sm:h-11">
                    Save changes
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setAsking("off")} disabled={busy} className="max-sm:h-11">
                    Turn off
                  </Button>
                </>
              ) : (
                <Button variant="primary" size="sm" onClick={() => setAsking("apply")} disabled={problem !== null || !preview} className="max-sm:h-11">
                  Turn on for homes
                </Button>
              )}
            </div>
          ) : null}
        </div>
        <div role="status" aria-live="polite">
          {problem ? <p className="mt-3 text-sm font-medium text-destructive-foreground">{problem}</p> : done ? <p className="mt-3 text-sm text-success-foreground">{done}</p> : null}
        </div>
        <FormError message={asking === null ? error : null} />
      </Panel>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <Panel>
          <div className="grid gap-6">
            <Group title="Offers" lead="Payment, agreements, permissions and who qualifies are checked before every offer and again when someone accepts. Nothing here changes that.">
              <div className="grid gap-4 sm:grid-cols-2">
                {minutes("offerWindow", "Time to answer an offer", "Then the next cleaner is asked.", limit.offerWindowMinutes)}
                {minutes("backupWindow", "Time to answer a cover offer", "When a place lost its cleaner. From when the text went.", limit.backupOfferWindowMinutes)}
              </div>
            </Group>

            <Group title="Before the visit" lead="Each goes to one cleaner about their own visit. It stops when they answer, check in or come off the visit.">
              <div className="grid gap-5">
                <div className="grid gap-3">
                  <SwitchRow title="Ask if they're still coming" description="A text the day before. No answer is shown to you. It never takes anyone off a visit." checked={draft.reconfirmOn} onChange={(value) => set("reconfirmOn", value)} disabled={!edit} />
                  {draft.reconfirmOn ? (
                    <Field label="How long before">
                      <NumberField value={draft.reconfirmHours} onChange={(text) => set("reconfirmHours", text)} disabled={!edit} min={1} max={48} suffix="hours" className="w-32" />
                    </Field>
                  ) : null}
                </div>
                <div className="grid gap-3">
                  <SwitchRow title="Job reminder" description="Their job link: directions, the way in, and running late. A visit already reminded isn't reminded twice." checked={draft.reminderOn} onChange={(value) => set("reminderOn", value)} disabled={!edit} />
                  {draft.reminderOn ? minutes("reminderLead", "How long before", "", limit.reminderLeadMinutes) : null}
                </div>
                <div className="grid gap-3">
                  <SwitchRow title="Ask if they're on their way" description="They can say on my way, running late or can't make it. Skipped when they already have." checked={draft.departureOn} onChange={(value) => set("departureOn", value)} disabled={!edit} />
                  {draft.departureOn ? minutes("departureLead", "How long before", "", { min: 5, max: limit.departureLeadMinutes.max }) : null}
                </div>
                <div className="grid gap-3">
                  <SwitchRow title="Tell me if nobody has heard they left" description="Shown on Live Jobs. No second text, and not a no-show." checked={draft.flagOn} onChange={(value) => set("flagOn", value)} disabled={!edit} />
                  {draft.flagOn ? minutes("flagLead", "How long before", "", { min: 1, max: limit.departureFlagMinutes.max }) : null}
                </div>
              </div>
            </Group>

            <Group title="No check-in" lead="Counted from the arrival window, or from the latest time the cleaner gave when that is later.">
              <div className="grid gap-4 sm:grid-cols-3">
                {minutes("contactAfter", "Ask the cleaner", "After this long.", limit.contactAfterMinutes)}
                {minutes("alertAfter", "Tell me to call", "After this long.", limit.alertAfterMinutes)}
                {minutes("noShowAfter", "A no-show can be decided", "A person confirms it unless you allowed Dispatch to.", limit.noShowAfterMinutes)}
              </div>
            </Group>

            <Group title="Photos" lead="Nothing is required unless you choose it here. Required photos are checked before a cleaner can report the visit done.">
              <div className="grid gap-4 sm:grid-cols-2">
                {(["before", "after"] as const).map((kind) => (
                  <div key={kind} className="grid gap-3">
                    <Field label={kind === "before" ? "Before photos" : "After photos"} hint={kind === "before" ? "Asked ten minutes before the start, or at check-in." : "Asked ten minutes before each cleaner is due to finish."}>
                      <Select value={draft[`${kind}Photos`]} onValueChange={(value) => set(`${kind}Photos`, (value ?? "off") as Draft["beforePhotos"])} options={PHOTO_CHOICES} disabled={!edit} />
                    </Field>
                    {draft[`${kind}Photos`] === "require" ? (
                      <Field label="How many">
                        <NumberField value={draft[`${kind}Count`]} onChange={(text) => set(`${kind}Count`, text)} disabled={!edit} min={1} max={20} className="w-28" />
                      </Field>
                    ) : null}
                  </div>
                ))}
              </div>
              {draft.beforePhotos === "require" || draft.afterPhotos === "require" ? (
                <SegmentedControl
                  label="Who takes the required photos"
                  value={draft.photosEach ? "each" : "visit"}
                  options={[
                    { id: "visit", label: "The crew together" },
                    { id: "each", label: "Each cleaner" },
                  ]}
                  onChange={(value) => set("photosEach", value === "each")}
                  disabled={!edit}
                />
              ) : null}
            </Group>

            <Group title="Who is asked first" lead="Only among cleaners who all qualify. A customer's usual cleaner, a building's own crew and whoever cleaned for them before still come first.">
              <SegmentedControl
                label="Order"
                hideLabel
                value={draft.ranking}
                options={[
                  { id: "weighted", label: "By these weights" },
                  { id: "familiar", label: "Lighter day first" },
                ]}
                onChange={(value) => set("ranking", value)}
                disabled={!edit}
              />
              {draft.ranking === "weighted" ? (
                <>
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                    {(
                      [
                        ["proximity", "Close by", "From their other visits that day"],
                        ["rating", "Rating", "From customers"],
                        ["workload", "Lighter week", "Hours booked"],
                        ["reliability", "Reliability", "Half accepting, half on time"],
                      ] as const
                    ).map(([key, label, hint]) => (
                      <Field key={key} label={label} hint={hint}>
                        <NumberField value={draft.weights[key]} onChange={(text) => set("weights", { ...draft.weights, [key]: text })} disabled={!edit} min={0} max={100} className="w-24" />
                      </Field>
                    ))}
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">The four add up to 100. What isn&apos;t known about someone counts as the average of the others, never as zero. Undelivered offers and visits you cancelled never count.</p>
                </>
              ) : null}
            </Group>

            <Group title="Time between visits">
              <div className="grid gap-4 sm:grid-cols-2">{minutes("travelBuffer", "Kept free between two visits", "Not needed between two visits at one home.", limit.travelBufferMinutes)}</div>
              <SwitchRow title="Add the drive" description="Google's time when it's on file, or an estimate from the map. When an address isn't on the map, only the time above is kept." checked={draft.driveTime} onChange={(value) => set("driveTime", value)} disabled={!edit} />
            </Group>

            <Group title="What the texts say" lead={`Your company's name comes first and their own link comes last, always. STOP and HELP keep working. You can use ${Object.keys(view.texts.fields).map((field) => `{${field}}`).join(", ")}.`}>
              <div className="grid gap-4">
                {(
                  [
                    ["reconfirm", "Still coming?", draft.reconfirmOn],
                    ["reminder", "Job reminder", draft.reminderOn],
                    ["departure", "On your way?", draft.departureOn],
                    ["checkInNudge", "No check-in", true],
                  ] as const
                )
                  .filter(([, , shown]) => shown)
                  .map(([key, label]) => (
                    <div key={key} className="grid gap-1.5">
                      <Field label={label} hint={`Up to ${view.texts.max} characters. Empty uses Selestial's words.`}>
                        <TextArea value={draft.texts[key]} onChange={(event) => set("texts", { ...draft.texts, [key]: event.target.value })} placeholder={view.texts.standard[key]} rows={2} maxLength={view.texts.max} disabled={!edit} />
                      </Field>
                      {preview ? <p className="rounded-lg bg-muted px-2.5 py-2 text-xs leading-relaxed text-strong">{preview.texts.find((one) => one.key === key)?.body}</p> : null}
                    </div>
                  ))}
              </div>
            </Group>
            {edit ? (
              <div>
                <Button variant="ghost" size="sm" onClick={() => setDraft(draftOf(view.preset))}>
                  Start again from Selestial&apos;s preset
                </Button>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Only the Owner changes these.</p>
            )}
          </div>
        </Panel>

        <div id="homes-preview" className="min-w-0 scroll-mt-4 xl:sticky xl:top-4">
        <Panel title="What it would do">
          {!preview || !body ? (
            <Skeleton className="h-96" />
          ) : (
            <div className="grid gap-5">
              <p className="text-xs leading-relaxed text-muted-foreground">Examples with made-up names, a 10:00 AM visit and two cleaners. Nothing is sent.</p>
              <SegmentedControl
                label="Example"
                hideLabel
                value={example}
                options={[
                  { id: "plan", label: "On time" },
                  { id: "eta", label: "Running late" },
                  { id: "replaced", label: "Replaced" },
                ]}
                onChange={setExample}
                density="compact"
              />
              <div className="grid gap-1">
                <p className="text-sm font-medium text-strong">{body.title}</p>
                <Timeline entries={body.entries} timezone={timezone} day={exampleDay} />
              </div>
              <div className="grid gap-1 border-t border-border pt-4">
                <p className="text-sm font-medium text-strong">Texts to each cleaner</p>
                <p className="text-sm text-muted-foreground">
                  {plural(preview.counts.then.usual, "text")} for a visit that goes to plan, {preview.counts.then.most} at most. {on ? "" : `Today it's ${preview.counts.now.usual}, and ${preview.counts.now.most} at most.`}
                </p>
              </div>
              <div className="grid gap-2 border-t border-border pt-4">
                <p className="text-sm font-medium text-strong">Who else sends messages</p>
                {preview.conflicts.length === 0 ? <p className="text-sm text-muted-foreground">None of your published workflows message anyone about these visits. This playbook texts cleaners only: no customer is reminded from here.</p> : null}
                {preview.conflicts.some((row) => row.kind === "customer_reminder") ? null : (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    To remind customers too, publish “Remind a customer of a visit” in{" "}
                    <Link href="/app/workflows" className="font-medium text-brand-300 underline-offset-4 hover:underline">
                      Workflows
                    </Link>
                    .
                  </p>
                )}
                {preview.conflicts.map((row) => (
                  <p key={`${row.kind}-${row.name}`} className="text-sm leading-relaxed text-muted-foreground">
                    <span className="font-medium text-strong">{row.name}.</span> {row.words}
                  </p>
                ))}
              </div>
              <div className="grid gap-2 border-t border-border pt-4">
                <p className="text-sm font-medium text-strong">Who could be asked</p>
                <Travel travel={preview.travel} on={on} timezone={timezone} buffer={minutesWords(Number(draft.travelBuffer) || 0)} drive={draft.driveTime} />
              </div>
            </div>
          )}
        </Panel>
        </div>
      </div>
      <ConfirmDialog open={asking !== null} options={confirm} busy={busy} error={error} onCancel={() => setAsking(null)} onConfirm={() => void (asking === "off" ? run(async () => { await turnOff({ companyId, expectedRevision: view.applied!.revision }); setAsking(null); }) : save())} />
    </div>
  );
}

function Travel({ travel, on, timezone, buffer, drive }: { travel: Preview["travel"]; on: boolean; timezone: string; buffer: string; drive: boolean }) {
  return (
    <div className="grid gap-2 text-sm leading-relaxed text-muted-foreground">
      <p>
        {travel.visitsAtHomes === 0
          ? "No visits at homes are booked in the next two weeks, so there is nothing to check yet."
          : travel.cleanersAffected === 0
            ? `Keeping ${buffer}${drive ? " and the drive" : ""} between visits leaves out nobody ${on ? "more than now" : "who could be asked today"}, across ${plural(travel.visitsAtHomes, "visit")} at homes in the next two weeks.`
            : `Keeping ${buffer}${drive ? " and the drive" : ""} between visits would leave ${plural(travel.cleanersAffected, "cleaner")} out of ${plural(travel.visitsAffected, "visit")} they could be asked about now, in the next two weeks. Visits already accepted stay as they are.`}
      </p>
      {travel.visits.length ? (
        <ul className="grid gap-1.5">
          {travel.visits.slice(0, 5).map((visit) => (
            <li key={visit.jobId} className="rounded-lg bg-muted px-2.5 py-2 text-xs">
              <span className="font-medium text-strong tabular-nums">
                {dayName(visit.startsAt, timezone)}, {clock(visit.startsAt, timezone)}
              </span>
              {visit.cleaners.map((cleaner) => (
                <span key={cleaner.name} className="block">
                  {cleaner.name} {cleaner.reason}
                </span>
              ))}
            </li>
          ))}
        </ul>
      ) : null}
      {drive && travel.unmapped ? <p>{travel.unmapped === 1 ? "1 home isn't" : `${travel.unmapped} homes aren't`} on the map, so the drive there can&apos;t be counted.</p> : null}
      {travel.truncated ? <p>More than 200 visits fall in those two weeks, so this count is not complete.</p> : null}
    </div>
  );
}
