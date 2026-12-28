"use client";

/**
 * Create a set (docs/marketing/09-creative-sets.md): a goal, a few facts, a suggested set of ads, one price and one
 * approval. Everything shown comes from convex/creativeSets.ts; no provider, model or cost is ever sent here.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { BuyCreditsButton } from "@/components/app/billing/checkout/provider";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Door, Doors, Headline } from "@/components/app/one-answer";
import { ArrowLeft, BroomIcon, Building2, CheckCircle2, Clapperboard, Coins, Download, Home, InsightsIcon, LayoutGrid, Lightbulb, PackageOpen, PenLine, ShieldCheck, Sparkles, TriangleAlert } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { FORMAT_WORDS, FORMATS, LIMITS, SET_GOAL_WORDS, SET_GOALS, type Brief, type Format, type SetGoal } from "../../../../../convex/lib/creative/spec";
import { AdEditor, sourceWords, type LibraryAsset } from "./editor";
import { AdPreview, type PreviewAsset, type PreviewBrand } from "./preview";
import { approvalProblem, headline, mixWords, n, plural, quoteWords, STATE_WORDS, type Quote, type SetData, type SetItem } from "./words";

const GOAL_ICON = { recurring_home: Home, first_deep_clean: BroomIcon, move_out: PackageOpen, commercial_walkthrough: Building2, custom: PenLine } as const;

export type SetsNav = { setId: string | null; open: (setId: string | null) => void };

export function SetsView({ nav, library }: { nav: SetsNav; library: LibraryAsset[] }) {
  return nav.setId ? <SetPage key={nav.setId} setId={nav.setId as Id<"creativeSets">} library={library} onBack={() => nav.open(null)} onOpen={nav.open} /> : <SetsHome onOpen={nav.open} />;
}

// ── Choosing what the ads are for ────────────────────────────────────────────────────────────────

function SetsHome({ onOpen }: { onOpen: (setId: string) => void }) {
  const { companyId } = useCompany();
  const list = useQuery(api.creativeSets.list, { companyId });
  const [goal, setGoal] = useState<SetGoal | null>(null);
  if (!list) return <Skeleton className="h-72 rounded-[1.75rem]" />;
  if (goal) return <BriefForm goal={goal} onBack={() => setGoal(null)} onMade={onOpen} />;
  return (
    <div className="grid gap-6">
      {list.on && list.canEdit ? (
        <section className="grid gap-3">
          <Headline over="Creative Studio" title="What do you want more of?" className="mb-0" />
          <p className="max-w-[60ch] text-muted-foreground">Pick one. We&apos;ll suggest a whole set of ads and show the credits before anything is made.</p>
          <Doors label="Goals" className="@2xl/main:grid-cols-2">
            {SET_GOALS.map((id) => (
              <Door key={id} icon={GOAL_ICON[id]} title={SET_GOAL_WORDS[id].label} detail={SET_GOAL_WORDS[id].hint} onPress={() => setGoal(id)} />
            ))}
          </Doors>
        </section>
      ) : (
        <Headline over="Creative Studio" title={list.sets.length ? "Your ad sets." : "No ad sets yet."} className="mb-0" />
      )}
      {!list.on ? <p className="rounded-2xl bg-brand-soft px-4 py-3 text-sm text-strong">Creating a new set isn&apos;t open yet.{list.sets.length ? " The ones you have stay here." : " You can still make one ad at a time."}</p> : !list.canEdit ? <p className="text-sm text-muted-foreground">Owners and Managers start sets.</p> : null}
      {list.sets.length ? (
        <section aria-labelledby="your-sets" className="grid gap-3">
          <h2 id="your-sets" className="text-lg font-semibold text-strong">Your sets</h2>
          <ul className="grid gap-2.5">
            {list.sets.map((set) => (
              <li key={set.setId}>
                <Door icon={LayoutGrid} title={set.name} detail={set.making ? `${set.ready} of ${set.ads} ready, ${set.making} on the way` : set.ready ? `${set.ready} of ${set.ads} ready` : `${plural(set.ads, "ad")} planned`} flag={set.failed ? `${set.failed} didn't finish` : null} onPress={() => onOpen(set.setId)} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <Results onOpen={onOpen} />
    </div>
  );
}

const listed = (value: string) => value.split(",").map((part) => part.trim()).filter(Boolean);

function BriefFields({ brief, set, missing }: { brief: Brief; set: (change: Partial<Brief>) => void; missing: ReadonlySet<string> }) {
  // Typed as text and read as a list, so a comma can be typed without the field jumping.
  const [areas, setAreas] = useState(brief.areas.join(", "));
  const [services, setServices] = useState(brief.services.join(", "));
  return (
    <div className="grid gap-4 @2xl/main:grid-cols-2">
      {brief.goal === "custom" ? (
        <Field label="What should these ads do?" required className="@2xl/main:col-span-2" error={missing.has("custom") ? "Say what these ads should do." : null}>
          <TextArea value={brief.custom} rows={2} maxLength={300} onChange={(event) => set({ custom: event.target.value })} />
        </Field>
      ) : null}
      <Field label="Places you serve" required hint="Separate them with commas." error={missing.has("areas") && !brief.areas.length ? "Add the places you serve, so no ad names one you don't." : null}>
        <TextInput value={areas} onChange={(event) => { setAreas(event.target.value); set({ areas: listed(event.target.value) }); }} placeholder="Austin, Round Rock" />
      </Field>
      <Field label="Your offer" hint="Leave it blank if there isn't one. We never make one up.">
        <TextInput value={brief.offer} maxLength={LIMITS.offer} onChange={(event) => set({ offer: event.target.value })} placeholder="$40 off your first visit" />
      </Field>
      <Field label="Services to name" hint="From your price list. Change them if you like.">
        <TextInput value={services} onChange={(event) => { setServices(event.target.value); set({ services: listed(event.target.value) }); }} />
      </Field>
      <Field label="Button words" required error={missing.has("cta") ? "Say what people should do next." : null}>
        <TextInput value={brief.cta} maxLength={LIMITS.cta} onChange={(event) => set({ cta: event.target.value })} />
      </Field>
      <Field label="Who it's for" hint="Their needs, not who they are.">
        <TextInput value={brief.audience} maxLength={200} onChange={(event) => set({ audience: event.target.value })} placeholder="Busy households who want regular help" />
      </Field>
      <Field label="Where the button goes" hint="Your booking page or website.">
        <TextInput type="url" value={brief.destination} maxLength={300} onChange={(event) => set({ destination: event.target.value })} placeholder="https://" />
      </Field>
    </div>
  );
}

function BriefForm({ goal, onBack, onMade }: { goal: SetGoal; onBack: () => void; onMade: (setId: string) => void }) {
  const { companyId } = useCompany();
  const start = useQuery(api.creativeSets.start, { companyId, goal });
  const create = useMutation(api.creativeSets.create);
  const { busy, error, run } = useRun();
  const [edits, setEdits] = useState<Partial<Brief>>({});
  const [tried, setTried] = useState(false);
  if (!start) return <Skeleton className="h-96 rounded-[1.75rem]" />;
  const brief: Brief = { ...start.brief, ...edits };
  const missing = new Set(tried ? [...(goal === "custom" && brief.custom.trim().length < 8 ? ["custom"] : []), ...(!brief.areas.length ? ["areas"] : []), ...(!brief.cta.trim() ? ["cta"] : [])] : []);
  return (
    <form
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if ((goal === "custom" && brief.custom.trim().length < 8) || !brief.areas.length || !brief.cta.trim()) return;
        void run(async () => onMade(await create({ companyId, brief })));
      }}
    >
      <Button type="button" variant="ghost" size="sm" className="justify-self-start max-sm:h-11" onClick={onBack}>
        <ArrowLeft className="size-4" aria-hidden /> Back
      </Button>
      <Headline over={SET_GOAL_WORDS[goal].label} title="Check a few facts." className="mb-0" />
      <p className="max-w-[60ch] text-muted-foreground">Filled in from your records. Your ads will say only what&apos;s here.</p>
      <section aria-label="Facts for your ads" className="rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-6">
        <BriefFields key={goal} brief={brief} set={(change) => setEdits((before) => ({ ...before, ...change }))} missing={missing} />
      </section>
      <FormError message={error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" size="lg" loading={busy} className="max-sm:w-full">
          <Sparkles className="size-4" aria-hidden /> Suggest my ads
        </Button>
        <span className="text-sm text-muted-foreground">Free. Nothing is made yet.</span>
      </div>
    </form>
  );
}

// ── One set ──────────────────────────────────────────────────────────────────────────────────────

function Status({ item }: { item: SetItem }) {
  const working = item.state === "making" || item.state === "rendering" || item.state === "authorizing";
  const tone = item.state === "failed" ? "bg-destructive/10 text-destructive-foreground" : item.version > 0 && !working ? "bg-success/12 text-success-foreground" : working ? "bg-brand-soft text-brand-300" : "bg-muted text-muted-foreground";
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-xs font-semibold", tone)}>
      {working ? <Spinner className="size-3" /> : null}
      {item.state === "planned" && item.version > 0 ? "Changed" : item.state === "delivered" && item.changed ? "Changed" : STATE_WORDS[item.state]}
    </span>
  );
}

type Shown = { data: SetData; assets: ReadonlyMap<string, PreviewAsset>; brand: PreviewBrand; library: LibraryAsset[] };

function AdCard({ item, shown, line, onEdit, onReview }: { item: SetItem; shown: Shown; line: Quote["lines"][number] | undefined; onEdit: () => void; onReview: () => void }) {
  const { companyId } = useCompany();
  const { data, assets, brand } = shown;
  const remove = useMutation(api.creativeSets.setItemRemoved);
  const stop = useMutation(api.creativeSets.stop);
  const { busy, error, run } = useRun();
  const working = item.state === "making" || item.state === "rendering";
  const done = item.pieces.filter((piece) => piece.state === "done").length;
  const ready = item.version > 0;
  const file = ready ? data.assets.find((asset) => asset.assetId === item.outputs[0]) : undefined;
  const words = item.problem ?? line?.problems[0]?.words ?? null;
  return (
    <li className={cn("grid grid-cols-[6.25rem_minmax(0,1fr)] gap-3.5 rounded-[1.35rem] border border-border bg-card p-3 shadow-(--elevation-xs) sm:grid-cols-[7.5rem_minmax(0,1fr)]", item.removed && "opacity-70")}>
      <div className="self-start overflow-hidden rounded-[1.1rem]">
        {file?.url && !item.changed && file.kind === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element -- the finished file itself
          <img src={file.url} alt="" className="block w-full" />
        ) : (
          <AdPreview format={item.format} content={item.content} ratio={item.content.ratios[0]} brand={brand} assets={assets} />
        )}
      </div>
      <div className="grid min-w-0 content-start gap-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Status item={item} />
          <span className="text-xs text-muted-foreground">{FORMAT_WORDS[item.format].label}</span>
        </div>
        <h3 className="text-base leading-tight font-semibold tracking-[-0.01em] text-balance break-words text-strong">{item.content.title}</h3>
        {working ? (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {item.state === "rendering" ? "All its pieces are in. Putting it together." : item.pieces.length ? `${done} of ${plural(item.pieces.length, "piece")} ready: ${item.pieces.filter((piece) => piece.state !== "done").map((piece) => piece.label.toLowerCase()).slice(0, 2).join(", ") || "nearly there"}.` : "Starting."}
          </p>
        ) : words && !item.removed ? (
          <p className="flex gap-1.5 text-sm text-strong">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning-foreground" aria-hidden />
            <span>{words}</span>
          </p>
        ) : line && !item.removed ? (
          <p className="text-sm text-muted-foreground">
            {line.credits ? plural(line.credits, "credit") : "No credits"}
            {line.newClips || line.newPictures ? "" : line.reuses || item.version ? " · nothing new to make" : ""}
          </p>
        ) : (
          <p className="line-clamp-2 text-sm text-muted-foreground">{item.why}</p>
        )}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {ready && !item.removed ? (
            <Button size="sm" variant="outline" className="max-sm:h-11" onClick={onReview}>
              Look at it
            </Button>
          ) : null}
          {!working && !item.removed ? (
            <Button size="sm" variant={ready ? "ghost" : "outline"} className="max-sm:h-11" onClick={onEdit} aria-label={`${data.canEdit ? "Change" : "Open"} ${item.content.title}`}>
              {data.canEdit ? "Change" : "Open"}
            </Button>
          ) : null}
          {data.canEdit && working ? (
            <Button size="sm" variant="ghost" loading={busy} className="max-sm:h-11" onClick={() => void run(async () => void (await stop({ companyId, setId: data.setId, itemId: item.itemId })))} aria-label={`Stop ${item.content.title}`}>
              Stop
            </Button>
          ) : null}
          {data.canEdit && !working && !ready ? (
            <Button size="sm" variant="ghost" loading={busy} className="max-sm:h-11" onClick={() => void run(async () => void (await remove({ companyId, itemId: item.itemId, removed: !item.removed })))} aria-label={`${item.removed ? "Put back" : "Take out"} ${item.content.title}`}>
              {item.removed ? "Put it back" : "Take it out"}
            </Button>
          ) : null}
        </div>
        <FormError message={error} />
      </div>
    </li>
  );
}

/** The price and the one approval. It stays at the foot of the screen, except while a form is open: then it waits below, so it never covers a field. */
function QuoteBar({ data, still }: { data: SetData; still: boolean }) {
  const { companyId } = useCompany();
  const price = useMutation(api.creativeSets.quote);
  const approve = useMutation(api.creativeSets.approve);
  const ask = useMutation(api.creativeSets.askOwner);
  const replan = useMutation(api.creativeSets.replan);
  const { busy, error, run } = useRun();
  const quote = data.quote && ["open", "checking", "expired"].includes(data.quote.state) ? data.quote : null;
  const wants = data.items.some((item) => !item.removed && !["making", "rendering", "authorizing"].includes(item.state) && (item.version === 0 || item.changed));
  if (!data.canEdit || !data.on || data.state === "authorizing" || !wants) return data.state === "authorizing" ? <p role="status" className="flex items-center gap-2 rounded-2xl bg-brand-soft px-4 py-3 text-sm font-medium text-strong"><Spinner className="size-4" /> Holding credits for every ad before any of them starts.</p> : null;
  const getPrice = () => void run(async () => void (await price({ companyId, setId: data.setId })));
  const problem = quote ? approvalProblem(quote) : null;
  return (
    <section aria-label="Price" data-quote className={cn("z-10 -mx-1 grid gap-3 rounded-[1.5rem] border border-brand-500/30 bg-card p-4 max-sm:pb-[max(1rem,env(safe-area-inset-bottom))]", !still && "sticky bottom-0 shadow-[0_-18px_40px_-30px_rgb(43_20_120/.6)] max-sm:rounded-b-none")}>
      {quote ? (
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="grid min-w-0 flex-[1_1_18rem] gap-0.5" aria-live="polite">
            {quoteWords(quote).map((line, index) => (
              <p key={line} className={index === 0 ? "text-lg font-semibold tracking-[-0.015em] text-strong tabular-nums" : "text-sm text-muted-foreground"}>
                {line}
              </p>
            ))}
            {quote.unavailable ? <p className="text-sm text-strong">{plural(quote.unavailable, "ad")} can&apos;t be made yet and {quote.unavailable === 1 ? "isn't" : "aren't"} in this price.</p> : null}
            {problem ? <p className="text-sm font-medium text-strong">{problem.words}</p> : null}
          </div>
          <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
            {quote.state === "expired" ? (
              <Button variant="primary" size="lg" loading={busy} className="max-sm:w-full" onClick={getPrice}>
                Check the price again
              </Button>
            ) : problem?.fix === "buy" ? (
              <BuyCreditsButton origin="usage" size="default" className="max-sm:w-full" />
            ) : problem?.fix === "ask" ? (
              <Button variant="primary" loading={busy} disabled={data.askedOwner !== null} className="max-sm:h-11 max-sm:w-full" onClick={() => void run(async () => void (await ask({ companyId, quoteId: quote.quoteId })))}>
                {data.askedOwner ? "The Owner has been asked" : "Ask the Owner"}
              </Button>
            ) : (
              <Button variant="primary" size="lg" loading={busy} disabled={!quote.canApprove} className="max-sm:w-full" onClick={() => void run(async () => void (await approve({ companyId, quoteId: quote.quoteId, fingerprint: quote.fingerprint })))}>
                Approve and create
              </Button>
            )}
            {(problem?.fix === "smaller" || problem?.fix === "buy" || problem?.fix === "ask") && data.mode === "full" && !data.items.some((item) => item.version > 0) ? (
              <Button variant="outline" className="max-sm:h-11 max-sm:w-full" loading={busy} onClick={() => void run(async () => { await replan({ companyId, setId: data.setId, revision: data.revision, mode: "economical" }); })}>
                Plan a lower-cost set
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">Checking the price is free and starts nothing.</p>
          <Button variant="primary" size="lg" loading={busy} className="max-sm:w-full" onClick={getPrice}>
            <Coins className="size-4" aria-hidden /> See the price
          </Button>
        </div>
      )}
      {quote ? (
        <details className="text-sm">
          <summary className="min-h-11 cursor-pointer content-center font-medium text-brand-300 sm:min-h-0">What each one costs</summary>
          <div className="max-h-[min(52vh,32rem)] overflow-auto pt-2 pr-1" tabIndex={0} role="group" aria-label="Credits for each ad">
            <table className="w-full text-left">
              <caption className="sr-only">Credits for each ad</caption>
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="pb-1 font-medium">Ad</th>
                  <th scope="col" className="pb-1 text-right font-medium">Most it can cost</th>
                </tr>
              </thead>
              <tbody>
                {quote.lines.map((line) => (
                  <tr key={line.itemId} className="border-t border-border">
                    <td className="py-1.5 pr-3 text-strong">{line.title}</td>
                    <td className="py-1.5 text-right whitespace-nowrap tabular-nums">{line.status === "ready" ? (line.credits ? n(line.credits) : "Free") : "Not included"}</td>
                  </tr>
                ))}
                <tr className="border-t border-border">
                  <td className="py-1.5 pr-3 text-muted-foreground">Planning</td>
                  <td className="py-1.5 text-right">Free</td>
                </tr>
              </tbody>
            </table>
            <p className="pt-2 text-xs text-muted-foreground">
              {quote.balance.available === null ? quote.balance.words : `${plural(quote.balance.available, "credit")} available${quote.balance.held ? `, ${n(quote.balance.held)} held for other work` : ""}.`} {n(quote.allowance.pictures.left)} of {n(quote.allowance.pictures.limit)} new pictures and {n(quote.allowance.clips.left)} of {n(quote.allowance.clips.limit)} new clips left this month. An ad that doesn&apos;t finish isn&apos;t charged. This price stands until {new Date(quote.expiresAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}.
            </p>
          </div>
        </details>
      ) : null}
      <FormError message={error} />
    </section>
  );
}

function SetPage({ setId, library, onBack, onOpen }: { setId: Id<"creativeSets">; library: LibraryAsset[]; onBack: () => void; onOpen: (setId: string) => void }) {
  const { companyId } = useCompany();
  const data = useQuery(api.creativeSets.get, { companyId, setId });
  const stop = useMutation(api.creativeSets.stop);
  const add = useMutation(api.creativeSets.addItem);
  const replan = useMutation(api.creativeSets.replan);
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState<{ itemId: string; view: "edit" | "review" } | null>(null);
  const [facts, setFacts] = useState<Brief | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  // Opening one ad moves the reader, and the keyboard, to it.
  useEffect(() => {
    if (open) top.current?.focus();
  }, [open]);
  if (data === undefined) return <Skeleton className="h-96 rounded-[1.75rem]" />;
  const assets = new Map<string, PreviewAsset>(data.assets.map((asset) => [asset.assetId, asset]));
  const brand: PreviewBrand = { name: data.brand.name, color: data.brand.color, logoAssetId: data.brief.logoAssetId ?? null };
  const shown: Shown = { data, assets, brand, library };
  const item = open ? data.items.find((row) => row.itemId === open.itemId) : undefined;
  const lineOf = (row: SetItem) => (data.quote && ["open", "checking"].includes(data.quote.state) ? data.quote.lines.find((line) => line.itemId === row.itemId) : undefined);
  const active = data.items.filter((row) => ["making", "rendering"].includes(row.state));

  if (item && open)
    return (
      <div ref={top} tabIndex={-1} className="grid gap-5 outline-none">
        <Button variant="ghost" size="sm" className="justify-self-start max-sm:h-11" onClick={() => setOpen(null)}>
          <ArrowLeft className="size-4" aria-hidden /> {data.name}
        </Button>
        <Headline over={FORMAT_WORDS[item.format].label} title={item.content.title} heading="h2" className="mb-0" />
        {open.view === "review" && item.version > 0 ? <Review key={`${item.itemId}-${item.version}`} item={item} data={data} onEdit={() => setOpen({ itemId: item.itemId, view: "edit" })} /> : <AdEditor key={`${item.itemId}-${item.revision}`} premium={data.premium} item={item} brand={brand} assets={assets} library={library} canEdit={data.canEdit && data.on} onSaved={() => setNote("Saved. The price updates when you check it.")} />}
        {note && open.view === "edit" ? <p role="status" className="text-sm text-success-foreground">{note}</p> : null}
      </div>
    );

  const kept = data.items.filter((row) => !row.removed);
  const out = data.items.filter((row) => row.removed);
  return (
    <div className="grid gap-5">
      <Button variant="ghost" size="sm" className="justify-self-start max-sm:h-11" onClick={onBack}>
        <ArrowLeft className="size-4" aria-hidden /> All sets
      </Button>
      <Headline over={data.name} title={headline(data)} className="mb-0" actions={active.length && data.canEdit ? <Button variant="outline" loading={busy} className="max-sm:h-11" onClick={() => void run(async () => setNote((await stop({ companyId, setId }))?.note ?? null))}>Stop the rest</Button> : undefined} />
      <p className="text-muted-foreground">{mixWords(kept)}{kept.length ? "." : ""}</p>
      {data.notice ? <p role="alert" className="rounded-2xl bg-warning/12 px-4 py-3 text-sm text-strong">{data.notice}</p> : null}
      {note ? <p role="status" className="text-sm text-success-foreground">{note}</p> : null}
      <FormError message={error} />
      <ul className="grid gap-3 @3xl/main:grid-cols-2" aria-label="Ads in this set">
        {kept.map((row) => (
          <AdCard key={row.itemId} item={row} shown={shown} line={lineOf(row)} onEdit={() => { setNote(null); setOpen({ itemId: row.itemId, view: "edit" }); }} onReview={() => setOpen({ itemId: row.itemId, view: "review" })} />
        ))}
      </ul>
      {out.length ? (
        <details className="rounded-2xl border border-border bg-card">
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-strong">Taken out ({out.length})</summary>
          <ul className="grid gap-3 border-t border-border p-3 @3xl/main:grid-cols-2">
            {out.map((row) => (
              <AdCard key={row.itemId} item={row} shown={shown} line={undefined} onEdit={() => undefined} onReview={() => undefined} />
            ))}
          </ul>
        </details>
      ) : null}
      {data.canEdit && data.on && data.state !== "authorizing" ? (
        <div className="flex flex-wrap items-center gap-2.5">
          <Select<Format> aria-label="Add an ad" className="max-w-56" value={null} placeholder="Add an ad…" options={FORMATS.map((format) => ({ value: format, label: FORMAT_WORDS[format].label }))} onValueChange={(format) => { if (format) void run(async () => void (await add({ companyId, setId, format }))); }} />
          {!active.length ? (
            <Button variant="ghost" className="max-sm:h-11" aria-expanded={facts !== null} onClick={() => setFacts(facts ? null : data.brief)}>
              Change the facts
            </Button>
          ) : null}
        </div>
      ) : null}
      {facts ? (
        <form
          className="grid gap-4 rounded-[1.75rem] border border-border bg-card p-4 sm:p-6"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await replan({ companyId, setId, revision: data.revision, brief: facts });
              setFacts(null);
              setNote("Planned again. Ads you already have stayed.");
            });
          }}
        >
          <BriefFields brief={facts} set={(change) => setFacts({ ...facts, ...change })} missing={new Set()} />
          <p className="text-sm text-muted-foreground">Planning again replaces the ads that aren&apos;t made yet, with your changes to them.</p>
          <Button type="submit" variant="outline" loading={busy} className="justify-self-start max-sm:h-11 max-sm:w-full">Plan again with these</Button>
        </form>
      ) : null}
      <Handoff data={data} />
      <Receipts data={data} />
      {data.origin === "suggestion" ? <p className="text-sm text-muted-foreground">A single change to an ad that ran. <button type="button" className="font-medium text-brand-300 underline-offset-2 hover:underline" onClick={() => onOpen("")}>See results</button></p> : null}
      <QuoteBar data={data} still={facts !== null} />
    </div>
  );
}

