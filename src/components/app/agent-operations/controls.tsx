"use client";

/**
 * One agent's Controls: the answer to "What can this agent do without asking me?" first, then a way to change it,
 * then the details. Used in the agent's operations page (?view=controls) and, the same component, when Settings ›
 * Agents opens one agent (?agent=). Three things are kept apart because they are different:
 *   - operating state: paused (this agent), its runtime switched off, or stopped team-wide;
 *   - permission policy: each action's level, summarised as a mode derived from the effective levels;
 *   - work awaiting approval: what is already waiting in Approvals.
 *
 * Every summary is derived from api.permissions.list (the same checks execution uses). Nothing is inferred or saved on
 * load. A mode change is previewed by the server and applied in one atomic, revision-checked mutation
 * (permissions.applyAgentPreset); Cancel writes nothing. Only the Owner changes anything; others are told who can.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { Component, useId, useState } from "react";

import { KnowledgeCard } from "@/components/app/agent-runtime/knowledge";
import { ReadinessView } from "@/components/app/agent-runtime/readiness";
import { AgentRuntimeFor } from "@/components/app/agent-runtime/settings";
import { canManage, useCompany } from "@/components/app/company";
import { LoadProblem } from "@/components/app/load-problem";
import { isUnavailable } from "@/components/app/recovery";
import { FormError, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { ActionHistory, ControlHistory } from "@/components/app/screens/agent-controls";
import { LEVELS, PermissionRow, type Action } from "@/components/app/screens/agent-permissions";
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronDown, Hand, PauseCircleIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { levelCounts, modeAvailable, modeOf, MODE_WORDS, type AgentMode, type DerivedMode, type ModeAction } from "../../../../convex/lib/controls/agentModes";
import { modeSentence, toModeActions } from "./modes";
import type { Agent } from "../../../../convex/lib/statuses";
import { permissionsLinkFor, SETTINGS_AGENTS } from "./views";

const link = "font-medium text-brand-600 underline-offset-2 hover:underline dark:text-brand-300";
const MODES: AgentMode[] = ["ask_first", "act_and_notify", "automatic"];
const LEVEL_LABEL = Object.fromEntries(LEVELS.map((level) => [level.id, level.label])) as Record<string, string>;

/** A read that is refused, or fails, stays inside Controls and says which it was, instead of taking down the page. */
class ControlsBoundary extends Component<{ children: React.ReactNode }, { failed: "refused" | "broken" | null }> {
  state = { failed: null as "refused" | "broken" | null };
  static getDerivedStateFromError(error: unknown) {
    return { failed: isUnavailable(error) ? "refused" : "broken" };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    if (this.state.failed === "broken")
      return (
        <LoadProblem title="Agent Controls didn’t load." onRetry={() => this.setState({ failed: null })}>
          Check your connection and try again.
        </LoadProblem>
      );
    return (
      <p role="alert" className="rounded-2xl border border-border bg-card p-4 text-sm text-muted-foreground">
        Your access doesn&apos;t include Agent Controls. Ask your company&apos;s Owner.
      </p>
    );
  }
}

export function AgentControls({ agent, name }: { agent: Agent; name: string }) {
  const { role } = useCompany();
  if (!canManage(role))
    return (
      <section aria-labelledby={`${agent}-controls`} className="grid gap-2 rounded-2xl border border-border bg-card p-4 text-sm sm:p-5">
        <h2 id={`${agent}-controls`} className="font-heading type-section text-strong">
          What {name} can do without asking
        </h2>
        <p className="text-muted-foreground">Owners and Managers see {name}&apos;s permissions. Only the company&apos;s Owner changes them.</p>
      </section>
    );
  return (
    <ControlsBoundary>
      <ScopedControls agent={agent} name={name} />
    </ControlsBoundary>
  );
}

