"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { AccessBadge, Notice, Section, StateBadge, ToneBadge } from "@/components/app/knowledge/shared";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/fields/confirm";
import { ChoiceChips, MultiSelect, Select, SwitchRow } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { dayToTime, KNOWLEDGE_ROOT, sourcePath, timeToDay, when } from "@/lib/app/knowledge";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type Entry = NonNullable<ReturnType<typeof useEntry>>;
const useEntry = (entryId: string) => {
  const { companyId } = useCompany();
  return useQuery(api.knowledgeBase.entry, { companyId, entryId });
};

const HOLD_WORDS: Record<string, string> = {
  source_deleted: "Its file was deleted from Google Drive.",
  source_access_lost: "Selestial lost access to its file.",
  source_disconnected: "Google Drive was disconnected.",
  source_removed: "Its source was removed from Company knowledge.",
};

/** One entry: what agents use now, the draft being worked on, who may use it, and where it came from. */
export function KnowledgeEntry({ entryId }: { entryId: string }) {
  const entry = useEntry(entryId);
  const { timezone } = useCompany();
  if (entry === undefined) return <Skeleton className="h-96 rounded-2xl" />;
  return (
    <div className="grid gap-5">
      <div className="grid gap-1.5">
        <Link href={KNOWLEDGE_ROOT} className="text-sm font-medium text-brand-600 hover:underline">
          ← All knowledge
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-heading text-xl tracking-tight text-strong">{entry.title}</h2>
          <StateBadge state={entry.state} />
          <AccessBadge access={entry.access} label={entry.accessLabel} />
        </div>
        <p className="text-sm text-muted-foreground">
          {entry.collection} · {entry.kindLabel} · {entry.scope.length ? `Applies to ${entry.scope.join(", ")}` : "Applies to the whole company"} · Updated {when(entry.updatedAt, timezone)}
        </p>
      </div>
      {entry.hold ? <HoldNotice entry={entry} /> : null}
      {entry.reviews.some((r) => r.kind === "conflict" || r.kind === "duplicate") ? (
        <Notice tone="warning">
          This entry may overlap or disagree with another. <Link href={`${KNOWLEDGE_ROOT}/review`} className="font-medium underline">See it in Needs review</Link>.
        </Notice>
      ) : null}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid content-start gap-5">
          <Words entry={entry} />
        </div>
        <div className="grid content-start gap-4">
          <Settings key={`${entry.updatedAt}`} entry={entry} />
          {entry.source ? <SourceBox entry={entry} /> : null}
          <Versions entry={entry} />
          <Section title="Used by agents">
            {entry.usage.count ? (
              <p className="text-muted-foreground">
                Cited {entry.usage.count} time{entry.usage.count === 1 ? "" : "s"} recently by {entry.usage.readers.join(", ")}. Last on {when(entry.usage.lastAt, timezone)}.
              </p>
            ) : (
              <p className="text-muted-foreground">Not cited yet. Only approved words are ever used.</p>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}

function HoldNotice({ entry }: { entry: Entry }) {
  const { companyId } = useCompany();
  const keep = useMutation(api.knowledgeBase.keep);
  const archive = useMutation(api.knowledgeBase.archive);
  const { busy, error, run } = useRun();
  return (
    <div className="grid gap-2 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm">
      <p className="font-semibold text-strong">Paused. Agents stopped using this entry.</p>
      <p className="text-strong">
        {HOLD_WORDS[entry.hold!.reason] ?? "Its source is no longer available."} Keep it as Selestial&apos;s own copy (it will no longer follow its source), or archive it.
      </p>
      {entry.can.approve ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => run(() => keep({ companyId, entryId: entry.id }))}>
            Keep as written
          </Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(() => archive({ companyId, entryId: entry.id }))}>
            Archive
          </Button>
        </div>
      ) : (
        <p className="text-muted-foreground">An Owner or Manager decides what happens to it.</p>
      )}
      <FormError message={error} />
    </div>
  );
}

