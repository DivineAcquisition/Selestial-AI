"use client";

/**
 * One company template: its parts, and the part that is open with its blanks shown where they are. Saving makes a new version and
 * clears its approval; agreements already made from it keep the words they were made with.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { BackLink, BIG, FOCUS, Line, Parts, plainText, RoundPress, Side, WHITE } from "@/components/app/agreements/look";
import { Notice } from "@/components/app/agreements/shared";
import { templateSays } from "@/components/app/agreements/templates";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { StickyBar } from "@/components/app/layout";
import { useUnsavedWarning } from "@/components/app/settings/save-bar";
import { ArchiveIcon, CheckCircle2, ChevronDown, ChevronUpIcon, Clock, PenIcon, PenLine, Plus, ScaleIcon, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { SearchableSelect, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { agreementPath, AGREEMENTS_ROOT, isoDay, when } from "@/lib/app/agreements";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { VARIABLE_BY_KEY, VARIABLES } from "../../../../convex/lib/agreements/variables";

type Template = FunctionReturnType<typeof api.agreementTemplates.get>;
type Clause = { key: string; version: number; title: string; body: string; flags?: string[]; when?: string; unless?: string; replacedBy?: string };
type Extra = { key: string; label: string; type: "text" | "longtext" | "money" | "date" | "int" | "bool" | "choice" | "list"; group: string; ask: string; choices?: string[] };
type Panel = "blanks" | "defaults" | "lawyer" | "versions" | "add";

const ANSWER: Record<Extra["type"], string> = { text: "A few words", longtext: "A paragraph", money: "Money", date: "A date", int: "A number", bool: "Yes or no", list: "A list", choice: "Pick one" };
const TITLE: Record<Panel, string> = { blanks: "Your own blanks", defaults: "Used by default for", lawyer: "Lawyer", versions: "Versions", add: "Add a blank" };
const clean = (template: Template): Clause[] => template.shown.clauses.map((clause) => ({ ...clause, flags: clause.flags ?? undefined }));

export function TemplateEditor({ templateId }: { templateId: string }) {
  const { companyId } = useCompany();
  const template = useQuery(api.agreementTemplates.get, { companyId, templateId });
  // Kept above the form: a new version starts the form again.
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  const [at, setAt] = useState(0);
  if (!template)
    return (
      <div aria-busy className="grid gap-5">
        <Skeleton className="h-12 w-72 rounded-xl" />
        <Skeleton className="h-96 rounded-3xl" />
      </div>
    );
  return <OneTemplate key={`${template.id}:${template.currentVersion}`} template={template} templateId={templateId} at={at} setAt={setAt} savedHere={savedVersion === template.currentVersion} onSaved={setSavedVersion} />;
}

/** A part's words with each blank shown by its name, where it is. */
function Words({ body, name }: { body: string; name: (key: string) => string }) {
  return (
    <div className="grid gap-3 text-base leading-[1.75] text-strong">
      {body.split(/\n{2,}/).map((block, index) => (
        <p key={index} className="whitespace-pre-wrap">
          {block.split(/(\{\{\w+\}\})/).map((part, at) => {
            const key = /^\{\{(\w+)\}\}$/.exec(part)?.[1];
            return key ? (
              <span key={at} className="rounded-md bg-[#ebe3ff] box-decoration-clone px-1.5 py-0.5 font-semibold text-[#4a20c8] dark:bg-brand-500/30 dark:text-brand-200">
                {name(key)}
              </span>
            ) : (
              <span key={at}>{part}</span>
            );
          })}
        </p>
      ))}
    </div>
  );
}

