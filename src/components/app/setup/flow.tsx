"use client";

/**
 * Company setup: choose an outcome → confirm essentials → add relevant context → build the workspace →
 * review the first useful result. About three short decisions before anything is prepared; everything
 * else (full hours, ZIP codes, every agreement, every integration, every permission) can wait.
 *
 * Saving is the same on every screen (autosave.ts): edits save on their own after a pause and before every
 * move, "Saved" means the server has them, and another tab's newer save is never overwritten silently.
 * Leaving and coming back, a reload, or a trip to an integration resumes at the same stage.
 */
import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, messageOf, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { ArrowLeft, ArrowRight, Check, ChevronDown, Rocket, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { localDraftKey } from "@/lib/app/local-drafts";
import { LANDING_PATH } from "@/lib/app/navigation";
import { timeZoneLabel, timeZoneOptions } from "@/lib/app/timezones";
import { useQuietly, useReportFailure } from "@/lib/app/report-failure";
import { cn } from "@/lib/utils";

import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import { CATEGORY_CHOICES } from "../../../../convex/lib/setup/facts";
import { PRIORITY_INFO, STAGES, type StageId } from "../../../../convex/lib/setup/path";
import { OUTCOMES, outcomeOf } from "../../../../convex/lib/setup/outcomes";
import { safeSetupPath } from "../../../../convex/lib/setup/routes";
import type { Priority } from "../../../../convex/lib/setup/schema";
import { STATUS_WORDS, useAutosave, type Patch } from "./autosave";
import { compareRows } from "./compare";
import { ResultPanel } from "./build-panel";
import { BuildStep, ContextStep, contextBlocked, contextNeeded, EssentialsStep, OutcomeStep, PlanStep, StepHeading, TeamPreviewPanel, type Form } from "./steps";
import { PaymentReturn } from "@/components/app/billing/payment-return";
import { IntentDialog } from "@/components/app/settings/billing";
import { useConfirmationPolling } from "@/components/app/billing/use-billing-refresh";
import type { Id } from "../../../../convex/_generated/dataModel";
import { dropFirstRequest, readFirstRequest } from "@/lib/app/first-request";

type View = FunctionReturnType<typeof api.setup.state>;
type Setup = NonNullable<View["setup"]>;
type Value = string | string[];

export function SetupScreen() {
  const { companyId } = useCompany();
  const view = useQuery(api.setup.state, { companyId });
  const begin = useMutation(api.setup.begin);
  const beginning = useRun();
  const [version, setVersion] = useState(0);
  if (view === undefined) {
    return (
      <div className="mx-auto grid min-h-dvh max-w-5xl content-start gap-4 p-6" aria-busy="true" aria-label="Loading your setup">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    );
  }
  if (!view.canEdit) return <Message title="Setup is the Owner's" body="Your company's Owner sets this up. You can start working in the workspace now." />;
  if (!view.setup) {
    return (
      <Message title="Your company is already working in Selestial" body="Setup is optional for you. Going through it lets you confirm what Selestial knows about your company and choose what it helps with first. Nothing you have is changed, and no permission is reset.">
        <Button variant="primary" loading={beginning.busy} onClick={() => void beginning.run(() => begin({ companyId }))}>
          Go through setup
        </Button>
        <FormError message={beginning.error} />
      </Message>
    );
  }
  return <Flow key={version} view={view} setup={view.setup} onReload={() => setVersion((value) => value + 1)} />;
}

function Message({ title, body, children }: { title: string; body: string; children?: React.ReactNode }) {
  const router = useRouter();
  return (
    <main className="mx-auto grid min-h-dvh max-w-lg content-center gap-4 p-6 text-center">
      <h1 className="font-display text-2xl font-semibold text-strong">{title}</h1>
      <p className="text-sm text-muted-foreground">{body}</p>
      <div className="flex justify-center gap-2">
        {children}
        <Button variant="outline" onClick={() => router.push(LANDING_PATH)}>
          Open workspace
        </Button>
      </div>
    </main>
  );
}

const one = (value: Value | undefined) => (typeof value === "string" ? value : "");
const many = (value: Value | undefined) => (Array.isArray(value) ? value : []);

/** The form as the server has it: confirmed facts fill fields; anything only found on a website does not. */
function fromServer(view: View, setup: Setup): Form {
  return {
    priority: setup.priority,
    secondary: setup.secondary,
    answers: setup.answers,
    facts: Object.fromEntries(Object.entries(view.facts).filter(([, row]) => row.state === "confirmed").map(([key, row]) => [key, row.value])),
    name: view.company.name,
    timezone: view.company.timezone,
    methods: setup.methods,
    firstRequest: setup.firstRequest ?? readFirstRequest(),
  };
}

function apply(form: Form, patch: Patch): Form {
  return {
    ...form,
    ...(patch.priority !== undefined ? { priority: patch.priority as Priority } : {}),
    ...(patch.secondary !== undefined ? { secondary: patch.secondary as Priority[] } : {}),
    ...(patch.methods !== undefined ? { methods: patch.methods } : {}),
    ...(patch.firstRequest !== undefined ? { firstRequest: patch.firstRequest } : {}),
    answers: { ...form.answers, ...patch.answers },
    facts: { ...form.facts, ...patch.facts },
    name: patch.company?.name ?? form.name,
    timezone: patch.company?.timezone ?? form.timezone,
  };
}

const ORDER: StageId[] = STAGES.map((stage) => stage.id);

function Flow({ view, setup, onReload }: { view: View; setup: Setup; onReload: () => void }) {
  const report = useReportFailure();
  const quietly = useQuietly();
  const { companyId, userId } = useCompany();
  const router = useRouter();
  const saveSetup = useMutation(api.setup.save);
  const build = useMutation(api.setup.build);
  const exit = useMutation(api.setup.exit);
  const enter = useMutation(api.setup.enter);
  const resume = useMutation(api.setup.resume);
  const handoff = useMutation(api.setup.handoff);
  const questions = useQuery(api.setup.questions, { companyId });
  const status = useQuery(api.setup.buildStatus, { companyId });
  const teamPreview = useQuery(api.setup.preview, { companyId });
  const openPreview = useMutation(api.setup.openPreview);
  const startPlan = useMutation(api.setup.startPlan);
  const [intentId, setIntentId] = useState<Id<"billingIntents"> | null>(null);
  // Back from a payment page: the return proves nothing, so setup waits for billing to confirm, then builds once.
  const [returnedFromCheckout] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("checkout") === "returned");
  // The purchase it came back for, kept before the address is tidied: a payment page left open is resumed from here.
  const [returnedPurchase] = useState(() => {
    const id = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("purchase");
    return id && /^[a-z0-9]{10,64}$/i.test(id) ? id : null;
  });
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("checkout") !== "returned") return;
    for (const key of ["checkout", "billing", "purchase", "company"]) params.delete(key);
    const rest = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`);
  }, []);
  const confirming = useConfirmationPolling(companyId, returnedFromCheckout && teamPreview?.ready === false);

  // A link can open a stage directly ("Return to setup", Home); otherwise setup resumes where it was.
  const [stepId, setStepId] = useState<StageId>(() => {
    const asked = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("step");
    const wanted = asked && (ORDER as string[]).includes(asked) ? (asked as StageId) : setup.step;
    return wanted === "result" && !setup.built ? "build" : wanted;
  });

  const save = useCallback(
    (input: Patch & { expectedRevision: number; step: string; skip?: string; confirmContext?: boolean }) =>
      saveSetup({ companyId, ...input, priority: input.priority as Priority | undefined, secondary: input.secondary as Priority[] | undefined, methods: input.methods as ("website" | "connect" | "manual")[] | undefined }),
    [saveSetup, companyId],
  );
  // Unsaved edits: a local copy per person and company, and a server draft when a save fails or meets a newer version.
  const savedDraft = useQuery(api.drafts.mine, { companyId, scope: "setup", recordKey: "setup" });
  const keepDraftMutation = useMutation(api.drafts.save);
  const clearDraftMutation = useMutation(api.drafts.clear);
  const draft = useMemo(
    () => ({
      saved: savedDraft,
      keep: (base: number, patch: Patch) => keepDraftMutation({ companyId, scope: "setup", recordKey: "setup", base, patch: JSON.stringify(patch) }),
      clear: () => clearDraftMutation({ companyId, scope: "setup", recordKey: "setup" }),
    }),
    [savedDraft, keepDraftMutation, clearDraftMutation, companyId],
  );
  const restoreForm = useRef<((patch: Patch) => void) | null>(null);
  const onRestore = useCallback((patch: Patch) => restoreForm.current?.(patch), []);
  const autosave = useAutosave({ storageKey: localDraftKey("setup", userId, companyId), legacyKey: `selestial.setup.pending.${companyId}`, serverRevision: setup.revision, step: stepId, save, onExternal: onReload, draft, onRestore });
  // One outcome on the plan (Recruiter only): it is the outcome. It is chosen for the owner in the form and
  // saved with the next move, like any choice; a different one saved before the plan was known is replaced.
  const onlyOutcome = view.scope.outcomes.length === 1 ? view.scope.outcomes[0] : null;
  const outcomePatch: Patch | undefined = onlyOutcome && setup.priority !== onlyOutcome ? { priority: onlyOutcome } : undefined;
  const [form, setForm] = useState<Form>(() => apply(apply(fromServer(view, setup), autosave.pending), outcomePatch ?? {}));
  useEffect(() => {
    restoreForm.current = (patch) => setForm((current) => apply(current, patch));
  }, []);
  const conflictRows = useMemo(() => (autosave.status === "conflict" ? compareRows(autosave.pending, fromServer(view, setup)) : []), [autosave.status, autosave.pending, view, setup]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const zones = useMemo(() => new Set(timeZoneOptions(view.company.timezone).map((row) => row.id)), [view.company.timezone]);

  const update = useCallback(
    (patch: Patch) => {
      setForm((current) => apply(current, patch));
      autosave.edit(patch);
    },
    [autosave],
  );

  // A request carried from the public site is saved with setup once, then the browser's copy is dropped.
  const carried = useRef(false);
  useEffect(() => {
    if (carried.current) return;
    carried.current = true;
    const fromSite = readFirstRequest();
    if (!fromSite) return;
    if (setup.firstRequest) {
      dropFirstRequest();
      return;
    }
    autosave.edit({ firstRequest: fromSite });
  }, [setup.firstRequest, autosave]);
  useEffect(() => {
    if (setup.firstRequest) dropFirstRequest();
  }, [setup.firstRequest]);

  // Coming back after "Save and exit" is recorded once, for the funnel.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !setup.exitedAt || (setup.resumedAt ?? 0) > setup.exitedAt) return;
    resumed.current = true;
    quietly(resume({ companyId }), "setup.resume");
  }, [setup.exitedAt, setup.resumedAt, resume, companyId, quietly]);

  // The action bar is fixed to the bottom: a field focused by keyboard, or a validation message scrolled
  // to, stops above it instead of underneath it.
  useEffect(() => {
    const root = document.documentElement;
    const before = root.style.scrollPaddingBottom;
    root.style.scrollPaddingBottom = "7rem";
    return () => {
      root.style.scrollPaddingBottom = before;
    };
  }, []);

  // Moving between stages puts focus on the new heading, for keyboard and screen reader users.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo({ top: 0 });
    document.getElementById("step-heading")?.focus();
  }, [stepId]);

  // The preview is recorded once per revision of the answers when the Owner reaches it (setup.openPreview).
  const previewSeen = useRef<number | null>(null);
  useEffect(() => {
    if (stepId !== "build" || status?.started || !teamPreview || previewSeen.current === setup.revision) return;
    previewSeen.current = setup.revision;
    quietly(openPreview({ companyId }), "setup.openPreview");
  }, [stepId, status?.started, teamPreview, setup.revision, openPreview, companyId, quietly]);

  const records = questions?.records ?? null;
  const index = ORDER.indexOf(stepId);
  const info = PRIORITY_INFO.find((item) => item.id === form.priority);
  const built = status?.started === true;

  async function go(to: StageId, extra: { skip?: string; confirmContext?: boolean } = {}): Promise<boolean> {
    setError(null);
    const ok = await autosave.flush({ step: to, ...extra, ...(outcomePatch ? { patch: outcomePatch } : {}) });
    if (ok) setStepId(to);
    return ok;
  }

  // After a plan started from setup is verified, the build runs once by itself (a second tab finds it built).
  const activatedKey = `selestial:setup-activated:${companyId}`;
  const autoBuilt = useRef(false);
  useEffect(() => {
    if (autoBuilt.current || status === undefined || status?.started || teamPreview?.ready !== true) return;
    let pending = false;
    try {
      pending = window.sessionStorage.getItem(activatedKey) !== null;
    } catch {
      pending = returnedFromCheckout;
    }
    if (!pending && !returnedFromCheckout) return;
    autoBuilt.current = true;
    try {
      window.sessionStorage.removeItem(activatedKey);
    } catch {
      // Nothing to clear.
    }
    void startBuild();
    // startBuild is stable enough for a one-time call; the ref keeps it to one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, teamPreview?.ready, returnedFromCheckout, activatedKey]);

  async function activate() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!(await autosave.flush({ step: "build", confirmContext: true }))) return;
      const id = await startPlan({ companyId });
      try {
        window.sessionStorage.setItem(activatedKey, String(Date.now()));
      } catch {
        // Without storage, the return from checkout still builds once (?checkout=returned).
      }
      setIntentId(id);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  async function startBuild() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!(await autosave.flush({ step: "build", confirmContext: true }))) return;
      const result = await build({ companyId });
      autosave.adopt(result.revision);
      setStepId("result");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  /** Leaves setup for a page it allows (an import, a connection, a draft): saved first, and remembered for "Return to setup". */
  async function leaveTo(href: string) {
    const safe = safeSetupPath(href);
    if (!safe) return;
    if (!(await autosave.flush())) return;
    await handoff({ companyId, href: safe, phase: "started" }).catch((caught: unknown) => report(caught, "setup.handoff"));
    router.push(safe);
  }

  async function exitNow() {
    setBusy(true);
    try {
      if (!(await autosave.flush())) {
        setLeaving(false);
        return;
      }
      await exit({ companyId });
      router.push(LANDING_PATH);
    } catch (caught) {
      setError(messageOf(caught));
      setLeaving(false);
    } finally {
      setBusy(false);
    }
  }

  async function openWorkspace() {
    setBusy(true);
    try {
      if (!(await autosave.flush())) return;
      await enter({ companyId });
      router.push(LANDING_PATH);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  const blocked =
    stepId === "outcome"
      ? form.priority
        ? null
        : "Choose what Selestial should help with first."
      : stepId === "essentials"
        ? !form.name.trim()
          ? "Your company needs a name."
          : !form.timezone || !zones.has(form.timezone)
            ? "Choose a time zone from the list."
            : !one(form.facts["company.location"]).trim()
              ? "Add where you're based."
              : many(form.facts["services.categories"]).length === 0
                ? "Choose at least one kind of cleaning."
                : null
        : stepId === "context"
          ? contextBlocked(form.priority, form, records)
          : null;

  // "Set up the rest later": only the main focus goes on; the other outcomes are cleared here and can be chosen again.
  const later = () => {
    update({ secondary: [] });
    return go("essentials");
  };
  const next = (): Promise<boolean> | void => {
    if (stepId === "outcome") return go("essentials");
    if (stepId === "essentials") return contextNeeded(form.priority, form, records, Boolean(view.prepared.service)) ? go("context") : go(built ? "result" : "build", { skip: "context" });
    if (stepId === "context") return go(built ? "result" : "build");
    if (stepId === "build") return built ? go("result") : void startBuild();
  };
  const previous = stepId === "result" ? "context" : stepId === "build" ? (contextNeeded(form.priority, form, records, Boolean(view.prepared.service)) ? "context" : "essentials") : index > 0 ? ORDER[index - 1] : null;

  const summary = <Summary form={form} />;
  const wide = stepId === "result" || stepId === "build";

  return (
    // The same lavender page as sign-in and sign-up (globals.css .auth-page), so the first screens after sign-up match.
    <div className="auth-page flex min-h-dvh flex-col">
      <header className="border-b border-border bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
          <p className="font-display text-base font-semibold text-strong">Selestial</p>
          <ol className="ml-2 hidden items-center gap-1 lg:flex" aria-label="Setup stages">
            {STAGES.map((item, at) => {
              const current = item.id === stepId;
              const done = index > at;
              return (
                <li key={item.id} aria-current={current ? "step" : undefined} className={cn("flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium", current ? "bg-[#eee8ff] text-[#5126c7]" : done ? "text-strong" : "text-muted-foreground")}>
                  <span className={cn("grid size-4 place-items-center rounded-full text-2xs", done ? "bg-[#6838ef] text-white" : current ? "bg-[#5126c7] text-white" : "bg-muted text-muted-foreground")} aria-hidden>
                    {done ? <Check className="size-3" /> : at + 1}
                  </span>
                  {item.label}
                </li>
              );
            })}
          </ol>
          <p className={cn("ml-auto text-xs", autosave.status === "failed" || autosave.status === "conflict" ? "font-medium text-destructive-foreground" : "text-muted-foreground")} role="status" aria-live="polite">
            {STATUS_WORDS[autosave.status]}
          </p>
          <Button variant="ghost" size="sm" onClick={() => setLeaving(true)}>
            Save and exit
          </Button>
        </div>
        <div className="mx-auto max-w-6xl px-4 pb-3 sm:px-6">
          <p className="mb-1 text-xs text-muted-foreground lg:hidden">
            {STAGES[index]?.label} · step {index + 1} of {STAGES.length}
          </p>
          <div className="h-1.5 overflow-hidden rounded-full bg-[#eee8ff]" role="progressbar" aria-valuemin={1} aria-valuemax={STAGES.length} aria-valuenow={index + 1} aria-label={`Setup: step ${index + 1} of ${STAGES.length}, ${STAGES[index]?.label}`}>
            <div className="h-full rounded-full bg-[#6838ef] transition-[width] motion-reduce:transition-none" style={{ width: `${((index + 1) / STAGES.length) * 100}%` }} />
          </div>
        </div>
      </header>

      {autosave.status === "conflict" || autosave.status === "failed" ? (
        <div className="border-b border-destructive/20 bg-destructive/5" role="alert">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-2.5 text-sm sm:px-6">
            <p className="min-w-0 flex-1 text-strong">
              {autosave.status === "conflict" ? "Setup was changed in another tab or on another device. Your edits here are kept until you choose." : `Your latest changes aren't saved yet${autosave.error ? ` (${autosave.error})` : ""}. ${autosave.backup === "account" ? "They're kept in your account and on this device." : "They're kept on this device."}`}
            </p>
            {autosave.status === "conflict" ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    autosave.discard();
                    onReload();
                  }}
                >
                  Load the latest
                </Button>
                <Button variant="primary" size="sm" onClick={() => void autosave.keepMine()}>
                  Keep my changes
                </Button>
              </>
            ) : (
              <Button variant="primary" size="sm" onClick={() => void autosave.flush()}>
                Try again
              </Button>
            )}
          </div>
          {conflictRows.length ? (
            <details className="mx-auto max-w-6xl px-4 pb-3 text-sm sm:px-6">
              <summary className="cursor-pointer font-medium text-[#5126c7]">Compare both versions ({conflictRows.length} {conflictRows.length === 1 ? "change" : "changes"})</summary>
              <table className="mt-2 w-full max-w-3xl table-fixed border-collapse overflow-hidden rounded-lg bg-white text-left text-xs">
                <thead className="bg-[#eee8ff] text-strong">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">Field</th>
                    <th scope="col" className="px-3 py-2 font-medium">Your edits here</th>
                    <th scope="col" className="px-3 py-2 font-medium">Saved elsewhere</th>
                  </tr>
                </thead>
                <tbody>
                  {conflictRows.map((row) => (
                    <tr key={row.field} className="border-t border-border align-top">
                      <th scope="row" className="px-3 py-2 font-medium text-strong">{row.label}</th>
                      <td className="px-3 py-2 break-words text-strong">{row.yours}</td>
                      <td className="px-3 py-2 break-words text-muted-foreground">{row.saved}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ) : null}
        </div>
      ) : null}

      <div className={cn("mx-auto grid w-full flex-1 gap-6 px-4 py-6 pb-28 sm:px-6", wide ? "max-w-3xl" : "max-w-6xl lg:grid-cols-[minmax(0,1fr)_20rem]")}>
        <main className="min-w-0" aria-labelledby="step-heading">
          <div className="grid gap-5 rounded-2xl border border-border bg-white p-5 shadow-[0_1px_2px_rgba(33,26,53,0.04)] sm:p-7">
            {stepId === "outcome" ? <OutcomeStep form={form} update={update} access={view.scope.access} onLater={() => void later()} /> : null}
            {stepId === "essentials" ? <EssentialsStep view={view} form={form} update={update} /> : null}
            {stepId === "context" ? <ContextStep view={view} form={form} update={update} records={records} onLeave={(href) => void leaveTo(href)} /> : null}
            {stepId === "build" && form.priority ? (
              status?.started ? (
                <>
                  <StepHeading id="step-heading" eyebrow="Step 4 · Build" title="Your workspace is built" lead={status.outdated ? "Your answers changed since it was built. Update it to refresh the drafts you haven't edited; anything you changed is kept." : "Everything is running or ready. See your first result."} />
                  {status.outdated ? (
                    <Button variant="outline" className="justify-self-start" loading={busy} onClick={() => void startBuild()}>
                      Update my workspace
                    </Button>
                  ) : null}
                </>
              ) : (
                <>
                  <TeamPreviewPanel preview={teamPreview} onEdit={() => void go(contextNeeded(form.priority, form, records, Boolean(view.prepared.service)) ? "context" : "essentials")} />
                  {returnedFromCheckout && returnedPurchase && !teamPreview?.ready ? <PaymentReturn purchase={returnedPurchase} /> : null}
                  {teamPreview?.activate && !teamPreview.ready ? <PlanStep plan={teamPreview.activate} returning={returnedFromCheckout && !confirming.exhausted} /> : null}
                  {teamPreview?.activate && !teamPreview.ready ? null : <BuildStep preview={status && !status.started ? status : undefined} outcome={form.priority} />}
                </>
              )
            ) : null}
            {stepId === "result" && form.priority ? (
              <>
                <StepHeading id="step-heading" eyebrow={info ? `Your first result · ${info.title}` : "Your first result"} title={status?.started ? (status.counts.preparing && !status.counts.usable ? "Your workspace is being prepared" : "Here's what Selestial prepared") : "Preparing your workspace"} lead={status?.started && status.counts.preparing ? "Results appear here as they're ready. You can leave: the work keeps going." : undefined} />
                {status?.started ? <ResultPanel status={status} onEdit={() => void go(contextNeeded(form.priority, form, records, Boolean(view.prepared.service)) ? "context" : "essentials")} onFinishLater={() => setLeaving(true)} beforeLeave={() => autosave.flush()} /> : <Skeleton className="h-48 rounded-2xl" />}
                {status?.started ? <OutcomeStatus outcomes={status.outcomes} onChange={() => void go("outcome")} onRebuild={() => void startBuild()} busy={busy} /> : null}
              </>
            ) : null}

            {error ? (
              <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-sm text-strong" role="alert">
                {error}
              </div>
            ) : null}
          </div>

          {!wide ? (
            <details className="mt-4 rounded-2xl border border-border bg-white lg:hidden" open={previewOpen} onToggle={(event) => setPreviewOpen((event.target as HTMLDetailsElement).open)}>
              <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 text-sm font-medium text-strong">
                <Sparkles className="size-4 text-[#6838ef]" aria-hidden />
                What Selestial knows so far
                <ChevronDown className={cn("ml-auto size-4 text-muted-foreground transition-transform motion-reduce:transition-none", previewOpen && "rotate-180")} aria-hidden />
              </summary>
              <div className="border-t border-border p-4">{summary}</div>
            </details>
          ) : null}
        </main>

        {!wide ? (
          <aside className="hidden lg:block" aria-label="What Selestial knows so far">
            <div className="sticky top-6 rounded-2xl border border-border bg-white p-5">
              <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-strong">
                <Sparkles className="size-4 text-[#6838ef]" aria-hidden />
                What Selestial knows so far
              </p>
              {summary}
            </div>
          </aside>
        ) : null}
      </div>

      <footer className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-3 sm:px-6">
          {previous ? (
            <Button variant="ghost" onClick={() => void go(previous)} disabled={busy || autosave.status === "saving"}>
              <ArrowLeft aria-hidden />
              Back
            </Button>
          ) : null}
          <p className="min-w-0 flex-1 text-right text-xs text-muted-foreground" aria-live="polite">
            {blocked ?? ""}
          </p>
          {stepId === "result" ? (
            <Button variant="primary" size="lg" onClick={() => void openWorkspace()} loading={busy}>
              Open my workspace
              <ArrowRight aria-hidden />
            </Button>
          ) : stepId === "build" && !built && teamPreview?.activate && !teamPreview.ready ? (
            <Button variant="primary" size="lg" onClick={() => void activate()} disabled={busy || !form.priority} loading={busy}>
              Activate {teamPreview.activate.name}
              <ArrowRight aria-hidden />
            </Button>
          ) : stepId === "build" && !built ? (
            <Button variant="primary" size="lg" onClick={() => void startBuild()} disabled={busy || !form.priority} loading={busy}>
              <Rocket aria-hidden />
              Build my workspace
            </Button>
          ) : (
            <Button variant="primary" size="lg" onClick={() => void next()} disabled={Boolean(blocked) || busy} loading={autosave.status === "saving" && busy}>
              {stepId === "build" ? "See your result" : "Continue"}
              <ArrowRight aria-hidden />
            </Button>
          )}
        </div>
      </footer>

      {intentId ? <IntentDialog intentId={intentId} onClose={() => setIntentId(null)} /> : null}

      <Modal open={leaving} onClose={() => setLeaving(false)} title="Save and exit setup?" description="Everything you entered is saved.">
        <div className="grid gap-3 text-sm">
          <p className="text-muted-foreground">
            {built
              ? "The preparation you started keeps running in the background, and you'll be notified when results are ready. Your agents send nothing and publish nothing on their own."
              : "Nothing has been prepared yet and no agent work has started. Come back from Home whenever you're ready: setup opens where you left it."}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setLeaving(false)}>
              Stay in setup
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void exitNow()}>
              Save and open my workspace
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

