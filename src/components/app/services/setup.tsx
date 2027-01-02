"use client";

/**
 * What a job costs the company, and what the Owner wants to keep. The first time it is one question at a time; after that it is one
 * page. These are the Owner's own numbers, never a price: they show what each price leaves. "Not sure" leaves one empty, and it is
 * listed as missing wherever it matters, never counted as nothing.
 */
import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { InheritedField } from "@/components/app/agentic";
import { Answer } from "@/components/app/agreements/look";
import { Row } from "@/components/app/buildings/look";
import { Box, H2, Pills, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { SaveIndicator } from "@/components/app/save-indicator";
import { useUnsavedWarning } from "@/components/app/settings/save-bar";
import { BuildingsIcon, Plus, ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ChoiceChips } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { messageOf } from "@/lib/app/request-error";
import { keepsSay } from "@/lib/app/service-words";
import { briefPath, centsFrom, dollarsText, SERVICES_ROOT } from "@/lib/app/services";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Costs, Pay } from "../../../../convex/lib/services/profit";
import type { Context } from "../../../../convex/lib/services/schema";
import { CATEGORIES, CATEGORY_LABELS } from "../../../../convex/lib/services/spec";
import { Big, FIG, Fold, MoneyRow, NumberRow, Sel, SwitchLine, TellSelestial, typed, Win, Words } from "./look";

type Profile = NonNullable<ReturnType<typeof useQuery<typeof api.services.profile>>>;
type Mine = Profile & { costs: Costs };
type Form = { context: Context; costs: Costs; strategy: Profile["strategy"]; positioning: Profile["positioning"]; research: boolean };
const formOf = (profile: Mine): Form => ({ context: profile.context, costs: profile.costs, strategy: profile.strategy, positioning: profile.positioning, research: profile.researchDuringSetup });
const HOME = { href: SERVICES_ROOT, label: "Services" };

/** Coverage in words, kept under the 500 characters setup stores: radii first, then ZIP codes, then a count of the rest. */
function areaWords(radii: string[], zips: string[]): string {
  const parts = [...radii, ...zips];
  for (let shown = parts.length; shown > 0; shown--) {
    const rest = parts.length - shown;
    const text = parts.slice(0, shown).join(", ") + (rest ? `, and ${rest} more ZIP code${rest === 1 ? "" : "s"}` : "");
    if (text.length <= 480) return text;
  }
  return "";
}
/** Where the company works, from Business & hours: prices follow it unless the Owner writes their own words. */
function useAreas() {
  const { companyId } = useCompany();
  const coverage = useQuery(api.coverage.view, { companyId });
  return coverage ? areaWords(coverage.radii.map((r) => `${r.miles} mi around ${r.label}`), coverage.serviceAreas) : "";
}

export function PricingSetup() {
  const { companyId } = useCompany();
  const profile = useQuery(api.services.profile, { companyId });
  if (!profile)
    return (
      <div className="grid gap-4" role="status" aria-label="Opening your costs">
        <Skeleton className="h-10 w-64 rounded-2xl" />
        <Skeleton className="h-96 rounded-3xl" />
      </div>
    );
  if (!profile.canEdit || !profile.costs)
    return (
      <div className="grid gap-4">
        <Answer back={HOME} title="Only the Owner sees this." />
        <Small>What a job costs stays with the Owner, like pay.</Small>
      </div>
    );
  const mine = profile as Mine;
  return profile.setupCompletedAt === null && !profile.costs.pay ? <Questions profile={mine} /> : <Costing profile={mine} />;
}

// ── 9.16b: the first time ────────────────────────────────────────────────────────────────────────

type PayKind = Pay["model"];
const PAY_KINDS = [{ id: "hourly", label: "An hour" }, { id: "per_visit", label: "A visit" }, { id: "revenue_share", label: "A share" }] as const;
const payOf = (kind: PayKind, value: number | null, burden: number): Pay | null => (value === null ? null : kind === "hourly" ? { model: "hourly", hourlyCents: value, burdenPercent: burden } : kind === "per_visit" ? { model: "per_visit", amountCents: value } : { model: "revenue_share", sharePercent: value });

