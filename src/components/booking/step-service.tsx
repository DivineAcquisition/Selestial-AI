"use client";

/**
 * The service step, laid out as the reference's offer page: a centered heading, vertically stacked offer
 * cards with the featured one marked, a comparison a tap away, the selected card opening to its choices,
 * then the date and arrival-window picker. Every price on the page is the engine's, from the server.
 */
import { ArrowLeft, ArrowRight, CalendarBlank, CaretLeft, CaretRight, Check, Clock, Info, Minus, Moon, Plus, Sparkle, Sun, SunHorizon, X } from "@phosphor-icons/react";
import { useQuery } from "convex/react";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";

import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import { copyOf, sectionOn, useBooking, type SessionView } from "./context";
import { BottomBar, Editable, focusField, Notice, Pill, StepHeading } from "./parts";
import { TrustRow } from "./step-start";
import { openOn, pickReducer, stillNeeded } from "./schedule-state";
import { useSlow } from "./summary";
import { money, moneyExact } from "./theme";
import { Checkbox, RadioButtonGroup } from "@/components/ui/selection";
import { useStill } from "@/components/still";

type Offer = SessionView["offers"][number];

function useOffers() {
  const { def, view } = useBooking();
  return useMemo(() => {
    const out: (Offer & { pending: boolean })[] = [];
    for (const offered of def.services.offered) {
      if (offered.hidden) continue;
      const data = view?.offers.find((o) => o.serviceKey === offered.serviceKey);
      if (!data) continue;
      out.push({
        ...data,
        name: offered.displayName || data.serviceName,
        blurb: offered.blurb || data.summary,
        benefits: offered.benefits.length ? offered.benefits : data.included.slice(0, 6),
        badge: offered.badge,
        featured: def.services.featuredKey === offered.serviceKey,
        pending: false,
      });
    }
    for (const pair of def.services.pairs ?? []) {
      const data = pair.hidden ? undefined : view?.offers.find((o) => o.pair?.id === pair.id);
      if (data) out.push({ ...data, name: pair.name || data.name, blurb: pair.blurb, badge: pair.badge, pending: false });
    }
    return out;
  }, [def, view]);
}

/** Whether a choice is this card's: the same service, and the same two-visit offer or none. */
const isChoice = (offer: Pick<Offer, "serviceKey" | "pair">, picked: { serviceKey: string; pairId?: string } | null | undefined) => picked?.serviceKey === offer.serviceKey && (picked.pairId ?? null) === (offer.pair?.id ?? null);

type Outcome = Offer["outcomeFor"];

/** What is due today, in a few words, for a badge or the bar at the bottom of a phone. */
export function dueWords(outcome: Outcome | null | undefined): string | null {
  if (!outcome || outcome.kind === "needs_info") return null;
  if (outcome.dueNowCents > 0) return `${outcome.approximate ? "About " : ""}${moneyExact(outcome.dueNowCents)} due today`;
  return outcome.kind === "processing" ? "Payment processing" : "Nothing due today";
}

/** The split under a price: what is paid today, what is left and how, and what they still depend on. */
function Split({ outcome }: { outcome: Outcome }) {
  if (outcome.kind === "request" || outcome.kind === "needs_info") {
    return outcome.why ? (
      <p className="mt-1.5 text-xs font-medium text-[color:var(--bk-brand-text)]">
        {outcome.why} Nothing is reserved or due today.
      </p>
    ) : null;
  }
  const about = outcome.approximate ? "About " : "";
  return (
    <div className="mt-2 space-y-0.5 rounded-md border border-[rgb(var(--bk-brand-rgb)/0.15)] bg-[rgb(var(--bk-brand-rgb)/0.05)] px-3 py-2 text-xs">
      <div className="flex justify-between gap-3">
        <span className="text-[color:var(--bk-muted-text)]">Due today</span>
        <span className="font-semibold tabular-nums">{outcome.dueNowCents > 0 ? `${about}${moneyExact(outcome.dueNowCents)}` : "Nothing"}</span>
      </div>
      {outcome.laterCents > 0 ? (
        <div className="flex justify-between gap-3">
          <span className="min-w-0 text-[color:var(--bk-muted-text)]">Later{outcome.laterWords ? <span className="block">{outcome.laterWords}</span> : null}</span>
          <span className="font-semibold tabular-nums">{about}{moneyExact(outcome.laterCents)}</span>
        </div>
      ) : null}
      {outcome.conditional ? <p className="pt-1 text-[color:var(--bk-muted-text)]">{outcome.conditional}</p> : null}
    </div>
  );
}

function PriceLine({ offer }: { offer: Offer }) {
  // On a page that arranges a visit first, there is no price to wait for.
  const visitFirst = useBooking().def.behavior.mode === "walkthrough_request";
  if (offer.outcome === "firm" && offer.grandTotalCents !== null) {
    return (
      <div className="flex items-baseline gap-2">
        <span className="text-3xl font-extrabold tracking-tight text-[color:var(--bk-brand-text)] @3xl:text-4xl">{money(offer.grandTotalCents)}</span>
        {offer.savings ? <s className="text-base text-[color:var(--bk-muted-text)]" aria-label={`Without the offer ${money(offer.savings.wasCents)}`}>{money(offer.savings.wasCents)}</s> : null}
        <span className="text-sm text-[color:var(--bk-muted-text)]">{offer.pair ? "for both visits" : offer.plan ? `for the first ${offer.per}` : offer.pendingDate ? "before you choose a date" : `total / ${offer.per}`}</span>
      </div>
    );
  }
  if (offer.outcome === "estimate" && offer.grandTotalCents !== null) {
    return (
      <div className="flex items-baseline gap-2">
        <span className="text-3xl font-extrabold tracking-tight text-[color:var(--bk-brand-text)] @3xl:text-4xl">About {money(offer.grandTotalCents)}</span>
        <span className="text-sm text-[color:var(--bk-muted-text)]">{offer.pendingDate ? "until you choose a date" : "estimate"}</span>
      </div>
    );
  }
  if (offer.outcome === "walkthrough") return <p className="text-xl font-bold text-[color:var(--bk-brand-text)]">{offer.fromCents ? `From ${money(offer.fromCents)}` : "Priced after a walkthrough"}</p>;
  if (visitFirst) return <p className="text-sm font-medium text-[color:var(--bk-muted-text)]">Priced after a walkthrough</p>;
  return <p className="text-sm font-medium text-[color:var(--bk-muted-text)]">{offer.missing.length ? `Needs: ${offer.missing.join(", ")}` : "Choose this to see the price"}</p>;
}