function ScopedControls({ agent, name }: { agent: Agent; name: string }) {
  const { companyId, role } = useCompany();
  const permissions = useQuery(api.permissions.list, { companyId });
  const workspace = useQuery(api.controls.workspace, { companyId });
  const readiness = useQuery(api.agentReadiness.forAgent, { companyId, agent });
  const [editing, setEditing] = useState(false);
  const [history, setHistory] = useState<string | null>(null);
  const editorId = useId();
  if (!permissions || !workspace) return <Skeleton className="h-64 rounded-2xl" />;
  const owner = workspace.canEdit;
  const row = workspace.agents.find((item) => item.agent === agent);
  const actions = (permissions.actions as Action[]).filter((action) => action.agent === agent);
  const modeActions = toModeActions(actions);
  const mode = modeOf(modeActions);
  const counts = levelCounts(modeActions);
  const sentence = modeSentence(mode, name);
  // A real blocker is an action that is on but can't run until something is set up. A deliberate "Ask me first" is not one.
  const blocked = actions.filter((action) => action.status?.status === "setup_required" && action.level !== "off");
  const paused = permissions.pausedAgents.includes(agent);
  const summary = [counts.automatic && `${counts.automatic} automatic`, counts.notifying && `${counts.notifying} act and notify you`, counts.asking && `${counts.asking} ask you first`, counts.off && `${counts.off} off`].filter(Boolean).join(", ");

  return (
    <div className="grid min-w-0 gap-6">
      <section aria-labelledby={`${agent}-controls`} className="grid gap-4 rounded-2xl border border-border bg-card p-4 sm:p-5">
        <div className="grid gap-1">
          <h2 id={`${agent}-controls`} className="font-heading type-section text-strong">
            What {name} can do without asking you
          </h2>
          <p className="flex flex-wrap items-center gap-2 text-sm text-strong">
            <Badge variant={mode === "custom" ? "outline" : mode === "all_off" ? "warning" : "info"} size="sm">
              {sentence.label}
            </Badge>
            <span>{sentence.words}</span>
          </p>
          {summary ? <p className="text-sm text-muted-foreground">Of {counts.total} actions: {summary}.{counts.unavailable ? ` ${counts.unavailable} not available yet.` : ""}</p> : null}
        </div>

        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div className="grid gap-0.5">
            <dt className="text-xs font-semibold text-muted-foreground">Operating state</dt>
            <dd className="flex items-center gap-1.5 text-strong">
              {workspace.suspended ? (
                <>
                  <AlertTriangle aria-hidden className="size-4 text-warning-foreground" /> Outbound activity suspended by Selestial
                </>
              ) : paused ? (
                <>
                  <PauseCircleIcon aria-hidden className="size-4" /> Paused: starts nothing new
                </>
              ) : (
                <>
                  <CheckCircle2 aria-hidden className="size-4 text-success" /> Running
                </>
              )}
            </dd>
            {owner && !workspace.suspended ? <PauseToggle agent={agent} name={name} paused={paused} /> : null}
          </div>
          <div className="grid gap-0.5">
            <dt className="text-xs font-semibold text-muted-foreground">Waiting for approval</dt>
            <dd className="text-strong">
              {row?.awaitingApproval ? (
                <Link href="/app/approvals" className={link}>
                  {row.awaitingApproval} in Approvals
                </Link>
              ) : (
                "Nothing waiting"
              )}
            </dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-xs font-semibold text-muted-foreground">Plan</dt>
            <dd className="text-strong">{row && !row.plan.ok ? (row.plan.words ?? "Not on your plan") : "Included"}</dd>
          </div>
        </dl>

        {blocked.length ? (
          <ul className="grid gap-1.5 rounded-xl border border-warning/40 bg-warning/5 px-3.5 py-3 text-sm" aria-label="Needs setup">
            {blocked.slice(0, 3).map((action) => (
              <li key={action.key} className="flex flex-wrap items-start gap-x-2 gap-y-0.5">
                <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="font-medium text-strong">{action.label}:</span> <span className="text-muted-foreground">{action.status?.reason}</span>
                </span>
                {action.status?.next ? (
                  <Link href={permissionsLinkFor(action.status.next.href, agent)} className={cn("inline-flex min-h-9 items-center gap-1", link)}>
                    {action.status.next.label} <ArrowRight aria-hidden className="size-3.5" />
                  </Link>
                ) : null}
              </li>
            ))}
            {blocked.length > 3 ? <li className="text-xs text-muted-foreground">{blocked.length - 3} more below.</li> : null}
          </ul>
        ) : null}

        {owner ? <ModeChooser agent={agent} name={name} actions={modeActions} current={mode} /> : <p className="text-sm text-muted-foreground">Only the company&apos;s Owner changes what {name} may do.</p>}

        <div>
          <Button variant="outline" aria-expanded={editing} aria-controls={editorId} onClick={() => setEditing((value) => !value)} className="max-sm:h-11">
            {editing ? "Hide each action" : owner ? "Customize permissions" : "See each action"}
            <ChevronDown aria-hidden className={cn("size-4 transition-transform motion-reduce:transition-none", editing && "rotate-180")} />
          </Button>
        </div>
        {editing ? (
          <div id={editorId} className="grid gap-4 border-t border-border pt-3">
            {owner ? <p className="text-xs text-muted-foreground">Lowering a level applies at once. Raising one shows what it would change before you confirm.</p> : null}
            {LEVEL_GROUPS.map((group) => {
              const rows = actions.filter(group.test).sort((a, b) => a.label.localeCompare(b.label));
              if (!rows.length) return null;
              return (
                <section key={group.id} aria-label={group.label}>
                  <h3 className="text-xs font-semibold text-muted-foreground">
                    {group.label} · {rows.length}
                  </h3>
                  <ul className="divide-y divide-border">
                    {rows.map((action) => (
                      <PermissionRow
                        key={`${action.key}:${action.level}:${action.perActionCents}:${action.perDayCents}:${action.until}:${permissions.revision}`}
                        action={action}
                        canEdit={owner}
                        rule={workspace.rules[action.key]}
                        revision={permissions.revision}
                        onHistory={() => setHistory(action.key)}
                      />
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        ) : null}
      </section>

      <section aria-labelledby={`${agent}-advanced`} className="grid gap-2">
        <h2 id={`${agent}-advanced`} className="font-heading type-section text-strong">
          Advanced settings
        </h2>
        <div className="divide-y divide-border rounded-2xl border border-border bg-card">
          <Advanced title="Connections and setup" hint="What this agent can do now, what stops more, and the fixes.">
            {readiness ? <ReadinessView readiness={{ ...readiness, checks: readiness.checks.map((check) => (check.action ? { ...check, action: { ...check.action, href: permissionsLinkFor(check.action.href, agent) } } : check)) }} /> : <Skeleton className="h-24" />}
          </Advanced>
          <Advanced title="Business knowledge, sources and memory" hint="The facts it reads before it works, and where each comes from.">
            {role === "owner" ? <KnowledgeCard agent={agent} name={name} /> : <p className="text-sm text-muted-foreground">Only the company&apos;s Owner sees and edits what agents remember.</p>}
          </Advanced>
          <Advanced title="Routines, budget and execution" hint="Whether it works on its own, its daily limits and tone, and its repeating tasks.">
            <AgentRuntimeFor agent={agent} />
          </Advanced>
          <Advanced title="Notifications" hint="Who is told when an action set to Act and notify me runs.">
            <div className="grid gap-1 text-sm text-muted-foreground">
              <p>
                <span className="font-medium text-strong">Receiving reports:</span> {workspace.reports.on.length ? workspace.reports.on.join(", ") : "nobody"}.
              </p>
              {workspace.reports.on.length === 0 ? <p className="text-warning-foreground">Nobody gets these reports right now. Actions still run, and their work is in Activity.</p> : null}
              <Link href={workspace.reports.settings} className={link}>
                Notification preferences
              </Link>
            </div>
          </Advanced>
          <Advanced title="History of changes" hint="Every change to this agent's settings, with who made it.">
            <ControlHistory owner={owner} agent={agent} />
          </Advanced>
        </div>
        <p className="text-sm text-muted-foreground">
          Managing the whole team, the team-wide stop and the rules every agent shares are in{" "}
          <Link href={SETTINGS_AGENTS} className={link}>
            Settings › Agent permissions
          </Link>
          .
        </p>
      </section>
      <ActionHistory action={history} onClose={() => setHistory(null)} />
    </div>
  );
}

/** Pausing is operating state, not a permission: it stops new work and changes no level. */
function PauseToggle({ agent, name, paused }: { agent: Agent; name: string; paused: boolean }) {
  const { companyId } = useCompany();
  const pause = useMutation(api.companies.pauseAgent);
  const resume = useMutation(api.companies.resumeAgent);
  const { busy, error, run } = useRun();
  return (
    <dd className="grid justify-items-start gap-1">
      <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => (paused ? resume : pause)({ companyId, agent }))} className="-ml-2.5 max-sm:h-11">
        {paused ? `Resume ${name}` : `Pause ${name}`}
      </Button>
      <FormError message={error} />
    </dd>
  );
}

const LEVEL_GROUPS: { id: string; label: string; test: (a: Action) => boolean }[] = [
  { id: "setup", label: "Needs setup", test: (a) => a.implemented !== false && a.level !== "off" && a.status?.status === "setup_required" },
  { id: "execute", label: "Acts automatically", test: (a) => a.implemented !== false && a.level === "execute" && a.status?.status !== "setup_required" },
  { id: "notify", label: "Acts and notifies you", test: (a) => a.implemented !== false && a.level === "execute_and_report" && a.status?.status !== "setup_required" },
  { id: "propose", label: "Asks you first", test: (a) => a.implemented !== false && a.level === "propose" && a.status?.status !== "setup_required" },
  { id: "off", label: "Off", test: (a) => a.implemented !== false && a.level === "off" },
  { id: "unavailable", label: "Not available yet", test: (a) => a.implemented === false },
];

function Advanced({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((value) => !value)} className="flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:px-5">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-strong">{title}</span>
          <span className="block text-xs text-muted-foreground">{hint}</span>
        </span>
        <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} />
      </button>
      {/* Mounted only when open, so a closed section reads nothing. */}
      {open ? (
        <div id={id} className="px-4 pb-4 sm:px-5">
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** "How should this agent work?": the three modes, the current one marked, each previewed before anything is written. */
function ModeChooser({ agent, name, actions, current }: { agent: Agent; name: string; actions: ModeAction[]; current: DerivedMode }) {
  const [chosen, setChosen] = useState<AgentMode | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const offered = MODES.filter((mode) => modeAvailable(mode, actions));
  if (!offered.length) return null;
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium text-strong">How should {name} work?</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {offered.map((mode) => {
          const words = MODE_WORDS[mode];
          const isCurrent = current === mode;
          return (
            <button
              key={mode}
              type="button"
              aria-pressed={isCurrent}
              disabled={isCurrent}
              onClick={() => {
                setDone(null);
                setChosen(mode);
              }}
              className={cn("grid min-h-11 content-start gap-0.5 rounded-xl border px-3.5 py-3 text-left focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-default", isCurrent ? "border-brand-500/60 bg-brand-500/[0.06]" : "border-border hover:border-brand-500/40")}
            >
              <span className="flex items-center gap-1.5 text-sm font-medium text-strong">
                {isCurrent ? <CheckCircle2 aria-hidden className="size-4 text-brand-300" /> : null}
                {words.label}
                {isCurrent ? <span className="sr-only">(current)</span> : null}
              </span>
              <span className="text-xs text-muted-foreground">{words.words}</span>
            </button>
          );
        })}
      </div>
      {current === "custom" ? <p className="text-xs text-muted-foreground">Now: Custom. Choosing a mode shows what would change first; nothing changes on its own.</p> : null}
      {done ? (
        <p role="status" className="text-sm text-success">
          {done}
        </p>
      ) : null}
      {chosen ? <ModePreview agent={agent} name={name} mode={chosen} onClose={() => setChosen(null)} onDone={(words) => (setDone(words), setChosen(null))} /> : null}
    </fieldset>
  );
}

function ModePreview({ agent, name, mode, onClose, onDone }: { agent: Agent; name: string; mode: AgentMode; onClose: () => void; onDone: (words: string) => void }) {
  const { companyId } = useCompany();
  const preview = useQuery(api.permissions.agentPresetPreview, { companyId, agent, preset: mode });
  const apply = useMutation(api.permissions.applyAgentPreset);
  const { busy, error, run } = useRun();
  const words = MODE_WORDS[mode];
  const newly = preview?.changes.filter((row) => row.newlyAutomatic) ?? [];
  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={`${name}: ${words.label}`} description="Nothing changes until you confirm.">
      {!preview ? (
        <Skeleton className="h-32 rounded-xl" />
      ) : (
        <div className="grid gap-4 text-sm">
          {newly.length ? (
            <div className="rounded-xl border border-brand-500/30 bg-brand-500/[0.05] px-3.5 py-3">
              <h3 className="flex items-center gap-1.5 font-medium text-strong">
                <Hand aria-hidden className="size-4" /> Will no longer ask you first ({newly.length})
              </h3>
              <ul className="mt-1 grid gap-1 text-xs text-muted-foreground">
                {newly.map((row) => (
                  <li key={row.action}>
                    <span className="text-strong">{row.label}</span>: {LEVEL_LABEL[row.from]} → {LEVEL_LABEL[row.to]}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {preview.changes.length > newly.length ? (
            <div>
              <h3 className="font-medium text-strong">Other changes ({preview.changes.length - newly.length})</h3>
              <ul className="mt-1 grid gap-1 text-xs text-muted-foreground">
                {preview.changes
                  .filter((row) => !row.newlyAutomatic)
                  .map((row) => (
                    <li key={row.action}>
                      <span className="text-strong">{row.label}</span>: {LEVEL_LABEL[row.from]} → {LEVEL_LABEL[row.to]}
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}
          {!preview.changes.length ? <p className="text-muted-foreground">Nothing would change.</p> : null}
          {preview.kept.length ? (
            <div>
              <h3 className="font-medium text-strong">Left as they are ({preview.kept.length})</h3>
              <ul className="mt-1 grid gap-1 text-xs text-muted-foreground">
                {preview.kept.map((row) => (
                  <li key={row.action}>
                    <span className="text-strong">{row.label}</span> ({LEVEL_LABEL[row.level]}): {row.why}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground">{preview.unchanged}</p>
          <FormError message={error} />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              loading={busy}
              disabled={!preview.changes.length || busy}
              onClick={() =>
                void run(async () => {
                  const result = await apply({ companyId, agent, preset: mode, expectedRevision: preview.revision });
                  onDone(result.changed ? `${name} now works as “${words.label}”: ${result.changed} action${result.changed === 1 ? "" : "s"} changed.` : "Nothing needed changing.");
                })
              }
            >
              Confirm {preview.changes.length} change{preview.changes.length === 1 ? "" : "s"}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
