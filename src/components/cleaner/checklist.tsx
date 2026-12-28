"use client";

/**
 * The visit's checklist, area by area, as it was copied for this visit. Every task is done, skipped with a reason, or
 * left. Each change carries the answer this screen showed, so a teammate's newer one is reported, never replaced.
 *
 * A task is known by its own record. Its place in the list is only a name for tests.
 */
import { useEffect, useRef, useState } from "react";

import { AreaHeader, ProgressSummary, StateMark } from "@/components/checklists/areas";
import { CameraIcon } from "@/components/icons";
import { useStill } from "@/components/still";
import { type AreaOutcome, groupAreas, OUTCOME_WORDS, repeatedNames, reviewedWords, totalsOf, type Totals } from "@/lib/app/areas";
import { cn } from "@/lib/utils";

import type { Id } from "../../../convex/_generated/dataModel";
import { useAct } from "./act";
import { PhotoPicker } from "./photos";
import { Action, Card, Problem, TextBox, useDraft } from "./shell";
import { useVisitActions } from "./visit-actions";
import type { Detail } from "./visit-types";

type Item = Detail["checklist"][number];
type IssuedArea = Detail["areas"][number];

/**
 * How far the visit is: the foot of the visit's card, which stays at the top of the screen as the cleaner works down the
 * list. Once the card has scrolled away it also says which visit this is.
 */
export function ProgressStrip({ totals, service }: { totals: Totals; service: string }) {
  const mark = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!mark.current || typeof IntersectionObserver === "undefined") return;
    const seen = new IntersectionObserver(([entry]) => setStuck(!entry.isIntersecting && entry.boundingClientRect.top < 0));
    seen.observe(mark.current);
    return () => seen.disconnect();
  }, []);
  return (
    <>
      <div ref={mark} aria-hidden className="-mb-4 h-px" />
      <div className="sticky top-0 z-20 rounded-b-2xl border border-t-0 border-brand-500/25 bg-card px-5 pt-1 pb-4 shadow-[0_10px_18px_-14px_rgb(43_24_102/.45)]" data-testid="checklist-progress">
        {stuck ? <p className="mt-1.5 truncate text-xs font-semibold text-brand-300">{service}</p> : null}
        <ProgressSummary totals={totals} />
      </div>
    </>
  );
}

const ring = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";
/** Small words with a thumb's room around them: the row stays compact and the target doesn't. */
const wordButton = cn("-my-2 inline-flex min-h-11 items-center text-xs font-semibold text-muted-foreground underline underline-offset-2 disabled:opacity-50", ring);