function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label={label}>
      <button type="button" aria-label={`Fewer ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)} className="bk-btn-outline h-8 w-8">
        <Minus className="h-3.5 w-3.5" aria-hidden />
      </button>
      <span className="w-6 text-center text-sm font-semibold tabular-nums" aria-live="polite">
        {value}
      </span>
      <button type="button" aria-label={`More ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)} className="bk-btn-outline h-8 w-8">
        <Plus className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
}

type Picked = NonNullable<SessionView["selection"]>;

/**
 * The customer's choices on the cards, for the whole step. What was pressed last is what is on screen and what is sent
 * last: presses made while an answer is on its way are kept and sent after it, so three quick taps are three ovens and a
 * slow answer never puts an older choice back.
 */
function useChoices() {
  const { view, actions } = useBooking();
  const [draft, setDraft] = useState<Picked | null>(null);
  const [error, setError] = useState<{ picked: Picked; why: string } | null>(null);
  const waiting = useRef<Picked | null>(null);
  const sending = useRef<Promise<string[]> | null>(null);
  const shown = draft ?? view?.selection ?? null;

  const run = async (): Promise<string[]> => {
    let needs: string[] = [];
    while (waiting.current) {
      const now = waiting.current;
      const result = await actions.selectService({ serviceKey: now.serviceKey, ...(now.pairId ? { pairId: now.pairId } : {}), ...(now.firstKey && now.schedule ? { firstKey: now.firstKey } : {}), condition: now.condition, schedule: now.schedule, units: now.units, spaces: now.spaces, addOns: now.addOns, answers: now.answers });
      if (waiting.current !== now) continue;
      waiting.current = null;
      if (result.ok) needs = result.needs ?? [];
      else setError({ picked: now, why: result.why });
    }
    sending.current = null;
    setDraft(null);
    return needs;
  };
  /** Sends what is chosen now. Answers with what the card still needs once the last choice is in. */
  const send = (next: Picked): Promise<string[]> => {
    waiting.current = next;
    setDraft(next);
    setError(null);
    sending.current ??= run();
    return sending.current;
  };
  const change = (offer: Pick<Offer, "serviceKey" | "pair">, patch: Partial<Picked>) => {
    const base = waiting.current ?? view?.selection;
    return send({ ...(base && isChoice(offer, base) ? base : { serviceKey: offer.serviceKey, ...(offer.pair ? { pairId: offer.pair.id } : {}), addOns: [], answers: base?.answers ?? {} }), ...patch });
  };
  return { shown, pending: draft !== null, error, change };
}
type ChoiceState = ReturnType<typeof useChoices>;

/** Where a choice is on the page, by what the server says is still needed. */
const choiceId = (need: string) => `bk-choice-${need}`;