/** One big box to type one answer in. */
function One({ label, value, onValue, money, unit, onEnter }: { label: string; value: number | null; onValue: (value: number | null) => void; money?: boolean; unit?: string; onEnter: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value === null ? "" : money ? dollarsText(value).replace(/\.00$/, "") : String(value));
  const bad = text !== null && text.trim() !== "" && (money ? centsFrom(text) === null : Number.isNaN(Number(text)));
  return (
    <span className="grid justify-items-center gap-1.5">
      <span className={cn("inline-flex h-16 items-center gap-1 rounded-2xl bg-white px-5 text-3xl font-semibold tracking-[-0.05em] shadow-[0_0_0_2px_#6838ef] dark:bg-white/10 dark:shadow-[0_0_0_2px_#a88dff]", FIG)}>
        {money ? <span aria-hidden>$</span> : null}
        <input
          aria-label={label}
          inputMode="decimal"
          autoFocus
          value={shown}
          placeholder="0"
          aria-invalid={bad || undefined}
          style={{ width: `${Math.max(2, shown.length) + 0.4}ch` }}
          onChange={(event) => {
            setText(event.target.value);
            const next = event.target.value.trim();
            if (!next) return onValue(null);
            const parsed = money ? centsFrom(next) : Number(next);
            if (parsed !== null && !Number.isNaN(parsed)) onValue(parsed);
          }}
          onKeyDown={(event) => event.key === "Enter" && !bad && (event.preventDefault(), onEnter())}
          className="h-full bg-transparent text-center outline-none placeholder:text-muted-foreground/60"
        />
        {unit ? <span className="text-xl">{unit}</span> : null}
      </span>
      {bad ? (
        <span role="alert" className="text-sm text-destructive-foreground">
          Write it like 20 or 20.50.
        </span>
      ) : null}
    </span>
  );
}

function Questions({ profile }: { profile: Mine }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const save = useMutation(api.services.saveProfile);
  const shared = useAreas();
  const { busy, error, run } = useRun();
  const [kind, setKind] = useState<PayKind>("hourly");
  const [answers, setAnswers] = useState<Record<string, number | null>>({});
  const [at, setAt] = useState(0);
  const [research, setResearch] = useState(profile.researchDuringSetup);
  const set = (key: string) => (value: number | null) => setAnswers((now) => ({ ...now, [key]: value }));
  const area = profile.context.serviceAreas.trim() || shared;
  const asked = at > 0 || Object.values(answers).some((value) => value !== null);
  const leave = useUnsavedWarning(asked, undefined, "costs");
  const questions = [
    { key: "pay", title: "What do you pay a cleaner?", money: kind !== "revenue_share", unit: kind === "revenue_share" ? "%" : undefined, extra: <Pills label="Paid by" items={PAY_KINDS} at={kind} onPick={(next) => { setKind(next); set("pay")(null); }} /> },
    ...(kind === "hourly" ? [{ key: "burden", title: "Taxes and insurance on top?", unit: "%", note: "Of their pay." }] : []),
    { key: "supplies", title: "Supplies for one visit?", money: true },
    { key: "travel", title: "Travel for one visit?", money: true, note: "Gas, or time you pay for." },
    { key: "fee", title: "What does a card payment cost you?", unit: "%", note: "Of the price." },
    { key: "keep", title: "How much do you want to keep?", unit: "%", note: "Of each price, after those costs." },
  ] as { key: string; title: string; money?: boolean; unit?: string; note?: string; extra?: ReactNode }[];
  const count = questions.length;
  const q = questions[Math.min(at, count - 1)]!;
  const last = at >= count;
  const next = () => setAt((now) => now + 1);
  const finish = () =>
    void run(async () => {
      const keep = answers.keep ?? null;
      const costs: Costs = { ...profile.costs, pay: payOf(kind, answers.pay ?? null, answers.burden ?? 0), suppliesPerVisitCents: answers.supplies ?? null, travelPerVisitCents: answers.travel ?? null, paymentFeePercent: answers.fee ?? null, floorMarginPercent: keep, targetMarginPercent: keep === null ? profile.costs.targetMarginPercent : Math.max(keep, profile.costs.targetMarginPercent ?? 0) };
      const context: Context = { ...profile.context, serviceAreas: area.slice(0, 500), compensation: costs.pay ? kind : null, unsure: [...new Set([...profile.context.unsure.filter((key) => key !== "compensation"), ...(costs.pay ? [] : ["compensation"])])] };
      const result = await save({ companyId, expectedRevision: profile.revision, context, costs, strategy: profile.strategy, positioning: profile.positioning, researchDuringSetup: research, completeSetup: true });
      if (result.research) router.push(briefPath(result.research.briefId));
      else router.push(SERVICES_ROOT);
    });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {leave}
      <Answer back={HOME} title={last ? "That’s all of them." : `${count} quick questions.`} />
      <Box trace label="Your costs" className="grid min-h-96 content-center justify-items-center gap-5 py-10 text-center">
        <Sel className="size-14" />
        {last ? (
          <>
            <h2 className="text-xl leading-tight font-semibold tracking-[-0.035em] text-balance text-strong">Now each price shows what you keep</h2>
            {area ? (
              <ul className="w-full max-w-md text-left">
                <SwitchLine label="See what others charge too" detail={`Near ${area.length > 40 ? "you" : area}. Uses 10 credits`} on={research} onChange={setResearch} />
              </ul>
            ) : null}
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="primary" size="lg" className="min-w-44" loading={busy} onClick={finish}>
                Finish
              </Button>
              <Button variant="ghost" size="lg" onClick={() => setAt(count - 1)}>
                Back
              </Button>
            </div>
          </>
        ) : (
          <>
            <div aria-live="polite">
              <p className="text-sm text-muted-foreground">
                {at + 1} of {count}
              </p>
              <h2 className="mt-1 text-xl leading-tight font-semibold tracking-[-0.035em] text-balance text-strong">{q.title}</h2>
              {q.note ? <p className="mt-1 text-muted-foreground">{q.note}</p> : null}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <One key={`${q.key}-${kind}`} label={q.title} value={answers[q.key] ?? null} onValue={set(q.key)} money={q.money} unit={q.unit} onEnter={() => (answers[q.key] ?? null) !== null && next()} />
              {q.extra}
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="primary" size="lg" className="min-w-44" disabled={(answers[q.key] ?? null) === null} onClick={next}>
                Next
              </Button>
              <Button
                variant="ghost"
                size="lg"
                onClick={() => {
                  set(q.key)(null);
                  next();
                }}
              >
                I’m not sure
              </Button>
              {at > 0 ? (
                <Button variant="ghost" size="lg" onClick={() => setAt(at - 1)}>
                  Back
                </Button>
              ) : null}
            </div>
          </>
        )}
        <FormError message={error} />
        <span aria-hidden className="flex gap-1.5">
          {questions.map((row, i) => (
            <span key={row.key} className={cn("h-1.5 rounded-full", i === at ? "w-6 bg-brand-500" : i < at ? "w-1.5 bg-brand-500/60" : "w-1.5 bg-later-soft dark:bg-white/20")} />
          ))}
        </span>
      </Box>
      <Small className="text-center">Only you see your answers. They show what each price leaves you.</Small>
    </div>
  );
}

