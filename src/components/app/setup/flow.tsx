"use client";

/**
 * Company setup: choose outcomes → confirm essentials → add what shapes the work → review and activate → first results.
 * One decision per screen, and beside every screen the chosen agents with what each will prepare, then what each really
 * did (team-panel.tsx, over the server's one read model). Everything else (full hours, ZIP codes, every agreement,
 * every integration, every permission) can wait.
 *
 * Saving is the same on every screen (autosave.ts): edits save on their own after a pause and before every
 * move, "Saved" means the server has them, and another tab's newer save is never overwritten silently.
 * Leaving and coming back, a reload, the browser's Back button, or a trip to an integration resumes at the same stage.
 *
 * A plan bought here is followed on the server (setup.purchase, setup.continueBuild): the page only shows where it is.
 * Closing the tab after paying loses nothing, and no reload, second tab or return from checkout can build twice.
 */
import { useMutation, useQuery } from "convex/react";
import { HomeArt } from "@/components/brand/illustrations";
import { Logo } from "@/components/brand/logo";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { PaymentReturn } from "@/components/app/billing/payment-return";
import { useConfirmationPolling } from "@/components/app/billing/use-billing-refresh";
import { useCompany } from "@/components/app/company";
import { messageOf, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { IntentDialog } from "@/components/app/settings/billing";
import { ArrowLeft, ArrowRight, Check, ChevronDown, Rocket } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { dropFirstRequest, readFirstRequest } from "@/lib/app/first-request";
import { localDraftKey } from "@/lib/app/local-drafts";
import { LANDING_PATH } from "@/lib/app/navigation";
import { useQuietly, useReportFailure } from "@/lib/app/report-failure";
import { timeZoneLabel, timeZoneOptions } from "@/lib/app/timezones";
import { Signature, THREAD_ORDER } from "@/components/art/threads";
import { cn } from "@/lib/utils";

import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import { CATEGORY_CHOICES } from "../../../../convex/lib/setup/facts";
import { OUTCOMES, outcomeOf } from "../../../../convex/lib/setup/outcomes";
import { STAGES, type StageId } from "../../../../convex/lib/setup/path";
import { safeSetupPath } from "../../../../convex/lib/setup/routes";
import type { Priority } from "../../../../convex/lib/setup/schema";
import { STATUS_WORDS, useAutosave, type Patch } from "./autosave";
import { Autonomy } from "./autonomy";
import { ResultPanel } from "./build-panel";
import { compareRows } from "./compare";
import { Connections } from "./connections";
import { ExistingCompany } from "./existing";
import { FinishSetup, UpdateNotice } from "./finish";
import { PlanReview, type PlanOption } from "./plan-review";
import { PENDING, PurchaseStatus } from "./purchase";
import { TeamResults } from "./results";
import { SelectionPreview } from "./selection-preview";
import { avatarOf, type Outcome, type Overview } from "./status-parts";
import { ContextStep, contextBlocked, contextNeeded, EssentialsStep, OutcomeStep, StepHeading, type Form } from "./steps";
import { TeamPanel } from "./team-panel";

type View = FunctionReturnType<typeof api.setup.state>;
type Setup = NonNullable<View["setup"]>;
type Value = string | string[];

export function SetupScreen() {
  const { companyId } = useCompany();
  const view = useQuery(api.setup.state, { companyId });
  const existing = useQuery(api.setupStatus.overview, view?.canEdit && !view.setup ? { companyId } : "skip");
  const begin = useMutation(api.setup.begin);
  const beginning = useRun();
  if (view === undefined) {
    return (
      <div className="glass-canvas [--glass-left:0px] min-h-dvh" aria-busy="true" aria-label="Loading your setup">
        <div className="mx-auto grid max-w-5xl content-start gap-4 p-6">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-72 rounded-2xl" />
        </div>
      </div>
    );
  }
  if (!view.canEdit) return <OwnersOnly />;
  if (!view.setup) return <ExistingCompany status={existing} busy={beginning.busy} error={beginning.error} onBegin={() => void beginning.run(() => begin({ companyId }))} />;
  return <Flow view={view} setup={view.setup} />;
}

function OwnersOnly() {
  const router = useRouter();
  return (
    <main className="glass-canvas [--glass-left:0px] relative grid min-h-dvh content-center justify-items-center gap-4 overflow-hidden p-6 pb-56 text-center">
      <HomeArt className="w-28" />
      <h1 className="font-display text-2xl font-semibold text-strong">Setup is the Owner&apos;s</h1>
      <p className="max-w-lg text-sm text-muted-foreground">Your company&apos;s Owner sets this up. You can start working in the workspace now.</p>
      <div className="flex justify-center">
        <Button variant="outline" onClick={() => router.push(LANDING_PATH)}>
          Open workspace
        </Button>
      </div>
      {/* The eight agents' lines as one, along the foot of the page: the team is there, and the Owner is setting it up. */}
      <div aria-hidden className="absolute inset-x-0 bottom-10 flex justify-center">
        {THREAD_ORDER.map((agent) => (
          <Signature key={agent} agent={agent} className="w-[max(11rem,12.5vw)] shrink-0" />
        ))}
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
    deferred: setup.deferred,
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
    ...(patch.deferred !== undefined ? { deferred: patch.deferred as Priority[] } : {}),
    ...(patch.methods !== undefined ? { methods: patch.methods } : {}),
    ...(patch.firstRequest !== undefined ? { firstRequest: patch.firstRequest } : {}),
    answers: { ...form.answers, ...patch.answers },
    facts: { ...form.facts, ...patch.facts },
    name: patch.company?.name ?? form.name,
    timezone: patch.company?.timezone ?? form.timezone,
  };
}

const ORDER: StageId[] = STAGES.map((stage) => stage.id);
const stepInUrl = (): StageId | null => {
  const asked = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("step");
  return asked && (ORDER as string[]).includes(asked) ? (asked as StageId) : null;
};
const urlFor = (step: StageId) => `${window.location.pathname}?step=${step}`;

function Flow({ view, setup }: { view: View; setup: Setup }) {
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
  const opened = useMutation(api.setup.opened);
  const openPreview = useMutation(api.setup.openPreview);
  const startPlan = useMutation(api.setup.startPlan);
  const cancelPlan = useMutation(api.setup.cancelPlan);
  const questions = useQuery(api.setup.questions, { companyId });
  const overview = useQuery(api.setupStatus.overview, { companyId });
  const preview = useQuery(api.setup.preview, { companyId });
  const review = useQuery(api.setup.planReview, { companyId });
  const purchase = useQuery(api.setup.purchase, { companyId });
  const proposal = useQuery(api.setup.proposal, { companyId });

  // A link can open a stage directly ("Return to setup", Home); otherwise setup resumes where it was.
  const [stepId, setStepId] = useState<StageId>(() => {
    const wanted = stepInUrl() ?? setup.step;
    return wanted === "result" && !setup.built ? "build" : wanted;
  });
  // Back from a payment page. The return itself proves nothing: it only means billing is worth asking now.
  const [returned] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("checkout") === "returned");
  // The purchase it came back for: a payment page left open is resumed from here, and one just paid isn't called unpaid.
  const [returnedPurchase] = useState(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("purchase")));
  // The address always names the stage on screen, so a reload, a bookmark and Back all agree with it.
  useEffect(() => {
    if (stepInUrl() !== stepId || new URLSearchParams(window.location.search).has("checkout")) window.history.replaceState(null, "", urlFor(stepId));
  }, [stepId]);

  const save = useCallback(
    (input: Patch & { expectedRevision: number; step: string; skip?: string; confirmContext?: boolean }) =>
      saveSetup({ companyId, ...input, priority: input.priority as Priority | undefined, secondary: input.secondary as Priority[] | undefined, deferred: input.deferred as Priority[] | undefined, methods: input.methods as ("website" | "connect" | "manual")[] | undefined }),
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
  // The newest answers from the server, for when another tab, or the build after a payment, saved while this was open.
  const latest = useRef({ view, setup });
  useEffect(() => {
    latest.current = { view, setup };
  }, [view, setup]);
  const formFrom = useRef<{ patch: (patch: Patch) => void; server: () => void } | null>(null);
  const onRestore = useCallback((patch: Patch) => formFrom.current?.patch(patch), []);
  const onExternal = useCallback(() => formFrom.current?.server(), []);
  const autosave = useAutosave({ storageKey: localDraftKey("setup", userId, companyId), legacyKey: `selestial.setup.pending.${companyId}`, serverRevision: setup.revision, step: stepId, save, onExternal, draft, onRestore });
  // One outcome on the plan (Recruiter only): it is the outcome. It is chosen for the owner in the form and
  // saved with the next move, like any choice; a different one saved before the plan was known is replaced.
  const onlyOutcome = view.scope.outcomes.length === 1 ? view.scope.outcomes[0] : null;
  const outcomePatch: Patch | undefined = onlyOutcome && setup.priority !== onlyOutcome ? { priority: onlyOutcome } : undefined;
  const [form, setForm] = useState<Form>(() => apply(apply(fromServer(view, setup), autosave.pending), outcomePatch ?? {}));
  useEffect(() => {
    formFrom.current = { patch: (patch) => setForm((current) => apply(current, patch)), server: () => setForm(fromServer(latest.current.view, latest.current.setup)) };
  }, []);
  const conflictRows = useMemo(() => (autosave.status === "conflict" ? compareRows(autosave.pending, fromServer(view, setup)) : []), [autosave.status, autosave.pending, view, setup]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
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
    root.style.scrollPaddingBottom = "8rem";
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
  const built = setup.built !== null;
  const previewSeen = useRef<number | null>(null);
  const hasPreview = Boolean(preview);
  useEffect(() => {
    if (stepId !== "build" || built || !hasPreview || previewSeen.current === setup.revision) return;
    previewSeen.current = setup.revision;
    quietly(openPreview({ companyId }), "setup.openPreview");
  }, [stepId, built, hasPreview, setup.revision, openPreview, companyId, quietly]);

  // ── The plan ─────────────────────────────────────────────────────────────────────────────────────
  const pending = purchase ? PENDING.includes(purchase.state) : false;
  const confirming = useConfirmationPolling(companyId, purchase?.state === "checking" || purchase?.state === "confirming" || (returned && (purchase?.state === "payment" || purchase?.state === "card")));
  // The server built it after the payment: the results open by themselves, once, wherever the page was when it happened.
  const [seenPurchase, setSeenPurchase] = useState(purchase?.state);
  if (purchase?.state !== seenPurchase) {
    setSeenPurchase(purchase?.state);
    if (purchase?.state === "built" && stepId === "build" && (seenPurchase !== undefined || returned)) setStepId("result");
  }
  const [dismissed, setDismissed] = useState<string | null>(null);
  // Closed here, but still on its way: it folds to one line with a way back to it, and is never just hidden.
  const [folded, setFolded] = useState<string | null>(null);
  // Only the Owner can act on these, so the purchase itself is open on the review stage; anything else is just shown.
  const theirs = purchase && purchase.intentId !== dismissed && purchase.intentId !== folded && (purchase.state === "review" || purchase.state === "card" || purchase.state === "payment" || purchase.approval || (purchase.hosted && purchase.state === "checking")) ? purchase : null;

  // Back from a payment page: where that purchase stands is what they came back to see, so it is on screen.
  const cameBackTo = returned && theirs !== null && theirs.intentId === returnedPurchase;
  useEffect(() => {
    if (cameBackTo) document.getElementById("plan-step")?.scrollIntoView({ block: "center" });
  }, [cameBackTo]);

  const records = questions?.records ?? null;
  const index = ORDER.indexOf(stepId);
  const hasService = Boolean(view.prepared.service);
  const needsContext = contextNeeded(form.priority, form, records, hasService);
  const needsPlan = review?.needsPlan === true;
  const option = review?.options.find((row) => row.recommended) ?? null;
  const settled = autosave.status === "saved";

  async function move(to: StageId, extra: { skip?: string; confirmContext?: boolean } = {}): Promise<boolean> {
    setError(null);
    const ok = await autosave.flush({ step: to, ...extra, ...(outcomePatch ? { patch: outcomePatch } : {}) });
    if (ok) setStepId(to);
    return ok;
  }
  async function go(to: StageId, extra: { skip?: string; confirmContext?: boolean } = {}): Promise<boolean> {
    if (to === stepId) return true;
    if (!(await move(to, extra))) return false;
    if (stepInUrl() !== to) window.history.pushState(null, "", urlFor(to));
    return true;
  }
  // The browser's Back and Forward are moves like any other: saved first, and refused only where a save is refused.
  const onPop = useRef<() => void>(() => undefined);
  useEffect(() => {
    onPop.current = () => {
      const asked = stepInUrl();
      const to = asked === "result" && !built ? "build" : asked;
      if (!to || to === stepId) return;
      void move(to).then((ok) => {
        if (!ok) window.history.pushState(null, "", urlFor(stepId));
      });
    };
  });
  useEffect(() => {
    const listener = () => onPop.current();
    window.addEventListener("popstate", listener);
    return () => window.removeEventListener("popstate", listener);
  }, []);

  /** Runs one thing at a time, and says what went wrong in place. */
  async function act(run: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await run();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  /** Opens the purchase for a plan. One that leaves something out sets those aside first, because the Owner pressed exactly that. */
  const choosePlan = (chosen: PlanOption) =>
    act(async () => {
      const patch: Patch | undefined = chosen.leavesOut.length ? { deferred: [...new Set([...form.deferred, ...form.secondary.filter((value) => chosen.leavesOut.includes(outcomeOf(value)))])] } : undefined;
      if (patch) setForm((current) => apply(current, patch));
      if (!(await autosave.flush({ step: "build", confirmContext: true, ...(patch ? { patch } : {}) }))) return;
      setDismissed(null);
      setFolded(null);
      await startPlan({ companyId, plan: chosen.plan, expectedRevision: autosave.revision() });
      document.getElementById("plan-step")?.scrollIntoView({ block: "nearest" });
    });

  const startBuild = () =>
    act(async () => {
      if (!(await autosave.flush({ step: "build", confirmContext: true }))) return;
      const result = await build({ companyId, expectedRevision: autosave.revision() });
      autosave.adopt(result.revision);
      setStepId("result");
      if (stepInUrl() !== "result") window.history.pushState(null, "", urlFor("result"));
    });

  /** Leaves setup for a page it allows (an import, a connection, a draft): saved first, and remembered for "Return to setup". */
  async function leaveTo(href: string, key?: string) {
    const safe = safeSetupPath(href);
    if (!safe) {
      setError("That page opens from your workspace. Press “Save and exit” to go there; your setup stays as it is.");
      return;
    }
    if (!(await autosave.flush())) return;
    if (key) quietly(opened({ companyId, key }), "setup.opened");
    await handoff({ companyId, href: safe, phase: "started" }).catch((caught: unknown) => report(caught, "setup.handoff"));
    router.push(safe);
  }

  const leaveWith = (run: () => Promise<unknown>) =>
    act(async () => {
      if (!(await autosave.flush())) {
        setLeaving(false);
        return;
      }
      await run();
      router.push(LANDING_PATH);
    });

  const setAside = (outcome: string, aside: boolean) => {
    const rest = form.deferred.filter((value) => outcomeOf(value) !== outcome);
    update({ deferred: aside ? [...rest, ...form.secondary.filter((value) => outcomeOf(value) === outcome)] : rest });
  };
  /** Taking up something set aside after the build: saved, then added, or its plan shown when it needs one. */
  const takeUp = (row: Outcome) =>
    act(async () => {
      const patch: Patch = { deferred: form.deferred.filter((value) => outcomeOf(value) !== row.id) };
      setForm((current) => apply(current, patch));
      if (!(await autosave.flush({ patch }))) return;
      if (row.access.state !== "included") {
        await go("build");
        return;
      }
      const result = await build({ companyId, expectedRevision: autosave.revision() });
      autosave.adopt(result.revision);
    });

  const blocked =
    stepId === "outcome"
      ? form.priority
        ? null
        : "Choose at least one."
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

  const next = (): Promise<boolean> | void => {
    if (stepId === "outcome") return go("essentials");
    if (stepId === "essentials") return needsContext ? go("context") : go("build", { skip: "context" });
    if (stepId === "context") return go("build");
  };
  const previous = stepId === "result" ? "build" : index > 0 ? ORDER[index - 1] : null;

  const planned = Object.fromEntries((preview?.selections ?? []).map((row) => [row.outcome, row.makes]));
  const summary = <Summary form={form} />;
  const team = (announce: boolean) => (
    <TeamPanel status={overview} planned={planned} onOpen={(href, key) => void leaveTo(href, key)} announce={announce}>
      <details className="rounded-xl bg-muted/40 text-sm">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-3 font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
          What Selestial knows so far
          <ChevronDown className="ml-auto size-4 text-muted-foreground" aria-hidden />
        </summary>
        <div className="px-3 pb-3">{summary}</div>
      </details>
    </TeamPanel>
  );
  const purchaseStatus =
    purchase && purchase.intentId !== dismissed && purchase !== (stepId === "build" ? theirs : null) ? (
      <PurchaseStatus
        purchase={purchase}
        checking={confirming.checking}
        exhausted={confirming.exhausted}
        problem={confirming.problem}
        busy={busy}
        onCheck={() => void confirming.checkNow()}
        onBuild={() => void startBuild()}
        onOpen={() => {
          setFolded(null);
          if (stepId !== "build") void go("build");
        }}
        onReview={() => void go("build").then(() => (option ? choosePlan(option) : undefined))}
        onDismiss={() => {
          setDismissed(purchase.intentId);
          quietly(cancelPlan({ companyId, intentId: purchase.intentId }), "setup.cancelPlan");
        }}
      />
    ) : null;
  const outdated = overview?.outdated === true;
  const missing = (overview?.outcomes ?? []).some((row) => row.chosen && row.stage === "planned");
  const chosenAgents = (overview?.outcomes ?? []).filter((row) => row.chosen && row.stage !== "deferred");

  return (
    // The workspace's own canvas and glass (violet-glass.css), full screen: no sidebar until the owner opens it.
    <div className="glass-canvas [--glass-left:0px] flex min-h-dvh flex-col">
      <header className="glass-bar border-b">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
          <Logo />
          <ol className="ml-2 hidden items-center gap-1 lg:flex" aria-label="Setup stages">
            {STAGES.map((item, at) => {
              const current = item.id === stepId;
              const done = index > at;
              return (
                <li key={item.id} aria-current={current ? "step" : undefined} className={cn("flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium", current ? "glass-lens text-state-selected-ink" : done ? "text-strong" : "text-muted-foreground")}>
                  <span className={cn("grid size-4 place-items-center rounded-full text-2xs", done || current ? "bg-brand-500 text-white" : "bg-muted text-muted-foreground")} aria-hidden>
                    {done ? <Check className="size-3" /> : at + 1}
                  </span>
                  {item.label}
                </li>
              );
            })}
          </ol>
          <p className={cn("ml-auto text-xs", autosave.shown === "failed" || autosave.shown === "conflict" || autosave.shown === "offline" ? "font-medium text-destructive-foreground" : "text-muted-foreground")} role="status" aria-live="polite" data-save={autosave.shown}>
            {STATUS_WORDS[autosave.shown]}
          </p>
          <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setLeaving(true)}>
            Save and exit
          </Button>
        </div>
        <div className="mx-auto max-w-6xl px-4 pb-3 sm:px-6">
          <p className="mb-1 text-xs text-muted-foreground lg:hidden">
            {STAGES[index]?.label} · step {index + 1} of {STAGES.length}
          </p>
          <div className="h-1.5 overflow-hidden rounded-full bg-[var(--tray-fill,var(--muted))]" role="progressbar" aria-valuemin={1} aria-valuemax={STAGES.length} aria-valuenow={index + 1} aria-label={`Setup: step ${index + 1} of ${STAGES.length}, ${STAGES[index]?.label}`}>
            <div className="h-full rounded-full bg-linear-to-r from-[#8e6df6] to-[#5b2fe0] transition-[width] motion-reduce:transition-none" style={{ width: `${((index + 1) / STAGES.length) * 100}%` }} />
          </div>
        </div>
      </header>

      {autosave.shown === "conflict" || autosave.shown === "failed" || autosave.shown === "offline" ? (
        <div className="border-b border-destructive/20 bg-destructive/5" role="alert">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-2.5 text-sm sm:px-6">
            <p className="min-w-0 flex-1 basis-60 text-strong">
              {autosave.shown === "conflict"
                ? "Setup was changed in another tab or on another device. Your edits here are kept until you choose."
                : autosave.shown === "offline"
                  ? "You’re offline. Your edits are kept on this device and save when you’re back."
                  : `Your latest changes aren't saved yet${autosave.error ? ` (${autosave.error})` : ""}. ${autosave.backup === "account" ? "They're kept in your account and on this device." : "They're kept on this device."}`}
            </p>
            {autosave.shown === "conflict" ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11 sm:min-h-8"
                  onClick={() => {
                    autosave.discard();
                    setForm(fromServer(view, setup));
                  }}
                >
                  Load the latest
                </Button>
                <Button variant="primary" size="sm" className="min-h-11 sm:min-h-8" onClick={() => void autosave.keepMine()}>
                  Keep my changes
                </Button>
              </>
            ) : autosave.shown === "failed" ? (
              <Button variant="primary" size="sm" className="min-h-11 sm:min-h-8" onClick={() => void autosave.flush()}>
                Retry
              </Button>
            ) : null}
          </div>
          {conflictRows.length ? (
            <details className="mx-auto max-w-6xl px-4 pb-3 text-sm sm:px-6">
              <summary className="cursor-pointer font-medium text-brand-700">Compare both versions ({conflictRows.length} {conflictRows.length === 1 ? "change" : "changes"})</summary>
              <table className="mt-2 w-full max-w-3xl table-fixed border-collapse overflow-hidden rounded-lg bg-card text-left text-xs">
                <thead className="bg-state-selected text-strong">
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

      <div className={cn("mx-auto grid w-full max-w-6xl flex-1 content-start gap-6 px-4 py-6 pb-36 sm:px-6", stepId !== "outcome" && "lg:grid-cols-[minmax(0,1fr)_21rem]")}>
        <main className="grid min-w-0 content-start gap-4" aria-labelledby="step-heading">
          {/* On the review stage it is where the plan is, so it changes where the Owner pressed; elsewhere it leads. */}
          {stepId !== "build" ? purchaseStatus : null}
          <div className="grid gap-5 glass-card rounded-2xl p-4 sm:p-7">
            {stepId === "outcome" ? <OutcomeStep form={form} update={update} access={view.scope.access} proposal={proposal} onLater={() => { update({ deferred: form.secondary }); void go("essentials"); }} /> : null}
            {stepId === "essentials" ? <EssentialsStep view={view} form={form} update={update} /> : null}
            {stepId === "context" ? <ContextStep view={view} form={form} update={update} records={records} onLeave={(href) => void leaveTo(href)} /> : null}
            {stepId === "build" && form.priority ? (
              <>
                <StepHeading
                  id="step-heading"
                  eyebrow={`Step 4 · ${STAGES[3].label}`}
                  title={built ? "Review your changes" : "Review your workspace"}
                  lead={built ? "This is what your team makes from your answers now. Updating refreshes only the drafts you haven’t edited." : needsPlan ? "Here’s what your team can prepare from what you told us. Check it, then choose the plan that covers it." : "Here’s what your team will prepare from what you told us. Check it, then build."}
                />
                <SelectionPreview preview={preview} stale={!settled || (preview != null && preview.revision !== setup.revision)} onEdit={(to) => void go(to as StageId)} onAside={(row) => setAside(row.outcome, row.state !== "deferred")} />
                {purchaseStatus}
                {theirs ? (
                  <section id="plan-step" aria-label="Your plan" className="grid gap-2">
                    {returned && theirs.hosted && theirs.state !== "review" && returnedPurchase === theirs.intentId ? (
                      <PaymentReturn purchase={theirs.intentId} />
                    ) : (
                      <IntentDialog
                        key={theirs.intentId}
                        intentId={theirs.intentId}
                        inline
                        onClose={() => {
                          setFolded(theirs.intentId);
                          quietly(cancelPlan({ companyId, intentId: theirs.intentId }), "setup.cancelPlan");
                        }}
                      />
                    )}
                    <p className="text-xs text-muted-foreground">Your answers and preview are saved. Once billing confirms the plan, your workspace is built from them, even if you close this page.</p>
                  </section>
                ) : pending ? null : (
                  <PlanReview review={review} busy={busy} onChoose={(chosen) => void choosePlan(chosen)}>
                    {preview?.ready && !built ? (
                      <p className="text-sm text-muted-foreground">
                        Or{" "}
                        <button type="button" className="min-h-11 rounded font-medium text-brand-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500 sm:min-h-0" disabled={busy} onClick={() => void startBuild()}>
                          build what your plan includes now
                        </button>
                        . The rest stays in your setup.
                      </p>
                    ) : null}
                  </PlanReview>
                )}
                {!needsPlan && !built ? <Connections priority={form.priority} secondary={form.secondary} onLeave={(href) => void leaveTo(href)} /> : null}
                <Autonomy outcomes={chosenAgents.map((row) => ({ id: row.id, agent: row.agent, agentName: row.agentName }))} />
              </>
            ) : null}
            {stepId === "result" && form.priority ? (
              view.workspace ? (
                <>
                  <StepHeading id="step-heading" eyebrow={`Step 5 · ${STAGES[4].label}`} title={overview ? overview.headline : "Reading your results"} lead={!overview ? undefined : overview.counts.running ? "Results appear here as they’re ready. You can leave: the work keeps going." : "Open each one and change what you like. Nothing is published or sent until you do it."} />
                  {overview ? (
                    <>
                      {outdated || missing ? <UpdateNotice outdated={outdated} busy={busy} disabled={!settled} onUpdate={() => void startBuild()} onReview={() => void go("build")} /> : null}
                      <TeamResults status={overview} onOpen={(href, key) => void leaveTo(href, key)} onTakeUp={(row) => void takeUp(row)} busy={busy} />
                      <Connections priority={form.priority} secondary={form.secondary} onLeave={(href) => void leaveTo(href)} />
                      <Autonomy outcomes={chosenAgents.map((row) => ({ id: row.id, agent: row.agent, agentName: row.agentName }))} />
                      <FinishSetup status={overview} onChange={() => void go("outcome")} onFinished={() => router.push(LANDING_PATH)} beforeFinish={() => autosave.flush()} />
                    </>
                  ) : (
                    <Skeleton className="h-64 rounded-2xl" />
                  )}
                </>
              ) : (
                <ClassicResult companyId={companyId} onEdit={() => void go("context")} onLater={() => setLeaving(true)} beforeLeave={() => autosave.flush()} onChange={() => void go("outcome")} onRebuild={() => void startBuild()} busy={busy} />
              )
            ) : null}

            {error ? (
              <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-sm text-strong" role="alert">
                {error}
              </div>
            ) : null}
          </div>

          {/* On a phone the team is one line under the work, open when wanted; the results list already is the team. */}
          {stepId !== "result" ? <TeamSummary status={overview}>{team(false)}</TeamSummary> : null}
        </main>

        {/* The first screen draws the team itself, over the page's full width (art/team-threads.tsx). */}
        <aside className={stepId === "outcome" ? "hidden" : "hidden lg:block"} aria-label="Your AI team, live">
          <div className="sticky top-6 grid gap-4">
            <div className="max-h-[calc(100dvh-8rem)] overflow-y-auto glass-card rounded-2xl p-4">{team(stepId !== "result")}</div>
          </div>
        </aside>
      </div>

      <footer className="glass-bar fixed inset-x-0 bottom-0 z-10 border-t pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-3 sm:px-6">
          {previous ? (
            <Button variant="ghost" className="min-h-11" onClick={() => void go(previous)} disabled={busy || autosave.status === "saving"}>
              <ArrowLeft aria-hidden />
              Back
            </Button>
          ) : null}
          <p className="order-first basis-full text-xs text-muted-foreground empty:hidden sm:order-none sm:min-w-0 sm:flex-1 sm:basis-0 sm:text-right" aria-live="polite">
            {blocked ?? ""}
          </p>
          <div className="ml-auto flex min-w-0 flex-wrap justify-end gap-2">
            {stepId === "result" ? (
              <Button variant="primary" size="lg" className="min-h-11" onClick={() => void leaveWith(() => enter({ companyId }))} loading={busy}>
                Open my workspace
                <ArrowRight aria-hidden />
              </Button>
            ) : stepId !== "build" ? (
              <Button variant="primary" size="lg" className="min-h-11" onClick={() => void next()} disabled={Boolean(blocked) || busy} loading={autosave.status === "saving" && busy}>
                Continue
                <ArrowRight aria-hidden />
              </Button>
            ) : theirs || pending ? (
              <p className="text-sm text-muted-foreground">{theirs ? "Finish with your plan above." : purchase?.words}</p>
            ) : needsPlan && option ? (
              <Button variant="primary" size="lg" className="min-h-11" onClick={() => void choosePlan(option)} disabled={busy || review?.billingReady === false} loading={busy}>
                Review {option.name}
                <ArrowRight aria-hidden />
              </Button>
            ) : built && !outdated && !missing ? (
              <Button variant="primary" size="lg" className="min-h-11" onClick={() => void go("result")} disabled={busy}>
                See your results
                <ArrowRight aria-hidden />
              </Button>
            ) : needsPlan && !preview?.ready ? (
              // No single plan on sale covers it: the options above say what each one leaves out.
              <p className="text-sm text-muted-foreground">{review?.options.length ? "Choose a plan above to continue." : "Your answers are saved."}</p>
            ) : (
              <Button variant="primary" size="lg" className="min-h-11" onClick={() => void startBuild()} disabled={busy || !form.priority || !preview?.ready} loading={busy}>
                <Rocket aria-hidden />
                {built ? "Update my workspace" : "Build my workspace"}
              </Button>
            )}
          </div>
        </div>
      </footer>

      <Modal open={leaving} onClose={() => setLeaving(false)} title="Save and exit setup?" description="Everything you entered is saved.">
        <div className="grid gap-3 text-sm">
          <p className="text-muted-foreground">
            {built
              ? "The preparation you started keeps running in the background, and you'll be notified when results are ready. Your agents send nothing and publish nothing on their own."
              : pending
                ? "Your plan is still being confirmed. When it is, your workspace is built from these answers, whether or not this page is open."
                : "Nothing has been prepared yet and no agent work has started. Come back from Home whenever you're ready: setup opens where you left it."}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" className="min-h-11" onClick={() => setLeaving(false)}>
              Stay in setup
            </Button>
            <Button variant="primary" className="min-h-11" loading={busy} onClick={() => void leaveWith(() => exit({ companyId }))}>
              Save and open my workspace
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

/** The team in one line, for a phone: who is on it and where things stand. Opens to the full panel. */
function TeamSummary({ status, children }: { status: Overview | undefined; children: React.ReactNode }) {
  const rows = (status?.outcomes ?? []).filter((row) => row.chosen && row.stage !== "deferred");
  return (
    <details className="group glass-card rounded-2xl lg:hidden">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-2.5 rounded-2xl px-4 py-2 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
        <span className="flex -space-x-2" aria-hidden>
          {rows.slice(0, 5).map((row) => (
            <span key={row.id} className="rounded-full ring-2 ring-card">
              <AgentAvatar agent={avatarOf(row)} size="xs" />
            </span>
          ))}
        </span>
        <span className="min-w-0 flex-1">
          Your AI team
          <span className="block text-xs font-normal text-muted-foreground">{status === undefined ? "Loading…" : rows.length ? (status.owner.built ? status.summary : `${rows.length === 1 ? "1 agent" : `${rows.length} agents`}. See what each will prepare`) : "No one chosen yet"}</span>
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
      </summary>
      <div className="border-t border-border p-3">{children}</div>
    </details>
  );
}

/** The earlier results panel, for a company the rebuilt one is switched off for (convex/lib/setup/rollout.ts). */
function ClassicResult({ companyId, onEdit, onLater, beforeLeave, onChange, onRebuild, busy }: { companyId: ReturnType<typeof useCompany>["companyId"]; onEdit: () => void; onLater: () => void; beforeLeave: () => Promise<boolean>; onChange: () => void; onRebuild: () => void; busy: boolean }) {
  const status = useQuery(api.setup.buildStatus, { companyId });
  const started = status?.started ? status : null;
  return (
    <>
      <StepHeading id="step-heading" eyebrow="Your first results" title={started ? (started.counts.preparing && !started.counts.usable ? "Your workspace is being prepared" : started.headline) : "Reading your results"} lead={started?.counts.preparing ? "Results appear here as they're ready. You can leave: the work keeps going." : undefined} />
      {started ? <ResultPanel status={started} onEdit={onEdit} onFinishLater={onLater} beforeLeave={beforeLeave} /> : <Skeleton className="h-48 rounded-2xl" />}
      {started ? <OutcomeStatus outcomes={started.outcomes} onChange={onChange} onRebuild={onRebuild} busy={busy} /> : null}
    </>
  );
}

type Resolution = Extract<NonNullable<FunctionReturnType<typeof api.setup.buildStatus>>, { started: true }>["outcomes"][number];

const RESOLUTION_WORDS: Record<Resolution["state"], string> = {
  ready: "Ready to review",
  working: "Being prepared",
  waiting: "Needs you",
  not_added: "Not added yet",
  needs_plan: "Needs a plan",
  paused: "Paused",
  failed: "Couldn't be prepared",
  checked: "Checked",
  deferred: "Set aside",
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
    <section className="grid gap-3 glass-card rounded-2xl p-4" aria-labelledby="outcome-status">
      <h2 id="outcome-status" className="text-base font-semibold text-strong">
        Everything you asked for
      </h2>
      <ul className="grid gap-2">
        {outcomes.map((row) => (
          <li key={row.priority} className="grid gap-1 rounded-xl border border-border px-3.5 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
            <div className="min-w-0">
              <p className="font-medium text-strong">
                {OUTCOMES[row.outcome].title}
                {row.primary ? <span className="ml-2 rounded-full bg-state-selected px-2 py-0.5 text-2xs font-semibold text-brand-700">First</span> : null}
              </p>
              <p className="text-muted-foreground">
                <span className={cn("font-medium", row.state === "ready" ? "text-success" : row.state === "waiting" || row.state === "needs_plan" || row.state === "failed" ? "text-strong" : "text-muted-foreground")}>{RESOLUTION_WORDS[row.state]}.</span> {row.state === "ready" || row.state === "working" ? null : row.words}
              </p>
            </div>
            {row.action ? (
              <a href={row.action.href} className="inline-flex min-h-11 items-center gap-1 justify-self-start rounded-lg px-2 text-sm font-medium text-brand-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500 sm:justify-self-end">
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
  const first = form.priority ? OUTCOMES[outcomeOf(form.priority)] : null;
  return (
    <div className="grid gap-4">
      <div className="rounded-xl bg-state-selected px-3 py-2.5 text-sm">
        <p className="text-xs font-medium text-brand-700">First outcome</p>
        <p className="text-strong">{first ? first.title : "Not chosen yet"}</p>
        {first ? <p className="mt-0.5 text-xs text-muted-foreground">{first.promise}</p> : null}
        {form.secondary.length ? <p className="mt-1.5 text-xs text-strong">Also: {[...new Set(form.secondary.map((value) => OUTCOMES[outcomeOf(value)].title + (form.deferred.includes(value) ? " (later)" : "")))].join(", ")}</p> : null}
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