/** The selected card's own choices: spaces, condition, frequency, how many, extras and the service's questions. */
function Choices({ offer, choices }: { offer: Offer; choices: ChoiceState }) {
  const sel = isChoice(offer, choices.shown) ? choices.shown : null;
  const update = (patch: Partial<Picked>) => choices.change(offer, patch);
  const error = isChoice(offer, choices.error?.picked) ? choices.error!.why : null;
  if (!sel || (!error && !offer.spaces.length && !offer.unitWord && !offer.conditions.length && !offer.frequencies.length && !offer.extras.length && !offer.questions.length)) return null;
  const spaces = (id: string) => sel.spaces?.find((s) => s.id === id)?.quantity ?? 0;
  const setSpace = (id: string, quantity: number) => void update({ spaces: [...(sel.spaces ?? []).filter((s) => s.id !== id), ...(quantity > 0 ? [{ id, quantity }] : [])] });
  const qty = (id: string) => sel.addOns.find((a) => a.id === id)?.quantity ?? 0;
  const setQty = (id: string, quantity: number) => void update({ addOns: [...sel.addOns.filter((a) => a.id !== id), ...(quantity > 0 ? [{ id, quantity }] : [])] });
  const chip = (active: boolean) => cn("rounded-lg border px-3 py-2 text-xs font-medium @2xl:text-sm", active ? "border-[var(--bk-brand)] bg-[rgb(var(--bk-brand-rgb)/0.1)] text-[color:var(--bk-brand-text)]" : "border-[color:var(--bk-hairline)] text-[color:var(--bk-muted-text)] hover:border-[rgb(var(--bk-brand-rgb)/0.4)]");
  return (
    <div className="space-y-4 border-t border-[color:var(--bk-hairline)] pt-4 bk-rise" onClick={(e) => e.stopPropagation()}>
      {offer.spaces.length ? (
        <fieldset id={choiceId("spaces")} className="scroll-mt-28">
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wider text-[color:var(--bk-muted-text)]">
            What should we clean? <span className="text-red-700">*</span>
          </legend>
          <div className="grid gap-2">
            {offer.spaces.map((space) => {
              const n = spaces(space.id);
              return (
                <div key={space.id} className={cn("flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5", n > 0 ? "border-[var(--bk-brand)] bg-[rgb(var(--bk-brand-rgb)/0.05)]" : "border-[color:var(--bk-hairline)]")}>
                  <label className="flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 text-left">
                    <Checkbox checked={n > 0} onCheckedChange={(checked) => setSpace(space.id, checked ? 1 : 0)} />
                    <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{space.label}</span>
                    <span className="shrink-0 rounded-full border border-[color:var(--bk-hairline)] px-2 py-0.5 text-[10px]">
                      {money(space.priceCents)}
                      {space.max > 1 ? " each" : ""}
                    </span>
                  </label>
                  {n > 0 && space.max > 1 ? <Stepper value={n} min={0} max={space.max} label={space.label} onChange={(q) => setSpace(space.id, q)} /> : null}
                </div>
              );
            })}
          </div>
          {sel.spaces?.length ? null : <p className="mt-2 text-xs text-[color:var(--bk-muted-text)]">Choose at least one. Only the spaces you choose are cleaned and charged.</p>}
        </fieldset>
      ) : null}
      {offer.unitWord ? (
        <div id={choiceId("units")} className="flex scroll-mt-28 items-center justify-between">
          <p className="text-sm font-medium">How many {offer.unitWord}s?</p>
          <Stepper value={sel.units ?? 0} min={1} max={30} label={`${offer.unitWord}s`} onChange={(n) => void update({ units: n })} />
        </div>
      ) : null}
      {offer.conditions.length ? (
        <fieldset>
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wider text-[color:var(--bk-muted-text)]">Condition</legend>
          <RadioButtonGroup aria-label="Condition" className="grid grid-cols-2 gap-2 @2xl:grid-cols-4">
            {offer.conditions.map((c, i) => (
              <button key={c.id} type="button" role="radio" aria-checked={(sel.condition ?? offer.conditions[0].id) === c.id} onClick={() => void update({ condition: c.id })} className={chip((sel.condition ?? offer.conditions[0].id) === c.id || (!sel.condition && i === 0))}>
                {c.label}
              </button>
            ))}
          </RadioButtonGroup>
        </fieldset>
      ) : null}
      {offer.frequencies.length ? (
        <fieldset>
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wider text-[color:var(--bk-muted-text)]">How often</legend>
          <RadioButtonGroup aria-label="How often" className="flex flex-wrap gap-2">
            <button type="button" role="radio" aria-checked={!sel.schedule} onClick={() => void update({ schedule: undefined })} className={chip(!sel.schedule)}>
              One time
            </button>
            {offer.frequencies.map((f) => (
              <button key={f.schedule} type="button" role="radio" aria-checked={sel.schedule === f.schedule} onClick={() => void update({ schedule: f.schedule })} className={chip(sel.schedule === f.schedule)}>
                {f.label} · {f.discount}
              </button>
            ))}
          </RadioButtonGroup>
        </fieldset>
      ) : null}
      {offer.firsts.length && sel.schedule ? (
        <fieldset>
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wider text-[color:var(--bk-muted-text)]">The first visit</legend>
          <RadioButtonGroup aria-label="The first visit" className="flex flex-wrap gap-2">
            <button type="button" role="radio" aria-checked={!sel.firstKey} onClick={() => void update({ firstKey: undefined })} className={chip(!sel.firstKey)}>
              {offer.name}
            </button>
            {offer.firsts.map((first) => (
              <button key={first.serviceKey} type="button" role="radio" aria-checked={sel.firstKey === first.serviceKey} onClick={() => void update({ firstKey: first.serviceKey })} className={chip(sel.firstKey === first.serviceKey)}>
                Start with {first.name}
              </button>
            ))}
          </RadioButtonGroup>
        </fieldset>
      ) : null}
      {offer.extras.length ? (
        <fieldset>
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wider text-[color:var(--bk-muted-text)]">{offer.pair || offer.plan ? "Extras on the first visit" : "Extras"}</legend>
          <div className="grid gap-2">
            {offer.extras.map((x) => {
              const n = qty(x.id);
              return (
                <div key={x.id} className={cn("flex items-center justify-between rounded-lg border px-3 py-2.5", n > 0 ? "border-[var(--bk-brand)] bg-[rgb(var(--bk-brand-rgb)/0.05)]" : "border-[color:var(--bk-hairline)]")}>
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left">
                    <Checkbox checked={n > 0} disabled={x.included} onCheckedChange={(checked) => setQty(x.id, checked ? 1 : 0)} />
                    <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{x.label}</span>
                    <span className="shrink-0 rounded-full border border-[color:var(--bk-hairline)] px-2 py-0.5 text-[10px]">{x.included ? "Included" : `+${money(x.priceCents)}${x.per === "item" ? ` per ${x.itemWord ?? "item"}` : x.per === "hour" ? " per hour" : ""}`}</span>
                  </label>
                  {n > 0 && x.max > 1 ? <Stepper value={n} min={0} max={x.max} label={x.itemWord ?? x.label} onChange={(q) => setQty(x.id, q)} /> : null}
                </div>
              );
            })}
          </div>
        </fieldset>
      ) : null}
      {offer.questions.map((q) => {
        const answer = sel.answers[q.id];
        return (
          <div key={q.id} id={choiceId(`q-${q.id}`)} className="scroll-mt-28 space-y-1.5 text-left">
            <p className="text-sm font-medium">
              {q.label}
              {q.required ? <span className="text-red-700"> *</span> : null}
            </p>
            {q.kind === "choice" ? (
              <RadioButtonGroup aria-label={q.label} className="flex flex-wrap gap-2">
                {q.options.map((o) => (
                  <button key={o} type="button" role="radio" aria-checked={answer === o} className={chip(answer === o)} onClick={() => void update({ answers: { ...sel.answers, [q.id]: o } })}>
                    {o}
                  </button>
                ))}
              </RadioButtonGroup>
            ) : q.kind === "yes_no" ? (
              <RadioButtonGroup aria-label={q.label} className="flex gap-2">
                {[true, false].map((b) => (
                  <button key={String(b)} type="button" role="radio" aria-checked={answer === b} className={chip(answer === b)} onClick={() => void update({ answers: { ...sel.answers, [q.id]: b } })}>
                    {b ? "Yes" : "No"}
                  </button>
                ))}
              </RadioButtonGroup>
            ) : (
              <input className="bk-input" aria-label={q.label} inputMode={q.kind === "number" ? "numeric" : undefined} defaultValue={answer === undefined ? "" : String(answer)} onBlur={(e) => e.target.value !== "" && void update({ answers: { ...sel.answers, [q.id]: q.kind === "number" ? Number(e.target.value) : e.target.value } })} />
            )}
          </div>
        );
      })}
      {error ? <p role="alert" className="text-xs text-red-700">{error}</p> : null}
    </div>
  );
}

