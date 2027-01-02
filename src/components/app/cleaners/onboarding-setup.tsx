"use client";

/**
 * Cleaners › Onboarding › Setup: the one editor for what future hires are asked to do. Each step holds both its
 * content (what the cleaner reads, signs or completes) and its rule (who it applies to, what it holds up, who
 * checks it, how long it lasts), in one draft that saves itself, previews exactly as the worker's page shows
 * it, and is published once after reviewing every change. Publishing reaches people added from then on; people
 * already onboarding keep the version they started, until the Owner applies the new one to them on purpose.
 *
 * Nothing here writes a live rule: the draft goes through onboardingSetup.saveDraft and publish only. The live
 * checklist (applies at once) is kept for rare corrections at /cleaners/onboarding/checklist.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { useBottomBar } from "@/components/app/layout";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { SaveIndicator } from "@/components/app/save-indicator";
import { useNow } from "@/components/app/use-now";
import { GuidedOnboarding, type GuidedView } from "@/components/cleaner/guided-onboarding";
import { ArrowLeft, ArrowRight, Check, Eye, Plus, RotateCcw, Trash2, TriangleAlert } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Disclosure, NumberField } from "@/components/ui/fields";
import { Checkbox, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { codeOf, messageOf } from "@/lib/app/request-error";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CLEANERS_PATH } from "./state";

type Setup = FunctionReturnType<typeof api.onboardingSetup.get>;
type Content = Setup["published"]["content"];
type Rule = Setup["rules"][number];
type Role = Rule["appliesTo"][number];
type Effect = Rule["effect"];

const ROLES: { id: Role; label: string; plural: string }[] = [
  { id: "contractor", label: "Contractor", plural: "contractors" },
  { id: "employee", label: "Employee", plural: "employees" },
  { id: "subcontractor", label: "Subcontractor worker", plural: "subcontractor workers" },
];
const EFFECTS: { value: Effect; label: string }[] = [
  { value: "blocks_assignments", label: "Needed before work" },
  { value: "blocks_payment", label: "Needed before pay" },
  { value: "informational", label: "Shown only" },
];
const REVIEWERS = [
  { value: "manager", label: "A manager or the Owner" },
  { value: "owner", label: "The Owner" },
] as const;
const REVIEWABLE = ["contact", "equipment", "training", "document", "custom"];

/** Which role a kind of step may apply to: contractor tax never reaches an employee, and suppliers pay their own workers. */
export function kindAllowedFor(kind: Rule["kind"], role: Role): boolean {
  if (kind === "tax") return role === "contractor";
  if (kind === "payment") return role !== "subcontractor";
  return true;
}

/** What a rule does, in plain words, for one role (server: convex/lib/cleaners/draft.ts effectWords). */
export function effectWords(rule: Pick<Rule, "effect" | "forServices" | "validForDays">): string {
  const expiry = rule.validForDays ? ` It must be renewed every ${rule.validForDays} days.` : "";
  if (rule.effect === "informational") return `Shown to them, and holds up nothing.${expiry}`;
  if (rule.effect === "blocks_payment") return `Can accept work, but isn't paid until it's done.${expiry}`;
  if (rule.forServices.length) return `Can accept other work, but needs it before ${rule.forServices.join(", ")} work.${expiry}`;
  return `Isn't offered any work until it's done.${expiry}`;
}

/** The rule as one role gets it, after that role's own settings. */
export function ruleFor(rule: Rule, role: Role): Rule {
  const own = rule.overrides?.[role];
  if (!own) return rule;
  return { ...rule, effect: own.effect ?? rule.effect, validForDays: own.validForDays === undefined ? rule.validForDays : own.validForDays === 0 ? undefined : own.validForDays, reviewer: own.reviewer ?? rule.reviewer, forServices: own.forServices ?? rule.forServices };
}

const SUPPLY_RULES = [
  { value: "advisory", label: "Dispatch is told; they can still be offered visits" },
  { value: "required_for_visit", label: "Don't offer visits that need what they are missing" },
] as const;
const SUPPLY_CATEGORIES = [
  { value: "solutions", label: "Solutions" },
  { value: "tools", label: "Tools" },
  { value: "safety", label: "Safety" },
  { value: "specialty", label: "Specialty" },
] as const;
const SUPPLY_PROVIDERS = [
  { value: "cleaner", label: "Cleaner brings" },
  { value: "company", label: "We provide" },
] as const;
const LESSON_KINDS = [
  { value: "guide", label: "Guide with questions" },
  { value: "video", label: "Video" },
] as const;


// ── The steps of the editor ──────────────────────────────────────────────────────────────────────────

type StepId = "welcome" | "agreement" | "contact" | "supplies" | "job_day" | "policies" | "pay" | "training" | "other";
const STEPS: { id: StepId; title: string; summary: string }[] = [
  { id: "welcome", title: "Welcome and support", summary: "Shown at the top of their setup" },
  { id: "agreement", title: "Agreement", summary: "What each relationship signs" },
  { id: "contact", title: "Contact and hours", summary: "Phone verification, hours, areas" },
  { id: "supplies", title: "Supplies", summary: "What they bring, what you provide" },
  { id: "job_day", title: "How your jobs work", summary: "Your job-day procedure" },
  { id: "policies", title: "Dress code and expectations", summary: "Your standards" },
  { id: "pay", title: "How you pay", summary: "Pay methods and tax" },
  { id: "training", title: "Training", summary: "Videos and guides" },
  { id: "other", title: "Documents and other steps", summary: "Insurance and the rest" },
];
/** Old links named steps by their requirement: they still open the matching step. */
const STEP_ALIASES: Record<string, StepId> = { setup: "welcome", contact: "contact", availability: "contact", service_areas: "contact", equipment: "supplies", supplies: "supplies", payment: "pay", payment_setup: "pay", tax: "pay", tax_form: "pay", training: "training", agreement: "agreement", job_day: "job_day", policies: "policies" };

function rulesOfStep(step: StepId, rules: Rule[]): Rule[] {
  const live = rules.filter((rule) => rule.status === "active");
  switch (step) {
    case "agreement":
      return live.filter((r) => r.kind === "agreement");
    case "contact":
      return live.filter((r) => r.kind === "contact" || r.kind === "availability" || r.kind === "service_areas");
    case "supplies":
      return live.filter((r) => r.kind === "equipment");
    case "job_day":
      return live.filter((r) => r.kind === "acknowledgment" && (r.guide === "jobGuide" || r.key === "job_day"));
    case "policies":
      return live.filter((r) => r.kind === "acknowledgment" && (r.guide === "expectations" || r.key === "policies"));
    case "pay":
      return live.filter((r) => r.kind === "payment" || r.kind === "tax");
    case "training":
      return live.filter((r) => r.kind === "training");
    case "other":
      return live.filter((r) => ["document", "custom", "skills"].includes(r.kind) || (r.kind === "acknowledgment" && r.guide === undefined && r.key !== "job_day" && r.key !== "policies"));
    default:
      return [];
  }
}

// ── The draft: autosaved, revision-checked ───────────────────────────────────────────────────────────