type Resolution = Extract<NonNullable<FunctionReturnType<typeof api.setup.buildStatus>>, { started: true }>["outcomes"][number];

const RESOLUTION_WORDS: Record<Resolution["state"], string> = {
  ready: "Ready to review",
  working: "Being prepared",
  waiting: "Needs you",
  not_added: "Not added yet",
  set_up_later: "Set up in its workspace",
  needs_plan: "Needs a plan",
  paused: "Paused",
  failed: "Couldn't be prepared",
};

/**
 * Every outcome the Owner chose, each with what really happened to it: read from the tasks that exist, never from the
 * choice itself (setup.buildStatus outcomes). Outcomes are chosen before the build now; changing them goes back to the
 * first screen, and building again adds only what's new.
 */
export function OutcomeStatus({ outcomes, onChange, onRebuild, busy }: { outcomes: Resolution[]; onChange: () => void; onRebuild: () => void; busy: boolean }) {
  const others = outcomes.filter((row) => !row.primary);
  const addable = others.some((row) => row.state === "not_added");
  return (
    <section className="grid gap-3 rounded-2xl border border-border bg-white p-4" aria-labelledby="outcome-status">
      <h2 id="outcome-status" className="text-base font-semibold text-strong">
        Everything you asked for
      </h2>
      <ul className="grid gap-2">
        {outcomes.map((row) => (
          <li key={row.priority} className="grid gap-1 rounded-xl border border-border px-3.5 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
            <div className="min-w-0">
              <p className="font-medium text-strong">
                {OUTCOMES[row.outcome].title}
                {row.primary ? <span className="ml-2 rounded-full bg-[#eee8ff] px-2 py-0.5 text-2xs font-semibold text-[#5126c7]">First</span> : null}
              </p>
              <p className="text-muted-foreground">
                <span className={cn("font-medium", row.state === "ready" ? "text-success" : row.state === "waiting" || row.state === "needs_plan" || row.state === "failed" ? "text-strong" : "text-muted-foreground")}>{RESOLUTION_WORDS[row.state]}.</span> {row.state === "ready" || row.state === "working" ? null : row.words}
              </p>
            </div>
            {row.action ? (
              <a href={row.action.href} className="inline-flex min-h-11 items-center gap-1 justify-self-start rounded-lg px-2 text-sm font-medium text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500 sm:justify-self-end">
                {row.action.label}
              </a>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        {addable ? (
          <Button variant="outline" size="sm" loading={busy} disabled={busy} onClick={onRebuild}>
            Check again for what’s not added
          </Button>
        ) : null}
        <Button variant="ghost" size="sm" onClick={onChange}>
          Change what you want help with
        </Button>
      </div>
    </section>
  );
}

/** What is known, in the owner's words as they type it. Nothing here is a guess: an empty line says "Not given yet". */
function Summary({ form }: { form: Form }) {
  const rows: [string, string][] = [
    ["Company", form.name.trim()],
    ["Based in", one(form.facts["company.location"])],
    ["Time zone", form.timezone ? timeZoneLabel(form.timezone) : ""],
    ["Cleans for", many(form.facts["services.categories"]).map((value) => CATEGORY_CHOICES.find((choice) => choice.value === value)?.label ?? value).join(", ")],
    ["Website", one(form.facts["company.website"])],
  ];
  const first = PRIORITY_INFO.find((item) => item.id === form.priority);
  return (
    <div className="grid gap-4">
      <div className="rounded-xl bg-[#eee8ff] px-3 py-2.5 text-sm">
        <p className="text-xs font-medium text-[#5126c7]">First outcome</p>
        <p className="text-strong">{first ? first.title : "Not chosen yet"}</p>
        {first ? <p className="mt-0.5 text-xs text-muted-foreground">{first.first}</p> : null}
        {form.secondary.length ? <p className="mt-1.5 text-xs text-strong">Also: {[...new Set(form.secondary.map((value) => OUTCOMES[outcomeOf(value)].title))].join(", ")}</p> : null}
      </div>
      <dl className="grid gap-2 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[6rem_minmax(0,1fr)] gap-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className={cn("min-w-0 break-words", value ? "text-strong" : "text-muted-foreground italic")}>{value || "Not given yet"}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

