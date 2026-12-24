"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { BookOpen, ChevronDown, Trash2 } from "@/components/icons";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Agent } from "../../../../convex/lib/statuses";

const when = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/**
 * What the agent knows (convex/agentKnowledge.ts): the business facts its runs read, each with its source and age,
 * and the company memory every agent reads. Collapsed until asked for. The Owner's, since memory is theirs to change.
 */
export function KnowledgeCard({ agent, name, className }: { agent: Agent; name: string; className?: string }) {
  const { companyId, role } = useCompany();
  const [open, setOpen] = useState(false);
  const data = useQuery(api.agentKnowledge.forAgent, role === "owner" && open ? { companyId, agent } : "skip");
  const remove = useMutation(api.agentRuntime.deleteMemory);
  const { busy, error, run } = useRun();
  if (role !== "owner") return null;
  const id = `knowledge-${agent}`;
  return (
    <section aria-label={`What ${name} knows`} className={cn("rounded-2xl border border-[#e7e3f5] dark:border-border bg-card p-4 sm:p-5", className)}>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 text-left">
        <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-[#eee8ff] dark:bg-white/10 text-[#6838ef] dark:text-[#C3B6FE]">
          <BookOpen className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-strong">What {name} knows</span>
          <span className="block text-xs text-muted-foreground">The facts it reads before it works, and where each one comes from.</span>
        </span>
        <ChevronDown aria-hidden className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open ? (
        <div id={id} className="mt-4 grid gap-4 border-t border-[#e7e3f5] dark:border-border pt-3 text-sm">
          {!data ? <p className="text-muted-foreground">Loading…</p> : null}
          {data?.sections.map((section) => (
            <div key={section.section}>
              <h3 className="text-xs font-medium text-muted-foreground">{section.label}</h3>
              <ul className="mt-1.5 grid gap-1.5">
                {section.lines.map((line, index) => (
                  <li key={index} className="text-strong">
                    {line.text}{" "}
                    <span className="text-xs text-muted-foreground">
                      ({line.kind}, {when(line.asOf)}
                      {line.stale ? ", may be out of date" : ""})
                    </span>
                    {line.href ? (
                      <>
                        {" "}
                        <Link href={line.href} className="text-xs font-medium text-[#5126c7] dark:text-[#C3B6FE] hover:underline">
                          Source
                        </Link>
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {data?.missing.length ? (
            <div>
              <h3 className="text-xs font-medium text-muted-foreground">Not known yet</h3>
              <ul className="mt-1.5 grid gap-1 text-muted-foreground">
                {data.missing.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {data ? (
            <div>
              <h3 className="text-xs font-medium text-muted-foreground">Remembered for the whole business</h3>
              {data.memories.length === 0 ? <p className="mt-1.5 text-muted-foreground">Nothing yet. Tell {name} in chat, or add it in Settings › Agents.</p> : null}
              <ul className="mt-1.5 grid gap-1.5">
                {data.memories.map((memory) => (
                  <li key={memory.memoryId} className="flex items-start gap-2">
                    <span className="min-w-0 flex-1 text-strong">
                      {memory.text} <span className="text-xs text-muted-foreground">({memory.by}, {when(memory.updatedAt)})</span>
                    </span>
                    <button type="button" disabled={busy} onClick={() => void run(() => remove({ companyId, memoryId: memory.memoryId }))} aria-label={`Forget: ${memory.text.slice(0, 60)}`} className="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-strong disabled:opacity-40">
                      <Trash2 className="size-3.5" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted-foreground">
                Current records (prices, services and your permission levels) always win over anything remembered. Edit memory in{" "}
                <Link href="/app/settings/agents" className="font-medium text-[#5126c7] dark:text-[#C3B6FE] hover:underline">
                  Settings › Agents
                </Link>
                .
              </p>
            </div>
          ) : null}
          {data?.withheld.length ? <p className="text-xs text-muted-foreground">Not shown to {name}, by its role: {data.withheld.join(", ")}.</p> : null}
          <FormError message={error} />
        </div>
      ) : null}
    </section>
  );
}
