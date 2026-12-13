"use client";

/**
 * What the file intake says about an uploaded file (convex/lib/files/intake.ts), in a few words. It never
 * says a file is safe: "Ready" means it passed the type check (and the virus check, if one is set up), and
 * the hover text says plainly when no virus check ran. A file whose check didn't finish carries its storage id,
 * so a member can try the check again.
 */
import { useMutation } from "convex/react";

import { useRun } from "@/components/app/form";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

export type FileCheck = { status: string; words: string; usable: boolean; storageId?: string | null } | null | undefined;

function RetryCheck({ companyId, storageId }: { companyId: Id<"companies">; storageId: string }) {
  const retry = useMutation(api.fileChecks.retry);
  const { run, busy, error } = useRun();
  return (
    <>
      {" · "}
      <button type="button" disabled={busy} onClick={() => void run(() => retry({ companyId, storageId: storageId as Id<"_storage"> }))} className="font-medium text-[#5126c7] hover:underline disabled:opacity-50">
        {busy ? "Asking…" : "Try the check again"}
      </button>
      {error ? ` · ${error}` : null}
    </>
  );
}

export function FileCheckNote({ check, companyId }: { check: FileCheck; companyId?: Id<"companies"> }) {
  if (!check) return null;
  const tone = check.usable ? "text-muted-foreground" : "text-destructive-foreground";
  const title = check.status === "not_scanned" ? "Its type was checked. No virus check is set up, so it was not scanned." : check.status === "clean" ? "Its type was checked and the virus check found nothing." : undefined;
  return (
    <span className={`text-xs ${tone}`} title={title} role={check.usable ? undefined : "status"}>
      {" · "}
      {check.words}
      {check.storageId && companyId ? <RetryCheck companyId={companyId} storageId={check.storageId} /> : null}
    </span>
  );
}