function OfferCard({ offer, index, choices }: { offer: Offer; index: number; choices: ChoiceState }) {
  const { view } = useBooking();
  const Name = useStill() ? "p" : "h3";
  const selected = isChoice(offer, choices.shown);
  // Pressed, and not yet the service the server has.
  const busy = selected && !isChoice(offer, view?.selection);
  const error = !selected && isChoice(offer, choices.error?.picked) ? choices.error!.why : null;
  const choose = async () => {
    if (selected) return;
    const needs = await choices.change(offer, {});
    // What this service still needs comes first; the calendar only once it has a price.
    if (needs.length) return focusField(choiceId(needs[0]!));
    window.setTimeout(() => document.getElementById("bk-schedule")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }), 120);
  };
  const card = (
    <div data-selected={selected} className={cn("bk-select-card cursor-pointer", offer.featured && "pt-1")} onClick={() => void choose()}>
      {selected ? null : null}
      <div className="space-y-4 px-5 pb-6 pt-6">
        <div className="flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-[rgb(var(--bk-brand-rgb)/0.1)] text-[color:var(--bk-brand-text)]">
            <Sparkle className="h-4 w-4" aria-hidden weight="duotone" />
          </span>
          <Pill tone={offer.outcomeFor.kind === "request" || offer.outcomeFor.kind === "needs_info" ? "muted" : "brand"}>{offer.outcomeFor.badge}</Pill>
        </div>
        <div className="text-left">
          <Editable id={offer.pair ? offer.id : `service:${offer.serviceKey}`} label={offer.pair ? "this two-visit offer" : "this service's card"}>
            <Name data-editable-text className="text-xl font-bold @3xl:text-2xl">{offer.name}</Name>
            <p data-editable-text className="text-xs text-[color:var(--bk-muted-text)] @3xl:text-sm">{offer.blurb}</p>
          </Editable>
        </div>
        <div className="text-left">
          <PriceLine offer={offer} />
          {offer.savings ? <p className="mt-1 text-xs font-medium text-emerald-800">You save {moneyExact(offer.savings.cents)}: {offer.savings.label}</p> : null}
          <Split outcome={offer.outcomeFor} />
          {offer.plan ? <p className="mt-2 text-sm font-medium">{offer.plan.then}.</p> : null}
        </div>
        {offer.pair ? (
          <ol className="grid gap-2 text-left text-sm">
            {offer.pair.visits.map((visit, i) => (
              <li key={i} className="flex items-start gap-3 rounded-lg border border-[color:var(--bk-hairline)] px-3 py-2.5">
                <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[rgb(var(--bk-brand-rgb)/0.1)] text-xs font-bold text-[color:var(--bk-brand-text)]">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium [overflow-wrap:anywhere]">{visit.name}</span>
                  <span className="block text-xs text-[color:var(--bk-muted-text)]">
                    {i === 0 ? "First visit" : `Second visit, ${offer.pair!.days} after the first`}
                    {visit.off ? ` · ${visit.off}` : ""}
                  </span>
                </span>
                {visit.totalCents !== null ? <span className="shrink-0 font-semibold tabular-nums">{money(visit.totalCents)}</span> : null}
              </li>
            ))}
          </ol>
        ) : null}
        <ul className={cn("space-y-2 text-left", offer.pair && "hidden")}>
          {offer.benefits.map((line) => (
            <li key={line} className="flex items-start gap-2 text-xs @3xl:text-sm">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--bk-brand-text)]" aria-hidden weight="bold" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
        {offer.included.length > offer.benefits.length || offer.excluded.length ? (
          <details className="text-left text-xs @3xl:text-sm" onClick={(e) => e.stopPropagation()}>
            <summary className="flex min-h-11 cursor-pointer items-center font-medium text-[color:var(--bk-brand-text)] underline underline-offset-2">See everything included ({offer.included.length})</summary>
            <ul className="mt-1 grid gap-1.5 text-[color:var(--bk-muted-text)]">
              {offer.included.map((line, i) => (
                <li key={`${i}-${line}`} className="[overflow-wrap:anywhere]">{line}</li>
              ))}
            </ul>
            {offer.excluded.length ? <p className="mt-2 text-[color:var(--bk-muted-text)]">Not included: {offer.excluded.join("; ")}.</p> : null}
          </details>
        ) : null}
        <button
          type="button"
          aria-pressed={selected}
          onClick={(e) => {
            e.stopPropagation();
            void choose();
          }}
          className={cn("h-11 w-full text-sm @3xl:text-base", selected ? "bk-btn-outline" : "bk-btn")}
        >
          {busy ? "Working…" : selected ? (
            <>
              <Check className="h-4 w-4" aria-hidden weight="bold" /> Selected
            </>
          ) : (
            <>
              Choose {offer.name} <ArrowRight className="h-4 w-4" aria-hidden />
            </>
          )}
        </button>
        {error ? <p role="alert" className="text-left text-sm text-red-700">{error}</p> : null}
        {selected ? <Choices offer={offer} choices={choices} /> : null}
      </div>
    </div>
  );
  if (!offer.featured || !offer.badge) return <div style={{ animationDelay: `${index * 40}ms` }}>{card}</div>;
  return (
    <div className="relative pt-4">
      <div className="absolute left-1/2 top-0 z-10 -translate-x-1/2">
        <Pill tone="solid" className="px-4 py-1">
          <Sparkle className="h-3 w-3" aria-hidden weight="fill" /> {offer.badge}
        </Pill>
      </div>
      {card}
    </div>
  );
}

