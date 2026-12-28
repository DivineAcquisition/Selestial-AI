"use client";

/**
 * "Tell Selestial" beside a setup failure: one press sends a request to the support team and shows its reference. It
 * stays on this screen, so nothing typed is lost, and it says which step it was and nothing that was typed. What the
 * request shows staff about the account is read on the server (convex/lib/support/health.ts), never from here.
 *
 * Support requests open with a plan, and setup comes before it. An Owner without one still reaches staff: the failure is
 * reported with a reference they can quote by email (convex/clientFailures.ts askForHelp).
 */
import { useMutation } from "convex/react";
import { useState } from "react";

import { useRun } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { newClientKey } from "@/components/app/help/parts";
import { codeOf, InputNotice } from "@/lib/app/request-error";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { STAGES, type StageId } from "../../../../convex/lib/setup/path";

const SUPPORT = "support@selestial.io";

export function ReportProblem({ companyId, area, subject, step, className }: { companyId: Id<"companies">; area: "setup.save" | "setup.action"; subject: string; step: StageId; className?: string }) {
  const ask = useMutation(api.clientFailures.askForHelp);
  const create = useMutation(api.supportRequests.create);
  const { busy, error, run } = useRun();
  // One key for this problem: a second press, or a retry after a lost answer, finds the same request.
  const [clientKey] = useState(newClientKey);
  const [sent, setSent] = useState<{ reference: string; byEmail: boolean } | null>(null);
  if (sent)
    return (
      <p role="status" className={cn("text-sm text-strong", className)}>
        Selestial&apos;s team has been told. Your reference is <span className="font-mono font-medium whitespace-nowrap">{sent.reference}</span>.{" "}
        {sent.byEmail ? (
          <>
            To hear back, email{" "}
            <a className="font-medium text-brand-700 underline underline-offset-4" href={`mailto:${SUPPORT}?subject=${encodeURIComponent(`${subject} (${sent.reference})`)}`}>
              {SUPPORT}
            </a>{" "}
            with it.
          </>
        ) : (
          "The answer comes to Help & Support."
        )}
      </p>
    );
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <Button
        variant="ghost"
        size="sm"
        className="min-h-11 sm:min-h-8"
        loading={busy}
        onClick={() =>
          void run(async () => {
            const where = STAGES.find((stage) => stage.id === step)?.label ?? step;
            const request = await create({ companyId, kind: "problem", area: "other", subject, description: `Sent from setup, on “${where}”. Setup showed an error and the Owner asked for help.`, blocking: true, context: { page: "/app/setup" }, references: [], attachmentIds: [], clientKey }).catch((caught: unknown) => {
              if (codeOf(caught) === "plan") return null;
              throw caught;
            });
            if (request) return setSent({ reference: request.reference, byEmail: false });
            const { reference } = await ask({ companyId, area });
            if (!reference) throw new InputNotice("You've already told us a few times. Quote an earlier reference if you write to us.");
            setSent({ reference, byEmail: true });
          })
        }
      >
        Tell Selestial
      </Button>
      {error ? <span className="text-xs text-destructive-foreground">{error} You can also write to {SUPPORT}.</span> : null}
    </div>
  );
}
