"use client";

import { useMutation, useQuery } from "convex/react";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Field, FormError, TextArea, TextInput, messageOf } from "@/components/app/form";
import { CheckCircle2, Info, Loader2, Mail, ShieldCheck, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { CheckboxRow, Select } from "@/components/ui/selection";
import { useReportFailure } from "@/lib/app/report-failure";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { LIMITS, referenceFromPage, type Area } from "../../../../convex/lib/support/requestCatalog";
import { describeBrowser } from "./context";
import { AttachmentPicker, useAttachments } from "./files";
import { HealthTone } from "./health";
import { AREA_OPTIONS, newClientKey } from "./parts";

export type ReportKind = "problem" | "question";
export type Reference = { table: string; id: string; label: string };
export type Sent = { requestId: Id<"supportRequests">; reference: string; existing: boolean };

const WORDS: Record<ReportKind, { subject: string; subjectHint: string; description: string; descriptionHint: string; send: string }> = {
  problem: {
    subject: "What went wrong, in a line",
    subjectHint: "For example: “Sales stopped answering new inquiries”.",
    description: "What happened",
    descriptionHint: "What you did, what you expected and what you saw instead. Customer names or job dates help us find it.",
    send: "Send to Selestial",
  },
  question: {
    subject: "Your question, in a line",
    subjectHint: "For example: “How do I change what Dispatch offers cleaners first?”",
    description: "Anything that helps us answer",
    descriptionHint: "What you're trying to do, and where you got stuck.",
    send: "Ask our team",
  },
};

/** The app's build, when the host provides it (Vercel's commit). Never anything about the person's device beyond the preview. */
const APP_VERSION = process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || null;

type Diagnostic = "page" | "browser" | "viewport" | "timezone" | "appVersion";
const DIAGNOSTIC_WORDS: Record<Diagnostic, string> = { page: "Page you were on", browser: "Browser", viewport: "Window size", timezone: "Time zone", appVersion: "App version" };

/**
 * Report a problem, or ask the team a question. Short on purpose: an area, a line, what happened, files if
 * they help. What else goes with it is shown before it is sent and each item can be taken off. Typing is kept
 * as a draft on the server, so closing the panel or losing the tab loses nothing.
 */
export function ReportForm({
  companyId,
  kind = "problem",
  initialArea,
  initialSubject,
  references = [],
  page: givenPage,
  compact = false,
  onSent,
  onCancel,
}: {
  companyId: Id<"companies">;
  kind?: ReportKind;
  initialArea?: Area;
  initialSubject?: string;
  references?: Reference[];
  /** The page the problem is about. Defaults to the page underneath; the full Help page passes none. */
  page?: string | null;
  compact?: boolean;
  onSent: (sent: Sent) => void;
  onCancel?: () => void;
}) {
  const report = useReportFailure();
  const words = WORDS[kind];
  const id = useId();
  const pathname = usePathname();
  const draft = useQuery(api.supportRequests.draft, { companyId });
  const create = useMutation(api.supportRequests.create);
  const saveDraft = useMutation(api.supportRequests.saveDraft);
  const discardDraft = useMutation(api.supportRequests.discardDraft);
  const attachments = useAttachments(companyId);

  const [area, setArea] = useState<Area | null>(initialArea ?? null);
  const [subject, setSubject] = useState(initialSubject ?? "");
  const [description, setDescription] = useState("");
  const [blocking, setBlocking] = useState(false);
  const [restored, setRestored] = useState(false);
  const [saved, setSaved] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [clientKey, setClientKey] = useState(newClientKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  // What the person was looking at, if it's a record we can link (a client, visit, invoice or applicant): the panel
  // knows the page underneath; the full Help page doesn't, so it adds none.
  const [refs, setRefs] = useState<Reference[]>(() => {
    if (givenPage !== undefined || typeof window === "undefined") return references;
    const onPage = referenceFromPage(pathname, window.location.search);
    return onPage && !references.some((ref) => ref.table === onPage.table && ref.id === onPage.id) ? [...references, onPage] : references;
  });
  // The account status for the area goes with a report unless the person takes it off (lib/support/health.ts).
  const status = useQuery(api.supportHealth.forArea, area ? { companyId, area } : "skip");
  const [includeStatus, setIncludeStatus] = useState(true);
  const statusParts = status?.parts ?? [];
  // Read once, when the form opens: the page underneath is the one the person was looking at when they asked.
  // The workspace renders only in the browser (it waits for sign-in), so there is no server render to match.
  const [diagnostics, setDiagnostics] = useState<Record<Diagnostic, string | null>>(() => {
    const device = describeBrowser();
    const page = givenPage === undefined ? pathname : givenPage;
    return { page: page && page !== "/app/help" ? page : null, browser: device.browser, viewport: device.viewport, timezone: device.timezone, appVersion: APP_VERSION };
  });
  const [touched, setTouched] = useState(false);

  // A saved draft comes back once, unless this form was opened for something specific or typing already began.
  if (!restored && draft !== undefined) {
    setRestored(true);
    if (draft && !initialSubject && !touched) {
      setSubject(draft.subject);
      setDescription(draft.description);
      if (draft.area && !initialArea) setArea(draft.area as Area);
      setBlocking(draft.blocking);
    }
  }

  // Typing is saved a moment after it stops.
  useEffect(() => {
    if (!restored || !touched) return;
    const timer = window.setTimeout(() => {
      setSaved("saving");
      saveDraft({ companyId, subject: subject.slice(0, LIMITS.subject), description: description.slice(0, LIMITS.description), ...(area ? { area } : {}), blocking })
        .then(() => setSaved("saved"))
        .catch(() => setSaved("failed"));
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [companyId, subject, description, area, blocking, restored, touched, saveDraft]);

  const edit = <T,>(set: (value: T) => void) => (value: T) => {
    setTouched(true);
    set(value);
  };

  const missing = { area: !area, subject: !subject.trim(), description: description.trim().length < 3 };
  const invalid = missing.area || missing.subject || missing.description;

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    // Shown now, so the first field that needs something can take focus and its message is read out with it.
    flushSync(() => {
      setTried(true);
      setError(null);
    });
    if (invalid || !area) {
      form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    if (attachments.waiting) return setError("A file is still being checked. Send once it's ready.");
    if (attachments.refused) return setError("Remove the files that were refused, then send.");
    setBusy(true);
    try {
      const context = {
        ...(diagnostics.page ? { page: diagnostics.page } : {}),
        ...(diagnostics.browser ? { browser: diagnostics.browser } : {}),
        ...(diagnostics.viewport ? { viewport: diagnostics.viewport } : {}),
        ...(diagnostics.timezone ? { timezone: diagnostics.timezone } : {}),
        ...(diagnostics.appVersion ? { appVersion: diagnostics.appVersion } : {}),
      };
      const result = await create({ companyId, subject: subject.trim(), description: description.trim(), area, kind, blocking, context, references: refs, attachmentIds: attachments.readyIds, clientKey, includeStatus });
      attachments.clear();
      setClientKey(newClientKey());
      onSent(result);
    } catch (caught) {
      // The same key goes with a retry, so a send that did arrive is not made twice.
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  async function discard() {
    setTouched(false);
    setSubject("");
    setDescription("");
    setArea(initialArea ?? null);
    setBlocking(false);
    setSaved("idle");
    attachments.views.forEach((view) => attachments.drop(view.key));
    await discardDraft({ companyId }).catch((caught: unknown) => report(caught, "help.report.discard-draft"));
    onCancel?.();
  }

  const shownDiagnostics = (Object.keys(DIAGNOSTIC_WORDS) as Diagnostic[]).filter((key) => diagnostics[key]);
  const savedWords = saved === "saving" ? "Saving draft…" : saved === "saved" ? "Draft saved" : saved === "failed" ? "Draft not saved" : null;

  return (
    <form onSubmit={send} noValidate className="grid gap-4" aria-describedby={`${id}-privacy`}>
      <Field label="Which part of Selestial?" required error={tried && missing.area ? "Choose the closest one. Something else is fine." : null}>
        <Select value={area} onValueChange={(value) => edit(setArea)(value)} options={AREA_OPTIONS} placeholder="Choose an area" density={compact ? "compact" : "default"} />
      </Field>
      <Field label={words.subject} hint={words.subjectHint} required error={tried && missing.subject ? "Add a short summary." : null}>
        <TextInput value={subject} onChange={(event) => edit(setSubject)(event.target.value)} maxLength={LIMITS.subject} autoComplete="off" />
      </Field>
      <Field label={words.description} hint={words.descriptionHint} required error={tried && missing.description ? "Tell us a little more." : null}>
        <TextArea value={description} onChange={(event) => edit(setDescription)(event.target.value)} rows={compact ? 5 : 7} maxLength={LIMITS.description} />
      </Field>
      {kind === "problem" ? (
        <CheckboxRow checked={blocking} onCheckedChange={(checked) => edit(setBlocking)(checked)} title="This stops my work" description="Bookings, cleaners or customers are affected right now. We mark it high priority and alert the team." bordered density={compact ? "compact" : "default"} />
      ) : null}

      <AttachmentPicker attachments={attachments} compact={compact} />

      <section className="grid gap-2 rounded-2xl border border-border bg-muted/30 p-3 text-sm" aria-labelledby={`${id}-sent-with`}>
        <h3 id={`${id}-sent-with`} className="flex items-center gap-1.5 font-medium text-strong">
          <Info className="size-4 text-brand-300" aria-hidden />
          Sent with your request
        </h3>
        <p className="text-xs text-muted-foreground">Your name, role and company come from your account. These help us see what you saw. Remove any you&rsquo;d rather not send.</p>
        {shownDiagnostics.length || refs.length || (statusParts.length && includeStatus) ? (
          <ul className="grid gap-1">
            {shownDiagnostics.map((key) => (
              <li key={key} className="flex min-w-0 items-center gap-2">
                <span className="w-28 shrink-0 text-xs text-muted-foreground">{DIAGNOSTIC_WORDS[key]}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-strong">{diagnostics[key]}</span>
                <button type="button" onClick={() => setDiagnostics((before) => ({ ...before, [key]: null }))} className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500" aria-label={`Don't send ${DIAGNOSTIC_WORDS[key].toLowerCase()}`}>
                  <X className="size-3.5" aria-hidden />
                </button>
              </li>
            ))}
            {refs.map((ref) => (
              <li key={`${ref.table}:${ref.id}`} className="flex min-w-0 items-center gap-2">
                <span className="w-28 shrink-0 text-xs text-muted-foreground">Related</span>
                <span className="min-w-0 flex-1 truncate text-xs text-strong">{ref.label}</span>
                <button type="button" onClick={() => setRefs((before) => before.filter((row) => row !== ref))} className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500" aria-label={`Don't send ${ref.label}`}>
                  <X className="size-3.5" aria-hidden />
                </button>
              </li>
            ))}
            {statusParts.length && includeStatus ? (
              <li className="grid gap-1">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="w-28 shrink-0 text-xs text-muted-foreground">Account status</span>
                  <span className="min-w-0 flex-1 text-xs text-strong">
                    {status?.rows ? "What Selestial last recorded about:" : `${statusParts.map((part) => part.label).join(" · ")}. Goes to our team only, so they see what Selestial recorded.`}
                  </span>
                  <button type="button" onClick={() => setIncludeStatus(false)} className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500" aria-label="Don't send account status">
                    <X className="size-3.5" aria-hidden />
                  </button>
                </div>
                {status?.rows ? (
                  <ul className="grid gap-0.5 pl-30">
                    {status.rows.map((row) => (
                      <li key={row.key} className="flex min-w-0 items-center gap-1.5 text-xs">
                        <HealthTone tone={row.tone} />
                        <span className="shrink-0 font-medium text-strong">{row.label}:</span>
                        <span className="min-w-0 truncate text-muted-foreground">{row.summary}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ) : null}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">Nothing else.</p>
        )}
        {statusParts.length && !includeStatus ? (
          <button type="button" onClick={() => setIncludeStatus(true)} className="justify-self-start rounded-md text-xs font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
            Send account status after all
          </button>
        ) : null}
        <p id={`${id}-privacy`} className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          We never collect passwords, saved logins or your other browser data. Don&rsquo;t type passwords or card numbers here.
        </p>
      </section>

      <FormError message={error} />
      <div className={cn("flex flex-wrap items-center gap-2", compact && "sticky -bottom-4 -mx-4 border-t border-border bg-background px-4 py-3")}>
        <Button type="submit" variant="primary" disabled={busy || attachments.waiting}>
          {busy ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
          {busy ? "Sending…" : attachments.waiting ? "Checking files…" : words.send}
        </Button>
        {subject || description ? (
          <Button type="button" variant="ghost" onClick={() => void discard()} disabled={busy}>
            Discard
          </Button>
        ) : onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <span className="ml-auto text-xs text-muted-foreground" role="status" aria-live="polite">
          {savedWords}
        </span>
      </div>
    </form>
  );
}

/** After sending: the reference and what happens next. No promise about when: that isn't something we've set. */
export function SentNotice({ sent, emailUpdates, onOpen, onDone }: { sent: Sent; emailUpdates: boolean; onOpen: () => void; onDone: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="grid gap-4 rounded-2xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 p-5" role="status" aria-live="polite">
      <CheckCircle2 className="size-7 text-brand-300" aria-hidden />
      <div className="grid gap-1">
        <h3 ref={heading} tabIndex={-1} className="font-heading text-lg tracking-tight text-strong outline-none">
          {sent.existing ? "We already have this one" : "Selestial has your request"}
        </h3>
        <p className="text-sm text-muted-foreground">
          Reference <span className="font-mono font-medium text-strong">{sent.reference}</span>. A person on our team reads every request. Replies appear in My requests
          {emailUpdates ? " and we'll email you" : ""}. You don&rsquo;t need to send it again.
        </p>
      </div>
      {emailUpdates ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Mail className="size-3.5" aria-hidden /> You can answer our emails directly; your reply joins this request.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="primary" onClick={onOpen}>
          View request
        </Button>
        <Button type="button" variant="outline" onClick={onDone}>
          Back to Help
        </Button>
      </div>
    </div>
  );
}
