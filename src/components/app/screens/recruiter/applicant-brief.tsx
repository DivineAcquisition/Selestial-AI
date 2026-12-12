"use client";

import { useMutation, useQuery } from "convex/react";
import { useContext, useEffect, useRef, useState } from "react";

import { ChatContextValue, useOfferChatContext } from "@/components/app/chat/chat-context";
import { useCompany } from "@/components/app/company";
import { FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Check, ExternalLink, FileText, MessageCircleQuestion, PenLine, X } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CheckboxRow, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import type { BriefView } from "../../../../../convex/lib/recruiter/briefView";
import { DocumentLine, DriveChooser, DriveWaiting, FileDrop, LocalRows, PrepareBar, useApplicantUploads } from "./applicant-files";
import { copyText } from "@/lib/app/clipboard";

/**
 * Applicant Brief on an applicant's profile (docs/recruiter/12-applicant-brief.md). The files on one side, the
 * brief on the other; on a phone, one at a time. Every detail shows where it came from, and the passage can be
 * opened next to it. Recruiter's reading is never a decision: there is no score, and a person makes every change
 * that reaches the applicant, through the same sends and checks as anywhere else.
 */

type Section = NonNullable<BriefView["brief"]>["sections"][number];
type Item = Section["items"][number];
type Source = Item["sources"][number];
type Proposal = NonNullable<BriefView["brief"]>["proposals"][number];

export const CHAT_STARTERS = ["What do we still need to ask?", "Prepare interview questions.", "What changed in the latest resume?", "Draft a follow-up about availability.", "Show the evidence for commercial cleaning experience."];

const BASIS_TONE: Record<string, "info" | "success" | "warning" | "outline"> = {
  "Applicant stated": "outline",
  "Recorded in interview notes": "info",
  "Confirmed by owner": "success",
  "Needs clarification": "warning",
};
const REVIEW_TONE: Record<string, "success" | "warning" | "outline" | "error" | "info"> = {
  evidence_provided: "success",
  not_stated: "outline",
  needs_clarification: "warning",
  verification_pending: "info",
  conflicting: "error",
};

/** The profile's batch for added files, remembered for this tab so a file added before leaving is still here. */
function useProfileBatch(applicationId: Id<"applications">) {
  const { companyId } = useCompany();
  const start = useMutation(api.applicantBriefs.startImport);
  const storageKey = `applicant-brief:${companyId}:${applicationId}`;
  const [importId, setImportId] = useState<Id<"applicantImports"> | null>(() => {
    try {
      return typeof window === "undefined" ? null : (window.sessionStorage.getItem(storageKey) as Id<"applicantImports"> | null);
    } catch {
      return null;
    }
  });
  const starting = useRef<Promise<Id<"applicantImports">> | null>(null);
  const batch = useQuery(api.applicantBriefs.importDetail, importId ? { companyId, importId } : "skip");
  const finished = Boolean(batch && (batch.status === "applied" || batch.status === "discarded"));
  // A finished batch is done with: it is forgotten here, and the next file starts a new one.
  useEffect(() => {
    if (!finished) return;
    starting.current = null;
    try {
      window.sessionStorage.removeItem(storageKey);
    } catch {
      // Not remembered; nothing is lost on the server.
    }
  }, [finished, storageKey]);
  const ensure = async () => {
    if (importId && !finished) return importId;
    if (!starting.current)
      starting.current = start({ companyId, origin: "profile", applicationId, clientKey: `profile:${applicationId}:${Date.now()}` }).then((id) => {
        setImportId(id);
        try {
          window.sessionStorage.setItem(storageKey, id);
        } catch {
          // Not remembered across reloads.
        }
        return id;
      });
    return starting.current;
  };
  return { batch: finished ? null : (batch ?? null), ensure };
}

