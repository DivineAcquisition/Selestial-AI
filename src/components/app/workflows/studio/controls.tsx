"use client";

/** Pause, hold, stop, resume and delete a workflow, each saying first what happens to the records inside. */
import { useMutation } from "convex/react";
import { useState } from "react";

import type { MenuAction } from "@/components/app/clients/menu";
import { useCompany } from "@/components/app/company";
import { useConfirm } from "@/components/ui/fields";
import { controlWords, mayControl, type ControlKind, type Counts, type WorkflowState } from "@/lib/app/studio/status";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";

export type Controlled = { id: Id<"customWorkflows">; name: string; state: WorkflowState; runs: Counts };

export function useWorkflowControls(onDone?: (kind: ControlKind) => void) {
  const { companyId } = useCompany();
  const { ask, element } = useConfirm();
  const change = useMutation(api.workflowStudio.control);
  const resume = useMutation(api.workflowStudio.resume);
  const remove = useMutation(api.workflowStudio.remove);
  const [said, setSaid] = useState<{ ok: boolean; words: string } | null>(null);

  const start = (workflow: Controlled, kind: ControlKind) => {
    const words = controlWords(kind, workflow.name, workflow.runs, workflow.state);
    setSaid(null);
    void ask({
      title: words.title,
      body: words.body,
      confirmLabel: words.confirm,
      cancelLabel: words.keep,
      tone: words.danger ? "danger" : "default",
      action: async () => {
        const target = { companyId, workflowId: workflow.id };
        const answer = kind === "resume" ? await resume(target) : kind === "delete" ? await remove(target) : await change({ ...target, change: kind });
        setSaid(answer);
        if (answer.ok) onDone?.(kind);
      },
    });
  };
  const actionsFor = (workflow: Controlled, powers: readonly string[]): MenuAction[] =>
    (["pause", "hold", "resume", "stop", "delete"] as const)
      .filter((kind) => mayControl(workflow.state, kind) && powers.includes(kind === "resume" ? "resume" : kind === "delete" ? "delete" : "control"))
      .map((kind) => ({ label: controlWords(kind, workflow.name, workflow.runs, workflow.state).action, danger: kind === "stop" || kind === "delete", onSelect: () => start(workflow, kind) }));
  return { start, actionsFor, element, said, clear: () => setSaid(null) };
}
