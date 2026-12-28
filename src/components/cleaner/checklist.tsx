"use client";

/**
 * The visit's checklist, area by area, as it was copied for this visit. Every task is done, skipped with a reason, or
 * left. Each change carries the answer this screen showed, so a teammate's newer one is reported, never replaced.
 *
 * A task is known by its own record. Its place in the list is only a name for tests.
 */
import { useRef, useState } from "react";

import { AreaHeader, ProgressSummary, ScopeNote, StateMark } from "@/components/checklists/areas";
import { CameraIcon } from "@/components/icons";
import { useStill } from "@/components/still";
import { type AreaOutcome, groupAreas, OUTCOME_WORDS, reviewedWords, totalsOf, type Totals } from "@/lib/app/areas";
import { cn } from "@/lib/utils";

import type { Id } from "../../../convex/_generated/dataModel";
import { useAct } from "./act";
import { PhotoPicker } from "./photos";
import { Action, Card, Problem, TextBox, useDraft } from "./shell";
import { useVisitActions } from "./visit-actions";
import type { Detail } from "./visit-types";

type Item = Detail["checklist"][number];
type IssuedArea = Detail["areas"][number];

/** How far the visit is, kept in view under the header while the cleaner works down the list. */
export function ProgressStrip({ totals, service }: { totals: Totals; service: string }) {
  return (
    <div className="sticky top-0 z-20 rounded-b-3xl border border-t-0 border-border bg-card px-4 py-3 shadow-[0_10px_18px_-14px_rgb(43_24_102/.45)]" data-testid="checklist-progress">
      <p className="mb-1 truncate text-sm font-semibold text-strong">{service}</p>
      <ProgressSummary totals={totals} />
    </div>
  );
}

const quiet = "min-h-11 rounded-xl border border-border bg-background px-4 text-sm font-medium active:bg-muted disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";
const solid = "min-h-11 rounded-xl bg-brand-500 px-5 text-sm font-semibold text-white active:bg-brand-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";

/** Why a task is skipped. What was typed stays on this phone until it is saved. */
function SkipForm({ item, busy, onSave, onCancel }: { item: Item; busy: boolean; onSave: (reason: string) => Promise<boolean>; onCancel: () => void }) {
  const actions = useVisitActions();
  const [reason, setReason, clear] = useDraft(`skip.${actions.draftKey}.${item.id}`);
  return (
    <div className="grid gap-2 rounded-xl bg-muted/60 p-3">
      <TextBox label={`Why is “${item.label}” skipped, or why doesn’t it apply?`} value={reason} onChange={setReason} testId="skip-reason" maxLength={300} autoFocus />
      <div className="flex gap-2">
        <Action
          kind="secondary"
          onPress={() => {
            clear();
            onCancel();
          }}
        >
          Cancel
        </Action>
        <Action busy={busy} disabled={reason.trim().length < 3} testId="confirm-skip" onPress={() => void onSave(reason).then((ok) => ok && clear())}>
          Save
        </Action>
      </div>
    </div>
  );
}

