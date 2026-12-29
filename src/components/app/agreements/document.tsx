"use client";

/** The document's own words: read them, or change them. Changing them saves a new version; an old one is never touched. */
import { useMutation } from "convex/react";
import { useMemo, useState } from "react";

import { Notice } from "@/components/app/agreements/shared";
import type { Detail } from "@/components/app/agreements/types";
import { useCompany } from "@/components/app/company";
import { FormError, TextArea, useRun } from "@/components/app/form";
import { useUnsavedWarning } from "@/components/app/settings/save-bar";
import { PenLine, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { splitConfirm } from "@/lib/app/agreements";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

/** A document with every missing fact marked where it is. Headings and paragraphs only: the text is never run as markup. */
export function DocumentView({ markdown }: { markdown: string }) {
  const blocks = useMemo(() => markdown.replace(/\r\n/g, "\n").split(/\n{2,}/), [markdown]);
  return (
    <article className="grid gap-3 text-sm leading-relaxed text-strong">
      {blocks.map((block, index) => {
        const heading = /^(#{1,2})\s+([\s\S]*)$/.exec(block);
        if (heading) {
          const Tag = heading[1].length === 1 ? "h2" : "h3";
          return (
            <Tag key={index} className={cn("font-heading tracking-tight text-strong", Tag === "h2" ? "text-xl" : "mt-2 text-base")}>
              {heading[2]}
            </Tag>
          );
        }
        return (
          <p key={index} className="whitespace-pre-wrap">
            {splitConfirm(block).map((part, at) =>
              part.missing ? (
                <mark key={at} className="rounded-md border border-dashed border-[#a78bfa] bg-[#f1eaff] px-1 py-0.5 font-medium text-[#4a20c8] dark:bg-brand-500/20 dark:text-brand-200" title="Still to answer">
                  {part.text}
                </mark>
              ) : (
                <span key={at}>{part.text}</span>
              ),
            )}
          </p>
        );
      })}
    </article>
  );
}

/** Every word of the version on the page, and the way to change them. */
export function Words({ detail, editable }: { detail: Detail; editable: boolean }) {
  const { companyId } = useCompany();
  const save = useMutation(api.companyAgreements.saveText);
  const regenerate = useMutation(api.companyAgreements.regenerate);
  const { busy, error, run } = useRun();
  const [editing, setEditing] = useState(false);
  const [full, setFull] = useState(false);
  const [text, setText] = useState(detail.version.markdown);
  const [seenText, setSeenText] = useState(detail.version.hash);
  if (seenText !== detail.version.hash) {
    setSeenText(detail.version.hash);
    setText(detail.version.markdown);
  }
  const canEdit = editable && detail.isCurrent;
  const dirty = canEdit && text !== detail.version.markdown;
  const leave = useUnsavedWarning(dirty, undefined, "the document's words");
  const on = { companyId, agreementId: detail.id as Id<"agreements">, baseVersion: detail.currentVersion };
  const open = detail.version.unresolved.length;

  return (
    <div className={cn("mt-4 grid gap-3", full && "fixed inset-0 z-modal mt-0 content-start overflow-y-auto bg-background p-4 sm:p-8")}>
      {leave}
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-sm text-muted-foreground">
          Version {detail.version.version}
          {detail.isCurrent ? "" : ", an earlier one"}
        </span>
        {canEdit && !editing ? (
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            <PenLine aria-hidden /> Change the words
          </Button>
        ) : null}
        <Button size="sm" variant={full ? "outline" : "ghost"} aria-pressed={full} onClick={() => setFull((value) => !value)}>
          {full ? (
            <>
              <X aria-hidden /> Close
            </>
          ) : (
            "Full screen"
          )}
        </Button>
      </div>
      {open ? <p className="text-sm text-muted-foreground">{open === 1 ? "1 blank is" : `${open} blanks are`} still marked. It can&apos;t be sent until they&apos;re filled.</p> : null}
      {editing && canEdit ? (
        <>
          <TextArea aria-label="Document text" value={text} onChange={(event) => setText(event.target.value)} rows={24} className="min-h-[50vh] font-mono text-xs leading-relaxed" />
          <FormError message={error} />
          {detail.approvedVersion || detail.workflow === "needs_review" ? <Notice>Saving makes a new version, so it has to be read and approved again.</Notice> : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" loading={busy} disabled={!dirty} onClick={() => void run(async () => { await save({ ...on, markdown: text }); setEditing(false); })}>
              Save as a new version
            </Button>
            <Button variant="ghost" onClick={() => (setText(detail.version.markdown), setEditing(false))}>
              {dirty ? "Discard" : "Cancel"}
            </Button>
            {detail.readiness.edited ? (
              <Button variant="outline" disabled={busy} onClick={() => void run(async () => { await regenerate(on); setEditing(false); })} title="Builds the text again from its parts and answers, as a new version you can compare">
                Undo every hand edit
              </Button>
            ) : null}
          </div>
        </>
      ) : (
        <DocumentView markdown={detail.version.markdown} />
      )}
    </div>
  );
}
