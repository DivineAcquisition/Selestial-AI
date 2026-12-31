/**
 * The shared recovery components (section 26) on one screen, with the states a person meets: a save waiting for
 * the connection, the reconnecting notice, work partly done, a connection that needs fixing, and the steps taken.
 */
import { useState } from "react";

import { FormError } from "@/components/app/form";
import { ConnectionNotice } from "@/components/app/connection-notice";
import { IntegrationRecoveryCard } from "@/components/app/integration-recovery";
import { OperationProgress } from "@/components/app/operation-progress";
import { PartialCompletion } from "@/components/app/partial-completion";
import { SaveIndicator, type SaveIndicatorState } from "@/components/app/save-indicator";
import { useUnsavedWarning } from "@/components/app/settings/save-bar";
import { Button } from "@/components/ui/button";

const AT = Date.UTC(2026, 11, 14, 15, 0);

export function RecoveryDemo() {
  const [state, setState] = useState<SaveIndicatorState>("saved");
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <div className="grid gap-4">
      <ConnectionNotice />
      <div className="flex flex-wrap items-center gap-2">
        {(["unsaved", "saving", "saved", "attention"] as const).map((next) => (
          <Button key={next} size="sm" variant="outline" onClick={() => setState(next)}>
            Show {next}
          </Button>
        ))}
        <SaveIndicator state={state} saved="Saved 3:00 PM · Dana" detail={state === "attention" ? "Someone else changed this first." : null} />
      </div>
      <PartialCompletion
        tasks={[
          { state: "completed", agentName: "Sales" },
          { state: "ready_for_review", agentName: "Care" },
          { state: "waiting_connection", agentName: "Recruiter", blocker: { words: "Recruiter is waiting for Gmail to be reconnected.", action: { label: "Reconnect Gmail", href: "/app/integrations#gmail" } } },
          { state: "canceled", agentName: "Marketing" },
        ]}
      />
      <IntegrationRecoveryCard
        id="gmail"
        name="Gmail"
        status="Gmail needs reconnecting"
        explanation="Google ended Selestial's access to the hiring inbox. Nothing was lost; new emails wait in Gmail."
        affected="Inbox monitoring"
        action={
          <Button size="sm" onClick={() => ((window as { __reconnect?: number }).__reconnect = ((window as { __reconnect?: number }).__reconnect ?? 0) + 1)}>
            Reconnect Gmail
          </Button>
        }
      />
      <OperationProgress
        label="Actions taken"
        when={(at) => new Date(at).toISOString().slice(11, 16)}
        steps={[
          { at: AT, words: "Read 12 new emails", kind: "done" },
          { at: AT + 60_000, words: "Gmail stopped answering", kind: "failed" },
          { at: AT + 120_000, words: "Waiting for Gmail to be reconnected", kind: "waiting" },
        ]}
      />
      <div className="grid gap-2">
        <Button size="sm" variant="outline" onClick={() => setProblem(problem ? null : "Quo didn't accept that number. Nothing was changed.")}>
          Choose a number
        </Button>
        {/* A long page, as Quo's setup is, with its one error line at the foot. */}
        <div style={{ height: 2400 }} />
        <FormError message={problem} />
      </div>
    </div>
  );
}

/** A form that warns before its unsaved edits are left behind (useUnsavedWarning), with links out and within. */
export function LeaveDemo() {
  const [text, setText] = useState("");
  const warning = useUnsavedWarning(text !== "", undefined, "the greeting");
  return (
    <div className="grid gap-3">
      <label className="grid gap-1 text-sm">
        Greeting
        <input className="rounded border px-2 py-1" value={text} onChange={(event) => setText(event.target.value)} />
      </label>
      <a href="/app/other">Another page</a>
      <a href="?screen=leave#more">Further down this page</a>
      {warning}
    </div>
  );
}
