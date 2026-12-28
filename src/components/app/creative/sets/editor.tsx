"use client";

/** One ad: its words, shapes and shots, with a preview that follows every change. Saved on purpose; kept here until then. */
import { useMutation } from "convex/react";
import { useEffect, useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { useReasonPrompt } from "@/components/app/reason-prompt";
import { ArrowDown, ArrowUp, FileImage, RotateCcw, Trash2 } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, SegmentedControl } from "@/components/ui/selection";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { DIMENSIONS, FORMAT_WORDS, isVideoFormat, LIMITS, narrationSeconds, RATIOS, type ItemContent, type Ratio, type Shot } from "../../../../../convex/lib/creative/spec";
import { PreviewStage, type PreviewAsset, type PreviewBrand } from "./preview";
import { dropDraft, keepDraft, readDraft, type SetItem } from "./words";

export type LibraryAsset = { fromSet: { setId: string } | null; assetId: string; kind: string; label: string; url: string | null; origin: string; realWork: boolean; permitted: boolean; provenance: "real" | "generated" | "mixed" | "own"; adApproval: { state: string } | null; ad: unknown; marketingPermission: unknown; appearance: unknown };

const SOURCE: Record<LibraryAsset["provenance"], string> = { real: "Your own work", generated: "Made with AI", mixed: "Your photos and AI pictures", own: "Yours" };
/** What a picture is, in the same words everywhere a set shows one. */
export const sourceWords = (provenance: string) => SOURCE[provenance as LibraryAsset["provenance"]] ?? "Yours";

