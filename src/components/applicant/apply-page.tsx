"use client";

import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Action, Loading, Notice, problemWords } from "@/components/cleaner/shell";
import { failureKind, InputNotice } from "@/lib/app/request-error";

import { noteApplicationFailure } from "../../app/apply/actions";
import { WATCHED_KINDS } from "../../../convex/lib/failures";
import type { Field, Section } from "../../../convex/lib/recruiter/form";
import { changedElsewhere } from "./elsewhere";
import { ApplicationForm, ApplyFrame } from "./form/application-form";
import type { Answer, Answers } from "./form/fields";

const CLOSED: Record<string, { tone: "neutral" | "warn" | "good"; title: string; body: string }> = {
  submitted: { tone: "good", title: "Your application is in", body: "Thank you. The hiring team will review what you sent. If they need anything else, or want to arrange a conversation, they will email you." },
  withdrawn: { tone: "neutral", title: "You withdrew this application", body: "Nothing more will be sent to you about it." },
  closed: { tone: "neutral", title: "This application is closed", body: "If you think this is a mistake, reply to the email that brought you here." },
  role_closed: { tone: "neutral", title: "This role is not taking applications right now", body: "Reply to the email that brought you here if you have questions." },
  expired: { tone: "warn", title: "This link has expired", body: "Reply to the email that brought you here and ask for a new link. What you saved is kept." },
  revoked: { tone: "neutral", title: "This link is no longer active", body: "Use the newest link you were sent, or reply to the email that brought you here." },
};

const onlineStore = { subscribe: (tell: () => void) => { window.addEventListener("online", tell); window.addEventListener("offline", tell); return () => { window.removeEventListener("online", tell); window.removeEventListener("offline", tell); }; }, now: () => navigator.onLine };
const useOnline = () => useSyncExternalStore(onlineStore.subscribe, onlineStore.now, () => true);

/**
 * The application, on the applicant's private link. Loading it only reads. What the applicant enters is
 * saved to the server at each step and whenever they ask, so they can leave and come back with the same
 * link on any device. Submitting is its own button on the review step, behind a confirmation.
 */