function OneTemplate({ template, templateId, at, setAt, savedHere, onSaved }: { template: Template; templateId: string; at: number; setAt: (index: number) => void; savedHere: boolean; onSaved: (version: number) => void }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const catalog = useQuery(api.companyAgreements.catalog, { companyId });
  const save = useMutation(api.agreementTemplates.save);
  const approve = useMutation(api.agreementTemplates.approve);
  const archive = useMutation(api.agreementTemplates.archive);
  const start = useMutation(api.companyAgreements.create);
  const { busy, error, run } = useRun();
  const [clauses, setClauses] = useState<Clause[]>(() => clean(template));
  const [extra, setExtra] = useState<Extra[]>(() => template.shown.extra as Extra[]);
  const [title, setTitle] = useState(template.title);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [last, setLast] = useState<Panel>("versions");
  if (panel && panel !== last) setLast(panel);
  const body = useRef<HTMLTextAreaElement>(null);
  const editable = template.canEdit && template.status !== "archived";
  const dirty = title.trim() !== template.title || JSON.stringify(clauses) !== JSON.stringify(clean(template)) || JSON.stringify(extra) !== JSON.stringify(template.shown.extra);
  const leave = useUnsavedWarning(editable && dirty, undefined, "the template's words");
  const open = Math.min(at, Math.max(0, clauses.length - 1));
  const clause = clauses[open];
  const name = (key: string) => extra.find((row) => row.key === key)?.label || VARIABLE_BY_KEY.get(key)?.label || key.replace(/^x_/, "").replace(/_/g, " ");
  const edit = (patch: Partial<Clause>) => setClauses((current) => current.map((row, index) => (index === open ? { ...row, ...patch } : row)));
  const move = (by: 1 | -1) => {
    setClauses((current) => {
      const next = [...current];
      [next[open], next[open + by]] = [next[open + by], next[open]];
      return next;
    });
    setAt(open + by);
  };
  const add = () => {
    setClauses((current) => [...current, { key: `clause_${current.length + 1}_${Math.random().toString(36).slice(2, 5)}`, version: 1, title: "New part", body: "" }]);
    setAt(clauses.length);
    setEditing(true);
  };
  /** Puts a blank where the cursor is in the open part, or at its end. */
  const insert = (key: string) => {
    const field = body.current;
    const from = field?.selectionStart ?? clause.body.length;
    const to = field?.selectionEnd ?? from;
    edit({ body: `${clause.body.slice(0, from)}{{${key}}}${clause.body.slice(to)}` });
    setEditing(true);
    setPanel(null);
  };
  const canStart = catalog?.types.find((type) => type.key === template.docType)?.canDraft === true;
  const canApprove = editable && Boolean(catalog?.capabilities.includes("approve"));
  const used = template.agreementsMade;
  const approved = template.status === "approved";
  const only = clause ? [clause.when ? `Only shown when "${name(clause.when)}" is answered.` : null, clause.unless ? `Only shown when "${name(clause.unless)}" is no.` : null, clause.replacedBy ? `Left out once "${name(clause.replacedBy)}" is answered.` : null].filter(Boolean) : [];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      {leave}
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
          <BackLink href={`${AGREEMENTS_ROOT}/templates`} label="Templates" />
          <div className="min-w-0">
            <h1 className={cn(BIG, "text-[1.4rem] @2xl/main:text-[1.6rem]")}>{title || template.typeLabel}</h1>
            <p className="text-sm text-muted-foreground">
              {templateSays(template)}, {used ? `used ${used === 1 ? "once" : used === 2 ? "twice" : `${used} times`}` : "not used yet"}
              {template.title === template.typeLabel ? "" : `. ${template.typeLabel}`}
            </p>
          </div>
        </div>
        {approved && canStart ? (
          <Button variant="primary" size="lg" loading={busy} disabled={dirty} onClick={() => void run(async () => router.push(agreementPath(await start({ companyId, docType: template.docType, templateId }))))}>
            Use it
          </Button>
        ) : null}
      </header>
      {template.status === "archived" ? (
        <Line icon={ArchiveIcon} title="It's put away" detail="Nobody can start from it until it's back.">
          {template.canEdit ? (
            <Button variant="outline" loading={busy} onClick={() => void run(() => archive({ companyId, templateId, archived: false }))}>
              Bring it back
            </Button>
          ) : null}
        </Line>
      ) : !approved && !dirty ? (
        <Line icon={CheckCircle2} trace title={`Version ${template.currentVersion} needs a yes`} detail={<><strong className="font-semibold text-strong">A yes means:</strong> your team can start agreements from these exact words.</>}>
          {canApprove ? <HoldButton label="Hold to approve" holdingLabel="Keep holding" busy={busy} onConfirm={() => void run(() => approve({ companyId, templateId, version: template.currentVersion }))} /> : <span className="text-sm text-muted-foreground">An Owner or Manager approves it.</span>}
        </Line>
      ) : null}
      <FormError message={error} />

      <div className="grid items-start gap-5 @4xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
        <nav aria-label="Its parts" className={cn("min-w-0 rounded-3xl p-2", WHITE)}>
          <div className="p-1 @4xl/main:hidden">
            <Select aria-label="Part" value={String(open)} onValueChange={(next) => (setAt(Number(next ?? 0)), setEditing(false))} options={clauses.map((row, index) => ({ value: String(index), label: `${index + 1}. ${row.title}` }))} searchable="auto" />
          </div>
          <ol className="hidden max-h-[34rem] overflow-y-auto @4xl/main:block">
            {clauses.map((row, index) => (
              <li key={row.key}>
                <button type="button" aria-current={index === open ? "true" : undefined} onClick={() => (setAt(index), setEditing(false))} className={cn("flex min-h-10.5 w-full items-center gap-3 rounded-xl px-3 text-left text-[0.95rem] tracking-[-0.015em] text-strong", FOCUS, "focus-visible:-outline-offset-2", index === open ? "bg-brand-500/[.09] font-semibold dark:bg-brand-500/25" : "font-medium hover:bg-brand-500/[.045]")}>
                  <span className="w-5 shrink-0 text-sm text-brand-700 tabular-nums dark:text-brand-300">{index + 1}</span>
                  <span className="min-w-0 truncate">{row.title}</span>
                </button>
              </li>
            ))}
          </ol>
          {editable ? (
            <Button variant="secondary" className="mt-1 w-full" onClick={add}>
              <Plus aria-hidden /> Add a part
            </Button>
          ) : null}
        </nav>

        <article className="flex min-w-0 flex-col gap-4 rounded-2xl bg-white p-5 shadow-[0_0_0_1px_rgb(33_26_53/.08),0_14px_22px_-14px_rgb(33_26_53/.24)] @3xl/main:p-7 @4xl/main:min-h-120 dark:bg-[#221e31] dark:shadow-[0_0_0_1px_rgb(255_255_255/.12)]">
          {!clause ? (
            <p className={plainText}>It has no parts yet.</p>
          ) : editing && editable ? (
            <>
              <Field label="Its heading">
                <TextInput value={clause.title} onChange={(event) => edit({ title: event.target.value })} />
              </Field>
              <Field label="Its words" hint="A name in {{double brackets}} is a blank. Selestial fills it in with the answer.">
                <TextArea ref={body} value={clause.body} rows={12} onChange={(event) => edit({ body: event.target.value })} className="min-h-60 leading-relaxed" />
              </Field>
            </>
          ) : (
            <>
              <h2 className="text-2xl leading-tight font-semibold tracking-[-0.04em] text-strong">{clause.title}</h2>
              {clause.body.trim() ? <Words body={clause.body} name={name} /> : <p className={plainText}>No words yet.</p>}
            </>
          )}
          {clause && editing ? <p className={plainText}>Kept as {clause.key}, version {clause.version} of this part.</p> : null}
          {only.map((words) => (
            <p key={words} className={plainText}>
              {words}
            </p>
          ))}
          {clause && editable ? (
            <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
              <Button variant={editing ? "outline" : "secondary"} onClick={() => setEditing((value) => !value)}>
                {editing ? (
                  "See how it reads"
                ) : (
                  <>
                    <PenLine aria-hidden /> Edit
                  </>
                )}
              </Button>
              <Button variant="outline" onClick={() => setPanel("add")}>
                <Plus aria-hidden /> Add a blank
              </Button>
              <RoundPress icon={ChevronUpIcon} label="Move it up" disabled={open === 0} onPress={() => move(-1)} />
              <RoundPress icon={ChevronDown} label="Move it down" disabled={open === clauses.length - 1} onPress={() => move(1)} />
              <RoundPress icon={X} label="Take this part out" onPress={() => (setClauses((current) => current.filter((_, index) => index !== open)), setAt(Math.max(0, open - 1)), setEditing(false))} />
            </div>
          ) : null}
        </article>
      </div>

      {editable && (dirty || savedHere) ? (
        <StickyBar active={dirty} className={cn("flex flex-wrap items-end gap-3 rounded-2xl p-3.5", WHITE, "bg-white/95 dark:bg-[#1d1a2a]/95")}>
          {dirty ? (
            <>
              <label className="grid min-w-0 flex-1 basis-52 gap-1 text-sm">
                <span className="font-medium text-strong">What changed</span>
                <TextInput value={note} onChange={(event) => setNote(event.target.value)} placeholder="Optional" />
              </label>
              <Button variant="primary" loading={busy} onClick={() => void run(async () => { await save({ companyId, templateId, baseVersion: template.currentVersion, clauses: clauses as never, extra: extra as never, title: title.trim() || undefined, note: note || undefined }); onSaved(template.currentVersion + 1); })}>
                Save as version {template.currentVersion + 1}
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => (setClauses(clean(template)), setExtra(template.shown.extra as Extra[]), setTitle(template.title), setEditing(false))}>
                Undo changes
              </Button>
            </>
          ) : null}
          <span role="status" aria-live="polite" className="basis-full text-sm text-muted-foreground">
            {busy ? "Saving…" : error && dirty ? "Not saved. Your changes are still here." : dirty ? "A new version needs a yes before anyone can use it. Agreements already made keep their words." : `Saved as version ${template.currentVersion}.`}
          </span>
        </StickyBar>
      ) : null}

      <Parts
        label="About this template"
        parts={[
          { icon: PenIcon, label: "Your blanks", onPress: () => setPanel("blanks"), count: extra.length || undefined },
          ...(template.canEdit ? [{ icon: CheckCircle2, label: "Used for", onPress: () => setPanel("defaults") }] : []),
          { icon: ScaleIcon, label: "Lawyer", onPress: () => setPanel("lawyer") },
          { icon: Clock, label: "Versions", onPress: () => setPanel("versions") },
        ]}
      />

      <Side open={panel !== null} onClose={() => setPanel(null)} title={TITLE[panel ?? last]}>
        {(panel ?? last) === "add" && clause ? <AddBlank extra={extra} onPick={insert} onMake={() => setPanel("blanks")} /> : null}
        {(panel ?? last) === "blanks" ? <Blanks extra={extra} setExtra={setExtra} editable={editable} title={title} setTitle={setTitle} /> : null}
        {(panel ?? last) === "defaults" ? <Defaults template={template} templateId={templateId} /> : null}
        {(panel ?? last) === "lawyer" ? <Lawyer template={template} templateId={templateId} /> : null}
        {(panel ?? last) === "versions" ? <Versions template={template} templateId={templateId} editable={editable} onDone={() => setPanel(null)} /> : null}
      </Side>
    </div>
  );
}

