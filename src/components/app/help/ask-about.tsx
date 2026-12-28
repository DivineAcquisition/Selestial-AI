"use client";

import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";

import { useCompany, type Company } from "@/components/app/company";
import { messageOf } from "@/components/app/form";
import { Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { codeOf } from "@/lib/app/request-error";
import { useRetryKey } from "@/lib/app/retry-key";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useHelp } from "./context";
import { seesHealth } from "./health";

/**
 * Who is shown help they didn't ask for: the Owner and Managers of the whole company. Not Office or a Supervisor, and not
 * someone limited to some branches, whose view of the account is only part of it. A support session has no Help panel.
 */
export const seesProactiveHelp = (company: Pick<Company, "role" | "limited" | "supervisor">) => seesHealth(company.role) && !company.limited && !company.supervisor;

/**
 * "Ask AI about this": one press asks the support assistant one fixed question and opens the answer in Get answers.
 *
 * Shown only while the assistant can check the account. Showing it asks nothing; a second press while the first is on its
 * way does nothing, and one after an error is the same question again (its key is kept). Once asked, it opens that same
 * conversation. An answer that arrives after the person has gone on to something else in Help stays closed.
 */
export function AskAbout({ question, page, incidentId, describedBy }: { question: string; page: string; incidentId?: Id<"incidents">; describedBy?: string }) {
  const { companyId } = useCompany();
  const help = useHelp();
  const availability = useQuery(api.supportAssistant.availability, help ? { companyId } : "skip");
  const ask = useMutation(api.supportAssistant.ask);
  const retry = useRetryKey("help-about");
  const pending = useRef(false);
  const mounted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conversation, setConversation] = useState<Id<"supportRequests"> | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  if (!help) return null;
  const canAsk = availability?.state === "on" && availability.accountTools;
  if (!conversation && !canAsk) return null;

  async function press() {
    if (!help || pending.current) return;
    if (conversation) return help.openHelp({ name: "answers", conversation });
    // State arrives a render late for a quick second press; the ref doesn't.
    pending.current = true;
    setBusy(true);
    setError(null);
    const open = help.openLater();
    try {
      const sent = await ask({ companyId, text: question, clientKey: retry.key(question), page, ...(incidentId ? { incidentId } : {}) });
      if (!mounted.current) return;
      if (!sent.ok) return setError(sent.words);
      retry.done();
      setConversation(sent.requestId);
      open({ name: "answers", conversation: sent.requestId });
    } catch (caught) {
      // A refusal has its own words. Anything else may or may not have arrived, and trying again is safe: the key is the same.
      if (mounted.current) setError(codeOf(caught) ? messageOf(caught) : "We couldn't tell if your question arrived. Try again: it's only asked once.");
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <>
      {/* Marked busy rather than disabled: a disabled button drops the keyboard's place while the question is sent. */}
      <Button size="sm" variant="ai" aria-disabled={busy || undefined} aria-busy={busy || undefined} aria-describedby={describedBy} onClick={() => void press()} className={cn(busy && "opacity-60")}>
        <Sparkles aria-hidden />
        {busy ? "Asking…" : conversation ? "See the answer" : "Ask AI about this"}
      </Button>
      {error ? (
        <p role="alert" className="basis-full text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
    </>
  );
}