/** Why a task is skipped. What was typed stays on this phone until it is saved. */
function SkipForm({ item, busy, onSave, onCancel }: { item: Item; busy: boolean; onSave: (reason: string) => Promise<boolean>; onCancel: () => void }) {
  const actions = useVisitActions();
  const [reason, setReason, clear] = useDraft(`skip.${actions.draftKey}.${item.id}`);
  return (
    <div className="grid gap-2">
      <TextBox label={`Why is “${item.label}” skipped?`} hideLabel value={reason} onChange={setReason} placeholder="Why? For example: “shower door removed” or “customer asked us not to touch”" testId="skip-reason" maxLength={300} rows={2} autoFocus />
      <div className="flex gap-2">
        <button type="button" className={cn("min-h-11 rounded-xl bg-brand-500 px-4 text-sm font-semibold text-white active:bg-brand-600 disabled:opacity-50", ring)} disabled={busy || reason.trim().length < 3} data-testid="confirm-skip" onClick={() => void onSave(reason).then((ok) => ok && clear())}>
          {busy ? "Saving…" : "Save skip"}
        </button>
        <button
          type="button"
          className={cn("min-h-11 rounded-xl px-4 text-sm font-semibold active:bg-muted", ring)}
          onClick={() => {
            clear();
            onCancel();
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function TaskRow({ item, index, photos, locked, clock, busy, disabled, problem, skipping, setSkipping, change }: { item: Item; index: number; photos: Detail["photos"]["item"]; locked: boolean; clock: (at: number) => string; busy: boolean; disabled: boolean; problem: string | null; skipping: boolean; setSkipping: (on: boolean) => void; change: (state: Item["state"], skipReason?: string) => Promise<boolean> }) {
  const needsPhoto = item.requiresPhoto && photos.length === 0;
  const pending = item.state === "pending";
  const who = item.by ? `by ${item.by}${item.at ? `, ${clock(item.at)}` : ""}` : null;
  const named = <span className="sr-only">: {item.label}</span>;
  return (
    <div className={cn("grid gap-2 px-5 py-3", item.state === "done" && "bg-success/[0.06]", item.state === "skipped" && "bg-warning/[0.07]")}>
      <div className="flex items-start gap-1">
        {locked ? (
          <span className="grid size-6 shrink-0 place-items-center">
            <StateMark state={item.state} />
          </span>
        ) : (
          // The box is the task's own button. Its target is 44px round a 24px box.
          <button type="button" className={cn("-m-2.5 grid size-11 shrink-0 place-items-center rounded-xl disabled:opacity-60", ring)} disabled={disabled || (pending && needsPhoto)} aria-describedby={pending && needsPhoto ? `needs-${item.id}` : undefined} onClick={() => void change(pending ? "done" : "pending")} data-testid={pending ? `done-${index}` : `box-${index}`}>
            <span className={busy ? "motion-safe:animate-pulse" : undefined}>
              <StateMark state={item.state} />
            </span>
            <span className="sr-only">
              . {pending ? "Mark done" : "Undo"}
            </span>
            {named}
          </button>
        )}
        <div className="grid min-w-0 flex-1 gap-0.5 ps-2.5">
          <p className={cn("text-[0.95rem] leading-6 break-words", item.state === "done" ? "text-muted-foreground line-through decoration-1" : "text-strong")}>{item.label}</p>
          {item.instruction ? <p className="text-sm break-words whitespace-pre-line text-muted-foreground">{item.instruction}</p> : null}
          {item.state === "skipped" ? <p className="text-xs break-words text-warning-foreground">Skipped: {item.skipReason}</p> : null}
          {pending && item.requiresPhoto ? (
            <p id={`needs-${item.id}`} className="flex items-center gap-1 text-xs text-muted-foreground">
              <CameraIcon aria-hidden className="size-3.5" />
              {needsPhoto ? "Needs a photo before it can be done" : "Photo received"}
            </p>
          ) : null}
          {item.state === "done" && needsPhoto && !locked ? <p className="text-xs font-medium text-destructive-foreground">Its photo is missing. Add one to finish.</p> : null}
          <p className="flex min-h-5 flex-wrap items-center gap-x-2.5 text-xs text-muted-foreground">
            <span className={item.state === "done" ? "text-success-foreground" : undefined}>{pending ? "Not done yet" : item.state === "done" ? `Done${who ? ` ${who}` : ""}` : who}</span>
            {locked || skipping ? null : pending ? (
              <button type="button" className={wordButton} disabled={disabled} onClick={() => setSkipping(true)} data-testid={`skip-${index}`}>
                Skip with reason
                {named}
              </button>
            ) : (
              <button type="button" className={wordButton} disabled={disabled} onClick={() => void change("pending")} data-testid={`undo-${index}`}>
                {busy ? "Saving…" : "Undo"}
                {named}
              </button>
            )}
          </p>
        </div>
      </div>
      {item.requiresPhoto && (photos.length > 0 || !locked) ? (
        <div className="grid gap-2 ps-9">
          <PhotoPicker kind="item" itemId={item.id} photos={photos} locked={locked} of={item.label} add={photos.length ? "Add another photo" : "Add photo"} />
        </div>
      ) : null}
      {skipping ? <SkipForm item={item} busy={busy} onCancel={() => setSkipping(false)} onSave={(reason) => change("skipped", reason)} /> : null}
      {problem ? <Problem message={problem} /> : null}
    </div>
  );
}

/** One area's own before or after photos. What an area needs is only ever met by a photo of that area. */
function AreaPicker({ detail, area, kind, locked }: { detail: Detail; area: IssuedArea; kind: "before" | "after"; locked: boolean }) {
  const photos = detail.photos[kind].filter((entry) => entry.areaKey === area.key);
  return (
    <div className="grid content-start gap-2" role="group" aria-label={`${kind === "before" ? "Before" : "After"} photos of ${area.name}`}>
      <PhotoPicker kind={kind} areaKey={area.key} photos={photos} locked={locked} of={area.name} tile add={`${kind === "before" ? "Before" : "After"} (${photos.length})`} testId={`${kind}-${area.key}`} />
      <p className="text-center text-xs text-muted-foreground">{photos.length ? `${photos.length} received` : "none yet"}</p>
    </div>
  );
}

/** What this area still needs beyond its tasks: its photos, and the crew lead's word on how it was left. */
function AreaRules({ detail, area, locked, kinds }: { detail: Detail; area: IssuedArea; locked: boolean; kinds: readonly ("before" | "after")[] }) {
  const counts = `${area.before} before, ${area.after} after`;
  return (
    <div className="grid gap-3 border-t border-border bg-muted/40 px-5 py-4">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-strong">
        <CameraIcon aria-hidden className="size-4 text-brand-300" />
        Before and after photos of {area.name}
      </p>
      {kinds.length ? (
        <div className={cn("grid gap-2", kinds.length > 1 && "grid-cols-2")}>
          {kinds.map((kind) => (
            <AreaPicker key={kind} detail={detail} area={area} kind={kind} locked={locked} />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid={`area-elsewhere-${area.key}`}>
          {counts} received. Add this area&apos;s photos from your job link.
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
          <div className={cn("grid gap-2 p-4", kinds.length > 1 && "grid-cols-2")}>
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
  const repeated = repeatedNames(areas);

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
      {areas.map((area, at) => {
        const items = area.rows.map(({ row }) => row);
        const totals = totalsOf(items);
        const rule = area.id ? issued.get(area.id) : undefined;
        const headingId = still ? undefined : `area-${at + 1}`;
        return (
          <Section key={area.key} aria-labelledby={headingId} className="overflow-hidden rounded-2xl border border-border bg-card shadow-(--elevation-xs)" data-testid="area">
            <AreaHeader id={headingId} name={repeated.get(area.key) ?? area.name} count={`${totals.reviewed} of ${totals.total}`} countLabel={reviewedWords(totals)} settled={totals.left === 0 ? (totals.skipped ? "All reviewed" : "Tasks done") : undefined} heading={heading} className="px-5" />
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
                    <div className="px-5 pb-3.5">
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