type Local = { content: Content; rules: Rule[] };
type SaveState = { kind: "saved" | "saving" | "unsaved" | "attention"; message?: string | null; conflict?: boolean };

function useDraft(data: Setup | undefined, owner: boolean) {
  const { companyId } = useCompany();
  const saveDraft = useMutation(api.onboardingSetup.saveDraft);
  const [local, setLocal] = useState<Local | null>(null);
  const [revision, setRevision] = useState<number | null>(null);
  const [state, setState] = useState<SaveState>({ kind: "saved" });
  const [problems, setProblems] = useState<string[]>([]);
  const [savedBody, setSavedBody] = useState<string | null>(null);
  const serverOf = (d: Setup): Local => ({ content: d.draft?.content ?? d.published.content, rules: d.draft?.rules ?? d.rules });

  // Start from the draft, or from what is published.
  useEffect(() => {
    if (!data || local) return;
    const start = serverOf(data);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSavedBody(JSON.stringify(start));
    setLocal(start);
    setRevision(data.draft?.revision ?? null);
    setProblems(data.draft?.problems ?? []);
  }, [data, local]);

  const dirty = Boolean(local && JSON.stringify(local) !== savedBody);
  const serverRevision = data ? (data.draft?.revision ?? null) : null;
  // Someone else saved, published or discarded. With nothing unsaved here, follow them; otherwise it's a conflict.
  const elsewhere = Boolean(data && local && serverRevision !== revision && state.kind !== "saving");
  useEffect(() => {
    if (!data || !local || !elsewhere || dirty) return;
    const next = serverOf(data);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSavedBody(JSON.stringify(next));
    setLocal(next);
    setRevision(serverRevision);
    setProblems(data.draft?.problems ?? []);
  }, [data, local, elsewhere, dirty, serverRevision]);

  const save = useCallback(
    async (over?: number | null) => {
      if (!local || !owner) return;
      const body = JSON.stringify(local);
      setState({ kind: "saving" });
      try {
        const result = await saveDraft({ companyId, content: local.content, rules: local.rules, revision: over === undefined ? revision : over });
        setSavedBody(body);
        setRevision(result.revision);
        setProblems(result.problems);
        setState({ kind: "saved" });
      } catch (error) {
        setState({ kind: "attention", message: messageOf(error), conflict: codeOf(error) === "conflict" });
      }
    },
    [local, owner, saveDraft, companyId, revision],
  );

  // Saves a moment after the last edit. A conflict waits for the Owner's choice.
  useEffect(() => {
    if (!dirty || !owner || state.kind === "saving" || state.conflict || (elsewhere && dirty)) return;
    const timer = setTimeout(() => void save(), 1200);
    return () => clearTimeout(timer);
  }, [dirty, owner, state.kind, state.conflict, elsewhere, save]);

  const loadTheirs = () => {
    if (!data) return;
    const next = serverOf(data);
    setSavedBody(JSON.stringify(next));
    setLocal(next);
    setRevision(serverRevision);
    setProblems(data.draft?.problems ?? []);
    setState({ kind: "saved" });
  };
  const reset = () => {
    setLocal(null);
    setRevision(null);
    setState({ kind: "saved" });
  };
  return { local, setLocal, revision, state, dirty, problems, conflict: state.conflict || (elsewhere && dirty), save, keepMine: () => void save(serverRevision), loadTheirs, reset };
}

// ── The editor ───────────────────────────────────────────────────────────────────────────────────────