function Picker({ open, onClose, title, video, realOnly, library, onPick }: { open: boolean; onClose: () => void; title: string; video: boolean; realOnly: boolean; library: LibraryAsset[]; onPick: (asset: LibraryAsset) => void }) {
  const fits = library.filter((asset) => (video ? asset.kind === "video" || asset.kind === "image" : asset.kind === "image") && !asset.ad && !asset.fromSet && (!realOnly || (asset.origin === "original" && asset.realWork)));
  return (
    <Modal open={open} onClose={onClose} title={title} description="Real photos need the customer’s permission before they can go in an ad.">
      {fits.length ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {fits.map((asset) => {
            const blocked = !asset.permitted ? "Needs permission first" : asset.adApproval?.state === "not_for_ads" ? "Kept out of ads" : null;
            return (
              <li key={asset.assetId}>
                <button type="button" disabled={blocked !== null} onClick={() => onPick(asset)} aria-label={`${asset.label}. ${blocked ?? sourceWords(asset.provenance)}`} className="block w-full overflow-hidden rounded-2xl border border-border bg-muted text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-60">
                  {asset.url && asset.kind === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element -- stored files, small preview
                    <img src={asset.url} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                  ) : asset.url ? (
                    <video src={`${asset.url}#t=0.1`} muted playsInline preload="metadata" className="aspect-square w-full object-cover" aria-hidden />
                  ) : (
                    <span className="grid aspect-square place-items-center text-xs text-muted-foreground">Being checked</span>
                  )}
                  <span className="block truncate px-2.5 pt-2 text-xs font-medium text-strong">{asset.label}</span>
                  <span className={cn("block px-2.5 pb-2 text-xs", blocked ? "text-warning-foreground" : "text-muted-foreground")}>{blocked ?? sourceWords(asset.provenance)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing here fits yet. Add photos of your own work under Pictures, then come back.</p>
      )}
    </Modal>
  );
}

type Editing = { /** Whether a more polished look can be chosen here now. */ premium: boolean; item: SetItem; brand: PreviewBrand; assets: ReadonlyMap<string, PreviewAsset>; library: LibraryAsset[]; canEdit: boolean; onSaved: () => void };

export function AdEditor({ premium, item, brand, assets, library, canEdit, onSaved }: Editing) {
  const { companyId } = useCompany();
  const save = useMutation(api.creativeSets.saveItem);
  const confirm = useMutation(api.creativeSets.confirmOrder);
  const remake = useMutation(api.creativeSets.remakeShot);
  const narrate = useMutation(api.creativeSets.switchToNarrated);
  const appear = useMutation(api.creative.recordAppearance);
  const reasons = useReasonPrompt();
  const { busy, error, run, setError } = useRun();
  const [draft, setDraft] = useState<ItemContent>(() => readDraft<ItemContent>(item.itemId, item.revision) ?? item.content);
  const [picking, setPicking] = useState<number | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(item.content);
  const active = item.state === "making" || item.state === "rendering" || item.state === "authorizing";
  const locked = !canEdit || active;
  useEffect(() => {
    if (dirty) keepDraft(item.itemId, item.revision, draft);
    else dropDraft(item.itemId);
  }, [dirty, draft, item.itemId, item.revision]);

  const known = useMemo(() => new Map<string, PreviewAsset>([...assets, ...library.map((asset) => [asset.assetId, asset] as const)]), [assets, library]);
  const set = (change: Partial<ItemContent>) => setDraft((before) => ({ ...before, ...change }));
  const setShot = (index: number, change: Partial<Shot>) => set({ shots: draft.shots.map((shot, at) => (at === index ? { ...shot, ...change } : shot)) });
  const video = isVideoFormat(item.format);
  const pair = item.format === "before_after";
  const chosen = draft.shots.map((shot) => (shot.source.kind === "asset" ? shot.source.assetId : null));
  const fields = item.format !== "carousel";
  const onSave = () =>
    run(async () => {
      await save({ companyId, itemId: item.itemId, revision: item.revision, content: draft });
      dropDraft(item.itemId);
      onSaved();
    });

  return (
    <div className="grid items-start gap-5 @3xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      {reasons.element}
      <div className="grid gap-3 @3xl/main:sticky @3xl/main:top-4">
        <PreviewStage format={item.format} content={draft} brand={brand} assets={known} />
        <p className="text-sm text-muted-foreground">{item.why}</p>
      </div>
      <form
        className="grid min-w-0 gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void onSave();
        }}
      >
        {active ? <p className="rounded-2xl bg-brand-soft px-4 py-3 text-sm text-strong">This one is being made. Stop it to change it.</p> : null}
        <fieldset disabled={locked} className="grid min-w-0 gap-4">
          <legend className="sr-only">{FORMAT_WORDS[item.format].label}</legend>
          {fields ? (
            <div className="grid gap-4 @xl/main:grid-cols-2">
              <Field label="Headline" className="@xl/main:col-span-2">
                <TextInput value={draft.headline} maxLength={LIMITS.headline} onChange={(event) => set({ headline: event.target.value, shots: draft.shots.map((shot) => (video && shot.text === draft.headline && shot.source.kind !== "card" ? { ...shot, text: event.target.value } : shot)) })} />
              </Field>
              {!video ? (
                <Field label="Second line">
                  <TextInput value={draft.support} maxLength={LIMITS.support} onChange={(event) => set({ support: event.target.value })} />
                </Field>
              ) : null}
              <Field label="Offer" hint="Only an offer you honor. Leave it blank for none.">
                <TextInput value={draft.offer} maxLength={LIMITS.offer} onChange={(event) => set({ offer: event.target.value })} />
              </Field>
              <Field label="Button words">
                <TextInput value={draft.cta} maxLength={LIMITS.cta} onChange={(event) => set({ cta: event.target.value })} />
              </Field>
              <Field label="Where you work">
                <TextInput value={draft.area} maxLength={LIMITS.area} onChange={(event) => set({ area: event.target.value })} />
              </Field>
            </div>
          ) : (
            <div className="grid gap-4 @xl/main:grid-cols-2">
              <Field label="Offer on the last card" hint="Only an offer you honor.">
                <TextInput value={draft.offer} maxLength={LIMITS.offer} onChange={(event) => set({ offer: event.target.value })} />
              </Field>
              <Field label="Button words">
                <TextInput value={draft.cta} maxLength={LIMITS.cta} onChange={(event) => set({ cta: event.target.value })} />
              </Field>
            </div>
          )}
          {item.format === "narrated" ? (
            <Field label="What the voice says" hint={`About ${narrationSeconds(draft.narration)} seconds. The voice is synthetic. Changing the words makes a new one.`}>
              <TextArea value={draft.narration} rows={4} maxLength={LIMITS.narration} onChange={(event) => set({ narration: event.target.value })} />
            </Field>
          ) : null}
          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium text-strong">Shapes</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              {RATIOS.map((ratio: Ratio) => {
                const on = draft.ratios.includes(ratio);
                return (
                  <label key={ratio} className="flex min-h-11 items-center gap-2 text-sm text-strong sm:min-h-8">
                    <Checkbox checked={on} disabled={locked || (on && draft.ratios.length === 1)} onCheckedChange={(next) => set({ ratios: next ? RATIOS.filter((row) => row === ratio || draft.ratios.includes(row)) : draft.ratios.filter((row) => row !== ratio) })} />
                    {DIMENSIONS[ratio].label} ({ratio})
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="grid gap-3">
            <legend className="text-sm font-medium text-strong">{pair ? "The two photos" : draft.shots.length === 1 ? "Picture" : item.format === "carousel" ? "Cards" : "Shots"}</legend>
            {draft.shots.map((shot, index) => {
              const assetId = shot.source.kind === "asset" ? shot.source.assetId : shot.made && "prompt" in shot.source && shot.made.prompt === shot.source.prompt ? shot.made.assetId : null;
              const asset = assetId ? known.get(assetId) : null;
              const makes = shot.source.kind === "image" || shot.source.kind === "clip";
              const name = pair ? (index === 0 ? "Before" : "After") : item.format === "carousel" ? `Card ${index + 1}` : draft.shots.length === 1 ? "Picture" : `Shot ${index + 1}`;
              return (
                <div key={shot.key} role="group" aria-label={name} className="grid gap-3 rounded-2xl border border-border bg-card p-3 sm:grid-cols-[4.5rem_minmax(0,1fr)]">
                  <div className="size-18 overflow-hidden rounded-xl bg-muted">
                    {asset?.url && asset.kind !== "video" ? (
                      // eslint-disable-next-line @next/next/no-img-element -- stored files, small preview
                      <img src={asset.url} alt="" className="size-full object-cover" />
                    ) : asset?.url ? (
                      <video src={`${asset.url}#t=0.1`} muted playsInline preload="metadata" className="size-full object-cover" aria-hidden />
                    ) : (
                      <span className="grid size-full place-items-center text-muted-foreground">
                        <FileImage className="size-5" aria-hidden />
                      </span>
                    )}
                  </div>
                  <div className="grid min-w-0 gap-2.5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="text-sm font-semibold text-strong">{name}</span>
                      <span className="text-xs text-muted-foreground">{shot.source.kind === "asset" ? (asset?.label ?? "Your picture") : shot.source.kind === "image" ? (assetId ? "New picture, made" : "New picture") : shot.source.kind === "clip" ? (assetId ? "New 6-second clip, made" : "New 6-second clip") : shot.source.kind === "upload" ? shot.source.needs : "Words on your color"}</span>
                    </div>
                    {makes && "prompt" in shot.source ? (
                      <Field label="What it should show" hint="A made picture, labeled as one. No names, addresses or real customers.">
                        <TextArea value={shot.source.prompt} rows={3} maxLength={LIMITS.prompt} onChange={(event) => setShot(index, { source: { ...(shot.source as { kind: "image"; prompt: string }), prompt: event.target.value } })} />
                      </Field>
                    ) : null}
                    {!pair && item.format !== "static" ? (
                      <Field label="Words on it">
                        <TextInput value={shot.text} maxLength={LIMITS.headline} onChange={(event) => setShot(index, { text: event.target.value })} />
                      </Field>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-2">
                      <Button type="button" size="sm" variant="outline" className="max-sm:h-11" onClick={() => setPicking(index)}>
                        {shot.source.kind === "asset" ? "Choose another" : "Use one of yours"}
                      </Button>
                      {!pair && item.format !== "presenter" ? (
                        <SegmentedControl
                          label={`${name}: where the picture comes from`}
                          hideLabel
                          density="compact"
                          value={shot.source.kind === "clip" ? "clip" : shot.source.kind === "card" ? "card" : shot.source.kind === "image" ? "image" : "asset"}
                          options={[...(shot.source.kind === "asset" ? [{ id: "asset" as const, label: "Yours" }] : []), { id: "image" as const, label: "New picture" }, ...(video ? [{ id: "clip" as const, label: "New clip" }] : []), { id: "card" as const, label: "Words only" }]}
                          onChange={(kind) => {
                            if (kind === "asset") return;
                            const prompt = "prompt" in shot.source ? shot.source.prompt : "A bright, tidy room in soft daylight, no people, no text.";
                            setShot(index, { source: kind === "card" ? { kind } : { kind, prompt } });
                          }}
                        />
                      ) : null}
                      {assetId && makes && !dirty && canEdit ? (
                        <Button type="button" size="sm" variant="ghost" className="max-sm:h-11" onClick={() => void run(async () => void (await remake({ companyId, itemId: item.itemId, revision: item.revision, shot: shot.key })))}>
                          <RotateCcw className="size-3.5" aria-hidden /> Make a different one
                        </Button>
                      ) : null}
                      {draft.shots.length > 1 && !pair && shot.source.kind !== "upload" ? (
                        <span className="ml-auto flex gap-1">
                          <Button type="button" size="icon-sm" variant="ghost" className="max-sm:size-11" aria-label={`Move ${name.toLowerCase()} earlier`} disabled={index === 0} onClick={() => set({ shots: draft.shots.map((row, at) => (at === index - 1 ? shot : at === index ? draft.shots[index - 1] : row)) })}>
                            <ArrowUp className="size-3.5" aria-hidden />
                          </Button>
                          <Button type="button" size="icon-sm" variant="ghost" className="max-sm:size-11" aria-label={`Move ${name.toLowerCase()} later`} disabled={index === draft.shots.length - 1} onClick={() => set({ shots: draft.shots.map((row, at) => (at === index + 1 ? shot : at === index ? draft.shots[index + 1] : row)) })}>
                            <ArrowDown className="size-3.5" aria-hidden />
                          </Button>
                          <Button type="button" size="icon-sm" variant="ghost" className="max-sm:size-11" aria-label={`Remove ${name.toLowerCase()}`} onClick={() => set({ shots: draft.shots.filter((_, at) => at !== index) })}>
                            <Trash2 className="size-3.5" aria-hidden />
                          </Button>
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
            {!pair && item.format !== "static" && draft.shots.length < (item.format === "carousel" ? 5 : LIMITS.shots) ? (
              <Button type="button" size="sm" variant="outline" className="justify-self-start max-sm:h-11" onClick={() => set({ shots: [...draft.shots, { key: `n${Math.random().toString(36).slice(2, 8)}`, source: { kind: "card" }, text: "", seconds: 3 }] })}>
                {item.format === "carousel" ? "Add a card" : "Add a shot"}
              </Button>
            ) : null}
            {pair && chosen[0] && chosen[1] ? (
              <Button type="button" size="sm" variant="outline" className="justify-self-start max-sm:h-11" onClick={() => set({ shots: [{ ...draft.shots[0], source: draft.shots[1].source }, { ...draft.shots[1], source: draft.shots[0].source }] })}>
                Swap them
              </Button>
            ) : null}
          </fieldset>

          {premium || draft.tier === "premium" ? <SegmentedControl label="Look of anything new" density="compact" value={draft.tier} options={[{ id: "standard", label: "Standard" }, { id: "premium", label: "Premium" }]} onChange={(tier) => set({ tier })} /> : null}
        </fieldset>
        <FormError message={error} />
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <Button type="submit" variant="primary" loading={busy} disabled={!dirty || active} className="max-sm:w-full max-sm:h-11">
              Save changes
            </Button>
            {dirty ? (
              <Button type="button" variant="ghost" className="max-sm:h-11" onClick={() => { setDraft(item.content); setError(null); }}>
                Undo them
              </Button>
            ) : null}
            {pair && !item.orderConfirmed && chosen[0] && chosen[1] && !dirty ? (
              <Button type="button" variant="outline" className="max-sm:h-11" onClick={() => void run(async () => void (await confirm({ companyId, itemId: item.itemId, revision: item.revision, before: chosen[0]!, after: chosen[1]! })))}>
                Same job, and this order is right
              </Button>
            ) : null}
            {item.format === "presenter" && !dirty ? (
              <>
                {chosen[0] ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="max-sm:h-11"
                    onClick={async () => {
                      const note = await reasons.ask({ title: "How did they agree to be in your ads?", description: "Recorded with the video. Only then can it be used.", label: "How they agreed", placeholder: "For example: signed release, May 3", confirmLabel: "Record it" });
                      if (note) void run(async () => void (await appear({ companyId, assetId: chosen[0]!, note })));
                    }}
                  >
                    Record that they agreed
                  </Button>
                ) : null}
                <Button type="button" variant="ghost" className="max-sm:h-11" onClick={() => void run(async () => void (await narrate({ companyId, itemId: item.itemId, revision: item.revision })))}>
                  Make it a narrated reel
                </Button>
              </>
            ) : null}
            <span role="status" className="text-xs text-muted-foreground">{dirty ? "Not saved yet. Kept on this device." : ""}</span>
          </div>
        ) : null}
      </form>
      <Picker
        open={picking !== null}
        onClose={() => setPicking(null)}
        title={pair ? (picking === 0 ? "Choose the before photo" : "Choose the after photo") : "Choose a picture"}
        video={video}
        realOnly={pair}
        library={library}
        onPick={(asset) => {
          if (picking !== null) setShot(picking, { source: { kind: "asset", assetId: asset.assetId as Id<"mediaAssets"> } });
          setPicking(null);
        }}
      />
    </div>
  );
}