/** The live words and the working draft. An approved entry keeps serving its live version while a change waits. */
function Words({ entry }: { entry: Entry }) {
  const [editing, setEditing] = useState(false);
  const { timezone } = useCompany();
  const working = entry.working;
  const archived = entry.state.key === "archived";
  return (
    <>
      {working || editing ? (
        <Editor key={working ? `${working.version}:${working.revision}` : "new"} entry={entry} onDone={() => setEditing(false)} />
      ) : null}
      {entry.live ? (
        <section className="rounded-2xl border border-border bg-card">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
            <div>
              <h3 className="font-heading text-base tracking-tight text-strong">{working ? "In use now" : "Approved words"}</h3>
              <p className="text-xs text-muted-foreground">
                Version {entry.live.version}
                {entry.live.decidedBy ? `, approved by ${entry.live.decidedBy}` : ""} on {when(entry.live.decidedAt, timezone)}
              </p>
            </div>
            {!working && !editing && !archived && entry.can.edit ? (
              <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
                Edit
              </Button>
            ) : null}
          </header>
          <div className="grid gap-2 px-4 py-4 sm:px-5">
            {entry.live.summary ? <p className="text-sm font-medium text-strong">{entry.live.summary}</p> : null}
            <Body text={entry.live.body} />
          </div>
        </section>
      ) : null}
      {archived ? <Restore entry={entry} /> : null}
    </>
  );
}

function Body({ text }: { text: string }) {
  return <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-strong">{text}</div>;
}