function TaskRow({ item, index, photos, locked, clock, busy, disabled, problem, skipping, setSkipping, change }: { item: Item; index: number; photos: Detail["photos"]["item"]; locked: boolean; clock: (at: number) => string; busy: boolean; disabled: boolean; problem: string | null; skipping: boolean; setSkipping: (on: boolean) => void; change: (state: Item["state"], skipReason?: string) => Promise<boolean> }) {
  const needsPhoto = item.requiresPhoto && photos.length === 0;
  const who = item.by ? `${item.by}${item.at ? `, ${clock(item.at)}` : ""}` : null;
  return (
    <div className={cn("grid gap-2.5 px-4 py-3.5", item.state === "done" && "bg-success/[0.05]", item.state === "skipped" && "bg-warning/[0.06]")}>
      <div className="flex items-start gap-3">
        <StateMark state={item.state} />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <p className="text-[0.95rem] leading-snug font-medium break-words text-strong">{item.label}</p>
          {item.instruction ? <p className="text-sm break-words whitespace-pre-line text-muted-foreground">{item.instruction}</p> : null}
          {item.state === "done" ? <p className="text-xs text-success-foreground">Done{who ? ` by ${who}` : ""}</p> : null}
          {item.state === "skipped" ? (
            <p className="text-xs break-words text-warning-foreground">
              Skipped{who ? ` by ${who}` : ""}: {item.skipReason}
            </p>
          ) : null}
          {item.state === "pending" && item.requiresPhoto ? (
            <p id={`needs-${item.id}`} className="flex items-center gap-1 text-xs text-muted-foreground">
              <CameraIcon aria-hidden className="size-3.5" />
              {needsPhoto ? "Needs a photo before it can be done" : "Photo received"}
            </p>
          ) : null}
          {item.state === "done" && needsPhoto && !locked ? <p className="text-xs font-medium text-destructive-foreground">Its photo is missing. Add one to finish.</p> : null}
        </div>
        {item.state !== "pending" && !locked ? (
          <button type="button" className={cn(quiet, "shrink-0")} disabled={disabled} onClick={() => void change("pending")} data-testid={`undo-${index}`}>
            {busy ? "Saving…" : "Undo"}
            <span className="sr-only">: {item.label}</span>
          </button>
        ) : null}
      </div>
      {item.requiresPhoto && (photos.length > 0 || !locked) ? (
        <div className="grid gap-2 ps-9">
          <PhotoPicker kind="item" itemId={item.id} photos={photos} locked={locked} of={item.label} add={photos.length ? "Add another photo" : "Add photo"} />
        </div>
      ) : null}
      {item.state === "pending" && !locked && !skipping ? (
        <div className="flex flex-wrap gap-2 ps-9">
          <button type="button" className={solid} disabled={disabled || needsPhoto} aria-describedby={needsPhoto ? `needs-${item.id}` : undefined} onClick={() => void change("done")} data-testid={`done-${index}`}>
            {busy ? "Saving…" : "Done"}
            <span className="sr-only">: {item.label}</span>
          </button>
          <button type="button" className={quiet} disabled={disabled} onClick={() => setSkipping(true)} data-testid={`skip-${index}`}>
            Skip with reason
            <span className="sr-only">: {item.label}</span>
          </button>
        </div>
      ) : null}
      {skipping ? <SkipForm item={item} busy={busy} onCancel={() => setSkipping(false)} onSave={(reason) => change("skipped", reason)} /> : null}
      {problem ? (
        <div className="ps-9">
          <Problem message={problem} />
        </div>
      ) : null}
    </div>
  );
}

/** One area's own before or after photos. What an area needs is only ever met by a photo of that area. */
function AreaPicker({ detail, area, kind, locked }: { detail: Detail; area: IssuedArea; kind: "before" | "after"; locked: boolean }) {
  const photos = detail.photos[kind].filter((entry) => entry.areaKey === area.key);
  return (
    <div className="grid content-start gap-2" role="group" aria-label={`${kind === "before" ? "Before" : "After"} photos of ${area.name}`}>
      <p className="text-sm font-medium">
        {kind === "before" ? "Before" : "After"} <span className="font-normal text-muted-foreground">· {photos.length ? `${photos.length} received` : "none yet"}</span>
      </p>
      <PhotoPicker kind={kind} areaKey={area.key} photos={photos} locked={locked} of={area.name} add={photos.length ? "Add another" : `Add ${kind}`} testId={`${kind}-${area.key}`} />
    </div>
  );
}