function Comparison({ onClose }: { onClose: () => void }) {
  const { def, view } = useBooking();
  const offers = useOffers().filter((offer) => !offer.pair);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const groups = new Map<string, typeof def.services.comparison.rows>();
  for (const row of def.services.comparison.rows) groups.set(row.group || "Included", [...(groups.get(row.group || "Included") ?? []), row]);
  void view;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onClose}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="bk-compare-title" className="bk-card max-h-[90vh] w-full max-w-3xl overflow-y-auto p-5 outline-none" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 id="bk-compare-title" className="text-2xl font-semibold">{def.services.comparison.title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="bk-btn-outline h-9 w-9">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <div className="overflow-x-auto rounded-lg border border-[color:var(--bk-hairline)]">
          <table className="w-full text-sm">
            <thead className="bg-[var(--bk-muted)]">
              <tr>
                <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-[color:var(--bk-muted-text)]">What&apos;s included</th>
                {offers.map((o) => (
                  <th key={o.serviceKey} className="w-28 px-3 py-2 text-center text-[11px] font-semibold uppercase tracking-wider text-[color:var(--bk-brand-text)]">
                    {o.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...groups.entries()].map(([group, rows]) => (
                <FragmentRows key={group} group={group} rows={rows} keys={offers.map((o) => o.serviceKey)} />
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function FragmentRows({ group, rows, keys }: { group: string; rows: { label: string; included: string[] }[]; keys: string[] }) {
  return (
    <>
      <tr className="border-y border-[color:var(--bk-hairline)] bg-[rgb(var(--bk-brand-rgb)/0.03)]">
        <td colSpan={keys.length + 1} className="px-3 py-2 text-xs font-bold">
          {group}
        </td>
      </tr>
      {rows.map((row) => (
        <tr key={row.label} className="border-b border-[color:var(--bk-hairline)]">
          <td className="px-3 py-2 text-xs @3xl:text-sm">{row.label}</td>
          {keys.map((k) => (
            <td key={k} className="px-3 py-2 text-center">
              {row.included.includes(k) ? <Check className="inline h-4 w-4 text-[color:var(--bk-brand-text)]" aria-label="Included" weight="bold" /> : <X className="inline h-4 w-4 text-zinc-400" aria-label="Not included" />}
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const PERIODS = { morning: { label: "Morning", Icon: Sun }, afternoon: { label: "Afternoon", Icon: SunHorizon }, evening: { label: "Evening", Icon: Moon } } as const;

/**
 * The day on screen, the time that is reserved, and what is still missing, once for the whole step: the picker's button
 * and the bar at the bottom of a phone read the same answer and do the same thing (schedule-state.ts).
 */
export function useSchedule(visit: 1 | 2 = 1) {
  const { view, actions } = useBooking();
  const time = visit === 2 ? view?.followUp : view?.schedule;
  const reserved = time ? { date: time.date, startsAt: time.startsAt } : null;
  const [state, send] = useReducer(pickReducer, reserved, openOn);
  const waiting = useRef(false);
  const expired = view?.states?.capacity === "expired";
  const pick = async (startsAt: number) => {
    if (waiting.current) return;
    waiting.current = true;
    const press = state.press + 1;
    send({ type: "ask", startsAt });
    const result = await actions.chooseTime(startsAt, visit);
    waiting.current = false;
    send({ type: "answer", press, ok: result.ok, ...(result.ok ? {} : { why: result.why }) });
  };
  // Ticked for the words on screen, for this day: other words or another day start unticked.
  const [ticked, setTicked] = useState<string | null>(null);
  const today = visit === 1 && view?.sameDay && !expired ? view.sameDay : null;
  const words = today ? `${today.version}:${reserved?.date}` : null;
  const agreed = Boolean(today?.accepted || (words && ticked === words));
  const needed = stillNeeded(state, reserved, expired) ?? (today && !agreed ? "Please read and accept the terms for a same-day visit." : null);
  return { visit, time: time ?? null, state, reserved, expired, today, agreed, agree: (on: boolean) => setTicked(on ? words : null), sameDayVersion: today && agreed ? today.version : undefined, needed, pick, look: (date: string) => send({ type: "day", date }), say: (why: string) => send({ type: "need", why }) };
}
export type Schedule = ReturnType<typeof useSchedule>;

/** The date and arrival-window picker. Times come from capacity on the server; a full day is marked in words. */
export function SchedulePicker({ schedule, onContinue, continueLabel, busy, title, note }: { schedule: Schedule; /** Absent on the first of two visits: the second one's picker goes on. */ onContinue?: () => void; continueLabel: string; busy: boolean; title?: string; note?: string }) {
  const { token, view, company } = useBooking();
  const which = schedule.visit === 2 ? { visit: 2 as const } : {};
  const days = useQuery(api.bookingSessions.days, token ? { token, ...which } : "skip");
  const daysSlow = useSlow(Boolean(token) && days === undefined);
  const { date, asking: choosing, error } = schedule.state;
  const slots = useQuery(api.bookingSessions.slots, token && date ? { token, date, ...which } : "skip");
  // The first day that can be booked: late in a month, the current month may have none left and would look like nothing is open.
  const first = (days?.days.find((d) => d.available) ?? days?.days[0])?.date ?? null;
  const [month, setMonth] = useState<string | null>(null);
  const sameDays = useMemo(() => new Set((days?.days ?? []).filter((d) => d.sameDay).map((d) => d.date)), [days]);
  const byDate = useMemo(() => new Map((days?.days ?? []).map((d) => [d.date, d.available])), [days]);
  // A chosen day somebody else filled no longer holds the calendar on its month, unless the time on it is already theirs.
  const chosen = date && (byDate.get(date) !== false || schedule.time?.date === date) ? date : null;
  const shown = month ?? (chosen ?? first)?.slice(0, 7) ?? null;

  const months = useMemo(() => [...new Set((days?.days ?? []).map((d) => d.date.slice(0, 7)))], [days]);
  // Inside a still (src/components/still.tsx) the picker's title is not a page heading.
  const Heading = useStill() ? "p" : "h2";
  if (!view) return null;

  const grid: (string | null)[] = [];
  if (shown) {
    const [y, m] = shown.split("-").map(Number);
    const firstWeekday = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
    for (let i = 0; i < firstWeekday; i += 1) grid.push(null);
    for (let d = 1; d <= daysIn; d += 1) grid.push(`${shown}-${String(d).padStart(2, "0")}`);
  }
  const monthLabel = shown ? new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${shown}-15T12:00:00Z`)) : "";
  const mi = shown ? months.indexOf(shown) : -1;
  // A time that ran out is no longer anybody's: it can be pressed again, like any other.
  const mine = schedule.time;
  const selectedTime = schedule.expired ? null : (mine?.startsAt ?? null);
  const preferredOnly = slots?.some((s) => s.preferredOnly) ?? !days?.capacity;
  const complete = schedule.needed === null || (schedule.today !== null && stillNeeded(schedule.state, schedule.reserved, schedule.expired) === null);
  // Another day is on screen while a time is still kept: said, with a way back, so nobody thinks it moved.
  const kept = mine && !schedule.expired && date !== mine.date && choosing === null ? mine : null;
  const minutes = schedule.visit === 2 ? view.pair?.elapsedMinutes : view.quote?.elapsedMinutes;

  return (
    <Editable id="schedule" label="the date and time picker" className="bk-card overflow-hidden">
      <div className="bg-gradient-to-r from-[rgb(var(--bk-brand-rgb)/0.1)] via-[rgb(var(--bk-brand-rgb)/0.05)] to-transparent p-5 pb-4 text-left">
        <Heading className="flex items-center gap-2 text-xl font-semibold">
          <CalendarBlank className="h-5 w-5 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" /> {title ?? "Pick your date & time"}
        </Heading>
        {note ? <p className="mt-1 text-sm font-medium">{note}</p> : null}
        <p className="mt-1 text-sm text-[color:var(--bk-muted-text)]">{preferredOnly ? "Choose a preferred time. It isn't reserved: the team confirms it with you, and nothing is charged online." : "Times shown are open right now and held for you while you finish."}</p>
      </div>
      <div className="border-b border-[color:var(--bk-hairline)] p-4 @3xl:p-6">
        <div className="mb-4 flex items-center justify-between">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-[var(--bk-brand)] text-xs font-bold text-[color:var(--bk-on-brand)]">1</span> Select date
          </p>
          <div className="flex items-center gap-1">
            <button type="button" aria-label="Previous month" disabled={mi <= 0} onClick={() => setMonth(months[mi - 1])} className="grid h-8 w-8 place-items-center rounded-lg hover:bg-[var(--bk-muted)] disabled:opacity-30">
              <CaretLeft className="h-4 w-4" aria-hidden />
            </button>
            <span className="min-w-[120px] text-center text-sm font-medium" aria-live="polite">
              {monthLabel}
            </span>
            <button type="button" aria-label="Next month" disabled={mi < 0 || mi >= months.length - 1} onClick={() => setMonth(months[mi + 1])} className="grid h-8 w-8 place-items-center rounded-lg hover:bg-[var(--bk-muted)] disabled:opacity-30">
              <CaretRight className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>
        {days === undefined && daysSlow ? (
          <Notice tone="warn" title="Open times are taking longer than usual to load">
            <p>Check your connection, or reload the page. Your choices are saved.</p>
            <button type="button" onClick={() => window.location.reload()} className="bk-btn-outline mt-3 h-11 w-full">Reload</button>
          </Notice>
        ) : days && days.days.length > 0 && days.days.every((d) => !d.available) ? (
          <Notice tone="warn" title={schedule.visit === 2 ? "No times are open for the second visit" : `No times are open in the next ${view.scheduling.horizonDays} days`}>
            {schedule.visit === 2 ? "Choose another day for the first visit, or ask us. " : ""}
            {company.phone ? `Call ${company.phone}` : company.email ? `Email ${company.email}` : `Contact ${company.name}`} to find a time. Nothing has been booked or charged.
          </Notice>
        ) : days === undefined ? (
          <div className="grid grid-cols-7 gap-1" aria-busy="true">
            {Array.from({ length: 35 }, (_, i) => (
              <div key={i} className="aspect-square animate-pulse rounded-lg bg-[var(--bk-muted)] motion-reduce:animate-none" />
            ))}
          </div>
        ) : (
          <>
            <div className="mb-2 grid grid-cols-7 gap-1">
              {WEEKDAYS.map((d) => (
                <div key={d} className="py-1 text-center text-xs font-medium text-[color:var(--bk-muted-text)]">
                  {d}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {grid.map((day, i) => {
                if (!day) return <div key={`p${i}`} className="aspect-square" />;
                const available = byDate.get(day);
                const disabled = available === undefined || available === false;
                const full = available === false;
                const isSelected = day === date;
                return (
                  <button
                    key={day}
                    type="button"
                    disabled={disabled}
                    aria-pressed={isSelected}
                    aria-label={`${new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`))}${full ? ", full" : sameDays.has(day) ? ", today" : ""}`}
                    onClick={() => schedule.look(day)}
                    className={cn("relative grid aspect-square place-items-center rounded-lg text-sm font-medium transition-colors", disabled ? "cursor-not-allowed opacity-30" : "hover:bg-[rgb(var(--bk-brand-rgb)/0.1)]", isSelected && "bg-[var(--bk-brand)] text-[color:var(--bk-on-brand)] shadow-md hover:bg-[var(--bk-brand)]")}
                  >
                    {Number(day.slice(8))}
                    {sameDays.has(day) && !isSelected ? <span aria-hidden className="absolute bottom-0.5 text-[9px] font-semibold leading-none text-[color:var(--bk-brand-text)]">Today</span> : null}
                    {full && !isSelected ? <span aria-hidden className="absolute bottom-1 h-1 w-1 rounded-full bg-rose-500" /> : null}
                  </button>
                );
              })}
            </div>
            <p className="mt-3 text-[11px] text-[color:var(--bk-muted-text)]">A red dot means that day is full.</p>
          </>
        )}
      </div>
      <div id={schedule.visit === 2 ? "bk-time-2" : "bk-time"} className="scroll-mt-28 p-4 text-left @3xl:p-6">
        <p className="mb-4 flex items-center gap-2 text-sm font-semibold">
          <span className={cn("grid h-6 w-6 place-items-center rounded-full text-xs font-bold", date ? "bg-[var(--bk-brand)] text-[color:var(--bk-on-brand)]" : "bg-[var(--bk-muted)] text-[color:var(--bk-muted-text)]")}>2</span> Select arrival time
        </p>
        {!date ? (
          <div className="flex flex-col items-center py-8 text-[color:var(--bk-muted-text)]">
            <Clock className="mb-3 h-10 w-10 opacity-30" aria-hidden />
            <p className="text-sm">Select a date first to see times.</p>
          </div>
        ) : slots === undefined ? (
          <div className="grid grid-cols-4 gap-2" aria-busy="true">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="h-12 animate-pulse rounded-lg bg-[var(--bk-muted)] motion-reduce:animate-none" />
            ))}
          </div>
        ) : !slots || slots.every((s) => !s.available) ? (
          <Notice tone="warn" title="This day is full">
            Every time on this date is taken. Please choose another day.
          </Notice>
        ) : (
          <div className="space-y-4">
            {(["morning", "afternoon", "evening"] as const).map((period) => {
              const rows = slots.filter((s) => s.period === period);
              if (!rows.length) return null;
              const { label, Icon } = PERIODS[period];
              return (
                <div key={period} className="space-y-2">
                  <p className="flex items-center gap-2 text-sm font-medium text-[color:var(--bk-muted-text)]">
                    <Icon className="h-4 w-4" aria-hidden weight="duotone" /> {label}
                  </p>
                  <div className="grid grid-cols-4 gap-2 @2xl:grid-cols-5">
                    {rows.map((slot) => {
                      const isSelected = selectedTime === slot.startsAt;
                      return (
                        <button key={slot.startsAt} type="button" disabled={(!slot.available && !isSelected) || choosing !== null} aria-pressed={isSelected} aria-label={`${slot.windowLabel}${slot.available ? "" : ", taken"}`} title={slot.windowLabel} onClick={() => void schedule.pick(slot.startsAt)} className={cn("rounded-lg border px-2 py-2.5 text-sm font-medium transition-colors", isSelected ? "border-[var(--bk-brand)] bg-[var(--bk-brand)] text-[color:var(--bk-on-brand)] shadow-md" : slot.available ? "border-[color:var(--bk-hairline)] hover:border-[rgb(var(--bk-brand-rgb)/0.5)] hover:bg-[var(--bk-muted)]" : "cursor-not-allowed border-[color:var(--bk-hairline)] bg-[var(--bk-muted)] opacity-40")}>
                          {choosing === slot.startsAt ? "…" : slot.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            <p className="text-xs text-[color:var(--bk-muted-text)]">The time is when the team arrives. The visit itself takes {minutes ? `about ${Math.round((minutes / 60) * 2) / 2} hours` : "longer"}.</p>
          </div>
        )}
        {schedule.today ? <SameDayTerms schedule={schedule} /> : null}
        {error ? <p role="alert" className="mt-3 text-sm text-red-700">{error}</p> : null}
      </div>
      <div className="border-t border-[color:var(--bk-hairline)] bg-gradient-to-r from-[var(--bk-muted)] to-white p-4 @3xl:p-6">
        <div className="flex flex-col items-center justify-between gap-4 @3xl:flex-row">
          <div className="text-center text-sm @3xl:text-left">
            {complete && mine ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-center gap-2 @3xl:justify-start">
                  <Pill>
                    <CalendarBlank className="h-3.5 w-3.5" aria-hidden /> {mine.label}
                  </Pill>
                  <Pill>
                    <Clock className="h-3.5 w-3.5" aria-hidden /> {mine.windowLabel}
                  </Pill>
                </div>
                {onContinue ? <Amounts /> : <p className="text-[color:var(--bk-muted-text)]">Now choose the second visit below.</p>}
              </div>
            ) : (
              <p className="text-[color:var(--bk-muted-text)]" aria-live="polite">
                {error === schedule.needed ? null : schedule.needed}
                {kept ? (
                  <>
                    {" "}
                    {kept.preferredOnly ? "You asked for" : "Still reserved for you:"} {kept.label}.{" "}
                    <button type="button" onClick={() => schedule.look(kept.date)} className="font-medium text-[color:var(--bk-brand-text)] underline underline-offset-2">
                      Keep that day
                    </button>
                  </>
                ) : null}
              </p>
            )}
          </div>
          {/* On a phone the bar at the bottom is the one way on, and it presses the same thing. A wrapper hides this: .bk-btn sets its own display. */}
          {onContinue ? (
            <div className="hidden @3xl:block">
              <button type="button" onClick={onContinue} disabled={busy || choosing !== null} className="bk-btn h-12 min-w-[200px] px-6">
                {busy ? "Working…" : continueLabel}
                <CaretRight className="h-4 w-4" aria-hidden />
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </Editable>
  );
}

/** Today's own charge and the company's words for it, ticked before going on. */
function SameDayTerms({ schedule }: { schedule: Schedule }) {
  const { view } = useBooking();
  const charge = view?.quote?.lines.find((line) => line.key === "rush");
  return (
    <div id="bk-same-day" className="mt-4 scroll-mt-28 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
      <p className="font-semibold">This visit is today{charge ? `, with a ${moneyExact(charge.amountCents)} same-day charge in the total` : ""}.</p>
      <label className="mt-2 flex cursor-pointer items-start gap-2">
        <Checkbox className="mt-0.5 shrink-0" checked={schedule.agreed} disabled={schedule.today?.accepted} onCheckedChange={(on) => schedule.agree(on)} />
        <span className="[overflow-wrap:anywhere]">{schedule.today?.terms}</span>
      </label>
    </div>
  );
}

/** The amounts for the time that is chosen: the same ones as the card, the review and the payment. */
function Amounts() {
  const { view } = useBooking();
  const quote = view?.quote;
  if (!quote || quote.grandTotalCents === null) return null;
  const outcome = view.outcome;
  const request = outcome?.kind === "request";
  return (
    <p className="text-sm tabular-nums">
      <span className="font-semibold">
        {request ? "Price" : "Total"} {moneyExact(quote.grandTotalCents)}
      </span>
      <span className="text-[color:var(--bk-muted-text)]">
        {" · "}
        {dueWords(outcome) ?? "Nothing due today"}
        {outcome && outcome.dueNowCents > 0 && outcome.laterCents > 0 ? ` · ${moneyExact(outcome.laterCents)} later` : ""}
      </span>
    </p>
  );
}

export function ServiceStep() {
  const { def, view, actions, next, back } = useBooking();
  const copy = copyOf(def, "service").copy;
  const offers = useOffers();
  const [compare, setCompare] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const quote = view?.quote;
  const schedule = useSchedule();
  const second = useSchedule(2);
  const choices = useChoices();
  const pair = view?.selection?.pairId ? (view.pair ?? null) : null;
  const names = view?.offers.find((o) => isChoice(o, view.selection))?.pair?.visits.map((visit) => visit.name) ?? [];
  // The second calendar opens once the first time is kept, and comes into view the moment it does.
  const firstKept = pair !== null && schedule.time !== null && !schedule.expired;
  const wasKept = useRef(firstKept);
  useEffect(() => {
    if (firstKept && !wasKept.current && !view?.followUp) document.getElementById("bk-schedule-2")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    wasKept.current = firstKept;
  }, [firstKept, view?.followUp]);

  const goOn = copy.button || (view?.request ? "Continue" : "Continue with this price");

  const proceed = async () => {
    if (!view || busy || choices.pending) return;
    // Says what is still needed instead of leaving a grey button to work out.
    if (!view.selection || !quote) return setError("Choose a service first.");
    if (!view.request && quote.outcome === "incomplete") {
      const chosen = view.offers.find((o) => isChoice(o, view.selection));
      if (chosen?.needs.length) focusField(choiceId(chosen.needs[0]!));
      return setError(`We need a little more for your price: ${(chosen?.missing ?? []).join(", ") || "answer the questions on the service you chose"}.`);
    }
    const waits = schedule.needed ? schedule : pair && second.needed ? second : null;
    if (waits) {
      waits.say(waits.needed!);
      const at = waits === second ? (second.state.date ? "bk-time-2" : "bk-schedule-2") : !schedule.state.date ? "bk-schedule" : schedule.today && !schedule.agreed ? "bk-same-day" : "bk-time";
      document.getElementById(at)?.scrollIntoView({ block: at === "bk-same-day" ? "center" : "start" });
      return;
    }
    setBusy(true);
    setError(null);
    if (!view.request && quote.grandTotalCents !== null) {
      const accepted = await actions.acceptQuote({ ...quote, grandTotalCents: quote.grandTotalCents }, view.schedule?.startsAt, { sameDayVersion: schedule.sameDayVersion, followUpStartsAt: pair ? view.followUp?.startsAt : undefined });
      if (!accepted.ok) {
        setBusy(false);
        return setError(accepted.why);
      }
    }
    setBusy(false);
    next();
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 @3xl:space-y-8 @3xl:py-8">
      <StepHeading
        id="copy:service"
        title={copy.title}
        subtitle={copy.subtitle}
        size="lg"
        eyebrow={
          <div className="mb-3">
            <Pill>
              <Sparkle className="h-3.5 w-3.5" aria-hidden weight="fill" /> {def.behavior.mode === "walkthrough_request" ? "What you need" : "Prices for this property"}
            </Pill>
          </div>
        }
      />
      {sectionOn(def, "service", "promo_banner") && def.content.promo.text ? (
        <Editable id="section:promo_banner" label="the offer banner" className="mx-auto max-w-xl rounded-[var(--bk-radius)] border border-[rgb(var(--bk-brand-rgb)/0.3)] bg-[rgb(var(--bk-brand-rgb)/0.08)] p-3 text-center text-sm font-medium text-[color:var(--bk-brand-text)]">
          {def.content.promo.text}
        </Editable>
      ) : null}
      {sectionOn(def, "service", "comparison") && def.services.comparison.rows.length > 0 && offers.length > 1 ? (
        <Editable id="section:comparison" label="the comparison" className="flex justify-center">
          <button type="button" onClick={() => setCompare(true)} className="inline-flex items-center gap-1.5 rounded-full border border-[rgb(var(--bk-brand-rgb)/0.3)] bg-[rgb(var(--bk-brand-rgb)/0.04)] px-3 py-1.5 text-xs font-medium text-[color:var(--bk-brand-text)] hover:bg-[rgb(var(--bk-brand-rgb)/0.1)] @3xl:text-sm">
            <Info className="h-4 w-4" aria-hidden /> {def.services.comparison.title}
          </button>
        </Editable>
      ) : null}
      {view?.versionNotice ? <Notice tone="warn" title={view.versionNotice} /> : null}
      <div className="mx-auto grid max-w-xl gap-5 @3xl:gap-6">
        {offers.length === 0 ? <Notice tone="info" title="No services to show yet">{view ? "This page has no services that can be booked right now." : "Saving…"}</Notice> : offers.map((offer, i) => <OfferCard key={offer.id} offer={offer} index={i} choices={choices} />)}
      </div>
      {view?.selection && quote ? (
        <div id="bk-schedule" className="mx-auto max-w-4xl scroll-mt-28 bk-rise">
          {view.request && view.requestWords ? <div className="mx-auto mb-4 max-w-xl"><Notice tone="info" title={view.requestWords} /></div> : null}
          <div role="group" aria-label={pair ? "First visit" : "Date and time"}>
            <SchedulePicker schedule={schedule} onContinue={pair ? undefined : () => void proceed()} continueLabel={goOn} busy={busy || choices.pending} title={pair ? `First visit: ${names[0] ?? ""}` : undefined} />
          </div>
          {pair ? (
            <div id="bk-schedule-2" role="group" aria-label="Second visit" className="mt-6 scroll-mt-28">
              {firstKept ? (
                <SchedulePicker schedule={second} onContinue={() => void proceed()} continueLabel={goOn} busy={busy || choices.pending} title={`Second visit: ${names[1] ?? ""}`} note={`${pair.days[0]!.toUpperCase()}${pair.days.slice(1)} after ${view.schedule!.label}`} />
              ) : (
                <p className="rounded-[var(--bk-radius)] border border-dashed border-[color:var(--bk-hairline)] p-4 text-center text-sm text-[color:var(--bk-muted-text)]">Choose the first visit&apos;s time, then the second one&apos;s here, {pair.days} later.</p>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
      {error ? <div className="mx-auto max-w-xl"><Notice tone="bad" title={error} /></div> : null}
      {sectionOn(def, "service", "faq") && def.content.faqs.length ? <Faqs /> : null}
      {sectionOn(def, "service", "trust") ? <TrustRow /> : null}
      {back ? (
        <div className="hidden justify-center @3xl:flex">
          <button type="button" onClick={back} className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-[color:var(--bk-muted-text)] hover:bg-[var(--bk-muted)]">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Back
          </button>
        </div>
      ) : null}
      {compare ? <Comparison onClose={() => setCompare(false)} /> : null}
      <BottomBar onBack={back ?? undefined} onContinue={() => void proceed()} continueLabel="Continue" busy={busy || choices.pending || schedule.state.asking !== null || second.state.asking !== null} priceCents={quote?.outcome === "firm" ? quote.grandTotalCents : undefined} priceNote={dueWords(view?.outcome)} />
    </div>
  );
}

export function Faqs() {
  const { def } = useBooking();
  return (
    <Editable id="section:faq" label="questions and answers" className="mx-auto max-w-xl space-y-2">
      <h2 className="mb-2 text-center text-lg font-semibold">Questions</h2>
      {def.content.faqs.map((f) => (
        <details key={f.id} className="bk-card group p-4 text-left">
          <summary className="cursor-pointer list-none text-sm font-medium">
            <span className="flex items-center justify-between gap-2">
              {f.question}
              <Plus className="h-4 w-4 shrink-0 transition-transform group-open:rotate-45 motion-reduce:transition-none" aria-hidden />
            </span>
          </summary>
          <p className="mt-2 text-sm text-[color:var(--bk-muted-text)]">{f.answer}</p>
        </details>
      ))}
    </Editable>
  );
}
