"use client";

import { useMutation } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { ArrowDownRight, ArrowUp, ExternalLink, PenLine, Sparkles, Trash2, TriangleAlert } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/selection";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { control } from "./role-preview";
import { Problem, savedWords, StatusBadge, useSaving, type Setup } from "./shared";

const idOf = (key: string) => key.replace(/^f\./, "");
type AppField = NonNullable<Setup["application"]>["sections"][number]["fields"][number];

/** One question as an applicant will meet it. Nothing here can be answered. */
function Preview({ field }: { field: AppField }) {
  const id = `preview-${field.key}`;
  const base = "pointer-events-none";
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="text-xs font-medium text-strong">
        {field.label}
        {field.required ? <span aria-label="required" className="ml-0.5 text-destructive-foreground"> *</span> : <span className="ml-1 text-xs font-normal text-muted-foreground">(optional)</span>}
      </label>
      {field.help ? <p className="text-xs text-muted-foreground">{field.help}</p> : null}
      {field.kind === "long_text" ? (
        <textarea id={id} disabled rows={2} className={cn(control, base)} />
      ) : field.kind === "yes_no" ? (
        <div id={id} className="flex gap-2" aria-hidden>
          {["Yes", "No"].map((word) => (
            <span key={word} className="rounded-full border border-border px-4 py-1.5 text-sm text-muted-foreground">
              {word}
            </span>
          ))}
        </div>
      ) : field.kind === "multi" || field.kind === "choice" ? (
        <div id={id} className="flex flex-wrap gap-1.5" aria-hidden>
          {(field.options ?? []).slice(0, 8).map((option) => (
            <span key={option} className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">
              {option}
            </span>
          ))}
        </div>
      ) : field.kind === "consent" || field.kind === "statement" ? null : (
        <input id={id} disabled className={cn(control, base)} type="text" placeholder={field.kind === "file" ? "File upload" : ""} />
      )}
    </div>
  );
}

