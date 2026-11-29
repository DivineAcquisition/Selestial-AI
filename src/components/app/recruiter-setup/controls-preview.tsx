"use client";

import { useMutation } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Pause, Play, ShieldCheck, TriangleAlert } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { Problem, StatusBadge, useSaving, type Setup } from "./shared";

type Control = Setup["controls"][number];

const MEANING: Record<string, string> = {
  off: "Recruiter won't do this.",
  propose: "Recruiter prepares it. You approve, change or skip it.",
  execute_and_report: "Recruiter does it and tells you each time.",
  execute: "Recruiter does it. You can see it in Activity.",
};

/** One action and the modes it really supports. Raising it above Ask me first is a deliberate second click. */
function ControlCard({ control, owner }: { control: Control; owner: boolean }) {
  const { companyId } = useCompany();
  const set = useMutation(api.permissions.set);
  const { busy, problem, run } = useSaving();
  const [pending, setPending] = useState<string | null>(null);
  const rank = (level: string) => ["off", "propose", "execute_and_report", "execute"].indexOf(level);
  const choose = async (level: string) => {
    if (level === control.level) return;
    if (rank(level) > 1 && pending !== level) {
      setPending(level);
      return;
    }
    setPending(null);
    await run(async () => {
      await set({ companyId, action: control.action, level: level as "off" | "propose" | "execute_and_report" | "execute" });
      return { ok: true };
    });
  };
  const name = `mode-${control.action}`;
  return (
    <fieldset className={cn("grid gap-2 rounded-xl border bg-card p-4", control.fixedRequirementDecline ? "border-warning/40" : "border-border")} disabled={!owner || busy || control.paused || !control.implemented}>
      <legend className="-ml-1 px-1 text-[13px] font-semibold text-strong">{control.words}</legend>
      {!control.implemented ? <p className="text-xs text-muted-foreground">{control.unavailable ?? "Recruiter can't do this yet."}</p> : null}
      {control.paused ? <p className="text-xs text-warning-foreground">Recruiter is paused for this company. Resume it in Recruiter to change this.</p> : null}
      <div role="radiogroup" aria-label={control.words} className="flex flex-wrap gap-1.5">
        {control.modes.map((mode) => {
          const on = mode.level === control.level;
          return (
            <label key={mode.level} className={cn("inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-full border px-3 text-sm font-medium focus-within:outline-2 focus-within:outline-brand-500", on ? "border-brand-500/50 bg-brand-950 text-brand-300" : "border-border text-foreground hover:bg-muted/60")}>
              <input type="radio" name={name} className="sr-only" checked={on} onChange={() => void choose(mode.level)} />
              {mode.label}
            </label>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">{MEANING[pending ?? control.level]}</p>
      {pending ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/8 p-3 text-xs text-warning-foreground">
          <TriangleAlert className="size-3.5" aria-hidden />
          <span className="min-w-0 flex-1">
            {control.fixedRequirementDecline ? "Recruiter would turn applicants down on a fixed requirement without asking you. Rules on automated hiring decisions differ by state; have counsel review this first." : "Recruiter would do this without waiting for you. You can switch it back any time."}
          </span>
          <Button size="xs" variant="primary" loading={busy} onClick={() => void choose(pending)}>
            Yes, choose {control.modes.find((mode) => mode.level === pending)?.label}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setPending(null)}>
            Cancel
          </Button>
        </div>
      ) : null}
      {control.note ? <p className="text-xs text-muted-foreground">{control.note}</p> : null}
      <Problem problem={problem} />
    </fieldset>
  );
}

export function ControlsPreview({ setup, owner }: { setup: Setup; owner: boolean }) {
  const { companyId } = useCompany();
  const setStatus = useMutation(api.recruiterSetup.setRoleStatus);
  const { busy, problem, run } = useSaving();
  const role = setup.role;
  const regular = setup.controls.filter((row) => !row.fixedRequirementDecline);
  const decline = setup.controls.find((row) => row.fixedRequirementDecline);
  const live = role && role.status !== "draft";
  return (
    <section aria-labelledby="controls-title" className="grid gap-3">
      <header className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 id="controls-title" tabIndex={-1} className="font-heading text-lg tracking-tight text-strong outline-none">
            Recruiter controls
          </h2>
          <p className="text-xs text-muted-foreground">What Recruiter may do on its own, one action at a time. Preparing drafts never needs permission; sending does.</p>
        </div>
        <StatusBadge status={regular.every((row) => row.level === "propose" || row.level === "off") ? "ready" : "published"} label={regular.every((row) => row.level === "propose" || row.level === "off") ? "Asks you first" : "Some automatic"} />
      </header>
      {!owner ? <p className="text-xs text-muted-foreground">Only the Owner changes these.</p> : null}
      {regular.map((control) => (
        <ControlCard key={control.action} control={control} owner={owner} />
      ))}
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        Hiring offers are the one exception: they always come to you for approval, whatever you choose elsewhere.
      </p>
      {decline ? (
        <div className="grid gap-2">
          <h3 className="text-[13px] font-semibold text-strong">Declining on a fixed requirement</h3>
          <p className="text-xs text-muted-foreground">Separate from everything above. It applies only to a yes/no or minimum you marked as a fixed requirement and published, and starts on Ask me first. Nothing decided on judgment is ever automatic.</p>
          <ControlCard control={decline} owner={owner} />
        </div>
      ) : null}
      {live ? (
        <div className="grid gap-2 rounded-xl border border-border bg-card p-4">
          <h3 className="text-[13px] font-semibold text-strong">This role</h3>
          <p className="text-xs text-muted-foreground">{role.status === "open" ? "Pausing stops Recruiter matching or inviting people for it. People already applying keep their links, and emails already sent aren't recalled." : "Paused. Resuming lets Recruiter pick the waiting applications back up."}</p>
          <Button size="sm" variant="outline" className="justify-self-start" loading={busy} disabled={!owner || role.status === "closed"} onClick={() => void run(async () => { await setStatus({ companyId, status: role.status === "open" ? "paused" : "open" }); return { ok: true }; })}>
            {role.status === "open" ? <Pause aria-hidden /> : <Play aria-hidden />} {role.status === "open" ? "Pause recruiting for this role" : "Resume recruiting"}
          </Button>
          <Problem problem={problem} />
        </div>
      ) : null}
    </section>
  );
}
