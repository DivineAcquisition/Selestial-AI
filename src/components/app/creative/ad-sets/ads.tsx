"use client";

/** The ads side by side: what each says, what it still needs, its files, and the yes to it. */
import { useMutation } from "convex/react";
import { useMemo, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { useDockLift } from "@/components/app/layout";
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, Copy, Lock, PenLine, RefreshCw, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { SegmentedControl, Select } from "@/components/ui/selection";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import { SIZE_SPECS, SIZES, STYLE_SPECS, SUBSTITUTE, treatmentOf, type Size } from "../../../../../convex/lib/marketing/creative/catalog";
import { BriefCard } from "./brief";
import { Editor, LiveAd } from "./editor";
import { jobKey, useJobs, useMaker } from "./maker";
import { clock, Misfit } from "./preview";
import { card, focusRing, type Changing, type CreativeSet, type SetItem } from "./shared";

const STAGE_WORDS = { script: "Script", storyboard: "Storyboard", preview: "Playable preview", final: "Finished file" } as const;
const TONE: Record<SetItem["standing"], string> = { ready: "bg-success/14 text-success-foreground", export_only: "bg-info/12 text-info-foreground", needs_approval: "bg-brand-soft text-brand-300", needs_footage: "bg-warning/15 text-warning-foreground", needs_work: "bg-warning/15 text-warning-foreground", not_made: "bg-muted text-muted-foreground" };
export function Standing({ item }: { item: Pick<SetItem, "standing" | "standingWords"> }) {
  return (
    <span data-standing={item.standing} className={cn("inline-flex min-h-7 shrink-0 items-center rounded-full px-2.5 text-xs font-semibold", TONE[item.standing])}>
      {item.standingWords}
    </span>
  );
}
/** Everything an ad still has to have made, if it may be made at all. */
export const outstanding = (item: SetItem) => (item.missing === "none" && !item.problems.length ? item.files.filter((f) => f.state !== "ready") : []);

function Files({ item, set, onError }: { item: SetItem; set: CreativeSet; onError: (words: string) => void }) {
  const jobs = useJobs();
  const maker = useMaker();
  if (!item.revisionId || item.missing !== "none") return null;
  return (
    <ul className="grid gap-1.5" aria-label="Files">
      {item.files.map((f) => {
        const job = jobs.get(jobKey(item.revisionId!, f.size));
        const again = (takeOver?: boolean) => maker.make(set, [{ item, size: f.size, ...(takeOver ? { takeOver } : {}) }], onError);
        const elsewhere = f.state === "rendering" && !job;
        return (
          <li key={f.size} data-file={f.size} data-state={job ? "making" : f.state} className="grid gap-1 text-sm">
            <span className="flex min-h-9 items-center gap-2">
              <span className="font-medium text-strong">{f.label}</span>
              <span role="status" className="min-w-0 flex-1 truncate text-muted-foreground">
                {job ? (job.state === "waiting" ? "Next in line" : job.state === "saving" ? "Saving" : `Making, ${Math.round(job.share * 100)}%`) : f.state === "ready" ? `Made${f.seconds ? `, ${clock(f.seconds)}` : ""}${f.sound === false ? ", silent" : ""}` : f.state === "failed" ? "Couldn't be made" : f.state === "cancelled" ? "Stopped" : elsewhere ? "Being made in another tab, or stopped when this one closed" : "Not made yet"}
              </span>
              {job ? (
                <Button size="sm" variant="ghost" className="max-sm:h-11" onClick={() => maker.stop(item, f.size)}>
                  Stop
                </Button>
              ) : set.can.edit && !item.problems.length && (f.state === "failed" || f.state === "cancelled" || elsewhere) ? (
                <Button size="sm" variant="outline" className="max-sm:h-11" onClick={() => again(elsewhere)}>
                  <RefreshCw className="size-3.5" aria-hidden /> {f.state === "failed" ? "Retry" : "Make it here"}
                </Button>
              ) : null}
            </span>
            {job?.state === "making" ? (
              <span className="block h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.round(job.share * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`Making the ${f.label.toLowerCase()} size`}>
                <span className="block h-full rounded-full bg-brand-500" style={{ width: `${Math.max(4, job.share * 100)}%` }} />
              </span>
            ) : null}
            {!job && f.problem ? <span className="text-strong">{f.problem}</span> : null}
            {!job && f.note ? <span className="text-muted-foreground">{f.note}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}

/** The made file itself, once there is one: what would be downloaded, not a drawing of it. */
function MadeFile({ item, size }: { item: SetItem; size: Size }) {
  const file = item.files.find((f) => f.size === size && f.state === "ready") ?? item.files.find((f) => f.state === "ready");
  if (!file?.urls[0]) return null;
  if (item.output === "video") return <video key={file.urls[0]} src={file.urls[0]} poster={file.poster ?? undefined} controls playsInline preload="metadata" className="block w-full bg-black" style={{ aspectRatio: `${file.width}/${file.height}` }} aria-label={`${item.styleName}, finished ${file.label.toLowerCase()} file`} />;
  return (
    <div className={cn("flex snap-x snap-mandatory overflow-x-auto", focusRing)} {...(file.urls.length > 1 ? { tabIndex: 0, role: "group", "aria-label": "Finished cards, in order" } : {})}>
      {file.urls.map((url, i) =>
        url ? (
          // eslint-disable-next-line @next/next/no-img-element -- the finished file, at its own size
          <img key={url} src={url} alt={`${item.styleName}, finished ${file.label.toLowerCase()} file${file.urls.length > 1 ? `, card ${i + 1} of ${file.urls.length}` : ""}`} className="block w-full shrink-0 snap-start" style={{ aspectRatio: `${file.width}/${file.height}` }} />
        ) : null,
      )}
    </div>
  );
}

function AdCard({ set, item, index, size, changing, onEdit, onError }: { set: CreativeSet; item: SetItem; index: number; size: Size; changing: Changing; onEdit: () => void; onError: (words: string) => void }) {
  const { companyId } = useCompany();
  const approve = useMutation(api.marketingCreativeSets.approve);
  const withdraw = useMutation(api.marketingCreativeSets.withdraw);
  const { busy, error, run } = useRun();
  const [over, setOver] = useState<string[]>([]);
  const [swapping, setSwapping] = useState(false);
  const can = set.can.edit;
  const mine = item.files.some((f) => f.size === size) ? size : (item.files[0]?.size ?? "4x5");
  const final = item.stage === "final";
  const swap = item.missing !== "none" ? SUBSTITUTE[item.missing] : undefined;
  const ways = STYLE_SPECS[item.style].treatments;
  const content = item.content;
  if (!content) return null;
  return (
    <li data-ad={index + 1} data-style={item.style} className={cn("flex min-w-0 flex-col overflow-hidden rounded-[1.75rem] border bg-card shadow-(--elevation-xs)", item.approved ? "border-success/60" : "border-border")}>
      <div className={cn("mx-auto w-full overflow-hidden", mine === "9x16" && "max-w-[19rem]")}>
        {final ? <MadeFile item={item} size={mine} /> : <LiveAd set={set} item={item} content={content} size={mine} onFit={setOver} label={`Ad ${index + 1}, ${item.styleName}`} />}
      </div>
      <div className="flex flex-1 flex-col gap-3.5 border-t border-line-subtle p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 text-sm font-semibold text-strong">
            {index + 1}. {item.styleName}
            <span className="font-normal text-muted-foreground"> · {final ? STAGE_WORDS.final : item.output === "video" ? STAGE_WORDS[item.stage] : "Preview"}</span>
          </p>
          <Standing item={item} />
        </div>
        <div className="min-w-0">
          <h3 className="text-lg leading-tight font-semibold tracking-[-0.02em] text-strong [overflow-wrap:anywhere]">{content.finished ? content.headline : content.hook}</h3>
          <p className="mt-1.5 line-clamp-4 text-sm whitespace-pre-line text-foreground [overflow-wrap:anywhere]">{content.primaryText}</p>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {content.headline} · version {item.number}
            {item.locked ? " · words locked" : ""}
          </p>
        </div>
        {item.disclosure ? <p className="rounded-xl bg-muted px-3 py-2 text-sm text-strong">Says “{item.disclosure}” on the ad.{item.mixed ? " It also shows real work." : ""}</p> : null}
        {item.next ? (
          <div className="grid gap-2 rounded-2xl bg-brand-500/[.06] dark:bg-brand-500/15 p-3 text-sm text-strong">
            <p className="font-medium">{item.next}</p>
            {can ? (
              <span className="flex flex-wrap gap-2">
                <Button size="sm" variant="primary" className="max-sm:h-11" onClick={onEdit}>
                  {item.missing === "clip" || item.missing === "presenter" ? "Open the script" : "Add it"}
                </Button>
                {swap ? (
                  <Button size="sm" variant="ghost" className="max-sm:h-11" aria-expanded={swapping} onClick={() => setSwapping(!swapping)}>
                    Swap this ad
                  </Button>
                ) : null}
              </span>
            ) : null}
            {swapping && swap ? (
              <span className="grid gap-2 border-t border-border pt-2">
                <span>
                  Make it {STYLE_SPECS[swap.style].name.toLowerCase()} ({treatmentOf(swap.style, swap.treatment).label.toLowerCase()}) instead. Still {set.items.length} ads, and no credits. Its words start again.
                </span>
                <Button size="sm" variant="outline" className="justify-self-start max-sm:h-11" loading={changing.busy} onClick={() => void changing.change([{ op: "swap", itemId: item.id, style: swap.style, treatment: swap.treatment }])}>
                  Yes, swap it
                </Button>
              </span>
            ) : null}
          </div>
        ) : null}
        {item.problems.length ? (
          <ul className="grid gap-1.5 rounded-2xl bg-brand-500/[.06] dark:bg-brand-500/15 p-3 text-sm text-strong">
            {item.problems.map((p) => (
              <li key={p} className="flex gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-brand-300" aria-hidden />
                <span>{p}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {final ? null : <Misfit over={over} size={mine} />}
        <Files item={item} set={set} onError={onError} />
        <FormError message={error} />
        {can ? (
          <div className="mt-auto grid gap-2.5">
            {final && !item.approved && !item.problems.length ? (
              <Button variant="primary" className="max-sm:h-11" loading={busy} onClick={() => void run(() => approve({ companyId, setId: set.id, ads: [{ itemId: item.id, revisionId: item.revisionId! }] }))}>
                Approve this ad
              </Button>
            ) : item.approved ? (
              <p className="flex items-center gap-2 text-sm font-medium text-success-foreground">
                <CheckCircle2 className="size-4 shrink-0" aria-hidden />
                <span className="flex-1">Approved for ads. Nothing is published.</span>
                <Button size="sm" variant="ghost" className="max-sm:h-11" loading={busy} onClick={() => void run(() => withdraw({ companyId, setId: set.id, itemId: item.id }))}>
                  Undo
                </Button>
              </p>
            ) : null}
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" className="max-sm:h-11" onClick={onEdit}>
                <PenLine className="size-4" aria-hidden /> Edit
              </Button>
              <Button variant="outline" className="max-sm:h-11" disabled={changing.busy || Boolean(content.finished)} onClick={() => void changing.change([{ op: "hook", itemId: item.id }])}>
                Another opening
              </Button>
            </div>
            {ways.length > 1 && !content.finished ? <Select aria-label={`How ad ${index + 1} is made`} density="compact" value={item.treatment} disabled={changing.busy} onValueChange={(v) => (v && v !== item.treatment ? void changing.change([{ op: "swap", itemId: item.id, style: item.style, treatment: v }]) : undefined)} options={ways.map((w) => ({ value: w.id, label: w.label }))} /> : null}
            <div className="flex justify-between">
              {[
                { label: `Move ad ${index + 1} earlier`, icon: ArrowLeft, off: index === 0, on: false, go: () => changing.change([{ op: "move", itemId: item.id, to: index - 1 }]) },
                { label: `Move ad ${index + 1} later`, icon: ArrowRight, off: index === set.items.length - 1, on: false, go: () => changing.change([{ op: "move", itemId: item.id, to: index + 1 }]) },
                { label: item.locked ? `Unlock the words of ad ${index + 1}` : `Lock the words of ad ${index + 1}`, icon: Lock, off: false, on: item.locked, go: () => changing.change([{ op: "lock", itemId: item.id, on: !item.locked }]) },
                { label: `Copy ad ${index + 1}`, icon: Copy, off: false, on: false, go: () => changing.change([{ op: "duplicate", itemId: item.id }]) },
                { label: `Take ad ${index + 1} out`, icon: X, off: false, on: false, go: () => changing.change([{ op: "remove", itemId: item.id }]) },
              ].map((b) => (
                <button key={b.icon.displayName ?? b.label} type="button" title={b.label} aria-label={b.label} aria-pressed={b.icon === Lock ? b.on : undefined} disabled={changing.busy || b.off} onClick={() => void b.go()} className={cn("grid size-11 place-items-center rounded-xl hover:bg-state-hover disabled:opacity-30", b.on ? "bg-brand-soft text-brand-300" : "text-muted-foreground hover:text-strong", focusRing)}>
                  <b.icon className="size-4.5" aria-hidden />
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </li>
  );
}

function NewWords({ set }: { set: CreativeSet }) {
  const { companyId } = useCompany();
  const rewrite = useMutation(api.marketingCreativeSets.rewrite);
  const { busy, error, run } = useRun();
  const [ask, setAsk] = useState("");
  const going = set.writer.run?.state === "queued" || set.writer.run?.state === "running";
  if (!set.can.edit) return null;
  return (
    <details className={card}>
      <summary className="flex min-h-9 cursor-pointer items-center text-base font-semibold text-strong">Ask Marketing for new words</summary>
      <div className="mt-3 grid gap-3">
        <p className="text-sm text-muted-foreground">It writes every ad you haven&apos;t locked, from your service, confirmed claims and this brief. {set.cost.words !== null ? `Uses ${set.cost.words.toLocaleString("en-US")} credits, only if it writes something you can use.` : ""} Another opening on one ad is free.</p>
        <div className="flex flex-wrap gap-2">
          <TextInput aria-label="What you'd like" value={ask} maxLength={1000} placeholder="Shorter. Talk to people with dogs." className="min-w-0 flex-1 basis-56" onChange={(event) => setAsk(event.target.value)} />
          <Button variant="outline" className="max-sm:h-11 max-sm:w-full" loading={busy || going} disabled={!set.writer.ready} onClick={() => void run(() => rewrite({ companyId, setId: set.id, ...(ask.trim() ? { request: ask } : {}) }))}>
            Write them
          </Button>
        </div>
        <p role="status" className="text-sm text-strong">
          {!set.writer.ready ? "Marketing's writer isn't connected here. Every word can still be yours." : going ? "Writing. You can keep working on ads you locked." : (set.writer.run?.error ?? set.writer.run?.result)}
        </p>
        <FormError message={error} />
      </div>
    </details>
  );
}

export function AdsScreen({ set, changing, onStep }: { set: CreativeSet; changing: Changing; onStep: (step: "choose" | "use") => void }) {
  const { companyId } = useCompany();
  const approve = useMutation(api.marketingCreativeSets.approve);
  const maker = useMaker();
  const jobs = useJobs();
  const bar = useRef<HTMLDivElement>(null);
  useDockLift(bar);
  const { busy, error, run, setError } = useRun();
  const [size, setSize] = useState<Size>(set.sizes[0]);
  const [editing, setEditing] = useState<string | null>(null);
  const [fewer, setFewer] = useState(false);
  const item = set.items.find((i) => i.id === editing) ?? null;
  const todo = useMemo(() => set.items.flatMap((i) => outstanding(i).map((f) => ({ item: i, size: f.size }))), [set.items]);
  const making = [...jobs.keys()].some((key) => set.items.some((i) => i.revisionId && key.startsWith(i.revisionId)));
  const blocked = set.items.filter((i) => i.missing !== "none" || i.problems.length);
  const toApprove = set.items.filter((i) => i.standing === "needs_approval");
  const files = todo.length;
  const make = () => {
    // Making some and leaving others is a choice, said with its numbers.
    if (blocked.length && !fewer) return setFewer(true);
    setFewer(false);
    setError(null);
    maker.make(set, todo.map((t) => ({ ...t })), setError);
  };
  return (
    <div className="grid min-w-0 gap-6">
      <BriefCard set={set} changing={changing} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p data-counts role="status" className="text-base font-semibold text-strong">
          {set.counts.words}
        </p>
        <SegmentedControl label="Size to look at" hideLabel density="compact" value={set.sizes.includes(size) ? size : set.sizes[0]} options={SIZES.filter((s) => set.sizes.includes(s)).map((s) => ({ id: s, label: SIZE_SPECS[s].label }))} onChange={setSize} />
      </div>
      <FormError message={changing.error} />
      <ul className="grid min-w-0 grid-cols-1 items-stretch gap-5 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3">
        {set.items.map((i, index) => (
          <AdCard key={i.id} set={set} item={i} index={index} size={size} changing={changing} onEdit={() => setEditing(i.id)} onError={setError} />
        ))}
      </ul>
      <NewWords set={set} />
      <Button variant="ghost" className="justify-self-start max-sm:h-11" onClick={() => onStep("choose")}>
        <ArrowLeft className="size-4" aria-hidden /> Change which ads
      </Button>

      <div className="sticky bottom-0 z-sticky -mb-(--app-dock-clearance) -mx-3 border-t border-border bg-card/95 px-3 pt-2.5 pb-[max(.75rem,env(safe-area-inset-bottom))] backdrop-blur sm:mx-0 sm:rounded-t-3xl sm:border-x sm:px-5" data-set-bar ref={bar}>
        <div className="mx-auto grid max-w-5xl gap-2.5">
          {error ? <FormError message={error} /> : null}
          {fewer ? (
            <div role="group" aria-label="Go on with fewer ads" className="grid gap-2 rounded-2xl bg-brand-500/[.06] dark:bg-brand-500/15 p-3 text-sm text-strong">
              <p>
                {blocked.length === 1 ? "One ad isn't" : `${blocked.length} ads aren't`} ready to make: {blocked.map((b) => b.styleName.toLowerCase()).join(", ")}. Make the other {set.items.length - blocked.length} now? The rest stay here as drafts.
              </p>
              <span className="flex flex-wrap gap-2">
                <Button size="sm" variant="primary" className="max-sm:h-11" onClick={make}>
                  Continue with {set.items.length - blocked.length} {set.items.length - blocked.length === 1 ? "ad" : "ads"}
                </Button>
                <Button size="sm" variant="ghost" className="max-sm:h-11" onClick={() => setFewer(false)}>
                  Not yet
                </Button>
              </span>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p role="status" className="min-w-0 flex-1 basis-40 text-sm text-foreground">
              {making ? "Making your files in this browser. Keep the tab open." : files ? `${files} ${files === 1 ? "file" : "files"} to make. No credits, and no ad budget.` : toApprove.length ? `${toApprove.length} made and waiting for your yes.` : set.ready ? `${set.ready} approved.` : "Give the ads what they need first."}
            </p>
            {set.can.edit && files && !making ? (
              <Button size="lg" variant="primary" className="max-sm:w-full" disabled={set.asks.length > 0 || fewer} onClick={make}>
                Make selected ads
              </Button>
            ) : set.can.edit && toApprove.length && !making ? (
              <Button size="lg" variant="primary" className="max-sm:w-full" loading={busy} onClick={() => void run(() => approve({ companyId, setId: set.id, ads: toApprove.map((i) => ({ itemId: i.id, revisionId: i.revisionId! })) }))}>
                Approve all {toApprove.length}
              </Button>
            ) : null}
            {set.ready ? (
              <Button size="lg" variant={files || toApprove.length ? "outline" : "primary"} className="max-sm:w-full" onClick={() => onStep("use")}>
                Use {set.ready === 1 ? "it" : `these ${set.ready}`} <ArrowRight className="size-4" aria-hidden />
              </Button>
            ) : null}
          </div>
        </div>
      </div>
      {item?.content ? <Editor key={item.revisionId} set={set} item={item} changing={changing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}