/** The Documents view of a profile: add files, read them, and work through the brief with its sources. */
export function BriefWorkspace({ applicationId, now, timezone }: { applicationId: Id<"applications">; now: number; timezone: string }) {
  const { companyId } = useCompany();
  const view = useQuery(api.applicantBriefs.forApplication, {
    companyId,
    applicationId,
  });
  const profile = useProfileBatch(applicationId);
  const uploads = useApplicantUploads(profile.ensure);
  const [selected, setSelected] = useState<{
    documentId: Id<"applicantDocuments">;
    source?: Source;
  } | null>(null);
  const [pane, setPane] = useState<"brief" | "files">("brief");
  const [replacing, setReplacing] = useState<Id<"applicantDocuments"> | null>(null);
  useOfferChatContext([{ table: "applications", id: applicationId }]);
  if (view === undefined) return <Skeleton className="h-96 rounded-2xl" />;
  const docs = view.documents;
  const open = (documentId: Id<"applicantDocuments">, source?: Source) => {
    setSelected({ documentId, source });
    setPane("files");
  };
  const batch = profile.batch;
  const settled = view.pending === 0;
  const empty = docs.length === 0 && uploads.items.length === 0;

  const files = (
    <div className="grid content-start gap-3">
      {empty ? <FileDrop uploads={uploads} priceWords={view.price.words} drive={<DriveChooser ensureImport={profile.ensure} />} /> : <FileDrop uploads={uploads} compact drive={<DriveChooser ensureImport={profile.ensure} size="sm" />} />}
      <LocalRows uploads={uploads} />
      {batch ? <DriveWaiting importId={batch._id} files={batch.fromDrive} /> : null}
      {uploads.notice ? (
        <p className="text-xs text-muted-foreground" role="status">
          {uploads.notice}
        </p>
      ) : null}
      {batch ? <PrepareBar importId={batch._id} unread={batch.unread} reading={batch.reading} price={batch.price} uploading={uploads.busy} /> : null}
      {batch && batch.status === "review" ? <HeldFiles batch={batch} applicationId={applicationId} /> : null}
      <SentFiles applicationId={applicationId} inBrief={docs.filter((doc) => doc.origin === "applicant").map((doc) => doc.fileName)} price={view.price.ok ? view.price.words : null} />
      {docs.length ? (
        <ul className="grid gap-1.5" aria-label="Applicant files">
          {docs.map((doc) => (
            <DocumentLine
              key={doc._id}
              doc={doc}
              batchSettled={settled}
              selected={selected?.documentId === doc._id}
              onOpen={() => open(doc._id)}
              onReplace={(file) => {
                setReplacing(doc._id);
                uploads.add([file], { replaces: doc._id });
              }}
            />
          ))}
        </ul>
      ) : null}
      {replacing && uploads.items.length === 0 && batch?.unread ? (
        <p className="text-xs text-muted-foreground">The newer version is uploaded. Prepare applicant brief reads it; confirmed details are kept, and anything it says differently is shown for you to accept or keep.</p>
      ) : null}
      {selected ? <SourceViewer documentId={selected.documentId} source={selected.source} onClose={() => setSelected(null)} /> : null}
    </div>
  );

  return (
    <div className="grid gap-4">
      <div role="tablist" aria-label="Brief or files" className="inline-flex w-fit rounded-lg border border-border p-0.5 @3xl/main:hidden">
        {(["brief", "files"] as const).map((entry) => (
          <button
            key={entry}
            type="button"
            role="tab"
            aria-selected={pane === entry}
            onClick={() => setPane(entry)}
            className={cn("h-8 rounded-md px-3 text-sm", pane === entry ? "bg-brand-500/10 font-medium text-strong" : "text-muted-foreground hover:text-strong")}
          >
            {entry === "brief" ? "Brief" : `Files · ${docs.length}`}
          </button>
        ))}
      </div>
      <div className="grid items-start gap-5 @3xl/main:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <div className={cn(pane === "files" ? "block" : "hidden", "@3xl/main:block")}>{files}</div>
        <div className={cn(pane === "brief" ? "block" : "hidden", "@3xl/main:block")}>
          <BriefPanel view={view} applicationId={applicationId} onSource={open} now={now} timezone={timezone} />
        </div>
      </div>
    </div>
  );
}

type Batch = NonNullable<ReturnType<typeof useProfileBatch>["batch"]>;

/** Files the applicant sent with their application, which can be read into the brief like any other. */
function SentFiles({ applicationId, inBrief, price }: { applicationId: Id<"applications">; inBrief: string[]; price: string | null }) {
  const { companyId } = useCompany();
  const detail = useQuery(api.applications.get, { companyId, applicationId });
  const add = useMutation(api.applicantBriefs.addApplicantAttachment);
  const { busy, error, run } = useRun();
  const waiting = (detail?.attachments ?? []).filter((file) => !inBrief.includes(file.fileName));
  if (waiting.length === 0) return null;
  return (
    <div className="grid gap-1.5 rounded-xl border border-border bg-card p-3 text-sm">
      <p className="font-medium text-strong">Files they sent with their application</p>
      {waiting.map((file) => (
        <div key={file.attachmentId} className="flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0 truncate text-strong">{file.fileName}</span>
          <Button size="xs" variant="outline" loading={busy} disabled={!price} onClick={() => void run(() => add({ companyId, applicationId, attachmentId: file.attachmentId, clientKey: `attachment:${file.attachmentId}:${Date.now()}` }))}>
            Read into the brief
          </Button>
        </div>
      ))}
      {price ? <p className="text-xs text-muted-foreground">{price}</p> : null}
      <FormError message={error} />
    </div>
  );
}

/**
 * A file added here whose applicant details don't match this profile (another name, email or phone) is held,
 * not added. The person says whether it is theirs; nothing is joined on a guess.
 */
function HeldFiles({ batch, applicationId }: { batch: Batch; applicationId: Id<"applications"> }) {
  const { companyId } = useCompany();
  const setGroup = useMutation(api.applicantBriefs.setGroup);
  const apply = useMutation(api.applicantBriefs.apply);
  const discard = useMutation(api.applicantBriefs.discardImport);
  const { busy, error, run } = useRun();
  const held = batch.groups.filter((group) => !group.appliedTo);
  if (held.length === 0) return null;
  return (
    <div className="grid gap-2 rounded-xl border border-warning/30 bg-warning/8 p-3 text-sm">
      <p className="font-medium text-strong">Check before adding</p>
      {held.map((group) => (
        <div key={group.key} className="grid gap-1">
          <p className="text-strong">{group.pieces.map((piece) => piece.fileName).join(", ")}</p>
          <p className="text-xs text-muted-foreground">{group.mismatch ?? "The details in it don't clearly belong to this applicant."}</p>
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="xs"
              variant="outline"
              loading={busy}
              onClick={() =>
                void run(
                  async () => (
                    await setGroup({
                      companyId,
                      importId: batch._id,
                      groupKey: group.key,
                      decision: "attach",
                      attachTo: applicationId,
                    }),
                    await apply({ companyId, importId: batch._id })
                  ),
                )
              }
            >
              It is this applicant
            </Button>
          </div>
        </div>
      ))}
      <div>
        <Button size="xs" variant="ghost" loading={busy} onClick={() => void run(() => discard({ companyId, importId: batch._id }))}>
          Not theirs: remove these files
        </Button>
      </div>
      <FormError message={error} />
    </div>
  );
}

