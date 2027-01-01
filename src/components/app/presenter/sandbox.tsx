"use client";

/**
 * The sandbox's own controls (docs/environments/02-sandbox.md): a strip that says this is the sandbox, and a small
 * floating panel with Health (and Live AI) and, for Founders, Access. Shown only when the backend says it is the
 * sandbox and the signed-in person has a role there (api.environmentHealth.probe); the build flag alone shows nothing.
 */
import { useMutation, useQuery } from "convex/react";
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { sandboxBuild } from "@/lib/app/internal-build";
import { presenterDemoBuild } from "@/lib/app/presenter-demo";
import { cn } from "@/lib/utils";
import { api } from "../../../../convex/_generated/api";
import { AccessPanel } from "./studio-access";
import { HealthPanel } from "./studio-health";

/** Who the signed-in person is on this internal backend, or undefined while it loads. Off an internal build it never asks. */
export function useInternalProbe() {
  return useQuery(api.environmentHealth.probe, sandboxBuild() || presenterDemoBuild() ? {} : "skip");
}

/** Keeps "last active" current and marks an invited person active on their first visit. */
export function useInternalTouch(enabled: boolean) {
  const touch = useMutation(api.internalAccess.touch);
  useEffect(() => {
    if (!enabled) return;
    void touch({}).catch(() => { /* Internal build: "last active" is a little old until the next one. */ });
    const timer = window.setInterval(() => void touch({}).catch(() => { /* Internal build: "last active" is a little old until the next one. */ }), 10 * 60_000);
    return () => window.clearInterval(timer);
  }, [enabled, touch]);
}

export function useSandboxMember(): boolean {
  const probe = useInternalProbe();
  return probe?.kind === "sandbox" && "member" in probe && probe.member === true;
}

export function SandboxIndicator() {
  return (
    <div role="status" className="flex items-center justify-center gap-2 border-b border-brand-200 bg-brand-50 px-app-gutter py-1 text-xs text-brand-900 dark:border-brand-800 dark:bg-brand-950/50 dark:text-brand-100">
      <span className="inline-flex items-center gap-1.5 font-semibold">
        <span aria-hidden className="size-1.5 rounded-full bg-brand-500" />
        Sandbox
      </span>
      <span className="hidden sm:inline">Unreleased work on its own database. Outside services are off unless a Founder turns them on.</span>
    </div>
  );
}

export function SandboxConsole() {
  const probe = useInternalProbe();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"health" | "access">("health");
  const capabilities = useMemo(() => new Set(probe && "capabilities" in probe && probe.capabilities ? probe.capabilities : []), [probe]);
  if (!probe || probe.kind !== "sandbox" || !("member" in probe) || !probe.member) return null;
  if (!open) {
    return (
      <div className="fixed right-4 bottom-4 z-50 xl:right-[calc(var(--app-panel-width)+1rem)]">
        <Button size="sm" variant="outline" onClick={() => setOpen(true)} className="border-brand-200 shadow-lg">
          <span aria-hidden className="mr-1 size-2 rounded-full bg-brand-500" />
          Sandbox
        </Button>
      </div>
    );
  }
  const tabs = [
    { key: "health" as const, label: "Health and live AI", allowed: capabilities.has("health") },
    { key: "access" as const, label: "Access", allowed: capabilities.has("manage_access") },
  ].filter((row) => row.allowed);
  return (
    <section aria-label="Sandbox controls" className="fixed right-4 bottom-4 z-50 flex max-h-[min(44rem,calc(100dvh-6rem))] w-[min(27rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-brand-200 bg-card text-sm shadow-2xl xl:right-[calc(var(--app-panel-width)+1rem)]">
      <header className="flex items-center gap-2 border-b border-border bg-[#F8F9FC] px-3 py-2 dark:bg-transparent">
        <span aria-hidden className="size-2 rounded-full bg-brand-500" />
        <span className="font-semibold text-strong">Sandbox</span>
        <span className="rounded bg-brand-950 px-1.5 py-0.5 text-2xs font-medium text-brand-300">{probe.roleName}</span>
        <Button size="xs" variant="ghost" className="ml-auto" onClick={() => setOpen(false)}>
          Collapse
        </Button>
      </header>
      <nav className="flex gap-1 border-b border-border px-2 py-1.5">
        {tabs.map((row) => (
          <button key={row.key} type="button" onClick={() => setTab(row.key)} aria-pressed={tab === row.key} className={cn("rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted", tab === row.key && "bg-brand-950 text-brand-300")}>
            {row.label}
          </button>
        ))}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">{tab === "access" ? <AccessPanel canResetOthers={false} canAudit={capabilities.has("view_audit")} /> : <HealthPanel />}</div>
    </section>
  );
}