// ── 9.16: after that ─────────────────────────────────────────────────────────────────────────────

const PAUSE_MS = 900;
type State = { kind: "saved" } | { kind: "saving" } | { kind: "unsaved" } | { kind: "error"; message: string };

/** Saves as it is typed, one save at a time, each naming the revision it started from. */
function useCosting(profile: Mine) {
  const { companyId } = useCompany();
  const save = useMutation(api.services.saveProfile);
  const [form, setForm] = useState<Form>(() => formOf(profile));
  const [state, setState] = useState<State>({ kind: "saved" });
  const [seen, setSeen] = useState(profile.revision);
  const finished = profile.setupCompletedAt !== null;
  const now = useRef({ form, revision: profile.revision });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  // Saved somewhere else, with nothing unsaved here: show it.
  if (profile.revision !== seen) {
    setSeen(profile.revision);
    if (state.kind === "saved") setForm(formOf(profile));
  }
  useEffect(() => {
    if (state.kind === "saved") now.current = { form, revision: Math.max(now.current.revision, seen) };
  }, [form, seen, state.kind]);
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const run = async () => {
      const { form: f, revision } = now.current;
      setState({ kind: "saving" });
      try {
        // The one search that comes with the first setup is only ever started by the switch at the end of the questions, never by typing here.
        const result = await save({ companyId, expectedRevision: revision, context: f.context, costs: f.costs, strategy: f.strategy, positioning: f.positioning, researchDuringSetup: finished && f.research, completeSetup: true });
        now.current.revision = result.revision;
        setState(timer.current || now.current.form !== f ? { kind: "unsaved" } : { kind: "saved" });
      } catch (error) {
        setState({ kind: "error", message: messageOf(error) });
      }
    };
    queue.current = queue.current.then(run, run);
    return queue.current;
  }, [companyId, finished, save]);
  const set = (patch: Partial<Form>) => {
    const next = { ...now.current.form, ...patch };
    now.current.form = next;
    setForm(next);
    setState({ kind: "unsaved" });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), PAUSE_MS);
  };
  const leave = useRef(flush);
  useEffect(() => {
    leave.current = flush;
  }, [flush]);
  useEffect(() => () => void (timer.current ? leave.current() : undefined), []);
  return { form, set, state, flush };
}

