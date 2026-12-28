"use client";

/** The first screen: what kind of ads, how many, in which sizes. Picking is free, is saved as it happens, and makes nothing. */
import { useMutation } from "convex/react";
import { useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { useBottomBar } from "@/components/app/layout";
import { Modal } from "@/components/app/modal";
import { useReasonPrompt } from "@/components/app/reason-prompt";
import { ArrowDown, ArrowRight, ArrowUp, Check, ChevronUpIcon, Minus, Play, Plus, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Sheet, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { MOST_ADS, SIZE_SPECS, SIZES, STARTING_STYLES, STYLE_SPECS, STYLES, treatmentOf, type MixRow, type Size, type Style, type Treatment } from "../../../../../convex/lib/marketing/creative/catalog";
import { ExamplePlayer, ExampleThumb } from "./examples";
import { useWideChange } from "./wide-change";
import { card, focusRing, type Changing, type CreativeSet, type Studio } from "./shared";

const OUTPUT_WORDS = { image: "Picture", carousel: "Carousel", video: "Video" } as const;
type Bundle = Studio["bundles"][number];

function Stepper({ count, onMore, onLess, busy, name, full }: { count: number; onMore: () => void; onLess: () => void; busy: boolean; name: string; full: boolean }) {
  const press = cn("grid size-11 place-items-center rounded-xl border border-border bg-card text-strong hover:bg-state-hover disabled:opacity-45", focusRing);
  return (
    <div role="group" aria-label={`How many: ${name}`} className="flex items-center gap-1.5">
      <button type="button" aria-label={`One less: ${name}`} disabled={busy} onClick={onLess} className={press}>
        <Minus className="size-4" aria-hidden />
      </button>
      <span aria-live="polite" className="min-w-8 text-center text-base font-semibold text-strong tabular-nums">
        {count}
      </span>
      <button type="button" aria-label={`One more: ${name}`} disabled={busy || full} onClick={onMore} className={press}>
        <Plus className="size-4" aria-hidden />
      </button>
    </div>
  );
}

function StyleTile({ style, studio, set, busy, full, onAdd, onLess, onClear, onTreat, onPreview }: { style: Style; studio: Studio; set: CreativeSet | null; busy: boolean; full: boolean; onAdd: (style: Style, treatment: Treatment) => void; onLess: (style: Style) => void; onClear: (style: Style) => void; onTreat: (style: Style, treatment: Treatment) => void; onPreview: (style: Style) => void }) {
  const spec = STYLE_SPECS[style];
  const mine = set?.items.filter((i) => i.style === style) ?? [];
  const on = mine.length > 0;
  const ways = studio.styles.find((s) => s.id === style)!.ways;
  // The way that can be made today comes first, so picking a tile never starts with something missing when it needn't.
  const how = mine[0]?.treatment ?? (ways.find((w) => w.ok) ?? ways[0]).id;
  const way = ways.find((w) => w.id === how)!;
  const treatment = treatmentOf(style, how);
  const outputs = [...new Set(spec.treatments.map((t) => OUTPUT_WORDS[t.output]))];
  return (
    <li className={cn("relative flex min-w-0 flex-col overflow-hidden rounded-[1.75rem] border bg-card shadow-(--elevation-xs) transition-shadow motion-reduce:transition-none", on ? "border-brand-500 ring-3 ring-brand-500" : "border-border")}>
      <button type="button" onClick={() => onPreview(style)} aria-label={`See an example: ${spec.name}`} className="group relative block w-full focus-visible:outline-3 focus-visible:-outline-offset-4 focus-visible:outline-brand-500">
        <ExampleThumb style={style} treatment={how} size="1x1" />
        {/* Under the picture, so nothing covers the example's own words. */}
        <span className="flex min-h-11 items-center justify-between gap-2 border-b border-line-subtle px-4 text-sm">
          <span className="text-muted-foreground">Example</span>
          <span className="inline-flex items-center gap-1.5 font-semibold text-brand-300">
            {treatment.output === "video" ? <Play className="size-3.5" aria-hidden /> : null}
            {treatment.output === "carousel" ? "Swipe it" : treatment.output === "video" ? "Play it" : "Look closer"}
          </span>
        </span>
      </button>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <button type="button" role="checkbox" aria-checked={on} aria-label={`${spec.name}. ${spec.useCase}`} disabled={busy || (!on && full)} onClick={() => (on ? onClear(style) : onAdd(style, how))} className={cn("flex min-h-11 items-start gap-3 rounded-xl text-left disabled:opacity-60", focusRing)}>
          <span className="min-w-0 flex-1">
            <span className="block text-lg leading-tight font-semibold tracking-[-0.02em] text-strong">{spec.name}</span>
            <span className="mt-1 block text-sm leading-snug text-muted-foreground">{spec.useCase}</span>
          </span>
          <span aria-hidden className={cn("grid size-7 shrink-0 place-items-center rounded-full border-2", on ? "border-brand-500 bg-brand-500 text-white" : "border-field bg-(--field-bg)")}>
            {on ? <Check className="size-4" /> : null}
          </span>
        </button>
        <p className="text-sm text-foreground">
          <span className="font-semibold text-strong">{outputs.join(" or ")}.</span> {spec.needsWords}
        </p>
        {on ? (
          <div className="mt-auto grid gap-3">
            {spec.treatments.length > 1 ? <Select aria-label={`How to make it: ${spec.name}`} value={how} disabled={busy} onValueChange={(next) => (next ? onTreat(style, next as Treatment) : undefined)} options={spec.treatments.map((t) => ({ value: t.id, label: t.label }))} /> : null}
            <Stepper count={mine.length} busy={busy} full={full} name={spec.name} onMore={() => onAdd(style, how)} onLess={() => onLess(style)} />
          </div>
        ) : null}
        <p className={cn("text-sm", !on && "mt-auto", way.ok ? "text-success-foreground" : "font-medium text-warning-foreground")}>{way.ok ? "You can make this now." : way.next}</p>
      </div>
    </li>
  );
}

/** What is in the set, in order. The same list beside the tiles on a computer and in the sheet on a phone. */
function Summary({ set, changing, onNext }: { set: CreativeSet | null; changing: Changing; onNext: () => void }) {
  const { companyId } = useCompany();
  const savePreset = useMutation(api.marketingCreativeSets.savePreset);
  const reasons = useReasonPrompt();
  const wide = useWideChange(changing);
  const { error, run } = useRun();
  const [saved, setSaved] = useState(false);
  const items = set?.items ?? [];
  const can = set?.can.edit ?? true;
  const size = (id: Size) => {
    const next = set!.sizes.includes(id) ? set!.sizes.filter((s) => s !== id) : [...set!.sizes, id];
    if (next.length) wide.send([{ op: "sizes", sizes: next }]);
  };
  return (
    <div className="grid gap-4">
      {reasons.element}
      {wide.element}
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing picked yet. Choose a style, or start from a ready-made mix. Picking is free.</p>
      ) : (
        <ol className="grid gap-1.5">
          {items.map((item, i) => (
            <li key={item.id} className="flex items-center gap-2 rounded-2xl border border-border bg-card p-1.5 pl-2">
              <ExampleThumb small style={item.style} treatment={item.treatment} size="1x1" className="size-11 shrink-0 rounded-xl" />
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block text-sm font-semibold text-strong">{item.styleName}</span>
                <span className="block truncate text-xs text-muted-foreground">{item.treatmentName}</span>
              </span>
              <span className="flex shrink-0">
                {[
                  { label: `Move up: ad ${i + 1}, ${item.styleName}`, icon: ArrowUp, off: i === 0, go: () => changing.change([{ op: "move", itemId: item.id, to: i - 1 }]) },
                  { label: `Move down: ad ${i + 1}, ${item.styleName}`, icon: ArrowDown, off: i === items.length - 1, go: () => changing.change([{ op: "move", itemId: item.id, to: i + 1 }]) },
                  { label: `Take out: ad ${i + 1}, ${item.styleName}`, icon: X, off: false, go: () => changing.change([{ op: "remove", itemId: item.id }]) },
                ].map((b) => (
                  <button key={b.label} type="button" aria-label={b.label} disabled={!can || changing.busy || b.off} onClick={() => void b.go()} className={cn("grid h-11 w-9 place-items-center rounded-lg text-muted-foreground hover:bg-state-hover hover:text-strong disabled:opacity-30", focusRing)}>
                    <b.icon className="size-4" aria-hidden />
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ol>
      )}
      {set ? (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-semibold text-strong">Sizes, for every ad</legend>
          <div className="grid grid-cols-3 gap-1.5">
            {SIZES.map((id) => {
              const on = set.sizes.includes(id);
              return (
                <button key={id} type="button" role="checkbox" aria-checked={on} disabled={!can || changing.busy} onClick={() => size(id)} className={cn("grid min-h-16 justify-items-center gap-1.5 rounded-2xl border px-1 py-2.5 text-center", on ? "border-brand-500 bg-brand-soft ring-1 ring-brand-500" : "border-border bg-card", focusRing)}>
                  <span aria-hidden className={cn("grid h-9 place-items-center rounded-[5px] border-2", on ? "border-brand-500 bg-brand-500 text-white" : "border-field")} style={{ aspectRatio: `${SIZE_SPECS[id].width}/${SIZE_SPECS[id].height}` }}>
                    {on ? <Check className="size-3.5" /> : null}
                  </span>
                  <span className="text-sm font-medium text-strong">{SIZE_SPECS[id].label}</span>
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">Another size is the same ad, reshaped. It isn&apos;t another ad.</p>
        </fieldset>
      ) : null}
      {set ? (
        <p data-counts role="status" className="text-base font-semibold text-strong">
          {set.counts.words}
        </p>
      ) : null}
      <Button size="lg" variant="primary" disabled={!items.length || !can} loading={changing.busy} onClick={onNext} className="w-full">
        {items.some((i) => i.content) ? "Go to the ads" : "Preview concepts"} <ArrowRight className="size-4" aria-hidden />
      </Button>
      <p className="text-xs text-muted-foreground">Free. Nothing is published, and no ad budget is touched. A creative set is a collection of ads, not a Meta ad set.</p>
      {items.length && can ? (
        <Button
          variant="ghost"
          className="max-sm:h-11"
          onClick={async () => {
            const name = await reasons.ask({ title: "Save this mix", description: "Your choices and sizes only. Words, prices, offers and approvals start fresh each time.", label: "Name", placeholder: "Every deep-clean push", confirmLabel: "Save the mix" });
            if (name && set) void run(() => savePreset({ companyId, setId: set.id, name })).then((id) => setSaved(Boolean(id)));
          }}
        >
          {saved ? "Saved to your mixes" : "Save this mix to use again"}
        </Button>
      ) : null}
      <FormError message={changing.error ?? error} />
    </div>
  );
}

function BundleCard({ bundle, busy, onUse }: { bundle: Bundle; busy: boolean; onUse: (mix: MixRow[]) => void }) {
  const [swap, setSwap] = useState(false);
  return (
    <li className={cn("flex w-[17.5rem] shrink-0 snap-start flex-col gap-3 rounded-[1.5rem] border bg-card p-4 shadow-(--elevation-xs) sm:w-80", bundle.recommended ? "border-brand-500/60" : "border-border")}>
      <div className="flex gap-1.5" aria-hidden>
        {bundle.mix.map((m, i) => (
          <ExampleThumb small key={i} style={m.style} treatment={m.treatment} className="min-w-0 flex-1 rounded-xl" />
        ))}
      </div>
      <div>
        {bundle.recommended ? <p className="mb-1 text-xs font-semibold text-brand-300">{bundle.service ? "Fits this service" : "Works without footage"}</p> : null}
        <h3 className="text-lg leading-tight font-semibold tracking-[-0.02em] text-strong">{bundle.name}</h3>
        <p className="mt-1 text-sm text-foreground">{bundle.mix.map((m) => STYLE_SPECS[m.style].name).join(", ")}</p>
        <p className="mt-1.5 text-sm text-muted-foreground">{bundle.why}</p>
      </div>
      {bundle.missing.length ? (
        <p className="text-sm text-warning-foreground">{bundle.missing.length === 1 ? "One needs something first" : `${bundle.missing.length} need something first`}: {bundle.missing[0].next}</p>
      ) : null}
      <div className="mt-auto grid gap-2">
        {swap && bundle.substitute ? (
          <div className="grid gap-2 rounded-2xl bg-brand-soft p-3 text-sm text-strong">
            <p>
              Instead: {bundle.substitute.map((m) => `${STYLE_SPECS[m.style].name.toLowerCase()} (${treatmentOf(m.style, m.treatment).label.toLowerCase()})`).join(", ")}. Still {bundle.substitute.length} ads. Making them costs no credits.
            </p>
            <Button size="sm" variant="primary" className="max-sm:h-11" loading={busy} onClick={() => onUse(bundle.substitute!)}>
              Use these {bundle.substitute.length}
            </Button>
          </div>
        ) : null}
        <Button variant={bundle.recommended ? "primary" : "outline"} className="max-sm:h-11" loading={busy} onClick={() => onUse([...bundle.mix])}>
          Use this mix
        </Button>
        {bundle.substitute && !swap ? (
          <Button size="sm" variant="ghost" className="max-sm:h-11" onClick={() => setSwap(true)}>
            See it with what you have now
          </Button>
        ) : null}
      </div>
    </li>
  );
}

export function ChooseScreen({ studio, changing, launchId, pending, onSet, onNext }: { studio: Studio; /** The set named in the address is still being read. */ pending: boolean; changing: Changing; launchId: Id<"marketingLaunches"> | null; onSet: (id: Id<"marketingCreativeSets">, step?: "ads") => void; onNext: () => void }) {
  const { companyId } = useCompany();
  const create = useMutation(api.marketingCreativeSets.create);
  const removePreset = useMutation(api.marketingCreativeSets.removePreset);
  const starting = useRun();
  const bar = useRef<HTMLDivElement>(null);
  useBottomBar(bar);
  const set = changing.set ?? null;
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(false);
  const [looking, setLooking] = useState<{ style: Style; treatment: Treatment } | null>(null);
  const can = studio.can.edit && (set?.can.edit ?? true);
  const busy = changing.busy || starting.busy || pending || !can;
  const full = (set?.items.length ?? 0) >= MOST_ADS;
  const begin = (mix: MixRow[], more: { presetKey?: Bundle["key"]; presetId?: Id<"marketingCreativePresets">; serviceKey?: string; name?: string } = {}) =>
    void starting.run(async () => {
      const made = await create({ companyId, mix, ...(set ? { sizes: set.sizes } : {}), ...(launchId ? { launchId } : {}), ...more });
      onSet(made.setId);
    });
  const add = (style: Style, treatment: Treatment) => (set ? void changing.change([{ op: "add", style, treatment }]) : begin([{ style, treatment }]));
  const last = (style: Style) => set?.items.filter((i) => i.style === style).at(-1);
  const used = new Set(set?.items.map((i) => i.style));
  const shown = STYLES.filter((s) => all || STARTING_STYLES.includes(s) || used.has(s));
  const next = () => void changing.change([{ op: "draft" }]).then((ok) => (ok ? onNext() : undefined));
  return (
    <div className="grid min-w-0 gap-8 max-lg:pb-24">
      {!set && !pending && studio.sets.length ? (
        <section aria-label="Sets you started" className="grid gap-2.5">
          <h2 className="text-base font-semibold text-strong">Pick up where you left off</h2>
          <ul className="flex snap-x gap-2.5 overflow-x-auto p-1 pb-2">
            {studio.sets.map((row) => (
              <li key={row.id} className="shrink-0 snap-start">
                <button type="button" onClick={() => onSet(row.id, row.drafted ? "ads" : undefined)} className={cn("flex min-h-16 max-w-72 items-center gap-3 rounded-2xl border border-border bg-card p-2 pr-4 text-left hover:border-brand-500/45", focusRing)}>
                  <ExampleThumb small style={row.styles[0]} size="1x1" className="size-12 shrink-0 rounded-xl" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-strong">{row.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {row.ads} {row.ads === 1 ? "ad" : "ads"}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-label="Styles" className="grid min-w-0 gap-4">
          <ul data-styles-start tabIndex={-1} aria-label="Kinds of ads" className="grid min-w-0 grid-cols-1 gap-4 outline-none min-[28rem]:grid-cols-2 @4xl/main:grid-cols-3">
            {shown.map((style) => (
              <StyleTile key={style} style={style} studio={studio} set={set} busy={busy} full={full} onPreview={(s) => setLooking({ style: s, treatment: set?.items.find((i) => i.style === s)?.treatment ?? STYLE_SPECS[s].treatments[0].id })} onAdd={add} onLess={(s) => void changing.change([{ op: "remove", itemId: last(s)!.id }])} onClear={(s) => void changing.change(set!.items.filter((i) => i.style === s).map((i) => ({ op: "remove" as const, itemId: i.id })))} onTreat={(s, treatment) => void changing.change(set!.items.filter((i) => i.style === s).map((i) => ({ op: "swap" as const, itemId: i.id, style: s, treatment })))} />
            ))}
          </ul>
          <div className="flex flex-wrap gap-2.5">
            {!all ? (
              <Button size="lg" variant="outline" className="max-sm:w-full" onClick={() => setAll(true)}>
                See all styles
              </Button>
            ) : null}
            <Button
              size="lg"
              variant="outline"
              className="max-sm:w-full"
              onClick={() => {
                setAll(true);
                document.querySelector<HTMLElement>("[data-styles-start]")?.focus();
              }}
            >
              Build my own set
            </Button>
          </div>
          <FormError message={starting.error} />
        </section>
        <aside aria-label="Your set" className={cn(card, "sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto max-lg:hidden")}>
          <h2 className="mb-3 text-lg font-semibold tracking-[-0.02em] text-strong">Your set</h2>
          <Summary set={set} changing={changing} onNext={next} />
        </aside>
      </div>
      <section aria-labelledby="bundles" className="grid min-w-0 gap-3">
        <div>
          <h2 id="bundles" className="text-xl font-semibold tracking-[-0.03em] text-strong">
            Recommended for this service
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">Ideas to test, from the services you publish. Change anything. Start with three ads that say one thing to one kind of customer.</p>
        </div>
        <ul className="-mx-1 flex snap-x gap-3.5 overflow-x-auto px-1 pt-1 pb-3">
          {studio.presets.map((p) => (
            <li key={p.id} className="flex w-[17.5rem] shrink-0 snap-start flex-col gap-3 rounded-[1.5rem] border border-border bg-card p-4 sm:w-80">
              <div className="flex gap-1.5" aria-hidden>
                {p.mix.slice(0, 4).map((m, i) => (
                  <ExampleThumb small key={i} style={m.style} treatment={m.treatment} className="min-w-0 flex-1 rounded-xl" />
                ))}
              </div>
              <div>
                <p className="mb-1 text-xs font-semibold text-muted-foreground">Your saved mix</p>
                <h3 className="text-lg leading-tight font-semibold tracking-[-0.02em] text-strong">{p.name}</h3>
                <p className="mt-1 text-sm text-foreground">{p.mix.map((m) => STYLE_SPECS[m.style].name).join(", ")}</p>
              </div>
              <div className="mt-auto flex gap-2">
                <Button variant="outline" className="flex-1 max-sm:h-11" loading={starting.busy} disabled={!can} onClick={() => begin(p.mix, { presetId: p.id })}>
                  Use this mix
                </Button>
                <Button variant="ghost" aria-label={`Remove the saved mix ${p.name}`} disabled={!can} className="max-sm:h-11" onClick={() => void starting.run(() => removePreset({ companyId, presetId: p.id }))}>
                  <X className="size-4" aria-hidden />
                </Button>
              </div>
            </li>
          ))}
          {studio.bundles.map((bundle) => (
            <BundleCard key={bundle.key} bundle={bundle} busy={starting.busy} onUse={(mix) => begin(mix, { presetKey: bundle.key, ...(bundle.serviceKey ? { serviceKey: bundle.serviceKey } : {}), name: bundle.name })} />
          ))}
        </ul>
      </section>

      {/* On a phone the set is one press away, over a bar that always says what is in it. */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 px-3 pt-2.5 pb-[max(.75rem,env(safe-area-inset-bottom))] backdrop-blur lg:hidden" data-set-bar ref={bar}>
        <div className="mx-auto flex max-w-2xl items-center gap-2.5">
          <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className={cn("flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-xl px-2 text-left", focusRing)}>
            <ChevronUpIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-strong">{set?.items.length ? `${set.counts.ads} ${set.counts.ads === 1 ? "ad" : "ads"} · ${set.counts.files} files` : "Your set is empty"}</span>
              <span className="line-clamp-1 text-xs text-muted-foreground">{set?.counts.waiting[0] ?? "See or change it"}</span>
            </span>
          </button>
          <Button size="lg" variant="primary" disabled={!set?.items.length || !can} loading={changing.busy} onClick={next}>
            {set?.items.some((i) => i.content) ? "The ads" : "Preview"}
          </Button>
        </div>
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetPopup side="bottom" className="h-dvh max-h-dvh bg-card">
          <SheetHeader>
            <SheetTitle>Your set</SheetTitle>
          </SheetHeader>
          <SheetPanel>{open ? <Summary set={set} changing={changing} onNext={() => (setOpen(false), next())} /> : null}</SheetPanel>
        </SheetPopup>
      </Sheet>

      <Modal open={looking !== null} onClose={() => setLooking(null)} title={looking ? STYLE_SPECS[looking.style].name : "Example"} description={looking ? STYLE_SPECS[looking.style].useCase : undefined}>
        {looking ? (
          <div className="grid gap-4">
            <ExamplePlayer style={looking.style} treatment={looking.treatment} />
            <p className="text-center text-xs text-muted-foreground">A made-up company, drawn for this page. Yours uses only your own service, photos and words.</p>
            <ul className="grid gap-2">
              {STYLE_SPECS[looking.style].treatments.map((t) => {
                const way = studio.styles.find((s) => s.id === looking.style)!.ways.find((w) => w.id === t.id)!;
                const on = t.id === looking.treatment;
                return (
                  <li key={t.id}>
                    <button type="button" aria-pressed={on} onClick={() => setLooking({ ...looking, treatment: t.id })} className={cn("grid w-full gap-0.5 rounded-2xl border p-3 text-left", on ? "border-brand-500 bg-brand-soft" : "border-border hover:border-brand-500/45", focusRing)}>
                      <span className="text-sm font-semibold text-strong">
                        {t.label} <span className="font-normal text-muted-foreground">· {OUTPUT_WORDS[t.output]}</span>
                      </span>
                      <span className="text-sm text-muted-foreground">{t.words}</span>
                      {way.ok ? null : <span className="text-sm font-medium text-warning-foreground">{way.next}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
            <Button size="lg" variant="primary" disabled={busy || full} onClick={() => (add(looking.style, looking.treatment), setLooking(null))}>
              Add one to my set
            </Button>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
