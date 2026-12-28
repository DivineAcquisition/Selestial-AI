"use client";

/**
 * Finishing setup, and bringing it up to date. Finished is only ever true: every chosen agent has something real to open
 * or the Owner sets that agent aside here, by name (setupStatus.finish checks it again). Neither is needed to use the workspace.
 */
import { useMutation } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, messageOf } from "@/components/app/form";
import { CheckCircle2, RefreshCw } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useReportFailure } from "@/lib/app/report-failure";

import { api } from "../../../../convex/_generated/api";
import type { Overview } from "./status-parts";

/** The answers moved on after the last build. What was edited or published stays; the rest can be brought up to date. */
export function UpdateNotice({ outdated, busy, disabled, onUpdate, onReview }: { outdated: boolean; busy: boolean; disabled: boolean; onUpdate: () => void; onReview: () => void }) {
  return (
    <section className="flex flex-wrap items-center gap-3 rounded-xl border border-brand-500/30 bg-brand-subtle px-4 py-3 text-sm" aria-label="Your answers changed">
      <p className="min-w-0 flex-1 basis-60 text-strong">
        {outdated ? "Your answers changed after these were made. Updating refreshes only the drafts you haven’t edited; anything you changed or published stays as it is." : "Something you chose hasn’t been started yet. Add it without touching what’s already here."}
      </p>
      <Button variant="primary" size="sm" className="min-h-11 sm:min-h-8" loading={busy} disabled={disabled} onClick={onUpdate}>
        <RefreshCw aria-hidden className="size-3.5" />
        Update my workspace
      </Button>
      <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={onReview}>
        See what changes
      </Button>
    </section>
  );
}

const list = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

export function FinishSetup({ status, onChange, onFinished, beforeFinish }: { status: Overview; onChange: () => void; onFinished: () => void; beforeFinish: () => Promise<boolean> }) {
  const { companyId } = useCompany();
  const report = useReportFailure();
  const finish = useMutation(api.setupStatus.finish);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const complete = status.owner.state === "complete";
  const left = status.outcomes.filter((row) => status.owner.unfinished.includes(row.id));
  const primary = left.find((row) => row.primary) ?? null;
  const others = left.filter((row) => !row.primary);
  const run = async (setAside: Overview["owner"]["unfinished"]) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!(await beforeFinish())) return;
      await finish({ companyId, ...(setAside.length ? { setAside } : {}) });
      onFinished();
    } catch (caught) {
      setError(messageOf(caught));
      report(caught, "setup.action");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="grid gap-3 border-t border-border pt-5" aria-labelledby="finish-setup">
      <div>
        <h2 id="finish-setup" className="text-sm font-semibold text-strong">
          {complete ? "Setup is finished" : status.owner.canFinish ? "Everything you chose has something to open" : "Finish setup when you’re ready"}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {complete
            ? "Your agents keep working. You can come back here from Home to change what you want help with."
            : status.owner.canFinish
              ? "Finishing hides these steps from Home once nothing is waiting for you. Your agents keep working."
              : primary
                ? `${primary.agentName} comes first and isn’t done yet: ${primary.words} You can use your workspace meanwhile.`
                : `${list(others.map((row) => row.agentName))} ${others.length === 1 ? "isn’t" : "aren’t"} done yet. Leave ${others.length === 1 ? "it" : "them"} running, or set ${others.length === 1 ? "it" : "them"} aside and finish.`}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {!complete && status.owner.canFinish ? (
          <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" loading={busy} onClick={() => void run([])}>
            <CheckCircle2 aria-hidden className="size-3.5" />
            Finish setup
          </Button>
        ) : !complete && !primary && others.length ? (
          <Button variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal py-2 sm:h-auto sm:min-h-8" loading={busy} onClick={() => void run(others.map((row) => row.id))}>
            Set aside {list(others.map((row) => row.agentName))} and finish
          </Button>
        ) : null}
        <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={onChange}>
          Change what you want help with
        </Button>
      </div>
      <FormError message={error} />
    </section>
  );
}