function Costing({ profile }: { profile: Mine }) {
  const { companyId } = useCompany();
  const { form, set, state, flush } = useCosting(profile);
  const catalog = useQuery(api.services.catalog, { companyId });
  const [about, setAbout] = useState(false);
  const { costs } = form;
  const { pay } = costs;
  const put = (patch: Partial<Costs>) => set({ costs: { ...costs, ...patch } });
  const keep = costs.floorMarginPercent;
  const says = catalog ? keepsSay(catalog) : null;
  const setKeep = (value: number) => put({ floorMarginPercent: value, targetMarginPercent: costs.targetMarginPercent === null ? value : Math.max(value, costs.targetMarginPercent) });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer
        back={HOME}
        title="What a job costs you."
        actions={
          <span className="flex items-center gap-2 text-sm">
            <SaveIndicator state={state.kind === "error" ? "attention" : state.kind} detail={state.kind === "error" ? state.message : null} className="text-sm" />
            {state.kind === "error" ? (
              <button type="button" onClick={() => void flush()} className="cursor-pointer font-semibold text-brand-700 underline underline-offset-4 dark:text-brand-300">
                Save again
              </button>
            ) : null}
          </span>
        }
      />
      <div className="grid items-start gap-4 @4xl/main:grid-cols-[minmax(0,1fr)_21rem]">
        <Box label="What a job costs" className="grid gap-4">
          <Pills
            label="Cleaners are paid"
            items={PAY_KINDS}
            at={pay?.model ?? null}
            onPick={(model) => {
              if (model === pay?.model) return;
              set({ costs: { ...costs, pay: payOf(model, 0, 0) }, context: { ...form.context, compensation: model, unsure: form.context.unsure.filter((key) => key !== "compensation") } });
            }}
          />
          <ul>
            {pay?.model === "hourly" ? (
              <>
                <MoneyRow label="Cleaner pay" detail="An hour" none="0" cents={pay.hourlyCents || null} onCents={(c) => put({ pay: { ...pay, hourlyCents: c ?? 0 } })} />
                <NumberRow label="Taxes and insurance on top" detail="Of their pay" unit="%" value={pay.burdenPercent} onValue={(v) => put({ pay: { ...pay, burdenPercent: v ?? 0 } })} />
              </>
            ) : pay?.model === "per_visit" ? (
              <MoneyRow label="Cleaner pay" detail="Each cleaner, each visit" none="0" cents={pay.amountCents || null} onCents={(c) => put({ pay: { ...pay, amountCents: c ?? 0 } })} />
            ) : pay?.model === "revenue_share" ? (
              <NumberRow label="Their share" detail="Of the price" unit="%" value={pay.sharePercent} onValue={(v) => put({ pay: { ...pay, sharePercent: v ?? 0 } })} />
            ) : null}
            <MoneyRow label="Supplies" detail="A visit" none="Not in" cents={costs.suppliesPerVisitCents} onCents={(c) => put({ suppliesPerVisitCents: c })} />
            <MoneyRow label="Travel" detail="A visit" none="Not in" cents={costs.travelPerVisitCents} onCents={(c) => put({ travelPerVisitCents: c })} />
            <NumberRow label="Card fee" detail="Of the price" unit={costs.paymentFeePercent === null ? undefined : "%"} step={0.1} none="Not in" value={costs.paymentFeePercent} onValue={(v) => put({ paymentFeePercent: v })} />
            <MoneyRow label="Rent, software, office" detail="A visit’s share of it" none="Not in" cents={costs.overheadPerVisitCents} onCents={(c) => put({ overheadPerVisitCents: c })} />
          </ul>
          <Fold icon={Plus} title="More costs" detail="Equipment, laundry and the smallest job">
            <ul>
              <MoneyRow label="Equipment" detail="A visit" none="Not in" cents={costs.equipmentPerVisitCents} onCents={(c) => put({ equipmentPerVisitCents: c })} />
              <MoneyRow label="Laundry" detail="A load" none="Not in" cents={costs.laundryPerLoadCents} onCents={(c) => put({ laundryPerLoadCents: c })} />
              <MoneyRow label="Card fee, on top" detail="Each payment" none="Not in" cents={costs.paymentFeeFixedCents} onCents={(c) => put({ paymentFeeFixedCents: c })} />
              <MoneyRow label="The smallest job you’d take" none="Any" cents={costs.minimumJobCents} onCents={(c) => put({ minimumJobCents: c })} />
            </ul>
          </Fold>
        </Box>
        <div className="grid gap-3">
          <Box trace label="What you want to keep" className="grid gap-3">
            <H2>What you want to keep</H2>
            <Big>{keep === null ? "Not set" : `${keep}%`}</Big>
            <input type="range" min={5} max={80} step={1} value={keep ?? 35} aria-label="What you want to keep of each price" aria-valuetext={`${keep ?? 35}%`} onChange={(event) => setKeep(Number(event.target.value))} className="h-6 w-full cursor-pointer accent-brand-500" />
            {says ? <Small>{says.good ? "Every live price keeps that." : `${says.title}. ${says.detail}.`}</Small> : null}
            <ul>
              <NumberRow label="What you aim for" unit={costs.targetMarginPercent === null ? undefined : "%"} max={95} value={costs.targetMarginPercent} onValue={(v) => put({ targetMarginPercent: v === null ? null : Math.max(v, keep ?? 0) })} />
            </ul>
          </Box>
          <Row icon={BuildingsIcon} title="About your business" detail="Who you clean for, where, and how you set prices" onPress={() => setAbout(true)} />
          <Row icon={ShieldCheck} title="Only you see this" detail="Never managers, staff or customers" />
        </div>
      </div>
      <TellSelestial chips={["What do others pay near us?", "What counts as overhead?"]} />
      <About open={about} onClose={() => setAbout(false)} form={form} set={set} assumptions={profile.assumptions} />
    </div>
  );
}