/** The brief itself: summary, the sections with their sources, what the role asks for, and what's next. */
export function BriefPanel({ view, applicationId, onSource, now, timezone }: { view: BriefView; applicationId: Id<"applications">; onSource: (documentId: Id<"applicantDocuments">, source?: Source) => void; now: number; timezone: string }) {
  const chat = useContext(ChatContextValue);
  if (!view.brief) {
    const reading = view.pending > 0;
    return (
      <section className="grid gap-2 rounded-2xl border border-border bg-card p-4 text-sm sm:p-5" aria-label="Applicant brief">
        <h3 className="font-heading text-base tracking-tight text-strong">Applicant brief</h3>
        <p className="text-muted-foreground">
          {reading
            ? "Recruiter is reading the files. The brief appears here as each one is read; you can leave and come back."
            : view.documents.length
              ? "Nothing about the applicant could be read from these files yet. See each file for why."
              : "No files yet. A resume is optional: add whatever you have, such as an application, interview notes, or a certificate."}
        </p>
      </section>
    );
  }
  const brief = view.brief;
  const conflicts = brief.sections.flatMap((section) => section.items).filter((item) => item.state === "conflict");
  return (
    <section className="grid gap-4" aria-label="Applicant brief">
      <div className="grid gap-2 rounded-2xl border border-[#eee8ff] bg-white p-4 sm:p-5 dark:border-border dark:bg-card">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-heading text-base tracking-tight text-strong">Summary</h3>
          <span className="text-xs text-muted-foreground">Updated {whenLabel(brief.updatedAt, now, timezone)}</span>
        </div>
        {view.summary ? <p className="text-sm text-strong">{view.summary}</p> : null}
        <p className="text-xs text-muted-foreground">Experience: {view.experience.words}</p>
        {view.pending ? (
          <p className="text-xs text-muted-foreground" role="status">
            {view.pending} file{view.pending === 1 ? " is" : "s are"} still being read.
          </p>
        ) : null}
        <p className="text-xs text-muted-foreground">What the files say, with where each detail came from. Nothing here is verified unless it says Confirmed by owner, and none of it is a judgment of the applicant.</p>
      </div>

      {brief.proposals.length ? <Proposals proposals={brief.proposals} applicationId={applicationId} revision={brief.revision} onSource={onSource} /> : null}
      {conflicts.length ? (
        <p className="rounded-xl border border-warning/30 bg-warning/8 px-3 py-2 text-sm text-warning-foreground">
          {conflicts.length} {conflicts.length === 1 ? "detail differs" : "details differ"} between files. Choose the right one below, or ask the applicant.
        </p>
      ) : null}

      {brief.sections.map((section) => (
        <SectionBlock key={section.section} section={section} applicationId={applicationId} revision={brief.revision} onSource={onSource} />
      ))}

      {view.review.length ? (
        <div className="grid gap-2 rounded-2xl border border-border bg-card p-4 sm:p-5">
          <h3 className="font-heading text-base tracking-tight text-strong">
            Against the role
            {view.application.role ? `: ${view.application.role.title}` : ""}
          </h3>
          <p className="text-xs text-muted-foreground">What the files show for each requirement. Missing information is a question to ask, not a mark against them. There is no score; you decide.</p>
          <ul className="grid gap-1.5">
            {view.review.map((row) => (
              <li key={row.key} className="grid gap-0.5 rounded-lg bg-muted/30 px-3 py-2 text-sm">
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-strong">{row.requirement}</span>
                  <Badge variant={REVIEW_TONE[row.state] ?? "outline"} size="sm">
                    {row.stateWords}
                  </Badge>
                </span>
                {row.note ? <span className="text-xs text-muted-foreground">{row.note}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="grid gap-2 rounded-2xl border border-border bg-card p-4 sm:p-5">
        <h3 className="font-heading text-base tracking-tight text-strong">Needs clarification</h3>
        {view.questions.length ? (
          <ul className="grid gap-1.5 text-sm">
            {view.questions.map((question) => (
              <li key={question.key}>
                <span className="text-strong">{question.text}</span> <span className="text-xs text-muted-foreground">· {question.why}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing open from the files.</p>
        )}
      </div>

      <NextActions view={view} applicationId={applicationId} onSource={onSource} />

      {chat ? (
        <div className="grid gap-2 rounded-2xl border border-border bg-card p-4 sm:p-5">
          <h3 className="flex items-center gap-1.5 font-heading text-base tracking-tight text-strong">
            <MessageCircleQuestion className="size-4 text-[#6838ef]" aria-hidden /> Ask Recruiter about this applicant
          </h3>
          <p className="text-xs text-muted-foreground">Opens Chat with this applicant attached and the question ready for you to send. Chat reads the same brief and changes it only when you confirm.</p>
          <div className="flex flex-wrap gap-1.5">
            {CHAT_STARTERS.map((text) => (
              <Button key={text} size="xs" variant="outline" onClick={() => chat.ask(text)}>
                {text}
              </Button>
            ))}
          </div>
        </div>
      ) : null}

      {view.others.length ? (
        <details className="rounded-2xl border border-border bg-card p-4 text-sm sm:p-5">
          <summary className="cursor-pointer font-medium text-strong">Other people named in the files · {view.others.length}</summary>
          <p className="mt-1 text-xs text-muted-foreground">References, employers and contacts are kept apart from the applicant&apos;s own details and are never contacted by Recruiter.</p>
          <ul className="mt-2 grid gap-1">
            {view.others.map((other, index) => (
              <li key={index} className="text-muted-foreground">
                <span className="text-strong">{other.name}</span> · {other.role} · in {other.fileName}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {brief.dismissed.length ? (
        <details className="rounded-2xl border border-border bg-card p-4 text-sm sm:p-5">
          <summary className="cursor-pointer font-medium text-strong">Dismissed · {brief.dismissed.length}</summary>
          <ul className="mt-2 grid gap-1 text-muted-foreground">
            {brief.dismissed.map((item) => (
              <li key={item.key}>
                {item.fieldLabel}: {item.value}
                {item.note ? ` · ${item.note}` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function SourceChips({ sources, onSource }: { sources: Source[]; onSource: (documentId: Id<"applicantDocuments">, source?: Source) => void }) {
  return (
    <span className="flex flex-wrap gap-1">
      {sources.map((source, index) =>
        source.gone ? (
          <span key={index} className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
            {source.fileName} · removed
          </span>
        ) : (
          <button
            key={index}
            type="button"
            onClick={() => onSource(source.documentId as Id<"applicantDocuments">, source)}
            className="inline-flex items-center gap-1 rounded-md bg-[#eee8ff] px-1.5 py-0.5 text-[11px] text-[#5126c7] hover:bg-[#e4dbff] focus-visible:outline-2 focus-visible:outline-brand-500 dark:bg-brand-500/15 dark:text-brand-300"
          >
            <FileText className="size-3" aria-hidden />
            {source.fileName}
            {source.version > 1 ? ` v${source.version}` : ""}
            {source.page !== null ? ` · p. ${source.page}` : ""}
          </button>
        ),
      )}
    </span>
  );
}

const ADD_FIELDS: Record<string, { value: string; label: string }[]> = {
  contact: [
    { value: "name", label: "Name" },
    { value: "email", label: "Email" },
    { value: "phone", label: "Phone" },
    { value: "location", label: "Location" },
  ],
  experience: [{ value: "role", label: "Role" }],
  cleaning: [
    { value: "residential", label: "Residential cleaning" },
    { value: "commercial", label: "Commercial cleaning" },
    { value: "office", label: "Office cleaning" },
    { value: "other", label: "Other cleaning" },
  ],
  skills: [
    { value: "skill", label: "Skill" },
    { value: "training", label: "Training" },
    { value: "certificate", label: "Certificate" },
    { value: "language", label: "Language" },
    { value: "equipment", label: "Equipment" },
  ],
  availability: [{ value: "statement", label: "Availability" }],
  service_area: [
    { value: "area", label: "Area" },
    { value: "travel", label: "Travel" },
  ],
};

function SectionBlock({ section, applicationId, revision, onSource }: { section: Section; applicationId: Id<"applications">; revision: number; onSource: (documentId: Id<"applicantDocuments">, source?: Source) => void }) {
  const { companyId } = useCompany();
  const change = useMutation(api.applicantBriefs.changeBrief);
  const { busy, error, run } = useRun();
  const fields = ADD_FIELDS[section.section] ?? [{ value: "note", label: "Detail" }];
  const [adding, setAdding] = useState<{ field: string; value: string } | null>(null);
  return (
    <div className="grid gap-2 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-heading text-base tracking-tight text-strong">{section.label}</h3>
        {adding ? null : (
          <Button size="xs" variant="ghost" onClick={() => setAdding({ field: fields[0].value, value: "" })}>
            Add a detail
          </Button>
        )}
      </div>
      {section.items.length === 0 && !adding ? <p className="text-sm text-muted-foreground">Not provided.</p> : null}
      <ul className="grid gap-2">
        {section.items.map((item) => (
          <ItemRow key={item.key} item={item} applicationId={applicationId} revision={revision} onSource={onSource} />
        ))}
      </ul>
      {adding ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await change({
                companyId,
                applicationId,
                revision,
                change: {
                  kind: "add",
                  section: section.section,
                  field: adding.field,
                  value: adding.value,
                },
              });
              setAdding(null);
            });
          }}
        >
          {fields.length > 1 ? <Select density="compact" value={adding.field} onValueChange={(next) => setAdding({ ...adding, field: next ?? fields[0].value })} options={fields} aria-label="Which detail" /> : null}
          <TextInput aria-label={`New ${section.label.toLowerCase()} detail`} value={adding.value} onChange={(event) => setAdding({ ...adding, value: event.target.value })} placeholder="What you know" className="min-w-0 flex-1" required />
          <Button type="submit" size="sm" variant="default" loading={busy} disabled={!adding.value.trim()}>
            Add
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(null)}>
            Cancel
          </Button>
          <span className="w-full text-xs text-muted-foreground">Saved as confirmed by you, with your name and the time.</span>
        </form>
      ) : null}
      <FormError message={error} />
    </div>
  );
}

function ItemRow({ item, applicationId, revision, onSource }: { item: Item; applicationId: Id<"applications">; revision: number; onSource: (documentId: Id<"applicantDocuments">, source?: Source) => void }) {
  const { companyId } = useCompany();
  const change = useMutation(api.applicantBriefs.changeBrief);
  const { busy, error, run } = useRun();
  const [editing, setEditing] = useState<string | null>(null);
  const confirmed = item.basis === "owner_confirmed" || item.basis === "owner_entered";
  const shown = item.section === "experience" ? item.label : item.value;
  const send = (next: Parameters<typeof change>[0]["change"]) => run(() => change({ companyId, applicationId, revision, change: next }));
  return (
    <li className="grid gap-1.5 rounded-xl bg-muted/25 px-3 py-2">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="grid min-w-0 gap-0.5">
          <span className="text-xs text-muted-foreground">{item.fieldLabel}</span>
          {editing === null ? <span className="text-sm text-strong">{item.state === "conflict" ? "Files disagree" : shown}</span> : null}
        </div>
        <Badge variant={BASIS_TONE[item.basisWords] ?? "outline"} size="sm">
          {item.basisWords}
        </Badge>
      </div>
      {item.state === "conflict" ? (
        <ul className="grid gap-1">
          {item.alternatives.map((alt, index) => (
            <li key={index} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-strong">{alt.value}</span>
              <SourceChips sources={alt.sources} onSource={onSource} />
              <Button size="xs" variant="outline" loading={busy} onClick={() => void send({ kind: "confirm", key: item.key, choose: index })}>
                This one is right
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <SourceChips sources={item.sources} onSource={onSource} />
      )}
      {item.original && item.original !== item.value ? <p className="text-xs text-muted-foreground">The file said “{item.original}”. Corrected by a person.</p> : null}
      {editing !== null ? (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await change({
                companyId,
                applicationId,
                revision,
                change: { kind: "correct", key: item.key, value: editing },
              });
              setEditing(null);
            });
          }}
        >
          <TextInput aria-label={`Correct ${item.fieldLabel}`} value={editing} onChange={(event) => setEditing(event.target.value)} className="min-w-0 flex-1" />
          <Button type="submit" size="sm" variant="default" loading={busy} disabled={!editing.trim()}>
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>
            Cancel
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap gap-1">
          {!confirmed && item.state !== "conflict" ? (
            <Button size="xs" variant="ghost" loading={busy} onClick={() => void send({ kind: "confirm", key: item.key })}>
              <Check aria-hidden /> Confirm
            </Button>
          ) : null}
          <Button size="xs" variant="ghost" onClick={() => setEditing(item.state === "conflict" ? "" : item.value)}>
            <PenLine aria-hidden /> Correct
          </Button>
          <Button size="xs" variant="ghost" loading={busy} onClick={() => void send({ kind: "dismiss", key: item.key })}>
            <X aria-hidden /> Not right
          </Button>
        </div>
      )}
      <FormError message={error} />
    </li>
  );
}

function Proposals({ proposals, applicationId, revision, onSource }: { proposals: Proposal[]; applicationId: Id<"applications">; revision: number; onSource: (documentId: Id<"applicantDocuments">, source?: Source) => void }) {
  const { companyId } = useCompany();
  const change = useMutation(api.applicantBriefs.changeBrief);
  const { busy, error, run } = useRun();
  return (
    <div className="grid gap-2 rounded-2xl border border-[#6838ef]/25 bg-[#f8f9fc] p-4 sm:p-5 dark:bg-muted/30">
      <h3 className="font-heading text-base tracking-tight text-strong">A newer file says something different</h3>
      <p className="text-xs text-muted-foreground">You confirmed these, so they were not changed. Use the new value, or keep yours.</p>
      <ul className="grid gap-2">
        {proposals.map((proposal) => (
          <li key={proposal.key} className="grid gap-1 rounded-xl bg-card px-3 py-2 text-sm">
            <span className="text-strong">
              {proposal.label}: “{proposal.replaces}” → “{proposal.value}”
            </span>
            <SourceChips sources={proposal.sources} onSource={onSource} />
            <span className="flex flex-wrap gap-1">
              <Button
                size="xs"
                variant="outline"
                loading={busy}
                onClick={() =>
                  void run(() =>
                    change({
                      companyId,
                      applicationId,
                      revision,
                      change: { kind: "accept", proposalKey: proposal.key },
                    }),
                  )
                }
              >
                Use the new value
              </Button>
              <Button
                size="xs"
                variant="ghost"
                loading={busy}
                onClick={() =>
                  void run(() =>
                    change({
                      companyId,
                      applicationId,
                      revision,
                      change: { kind: "keep", proposalKey: proposal.key },
                    }),
                  )
                }
              >
                Keep “{proposal.replaces}”
              </Button>
            </span>
          </li>
        ))}
      </ul>
      <FormError message={error} />
    </div>
  );
}

/** What can be done next, each through the action that already exists for it. */
function NextActions({ view, applicationId, onSource }: { view: BriefView; applicationId: Id<"applications">; onSource: (documentId: Id<"applicantDocuments">, source?: Source) => void }) {
  const [openKind, setOpenKind] = useState<string | null>(null);
  if (view.application.redacted) return null;
  return (
    <div className="grid gap-2 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <h3 className="font-heading text-base tracking-tight text-strong">Next actions</h3>
      <p className="text-xs text-muted-foreground">Nothing is sent because a file was read. Each of these waits for you, and messages go through the same permission, sending-hours and opt-out checks as every other message.</p>
      <ul className="grid gap-2">
        {view.nextActions.map((action) => (
          <li key={action.kind} className="grid gap-2 rounded-xl bg-muted/25 px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="grid gap-0.5">
                <span className="text-sm font-medium text-strong">{action.label}</span>
                <span className="text-xs text-muted-foreground">{action.why}</span>
              </span>
              <Button size="xs" variant={openKind === action.kind ? "ghost" : "outline"} onClick={() => setOpenKind(openKind === action.kind ? null : action.kind)}>
                {openKind === action.kind ? "Close" : "Open"}
              </Button>
            </div>
            {openKind === action.kind ? <ActionBody kind={action.kind} view={view} applicationId={applicationId} onSource={onSource} onDone={() => setOpenKind(null)} /> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ActionBody({
  kind,
  view,
  applicationId,
  onSource,
  onDone,
}: {
  kind: BriefView["nextActions"][number]["kind"];
  view: BriefView;
  applicationId: Id<"applications">;
  onSource: (documentId: Id<"applicantDocuments">, source?: Source) => void;
  onDone: () => void;
}) {
  const { companyId } = useCompany();
  const confirmContact = useMutation(api.applicantBriefs.confirmContact);
  const ask = useMutation(api.applications.askApplicant);
  const move = useMutation(api.applications.move);
  const decide = useMutation(api.applications.decide);
  const task = useMutation(api.applicantBriefs.createFollowUpTask);
  const { busy, error, run } = useRun();
  const [address, setAddress] = useState(view.foundEmails[0] ?? "");
  const [applied, setApplied] = useState(false);
  const [draft, setDraft] = useState(view.followUp ?? "");
  const [due, setDue] = useState(() => new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10));
  const [result, setResult] = useState<string | null>(null);
  const [taskKey] = useState(() => `${Date.now()}`);
  const done = result ? (
    <p className="text-sm text-success-foreground" role="status">
      {result}
    </p>
  ) : null;

  switch (kind) {
    case "confirm_contact":
      return (
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const out = await confirmContact({
                companyId,
                applicationId,
                address,
                applied,
              });
              setResult(
                out.permission
                  ? `${address} is now how to reach them, with permission to email them about this application recorded.`
                  : `${address} is now how to reach them. Permission to email them isn't recorded, so nothing will be sent until it is.`,
              );
            });
          }}
        >
          <Select density="compact" value={address} onValueChange={(next) => setAddress(next ?? "")} options={view.foundEmails.map((value) => ({ value, label: value }))} aria-label="Address from their file" />
          <CheckboxRow
            checked={applied}
            onCheckedChange={setApplied}
            title="They applied or asked about work, and gave this address for it"
            description="Finding an address in a file isn't permission to message it. Tick this only if it's true; it's recorded with your name as the evidence."
            density="compact"
          />
          <div className="flex gap-2">
            <Button type="submit" size="sm" variant="default" loading={busy} disabled={!address}>
              Confirm address
            </Button>
          </div>
          {done}
          <FormError message={error} />
        </form>
      );
    case "prepare_follow_up":
      return (
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const out = await ask({
                companyId,
                applicationId,
                question: draft,
              });
              setResult(out.outcome === "sent" ? out.detail : `Not sent: ${out.detail}`);
            });
          }}
        >
          <TextArea aria-label="Follow-up message" value={draft} onChange={(event) => setDraft(event.target.value)} rows={8} />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" variant="default" loading={busy} disabled={!draft.trim()}>
              Send through Recruiter
            </Button>
            <span className="text-xs text-muted-foreground">Sent by email only if they can be emailed about this; otherwise it says why.</span>
          </div>
          {done}
          <FormError message={error} />
        </form>
      );
    case "send_application_link":
      return (
        <div className="grid gap-2">
          <p className="text-xs text-muted-foreground">Sends the application link for {view.application.role?.title ?? "the role"} by email, the same as moving them to Invited.</p>
          <div>
            <Button size="sm" variant="default" loading={busy} onClick={() => void run(async () => setResult((await move({ companyId, applicationId, to: "invite" }))?.detail ?? "Sent."))}>
              Send application link
            </Button>
          </div>
          {done}
          <FormError message={error} />
        </div>
      );
    case "invite_to_interview":
      return (
        <div className="grid gap-2">
          <p className="text-xs text-muted-foreground">Your decision. Recruiter then offers your open interview times.</p>
          <div>
            <Button
              size="sm"
              variant="default"
              loading={busy}
              onClick={() =>
                void run(
                  async () => (
                    await decide({
                      companyId,
                      applicationId,
                      decision: "interview",
                    }),
                    setResult("Recruiter is arranging the interview.")
                  ),
                )
              }
            >
              Invite to interview
            </Button>
          </div>
          {done}
          <FormError message={error} />
        </div>
      );
    case "prepare_interview_questions":
      return (
        <div className="grid gap-2">
          <ol className="grid list-decimal gap-1.5 pl-5 text-sm">
            {view.interviewQuestions.map((question, index) => (
              <li key={index}>
                <span className="text-strong">{question.text}</span> <span className="text-xs text-muted-foreground">· {question.why}</span>
              </li>
            ))}
          </ol>
          <p className="text-xs text-muted-foreground">About the work only. Nothing about age, family, health, religion, origin or other protected characteristics.</p>
          <div>
            <Button size="xs" variant="ghost" onClick={() => void copyText(view.interviewQuestions.map((q, i) => `${i + 1}. ${q.text}`).join("\n")).then((ok) => setResult(ok ? "Copied." : "Your browser didn’t allow copying. Select the questions and copy them yourself."))}>
              Copy questions
            </Button>
          </div>
          {done}
        </div>
      );
    case "create_follow_up_task":
      return (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const dueAt = new Date(`${due}T17:00:00`).getTime();
              const out = await task({
                companyId,
                applicationId,
                title: `Follow up with ${view.applicant?.name ?? "the applicant"}`,
                dueAt,
                clientKey: taskKey,
              });
              setResult(out.created ? "Task created. It's in Recruiter's tasks." : "That task already exists.");
            });
          }}
        >
          <label className="grid gap-1 text-xs text-muted-foreground">
            Due
            <TextInput type="date" value={due} onChange={(event) => setDue(event.target.value)} required />
          </label>
          <Button type="submit" size="sm" variant="default" loading={busy}>
            Create task
          </Button>
          {done}
          <FormError message={error} />
        </form>
      );
    case "review_sensitive_file": {
      const doc = view.documents.find((row) => row.status === "sensitive");
      return (
        <div className="grid gap-2 text-sm">
          <p className="text-muted-foreground">It wasn&apos;t read, and only you can open it. Keep it out of the brief; once onboarding paperwork is handled elsewhere, remove it here.</p>
          {doc ? (
            <div>
              <Button size="xs" variant="outline" onClick={() => onSource(doc._id)}>
                Open {doc.fileName}
              </Button>
            </div>
          ) : null}
        </div>
      );
    }
    case "review_conflicts":
      return (
        <div className="grid gap-1 text-sm text-muted-foreground">
          <p>Each detail that differs shows both values and their files in its section above. Choose the right one, or ask the applicant.</p>
          <div>
            <Button size="xs" variant="ghost" onClick={onDone}>
              Close
            </Button>
          </div>
        </div>
      );
  }
}

/** One file's original, opened through a short-lived private address, and the passage a detail came from. */
function SourceViewer({ documentId, source, onClose }: { documentId: Id<"applicantDocuments">; source?: Source; onClose: () => void }) {
  const { companyId } = useCompany();
  const view = useQuery(api.applicantBriefs.documentView, {
    companyId,
    documentId,
  });
  if (view === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  const doc = view.document;
  const segment = source && source.segment !== null ? view.segments[source.segment] : null;
  const marked =
    segment && source && source.start !== null && source.end !== null && source.end > source.start
      ? {
          before: segment.text.slice(Math.max(0, source.start - 280), source.start),
          hit: segment.text.slice(source.start, source.end),
          after: segment.text.slice(source.end, source.end + 280),
        }
      : null;
  return (
    <section className="grid gap-3 rounded-2xl border border-border bg-card p-4" aria-label={`Source: ${doc.fileName}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="grid min-w-0 gap-0.5">
          <h3 className="truncate font-heading text-sm tracking-tight text-strong">{doc.fileName}</h3>
          <p className="text-xs text-muted-foreground">
            Version {doc.version}
            {view.method ? ` · ${view.method === "text" ? "text taken from the file" : "read from the page images"}` : ""}
            {source?.page !== null && source?.page !== undefined ? ` · page ${source.page}` : ""}
          </p>
        </div>
        <Button size="xs" variant="ghost" onClick={onClose} aria-label="Close the file">
          <X aria-hidden />
        </Button>
      </div>
      {source ? (
        <div className="grid gap-1 rounded-xl border border-[#eee8ff] bg-[#f8f9fc] p-3 text-sm dark:border-border dark:bg-muted/30">
          <span className="text-xs font-medium text-muted-foreground">The passage</span>
          {marked ? (
            <p className="whitespace-pre-line text-muted-foreground">
              {marked.before.length >= 280 ? "…" : ""}
              {marked.before}
              <mark className="rounded bg-[#eee8ff] px-0.5 text-strong dark:bg-brand-500/25">{marked.hit}</mark>
              {marked.after}
              {marked.after.length >= 280 ? "…" : ""}
            </p>
          ) : (
            <p className="text-strong">“{source.quote}”</p>
          )}
          {!marked ? <p className="text-xs text-muted-foreground">These are the file&apos;s words. Their exact place couldn&apos;t be marked in the text kept from this file.</p> : null}
        </div>
      ) : null}
      {view.url ? (
        doc.format === "pdf" ? (
          <iframe src={view.url} title={`Original: ${doc.fileName}`} className="h-[28rem] w-full rounded-xl border border-border bg-white" />
        ) : doc.format === "jpg" || doc.format === "png" ? (
          // A signed, short-lived private address for the original photo.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={view.url} alt={`Original: ${doc.fileName}`} className="max-h-[28rem] w-full rounded-xl border border-border object-contain" />
        ) : (
          <a href={view.url} className="inline-flex w-fit items-center gap-1 text-sm font-medium text-[#5126c7] hover:underline dark:text-brand-300">
            <ExternalLink className="size-3.5" aria-hidden /> Download the original
          </a>
        )
      ) : view.urlProblem ? (
        <p className="text-xs text-warning-foreground">{view.urlProblem}</p>
      ) : null}
      {!source && view.segments.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Text read from the file</summary>
          <div className="mt-2 grid max-h-80 gap-2 overflow-y-auto">
            {view.segments.map((segmentRow, index) => (
              <p key={index} className="whitespace-pre-line text-muted-foreground">
                {segmentRow.page !== undefined ? <span className="block text-xs font-medium">Page {segmentRow.page}</span> : null}
                {segmentRow.text}
              </p>
            ))}
          </div>
        </details>
      ) : null}
      {view.changes ? (
        <div className="grid gap-1 text-sm">
          <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            What changed from version {view.changes.from.version} ({view.changes.from.fileName})
          </h4>
          {view.changes.rows.length ? (
            <ul className="grid gap-0.5">
              {view.changes.rows.map((row, index) => (
                <li key={index} className="text-strong">
                  {row.kind === "added"
                    ? `Added: ${row.label}${row.after ? ` “${row.after}”` : ""}`
                    : row.kind === "removed"
                      ? `No longer listed: ${row.label}${row.before ? ` “${row.before}”` : ""}`
                      : `${row.label}: “${row.before}” → “${row.after}”`}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">The details read are the same.</p>
          )}
        </div>
      ) : null}
    </section>
  );
}

/** On the Overview: the brief in a few lines, with the way into it. */
export function BriefCard({ applicationId, onOpen }: { applicationId: Id<"applications">; onOpen: () => void }) {
  const { companyId } = useCompany();
  const view = useQuery(api.applicantBriefs.forApplication, {
    companyId,
    applicationId,
  });
  if (view === undefined) return <Skeleton className="h-20 rounded-2xl" />;
  const items = view.brief?.sections.reduce((sum, section) => sum + section.items.length, 0) ?? 0;
  return (
    <section className="grid gap-2 rounded-2xl border border-[#eee8ff] bg-white p-4 dark:border-border dark:bg-card" aria-label="Applicant brief">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Applicant brief</h3>
        <div className="flex gap-1.5">
          <Button size="xs" variant="outline" onClick={onOpen}>
            Add files
          </Button>
          {view.brief ? (
            <Button size="xs" variant="default" onClick={onOpen}>
              Review extracted details
            </Button>
          ) : null}
        </div>
      </div>
      {view.summary ? (
        <p className="text-sm text-strong">{view.summary}</p>
      ) : (
        <p className="text-sm text-muted-foreground">{view.pending ? "Recruiter is reading the files." : "Upload what you have. Recruiter organizes the details and helps you move the applicant forward."}</p>
      )}
      {view.brief ? (
        <p className="text-xs text-muted-foreground">
          {items} detail{items === 1 ? "" : "s"} from {view.documents.filter((doc) => doc.status === "read").length} file
          {view.documents.filter((doc) => doc.status === "read").length === 1 ? "" : "s"} · {view.questions.length} to clarify
          {view.brief.proposals.length ? ` · ${view.brief.proposals.length} update${view.brief.proposals.length === 1 ? "" : "s"} to review` : ""}
        </p>
      ) : null}
    </section>
  );
}

/** Every change to the brief, who made it and how, newest first. */
export function BriefHistory({ applicationId, now, timezone }: { applicationId: Id<"applications">; now: number; timezone: string }) {
  const { companyId } = useCompany();
  const rows = useQuery(api.applicantBriefs.history, {
    companyId,
    applicationId,
  });
  if (rows === undefined) return <Skeleton className="h-24 rounded-2xl" />;
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">No changes to the brief yet.</p>;
  const VIA: Record<string, string> = {
    screen: "on screen",
    chat: "in Chat",
    upload: "from a file",
    system: "by Selestial",
  };
  return (
    <ol className="grid gap-1.5 text-sm">
      {rows.map((row) => (
        <li key={row._id} className="grid gap-0.5 rounded-lg bg-muted/30 px-3 py-1.5">
          <span className="text-strong">
            {row.label}
            {row.before && row.after ? `: “${row.before}” → “${row.after}”` : row.after ? `: “${row.after}”` : row.before ? `: “${row.before}”` : ""}
          </span>
          <span className="text-xs text-muted-foreground">
            {row.who ?? "Recruiter"} · {VIA[row.via] ?? row.via}
            {row.fileName ? ` · ${row.fileName}` : ""} · {whenLabel(row.at, now, timezone)}
          </span>
        </li>
      ))}
    </ol>
  );
}
