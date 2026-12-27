"use client";

/**
 * A file that file intake is holding (convex/lib/files/intake.ts), in a compact, calm card:
 *  - "checking": the file is being checked and opens here as soon as the check finishes;
 *  - "unfinished": the check didn't finish after its retries. The file is kept; the person can try the check again
 *    (fileChecks.retry) or upload the file again;
 *  - "refused": the file check didn't accept it.
 * Never says a file is safe, and never shows the scanner's own wording.
 */
import { useMutation } from "convex/react";

import { useRun } from "@/components/app/form";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

export type HeldFile = { storageId: string; gate: "checking" | "unfinished" | "refused"; words: string };

const DETAIL: Record<HeldFile["gate"], string> = {
  checking: "It opens here as soon as the check finishes, usually within a minute.",
  unfinished: "It's kept, but it won't open until a check finishes.",
  refused: "It can't be opened. Upload a different copy.",
};

export function FileHold({ file, companyId, onReplace }: { file: HeldFile; companyId: Id<"companies">; onReplace?: () => void }) {
  const retry = useMutation(api.fileChecks.retry);
  const { run, busy, error } = useRun();
  const checking = file.gate === "checking";
  return (
    <div role="status" className="flex max-w-sm items-start gap-2.5 rounded-lg border border-[#e2d9ff] dark:border-border bg-surface-canvas px-3 py-2 text-xs">
      <span aria-hidden className={`mt-1 size-2 shrink-0 rounded-full ${checking ? "animate-pulse bg-[#6838ef]" : "bg-[#5126c7]/60"}`} />
      <div className="min-w-0 space-y-1">
        <p className="font-medium text-strong">{file.words}</p>
        <p className="text-muted-foreground">{DETAIL[file.gate]}</p>
        {file.gate === "unfinished" ? (
          <div className="flex flex-wrap gap-3 pt-0.5">
            <button type="button" disabled={busy} onClick={() => void run(() => retry({ companyId, storageId: file.storageId as Id<"_storage"> }))} className="font-medium text-brand-300 hover:underline disabled:opacity-50">
              {busy ? "Asking…" : "Try the check again"}
            </button>
            {onReplace ? (
              <button type="button" onClick={onReplace} className="font-medium text-brand-300 hover:underline">
                Upload it again
              </button>
            ) : null}
          </div>
        ) : null}
        {error ? <p className="text-destructive-foreground">{error}</p> : null}
      </div>
    </div>
  );
}