const WHO = [
  { value: "home", label: "Homes" },
  { value: "short_term_rental", label: "Short-term rentals" },
  { value: "property_manager", label: "Property managers" },
  { value: "commercial", label: "Offices and commercial" },
] as const;

/** What prices and price searches know about the company. "Not sure" is an answer: it is kept as one, and what is assumed instead is listed. */
function About({ open, onClose, form, set, assumptions }: { open: boolean; onClose: () => void; form: Form; set: (patch: Partial<Form>) => void; assumptions: readonly string[] }) {
  const { context } = form;
  const shared = useAreas();
  const [own, setOwn] = useState<boolean | null>(null);
  const custom = !shared || (own ?? (context.serviceAreas.trim() !== "" && context.serviceAreas.trim() !== shared));
  const put = (patch: Partial<Context>) => set({ context: { ...context, ...patch } });
  const unsure = (key: string) => context.unsure.includes(key);
  /** Answering takes "not sure" off; pressing it empties the answer. */
  const answer = (key: string, patch: Partial<Context>) => put({ ...patch, unsure: context.unsure.filter((row) => row !== key) });
  const Unsure = (key: string, empty: Partial<Context>) => (
    <button type="button" aria-pressed={unsure(key)} onClick={() => (unsure(key) ? answer(key, {}) : put({ ...empty, unsure: [...context.unsure, key] }))} className={cn("min-h-9 w-fit cursor-pointer rounded-full px-3.5 text-sm font-medium pointer-coarse:min-h-11", unsure(key) ? "bg-brand-500 text-white" : "bg-brand-500/[.08] text-strong dark:bg-brand-500/25")}>
      Not sure
    </button>
  );
  const group = "grid gap-2";
  const title = "font-semibold tracking-[-0.02em] text-strong";
  return (
    <Win
      open={open}
      onClose={onClose}
      title="About your business"
      lead="Saved as you go"
      foot={
        <Button variant="primary" size="lg" className="flex-1" onClick={onClose}>
          Done
        </Button>
      }
    >
      {shared ? (
        <InheritedField
          label="Where you work"
          shared={shared}
          sharedFrom="Business & hours"
          sharedHref="/app/settings/business"
          origin={custom ? "custom" : "company"}
          editing={custom}
          onCustomize={() => {
            setOwn(true);
            answer("serviceAreas", { serviceAreas: context.serviceAreas.trim() || shared });
          }}
          onRestore={() => {
            setOwn(false);
            answer("serviceAreas", { serviceAreas: shared });
          }}
        >
          <input aria-label="Where you work, in your own words" value={context.serviceAreas} onChange={(event) => answer("serviceAreas", { serviceAreas: event.target.value })} className={cn(typed, "h-12 px-3.5")} />
        </InheritedField>
      ) : (
        <div className={group}>
          <Words label="Where you work" value={context.serviceAreas} max={500} placeholder="Austin and Round Rock, TX" onChange={(serviceAreas) => answer("serviceAreas", { serviceAreas })} />
          {Unsure("serviceAreas", { serviceAreas: "" })}
        </div>
      )}
      <div className={group}>
        <p className={title}>Who you clean for</p>
        <ChoiceChips aria-label="Who you clean for" density="compact" options={WHO} value={context.customerKinds} onValueChange={(customerKinds) => put({ customerKinds })} />
      </div>
      <div className={group}>
        <p className={title}>Kinds of cleaning</p>
        <ChoiceChips aria-label="Kinds of cleaning" density="compact" options={CATEGORIES.map((id) => ({ value: id, label: CATEGORY_LABELS[id] }))} value={context.categories} onValueChange={(categories) => put({ categories })} />
      </div>
      <Words label="What you sell today" rows={2} value={context.currentServices} max={2000} onChange={(currentServices) => put({ currentServices })} />
      <div className={group}>
        <Words label="Usual sizes" value={context.typicalSizes} max={500} placeholder="Mostly 3 bed, 2 bath" onChange={(typicalSizes) => answer("typicalSizes", { typicalSizes })} />
        {Unsure("typicalSizes", { typicalSizes: "" })}
      </div>
      <div className={group}>
        <p className={title}>Your team</p>
        <Pills label="Your team" items={[{ id: "solo", label: "Just me" }, { id: "one_crew", label: "One crew" }, { id: "several_crews", label: "Several" }]} at={context.teamStructure} onPick={(teamStructure) => answer("teamStructure", { teamStructure })} />
        {Unsure("teamStructure", { teamStructure: null })}
      </div>
      <ul>
        <NumberRow label="Cleaners" value={context.cleaners} onValue={(cleaners) => put({ cleaners })} />
        <NumberRow label="A usual clean takes" unit={context.typicalVisitMinutes === null ? undefined : "hours"} step={0.25} none="Not in" value={context.typicalVisitMinutes === null ? null : context.typicalVisitMinutes / 60} onValue={(v) => answer("typicalVisitMinutes", { typicalVisitMinutes: v === null ? null : Math.round(v * 60) })} />
        <NumberRow label="Visits a week now" none="Not in" value={context.bookingsPerWeek} onValue={(bookingsPerWeek) => answer("bookingsPerWeek", { bookingsPerWeek })} />
        <NumberRow label="Visits a week you could take" none="Not in" value={context.capacityPerWeek} onValue={(capacityPerWeek) => answer("capacityPerWeek", { capacityPerWeek })} />
      </ul>
      <div className={group}>
        <p className={title}>How you set prices</p>
        <Pills label="How you set prices" items={[{ id: "cost_plus", label: "From my costs" }, { id: "positioning", label: "Where I sit" }, { id: "market", label: "What others charge" }]} at={form.strategy} onPick={(strategy) => set({ strategy })} />
      </div>
      <div className={group}>
        <p className={title}>Where you want to sit</p>
        <Pills label="Where you want to sit" items={[{ id: "value", label: "Good value" }, { id: "standard", label: "In the middle" }, { id: "premium", label: "The best" }]} at={form.positioning} onPick={(positioning) => set({ positioning, context: { ...context, unsure: context.unsure.filter((row) => row !== "positioning") } })} />
        <button type="button" aria-pressed={unsure("positioning")} onClick={() => set({ positioning: null, context: { ...context, unsure: unsure("positioning") ? context.unsure.filter((row) => row !== "positioning") : [...context.unsure, "positioning"] } })} className={cn("min-h-9 w-fit cursor-pointer rounded-full px-3.5 text-sm font-medium pointer-coarse:min-h-11", unsure("positioning") ? "bg-brand-500 text-white" : "bg-brand-500/[.08] text-strong dark:bg-brand-500/25")}>
          Not sure
        </button>
      </div>
      {assumptions.length ? (
        <section aria-label="What Selestial assumes" className="grid gap-1.5">
          <H2>What Selestial assumes</H2>
          {assumptions.map((line) => (
            <p key={line} className="text-[0.95rem] leading-snug text-strong">
              {line}
            </p>
          ))}
        </section>
      ) : null}
    </Win>
  );
}