/** What this area still needs beyond its tasks: its photos, and the crew lead's word on how it was left. */
function AreaRules({ detail, area, locked, kinds }: { detail: Detail; area: IssuedArea; locked: boolean; kinds: readonly ("before" | "after")[] }) {
  const counts = `${area.before} before, ${area.after} after`;
  return (
    <div className="grid gap-3 border-t border-border bg-muted/40 px-4 py-4">
      <p className="text-sm font-semibold">{area.confirm ? "Photos and confirmation for this area" : "This area needs a before and an after photo"}</p>
      {kinds.length ? (
        <div className="grid gap-4">
          {kinds.map((kind) => (
            <AreaPicker key={kind} detail={detail} area={area} kind={kind} locked={locked} />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid={`area-elsewhere-${area.key}`}>
          {counts} received. Add this area&apos;s photos from your job link, or from the photo link we text you.
        </p>
      )}
      {area.confirm ? <AreaConfirm detail={detail} area={area} locked={locked} /> : null}
    </div>
  );
}

function AreaConfirm({ detail, area, locked }: { detail: Detail; area: IssuedArea; locked: boolean }) {
  const actions = useVisitActions();
  const { busy, problem, act } = useAct();
  const [choice, setChoice] = useState<{ status: AreaOutcome; revision: number } | null>(null);
  const [note, setNote, clearNote] = useDraft(`area.${actions.draftKey}.${area.key}`);
  // A choice made over an older answer is dropped when a newer one arrives.
  const chosen = choice && choice.revision === area.revision && !locked ? choice.status : null;
  const outcome = area.outcome;
  const save = (status: AreaOutcome) =>
    act("area", async () => {
      await actions.confirmArea({ areaKey: area.key, status, revision: area.revision, ...(status === "complete" ? {} : { note }) });
      setChoice(null);
      clearNote();
    });
  return (
    <div className="grid gap-2" data-testid={`confirm-${area.key}`}>
      <p className="text-sm">
        <span className="font-medium">{outcome ? OUTCOME_WORDS[outcome.status] : "Not confirmed yet"}</span>
        {outcome ? <span className="text-muted-foreground">{` · ${outcome.by}${outcome.note ? `: ${outcome.note}` : ""}`}</span> : null}
      </p>
      {locked ? null : detail.confirmsAreas ? (
        <>
          <div role="group" aria-label={`How was ${area.name} left?`} className="grid grid-cols-3 gap-2">
            {(["complete", "partial", "not_done"] as const).map((status) => {
              const on = (chosen ?? outcome?.status) === status;
              return (
                <button
                  key={status}
                  type="button"
                  aria-pressed={on}
                  disabled={busy !== null}
                  onClick={() => (status === "complete" ? void save("complete") : setChoice({ status, revision: area.revision }))}
                  data-testid={`${status}-${area.key}`}
                  className={cn("min-h-11 rounded-xl border px-1 text-sm font-semibold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500", on ? (status === "complete" ? "border-success bg-success/15 text-success-foreground" : "border-warning bg-warning/15 text-warning-foreground") : "border-border bg-background")}
                >
                  {OUTCOME_WORDS[status]}
                </button>
              );
            })}
          </div>
          {chosen && chosen !== "complete" ? (
            <div className="grid gap-2">
              <TextBox label={`What was left in ${area.name}?`} value={note} onChange={setNote} testId={`area-note-${area.key}`} maxLength={500} />
              <div className="flex gap-2">
                <Action kind="secondary" onPress={() => setChoice(null)}>
                  Cancel
                </Action>
                <Action busy={busy !== null} disabled={note.trim().length < 3} onPress={() => void save(chosen)} testId={`save-area-${area.key}`}>
                  Save
                </Action>
              </div>
            </div>
          ) : null}
          <Problem message={problem} />
        </>
      ) : (
        <p className="text-xs text-muted-foreground">The crew lead{detail.leadName ? `, ${detail.leadName},` : ""} confirms this area.</p>
      )}
    </div>
  );
}

/** One kind of photo for every area that asks for its own, on the page a photo link opens. */
export function AreaPhotos({ detail, kind, locked }: { detail: Detail; kind: "before" | "after" | "both"; locked: boolean }) {
  const kinds: readonly ("before" | "after")[] = kind === "both" ? ["before", "after"] : [kind];
  return (
    <>
      {(detail.areas ?? []).map((area) => (
        <section key={area.key} aria-label={area.name} className="overflow-hidden rounded-2xl border border-border bg-card shadow-(--elevation-xs)">
          <AreaHeader name={area.name} over="Photos of this area" count={kinds.reduce((sum, k) => sum + area[k], 0)} countLabel={`${kinds.reduce((sum, k) => sum + area[k], 0)} received`} heading="h2" />
          <div className="grid gap-4 p-4">
            {kinds.map((k) => (
              <AreaPicker key={k} detail={detail} area={area} kind={k} locked={locked} />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

/** `areaKinds`: the area photos this way in may add. None on the checklist link, which says where they are added. */
export function Checklist({ detail, locked, areaKinds }: { detail: Detail; locked: boolean; areaKinds: readonly ("before" | "after")[] }) {
  const actions = useVisitActions();
  const { busy, problem, act, setProblem } = useAct();
  const [skipping, setSkipping] = useState<{ id: string; revision: number } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const rows = useRef(new Map<string, HTMLLIElement>());
  // Inside a still nothing joins the page's outline, and no id is repeated.
  const still = useStill();
  const Section = still ? "div" : "section";
  const heading = still ? "p" : "h2";

  if (detail.checklist.length === 0) {
    return (
      <Card title="Checklist">
        <p className="text-sm text-muted-foreground">No checklist was set for this job. Work from the scope{areaKinds.length ? " above" : " on your job page"}.</p>
      </Card>
    );
  }

  const clock = (at: number) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", ...(detail.timezone ? { timeZone: detail.timezone } : {}) }).format(new Date(at));
  const issued = new Map((detail.areas ?? []).map((area) => [area.key, area]));
  const areas = groupAreas(detail.checklist);

  const change = async (item: Item, state: Item["state"], skipReason?: string) => {
    setFailed(null);
    const ok = await act(item.id, () => actions.setItem({ itemId: item.id as Id<"checklistItems">, state, expected: item.state, revision: item.revision, ...(skipReason !== undefined ? { skipReason } : {}) }));
    if (!ok) setFailed(item.id);
    if (ok || state !== "skipped") setSkipping(null);
    // The button that was pressed may be gone: the row itself takes the focus, wherever the answer landed.
    window.requestAnimationFrame(() => rows.current.get(item.id)?.focus({ preventScroll: false }));
    return ok;
  };

  // The open skip is for the answer that was on screen. When the task changed or the visit closed, it closes too.
  const open = skipping ? (detail.checklist.find((item) => item.id === skipping.id) ?? null) : null;
  const live = open && !locked && open.state === "pending" && open.revision === skipping!.revision ? open.id : null;

  return (
    <div className="grid gap-4" data-testid="checklist">
      {detail.extras?.length ? <ScopeNote tone="added" title="Added to this visit" items={detail.extras} heading={heading} /> : null}
      {areas.map((area, at) => {
        const items = area.rows.map(({ row }) => row);
        const totals = totalsOf(items);
        const rule = area.id ? issued.get(area.id) : undefined;
        const headingId = still ? undefined : `area-${at + 1}`;
        return (
          <Section key={area.key} aria-labelledby={headingId} className="overflow-hidden rounded-2xl border border-border bg-card shadow-(--elevation-xs)" data-testid="area">
            <AreaHeader id={headingId} name={area.name} over={totals.left === 0 ? "All reviewed" : `${totals.left} left`} count={`${totals.reviewed} of ${totals.total}`} countLabel={reviewedWords(totals)} heading={heading} />
            <ul className="divide-y divide-border">
              {area.rows.map(({ row: item, index }) => (
                <li
                  key={item.id}
                  ref={(node) => {
                    if (node) rows.current.set(item.id, node);
                    else rows.current.delete(item.id);
                  }}
                  tabIndex={-1}
                  className="scroll-mt-28 scroll-mb-6 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500"
                  data-testid={`item-${index}`}
                  data-item={item.id}
                >
                  <TaskRow
                    item={item}
                    index={index}
                    photos={detail.photos.item.filter((entry) => entry.itemId === item.id)}
                    locked={locked}
                    clock={clock}
                    busy={busy === item.id}
                    disabled={busy !== null}
                    problem={failed === item.id ? problem : null}
                    skipping={live === item.id || (busy === item.id && skipping?.id === item.id)}
                    setSkipping={(on) => {
                      setProblem(null);
                      setFailed(null);
                                        setSkipping(on ? { id: item.id, revision: item.revision } : null);
                    }}
                    change={(state, reason) => change(item, state, reason)}
                  />
                  {skipping?.id === item.id && live !== item.id && busy === null && !locked && failed !== item.id && item.state !== "pending" ? (
                    <div className="px-4 pb-3.5">
                      <p role="status" className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
                        {item.by ?? "Someone"} answered this while you were writing, so your skip wasn&apos;t saved.
                      </p>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
            {rule ? <AreaRules detail={detail} area={rule} locked={locked} kinds={areaKinds} /> : null}
          </Section>
        );
      })}
      {/* An area left with no tasks of its own still asks for what the visit was issued with. */}
      {(detail.areas ?? [])
        .filter((rule) => !areas.some((area) => area.id === rule.key))
        .map((rule) => (
          <section key={rule.key} aria-label={rule.name} className="overflow-hidden rounded-2xl border border-border bg-card shadow-(--elevation-xs)">
            <AreaHeader name={rule.name} count="0" countLabel="No tasks" heading="h2" />
            <AreaRules detail={detail} area={rule} locked={locked} kinds={areaKinds} />
          </section>
        ))}
    </div>
  );
}
