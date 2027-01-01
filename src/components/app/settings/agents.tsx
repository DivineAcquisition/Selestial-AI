"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";

import { CollaborationSettings } from "@/components/app/agent-collab/settings";
import { AGENT_NAME } from "@/components/app/agent";
import { AgentControls } from "@/components/app/agent-operations/controls";
import { SETTINGS_AGENTS } from "@/components/app/agent-operations/views";
import { TeamRuntime } from "@/components/app/agent-runtime/settings";
import { AgentPermissions } from "@/components/app/screens/agent-permissions";
import { ArrowLeft, ChevronDown } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { AGENTS } from "@/lib/app/navigation";
import { linkTo } from "@/lib/app/navigation-helpers";

import type { Agent } from "../../../../convex/lib/statuses";
import { cn } from "@/lib/utils";

/** Agents not released yet. Listed so owners know what's coming, with nothing to set. */
function ComingSoon() {
  const later = AGENTS.filter((agent) => agent.backendAgent === null);
  const [open, setOpen] = useState(false);
  if (later.length === 0) return null;
  return (
    <section className="rounded-2xl border border-border bg-card">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="coming-soon-agents"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:px-5"
      >
        <span>
          <span className="font-medium text-strong">Coming soon</span>
          <span className="ml-2 text-xs text-muted-foreground">
            {later.length} more agent{later.length === 1 ? "" : "s"}
          </span>
        </span>
        <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open ? (
        <ul id="coming-soon-agents" className="grid gap-2 border-t border-border px-4 py-3 sm:grid-cols-2 sm:px-5">
          {later.map((agent) => (
            <li key={agent.id} className="rounded-lg border border-dashed border-border px-3 py-2 text-sm">
              <span className="font-medium text-strong">{agent.label}</span>
              <span className="block text-xs text-muted-foreground">{agent.responsibility}</span>
            </li>
          ))}
          <li className="text-xs text-muted-foreground sm:col-span-2">Their controls will appear here when they&apos;re released.</li>
        </ul>
      ) : null}
    </section>
  );
}

/**
 * Settings › Agent permissions. Without `?agent=`: every agent in one compact list (state, what it may do without asking,
 * Manage) and, apart from it, what applies to the whole team. With `?agent=<id>`: that agent's own Controls, the same
 * editor its operations page shows, with a way back to the list.
 */
export function AgentSettings() {
  return (
    <Suspense fallback={<Skeleton className="h-64 rounded-2xl" />}>
      <AgentSettingsBody />
    </Suspense>
  );
}

const RELEASED = new Set(AGENTS.filter((agent) => agent.backendAgent !== null).map((agent) => agent.backendAgent as string));

function AgentSettingsBody() {
  const params = useSearchParams();
  const chosen = params.get("agent");
  if (chosen && RELEASED.has(chosen)) {
    const agent = chosen as Agent;
    const name = AGENT_NAME[agent];
    const page = linkTo(AGENTS.find((row) => row.backendAgent === agent)?.id ?? agent);
    return (
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link href={SETTINGS_AGENTS} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg text-sm font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
            <ArrowLeft aria-hidden className="size-4" /> All agents
          </Link>
          {page ? (
            <Link href={page} className="inline-flex min-h-11 items-center text-sm font-medium text-brand-600 underline-offset-2 hover:underline dark:text-brand-300">
              Open {name}&apos;s page
            </Link>
          ) : null}
        </div>
        <h2 className="font-heading type-section text-strong">{name}</h2>
        <AgentControls agent={agent} name={name} />
      </div>
    );
  }
  return (
    <div className="grid gap-6">
      <AgentPermissions />
      <TeamRuntime />
      <CollaborationSettings />
      <ComingSoon />
      <p className="text-sm text-muted-foreground">
        AI features like photo review and image creation are switched on in{" "}
        <Link href="/app/settings/billing?tab=usage#ai-features" className="font-medium text-brand-600 underline-offset-2 hover:underline dark:text-brand-300">
          Plan &amp; Usage
        </Link>
        .
      </p>
    </div>
  );
}