function Editor({ entry, onDone }: { entry: Entry; onDone: () => void }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const working = entry.working;
  const start = working ?? entry.live;
  const [title, setTitle] = useState(start?.title ?? entry.title);
  const [summary, setSummary] = useState(start?.summary ?? "");
  const [body, setBody] = useState(start?.body ?? "");
  const [note, setNote] = useState("");
  const save = useMutation(api.knowledgeBase.save);
  const submit = useMutation(api.knowledgeBase.submit);
  const approve = useMutation(api.knowledgeBase.approve);
  const reject = useMutation(api.knowledgeBase.reject);
  const archive = useMutation(api.knowledgeBase.archive);
  const { busy, error, run } = useRun();
  const confirm = useConfirm();
  const changed = !start || title !== start.title || summary !== start.summary || body !== start.body;
  const fillIn = /\[FILL IN/i.test(`${title} ${summary} ${body}`);

  /** Saves this person's edits first; returns the revision they are now looking at. */
  const persist = async (): Promise<number | undefined> => {
    if (!changed) return working?.revision;
    return (await save({ companyId, entryId: entry.id, title, summary, body, expected: working?.revision })).revision;
  };

  return (
    <section className="rounded-2xl border border-brand-500/30 bg-card">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
        <div>
          <h3 className="font-heading text-base tracking-tight text-strong">{working ? (working.state === "in_review" ? `Version ${working.version}, waiting for approval` : `Draft, version ${working.version}`) : "New version"}</h3>
          <p className="text-xs text-muted-foreground">{working ? `Written by ${working.author}. ` : ""}Agents don&apos;t use these words until they are approved.</p>
        </div>
        {working?.state === "in_review" ? <ToneBadge tone="warning">In review</ToneBadge> : null}
      </header>
      <div className="grid gap-4 px-4 py-4 sm:px-5">
        {entry.template ? <Notice tone="warning">An industry starting point, not your policy. Replace every [FILL IN] with your own details, and check guarantees, pay, legal and safety wording before approving.</Notice> : null}
        {working?.notes && (working.notes.missing.length || working.notes.conflicts.length) ? (
          <div className="grid gap-1 rounded-xl border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-sm text-strong">
            <p className="font-medium">Selestial noticed</p>
            <ul className="list-disc pl-5">
              {working.notes.missing.map((m) => (
                <li key={`m${m}`}>Missing: {m}</li>
              ))}
              {working.notes.conflicts.map((c) => (
                <li key={`c${c}`}>{c}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {working?.provenance?.quote ? (
          <blockquote className="border-l-2 border-brand-500/40 pl-3 text-sm text-muted-foreground">&ldquo;{working.provenance.quote}&rdquo;</blockquote>
        ) : null}
        {working?.note ? <Notice>Sent back: {working.note}</Notice> : null}
        <Field label="Title" required>
          <TextInput value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} />
        </Field>
        <Field label="Summary" hint="One or two sentences. Leave it empty and Selestial uses the first lines.">
          <TextArea value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={600} rows={2} />
        </Field>
        <Field label="What Selestial should know" required hint="Write it as you would explain it to a new manager. Use headings (## Heading) and lists for long procedures.">
          <TextArea value={body} onChange={(e) => setBody(e.target.value)} rows={14} className="font-mono text-[13px]" />
        </Field>
        {fillIn ? <Notice tone="warning">There are still [FILL IN] blanks. It can&apos;t be approved until they are replaced.</Notice> : null}
        {entry.can.approve && working ? (
          <Field label="Note for the record" hint="Optional. Kept with your decision.">
            <TextInput value={note} onChange={(e) => setNote(e.target.value)} maxLength={600} />
          </Field>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" disabled={busy || !changed} onClick={() => run(async () => { await persist(); if (!working) onDone(); })}>
            Save draft
          </Button>
          {working && working.state === "draft" && !entry.can.approve ? (
            <Button size="sm" disabled={busy} onClick={() => run(async () => { await persist(); await submit({ companyId, entryId: entry.id }); })}>
              Send for approval
            </Button>
          ) : null}
          {entry.can.approve && working ? (
            <>
              <Button size="sm" disabled={busy || fillIn} onClick={() => run(async () => { const revision = await persist(); await approve({ companyId, entryId: entry.id, version: working.version, revision, note: note || undefined }); })}>
                Approve version {working.version}
              </Button>
              {working.state === "in_review" ? (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => reject({ companyId, entryId: entry.id, version: working.version, revision: working.revision, note: note || undefined }))}>
                  Send back
                </Button>
              ) : null}
            </>
          ) : null}
          {!working ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={onDone}>
              Cancel
            </Button>
          ) : null}
          {!entry.live && entry.can.edit ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={async () => {
                if (await confirm.ask({ title: "Discard this draft?", body: "It moves to Archived. Nothing an agent uses changes.", confirmLabel: "Discard draft", cancelLabel: "Keep editing", tone: "danger", action: () => archive({ companyId, entryId: entry.id }) })) router.push(KNOWLEDGE_ROOT);
              }}
            >
              Discard
            </Button>
          ) : null}
        </div>
        <FormError message={error} />
      </div>
      {confirm.element}
    </section>
  );
}

function Restore({ entry }: { entry: Entry }) {
  const { companyId } = useCompany();
  const restore = useMutation(api.knowledgeBase.restore);
  const { busy, error, run } = useRun();
  return (
    <div className="grid gap-2 rounded-2xl border border-border bg-card px-4 py-3 text-sm">
      <p className="text-strong">Archived. Agents don&apos;t use it and search doesn&apos;t find its words.</p>
      {entry.can.approve ? (
        <Button size="sm" variant="secondary" className="justify-self-start" disabled={busy} onClick={() => run(() => restore({ companyId, entryId: entry.id }))}>
          Restore
        </Button>
      ) : null}
      <FormError message={error} />
    </div>
  );
}

/** Collection, kind, who may read it, which agents use it, whether it may be said to clients, where it applies, and dates. */
function Settings({ entry }: { entry: Entry }) {
  const { companyId } = useCompany();
  const frame = useQuery(api.knowledgeBase.workspace, { companyId });
  const [search, setSearch] = useState("");
  const choices = useQuery(api.knowledgeBase.scopeChoices, { companyId, search: search || undefined });
  const update = useMutation(api.knowledgeBase.settings);
  const archive = useMutation(api.knowledgeBase.archive);
  const confirm = useConfirm();
  const { busy, error, run } = useRun();
  const [from, setFrom] = useState(timeToDay(entry.effectiveFrom));
  const [until, setUntil] = useState(timeToDay(entry.effectiveUntil));
  const mayOrganize = entry.can.settings || entry.can.edit;
  const governing = entry.can.settings;
  const set = (patch: Omit<Parameters<typeof update>[0], "companyId" | "entryId">) => run(() => update({ companyId, entryId: entry.id, ...patch }));
  const scope = entry.appliesTo;
  const clientOptions = (choices?.customers ?? []).map((c) => ({ value: c.id as string, label: c.label }));

  return (
    <Section title="Who uses it">
      {frame ? (
        <>
          <Field label="Collection">
            <Select value={entry.collectionId} disabled={!mayOrganize || busy} options={frame.collections.map((c) => ({ value: c.id as string, label: c.name }))} onValueChange={(value) => value && set({ collectionId: value })} />
          </Field>
          <Field label="Kind">
            <Select value={entry.kind} disabled={!mayOrganize || busy} options={frame.kinds.map((k) => ({ value: k.id, label: k.label }))} onValueChange={(value) => value && set({ kind: value })} />
          </Field>
          <Field label="Who may read it">
            <Select value={entry.access} disabled={!governing || busy} options={frame.accessLevels.map((a) => ({ value: a.id, label: a.label }))} onValueChange={(value) => value && set({ access: value })} />
          </Field>
          <div className="grid gap-1.5">
            <span id={`agents-${entry.id}`} className="text-sm font-medium text-strong">
              Used by
            </span>
            <ChoiceChips aria-labelledby={`agents-${entry.id}`} density="compact" disabled={!governing || busy} value={entry.agents as (typeof frame.readers)[number]["id"][]} options={frame.readers.map((r) => ({ value: r.id, label: r.label }))} onValueChange={(value) => set({ agents: value })} />
          </div>
          <SwitchRow
            density="compact"
            title="Agents may tell clients and applicants"
            description="Off: agents follow it in their own work but never quote it to people outside the company."
            checked={entry.external}
            disabled={!governing || busy || entry.access !== "everyone"}
            onChange={(external) => set({ external })}
          />
          <Field label="Services">
            <MultiSelect noun="services" disabled={!mayOrganize || busy} value={(scope.serviceIds ?? []) as string[]} options={(choices?.services ?? []).map((s) => ({ value: s.id as string, label: s.label }))} onValueChange={(ids) => set({ appliesTo: { ...scope, serviceIds: ids as Id<"services">[] } })} placeholder="All services" />
          </Field>
          {choices?.areas.length ? (
            <Field label="Service areas">
              <MultiSelect noun="areas" disabled={!mayOrganize || busy} value={scope.areas ?? []} options={choices.areas.map((a) => ({ value: a, label: a }))} onValueChange={(areas) => set({ appliesTo: { ...scope, areas } })} placeholder="Every area" />
            </Field>
          ) : null}
          <Field label="Clients" hint="For a client's own exception. Type a name to find them.">
            <MultiSelect
              noun="clients"
              disabled={!mayOrganize || busy}
              value={(scope.customerIds ?? []) as string[]}
              options={clientOptions}
              known={entry.chosen}
              onSearchChange={setSearch}
              onValueChange={(ids) => set({ appliesTo: { ...scope, customerIds: ids as Id<"customers">[] } })}
              placeholder="Every client"
            />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Starts">
              <TextInput type="date" value={from} disabled={!mayOrganize || busy} onChange={(e) => setFrom(e.target.value)} onBlur={() => from !== timeToDay(entry.effectiveFrom) && set({ effectiveFrom: from ? dayToTime(from) : null })} />
            </Field>
            <Field label="Ends">
              <TextInput type="date" value={until} disabled={!mayOrganize || busy} onChange={(e) => setUntil(e.target.value)} onBlur={() => until !== timeToDay(entry.effectiveUntil) && set({ effectiveUntil: until ? dayToTime(until) : null })} />
            </Field>
          </div>
          <Field label="Check it every">
            <Select
              value={entry.reviewEveryDays ? String(entry.reviewEveryDays) : ""}
              disabled={!mayOrganize || busy}
              emptyLabel="Never"
              placeholder="Never"
              options={[
                { value: "90", label: "3 months" },
                { value: "180", label: "6 months" },
                { value: "365", label: "Year" },
              ]}
              onValueChange={(value) => set({ reviewEveryDays: value ? Number(value) : null })}
            />
          </Field>
          {!governing ? <p className="text-xs text-muted-foreground">Owners and Managers decide who may read it and which agents use it.</p> : null}
          {entry.can.archive && entry.state.key !== "archived" ? (
            <Button
              size="sm"
              variant="ghost"
              className="justify-self-start"
              disabled={busy}
              onClick={() => confirm.ask({ title: "Archive this entry?", body: "Agents stop using it at once and its words leave search. You can restore it later.", confirmLabel: "Archive entry", tone: "danger", action: () => archive({ companyId, entryId: entry.id }) })}
            >
              Archive entry
            </Button>
          ) : null}
          <FormError message={error} />
          {confirm.element}
        </>
      ) : (
        <Skeleton className="h-40" />
      )}
    </Section>
  );
}

function SourceBox({ entry }: { entry: Entry }) {
  const { timezone, role } = useCompany();
  const source = entry.source!;
  const manager = role === "owner" || role === "manager";
  return (
    <Section title="Source">
      <p className="text-strong">
        {manager ? (
          <Link href={sourcePath(source.id)} className="font-medium text-brand-600 hover:underline">
            {source.label}
          </Link>
        ) : (
          source.label
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        {entry.detached ? "Kept as Selestial's own copy; it no longer follows the source." : source.syncedAt ? `Read ${when(source.syncedAt, timezone)}.` : null}
      </p>
      {source.link && manager ? (
        <a href={source.link} target="_blank" rel="noreferrer noopener" className="text-xs font-medium text-brand-600 hover:underline">
          Open the original
        </a>
      ) : null}
    </Section>
  );
}

function Versions({ entry }: { entry: Entry }) {
  const { timezone } = useCompany();
  const [open, setOpen] = useState<number | null>(null);
  return (
    <Section title="Versions">
      <ol className="grid gap-1.5">
        {entry.versions.map((v) => (
          <li key={v.version}>
            <button type="button" onClick={() => setOpen(open === v.version ? null : v.version)} className="flex w-full items-center justify-between gap-2 rounded-lg px-1 py-1 text-left hover:bg-muted/60">
              <span className="text-strong">
                Version {v.version} <span className="text-muted-foreground">· {v.author}</span>
              </span>
              <span className="text-xs text-muted-foreground">{v.state === "approved" ? "In use" : v.state === "superseded" ? `Replaced ${when(v.decidedAt ?? v.createdAt, timezone)}` : v.state === "rejected" ? "Sent back" : v.state === "in_review" ? "In review" : "Draft"}</span>
            </button>
            {open === v.version ? <VersionWords entryId={entry.id} version={v.version} /> : null}
          </li>
        ))}
      </ol>
    </Section>
  );
}

function VersionWords({ entryId, version }: { entryId: string; version: number }) {
  const { companyId } = useCompany();
  const row = useQuery(api.knowledgeBase.version, { companyId, entryId, version });
  if (!row) return <Skeleton className="h-16" />;
  return (
    <div className="mt-1 max-h-64 overflow-auto rounded-lg border border-border bg-muted/40 px-3 py-2">
      <p className="text-xs font-semibold text-strong">{row.title}</p>
      <Body text={row.body} />
    </div>
  );
}
