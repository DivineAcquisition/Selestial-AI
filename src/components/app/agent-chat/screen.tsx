"use client";

import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Plus } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { AGENTS, type Agent } from "../../../../convex/lib/statuses";
import { Conversation } from "./conversation";
import { ACTIVITY_WORDS, AgentOrb } from "./orb";
import { Spark } from "./panel";

function ago(at: number): string {
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 1440)}d`;
}

/** Agent chat, full screen: every agent on the left with what it is doing, the conversation on the right. */
export function AgentChatScreen({ initialAgent, initialThread, initialDraft }: { initialAgent: string | null; initialThread: string | null; initialDraft?: string | null }) {
  const { companyId, role } = useCompany();
  const router = useRouter();
  // Every member talks to the agents, for what their own role allows (agents act as the person asking).
  const member = Boolean(role);
  const agents = useQuery(api.agentChat.agents, member ? { companyId } : "skip");
  const [picked, setAgent] = useState<Agent | null>(AGENTS.includes(initialAgent as Agent) ? (initialAgent as Agent) : null);
  // Until someone is picked: the first agent that can talk now.
  const agent = picked ?? (agents?.find((a) => a.available) ?? agents?.[0])?.agent ?? null;
  const [threadId, setThreadId] = useState<Id<"agentThreads"> | null>((initialThread as Id<"agentThreads">) ?? null);
  const threads = useQuery(api.agentChat.threads, member && agent ? { companyId, agent } : "skip");

  useEffect(() => {
    if (!agent) return;
    router.replace(`/app/agents/chat?agent=${agent}${threadId ? `&thread=${threadId}` : ""}`, { scroll: false });
  }, [agent, threadId, router]);

  if (!member) return null;
  const row = agents?.find((a) => a.agent === agent);

  return (
    <div className="flex h-[calc(100dvh-var(--app-chrome-height))] min-h-0 overflow-hidden">
      <aside className="hidden w-72 shrink-0 flex-col border-r border-border bg-card/40 md:flex">
        <div className="flex items-center gap-2 px-4 pt-4 pb-3">
          <span className="inline-flex size-7 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500 to-brand-800 text-white">
            <Spark className="size-4" />
          </span>
          <h1 className="font-heading text-base tracking-tight text-strong">Agent chat</h1>
        </div>
        <nav aria-label="Agents" className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          <ul className="grid gap-0.5">
            {agents === undefined
              ? Array.from({ length: 6 }, (_, i) => (
                  <li key={i} className="px-2 py-2">
                    <Skeleton className="h-9 w-full rounded-xl" />
                  </li>
                ))
              : agents.map((a) => (
                  <li key={a.agent}>
                    <button type="button" onClick={() => (setAgent(a.agent), setThreadId(null))} aria-current={a.agent === agent ? "page" : undefined} className={cn("flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors", a.agent === agent ? "bg-brand-500/10" : "hover:bg-muted", !a.available && "opacity-60")}>
                      <AgentOrb agent={a.agent} activity={a.activity} size="md" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="text-sm font-medium text-strong">{a.name}</span>
                          {a.unread ? <span className="size-1.5 rounded-full bg-warning" aria-label="New" /> : null}
                        </span>
                        <span className={cn("block truncate text-xs", a.activity === "working" ? "live-shimmer-text text-brand-300" : a.activity === "waiting" ? "text-warning-foreground" : "text-muted-foreground")}>{a.available ? (a.feedPreview && a.unread ? a.feedPreview : ACTIVITY_WORDS[a.activity]) : "Not switched on"}</span>
                      </span>
                    </button>
                    {a.agent === agent ? (
                      <ul className="mt-0.5 mb-1.5 ml-7 grid gap-0.5 border-l border-border pl-2">
                        <li>
                          <button type="button" onClick={() => setThreadId(null)} className={cn("flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-xs", threadId === null ? "text-strong" : "text-muted-foreground hover:text-strong")}>
                            <Plus className="size-3" aria-hidden /> New chat
                          </button>
                        </li>
                        {a.feedId ? (
                          <li>
                            <button type="button" onClick={() => setThreadId(a.feedId)} className={cn("flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-xs", threadId === a.feedId ? "text-strong" : "text-muted-foreground hover:text-strong")}>
                              <Spark className="size-3 text-brand-300" /> Updates
                              {a.unread ? <span className="ml-auto size-1.5 rounded-full bg-warning" aria-hidden /> : null}
                            </button>
                          </li>
                        ) : null}
                        {(threads ?? []).slice(0, 12).map((t) => (
                          <li key={t.id}>
                            <button type="button" onClick={() => setThreadId(t.id)} className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs", threadId === t.id ? "bg-muted text-strong" : "text-muted-foreground hover:text-strong")}>
                              <span className="min-w-0 flex-1 truncate">{t.title}</span>
                              <span className="shrink-0 text-[10px] tabular-nums opacity-70">{ago(t.lastAt)}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                ))}
          </ul>
        </nav>
      </aside>
      <main className="relative flex min-w-0 flex-1 flex-col">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-[radial-gradient(ellipse_at_top,rgba(104,56,239,0.14),transparent_70%)]" aria-hidden />
        <header className="relative flex items-center gap-3 border-b border-border px-4 py-3 md:hidden">
          <select value={agent ?? ""} onChange={(event) => (setAgent(event.target.value as Agent), setThreadId(null))} aria-label="Agent" className="h-9 rounded-lg border border-border bg-card px-2 text-sm text-strong">
            {(agents ?? []).map((a) => (
              <option key={a.agent} value={a.agent}>
                {a.name}
              </option>
            ))}
          </select>
          {threadId ? (
            <button type="button" onClick={() => setThreadId(null)} className="text-sm text-brand-300">
              New chat
            </button>
          ) : null}
        </header>
        {agent && row ? <Conversation key={`${agent}:${threadId ?? "new"}`} agent={agent} name={row.name} threadId={threadId} onThread={setThreadId} context={null} about={row.responsibility} why={row.why} draft={!threadId && initialDraft ? initialDraft.slice(0, 1000) : undefined} /> : null}
      </main>
    </div>
  );
}