export function ApplyPage({ token }: { token: string }) {
  const data = useQuery(api.applicantPages.application, { token });
  const save = useMutation(api.applicantPages.saveDraft);
  const submit = useMutation(api.applicantPages.submit);
  const withdraw = useMutation(api.applicantPages.withdraw);
  const uploadUrl = useMutation(api.applicantPages.fileUploadUrl);
  const attach = useMutation(api.applicantPages.attachFile);
  const removeFile = useMutation(api.applicantPages.removeFile);

  const [answers, setAnswers] = useState<Answers | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);

  // Only what was changed here is ever sent, so another window's newer answers, or a permission taken back there, are
  // never put back. `rev` is the version of the saved answers this page has seen.
  const changed = useRef<Set<string>>(new Set());
  const latest = useRef<Answers>({});
  const seen = useRef(-1);
  // What the server last showed, at which version, and the questions this page has sent that it may not have shown yet.
  const shown = useRef<{ rev: number; answers: Answers }>({ rev: -1, answers: {} });
  const sent = useRef<Map<string, number>>(new Map());
  const windowId = useRef("");
  const seq = useRef(0);
  const [elsewhere, setElsewhere] = useState(false);
  const online = useOnline();

  const serverAnswers = data?.form?.answers;
  const serverRev = data?.form?.rev;
  useEffect(() => {
    if (!serverAnswers || serverRev === undefined || serverRev <= shown.current.rev) return;
    const before = shown.current;
    shown.current = { rev: serverRev, answers: serverAnswers as Answers };
    seen.current = Math.max(seen.current, serverRev);
    const next = { ...(serverAnswers as Answers) };
    // What was typed here and not saved yet stays on top of what another window saved.
    for (const key of changed.current) {
      if (latest.current[key] === undefined) delete next[key];
      else next[key] = latest.current[key];
    }
    if (before.rev >= 0 && changedElsewhere(before.answers, shown.current.answers, new Set([...changed.current, ...sent.current.keys()]))) setElsewhere(true);
    // A save this page made at or before this version has now been shown.
    for (const [key, rev] of sent.current) if (rev <= serverRev) sent.current.delete(key);
    latest.current = next;
    setAnswers(next);
  }, [serverAnswers, serverRev]);
  useEffect(() => {
    // Leaving with something unsaved asks first. Nothing they typed is kept in the browser: this may be a shared phone.
    const warn = (event: BeforeUnloadEvent) => {
      if (changed.current.size) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  if (data === undefined) return <Loading what="your application" />;
  const look = data.look;
  const frame = { accentColor: look.accentColor, logoUrl: look.logoUrl, companyName: data.company, title: `${data.role} application` };
  const form = data.form;
  if (data.state !== "open" || !form) {
    const closed = CLOSED[data.state] ?? CLOSED.closed;
    const submitted = data.state === "submitted";
    return (
      <ApplyFrame look={frame}>
        <Notice tone={closed.tone} title={submitted ? look.copy.thankYouTitle : closed.title} testId={`state-${data.state}`}>
          {submitted ? `${look.copy.thankYouBody || closed.body} Sending an application does not guarantee an interview or a job.` : closed.body}
        </Notice>
      </ApplyFrame>
    );
  }
  if (answers === null) return <Loading what="your application" />;

  const fields = form.fields as Field[];
  const run = async (name: string, action: () => Promise<void>): Promise<boolean> => {
    setBusy(name);
    setProblem(null);
    setSaved(false);
    try {
      await action();
      return true;
    } catch (error) {
      setProblem(problemWords(error));
      const kind = failureKind(error);
      // Saving or sending failed on Selestial's side: staff are told which kind, and nothing the applicant wrote.
      if ((name === "submit" || name === "save") && WATCHED_KINDS.has(kind)) void noteApplicationFailure({ token, kind }).catch(() => undefined);
      return false;
    } finally {
      setBusy(null);
    }
  };
  const set = (key: string, value: Answer | undefined) => {
    setSaved(false);
    const next = { ...latest.current };
    if (value === undefined) delete next[key];
    else next[key] = value;
    changed.current.add(key);
    latest.current = next;
    setAnswers(next);
  };
  /** What changed here since the last save, and what was emptied. */
  const pending = () => {
    const keys = [...changed.current];
    return { keys, answers: Object.fromEntries(keys.filter((key) => latest.current[key] !== undefined).map((key) => [key, latest.current[key]])), cleared: keys.filter((key) => latest.current[key] === undefined) };
  };
  const saveNow = async () => {
    const { keys, answers: now, cleared } = pending();
    if (!windowId.current) windowId.current = crypto.randomUUID();
    seq.current += 1;
    const before = keys.map((key) => [key, latest.current[key]] as const);
    for (const key of keys) sent.current.set(key, Infinity);
    const done = await save({ token, answers: now, cleared, window: { id: windowId.current, seq: seq.current } });
    // Its version is known now: these questions are this page's own until the server has shown that version.
    for (const key of keys) {
      if (done.rev <= shown.current.rev) sent.current.delete(key);
      else sent.current.set(key, done.rev);
    }
    // Typed again while it was on its way: still to be saved.
    for (const [key, value] of before) if (latest.current[key] === value) changed.current.delete(key);
    seen.current = Math.max(seen.current, done.rev);
  };
  const submitNow = async (attested: boolean) => {
    const { answers: now, cleared } = pending();
    await submit({ token, answers: now, cleared, rev: seen.current, attested });
    changed.current.clear();
  };
  const upload = (field: Field, file: File) =>
    void run("upload", async () => {
      const url = await uploadUrl({ token });
      const uploaded = await fetch(url, { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
      if (!uploaded.ok) throw new InputNotice("The file didn’t upload. Try again.");
      const { storageId } = (await uploaded.json()) as { storageId: Id<"_storage"> };
      // The general box on the review step is the older resume-or-supporting upload; a file question names itself.
      const general = field.section === "review";
      await attach({ token, storageId, kind: general && form.files.length > 0 ? "supporting" : "resume", ...(general ? {} : { field: field.key }), fileName: file.name, clientKey: `${file.name}-${file.size}-${file.lastModified}`.slice(0, 80).padEnd(8, "0") });
    });

  return (
    <ApplyFrame look={{ ...frame, title: look.copy.title || frame.title }}>
      {!online ? <Notice tone="warn" title="You're offline" testId="offline">What you type stays on this page and is saved when you&apos;re back online. Keep this page open.</Notice> : null}
      {elsewhere ? (
        <Notice tone="neutral" title="Changed in another window" testId="changed-elsewhere">
          Your application was changed somewhere else, and those answers are here now. Check them before you send it.
        </Notice>
      ) : null}
      <ApplicationForm
        look={look}
        greeting={data.firstName}
        about={form.about}
        fields={fields}
        sections={form.sections as Section[]}
        answers={answers}
        onAnswer={set}
        files={{ files: form.files.map((file) => ({ attachmentId: file.attachmentId, fileName: file.fileName, field: file.field })), canAdd: form.files.length < form.maxFiles, busy: busy === "upload" || busy === "remove", onUpload: upload, onRemove: (attachmentId) => void run("remove", async () => void (await removeFile({ token, attachmentId: attachmentId as Id<"applicantAttachments"> }))) }}
        generalFiles={!fields.some((field) => field.kind === "file")}
        attestation={form.attestation}
        onContinue={() => run("save", saveNow)}
        onSaveLater={() => void run("save", saveNow).then((ok) => setSaved(ok))}
        onSubmit={(attested) => void run("submit", () => submitNow(attested))}
        busy={busy}
        problem={problem}
        saved={saved}
        footer={
          confirmWithdraw ? (
            <div className="flex flex-col gap-2 rounded-2xl border border-border p-4">
              <p className="text-sm font-medium">Withdraw your application? We will not contact you about it again.</p>
              <div className="flex gap-2">
                <Action kind="secondary" disabled={busy !== null} onPress={() => setConfirmWithdraw(false)}>
                  Keep it
                </Action>
                <Action kind="danger" busy={busy === "withdraw"} disabled={busy !== null} onPress={() => void run("withdraw", async () => void (await withdraw({ token })))} testId="confirm-withdraw">
                  Yes, withdraw
                </Action>
              </div>
            </div>
          ) : (
            <button type="button" className="self-center py-2 text-sm text-muted-foreground underline" onClick={() => setConfirmWithdraw(true)} data-testid="withdraw">
              I no longer want to apply
            </button>
          )
        }
      />
    </ApplyFrame>
  );
}
