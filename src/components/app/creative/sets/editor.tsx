"use client";

/** One ad, opened: its words, its pictures or scenes, and how they sit, beside the ad itself. Saving makes a new version of this ad only. */
import { useMutation, useQuery } from "convex/react";
import { useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { ArrowDown, ArrowUp, Copy, Plus, Sparkles, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { SegmentedControl, Select } from "@/components/ui/selection";
import { copyText } from "@/lib/app/clipboard";
import { lookAt, readFile } from "@/lib/app/creative/make";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { presenterBrief, PRESENTER_GENERATION, RECORDING_CHECKLIST, SIZE_SPECS, type Size } from "../../../../../convex/lib/marketing/creative/catalog";
import { asEdited, LIMITS, sceneSeconds, videoSeconds, type Content, type Scene } from "../../../../../convex/lib/marketing/creative/content";
import { META_CTA_WORDS, META_CTAS } from "../../../../../convex/lib/marketing/spec";
import { AddFile, FilePicker } from "./files";
import { CarouselPreview, clock, Misfit, MotionPreview, StillPreview } from "./preview";
import { adOf, focusRing, useFont, usePictures, type Changing, type CreativeSet, type SetItem } from "./shared";

const SCENE_WORDS: Record<Scene["kind"], string> = { person: "Someone talking", work: "Real cleaning clip", photo: "Photo", line: "Big words", points: "The list", steps: "Steps", calendar: "Calendar", quote: "The review", wipe: "Before to after", end: "Last card" };
const newId = () => Math.random().toString(36).slice(2, 10);

function Count({ value, most }: { value: string; most: number }) {
  return <span className={cn("text-xs tabular-nums", value.length > most ? "font-semibold text-destructive-foreground" : "text-muted-foreground")}>{value.length} of {most}</span>;
}

/** The ad with changes not saved yet, drawn live. */
export function LiveAd({ set, item, content, size, onFit, label }: { set: CreativeSet; item: SetItem; content: Content; size: Size; onFit?: (over: string[]) => void; label: string }) {
  const font = useFont();
  const { pictures, error } = usePictures(content, set.files);
  const ad = useMemo(() => (font ? adOf({ set, item, content, size, font, pictures }) : null), [font, set, item, content, size, pictures]);
  const clips = useMemo(() => new Map([...new Set(content.scenes.flatMap((s) => (s.assetId && set.files[s.assetId]?.kind === "video" && set.files[s.assetId]?.url ? [s.assetId] : [])))].map((id) => [id, set.files[id].url!] as const)), [content.scenes, set.files]);
  if (content.finished) {
    const file = set.files[content.finished.assetId];
    return file?.url ? file.kind === "video" ? <video src={file.url} controls playsInline preload="metadata" className="block w-full bg-black" aria-label={label} /> : (
      // eslint-disable-next-line @next/next/no-img-element -- the person's own finished file, at its own shape
      <img src={file.url} alt={label} className="block w-full" />
    ) : <p className="p-6 text-sm text-muted-foreground">Your file is being checked. It shows here in a moment.</p>;
  }
  if (error) return <p className="p-6 text-sm text-strong">{error}</p>;
  if (!ad) return <span className="block bg-brand-soft" style={{ aspectRatio: `${SIZE_SPECS[size].width}/${SIZE_SPECS[size].height}` }} />;
  return item.output === "video" ? <MotionPreview ad={ad} clips={clips} label={label} onFit={onFit} /> : item.output === "carousel" ? <CarouselPreview ad={ad} label={label} onFit={onFit} /> : <StillPreview ad={ad} label={label} onFit={onFit} />;
}

function SceneRow({ scene, index, count, item, onChange, onMove, onRemove, set }: { scene: Scene; index: number; count: number; item: SetItem; set: CreativeSet; onChange: (next: Scene) => void; onMove: (by: number) => void; onRemove: () => void }) {
  const [length, setLength] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const clip = scene.kind === "person" || scene.kind === "work";
  const spoken = scene.kind === "person" || scene.kind === "end";
  const file = scene.assetId ? set.files[scene.assetId] : undefined;
  // A clip's own length is read from the file, so its start and end can only be real moments in it.
  const pick = async (id: string | undefined) => {
    setProblem(null);
    if (!id) return onChange({ ...scene, assetId: undefined, from: undefined, to: undefined });
    onChange({ ...scene, assetId: id, from: 0, to: scene.seconds * (scene.speed ?? 1) });
  };
  const measure = async () => {
    if (!file?.url) return;
    try {
      const { seconds } = await lookAt(await readFile(file.url));
      setLength(seconds);
      if ((scene.to ?? 0) > seconds || (scene.from ?? 0) >= seconds) onChange({ ...scene, from: 0, to: Math.min(seconds, scene.seconds * (scene.speed ?? 1)) });
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : "That clip couldn't be read.");
    }
  };
  const press = cn("grid size-11 place-items-center rounded-lg text-muted-foreground hover:bg-state-hover hover:text-strong disabled:opacity-35 sm:size-9", focusRing);
  return (
    <li className="grid gap-3 rounded-2xl border border-border p-3.5">
      <div className="flex items-center gap-1">
        <p className="min-w-0 flex-1 text-sm font-semibold text-strong">
          {index + 1}. {SCENE_WORDS[scene.kind]} <span className="font-normal text-muted-foreground tabular-nums">· {sceneSeconds(scene).toFixed(1)} s</span>
        </p>
        <button type="button" aria-label={`Earlier: scene ${index + 1}`} disabled={index === 0} onClick={() => onMove(-1)} className={press}>
          <ArrowUp className="size-4" aria-hidden />
        </button>
        <button type="button" aria-label={`Later: scene ${index + 1}`} disabled={index === count - 1} onClick={() => onMove(1)} className={press}>
          <ArrowDown className="size-4" aria-hidden />
        </button>
        <button type="button" aria-label={`Take out scene ${index + 1}`} disabled={count < 2} onClick={onRemove} className={press}>
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {spoken ? (
        <Field label={scene.kind === "end" ? "Said over the last card, if anything" : item.treatment === "ai_presenter" ? "What the presenter says" : "What they say"}>
          <TextArea rows={2} value={scene.say} maxLength={LIMITS.say} onChange={(event) => onChange({ ...scene, say: event.target.value })} />
        </Field>
      ) : null}
      {scene.kind === "quote" ? null : (
        <Field label="Words on screen" hint={spoken && scene.kind === "person" ? "Left blank, it is captioned word for word." : undefined}>
          <TextInput value={scene.show} maxLength={LIMITS.show} onChange={(event) => onChange({ ...scene, show: event.target.value })} />
        </Field>
      )}
      {clip ? (
        <>
          <FilePicker wanted={scene.kind === "work" ? "clip" : item.treatment === "ai_presenter" ? "presenter" : "clip"} value={scene.assetId} onPick={(id) => void pick(id)} label={scene.kind === "work" ? "The clip" : item.treatment === "ai_presenter" ? "The presenter's clip" : "The clip of them talking"} />
          {scene.assetId ? (
            <div className="grid gap-2.5 sm:grid-cols-3" onFocus={() => (length === null ? void measure() : undefined)}>
              <Field label="Starts at (s)">
                <TextInput type="number" inputMode="decimal" min={0} max={length ?? undefined} step={0.1} value={scene.from ?? 0} onChange={(event) => onChange({ ...scene, from: Math.max(0, Number(event.target.value)) })} />
              </Field>
              <Field label="Ends at (s)" hint={length !== null ? `The clip is ${length.toFixed(1)} s` : undefined}>
                <TextInput type="number" inputMode="decimal" min={0} max={length ?? undefined} step={0.1} value={scene.to ?? scene.seconds} onChange={(event) => onChange({ ...scene, to: Math.min(length ?? Infinity, Number(event.target.value)) })} />
              </Field>
              <Field label="Speed" hint={(scene.speed ?? 1) > 1 ? 'It says "Sped up" on screen.' : undefined}>
                <Select value={String(scene.speed ?? 1)} onValueChange={(v) => (v ? onChange({ ...scene, speed: Number(v) }) : undefined)} options={(scene.kind === "work" ? [0.5, 1, 1.5, 2, 3, 4] : [1]).map((n) => ({ value: String(n), label: n === 1 ? "As filmed" : `${n}×` }))} />
              </Field>
            </div>
          ) : scene.film ? (
            <p className="text-sm text-muted-foreground">To film: {scene.film}</p>
          ) : null}
        </>
      ) : (
        <Field label="Length in seconds">
          <TextInput type="number" inputMode="decimal" min={1} max={20} step={0.5} value={scene.seconds} className="w-28" onChange={(event) => onChange({ ...scene, seconds: Number(event.target.value) || 1 })} />
        </Field>
      )}
      {scene.kind === "photo" ? <FilePicker wanted="photo" value={scene.assetId} onPick={(id) => onChange({ ...scene, assetId: id })} label="The photo" /> : null}
      <FormError message={problem} />
    </li>
  );
}

/** A review the company may reuse, saved word for word with how the person said yes. */
function QuotePicker({ set, value, onPick }: { set: CreativeSet; value: string | undefined; onPick: (id: string) => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.marketingCreativeSets.saveQuote);
  const revoke = useMutation(api.marketingCreativeSets.revokeQuote);
  const { busy, error, run } = useRun();
  const [adding, setAdding] = useState(set.quotes.length === 0);
  const [f, setF] = useState({ text: "", author: "", source: "", sourceUrl: "", rating: "", permission: "" });
  const field = (key: keyof typeof f) => ({ value: f[key], onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [key]: event.target.value }) });
  return (
    <div className="grid gap-3">
      <p className="text-sm font-medium text-strong">The review</p>
      {set.quotes.length ? (
        <ul className="grid gap-2">
          {set.quotes.map((q) => (
            <li key={q.id} className={cn("flex items-start gap-2 rounded-2xl border p-1.5", value === q.id ? "border-brand-500 bg-brand-soft" : "border-border")}>
              <button type="button" aria-pressed={value === q.id} onClick={() => onPick(q.id)} className={cn("min-w-0 flex-1 rounded-xl p-2 text-left", focusRing)}>
                <span className="block text-sm text-strong">“{q.text}”</span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {q.author}, {q.source}
                  {q.rating !== null ? ` · ${q.rating} of 5` : ""}
                </span>
              </button>
              <Button size="sm" variant="ghost" className="max-sm:h-11" aria-label={`Stop using the review by ${q.author}`} disabled={busy} onClick={() => void run(() => revoke({ companyId, quoteId: q.id as Id<"marketingQuotes"> }))}>
                Stop using
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {adding ? (
        <div className="grid gap-3 rounded-2xl border border-border bg-muted/30 p-3.5">
          <Field label="Their words, exactly" hint="Copy and paste. Don't tidy it.">
            <TextArea rows={3} maxLength={280} {...field("text")} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Who said it">
              <TextInput maxLength={60} placeholder="Dana R." {...field("author")} />
            </Field>
            <Field label="Where it is from">
              <TextInput maxLength={60} placeholder="Google review" {...field("source")} />
            </Field>
            <Field label="Link to it, if public">
              <TextInput type="url" placeholder="https://" {...field("sourceUrl")} />
            </Field>
            <Field label="Their rating, if they gave one">
              <TextInput inputMode="decimal" placeholder="5" {...field("rating")} />
            </Field>
          </div>
          <Field label="How they said you may use it">
            <TextInput maxLength={300} placeholder="Asked by text on June 2. She said yes, first name and initial." {...field("permission")} />
          </Field>
          <Button variant="primary" loading={busy} disabled={f.text.trim().length < 12 || !f.author.trim() || !f.source.trim() || f.permission.trim().length < 3} className="justify-self-start max-sm:h-11 max-sm:w-full" onClick={() => void run(() => save({ companyId, text: f.text, author: f.author, source: f.source, permission: f.permission, ...(f.sourceUrl.trim() ? { sourceUrl: f.sourceUrl } : {}), ...(f.rating.trim() ? { rating: Number(f.rating) } : {}) })).then((id) => (id ? (setAdding(false), onPick(id)) : undefined))}>
            Save this review
          </Button>
        </div>
      ) : (
        <Button size="sm" variant="outline" className="justify-self-start max-sm:h-11" onClick={() => setAdding(true)}>
          <Plus className="size-4" aria-hidden /> Add a review
        </Button>
      )}
      <FormError message={error} />
    </div>
  );
}

/** An AI illustration for a static ad. The exact credits are said before it is asked for, and it goes in only when chosen. */
function Illustration({ set, item, onUse }: { set: CreativeSet; item: SetItem; onUse: (assetId: string) => void }) {
  const { companyId } = useCompany();
  const make = useMutation(api.marketingCreativeSets.makePicture);
  const estimate = useQuery(api.billingUsage.estimate, { companyId, task: "image_generation", units: 1, size: "1024x1536", fast: false });
  const allowance = useQuery(api.creative.allowance, { companyId });
  const [prompt, setPrompt] = useState("A bright, tidy room in soft morning light, simple flat shapes, plenty of calm space");
  // One press, one job: pressing again while it is on its way finds the same one.
  const [press, setPress] = useState(newId() + newId());
  const { busy, error, run } = useRun();
  const { picture } = item;
  const going = picture && ["queued", "running", "cancel_requested"].includes(picture.state);
  return (
    <details className="rounded-2xl border border-border p-3.5">
      <summary className="flex min-h-9 cursor-pointer items-center text-sm font-medium text-strong">No photo? Have an illustration drawn</summary>
      <div className="mt-3 grid gap-3">
        <Field label="What to draw" hint="Never a room you cleaned. It is labelled AI-made on the ad.">
          <TextArea rows={2} maxLength={800} value={prompt} onChange={(event) => setPrompt(event.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" className="max-sm:h-11" loading={busy || Boolean(going)} disabled={!prompt.trim() || estimate?.ok !== true || !allowance?.imageGeneration} onClick={() => void run(() => make({ companyId, setId: set.id, itemId: item.id, prompt, press })).then((ok) => (ok ? setPress(newId() + newId()) : undefined))}>
            <Sparkles className="size-4" aria-hidden /> Draw it
          </Button>
          <span role="status" className="text-sm text-muted-foreground">
            {going ? "Being drawn. You can keep working." : estimate ? (estimate.ok ? `Uses exactly ${estimate.credits.toLocaleString("en-US")} credits.${allowance ? ` ${allowance.images.used + allowance.images.reserved} of ${allowance.images.limit} pictures used this month.` : ""}` : estimate.message) : null}
          </span>
        </div>
        {picture?.url && picture.assetId ? (
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- a stored file, small */}
            <img src={picture.url} alt="The illustration" className="h-24 w-16 rounded-xl object-cover" />
            <Button variant="primary" className="max-sm:h-11" onClick={() => onUse(picture.assetId!)}>
              Put it in this ad
            </Button>
          </div>
        ) : picture?.problem ? (
          <p className="text-sm text-strong">{picture.problem}</p>
        ) : null}
        <FormError message={error} />
      </div>
    </details>
  );
}

/** What to hand to whoever films it, or to the other tool that makes the presenter. */
function Shooting({ set, item, content }: { set: CreativeSet; item: SetItem; content: Content }) {
  const [copied, setCopied] = useState(false);
  const lines = content.scenes.filter((s) => s.kind === "person" && s.say).map((s) => ({ seconds: sceneSeconds(s), say: s.say }));
  if (item.treatment === "ai_presenter")
    return (
      <div className="grid gap-2.5 rounded-2xl bg-brand-soft p-3.5">
        <p className="text-sm text-strong">{PRESENTER_GENERATION.why} Your address, customers and real clips stay out of what you copy.</p>
        <Button variant="outline" className="justify-self-start max-sm:h-11 max-sm:w-full" onClick={() => void copyText(presenterBrief({ lines, tone: set.brief.tone })).then((ok) => setCopied(ok !== false))}>
          <Copy className="size-4" aria-hidden /> {copied ? "Copied" : "Copy Higgsfield brief"}
        </Button>
      </div>
    );
  return (
    <details className="rounded-2xl border border-border p-3.5">
      <summary className="flex min-h-9 cursor-pointer items-center text-sm font-medium text-strong">Recording checklist</summary>
      <ul className="mt-2 grid list-disc gap-1 pl-5 text-sm text-foreground">
        {RECORDING_CHECKLIST.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </details>
  );
}

export function Editor({ set, item, changing, onClose }: { set: CreativeSet; item: SetItem; changing: Changing; onClose: () => void }) {
  const [draft, setDraft] = useState<Content>(item.content!);
  const [size, setSize] = useState<Size>(item.files[0]?.size ?? "4x5");
  const [over, setOver] = useState<string[]>([]);
  const [finishing, setFinishing] = useState(false);
  const [space, setSpace] = useState(item.content!.pair?.space ?? "");
  const set_ = (patch: Partial<Content>) => setDraft((c) => ({ ...c, ...patch }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(item.content);
  const video = item.output === "video" && !draft.finished;
  const before = item.style === "before_after";
  const same = draft.pair !== undefined && draft.pair.beforeId === draft.photoId && draft.pair.afterId === draft.afterId;
  // Files picked here are the server's to describe; until it has, the picker's own list shows them.
  const known = useKnownFiles(set);
  const live = useMemo(() => ({ ...set, files: known }), [set, known]);
  const seconds = videoSeconds(draft.scenes);
  const scene = (i: number, next: Scene) => set_({ scenes: draft.scenes.map((s, n) => (n === i ? next : s)) });
  const save = () => void changing.change([{ op: "content", itemId: item.id, from: item.revisionId!, content: asEdited(draft) }]).then((ok) => (ok ? onClose() : undefined));
  return (
    <Modal open fade={false} onClose={onClose} title={`${item.styleName}: ${item.treatmentName.toLowerCase()}`} description={item.approved ? "This one is approved. Saving makes a new version, which you approve again. The others stay as they are." : "Saving makes a new version of this ad only. The others stay as they are."}>
      <div className="grid gap-5" data-editor>
        <div className="grid justify-items-center gap-2.5">
          <div className={cn("w-full overflow-hidden rounded-3xl border border-border", size === "9x16" ? "max-w-56" : "max-w-72")}>
            <LiveAd set={live} item={item} content={draft} size={size} onFit={setOver} label={`${item.styleName} as it is now`} />
          </div>
          {!draft.finished && item.files.length > 1 ? <SegmentedControl label="Size" hideLabel density="compact" value={size} options={item.files.map((f) => ({ id: f.size, label: f.label }))} onChange={setSize} /> : null}
          <Misfit over={over} size={size} />
        </div>

        {draft.finished ? (
          <div className="grid gap-3 rounded-2xl bg-muted/40 p-3.5 text-sm">
            <p className="text-strong">
              Your own finished file, {draft.finished.width} × {draft.finished.height}
              {draft.finished.seconds ? `, ${clock(draft.finished.seconds)}` : ""}. Nothing is drawn on it.
            </p>
            <Button variant="outline" className="justify-self-start max-sm:h-11" onClick={() => set_({ finished: undefined })}>
              Go back to making it here
            </Button>
          </div>
        ) : (
          <>
            <section aria-label="What it says" className="grid gap-3.5">
              <Field label={video ? "The opening" : "The big words"} aside={<Count value={draft.hook} most={LIMITS.hook} />}>
                <TextInput
                  value={draft.hook}
                  onChange={(event) => {
                    const was = draft.hook;
                    const hook = event.target.value;
                    set_({ hook, scenes: draft.scenes.map((s) => ({ ...s, say: was && s.say === was ? hook : s.say, show: was && s.show === was ? hook : s.show })), cards: draft.cards.map((c) => (was && c.body === was ? { ...c, body: hook } : c)) });
                  }}
                />
              </Field>
              {item.output === "image" && item.style !== "review_card" && !before ? (
                <Field label="Second line" aside={<Count value={draft.line} most={LIMITS.line} />}>
                  <TextInput value={draft.line} onChange={(event) => set_({ line: event.target.value })} />
                </Field>
              ) : null}
              {(item.treatment === "type_only" || item.treatment === "checklist" || item.treatment === "booking_steps" || draft.scenes.some((s) => s.kind === "points")) && item.style !== "service_carousel" ? (
                <Field label="The list, one on each line" hint="Only what your published service really includes.">
                  <TextArea rows={5} value={draft.points.join("\n")} onChange={(event) => set_({ points: event.target.value.split("\n") })} />
                </Field>
              ) : null}
              {item.style === "meet_team" ? (
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <Field label="Their name, as they want it">
                    <TextInput value={draft.person?.name ?? ""} maxLength={60} placeholder="Hi, I'm Rosa." onChange={(event) => set_({ person: { name: event.target.value, role: draft.person?.role ?? "", trust: draft.person?.trust ?? "" } })} />
                  </Field>
                  <Field label="What they do">
                    <TextInput value={draft.person?.role ?? ""} maxLength={60} placeholder="I lead the evening crew" onChange={(event) => set_({ person: { name: draft.person?.name ?? "", role: event.target.value, trust: draft.person?.trust ?? "" } })} />
                  </Field>
                  <Field label="One thing you confirmed" className="sm:col-span-2" hint={set.claims.length ? undefined : "Confirm a claim in Marketing's Playbook to use one here."}>
                    <Select value={draft.person?.trust || ""} emptyLabel="None" placeholder="None" onValueChange={(v) => set_({ person: { name: draft.person?.name ?? "", role: draft.person?.role ?? "", trust: v ?? "" } })} options={set.claims.map((c) => ({ value: c, label: c }))} />
                  </Field>
                </div>
              ) : null}
              <Field label="Text beside the ad" hint="Most places show the first 125 characters.">
                <TextArea rows={4} value={draft.primaryText} onChange={(event) => set_({ primaryText: event.target.value })} />
              </Field>
              <div className="grid gap-3.5 sm:grid-cols-2">
                <Field label="Headline under it">
                  <TextInput value={draft.headline} onChange={(event) => set_({ headline: event.target.value })} />
                </Field>
                <Field label="Button">
                  <Select value={draft.cta} onValueChange={(v) => (v ? set_({ cta: v as Content["cta"] }) : undefined)} options={META_CTAS.map((c) => ({ value: c, label: META_CTA_WORDS[c] }))} />
                </Field>
              </div>
            </section>

            {item.style === "review_card" ? <QuotePicker set={set} value={draft.quoteId} onPick={(quoteId) => set_({ quoteId })} /> : null}

            {before ? (
              <section aria-label="The two photos" className="grid gap-3.5">
                <FilePicker wanted="real_photo" value={draft.photoId} onPick={(id) => set_({ photoId: id })} label="Before" />
                <FilePicker wanted="real_photo" value={draft.afterId} onPick={(id) => set_({ afterId: id })} label="After" />
                <Field label="Which room is it" hint="Both photos have to be the same space, from the same job, in this order.">
                  <TextInput value={space} maxLength={80} placeholder="Upstairs bathroom" onChange={(event) => (setSpace(event.target.value), set_({ pair: undefined }))} />
                </Field>
                <label className="flex min-h-11 items-center gap-2.5 text-sm font-medium text-strong">
                  <input type="checkbox" className="size-5 accent-brand-500" checked={same} disabled={!draft.photoId || !draft.afterId || space.trim().length < 2} onChange={(event) => set_({ pair: event.target.checked ? { space: space.trim(), beforeId: draft.photoId!, afterId: draft.afterId!, by: "" as Id<"members">, at: 0 } : undefined })} />
                  These are the same room from one job, before and then after
                </label>
              </section>
            ) : item.output === "image" && item.treatment !== "type_only" && item.style !== "review_card" ? (
              <>
                <FilePicker wanted={item.style === "meet_team" ? "real_photo" : "photo"} value={draft.photoId} onPick={(id) => set_({ photoId: id })} label={item.style === "meet_team" ? "Their photo" : "The photo"} />
                {item.style === "static" ? <Illustration set={set} item={item} onUse={(id) => set_({ photoId: id })} /> : null}
              </>
            ) : null}

            {item.style === "service_carousel" ? (
              <section aria-label="Cards" className="grid gap-3">
                <h3 className="text-sm font-semibold text-strong">Cards, in order</h3>
                <ol className="grid gap-3">
                  {draft.cards.map((c, i) => (
                    <li key={c.id} className="grid gap-3 rounded-2xl border border-border p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-strong">{i === 0 ? "Cover" : i === draft.cards.length - 1 ? "Last card" : `Card ${i + 1}`}</span>
                        <span className="flex">
                          <Button size="sm" variant="ghost" iconOnly className="max-sm:size-11" aria-label={`Earlier: card ${i + 1}`} disabled={i === 0} onClick={() => set_({ cards: moved(draft.cards, i, -1) })}>
                            <ArrowUp className="size-4" aria-hidden />
                          </Button>
                          <Button size="sm" variant="ghost" iconOnly className="max-sm:size-11" aria-label={`Later: card ${i + 1}`} disabled={i === draft.cards.length - 1} onClick={() => set_({ cards: moved(draft.cards, i, 1) })}>
                            <ArrowDown className="size-4" aria-hidden />
                          </Button>
                          <Button size="sm" variant="ghost" iconOnly className="max-sm:size-11" aria-label={`Take out card ${i + 1}`} disabled={draft.cards.length <= 3} onClick={() => set_({ cards: draft.cards.filter((_, n) => n !== i) })}>
                            <X className="size-4" aria-hidden />
                          </Button>
                        </span>
                      </div>
                      <Field label="Title">
                        <TextInput value={c.title} maxLength={LIMITS.cardTitle} onChange={(event) => set_({ cards: draft.cards.map((x, n) => (n === i ? { ...x, title: event.target.value } : x)) })} />
                      </Field>
                      <Field label="Words">
                        <TextArea rows={2} value={c.body} maxLength={LIMITS.cardBody} onChange={(event) => set_({ cards: draft.cards.map((x, n) => (n === i ? { ...x, body: event.target.value } : x)) })} />
                      </Field>
                      <FilePicker wanted="photo" value={c.assetId} onPick={(id) => set_({ cards: draft.cards.map((x, n) => (n === i ? { ...x, assetId: id } : x)) })} label="Photo, if you want one" />
                    </li>
                  ))}
                </ol>
                <Button size="sm" variant="outline" className="justify-self-start max-sm:h-11" disabled={draft.cards.length >= LIMITS.cards} onClick={() => set_({ cards: [...draft.cards.slice(0, -1), { id: newId(), title: "", body: "" }, draft.cards.at(-1)!] })}>
                  <Plus className="size-4" aria-hidden /> Add a card
                </Button>
              </section>
            ) : null}

            {video ? (
              <section aria-label="Scenes" className="grid gap-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-semibold text-strong">Scenes, in order</h3>
                  <span className={cn("text-sm tabular-nums", seconds > 60 || seconds < 3 ? "font-semibold text-destructive-foreground" : "text-muted-foreground")}>{Math.round(seconds)} seconds</span>
                </div>
                {item.style === "ugc_video" || item.style === "meet_team" ? <Shooting set={set} item={item} content={draft} /> : null}
                <ol className="grid gap-3">
                  {draft.scenes.map((s, i) => (
                    <SceneRow key={s.id} scene={s} index={i} count={draft.scenes.length} item={item} set={live} onChange={(next) => scene(i, next)} onMove={(by) => set_({ scenes: moved(draft.scenes, i, by) })} onRemove={() => set_({ scenes: draft.scenes.filter((_, n) => n !== i) })} />
                  ))}
                </ol>
                <div className="flex flex-wrap gap-2">
                  {(["work", "photo", "line", ...(draft.points.length ? (["points"] as const) : [])] as const).map((kind) => (
                    <Button key={kind} size="sm" variant="outline" className="max-sm:h-11" disabled={draft.scenes.length >= LIMITS.scenes} onClick={() => set_({ scenes: [...draft.scenes.slice(0, -1), { id: newId(), kind, seconds: 3, say: "", show: kind === "line" ? draft.hook : kind === "points" ? "What's included" : "", film: "" }, draft.scenes.at(-1)!] })}>
                      <Plus className="size-4" aria-hidden /> {SCENE_WORDS[kind]}
                    </Button>
                  ))}
                </div>
                <label className="flex min-h-11 items-center gap-2.5 text-sm font-medium text-strong">
                  <input type="checkbox" className="size-5 accent-brand-500" checked={draft.captions} onChange={(event) => set_({ captions: event.target.checked })} />
                  Caption what is said
                </label>
                {draft.scenes.some((s) => s.kind === "person" || s.kind === "work") ? (
                  <label className="flex min-h-11 items-center gap-2.5 text-sm font-medium text-strong">
                    <input type="checkbox" className="size-5 accent-brand-500" checked={draft.sound} onChange={(event) => set_({ sound: event.target.checked })} />
                    <span>
                      Keep the clips&apos; own sound
                      <span className="block font-normal text-muted-foreground">Only if everyone heard in it agreed. Music is never added.</span>
                    </span>
                  </label>
                ) : null}
              </section>
            ) : null}

            {item.treatment === "type_only" || item.style === "review_card" ? null : (
              <details className="rounded-2xl border border-border p-3.5">
                <summary className="flex min-h-9 cursor-pointer items-center text-sm font-medium text-strong">Crop and where the words sit</summary>
                <div className="mt-3 grid gap-3">
                  {(["x", "y", "zoom"] as const).map((key) => (
                    <label key={key} className="grid gap-1 text-sm font-medium text-strong">
                      {{ x: "Left to right", y: "Top to bottom", zoom: "Closer" }[key]}
                      <input type="range" min={key === "zoom" ? 1 : 0} max={key === "zoom" ? 3 : 1} step={0.02} value={draft.look[key]} onChange={(event) => set_({ look: { ...draft.look, [key]: Number(event.target.value) } })} className="h-11 accent-brand-500 sm:h-8" />
                    </label>
                  ))}
                  {item.output === "image" && !before ? <SegmentedControl label="Where the words sit" density="compact" value={draft.look.text} options={[{ id: "top", label: "Top" }, { id: "middle", label: "Middle" }, { id: "bottom", label: "Bottom" }]} onChange={(text) => set_({ look: { ...draft.look, text } })} /> : null}
                </div>
              </details>
            )}

            <details className="rounded-2xl border border-border p-3.5">
              <summary className="flex min-h-9 cursor-pointer items-center text-sm font-medium text-strong">What it rests on</summary>
              <ul className="mt-2 grid list-disc gap-1 pl-5 text-sm text-foreground">
                {draft.sources.map((s) => (
                  <li key={s.what}>{s.what}</li>
                ))}
              </ul>
              <p className="mt-2 text-sm text-muted-foreground">{draft.visual}</p>
            </details>
          </>
        )}

        {item.output === "carousel" && !draft.finished ? null : (
          <div className="grid gap-2.5">
            {finishing ? (
              <AddFile wanted={item.output === "video" ? "finished_video" : "finished_image"} onClose={() => setFinishing(false)} onDone={(assetId, m) => (setFinishing(false), set_({ finished: { assetId, width: m.width, height: m.height, ...(m.seconds ? { seconds: m.seconds } : {}) } }))} />
            ) : !draft.finished ? (
              <Button variant="ghost" className="justify-self-start max-sm:h-11" onClick={() => setFinishing(true)}>
                Upload a finished ad instead
              </Button>
            ) : null}
          </div>
        )}

        {item.history.length > 1 ? (
          <details className="rounded-2xl border border-border p-3.5">
            <summary className="flex min-h-9 cursor-pointer items-center text-sm font-medium text-strong">Earlier versions</summary>
            <ul className="mt-2 grid gap-1.5">
              {item.history.slice(1).map((h) => (
                <li key={h.number} className="flex items-center justify-between gap-2 text-sm">
                  <span className="min-w-0">
                    <span className="font-medium text-strong">Version {h.number}.</span> <span className="text-muted-foreground">{h.note} “{h.hook}”</span>
                  </span>
                  <Button size="sm" variant="ghost" className="shrink-0 max-sm:h-11" disabled={changing.busy} onClick={() => void changing.change([{ op: "restore", itemId: item.id, number: h.number }]).then((ok) => (ok ? onClose() : undefined))}>
                    Go back to it
                  </Button>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        <FormError message={changing.error} />
        <div className="sticky bottom-0 -mx-1 flex flex-wrap justify-end gap-2 bg-card px-1 pt-2 pb-1">
          <Button variant="ghost" className="max-sm:h-11" onClick={onClose}>
            Close
          </Button>
          <Button variant="primary" className="max-sm:h-11 max-sm:flex-1" loading={changing.busy} disabled={!dirty} onClick={save}>
            Save this ad
          </Button>
        </div>
      </div>
    </Modal>
  );
}

const moved = <T,>(list: readonly T[], from: number, by: number): T[] => {
  const next = [...list];
  const [one] = next.splice(from, 1);
  next.splice(from + by, 0, one);
  return next;
};

/** Files chosen in the editor and not saved yet, read from the library so the preview can show them at once. */
function useKnownFiles(set: CreativeSet): CreativeSet["files"] {
  const { companyId } = useCompany();
  const recent = useQuery(api.creative.library, { companyId, paginationOpts: { numItems: 100, cursor: null } });
  return useMemo(() => {
    const out = { ...set.files };
    for (const a of recent?.page ?? []) out[a.assetId] ??= { id: a.assetId, url: a.url, kind: a.kind, label: a.label, generated: a.containsGenerated, real: a.realWork };
    return out;
  }, [set.files, recent]);
}
