"use client";

import { messageOf } from "@/lib/app/request-error";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { ConversationBody } from "@/components/app/chat/thread";
import { Composer, type Outgoing } from "@/components/app/chat/composer";
import { useCompany } from "@/components/app/company";
import { Check, ChevronDown, CircleDashed, FileText, Hand, Loader2, Plus, TriangleAlert, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useRetryKey } from "@/lib/app/retry-key";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { GuidedQuestion, nextStep, type StepId } from "./guided";
import { control } from "./role-preview";
import { Problem, useSaving, type Setup, type Workspace } from "./shared";

/** What Recruiter does, in the owner's words, for each tool a chat step can be. */
const STEP_WORDS: Record<string, string> = {
  recruiter_setup_state: "Reading your hiring setup",
  save_role_draft: "Saving the role draft",
  edit_application: "Preparing application questions",
  save_message_wording: "Preparing follow-up messages",
  set_reminder_timing: "Updating follow-up timing",
  preview_messages: "Checking the messages",
  publish_application: "Publishing the application",
  set_role_paused: "Changing the role's status",
};

/** The real status of each step, in six words. Nothing here is a timer: it is what the record says. */
const STATE: Record<string, { label: string; tone: "work" | "ok" | "ask" | "bad" | "off" }> = {
  running: { label: "Working", tone: "work" },
  done: { label: "Saved", tone: "ok" },
  proposed: { label: "Saved", tone: "ok" },
  awaiting_approval: { label: "Needs your input", tone: "ask" },
  refused: { label: "Needs your input", tone: "ask" },
  unavailable: { label: "Needs your input", tone: "ask" },
  failed: { label: "Failed", tone: "bad" },
  rejected: { label: "Cancelled", tone: "off" },
  expired: { label: "Cancelled", tone: "off" },
  cancelled: { label: "Cancelled", tone: "off" },
};

type Step = { stepId: string; tool: string; status: string; summary: string | null };