// ── Looking at what was made ─────────────────────────────────────────────────────────────────────

function Review({ item, data, onEdit }: { item: SetItem; data: SetData; onEdit: () => void }) {
  const { companyId } = useCompany();
  const adUse = useMutation(api.marketingContent.setAssetAdUse);
  const archive = useMutation(api.creative.archive);
  const { busy, error, run } = useRun();
  const files = item.outputs.map((id) => data.assets.find((asset) => asset.assetId === id)).filter((asset): asset is SetData["assets"][number] => asset !== undefined);
  const [track, setTrack] = useState<{ id: string; url: string } | null>(null);
  const spoken = files.find((file) => file.captions);
  // The words are already in the picture. The text track is there for anyone who turns it on; it stays off so they don't show twice.
  useEffect(() => {
    if (!spoken?.captions) return;
    const url = URL.createObjectURL(new Blob([spoken.captions], { type: "text/vtt" }));
    setTrack({ id: spoken.assetId, url }); // eslint-disable-line react-hooks/set-state-in-effect -- an address the browser makes, dropped below
    return () => URL.revokeObjectURL(url);
  }, [spoken?.assetId, spoken?.captions]);
  const approved = files.length > 0 && files.every((file) => file.adApproval === "approved");
  const problem = files.find((file) => file.problem)?.problem ?? null;
  const decide = (state: "approved" | "not_for_ads" | "undecided") => void run(async () => { for (const file of files) await adUse({ companyId, assetId: file.assetId, state }); });
  return (
    <div className="grid gap-5">
      <ul className="flex flex-wrap items-start gap-4" aria-label="Finished files">
        {files.map((file) => (
          <li key={file.assetId} className={cn("grid gap-2", file.ratio === "9:16" ? "w-56" : "w-64", "max-sm:w-full max-sm:max-w-72")}>
            {file.url && file.kind === "video" ? (
              <video src={file.url} controls playsInline preload="metadata" className="w-full rounded-[1.1rem] bg-black" aria-label={file.label}>
                {track ? <track kind="captions" src={track.url} srcLang="en" label="English" /> : null}
              </video>
            ) : file.url ? (
              // eslint-disable-next-line @next/next/no-img-element -- the finished file at its own shape
              <img src={file.url} alt={`${file.label}. ${[item.content.headline, item.content.offer, item.content.cta].filter(Boolean).join(". ")}`} className="w-full rounded-[1.1rem]" />
            ) : (
              <span className="grid aspect-square place-items-center rounded-[1.1rem] bg-muted text-sm text-muted-foreground">Being checked</span>
            )}
            <p className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{file.ratio}{file.slide !== null ? `, card ${file.slide + 1}` : ""} · {file.width}×{file.height}{file.durationMs ? ` · ${Math.round(file.durationMs / 1000)}s` : ""}</span>
              {file.url ? (
                <a href={file.url} download={`${file.label}.${file.kind === "video" ? "mp4" : "png"}`} className="inline-flex min-h-11 items-center gap-1 font-medium text-brand-300 underline-offset-2 hover:underline sm:min-h-0">
                  <Download className="size-3.5" aria-hidden /> Download
                </a>
              ) : null}
            </p>
          </li>
        ))}
      </ul>
      <dl className="grid gap-1 text-sm">
        <div className="flex flex-wrap gap-x-2"><dt className="text-muted-foreground">Pictures:</dt><dd className="font-medium text-strong">{sourceWords(files[0]?.provenance ?? "own")}{item.format === "narrated" ? ". The voice is synthetic" : ""}</dd></div>
        <div className="flex flex-wrap gap-x-2"><dt className="text-muted-foreground">Its code:</dt><dd className="font-medium text-strong"><code>{item.code}</code>. Put it in the ad&apos;s name to see its own results.</dd></div>
        {item.version > 1 ? <div className="flex flex-wrap gap-x-2"><dt className="text-muted-foreground">Version:</dt><dd className="font-medium text-strong">{item.version}. Earlier ones are under Pictures.</dd></div> : null}
      </dl>
      {problem ? <p role="alert" className="rounded-2xl bg-warning/12 px-4 py-3 text-sm text-strong">{problem}</p> : null}
      {item.changed ? <p className="rounded-2xl bg-brand-soft px-4 py-3 text-sm text-strong">You changed this one since. What you see is the finished version from before.</p> : null}
      <FormError message={error} />
      {data.canEdit ? (
        <div className="flex flex-wrap items-center gap-2.5">
          {approved ? (
            <>
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-success-foreground"><ShieldCheck className="size-4" aria-hidden /> Approved for ads</span>
              <Button variant="ghost" className="max-sm:h-11" loading={busy} onClick={() => decide("undecided")}>Take that back</Button>
            </>
          ) : (
            <Button variant="primary" className="max-sm:h-11 max-sm:w-full" loading={busy} disabled={problem !== null} onClick={() => decide("approved")}>
              Approve for ads
            </Button>
          )}
          {data.on ? <Button variant="outline" className="max-sm:h-11" onClick={onEdit}>Change it</Button> : null}
          <Button variant="ghost" className="max-sm:h-11" disabled={busy} onClick={() => void run(async () => { for (const file of files) await archive({ companyId, assetId: file.assetId }); })}>
            Archive
          </Button>
          <span className="text-sm text-muted-foreground">Approving publishes nothing.</span>
        </div>
      ) : null}
    </div>
  );
}