export function ApplicationPreview({ setup, ask, goTab }: { setup: Setup; ask: (text: string) => void; goTab: (tab: "role") => void }) {
  const { companyId, name: companyName } = useCompany();
  const app = setup.application;
  const edit = useMutation(api.recruiterSetup.editApplication);
  const { busy, problem, run, clear } = useSaving();
  const [mode, setMode] = useState<"desktop" | "mobile">("desktop");
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [refused, setRefused] = useState<string[]>([]);
  if (!app) {
    return (
      <div className="grid gap-2 text-sm text-muted-foreground">
        <p>The application is built from the role. Once the role has a title, Recruiter prepares a draft you can edit here.</p>
        <Button size="sm" variant="outline" className="justify-self-start" onClick={() => ask("Prepare the application for this role.")}>
          <Sparkles aria-hidden /> Ask Recruiter to prepare it
        </Button>
      </div>
    );
  }
  const apply = async (ops: Parameters<typeof edit>[0]["ops"]) => {
    setNote(null);
    setRefused([]);
    const result = await run(() => edit({ companyId, formId: app.formId, ops, expectedRevision: app.draftRevision }));
    if (result?.ok) {
      setNote((result as { done: string[] }).done.join("; ") || null);
      setRefused((result as { refused: string[] }).refused);
    }
  };
  const status = app.conflicts.length ? "needs_info" : app.publishedVersion ? (app.hasUnpublished ? "draft" : "published") : "ready";
  return (
    <section aria-labelledby="app-title" className="grid gap-3">
      <header className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 id="app-title" tabIndex={-1} className="font-heading text-lg tracking-tight text-strong outline-none">
            Application
          </h2>
          <p className="text-xs text-muted-foreground">
            {savedWords(app.savedAt)} · {app.publishedVersion ? `published version ${app.publishedVersion}${app.hasUnpublished ? ", with unpublished changes" : ""}` : "not published yet"}
          </p>
        </div>
        <StatusBadge status={status} label={app.conflicts.length ? "Needs information" : app.publishedVersion ? (app.hasUnpublished ? "Draft changes" : "Published") : "Ready to review"} />
      </header>
      {app.conflicts.length ? (
        <div role="alert" className="grid gap-1 rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-xs text-strong">
          <p className="flex items-center gap-1.5 font-semibold">
            <TriangleAlert className="size-3.5" aria-hidden /> A screening requirement can&apos;t be checked
          </p>
          {app.conflicts.map((line) => (
            <p key={line}>{line}</p>
          ))}
          <p>Add the question back, or change the requirement in the hiring role.</p>
          <Button size="xs" variant="ghost" className="justify-self-start" onClick={() => goTab("role")}>
            Open the hiring role
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl label="Preview as" hideLabel density="compact" value={mode} onChange={setMode} options={[{ id: "desktop", label: "Desktop" }, { id: "mobile", label: "Mobile" }]} />
        <Button size="xs" variant={editing ? "secondary" : "outline"} aria-pressed={editing} onClick={() => { setEditing((on) => !on); clear(); }}>
          <PenLine aria-hidden /> {editing ? "Done editing" : "Edit questions"}
        </Button>
        <Button size="xs" variant="ghost" onClick={() => void apply([{ op: "shorten" }])} loading={busy}>
          Make it shorter
        </Button>
      </div>
      <Problem problem={problem} />
      {note ? <p role="status" className="text-xs text-muted-foreground">Saved: {note}</p> : null}
      {refused.length ? <p className="text-xs text-warning-foreground">Not changed: {refused.join(" ")}</p> : null}
      <div className={cn("mx-auto w-full rounded-2xl border border-border bg-background p-4 shadow-sm", mode === "mobile" ? "max-w-[22rem]" : "max-w-none")}>
        <p className="text-center text-xs text-muted-foreground">What an applicant sees. Preview only.</p>
        <h3 className="mt-2 text-base font-semibold text-strong">{app.title.replace(/\{role\}/g, setup.role?.title ?? "this role").replace(/\{company\}/g, companyName)}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{setup.role?.parts.find(part => part.key === "location")?.value}</p>
        {app.sections.map((section) => (
          <div key={section.id} className="mt-4 grid gap-3">
            <h4 className="text-xs font-semibold text-muted-foreground">{section.title}</h4>
            {section.fields.map((field, index) => (
              <div key={field.key} className={cn(editing && "rounded-lg border border-dashed border-border p-2")}>
                <Preview field={field} />
                {editing && !field.key.startsWith("q.") ? (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                    <label className="inline-flex items-center gap-1.5">
                      <input type="checkbox" checked={field.required} onChange={(event) => void apply([{ op: "set_required", match: idOf(field.key), required: event.target.checked }])} />
                      Required
                    </label>
                    <RenameField key={field.label} field={field} onRename={(label) => apply([{ op: "rename_question", match: idOf(field.key), label }])} />
                    <Button size="icon-xs" variant="ghost" aria-label={`Move "${field.label}" up`} disabled={index === 0 || busy} onClick={() => void apply([{ op: "move_question", match: idOf(field.key), direction: "up" }])}>
                      <ArrowUp aria-hidden />
                    </Button>
                    <Button size="icon-xs" variant="ghost" aria-label={`Move "${field.label}" down`} disabled={index === section.fields.length - 1 || busy} onClick={() => void apply([{ op: "move_question", match: idOf(field.key), direction: "down" }])}>
                      <ArrowDownRight className="rotate-45" aria-hidden />
                    </Button>
                    <Button size="icon-xs" variant="ghost" aria-label={`Remove "${field.label}"`} disabled={busy} onClick={() => void apply([{ op: "remove_question", match: idOf(field.key) }])}>
                      <Trash2 aria-hidden />
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => ask(`Why do we ask "${field.label}"? Explain it simply.`)}>
                      Why this?
                    </Button>
                  </div>
                ) : editing ? (
                  <p className="mt-1 text-xs text-muted-foreground">A question for this role. Change it in Recruiter&apos;s Playbook.</p>
                ) : null}
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => ask("Revise the application: ")}>
          <Sparkles aria-hidden /> Ask Recruiter to revise
        </Button>
        <Button size="sm" variant="ghost" render={<Link href={`/app/agents/recruiter/forms/${app.formId}`} />}>
          Open the form builder <ExternalLink aria-hidden />
        </Button>
      </div>
    </section>
  );
}

function RenameField({ field, onRename }: { field: AppField; onRename: (label: string) => Promise<unknown> }) {
  const [value, setValue] = useState(field.label);
  return (
    <input
      aria-label={`Wording of "${field.label}"`}
      className={cn(control, "!min-h-7 min-w-0 flex-1 !py-0.5 text-xs")}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => {
        if (value.trim() && value.trim() !== field.label) void onRename(value.trim());
        else setValue(field.label);
      }}
    />
  );
}
