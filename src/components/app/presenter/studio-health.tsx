"use client";

/**
 * Internal Administration › Environment health and Live AI (docs/environments/00-overview.md, 04-live-ai.md). Health
 * reads the backend's own report (api.environmentHealth.health): what each part is, never a setting's value. Live AI
 * is the sandbox's switch, caps and emergency pause. "Live" or "on" means configured, not tested.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { messageOf } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { api } from "../../../../convex/_generated/api";

const STATE: Record<string, { label: string; className: string }> = {
  ok: { label: "OK", className: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100" },
  simulated: { label: "Simulated", className: "bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-100" },
  off: { label: "Off", className: "bg-muted text-strong" },
  live: { label: "Live", className: "bg-amber-100 text-amber-950 dark:bg-amber-900/40 dark:text-amber-100" },
  on: { label: "On", className: "bg-amber-100 text-amber-950 dark:bg-amber-900/40 dark:text-amber-100" },
  partly: { label: "Partly on", className: "bg-amber-100 text-amber-950 dark:bg-amber-900/40 dark:text-amber-100" },
  attention: { label: "Fix", className: "bg-destructive/10 text-destructive" },
};

function Badge({ state }: { state: string }) {
  const style = STATE[state] ?? STATE.off;
  return <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-2xs font-medium", style.className)}>{style.label}</span>;
}

export function HealthPanel() {
  const report = useQuery(api.environmentHealth.health, {});
  if (report === undefined) return <p className="text-muted-foreground">Checking…</p>;
  const problems = report.checks.filter((row) => row.state === "attention").length;
  return (
    <div className="space-y-2 text-xs">
      <p className={cn("rounded-md px-2 py-1.5 font-medium", problems ? "bg-destructive/10 text-destructive" : "bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100")}>
        {report.kind === "demo" ? "Presenter demo" : "Sandbox"} · {report.deployment} · {problems ? `${problems} item${problems === 1 ? "" : "s"} to fix` : "Nothing to fix"}
      </p>
      <ul className="space-y-1.5">
        {report.checks.map((row) => (
          <li key={row.key} className="rounded-lg border border-border p-2">
            <div className="flex items-center gap-2">
              <span className="font-medium text-strong">{row.label}</span>
              <span className="ml-auto" />
              <Badge state={row.state} />
            </div>
            <p className="mt-0.5 text-muted-foreground">{row.detail}</p>
          </li>
        ))}
      </ul>
      {report.integrations ? (
        <section className="space-y-1">
          <h3 className="font-semibold text-strong">Integrations</h3>
          <p className="text-2xs text-muted-foreground">Off until a Founder lists the host in SANDBOX_ALLOWED_HOSTS on the sandbox backend (Convex dashboard › Settings › Environment variables). On means reachable, not tested.</p>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {report.integrations.map((row) => (
              <li key={row.key} className="flex items-center gap-2 px-2 py-1">
                <span className="text-strong">{row.label}</span>
                <span className="ml-auto" />
                <Badge state={row.state} />
              </li>
            ))}
          </ul>
          {report.otherHosts.length ? <p className="text-2xs text-muted-foreground">Also allowed: {report.otherHosts.join(", ")}</p> : null}
        </section>
      ) : null}
      {report.kind === "sandbox" ? <LiveAi /> : null}
    </div>
  );
}

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

function LiveAi() {
  const me = useQuery(api.environmentHealth.probe, {});
  const overview = useQuery(api.sandboxAi.overview, {});
  const configure = useMutation(api.sandboxAi.configure);
  const pause = useMutation(api.sandboxAi.pause);
  const resume = useMutation(api.sandboxAi.resume);
  const [said, setSaid] = useState<{ ok: boolean; words: string } | null>(null);
  const [draft, setDraft] = useState<{ monthly: string; daily: string; tokens: string; models: string } | null>(null);
  if (overview === undefined || me === undefined) return null;
  if (overview === null) return null;
  const founder = me.kind === "sandbox" && "capabilities" in me && me.capabilities?.includes("manage_ai");
  const s = overview.settings;
  const run = async (work: () => Promise<unknown>, words: string) => {
    setSaid(null);
    try {
      await work();
      setSaid({ ok: true, words });
    } catch (error) {
      setSaid({ ok: false, words: messageOf(error) });
    }
  };
  const live = overview.switchOn && overview.secretSet && s.enabled && !s.paused;
  return (
    <section className="space-y-1.5 rounded-lg border border-border p-2">
      <div className="flex items-center gap-2">
        <h3 className="font-semibold text-strong">Live AI</h3>
        <span className="ml-auto" />
        <Badge state={live ? "live" : "simulated"} />
      </div>
      <p className="text-muted-foreground">
        {!overview.switchOn ? "SANDBOX_LIVE_AI is not on for this deployment, so agents use prepared responses." : !overview.secretSet ? "SANDBOX_AI_SECRET is missing or shorter than 32 characters, so every model call is refused." : !s.enabled ? "Switched off by a Founder." : s.paused ? `Paused${s.pauseReason ? `: ${s.pauseReason}` : ""}.` : "On, inside the caps below."}
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <dt className="text-muted-foreground">Today</dt>
        <dd className="text-strong">{dollars(overview.todayCents)} of {dollars(s.dailyCents)}</dd>
        <dt className="text-muted-foreground">This month</dt>
        <dd className="text-strong">{dollars(overview.monthCents)} of {dollars(s.monthlyCents)} · {overview.calls} calls{overview.unmeasured ? ` (${overview.unmeasured} estimated)` : ""}</dd>
        <dt className="text-muted-foreground">Per call</dt>
        <dd className="text-strong">up to {s.maxOutputTokensPerCall.toLocaleString()} output tokens</dd>
        <dt className="text-muted-foreground">Models</dt>
        <dd className="text-strong">{s.models.length ? s.models.join(", ") : "any"}</dd>
      </dl>
      {overview.byModel.length ? <p className="text-2xs text-muted-foreground">{overview.byModel.map((row) => `${row.model}: ${dollars(row.cents)} (${row.calls})`).join(" · ")}</p> : null}
      <div className="flex flex-wrap gap-1">
        {!s.paused ? (
          <Button size="xs" variant="destructive" onClick={() => void run(() => pause({}), "Live AI is paused. A Founder can resume it.")}>
            Emergency pause
          </Button>
        ) : founder ? (
          <Button size="xs" variant="outline" onClick={() => void run(() => resume({}), "Live AI resumed.")}>
            Resume
          </Button>
        ) : null}
        {founder ? (
          <>
            <Button size="xs" variant="outline" onClick={() => void run(() => configure({ enabled: !s.enabled, monthlyCents: s.monthlyCents, dailyCents: s.dailyCents, maxOutputTokensPerCall: s.maxOutputTokensPerCall, models: s.models }), s.enabled ? "Switched off." : "Switched on.")}>
              {s.enabled ? "Switch off" : "Switch on"}
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setDraft(draft ? null : { monthly: (s.monthlyCents / 100).toString(), daily: (s.dailyCents / 100).toString(), tokens: s.maxOutputTokensPerCall.toString(), models: s.models.join(", ") })}>
              Caps…
            </Button>
          </>
        ) : null}
      </div>
      {founder && draft ? (
        <form
          className="grid grid-cols-2 gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            void run(
              () => configure({ enabled: s.enabled, monthlyCents: Math.round(Number(draft.monthly) * 100), dailyCents: Math.round(Number(draft.daily) * 100), maxOutputTokensPerCall: Math.round(Number(draft.tokens)), models: draft.models.split(",").map((item) => item.trim()).filter(Boolean) }),
              "Caps saved.",
            );
          }}
        >
          <label>
            Monthly cap ($, at most {dollars(overview.hardLimits.monthlyCents)})
            <input value={draft.monthly} onChange={(event) => setDraft({ ...draft, monthly: event.target.value })} inputMode="decimal" className="w-full rounded border border-border bg-card px-1.5 py-0.5" />
          </label>
          <label>
            Daily cap ($)
            <input value={draft.daily} onChange={(event) => setDraft({ ...draft, daily: event.target.value })} inputMode="decimal" className="w-full rounded border border-border bg-card px-1.5 py-0.5" />
          </label>
          <label>
            Output tokens per call
            <input value={draft.tokens} onChange={(event) => setDraft({ ...draft, tokens: event.target.value })} inputMode="numeric" className="w-full rounded border border-border bg-card px-1.5 py-0.5" />
          </label>
          <label>
            Models (comma-separated, empty = any)
            <input value={draft.models} onChange={(event) => setDraft({ ...draft, models: event.target.value })} className="w-full rounded border border-border bg-card px-1.5 py-0.5" />
          </label>
          <Button size="xs" variant="primary" type="submit" className="col-span-2 justify-self-start">
            Save caps
          </Button>
        </form>
      ) : null}
      {said ? <p className={cn("rounded-md px-2 py-1.5", said.ok ? "bg-muted text-strong" : "bg-destructive/10 text-destructive")}>{said.words}</p> : null}
    </section>
  );
}