/** Finished, approved ads into a campaign's draft. A person still reviews, approves and turns on that campaign. */
function Handoff({ data }: { data: SetData }) {
  const { companyId } = useCompany();
  const campaigns = useQuery(api.marketing.campaigns, data.canEdit ? { companyId } : "skip");
  const send = useMutation(api.creativeSets.sendToCampaign);
  const { busy, error, run } = useRun();
  const [picked, setPicked] = useState<string[] | null>(null);
  const [campaignId, setCampaignId] = useState<string>("");
  const [sent, setSent] = useState<string | null>(null);
  const ready = data.items.filter((item) => item.version > 0 && item.outputs.length > 0 && item.outputs.every((id) => data.assets.find((asset) => asset.assetId === id)?.adApproval === "approved"));
  const finished = data.items.filter((item) => item.version > 0).length;
  if (!data.canEdit || !finished) return null;
  const chosen = picked ?? ready.map((item) => item.itemId);
  const open = (campaigns?.campaigns ?? []).filter((row) => row.state !== "ended" && row.state !== "archived");
  // Every card of a carousel, and the first shape of anything else.
  const files = ready.filter((item) => chosen.includes(item.itemId)).flatMap((item) => (item.format === "carousel" ? item.outputs.slice(0, item.content.shots.length) : item.outputs.slice(0, 1)));
  return (
    <section aria-labelledby="handoff" className="grid gap-3 rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-5">
      <h2 id="handoff" className="text-lg font-semibold text-strong">Use them in a campaign</h2>
      {ready.length ? (
        <>
          <fieldset className="grid gap-1.5">
            <legend className="pb-1 text-sm text-muted-foreground">Approved ads to add. The campaign stays a draft until you review and turn it on.</legend>
            {ready.map((item) => (
              <label key={item.itemId} className="flex min-h-11 items-center gap-2.5 text-sm text-strong sm:min-h-8">
                <Checkbox checked={chosen.includes(item.itemId)} onCheckedChange={(on) => setPicked(on ? [...chosen, item.itemId] : chosen.filter((id) => id !== item.itemId))} />
                {item.content.title} <span className="text-muted-foreground">({FORMAT_WORDS[item.format].label.toLowerCase()})</span>
              </label>
            ))}
          </fieldset>
          <div className="flex flex-wrap items-center gap-2.5">
            <Select aria-label="Campaign" className="max-w-72" value={campaignId} onValueChange={(next) => setCampaignId(next ?? "")} emptyLabel="A new campaign draft" placeholder="A new campaign draft" options={open.map((row) => ({ value: row.id as string, label: row.name }))} searchable="auto" />
            <Button variant="outline" loading={busy} disabled={!files.length || files.length > 10} className="max-sm:h-11 max-sm:w-full" onClick={() => void run(async () => setSent((await send({ companyId, setId: data.setId, assetIds: files, ...(campaignId ? { campaignId: campaignId as Id<"marketingCampaigns"> } : {}) })).campaignId))}>
              Add to the draft
            </Button>
          </div>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Approve the ones you like first. Open one and press Approve for ads.</p>
      )}
      {sent || data.campaign ? (
        <p role="status" className="flex flex-wrap items-center gap-1.5 text-sm text-strong">
          <CheckCircle2 className="size-4 text-success" aria-hidden /> {sent ? "Added to the draft. Nothing was published." : "In a campaign draft:"}{" "}
          <Link href={`/app/agents/marketing/campaigns/${sent ?? data.campaign!.campaignId}`} className="font-medium text-brand-300 underline-offset-2 hover:underline">
            {sent ? "Open the campaign" : data.campaign!.name}
          </Link>
        </p>
      ) : null}
      <FormError message={error} />
    </section>
  );
}