export function OnboardingEditor({ step: asked, onStep }: { step: string | null; onStep: (step: string) => void }) {
  const { companyId, role, name, timezone } = useCompany();
  const data = useQuery(api.onboardingSetup.get, { companyId });
  const owner = role === "owner";
  const draft = useDraft(data, owner && Boolean(data?.mayEdit));
  const discard = useMutation(api.onboardingSetup.discardDraft);
  const { busy, error, run } = useRun();
  const [previewRole, setPreviewRole] = useState<Role>("contractor");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const step: StepId = (asked && (STEPS.some((s) => s.id === asked) ? (asked as StepId) : STEP_ALIASES[asked])) || "welcome";
  const index = STEPS.findIndex((s) => s.id === step);

  if (!data || !draft.local) return <Skeleton className="h-[32rem] rounded-2xl" />;
  const { content, rules } = draft.local;
  const editable = owner && data.mayEdit;
  const setContent = <K extends keyof Content>(key: K, value: Content[K]) => draft.setLocal({ content: { ...content, [key]: value }, rules });
  const setRule = (key: string, next: Rule | null) => draft.setLocal({ content, rules: next ? rules.map((r) => (r.key === key ? next : r)) : rules.filter((r) => r.key !== key) });
  const addRule = (rule: Rule) => draft.setLocal({ content, rules: [...rules, rule] });
  const hasDraft = Boolean(data.draft) || draft.dirty;
  const legacy = data.template.startingTemplate !== "guided" && !data.template.saved;
  const savedWords = data.draft ? `Draft saved ${new Date(data.draft.updatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZone: timezone })}${data.draft.updatedBy && !data.draft.mine ? ` · ${data.draft.updatedBy}` : ""}` : `Version ${data.published.version} is live`;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl white-box px-4 py-3">
        <div className="min-w-0 text-sm">
          <p className="font-medium text-strong">{data.published.version === 0 ? "Using Selestial's starting onboarding" : `Version ${data.published.version} is what new hires see`}</p>
          <p className="text-xs text-muted-foreground">{hasDraft ? "Your draft reaches nobody until you publish it." : editable ? "Edit any step: a draft starts and saves itself." : "Only the Owner changes onboarding. You can read and preview it."}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {editable ? <SaveIndicator state={draft.state.kind === "saving" ? "saving" : draft.state.kind === "attention" ? "attention" : draft.dirty ? "unsaved" : "saved"} saved={savedWords} detail={draft.state.kind === "attention" && !draft.conflict ? draft.state.message : null} /> : null}
          {draft.state.kind === "attention" && !draft.conflict ? (
            <Button variant="ghost" size="sm" onClick={() => void draft.save()}>
              <RotateCcw aria-hidden /> Retry
            </Button>
          ) : null}
          <Button variant="outline" size="sm" className="xl:hidden" onClick={() => setPreviewOpen(true)}>
            <Eye aria-hidden /> Preview
          </Button>
          {editable && data.draft ? (
            <Button variant="ghost" size="sm" onClick={() => setDiscarding(true)}>
              Discard draft
            </Button>
          ) : null}
          {editable ? (
            <Button variant="primary" size="sm" disabled={!data.draft || draft.dirty || draft.state.kind === "saving" || draft.conflict} onClick={() => setReviewing(true)}>
              Review changes
            </Button>
          ) : null}
        </div>
      </div>

      {draft.conflict ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-4 py-3 text-sm">
          <span className="flex items-start gap-2">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-brand-300" aria-hidden />
            <span>
              <span className="font-medium text-strong">{data.draft ? `${data.draft.updatedBy ?? "Another owner"} changed this draft while you were editing.` : "This draft was published or discarded while you were editing."}</span> Your edits are still here and haven&apos;t been saved.
            </span>
          </span>
          <span className="flex gap-2">
            <Button size="sm" variant="outline" onClick={draft.loadTheirs}>
              {data.draft ? "Load their version" : "Start from what's published"}
            </Button>
            <Button size="sm" variant="primary" onClick={draft.keepMine}>
              Save mine over it
            </Button>
          </span>
        </div>
      ) : null}
      {data.draft?.stale ? <p className="rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-4 py-2.5 text-sm">A new version was published, or the live checklist changed, after this draft started. Publishing is refused until you start a new draft from what&apos;s live, so nothing is undone.</p> : null}
      {legacy && editable ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-info/30 bg-info/5 px-4 py-3 text-sm">
          <span>Your company uses Selestial&apos;s earlier checklist. Compare it with the suggested guided checklist and copy what fits into this draft; you review every change before anything is published.</span>
          <Button size="sm" variant="outline" onClick={() => setSuggesting(true)}>
            Compare with suggested
          </Button>
        </div>
      ) : null}
      <FormError message={error} />
      {draft.problems.length ? (
        <div role="status" className="rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-4 py-2.5 text-sm">
          <p className="font-medium text-strong">Fix before publishing</p>
          <ul className="mt-1 list-disc ps-5 text-muted-foreground">
            {draft.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Phone: a step picker; wider: the step list. */}
      <div className="md:hidden">
        <Select aria-label="Step" value={step} options={STEPS.map((s, i) => ({ value: s.id, label: `${i + 1}. ${s.title}` }))} onValueChange={(next) => (next ? onStep(next) : undefined)} />
      </div>
      <div className="grid gap-4 md:grid-cols-[13rem_minmax(0,1fr)] xl:grid-cols-[13rem_minmax(0,1fr)_400px]">
        <nav aria-label="Onboarding steps" className="hidden md:block">
          <ol className="sticky top-4 grid gap-0.5">
            {STEPS.map((s, i) => {
              const on = s.id === step;
              const count = rulesOfStep(s.id, rules).length;
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    aria-current={on ? "step" : undefined}
                    onClick={() => onStep(s.id)}
                    className={cn("grid w-full grid-cols-[1.25rem_1fr] gap-x-2 rounded-lg px-2.5 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-brand-500", on ? "bg-brand-soft text-strong shadow-[inset_2px_0_0_var(--color-brand-500)]" : "text-muted-foreground hover:bg-state-hover hover:text-strong")}
                  >
                    <span className="text-xs font-semibold tabular-nums">{i + 1}</span>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{s.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">{s.id === "welcome" ? s.summary : count ? `${count} rule${count === 1 ? "" : "s"}` : s.summary}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          {owner ? (
            <div className="mt-4 grid gap-1 border-t border-border pt-3 text-xs">
              <button type="button" className="text-left font-medium text-muted-foreground hover:text-strong" onClick={() => setSuggesting(true)}>
                Compare with suggested checklist
              </button>
              <button type="button" className="text-left font-medium text-muted-foreground hover:text-strong" onClick={() => setApplying(true)}>
                Apply the published version to existing people
              </button>
              <Link href={`${CLEANERS_PATH}/onboarding/checklist`} className="font-medium text-muted-foreground hover:text-strong">
                Live checklist (applies at once)
              </Link>
            </div>
          ) : null}
        </nav>

        <div className="grid min-w-0 content-start gap-4 pb-20 md:pb-0">
          <StepContent step={step} data={data} content={content} editable={editable} company={name} setContent={setContent} />
          <StepRules step={step} rules={rules} all={rules} data={data} editable={editable} onChange={setRule} onAdd={addRule} />
          <History data={data} />
        </div>

        <aside aria-label="Preview" className="hidden xl:block">
          <div className="sticky top-4">
            <Preview content={content} rules={rules} data={data} company={name} role={previewRole} onRole={setPreviewRole} />
          </div>
        </aside>
      </div>

      {/* Phone: sticky back and next. */}
      <PhoneBar>
        <Button variant="ghost" size="sm" disabled={index === 0} onClick={() => onStep(STEPS[index - 1].id)}>
          <ArrowLeft aria-hidden /> Back
        </Button>
        <Button variant="outline" size="sm" onClick={() => setPreviewOpen(true)}>
          <Eye aria-hidden /> Preview
        </Button>
        <Button variant="ghost" size="sm" disabled={index === STEPS.length - 1} onClick={() => onStep(STEPS[index + 1].id)}>
          Next <ArrowRight aria-hidden />
        </Button>
      </PhoneBar>

      {previewOpen ? (
        <Modal open onClose={() => setPreviewOpen(false)} title="Preview" description="Exactly what a new worker's page shows, from this draft. Nothing is sent.">
          <Preview content={content} rules={rules} data={data} company={name} role={previewRole} onRole={setPreviewRole} />
        </Modal>
      ) : null}
      {reviewing ? <ReviewDialog data={data} revision={draft.revision} onClose={() => setReviewing(false)} onPublished={() => { draft.reset(); setReviewing(false); setApplying(true); }} /> : null}
      {applying ? <ApplyDialog onClose={() => setApplying(false)} /> : null}
      {suggesting ? <SuggestDialog data={data} rules={rules} onClose={() => setSuggesting(false)} onCopy={(picked) => { draft.setLocal({ content, rules: [...rules, ...picked] }); setSuggesting(false); }} /> : null}
      {discarding ? (
        <Modal open onClose={() => setDiscarding(false)} title="Discard this draft?" description="Every unpublished change to content and rules is removed, for every owner. What's published stays exactly as it is.">
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDiscarding(false)}>
              Keep the draft
            </Button>
            <Button
              variant="destructive"
              loading={busy}
              onClick={() =>
                void run(async () => {
                  await discard({ companyId, revision: draft.revision ?? undefined });
                  draft.reset();
                  setDiscarding(false);
                })
              }
            >
              Discard draft
            </Button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function StepContent({ step, data, content, editable, company, setContent }: { step: StepId; data: Setup; content: Content; editable: boolean; company: string; setContent: <K extends keyof Content>(key: K, value: Content[K]) => void }) {
  const owner = editable;
  const set = setContent;
  switch (step) {
    case "welcome":
      return (
        <Section title="Welcome and support" description="Shown at the top of every new worker's setup.">
          <Field label="Welcome message (optional)">
            <TextArea value={content.welcome ?? ""} disabled={!owner} onChange={(event) => set("welcome", event.target.value || undefined)} placeholder={`A few short steps to get you ready to work with ${company.replace(/\.$/, "")}.`} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Support phone">
              <TextInput value={content.support.phone ?? ""} disabled={!owner} onChange={(event) => set("support", { ...content.support, phone: event.target.value || undefined })} />
            </Field>
            <Field label="Support email">
              <TextInput value={content.support.email ?? ""} disabled={!owner} onChange={(event) => set("support", { ...content.support, email: event.target.value || undefined })} />
            </Field>
            <Field label="Hours">
              <TextInput value={content.support.hours ?? ""} disabled={!owner} placeholder="Mon–Fri, 8am–5pm" onChange={(event) => set("support", { ...content.support, hours: event.target.value || undefined })} />
            </Field>
          </div>
        </Section>
      );
    case "agreement":
      return (
        <Section title="Agreement" description="Which approved agreement each relationship signs. Each signature stays tied to the person, their relationship and the exact version they signed. Employees never sign a contractor agreement.">
          <div className="grid gap-3 sm:grid-cols-2">
            {(["contractor", "employee"] as const).map((engagement) => (
              <Field key={engagement} label={engagement === "contractor" ? "Independent contractors sign" : "Employees sign"}>
                <Select disabled={!owner} value={content.agreementTypes[engagement] ?? ""} emptyLabel="Any working agreement" placeholder="Any working agreement" options={data.agreementTypes.map((type) => ({ value: type.key, label: type.label }))} onValueChange={(next) => set("agreementTypes", { ...content.agreementTypes, [engagement]: next ?? undefined })} />
              </Field>
            ))}
          </div>
        </Section>
      );
    case "contact":
      return (
        <Section title="Contact and hours" description="They confirm their phone with a one-time code, then their details, weekly hours and service areas. Phone verification can't be turned off: offers and reminders depend on it.">
          <p className="text-sm text-muted-foreground">Nothing to write here. What each part holds up is set below.</p>
        </Section>
      );
    case "supplies":
      return (
        <Section title="Supplies" description="What cleaners bring, what you provide, and specialty equipment for particular services. A truthful checklist completes the step whatever is missing.">
          <Field label="When someone is missing a required supply">
            <Select disabled={!owner} value={content.supplies.rule} options={SUPPLY_RULES} onValueChange={(next) => (next ? set("supplies", { ...content.supplies, rule: next }) : undefined)} />
          </Field>
          <ul className="grid gap-2">
            {content.supplies.items.map((item, i) => {
              const update = (patch: Partial<typeof item>) => set("supplies", { ...content.supplies, items: content.supplies.items.map((row, j) => (j === i ? { ...row, ...patch } : row)) });
              return (
                <li key={`${item.id}-${i}`} className="grid gap-2 rounded-xl border border-border p-3 sm:grid-cols-[1.4fr_1fr_1fr_auto_auto] sm:items-center">
                  <TextInput aria-label="Item" value={item.label} disabled={!owner} onChange={(event) => update({ label: event.target.value })} />
                  <Select aria-label="Category" disabled={!owner} value={item.category} options={SUPPLY_CATEGORIES} onValueChange={(next) => (next ? update({ category: next }) : undefined)} />
                  <Select aria-label="Who provides it" disabled={!owner} value={item.provider} options={SUPPLY_PROVIDERS} onValueChange={(next) => (next ? update({ provider: next }) : undefined)} />
                  <label className="flex min-h-11 items-center gap-2 text-sm">
                    <Checkbox checked={item.required} disabled={!owner} onCheckedChange={(next) => update({ required: next })} /> Required
                  </label>
                  {owner ? (
                    <Button variant="ghost" size="sm" aria-label={`Remove ${item.label}`} onClick={() => set("supplies", { ...content.supplies, items: content.supplies.items.filter((_, j) => j !== i) })}>
                      <Trash2 aria-hidden />
                    </Button>
                  ) : null}
                  <Disclosure variant="plain" title="Only for some services" summary={item.forServices.length ? item.forServices.join(", ") : "Every job"}>
                    <TextInput aria-label="Only for services" placeholder="Every job" value={item.forServices.join(", ")} disabled={!owner} onChange={(event) => update({ forServices: event.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} />
                  </Disclosure>
                </li>
              );
            })}
          </ul>
          {owner ? (
            <Button variant="outline" size="sm" onClick={() => set("supplies", { ...content.supplies, items: [...content.supplies.items, { id: "", label: "New item", category: "tools", provider: "cleaner", forServices: [], required: false }] })}>
              <Plus aria-hidden /> Add an item
            </Button>
          ) : null}
        </Section>
      );
    case "job_day":
      return <GuideEditor title="How your jobs work" description="Your job-day procedure, offer to earnings. They tick to confirm; opening it doesn't count." guide={content.jobGuide} owner={owner} onChange={(guide) => set("jobGuide", guide)} />;
    case "policies":
      return <GuideEditor title="Dress code and expectations" description="Your standards for every job, with an optional image. They agree explicitly." guide={content.expectations} owner={owner} onChange={(guide) => set("expectations", guide)} />;
    case "pay":
      return (
        <Section title="How you pay" description="Only methods Team Pay can record. Choosing one records a preference that you confirm before the first payment. Selestial never asks for or stores bank account numbers.">
          <div className="flex flex-wrap gap-2">
            {data.payMethods.map((method) => {
              const on = content.payment.methods.includes(method.id as Content["payment"]["methods"][number]);
              return (
                <label key={method.id} className={cn("flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm", on ? "border-brand-500 bg-brand-500/5" : "border-border")}>
                  <Checkbox checked={on} disabled={!owner} onCheckedChange={(next) => set("payment", { ...content.payment, methods: next ? [...content.payment.methods, method.id as Content["payment"]["methods"][number]] : content.payment.methods.filter((m) => m !== method.id) })} />
                  {method.label}
                </label>
              );
            })}
          </div>
          <Field label="Pay schedule, in your words">
            <TextArea value={content.payment.schedule} disabled={!owner} onChange={(event) => set("payment", { ...content.payment, schedule: event.target.value })} />
          </Field>
          <Field label="Anything else about getting paid (optional)">
            <TextInput value={content.payment.instructions ?? ""} disabled={!owner} onChange={(event) => set("payment", { ...content.payment, instructions: event.target.value || undefined })} />
          </Field>
          <p className="text-xs text-muted-foreground">Contractors at a US company give W-9 details inside this step after a one-time code and certify them themselves. Employees are never asked for contractor tax details.</p>
        </Section>
      );
    case "training":
      return <TrainingEditor content={content} owner={owner} onChange={(training) => set("training", training)} />;
    case "other":
      return (
        <Section title="Documents and other steps" description="Ask for an outside document only when you genuinely need one, such as an insurance certificate. Each is checked by a person.">
          <p className="text-sm text-muted-foreground">Add one below. Its rule says who it applies to and what it holds up.</p>
        </Section>
      );
  }
}

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3 rounded-3xl white-box p-4 sm:p-5">
      <div>
        <h2 className="text-base font-semibold text-strong">{title}</h2>
        {description ? <p className="mt-0.5 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}


function GuideEditor({ title, description, guide, owner, onChange }: { title: string; description: string; guide: Content["jobGuide"]; owner: boolean; onChange: (guide: Content["jobGuide"]) => void }) {
  return (
    <Section title={title} description={description}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Title">
          <TextInput value={guide.title} disabled={!owner} onChange={(event) => onChange({ ...guide, title: event.target.value })} />
        </Field>
        <Field label="Image address (optional, https)" hint="Its words must also be in the sections below.">
          <TextInput value={guide.imageUrl ?? ""} disabled={!owner} onChange={(event) => onChange({ ...guide, imageUrl: event.target.value || undefined })} />
        </Field>
      </div>
      <Field label="Introduction">
        <TextArea value={guide.intro} disabled={!owner} onChange={(event) => onChange({ ...guide, intro: event.target.value })} />
      </Field>
      <ol className="grid gap-2">
        {guide.sections.map((section, index) => (
          <li key={index} className="grid gap-2 rounded-xl border border-border p-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-muted-foreground">{index + 1}</span>
              <TextInput aria-label="Section title" value={section.title} disabled={!owner} onChange={(event) => onChange({ ...guide, sections: guide.sections.map((row, i) => (i === index ? { ...row, title: event.target.value } : row)) })} />
              {owner ? (
                <Button variant="ghost" size="xs" aria-label="Remove section" onClick={() => onChange({ ...guide, sections: guide.sections.filter((_, i) => i !== index) })}>
                  <Trash2 aria-hidden />
                </Button>
              ) : null}
            </div>
            <TextArea aria-label="Section text" value={section.body} disabled={!owner} onChange={(event) => onChange({ ...guide, sections: guide.sections.map((row, i) => (i === index ? { ...row, body: event.target.value } : row)) })} />
          </li>
        ))}
      </ol>
      {owner ? (
        <Button variant="outline" size="sm" onClick={() => onChange({ ...guide, sections: [...guide.sections, { title: "New section", body: "" }] })}>
          <Plus aria-hidden /> Add a section
        </Button>
      ) : null}
      <Field label="What they tick to agree">
        <TextInput value={guide.agreeLabel} disabled={!owner} onChange={(event) => onChange({ ...guide, agreeLabel: event.target.value })} />
      </Field>
    </Section>
  );
}

function lessonSummary(lesson: Content["training"]["modules"][number]): string {
  if (lesson.kind === "video") return lesson.videoUrl ? "Video address set" : "No video address yet";
  const sections = lesson.sections ?? [];
  const questions = sections.filter((section) => section.check).length;
  return `${sections.length} section${sections.length === 1 ? "" : "s"}${questions ? ` · ${questions} with a question` : ""}`;
}

function TrainingEditor({ content, owner, onChange }: { content: Content; owner: boolean; onChange: (training: Content["training"]) => void }) {
  const modules = content.training.modules;
  const update = (index: number, patch: Partial<(typeof modules)[number]>) => onChange({ modules: modules.map((row, i) => (i === index ? { ...row, ...patch } : row)) });
  return (
    <Section title="7. Training" description="Required and optional modules. A video counts only when watched to the end; a guide only when every section is read and its questions answered.">
      <ul className="grid gap-3">
        {modules.map((lesson, index) => (
          <li key={`${lesson.key}-${index}`} className="grid gap-2 rounded-xl border border-border p-3">
            <div className="grid gap-2 sm:grid-cols-[2fr_1fr_auto_auto] sm:items-center">
              <TextInput aria-label="Module title" value={lesson.title} disabled={!owner} onChange={(event) => update(index, { title: event.target.value })} />
              <Select aria-label="Kind" disabled={!owner} value={lesson.kind} options={LESSON_KINDS} onValueChange={(kind) => (kind ? update(index, { kind, sections: kind === "guide" ? (lesson.sections ?? [{ title: "Section 1", body: "" }]) : undefined }) : undefined)} />
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={lesson.required} disabled={!owner} onCheckedChange={(next) => update(index, { required: next })} /> Required
              </label>
              {owner ? (
                <Button variant="ghost" size="xs" aria-label={`Remove ${lesson.title}`} onClick={() => onChange({ modules: modules.filter((_, i) => i !== index) })}>
                  <Trash2 aria-hidden />
                </Button>
              ) : null}
            </div>
            <Disclosure variant="plain" title={lesson.kind === "video" ? "Video" : "Sections and questions"} summary={lessonSummary(lesson)} defaultOpen={lesson.kind === "video" ? !lesson.videoUrl : !(lesson.sections ?? []).length}>
              {lesson.kind === "video" ? (
                <Field label="Video file address (https, .mp4 or .webm)">
                  <TextInput value={lesson.videoUrl ?? ""} disabled={!owner} onChange={(event) => update(index, { videoUrl: event.target.value })} />
                </Field>
              ) : (
                <ol className="grid gap-2">
                  {(lesson.sections ?? []).map((section, s) => (
                    <li key={s} className="grid gap-1.5 rounded-lg bg-muted/40 p-2">
                      <TextInput aria-label="Section title" value={section.title} disabled={!owner} onChange={(event) => update(index, { sections: lesson.sections!.map((row, i) => (i === s ? { ...row, title: event.target.value } : row)) })} />
                      <TextArea aria-label="Section text" value={section.body} disabled={!owner} onChange={(event) => update(index, { sections: lesson.sections!.map((row, i) => (i === s ? { ...row, body: event.target.value } : row)) })} />
                      {section.check ? <p className="text-xs text-muted-foreground">Question: {section.check.question}</p> : null}
                    </li>
                  ))}
                  {owner ? (
                    <Button variant="ghost" size="xs" onClick={() => update(index, { sections: [...(lesson.sections ?? []), { title: "New section", body: "" }] })}>
                      <Plus aria-hidden /> Add a section
                    </Button>
                  ) : null}
                </ol>
              )}
            </Disclosure>
          </li>
        ))}
      </ul>
      {owner ? (
        <Button variant="outline" size="sm" onClick={() => onChange({ modules: [...modules, { key: "", title: "New module", kind: "video", required: true, videoUrl: "" }] })}>
          <Plus aria-hidden /> Add a lesson
        </Button>
      ) : null}
      <p className="text-xs text-muted-foreground">A certificate issued by someone else (for example, a safety course) is a document requirement in the checklist, not a module.</p>
    </Section>
  );
}


// ── Rules, beside the content they belong to ─────────────────────────────────────────────────────────

const KIND_WORDS: Record<string, string> = { agreement: "Signature", contact: "Phone and details", availability: "Weekly hours", service_areas: "Service areas", equipment: "Supplies checklist", acknowledgment: "Read and agree", payment: "Pay method", tax: "Contractor tax form (inside pay)", training: "Training", document: "Document upload", custom: "Document upload", skills: "Skills proof" };

function StepRules({ step, rules, all, data, editable, onChange, onAdd }: { step: StepId; rules: Rule[]; all: Rule[]; data: Setup; editable: boolean; onChange: (key: string, next: Rule | null) => void; onAdd: (rule: Rule) => void }) {
  if (step === "welcome") return null;
  const shown = rulesOfStep(step, rules);
  return (
    <section aria-label="What this step holds up" className="grid gap-3 rounded-3xl white-box p-4 sm:p-5">
      <div>
        <h3 className="text-base font-semibold text-strong">Who it&apos;s for and what it holds up</h3>
        <p className="mt-0.5 text-sm text-muted-foreground">Set once for everyone, then differently for one kind of worker where needed. A change for one kind never reaches another.</p>
      </div>
      {shown.length === 0 ? <p className="text-sm text-muted-foreground">{step === "other" ? "No document steps." : "This step isn't asked of anyone."}</p> : null}
      <ul className="grid gap-3">
        {shown.map((rule) => (
          <RuleEditor key={rule.key} rule={rule} data={data} editable={editable} onChange={(next) => onChange(rule.key, next)} removable={step === "other"} />
        ))}
      </ul>
      {editable && step === "other" ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            onAdd({ key: `doc_${Date.now().toString(36)}`, label: "Insurance certificate", kind: "document", effect: "blocks_assignments", appliesTo: ["contractor"], reviewer: "manager", forServices: [], cleanerCompletes: true, officeReview: true, order: Math.max(0, ...all.map((r) => r.order)) + 1, status: "active" })
          }
        >
          <Plus aria-hidden /> Add a document step
        </Button>
      ) : null}
    </section>
  );
}

/** A typed number of days, or nothing while the box is empty or not yet a whole number. */
const asDays = (text: string) => (text.trim() && Number.isInteger(Number(text)) ? Number(text) : undefined);

function RuleEditor({ rule, data, editable, onChange, removable }: { rule: Rule; data: Setup; editable: boolean; onChange: (next: Rule | null) => void; removable: boolean }) {
  const fixedEffect = rule.kind === "tax" || rule.kind === "payment";
  const set = (patch: Partial<Rule>) => onChange({ ...rule, ...patch });
  const setOverride = (role: Role, patch: NonNullable<NonNullable<Rule["overrides"]>[Role]> | null) => {
    const overrides = { ...(rule.overrides ?? {}) };
    if (patch && Object.values(patch).some((value) => value !== undefined)) overrides[role] = patch;
    else delete overrides[role];
    set({ overrides: Object.keys(overrides).length ? overrides : undefined });
  };
  const live = data.rules.find((r) => r.key === rule.key);
  const changed = !live || JSON.stringify(live) !== JSON.stringify(rule);
  return (
    <li className={cn("grid gap-3 rounded-xl border p-3", changed ? "border-brand-500/40" : "border-border")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {removable && editable ? <TextInput aria-label="Step name" value={rule.label} onChange={(event) => set({ label: event.target.value })} /> : <p className="font-medium text-strong">{rule.label}</p>}
          <p className="text-xs text-muted-foreground">
            {KIND_WORDS[rule.kind] ?? rule.kind}
            {changed ? <span className="ml-2 font-medium text-brand-300">{live ? "Changed in draft" : "New in draft"}</span> : null}
          </p>
        </div>
        {removable && editable ? (
          <Button variant="ghost" size="sm" aria-label={`Remove ${rule.label}`} onClick={() => onChange(null)}>
            <Trash2 aria-hidden />
          </Button>
        ) : null}
      </div>
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Who it&apos;s for</legend>
        {ROLES.map((role) => {
          const allowed = kindAllowedFor(rule.kind, role.id);
          const on = rule.appliesTo.includes(role.id);
          return (
            <label key={role.id} className={cn("flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm", on ? "border-brand-500 bg-brand-500/5" : "border-border", !allowed && "opacity-50")} title={allowed ? undefined : rule.kind === "tax" ? "Only independent contractors get the contractor tax form." : "A subcontractor company pays its own workers."}>
              <Checkbox checked={on && allowed} disabled={!editable || !allowed} onCheckedChange={(next) => set({ appliesTo: next ? [...rule.appliesTo, role.id] : rule.appliesTo.filter((r) => r !== role.id) })} />
              {role.label}
            </label>
          );
        })}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="What it holds up">
          <Select disabled={!editable || fixedEffect} value={rule.effect} options={EFFECTS} onValueChange={(next) => (next ? set({ effect: next }) : undefined)} />
        </Field>
        {REVIEWABLE.includes(rule.kind) ? (
          <label className="flex min-h-11 items-center gap-2 self-end text-sm">
            <Checkbox checked={rule.officeReview || rule.kind === "document" || rule.kind === "custom"} disabled={!editable || rule.kind === "document" || rule.kind === "custom"} onCheckedChange={(next) => set({ officeReview: next })} />
            A person checks it before it counts
          </label>
        ) : null}
      </div>
      <ul className="grid gap-1 text-sm" aria-label="In plain words">
        {rule.appliesTo
          .filter((role) => kindAllowedFor(rule.kind, role))
          .map((role) => (
            <li key={role}>
              <span className="font-medium text-strong">{ROLES.find((r) => r.id === role)!.label}:</span> <span className="text-muted-foreground">{effectWords(ruleFor(rule, role))}</span>
            </li>
          ))}
      </ul>
      <Disclosure variant="plain" title="Advanced" summary={[rule.validForDays ? `Renew every ${rule.validForDays} days` : null, rule.forServices.length ? `Only ${rule.forServices.join(", ")}` : null, rule.overrides ? "Set differently for some workers" : null].filter(Boolean).join(" · ") || "Reviewer, renewal, services, per-worker settings"}>
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Who checks it">
              <Select disabled={!editable} value={rule.reviewer} options={REVIEWERS} onValueChange={(next) => (next ? set({ reviewer: next }) : undefined)} />
            </Field>
            <Field label="Renew every (days)" hint="Empty: never expires.">
              <NumberField value={rule.validForDays === undefined ? "" : String(rule.validForDays)} disabled={!editable} min={1} max={3650} suffix="days" onChange={(text) => set({ validForDays: asDays(text) })} />
            </Field>
            <Field label="Only for services" hint="Empty: every job.">
              <TextInput value={rule.forServices.join(", ")} disabled={!editable} onChange={(event) => set({ forServices: event.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} />
            </Field>
          </div>
          {rule.appliesTo.length > 1 && !fixedEffect ? (
            <div className="grid gap-2">
              <p className="text-sm font-medium text-strong">Differently for one kind of worker</p>
              {rule.appliesTo
                .filter((role) => kindAllowedFor(rule.kind, role))
                .map((role) => {
                  const own = rule.overrides?.[role];
                  return (
                    <div key={role} className="grid items-end gap-2 rounded-lg bg-muted/40 p-2 sm:grid-cols-[9rem_1fr_9rem]">
                      <span className="text-sm text-strong">{ROLES.find((r) => r.id === role)!.label}</span>
                      <Field label="Holds up">
                        <Select disabled={!editable} value={own?.effect ?? ""} emptyLabel="Same as everyone" placeholder="Same as everyone" options={EFFECTS} onValueChange={(next) => setOverride(role, { ...own, effect: next ?? undefined })} />
                      </Field>
                      <Field label="Renew every">
                        <NumberField value={own?.validForDays === undefined ? "" : String(own.validForDays)} disabled={!editable} min={0} max={3650} suffix="days" onChange={(text) => setOverride(role, { ...own, validForDays: asDays(text) })} />
                      </Field>
                    </div>
                  );
                })}
            </div>
          ) : null}
        </div>
      </Disclosure>
    </li>
  );
}

// ── Preview: the worker's own page component, from the draft, with nothing sent ──────────────────────

function Preview({ content, rules, data, company, role, onRole }: { content: Content; rules: Rule[]; data: Setup; company: string; role: Role; onRole: (role: Role) => void }) {
  const { companyId } = useCompany();
  const now = useNow();
  const requiredModules = content.training.modules.filter((m) => m.required).length;
  const journey = useQuery(api.onboardingSetup.previewJourney, now ? { companyId, engagement: role, rules, requiredModules, asOf: now } : "skip");
  const view = useMemo(() => (journey ? previewView(content, data, company, role, journey) : null), [journey, content, data, company, role]);
  return (
    <div className="grid gap-2">
      <div role="radiogroup" aria-label="Preview as" className="flex flex-wrap gap-1">
        {ROLES.map((r) => (
          <button key={r.id} type="button" role="radio" aria-checked={role === r.id} onClick={() => onRole(r.id)} className={cn("min-h-9 rounded-full border px-3 text-xs font-medium focus-visible:outline-2 focus-visible:outline-brand-500", role === r.id ? "border-brand-500 bg-brand-500/10 text-strong" : "border-border text-muted-foreground hover:text-strong")}>
            {r.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">A new {ROLES.find((r) => r.id === role)!.label.toLowerCase()} with nothing done yet. Sample details; nothing here is sent or saved.</p>
      {journey ? (
        <ul className="grid gap-0.5 text-xs" aria-label="What each step holds up">
          {journey.effects.map((e) => (
            <li key={e.key}>
              <span className="font-medium text-strong">{e.label}</span> <span className="text-muted-foreground">{e.words}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mx-auto max-h-[70vh] w-full max-w-[400px] overflow-y-auto rounded-[2rem] border-8 border-strong/80 bg-background" inert>
        {view ? <GuidedOnboarding view={view} token={null} /> : <Skeleton className="h-96" />}
      </div>
    </div>
  );
}

type PreviewJourney = FunctionReturnType<typeof api.onboardingSetup.previewJourney>;

/** The worker page's own data shape, from the draft and a synthetic person. The journey is the real one. */
export function previewView(content: Content, data: Setup, company: string, role: Role, preview: PreviewJourney): GuidedView {
  const pays = role !== "subcontractor";
  return {
    company: { name: company, logoUrl: null, brandColor: "#5b33d6", support: { phone: content.support.phone ?? null, email: content.support.email ?? null, hours: content.support.hours ?? null }, welcome: content.welcome ?? null },
    firstName: "Maria",
    focus: null,
    expiresAt: Date.now() + 30 * 86_400_000,
    timezone: "America/Chicago",
    journey: preview.journey,
    readiness: { state: "onboarding", summary: preview.summary },
    verified: false,
    agreement: { title: role === "employee" ? "Employment agreement" : "Independent Contractor Agreement", workflow: "sent", role: ROLES.find((r) => r.id === role)!.label, pay: "Your pay terms, from your agreement", markdown: "Sample agreement text for the preview.", version: 1, hash: "", hosted: true, canSign: false, signedAt: null, typedName: null, signedAhead: false, others: [{ name: company, role: "company", signed: false }], expiresAt: null, consent: "" },
    contact: { phone: "+1 512 555 0142", email: "maria@example.com", phoneVerifiedAt: null, textsWording: `${company} work texts`, windows: [], areas: [], asksHours: true, asksAreas: true },
    supplies: { key: "equipment", items: content.supplies.items, answers: {}, submittedAt: null, rule: content.supplies.rule },
    guides: [
      { key: "job_day", ...content.jobGuide, hash: "preview", agreedAt: null },
      { key: "policies", ...content.expectations, hash: "preview", agreedAt: null },
    ],
    payment: pays
      ? { key: "payment_setup", methods: content.payment.methods.map((id) => ({ id, label: data.payMethods.find((m) => m.id === id)?.label ?? id, detail: data.payMethods.find((m) => m.id === id)?.detail ?? "" })), schedule: content.payment.schedule, instructions: content.payment.instructions ?? null, pay: "Your pay terms", current: null, tax: role === "contractor" ? { form: "w9", status: "awaiting_information", needsWorker: true, secureReady: true, legalName: "Maria Lopez", tinLast4: null, tinType: null, certification: "Under penalties of perjury, I certify…" } : null }
      : null,
    training: { key: "training", modules: content.training.modules.map((m) => ({ ...m, sections: m.sections?.map((s) => ({ title: s.title, body: s.body, check: s.check ? { question: s.check.question, options: s.check.options } : null })), completedAt: null, watchedSeconds: 0, sectionsRead: [] })) },
    documents: [],
  } as unknown as GuidedView;
}

// ── Review, publish, apply ───────────────────────────────────────────────────────────────────────────

function ReviewDialog({ data, revision, onClose, onPublished }: { data: Setup; revision: number | null; onClose: () => void; onPublished: () => void }) {
  const { companyId } = useCompany();
  const publish = useMutation(api.onboardingSetup.publish);
  const counts = useQuery(api.onboardingSetup.completions, { companyId });
  const { busy, error, run } = useRun();
  const [again, setAgain] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const byRole = ROLES.map((role) => ({ role, changes: data.ruleChanges.filter((c) => c.role === role.id) })).filter((g) => g.changes.length);
  const blocked = Boolean(data.draft?.problems.length) || Boolean(data.draft?.stale);
  return (
    <Modal open onClose={onClose} title={`Review changes for version ${data.published.version + 1}`} description="Everything this draft changes, for whom, and what it holds up. New hires get it at once; people already onboarding keep their version until you apply it to them.">
      <div className="grid max-h-[70vh] gap-4 overflow-y-auto">
        {data.changed.length === 0 && data.ruleChanges.length === 0 ? <p className="text-sm text-muted-foreground">Only wording around the steps changed.</p> : null}
        {data.changed.length ? (
          <section className="grid gap-2">
            <h3 className="text-sm font-semibold text-strong">Content that changed</h3>
            {data.changed.map((part) => (
              <label key={part.key} className="flex items-start gap-3 rounded-xl border border-border p-3 text-sm">
                <Checkbox className="mt-0.5" checked={again.includes(part.key)} onCheckedChange={(next) => setAgain(next ? [...again, part.key] : again.filter((k) => k !== part.key))} />
                <span>
                  <span className="font-medium text-strong">{part.label}: ask again when applied</span>
                  <span className="block text-muted-foreground">{counts?.[part.key] ?? 0} people completed it. Leave unticked for a wording fix. Their earlier completion and evidence are kept either way.</span>
                </span>
              </label>
            ))}
          </section>
        ) : null}
        {byRole.map(({ role, changes }) => (
          <section key={role.id} className="grid gap-2">
            <h3 className="text-sm font-semibold text-strong">For {role.plural}</h3>
            <ul className="grid gap-1.5">
              {changes.map((c) => (
                <li key={`${c.key}-${c.role}`} className="rounded-xl border border-border px-3 py-2 text-sm">
                  <span className="font-medium text-strong">{c.label}</span> <span className="text-xs text-muted-foreground">{c.change === "added" ? "added" : c.change === "removed" ? "removed" : "changed"}</span>
                  <ul className="mt-0.5 text-xs text-muted-foreground">
                    {c.details.map((d) => (
                      <li key={d}>{d}</li>
                    ))}
                  </ul>
                  {c.impact.work || c.impact.payment ? <p className="mt-0.5 text-xs text-warning-foreground">Changes what holds up {[c.impact.work ? "work" : null, c.impact.payment ? "pay" : null].filter(Boolean).join(" and ")}.</p> : null}
                </li>
              ))}
            </ul>
          </section>
        ))}
        <Field label="Note for the history (optional)">
          <TextInput value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
        {blocked ? <FormError message={data.draft?.stale ? "This draft started before the current version or a live checklist change. Discard it and start again from what's live." : (data.draft?.problems ?? []).join(" ")} /> : null}
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Keep editing
          </Button>
          <Button variant="primary" loading={busy} disabled={blocked} onClick={() => void run(async () => { await publish({ companyId, again, note: note || undefined, revision: revision ?? undefined }); onPublished(); })}>
            <Check aria-hidden /> Publish for new hires
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** Moving people already added onto the published version: its own decision, with counts, exclusions and a confirmation. */
function ApplyDialog({ onClose }: { onClose: () => void }) {
  const { companyId } = useCompany();
  const all = useQuery(api.onboardingSetup.applyPreview, { companyId });
  const [picked, setPicked] = useState<Id<"cleaners">[] | null>(null);
  const chosen = picked ?? [];
  const exact = useQuery(api.onboardingSetup.applyPreview, chosen.length ? { companyId, cleanerIds: chosen } : "skip");
  const apply = useMutation(api.onboardingSetup.applyToExisting);
  const { busy, error, run } = useRun();
  const [confirmed, setConfirmed] = useState(false);
  const [done, setDone] = useState<{ moved: number } | null>(null);
  return (
    <Modal open onClose={onClose} title="Apply the published version to existing people" description="People already added keep the version they started. Choose who moves; nobody is moved unless you tick them.">
      {!all ? (
        <Skeleton className="h-40" />
      ) : done ? (
        <div className="grid gap-3">
          <p className="text-sm text-strong">{done.moved} {done.moved === 1 ? "person was" : "people were"} moved to version {all.to}. It&apos;s on each person&apos;s activity.</p>
          <div className="flex justify-end">
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      ) : all.people.length === 0 ? (
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">Everyone is already on version {all.to}.</p>
          <div className="flex justify-end">
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid max-h-[70vh] gap-3 overflow-y-auto">
          <p className="text-sm text-muted-foreground">
            {all.counts.people} on an earlier version · {all.counts.newSteps} get new steps · {all.counts.again} redo something · <span className="text-warning-foreground">{all.counts.losesWork} would stop being offered work</span>
          </p>
          <ul className="grid gap-1.5">
            {all.people.map((p) => {
              const on = chosen.includes(p.cleanerId);
              return (
                <li key={p.cleanerId}>
                  <label className={cn("flex items-start gap-3 rounded-xl border p-3 text-sm", on ? "border-brand-500 bg-brand-500/5" : "border-border")}>
                    <Checkbox className="mt-0.5" checked={on} onCheckedChange={(next) => { setConfirmed(false); setPicked(next ? [...chosen, p.cleanerId] : chosen.filter((id) => id !== p.cleanerId)); }} />
                    <span className="min-w-0">
                      <span className="font-medium text-strong">{p.name}</span> <span className="text-xs text-muted-foreground">from version {p.from}</span>
                      {p.newSteps.length ? <span className="block text-xs text-muted-foreground">New: {p.newSteps.join(", ")}</span> : null}
                      {p.again.length ? <span className="block text-xs text-muted-foreground">Redo: {p.again.join(", ")}</span> : null}
                      {p.work === "loses" ? <span className="block text-xs text-warning-foreground">Stops being offered work until {p.blockers.join(", ")} is done.</span> : null}
                      {p.payment === "loses" ? <span className="block text-xs text-warning-foreground">Pay waits until a new step is done.</span> : null}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox className="mt-0.5" checked={confirmed} disabled={!exact} onCheckedChange={(next) => setConfirmed(next)} />
            <span>Move {chosen.length} {chosen.length === 1 ? "person" : "people"} to version {all.to}, exactly as listed. Everyone else stays where they are.</span>
          </label>
          <FormError message={error} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} disabled={!exact || !confirmed || chosen.length === 0} onClick={() => void run(async () => setDone(await apply({ companyId, cleanerIds: chosen, bindsTo: exact!.bindsTo })))}>
              Apply to {chosen.length} {chosen.length === 1 ? "person" : "people"}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Selestial's suggested checklist beside this draft. Only steps the draft lacks, and only where they fit, are copied. */
function SuggestDialog({ data, rules, onClose, onCopy }: { data: Setup; rules: Rule[]; onClose: () => void; onCopy: (picked: Rule[]) => void }) {
  const have = new Set(rules.filter((r) => r.status === "active").map((r) => r.key));
  const missing = data.suggested.filter((s) => !have.has(s.key));
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <Modal open onClose={onClose} title="Compare with the suggested checklist" description="Copy steps your draft doesn't have. They go into the draft, where you can change them, and every change is reviewed before you publish.">
      <div className="grid gap-3">
        {missing.length === 0 ? <p className="text-sm text-muted-foreground">Your draft already has every suggested step.</p> : null}
        <ul className="grid gap-1.5">
          {missing.map((s) => (
            <li key={s.key}>
              <label className="flex items-start gap-3 rounded-xl border border-border p-3 text-sm">
                <Checkbox className="mt-0.5" checked={picked.includes(s.key)} onCheckedChange={(next) => setPicked(next ? [...picked, s.key] : picked.filter((k) => k !== s.key))} />
                <span>
                  <span className="font-medium text-strong">{s.label}</span>
                  <span className="block text-xs text-muted-foreground">
                    For {s.appliesTo.filter((role) => kindAllowedFor(s.kind, role)).map((role) => ROLES.find((r) => r.id === role)!.plural).join(", ")}. {effectWords(s)}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={picked.length === 0} onClick={() => onCopy(missing.filter((s) => picked.includes(s.key)).map((s) => ({ ...s, appliesTo: s.appliesTo.filter((role) => kindAllowedFor(s.kind, role)), status: "active" as const })))}>
            Copy {picked.length || ""} into draft
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function History({ data }: { data: Setup }) {
  if (!data.history.length) return null;
  return (
    <Disclosure title="Published versions" summary={`${data.history.length} version${data.history.length === 1 ? "" : "s"}`}>
      <ol className="grid gap-2 text-sm">
        {data.history.map((row) => (
          <li key={row.version} className="rounded-lg border border-border px-3 py-2">
            <span className="font-medium text-strong">Version {row.version}</span>
            {row.publishedAt ? <span className="ml-2 text-xs text-muted-foreground">{new Date(row.publishedAt).toLocaleDateString()}</span> : null}
            {row.note ? <span className="block text-xs text-muted-foreground">{row.note}</span> : null}
            {row.ruleChanges.length ? <span className="block text-xs text-muted-foreground">{row.ruleChanges.map((c) => c.label).join(", ")}</span> : null}
          </li>
        ))}
      </ol>
    </Disclosure>
  );
}

/** The step's back and next on a phone. The chat button rises above it. */
function PhoneBar({ children }: { children: React.ReactNode }) {
  const bar = useRef<HTMLDivElement>(null);
  useBottomBar(bar);
  return (
    <div ref={bar} className="fixed inset-x-0 bottom-0 z-20 flex items-center justify-between gap-2 border-t border-border bg-card/95 px-4 pt-2 pb-[max(.5rem,env(safe-area-inset-bottom))] backdrop-blur md:hidden">
      {children}
    </div>
  );
}