function AddBlank({ extra, onPick, onMake }: { extra: Extra[]; onPick: (key: string) => void; onMake: () => void }) {
  const own = extra.filter((row) => /^x_\w+$/.test(row.key));
  return (
    <div className="grid gap-4">
      <Field label="What goes there" hint="It lands where your cursor is, or at the end of the part.">
        <SearchableSelect value="" onValueChange={(key) => (key ? onPick(key) : undefined)} options={[...own.map((row) => ({ value: row.key, label: row.label || row.key, description: "Your own" })), ...VARIABLES.map((row) => ({ value: row.key, label: row.label, description: row.ask }))]} placeholder="Search: price, start date, address" />
      </Field>
      <div>
        <Button variant="outline" onClick={onMake}>
          <Plus aria-hidden /> Make a new one
        </Button>
      </div>
    </div>
  );
}

/** Questions of the company's own. Each has a short name, used in the words as {{x_name}}. */
function Blanks({ extra, setExtra, editable, title, setTitle }: { extra: Extra[]; setExtra: React.Dispatch<React.SetStateAction<Extra[]>>; editable: boolean; title: string; setTitle: (title: string) => void }) {
  const edit = (index: number, patch: Partial<Extra>) => setExtra((current) => current.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  /** A new blank's short name follows what it is shown as, until someone types their own. One already in use never moves. */
  const nameOf = (label: string) => `x_${label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 28)}`;
  const rename = (index: number, row: Extra, label: string) => edit(index, { label, ...(row.key === nameOf(row.label) ? { key: nameOf(label) } : {}) });
  return (
    <div className="grid gap-4">
      {editable ? (
        <Field label="The template's name">
          <TextInput value={title} onChange={(event) => setTitle(event.target.value)} />
        </Field>
      ) : null}
      <p className={plainText}>A blank is a question Selestial asks each time. Make one of your own for anything it doesn&apos;t ask yet.</p>
      {extra.length === 0 ? <p className="text-sm font-medium text-strong">None yet.</p> : null}
      {extra.map((row, index) => (
        <div key={index} className="grid gap-3 rounded-2xl border border-border p-4">
          <Field label="The question">
            <TextInput value={row.ask} disabled={!editable} onChange={(event) => edit(index, { ask: event.target.value })} placeholder="Which door do we use?" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Shown as">
              <TextInput value={row.label} disabled={!editable} onChange={(event) => rename(index, row, event.target.value)} placeholder="Door" />
            </Field>
            <Field label="The answer is">
              <Select value={row.type} onValueChange={(next) => edit(index, { type: (next ?? "text") as Extra["type"] })} options={(["text", "longtext", "money", "date", "int", "bool", "list"] as const).map((type) => ({ value: type, label: ANSWER[type] }))} disabled={!editable} />
            </Field>
          </div>
          <Field label="Short name" hint={`Starts with x_. In the words it is {{${row.key || "x_name"}}}.`}>
            <TextInput value={row.key} disabled={!editable} onChange={(event) => edit(index, { key: event.target.value })} />
          </Field>
          {editable ? (
            <button type="button" className="min-h-8 justify-self-start text-sm text-muted-foreground underline-offset-2 hover:underline" onClick={() => setExtra((current) => current.filter((_, at) => at !== index))}>
              Take it out
            </button>
          ) : null}
        </div>
      ))}
      {editable ? (
        <div>
          <Button variant="outline" onClick={() => setExtra((current) => [...current, { key: "x_", label: "", type: "text", group: "scope", ask: "" }])}>
            <Plus aria-hidden /> Make a blank
          </Button>
        </div>
      ) : null}
      {editable ? <p className={plainText}>These are saved with the template, from the bar at the bottom of the page.</p> : null}
    </div>
  );
}

function Defaults({ template, templateId }: { template: Template; templateId: string }) {
  const { companyId } = useCompany();
  const save = useMutation(api.agreementTemplates.defaults);
  const { busy, error, run } = useRun();
  const [text, setText] = useState(template.defaultFor.join(", "));
  const [saved, setSaved] = useState(false);
  const approved = template.status === "approved";
  return (
    <div className="grid gap-4">
      <Field label="Services or kinds of work" hint="Separate them with commas.">
        <TextInput value={text} disabled={!approved} onChange={(event) => (setSaved(false), setText(event.target.value))} placeholder="Every two weeks, Deep clean" />
      </Field>
      <FormError message={error} />
      {approved ? (
        <div className="flex items-center gap-3">
          <Button variant="primary" loading={busy} disabled={text === template.defaultFor.join(", ")} onClick={() => void run(async () => { await save({ companyId, templateId, defaultFor: text.split(",").map((part) => part.trim()).filter(Boolean) }); setSaved(true); })}>
            Save
          </Button>
          <span role="status" className="text-sm text-muted-foreground">{saved ? "Saved." : ""}</span>
        </div>
      ) : (
        <Notice>Only an approved template can be used by default. Approve this version first.</Notice>
      )}
    </div>
  );
}

function Lawyer({ template, templateId }: { template: Template; templateId: string }) {
  const { companyId } = useCompany();
  const record = useMutation(api.agreementTemplates.review);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState({ reviewer: "", reviewedOn: "", note: "" });
  return (
    <div className="grid gap-4">
      {template.review ? <Line icon={ScaleIcon} title={`Reviewed by ${template.review.reviewer}`} detail={`Version ${template.currentVersion}, ${isoDay(template.review.reviewedOn)}`} /> : <p className="text-sm font-medium text-strong">No recorded legal review of version {template.currentVersion}.</p>}
      {template.staleReview ? (
        <p className={plainText}>
          The last recorded review, by {template.staleReview.reviewer} on {isoDay(template.staleReview.reviewedOn)}, was of version {template.staleReview.version}, an earlier version.
        </p>
      ) : null}
      {template.canEdit ? (
        <form
          className="grid gap-4 border-t border-border pt-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await record({ companyId, templateId, version: template.currentVersion, reviewer: form.reviewer, reviewedOn: form.reviewedOn, note: form.note || undefined });
              setForm({ reviewer: "", reviewedOn: "", note: "" });
            });
          }}
        >
          <p className={plainText}>Record a review only if a lawyer or specialist actually reviewed version {template.currentVersion}. Selestial never records this itself.</p>
          <Field label="Who reviewed it">
            <TextInput value={form.reviewer} onChange={(event) => setForm({ ...form, reviewer: event.target.value })} required />
          </Field>
          <Field label="When">
            <TextInput type="date" value={form.reviewedOn} onChange={(event) => setForm({ ...form, reviewedOn: event.target.value })} required />
          </Field>
          <Field label="A note" hint="Optional.">
            <TextInput value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} />
          </Field>
          <FormError message={error} />
          <div>
            <Button type="submit" variant="primary" loading={busy}>
              Record the review
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