function Receipts({ data }: { data: SetData }) {
  if (!data.receipts.length) return null;
  return (
    <section aria-labelledby="receipts" className="grid gap-3">
      <h2 id="receipts" className="text-lg font-semibold text-strong">What it came to</h2>
      {data.receipts.map((receipt) => (
        <details key={receipt.quoteId} className="rounded-2xl border border-border bg-card">
          <summary className="flex min-h-12 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
            <span className="font-semibold text-strong">{receipt.notStarted ? "Not started" : receipt.held ? `${n(receipt.charged)} charged so far` : `${plural(receipt.charged, "credit")} charged`}</span>
            <span className="text-muted-foreground">
              of {n(receipt.approved)} approved{receipt.returned ? `, ${n(receipt.returned)} given back` : ""}{receipt.held ? `, ${n(receipt.held)} still held` : ""} · {new Date(receipt.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
            </span>
          </summary>
          <div className="border-t border-border px-4 py-3">
            {receipt.notice ? <p className="pb-2 text-sm text-strong">{receipt.notice}</p> : null}
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Charges for each ad</caption>
              <thead className="text-xs text-muted-foreground"><tr><th scope="col" className="pb-1 font-medium">Ad</th><th scope="col" className="pb-1 text-right font-medium">Charged</th></tr></thead>
              <tbody>
                {receipt.lines.map((line) => (
                  <tr key={line.itemId} className="border-t border-border align-top">
                    <td className="py-1.5 pr-3 text-strong">{line.title}{line.state === "returned" && line.approved ? <span className="block text-xs text-muted-foreground">Didn&apos;t finish. {plural(line.approved, "credit")} given back.</span> : null}</td>
                    <td className="py-1.5 text-right whitespace-nowrap tabular-nums">{line.state === "held" ? "Held" : line.state === "free" ? "Free" : n(line.charged)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ))}
    </section>
  );
}

// ── How they did ─────────────────────────────────────────────────────────────────────────────────

const usd = (cents: number | null) => (cents === null ? "–" : `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

function Results({ onOpen }: { onOpen: (setId: string) => void }) {
  const { companyId } = useCompany();
  const data = useQuery(api.creativeSets.results, { companyId });
  const tryIt = useMutation(api.creativeSets.trySuggestion);
  const { busy, error, run } = useRun();
  if (!data?.rows.length) return null;
  return (
    <section aria-labelledby="results" className="grid gap-3">
      <h2 id="results" className="flex items-center gap-2 text-lg font-semibold text-strong"><InsightsIcon className="size-5 text-brand-300" aria-hidden /> How your ads did</h2>
      <p className="text-sm text-muted-foreground">The last {data.days} days, for every ad alike.</p>
      {data.next ? (
        <div className="grid gap-3 rounded-[1.5rem] bg-brand-soft p-4 sm:p-5">
          <p className="flex items-center gap-2 font-semibold text-strong"><Lightbulb className="size-4 text-brand-300" aria-hidden /> Try one change</p>
          <p className="text-sm text-strong">{data.next.title}: “{data.next.from}” becomes “{data.next.to}”.</p>
          <p className="text-sm text-muted-foreground">{data.next.why}</p>
          {data.canEdit && data.on ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" loading={busy} className="max-sm:h-11 max-sm:w-full" onClick={() => void run(async () => onOpen(await tryIt({ companyId, itemId: data.next!.itemId })))}>
                Set it up
              </Button>
              <span className="text-sm text-muted-foreground">{data.next.credits === null ? "Priced before you approve it." : data.next.credits ? `About ${plural(data.next.credits, "credit")}.` : "No credits."} {data.next.note}</span>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="rounded-2xl bg-muted px-4 py-3 text-sm text-strong">{data.why}</p>
      )}
      <FormError message={error} />
      <div className="overflow-x-auto rounded-2xl border border-border bg-card">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <caption className="sr-only">Results for each finished ad over the same {data.days} days</caption>
          <thead className="text-xs text-muted-foreground"><tr>{["Ad", "Spent", "Leads", "Booked", "For each booking"].map((name, index) => <th key={name} scope="col" className={cn("px-4 py-2.5 font-medium", index && "text-right")}>{name}</th>)}</tr></thead>
          <tbody>
            {data.rows.slice(0, 20).map((row) => (
              <tr key={row.itemId} className="border-t border-border align-top">
                <td className="px-4 py-2.5"><span className="font-medium text-strong">{row.title}</span><span className="block text-xs text-muted-foreground">{row.words}</span></td>
                {row.attribution === "not_tracked" ? (
                  <td colSpan={4} className="px-4 py-2.5 text-right text-muted-foreground">Not tracked</td>
                ) : (
                  <>
                    <td className="px-4 py-2.5 text-right tabular-nums">{usd(row.spendCents)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{row.leads}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{row.booked}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{usd(row.costPerBookingCents)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Opens a set from anywhere else in Creative Studio. */
export function StartSetDoor({ onPress }: { onPress: () => void }) {
  return <Door icon={Clapperboard} title="Create a set" detail="A goal in, a whole set of ads out" onPress={onPress} />;
}

