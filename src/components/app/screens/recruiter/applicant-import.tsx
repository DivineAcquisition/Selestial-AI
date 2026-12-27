"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Users, X } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SegmentedControl, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { DocumentLine, DriveChooser, DriveWaiting, FileDrop, LocalRows, PrepareBar, useApplicantUploads } from "./applicant-files";
import type { ApplicationRow } from "./shared";

/**
 * Import applicants, from the Applicants directory: drop a stack of resumes and applications, have them read,
 * then decide who is who. People are put together only on a shared email or phone; the same name alone is
 * shown, never joined. Nothing is created or added until a person applies the decisions, and an ambiguous
 * person stays here, with the evidence, until someone decides.
 */
export function ImportPanel({
  importId,
  onImport,
  onClose,
  onOpenApplicant,
  rows,
}: {
  importId: Id<"applicantImports"> | null;
  onImport: (id: Id<"applicantImports">) => void;
  onClose: () => void;
  onOpenApplicant: (id: Id<"applications">) => void;
  rows: ApplicationRow[];
}) {
  const { companyId } = useCompany();
  const needs = useQuery(api.hiringNeeds.list, { companyId, status: "open" });
  const start = useMutation(api.applicantBriefs.startImport);
  const batch = useQuery(api.applicantBriefs.importDetail, importId ? { companyId, importId } : "skip");
  const [needId, setNeedId] = useState("");
  const starting = useRef<Promise<Id<"applicantImports">> | null>(null);
  const [clientKey] = useState(() => `directory:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`);
  const ensure = async () => {
    if (importId) return importId;
    if (!starting.current)
      starting.current = start({
        companyId,
        origin: "directory",
        needId: (needId || undefined) as Id<"hiringNeeds"> | undefined,
        clientKey,
      }).then((id) => {
        onImport(id);
        return id;
      });
    return starting.current;
  };
  const uploads = useApplicantUploads(ensure);
  if (importId && batch === undefined) return <Skeleton className="mb-5 h-64 rounded-2xl" />;
  const finished = batch?.status === "applied" || batch?.status === "discarded";
  const files = batch?.files ?? [];
  const settled = batch ? batch.status === "review" || batch.status === "applied" : false;

  return (
    <section className="mb-5 grid gap-4 rounded-2xl border border-[#eee8ff] bg-white p-4 sm:p-5 dark:border-border dark:bg-card" aria-label="Import applicants">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          <h2 className="font-heading text-base tracking-tight text-strong">Import applicants</h2>
          <p className="text-sm text-muted-foreground">Upload what you have. Recruiter organizes the details, and you decide who is new and who is already here before anyone is added.</p>
        </div>
        <Button size="xs" variant="ghost" onClick={onClose} aria-label="Close the import">
          <X aria-hidden />
        </Button>
      </header>

      {finished ? (
        <p className="text-sm text-muted-foreground">{batch?.status === "applied" ? "This import is done. Everyone in it was added." : "This import was discarded."}</p>
      ) : (
        <>
          {!importId ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">Role they applied for</span>
              <div className="w-full sm:w-72">
                <Select
                  density="compact"
                  value={needId}
                  onValueChange={(next) => setNeedId(next ?? "")}
                  options={(needs ?? []).map((need) => ({
                    value: need._id,
                    label: need.title,
                  }))}
                  emptyLabel="Not sure yet"
                  placeholder="Not sure yet"
                  aria-label="Role they applied for"
                />
              </div>
            </div>
          ) : batch?.role ? (
            <p className="text-sm text-muted-foreground">For {batch.role.title}</p>
          ) : null}
          <FileDrop uploads={uploads} compact={files.length > 0 || uploads.items.length > 0} priceWords={batch?.price.words ?? "Reading costs are shown here before anything is read."} drive={<DriveChooser ensureImport={ensure} size={files.length > 0 || uploads.items.length > 0 ? "sm" : "md"} />} />
          <LocalRows uploads={uploads} />
          {batch ? <DriveWaiting importId={batch._id} files={batch.fromDrive} /> : null}
          {uploads.notice ? (
            <p className="text-xs text-muted-foreground" role="status">
              {uploads.notice}
            </p>
          ) : null}
          {files.length ? (
            <ul className="grid gap-1.5" aria-label="Files in this import">
              {files.map((doc) => (
                <DocumentLine key={doc._id} doc={doc} batchSettled={settled} />
              ))}
            </ul>
          ) : null}
          {batch ? <PrepareBar importId={batch._id} unread={batch.unread} reading={batch.reading} price={batch.price} uploading={uploads.busy} /> : null}
          {batch && batch.status === "review" ? <GroupReview batch={batch} rows={rows} onOpenApplicant={onOpenApplicant} /> : null}
        </>
      )}
    </section>
  );
}