function Versions({ template, templateId, editable, onDone }: { template: Template; templateId: string; editable: boolean; onDone: () => void }) {
  const { companyId, timezone } = useCompany();
  const archive = useMutation(api.agreementTemplates.archive);
  const { busy, error, run } = useRun();
  return (
    <div className="grid gap-5">
      <ul className="divide-y divide-border">
        {template.versions.map((row) => (
          <li key={row.version} className="py-3 text-sm">
            <span className="block font-semibold text-strong">
              Version {row.version}
              {row.version === template.approvedVersion ? <span className="font-medium text-brand-700 dark:text-brand-300">, approved</span> : null}
            </span>
            <span className="block text-muted-foreground">
              {row.note ?? "No note"}. {when(row.createdAt, timezone)}
            </span>
          </li>
        ))}
      </ul>
      <FormError message={error} />
      {editable ? (
        <div className="grid justify-items-start gap-2 border-t border-border pt-4">
          <Button variant="outline" loading={busy} onClick={() => void run(async () => { await archive({ companyId, templateId, archived: true }); onDone(); })}>
            <ArchiveIcon aria-hidden /> Put this template away
          </Button>
          <p className={plainText}>Kept, not deleted. Agreements made from it don&apos;t change.</p>
        </div>
      ) : null}
    </div>
  );
}