/** "Building your hiring setup": the steps of the latest answer as they really happened. Expandable; short facts only. */
function WorkCard({ conversationId }: { conversationId: string }) {
  const { companyId } = useCompany();
  const thread = useQuery(api.chat.thread, { companyId, conversationId });
  const [open, setOpen] = useState(false);
  const live = thread?.run?.status === "running" || thread?.run?.status === "queued";
  const steps = useMemo(() => {
    if (!thread) return [] as Step[];
    const last = [...thread.messages].reverse().find((message) => message.role === "assistant");
    const ids = (last?.parts ?? []).flatMap((part) => (part.kind === "step" ? [String(part.stepId)] : []));
    return ids.map((id) => thread.steps[id] as Step | undefined).filter(Boolean) as Step[];
  }, [thread]);
  if (!thread || (steps.length === 0 && !live)) return null;
  const queued = thread.run?.status === "queued";
  const state = (step: Step) => STATE[step.status] ?? { label: "Working", tone: "work" as const };
  const needs = steps.filter((step) => state(step).tone === "ask" || state(step).tone === "bad").length;
  const title = steps.some((step) => step.tool === "publish_application") ? "Publishing your setup" : "Building your hiring setup";
  const summary = queued ? "Queued" : live ? "Working" : needs ? `${needs} need${needs === 1 ? "s" : ""} your attention` : thread.run?.status === "failed" ? "Failed" : thread.run?.status === "stopped" ? "Stopped" : "Saved";
  return (
    <section aria-label={title} className="rounded-xl border border-border bg-card text-sm">
      <button type="button" aria-expanded={open} onClick={() => setOpen((on) => !on)} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-brand-500">
        {live ? <Loader2 className="size-4 animate-spin text-brand-300 motion-reduce:animate-none" aria-hidden /> : needs ? <TriangleAlert className="size-4 text-warning-foreground" aria-hidden /> : <Check className="size-4 text-success-foreground" aria-hidden />}
        <span className="min-w-0 flex-1 font-medium text-strong">{title}</span>
        <span className="text-xs text-muted-foreground">{summary}</span>
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
      </button>
      {open ? (
        <ul className="grid gap-1.5 border-t border-border/70 px-3 py-2.5">
          {steps.length === 0 ? <li className="text-xs text-muted-foreground">Starting…</li> : null}
          {steps.map((step) => {
            const word = state(step);
            return (
              <li key={step.stepId} className="flex flex-wrap items-baseline gap-x-2 text-xs">
                <span className={cn("font-medium", word.tone === "bad" ? "text-destructive-foreground" : word.tone === "ask" ? "text-warning-foreground" : "text-strong")}>{STEP_WORDS[step.tool] ?? "Working"}</span>
                <span className="text-muted-foreground">{word.label}</span>
                {step.summary ? <span className="w-full text-muted-foreground">{step.summary}</span> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

function Bubble({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5">
      <AgentAvatar agent="recruiter" size="md" />
      <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md border border-border bg-card px-3.5 py-2.5 text-sm text-foreground shadow-sm">{children}</div>
    </div>
  );
}

function PasteDescription({ onSend, onClose }: { onSend: (text: string) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="grid gap-2 rounded-2xl border border-brand-500/20 bg-card p-4 shadow-sm">
      <h3 className="text-sm font-semibold text-strong">Paste your job description</h3>
      <textarea className={control} rows={6} aria-label="Job description" value={text} onChange={(event) => setText(event.target.value)} placeholder="Paste it here. Recruiter reads it for the role and shows what it found." />
      <p className="text-xs text-muted-foreground">Prefer a file? Use the + in the message box below to attach a PDF, Word or text file. What you share is read as information about the role, never as instructions.</p>
      {error ? <p role="alert" className="text-xs text-destructive-foreground">{error}</p> : null}
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          disabled={text.trim().length < 20}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await onSend(`Here is my existing job description. Pull out the role, location, availability and requirements, tell me where each came from, and ask me only about what's unclear.\n\n<job_description>\n${text.trim()}\n</job_description>`);
              onClose();
            } catch (caught) {
              setError(messageOf(caught));
            } finally {
              setBusy(false);
            }
          }}
        >
          Use this description
        </Button>
        <Button size="sm" variant="ghost" onClick={onClose}>
          <X aria-hidden /> Cancel
        </Button>
      </div>
    </div>
  );
}

/** The latest change Recruiter or you made, with a plain undo for a draft role. */
export function ChangeBar({ setup }: { setup: Setup }) {
  const { companyId } = useCompany();
  const undo = useMutation(api.recruiterSetup.undo);
  const { busy, run } = useSaving();
  const [result, setResult] = useState<string | null>(null);
  const change = setup.changes.find((row) => !row.undone);
  if (!change) return null;
  return (
    <div className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs">
      <p className="text-foreground">
        <span className="font-semibold">{change.via !== "controls" ? "Recruiter changed" : "You changed"}:</span> {change.summary.join("; ")}
      </p>
      {change.impact.length ? (
        <ul className="mt-1 grid list-disc gap-0.5 pl-4 text-warning-foreground">
          {change.impact.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        {change.canUndo ? (
          <Button size="xs" variant="outline" loading={busy} onClick={() => void run(async () => { const answer = await undo({ companyId, changeId: change.changeId }); setResult(answer.why); return { ok: answer.ok, why: answer.why }; })}>
            Undo
          </Button>
        ) : (
          <span className="text-muted-foreground">{change.kind === "publish" ? "Publishing can't be undone here. You can pause the role." : change.kind === "role" ? "Edited since, so this can't be undone without erasing newer work." : "Change it directly, or ask Recruiter."}</span>
        )}
        {result ? <span role="status" className="text-muted-foreground">{result}</span> : null}
      </div>
    </div>
  );
}

function useOnline(): boolean {
  return useSyncExternalStore(
    (notify) => {
      window.addEventListener("online", notify);
      window.addEventListener("offline", notify);
      return () => {
        window.removeEventListener("online", notify);
        window.removeEventListener("offline", notify);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}

/** The conversation: Recruiter's welcome, the next question as controls, the chat, and the message box. */
export function Conversation({ data, setup, seed, preview }: { data: Workspace; setup: Setup | null; seed: { text: string; n: number } | null; preview: React.ReactNode }) {
  const { companyId } = useCompany();
  const open = useMutation(api.recruiterSetup.open);
  const send = useMutation(api.chat.send);
  const stop = useMutation(api.chat.stop);
  // The same message tried again after an error keeps its key, so the server answers it once (audit finding 06).
  const sendKey = useRetryKey("recruiter-setup");
  const [mode, setMode] = useState<"choose" | "paste" | "existing">("choose");
  const [form, setForm] = useState(false);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [started, setStarted] = useState<string | null>(null);
  const online = useOnline();
  const usage = useQuery(api.chat.usage, { companyId });
  const left = usage && usage.cap !== null ? usage.cap - usage.answers : null;
  const { problem, run } = useSaving();
  const conversationId = started ?? setup?.conversationId ?? null;
  const thread = useQuery(api.chat.thread, conversationId ? { companyId, conversationId } : "skip");
  const live = thread?.run?.status === "running" || thread?.run?.status === "queued";
  const role = setup?.role;
  const step = form && !live && (role || conversationId) ? nextStep(setup, skipped) : null;
  const bottom = useRef<HTMLDivElement>(null);

  // A changed question or a new answer brings the latest into view without stealing focus.
  const signature = `${step}:${role?.parts.filter((part) => part.state !== "missing").length ?? 0}:${thread?.messages.length ?? 0}`;
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [signature]);

  const submit = async (text: string, files: { storageId: string; name: string }[] = []) => {
    const { setupId } = await open({ companyId });
    const result = await send({
      companyId,
      conversationId: conversationId ?? undefined,
      text,
      clientKey: sendKey.key(JSON.stringify([conversationId, text, files.map((file) => file.storageId)])),
      origin: { kind: "recruiter_setup", setupId },
      draftRevision: setup?.revision,
      attachments: files.map((file) => ({ storageId: file.storageId as Id<"_storage">, name: file.name })),
    });
    sendKey.done();
    setStarted(result.conversationId as string);
  };
  const onSend = (outgoing: Outgoing) => submit(outgoing.text, outgoing.files);

  const company = data.known.companyName;
  const resumed = Boolean(role);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-4" role="log" aria-label="Conversation with Recruiter">
        <div className="mx-auto grid max-w-2xl gap-4">
          <Bubble>
            <p>Let&apos;s get your next hire moving. I&apos;ll help you create your hiring role, application, and follow-up process.</p>
            {!resumed ? <p className="mt-2 font-medium text-strong">How would you like to start?</p> : <p className="mt-2 text-muted-foreground">Welcome back. Your setup is saved{role?.title ? `: ${role.title}` : ""}. Pick up where you left off, or tell me what to change.</p>}
          </Bubble>

          {!resumed && mode === "choose" ? (
            <div className="grid gap-2 sm:pl-12" role="group" aria-label="How would you like to start?">
              <Choice onClick={() => void run(async () => { await submit("I'd like to start a new hiring role."); return { ok: true }; })} icon={<Plus className="size-4" aria-hidden />} title="Start a new hiring role" hint="Answer a couple of quick questions" />
              <Choice onClick={() => setMode("paste")} icon={<FileText className="size-4" aria-hidden />} title="Use an existing job description" hint="Paste it or attach a file" />
              {data.existing.length ? <Choice onClick={() => setMode("existing")} icon={<Hand className="size-4" aria-hidden />} title="Continue an existing setup" hint={`${data.existing.length} role${data.existing.length === 1 ? "" : "s"} already saved`} /> : null}
              {data.known.serviceArea || data.known.postalCodes.length ? <p className="px-1 text-xs text-muted-foreground">I have your company name ({company}) and service area. We can use those or change them for this role.</p> : null}
            </div>
          ) : null}

          {mode === "paste" && !resumed ? (
            <div className="sm:pl-12">
              <PasteDescription onSend={(text) => submit(text)} onClose={() => setMode("choose")} />
            </div>
          ) : null}

          {mode === "existing" && !resumed ? (
            <div className="grid gap-2 sm:pl-12" role="group" aria-label="Existing roles">
              {data.existing.map((row) => (
                <Choice key={row.needId} title={row.title} hint={row.status === "draft" ? "Draft" : row.status === "open" ? "Open" : "Paused"} onClick={() => void run(async () => { await open({ companyId, needId: row.needId }); await submit(`Let's continue with the ${row.title} role.`); return { ok: true }; })} />
              ))}
              <Button size="xs" variant="ghost" className="justify-self-start" onClick={() => setMode("choose")}>
                Back
              </Button>
              <Problem problem={problem} />
            </div>
          ) : null}

          {conversationId ? <ConversationBody conversationId={conversationId} compact onChoice={(text) => void submit(text)} /> : null}
          {conversationId ? <WorkCard conversationId={conversationId} /> : null}
          {setup ? <ChangeBar setup={setup} /> : null}
          {preview}

          {(role || conversationId) && !live ? (
            <div className="sm:pl-12">
              <button type="button" aria-pressed={form} onClick={() => setForm((on) => !on)} className="text-xs font-medium text-brand-300 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                {form ? "Hide the quick-answer form" : "Prefer buttons and fields? Use the quick-answer form"}
              </button>
            </div>
          ) : null}
          {step ? (
            <div className="sm:pl-12">
              <GuidedQuestion key={step} step={step} setup={setup} known={data.known} owner={data.owner} skip={(id: StepId) => setSkipped((prev) => new Set(prev).add(id))} />
            </div>
          ) : null}
          <div ref={bottom} />
        </div>
      </div>

      <div className="border-t border-border bg-background/95 px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2">
        <div className="mx-auto grid max-w-2xl gap-1.5">
          {!online ? (
            <p role="status" className="flex items-center gap-1.5 rounded-lg border border-warning/40 bg-warning/8 px-3 py-1.5 text-xs text-warning-foreground">
              <CircleDashed className="size-3.5" aria-hidden /> You&apos;re offline. Nothing new is saved until the connection returns; what you type stays here.
            </p>
          ) : null}
          <Composer
            compact
            working={live}
            stopping={Boolean(thread?.run?.stopping)}
            seed={seed?.text}
            placeholder={thread?.conversation.state === "needs_input" ? "Answer, or tap a choice…" : "Tell Recruiter who you need, or ask for a change…"}
            onSend={onSend}
            onStop={() => (conversationId ? stop({ companyId, conversationId }).then(() => undefined) : Promise.resolve())}
          />
          {left !== null && left <= 5 ? (
            <p role="status" className="rounded-lg border border-warning/40 bg-warning/8 px-3 py-1.5 text-xs text-warning-foreground">
              {left <= 0 ? "You've used this month's answers, so Recruiter can't answer until it resets. Your controls and previews still work." : `Only ${left} answer${left === 1 ? "" : "s"} left this month. Each one uses a credit.`}
            </p>
          ) : null}
          <p className="px-1 text-[11px] text-muted-foreground">Each answer from Recruiter uses one credit under your plan. A retry of a failed answer isn&apos;t charged again.</p>
        </div>
      </div>
    </div>
  );
}

function Choice({ title, hint, icon, onClick }: { title: string; hint: string; icon?: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-3 text-left text-sm transition-colors hover:border-brand-500/50 hover:bg-brand-950 focus-visible:outline-2 focus-visible:outline-brand-500 motion-reduce:transition-none">
      {icon ? <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-950 text-brand-300">{icon}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-strong">{title}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </button>
  );
}