type Batch = NonNullable<FunctionReturnType<typeof api.applicantBriefs.importDetail>>;

const MATCH_WORDS = {
  existing: "Already an applicant",
  new: "New applicant",
  possible: "Possibly someone already here",
} as const;

function GroupReview({ batch, rows, onOpenApplicant }: { batch: Batch; rows: ApplicationRow[]; onOpenApplicant: (id: Id<"applications">) => void }) {
  const { companyId } = useCompany();
  const setGroup = useMutation(api.applicantBriefs.setGroup);
  const join = useMutation(api.applicantBriefs.joinGroups);
  const split = useMutation(api.applicantBriefs.splitGroup);
  const apply = useMutation(api.applicantBriefs.apply);
  const discard = useMutation(api.applicantBriefs.discardImport);
  const { busy, error, run } = useRun();
  const [outcome, setOutcome] = useState<string | null>(null);
  const applicants = rows
    .filter((row) => !row.detailsRemoved && !row.closure)
    .map((row) => ({
      value: row.applicationId,
      label: row.name ?? "Name not known",
      meta: row.role ?? row.roleSeen ?? undefined,
    }));
  const waiting = batch.groups.filter((group) => !group.appliedTo);
  const ready = waiting.filter((group) => group.decision !== "hold" && (group.decision !== "attach" || group.attachTo));
  const nameOf = (key: string) => {
    const other = batch.groups.find((group) => group.key === key);
    return other?.identity.name ?? other?.identity.email ?? "another person";
  };
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Users className="size-4 text-[#6838ef] dark:text-brand-300" aria-hidden />
        <h3 className="font-heading text-base tracking-tight text-strong">
          {batch.groups.length} {batch.groups.length === 1 ? "person" : "people"} found
        </h3>
        <span className="text-xs text-muted-foreground">Put together only where files share an email or phone. Check each one.</span>
      </div>
      {batch.groups.length === 0 ? <p className="text-sm text-muted-foreground">No applicant could be read from these files. See each file for why.</p> : null}
      <ul className="grid gap-2">
        {batch.groups.map((group) => (
          <li key={group.key} className="grid gap-2 rounded-xl border border-border bg-card p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="grid min-w-0 gap-0.5">
                <p className="font-medium text-strong">{group.identity.name ?? "Name not found"}</p>
                <p className="text-xs text-muted-foreground">{[group.identity.email, group.identity.phone].filter(Boolean).join(" · ") || "No email or phone in the files"} · found in the files, not confirmed</p>
              </div>
              <Badge variant={group.match.kind === "existing" ? "info" : group.match.kind === "possible" ? "warning" : "outline"} size="sm">
                {group.appliedTo ? "Done" : MATCH_WORDS[group.match.kind]}
              </Badge>
            </div>
            <ul className="grid gap-1 text-sm">
              {group.pieces.map((piece) => (
                <li key={`${piece.documentId}:${piece.person}`} className="flex flex-wrap items-center gap-2">
                  <span className="text-strong">{piece.fileName}</span>
                  <span className="text-xs text-muted-foreground">
                    {piece.others > 1 ? `person ${piece.person + 1} of ${piece.others} in this file · ` : ""}
                    {piece.facts} detail{piece.facts === 1 ? "" : "s"}
                    {piece.roles.length ? ` · ${piece.roles.join("; ")}` : ""}
                  </span>
                  {group.pieces.length > 1 && !group.appliedTo ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      loading={busy}
                      onClick={() =>
                        void run(() =>
                          split({
                            companyId,
                            importId: batch._id,
                            groupKey: group.key,
                            documentId: piece.documentId,
                            person: piece.person,
                          }),
                        )
                      }
                    >
                      Someone else
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
            {group.match.evidence.length ? <p className="text-xs text-muted-foreground">{group.match.evidence.join(" ")}</p> : null}
            {group.mismatch ? <p className="text-xs text-warning-foreground">{group.mismatch}</p> : null}
            {group.sameNameAs?.length && !group.appliedTo ? (
              <div className="flex flex-wrap items-center gap-2 text-xs text-warning-foreground">
                <span>Same name as {group.sameNameAs.map(nameOf).join(", ")}, with no shared email or phone. Kept apart.</span>
                <Button
                  size="xs"
                  variant="outline"
                  loading={busy}
                  onClick={() =>
                    void run(() =>
                      join({
                        companyId,
                        importId: batch._id,
                        keys: [group.key, ...(group.sameNameAs ?? [])],
                      }),
                    )
                  }
                >
                  They are the same person
                </Button>
              </div>
            ) : null}
            {group.appliedTo ? (
              <div>
                <Button size="xs" variant="outline" onClick={() => onOpenApplicant(group.appliedTo!)}>
                  Open {group.target?.name ?? "applicant"}
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <SegmentedControl
                  label={`What to do with ${group.identity.name ?? "this person"}`}
                  hideLabel
                  density="compact"
                  value={group.decision}
                  options={[
                    { id: "create", label: "New applicant" },
                    { id: "attach", label: "Add to existing" },
                    { id: "hold", label: "Decide later" },
                  ]}
                  onChange={(decision) =>
                    void run(() =>
                      setGroup({
                        companyId,
                        importId: batch._id,
                        groupKey: group.key,
                        decision,
                        attachTo: decision === "attach" ? (group.attachTo ?? group.match.applicationId) : undefined,
                      }),
                    )
                  }
                />
                {group.decision === "attach" ? (
                  <div className="w-full sm:w-72">
                    <Select
                      density="compact"
                      searchable="auto"
                      value={group.attachTo ?? ""}
                      onValueChange={(next) =>
                        next
                          ? void run(() =>
                              setGroup({
                                companyId,
                                importId: batch._id,
                                groupKey: group.key,
                                decision: "attach",
                                attachTo: next as Id<"applications">,
                              }),
                            )
                          : undefined
                      }
                      options={applicants}
                      placeholder="Choose the applicant…"
                      aria-label="Existing applicant"
                    />
                  </div>
                ) : null}
              </div>
            )}
          </li>
        ))}
      </ul>
      {waiting.length === 0 && batch.unplaced > 0 ? (
        <p className="text-sm text-muted-foreground" role="status">
          {batch.unplaced === 1 ? "1 file here has nobody in it, so it wasn't added to anyone." : `${batch.unplaced} files here have nobody in them, so they weren't added to anyone.`} Remove {batch.unplaced === 1 ? "it" : "them"} above, or discard the rest of this import. An import left for 30 days is discarded with them.
        </p>
      ) : null}
      {outcome ? (
        <p className="text-sm text-success-foreground" role="status">
          {outcome}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {waiting.length ? (
          <Button
            variant="default"
            size="md"
            loading={busy}
            disabled={ready.length === 0}
            onClick={() =>
              void run(async () => {
                const results = await apply({ companyId, importId: batch._id });
                const created = results.filter((row) => row.outcome === "created").length;
                const added = results.filter((row) => row.outcome === "added").length;
                const left = results.filter((row) => row.outcome === "waiting").length;
                setOutcome(
                  [created ? `${created} new applicant${created === 1 ? "" : "s"} added` : "", added ? `files added to ${added} existing applicant${added === 1 ? "" : "s"}` : "", left ? `${left} still waiting for your decision` : ""]
                    .filter(Boolean)
                    .join(" · ") || "Nothing to apply.",
                );
              })
            }
          >
            Apply {ready.length} decision{ready.length === 1 ? "" : "s"}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => discard({ companyId, importId: batch._id }))}>
          Discard the rest of this import
        </Button>
        <span className="w-full text-xs text-muted-foreground">
          New applicants start without a confirmed way to reach them. An email found in a file isn&apos;t permission to message them; confirm it on their profile. Nothing is sent from an import.
        </span>
      </div>
      <FormError message={error} />
    </div>
  );
}

/** Imports still being read or waiting for a decision, on the Applicants directory. */
export function OpenImports({ onOpen }: { onOpen: (id: Id<"applicantImports">) => void }) {
  const { companyId } = useCompany();
  const rows = useQuery(api.applicantBriefs.openImports, { companyId });
  if (!rows?.length) return null;
  return (
    <ul className="mb-4 grid gap-1.5" aria-label="Imports in progress">
      {rows.map((row) => (
        <li key={row._id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#eee8ff] bg-white px-3 py-2 text-sm dark:border-border dark:bg-card">
          <span className="text-strong">
            Import · {row.files} file{row.files === 1 ? "" : "s"}
            <span className="text-muted-foreground">
              {row.reading ? ` · reading ${row.reading}` : row.status === "review" ? (row.waiting ? ` · ${row.waiting} ${row.waiting === 1 ? "person" : "people"} to review` : row.unplaced ? ` · ${row.unplaced} file${row.unplaced === 1 ? "" : "s"} with nobody in ${row.unplaced === 1 ? "it" : "them"}` : "") : row.status === "open" ? " · not read yet" : ""}
            </span>
          </span>
          <Button size="xs" variant="outline" onClick={() => onOpen(row._id)}>
            {row.status === "review" ? "Review" : "Open"}
          </Button>
        </li>
      ))}
    </ul>
  );
}
