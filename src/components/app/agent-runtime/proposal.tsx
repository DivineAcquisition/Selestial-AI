"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, useRun } from "@/components/app/form";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

const FIELD_WORDS: Record<string, string> = { body: "Message", subject: "Subject", caption: "Caption", title: "Title", summary: "Summary", why: "Why", issue: "Issue", reason: "Reason", nextAction: "Next step" };
const words = (key: string) => FIELD_WORDS[key] ?? key.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());

/**
 * An agent runtime proposal in Approvals: what the agent will do, word for word, and (for the Owner) Edit and
 * approve. Saving an edit runs the same checks as the agent's own words (consent, STOP, the hard rules); the
 * decision buttons wait while an edit is open, so approving never carries out words the Owner was changing.
 */
export function RuntimeProposal({ approvalId, runId, decided, onEditing }: { approvalId: Id<"approvals">; runId: Id<"agentRuns">; decided: boolean; onEditing?: (editing: boolean) => void }) {
  const { companyId, role } = useCompany();
  const proposal = useQuery(api.agentRuntime.proposal, role === "owner" ? { companyId, approvalId } : "skip");
  const edit = useMutation(api.agentRuntime.editProposal);
  const { busy, error, run } = useRun();
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const setEditing = (next: Record<string, string> | null) => {
    setDraft(next);
    onEditing?.(next !== null);
  };
  const log = (
    <Link href={`/app/agents/runs/${runId}`} className="text-xs font-medium text-brand-600 underline-offset-2 hover:underline">
      See every step the agent took
    </Link>
  );
  if (!proposal) return <div>{log}</div>;
  const editable = proposal.editable.filter((key) => typeof proposal.input?.[key] === "string");
  return (
    <section aria-label="What the agent will do" className="grid min-w-0 gap-2 rounded-xl border border-border bg-muted/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-muted-foreground">{decided ? "What the agent proposed" : "Exactly what the agent will do"}</p>
        {!decided && editable.length && !draft ? (
          <Button variant="outline" size="sm" onClick={() => setEditing(Object.fromEntries(editable.map((key) => [key, String(proposal.input?.[key] ?? "")])))}>
            Edit before approving
          </Button>
        ) : null}
      </div>
      {draft ? (
        <form
          className="grid min-w-0 gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await edit({ companyId, approvalId, changes: draft });
              setEditing(null);
            });
          }}
        >
          {Object.keys(draft).map((key) => (
            <Field key={key} label={words(key)} required>
              <TextArea value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} rows={key === "body" ? 8 : 2} required />
            </Field>
          ))}
          <p className="text-xs text-muted-foreground">Your words are checked like the agent&apos;s: consent, STOP, and no guarantees, invented figures or claims to be a person. Approving then carries out exactly this, once.</p>
          <FormError message={error} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" size="sm" loading={busy}>
              Save the edit
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setEditing(null)}>
              Never mind
            </Button>
          </div>
        </form>
      ) : (
        <div className="grid min-w-0 gap-1.5 text-sm">
          <p className="break-words font-medium text-strong">{proposal.summary}</p>
          {editable.map((key) => (
            <p key={key} className="whitespace-pre-wrap break-words leading-relaxed text-foreground">
              <span className="block text-xs font-semibold text-muted-foreground">{words(key)}</span>
              {String(proposal.input?.[key] ?? "")}
            </p>
          ))}
        </div>
      )}
      {log}
    </section>
  );
}
