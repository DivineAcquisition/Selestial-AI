"use client";

/**
 * The parts of an agreement that open at its side: every answer, what came from the company's own records, what is worth a second
 * look, who signs, and what it is linked to. They were tabs of their own.
 */
import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";

import { Notice } from "@/components/app/agreements/shared";
import { QuestionField, shown, type Q } from "@/components/app/agreements/question";
import type { Detail } from "@/components/app/agreements/types";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { useUnsavedWarning } from "@/components/app/settings/save-bar";
import { Check, ChevronDown } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { EmailInput } from "@/components/ui/fields";
import { Checkbox, cleanerOption, customerOption, propertyOption, SearchableSelect, Select } from "@/components/ui/selection";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type Section = { group: string; label: string; answered: number; total: number; questions: Q[] };
const refuse = (message: string) => Object.assign(new Error(message), { data: { message } });

/**
 * Answers being typed. They live on the page, not in the panel, so closing the panel keeps them and leaving the page warns.
 * A change that would rewrite words someone edited by hand is held until a person says to.
 */
export function useAnswers(detail: Detail, editable: boolean) {
  const { companyId } = useCompany();
  const answer = useMutation(api.companyAgreements.answer);
  const { busy, error, run } = useRun();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [held, setHeld] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [seenVersion, setSeenVersion] = useState(detail.currentVersion);
  if (seenVersion !== detail.currentVersion) {
    setSeenVersion(detail.currentVersion);
    setDrafts({});
    setHeld(null);
  }
  const questions = (detail.sections as Section[]).flatMap((section) => section.questions);
  const changed = Object.entries(drafts).filter(([key, value]) => {
    const q = questions.find((row) => row.key === key);
    return q && value !== shown(q);
  });
  const leave = useUnsavedWarning(editable && changed.length > 0, undefined, "the agreement's answers");
  const save = (only?: string, regenerate = false) =>
    run(async () => {
      const rows = only ? changed.filter(([key]) => key === only) : changed;
      if (!rows.length) return;
      const answers = Object.fromEntries(rows.filter(([, value]) => value.trim() !== ""));
      const clear = rows.filter(([, value]) => !value.trim()).map(([key]) => key);
      const result = await answer({ companyId, agreementId: detail.id as Id<"agreements">, baseVersion: detail.currentVersion, answers, clear, regenerate });
      if (!result.ok) {
        if (result.reason === "edited") return setHeld(result.message);
        throw refuse(result.message);
      }
      setHeld(null);
      setSaved(result.reopened ? "Saved. It has to be approved again, because the words changed." : "Saved.");
    });
  return { drafts, set: (key: string, value: string) => (setSaved(null), setDrafts((current) => ({ ...current, [key]: value }))), changed, busy, error, held, saved, save, leave };
}
export type Answers = ReturnType<typeof useAnswers>;

/** Someone edited these words by hand, so a change that would rewrite them waits for a yes. */
export function Held({ answers, only }: { answers: Answers; only?: string }) {
  if (!answers.held) return null;
  return (
    <Notice tone="warning">
      {answers.held}{" "}
      <button type="button" className="font-medium underline" onClick={() => void answers.save(only, true)}>
        Rewrite those parts
      </button>
    </Notice>
  );
}

/** Every answer, by topic. A topic opens to its questions; the one asked for opens by itself. */
export function AllAnswers({ detail, editable, answers, focus }: { detail: Detail; editable: boolean; answers: Answers; focus: string | null }) {
  const { companyId } = useCompany();
  const skip = useMutation(api.companyAgreements.skipTerm);
  const { error, run } = useRun();
  const sections = detail.sections as Section[];
  const [open, setOpen] = useState<string | null>(() => sections.find((section) => section.questions.some((q) => q.key === focus))?.group ?? sections.find((section) => section.answered < section.total)?.group ?? null);
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    const timer = window.setTimeout(() => {
      target.current?.scrollIntoView({ block: "center" });
      target.current?.querySelector<HTMLElement>("input,textarea,button[role=combobox],[tabindex='0']")?.focus({ preventScroll: true });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [focus]);
  if (sections.length === 0) return <Notice>This one was uploaded, so its own words are all there is. There are no answers behind it.</Notice>;
  return (
    <div className="grid gap-2">
      {sections.map((section) => {
        const on = open === section.group;
        const full = section.answered === section.total;
        return (
          <section key={section.group} className="rounded-2xl border border-border">
            <h3>
              <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : section.group)} className="flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 text-left focus-visible:outline-2 focus-visible:outline-brand-500">
                <span className="min-w-0 flex-1 text-[0.95rem] font-semibold tracking-[-0.015em] text-strong">{section.label}</span>
                <span className="flex items-center gap-1 text-sm text-muted-foreground">
                  {full ? <Check className="size-3.5 text-brand-300" aria-hidden /> : null}
                  {section.answered} of {section.total}
                </span>
                <ChevronDown aria-hidden className={cn("size-4 text-muted-foreground transition-transform motion-reduce:transition-none", on && "rotate-180")} />
              </button>
            </h3>
            {on ? (
              <div className="grid gap-4 border-t border-border px-4 py-4">
                {section.questions.map((q) => (
                  <div key={q.key} ref={q.key === focus ? target : undefined}>
                    <QuestionField q={q} draft={answers.drafts[q.key] ?? shown(q)} disabled={!editable} onChange={(value) => answers.set(q.key, value)} />
                    {editable ? (
                      <button type="button" className="mt-1 min-h-8 text-sm text-muted-foreground underline-offset-2 hover:underline" onClick={() => void run(() => skip({ companyId, agreementId: detail.id as Id<"agreements">, key: q.key, skipped: !q.skipped }))}>
                        {q.skipped ? "Left open on purpose. Undo" : "Decide later"}
                      </button>
                    ) : q.skipped ? (
                      <span className="mt-1 block text-sm text-muted-foreground">Left open on purpose</span>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
          </section>
        );
      })}
      <Assumed detail={detail} editable={editable} />
      <FormError message={error} />
      {editable && (answers.changed.length || answers.saved || answers.error || answers.held) ? (
        <div className="sticky -bottom-4 -mx-1 mt-2 grid gap-2 border-t border-border bg-background px-1 pt-3 pb-5">
          <FormError message={answers.error} />
          <Held answers={answers} />
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" loading={answers.busy} disabled={answers.changed.length === 0} onClick={() => void answers.save()}>
              {answers.changed.length ? `Save ${answers.changed.length} change${answers.changed.length === 1 ? "" : "s"}` : "Save"}
            </Button>
            <span role="status" aria-live="polite" className="text-sm text-muted-foreground">
              {answers.busy ? "Saving…" : answers.error && answers.changed.length ? "Not saved. Your changes are still here." : answers.changed.length ? "Not saved yet." : (answers.saved ?? "")}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Something Selestial relied on that a person said was so, with their name behind it. */
function Assumed({ detail, editable }: { detail: Detail; editable: boolean }) {
  const { companyId } = useCompany();
  const assume = useMutation(api.companyAgreements.assume);
  const { busy, error, run } = useRun();
  const [text, setText] = useState("");
  if (!editable && detail.assumptions.length === 0) return null;
  return (
    <details className="group rounded-2xl border border-border">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 text-[0.95rem] font-semibold tracking-[-0.015em] text-strong">
        <span className="flex-1">Taken as true</span>
        <span className="text-sm font-normal text-muted-foreground">{detail.assumptions.length || "none"}</span>
        <ChevronDown aria-hidden className="size-4 text-muted-foreground group-open:rotate-180" />
      </summary>
      <div className="grid gap-3 border-t border-border px-4 py-4 text-sm">
        {detail.assumptions.length ? (
          <ul className="grid gap-1.5 text-strong">
            {detail.assumptions.map((row, index) => (
              <li key={index}>{row.text}</li>
            ))}
          </ul>
        ) : null}
        {editable ? (
          <form
            className="grid gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (text.trim()) void run(async () => { await assume({ companyId, agreementId: detail.id as Id<"agreements">, text }); setText(""); });
            }}
          >
            <Field label="Something you're telling Selestial is so" hint="Kept with your name and the time.">
              <TextInput value={text} onChange={(event) => setText(event.target.value)} placeholder="All rooms are a standard height" />
            </Field>
            <FormError message={error} />
            <div>
              <Button type="submit" size="sm" variant="outline" loading={busy} disabled={!text.trim()}>
                Confirm it
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    </details>
  );
}

/** What was filled in from the company's records, and where from. Never asked again; corrected here. */
export function FromRecords({ detail, editable }: { detail: Detail; editable: boolean }) {
  const { companyId } = useCompany();
  const answer = useMutation(api.companyAgreements.answer);
  const { busy, error, run } = useRun();
  const [editing, setEditing] = useState<string | null>(null);
  const [value, setValue] = useState("");
  const defs = new Map((detail.sections as Section[]).flatMap((section) => section.questions).map((q) => [q.key, q]));
  return (
    <ul className="divide-y divide-border">
      {Object.keys(detail.sources).map((key) => {
        const q = defs.get(key);
        if (!q) return null;
        return (
          <li key={key} className="py-3 text-sm">
            <div className="flex items-start justify-between gap-3">
              <span className="min-w-0">
                <span className="block font-medium break-words text-strong">{shown(q) || "—"}</span>
                <span className="block text-muted-foreground">
                  {q.label}
                  {detail.sources[key] === q.label ? "" : `. ${detail.sources[key]}`}
                </span>
              </span>
              {editable && editing !== key ? (
                <Button size="sm" variant="outline" onClick={() => (setEditing(key), setValue(shown(q)))}>
                  Correct
                </Button>
              ) : null}
            </div>
            {editing === key ? (
              <div className="mt-3 grid gap-2">
                <QuestionField q={{ ...q, source: null }} draft={value} onChange={setValue} />
                <FormError message={error} />
                <div className="flex gap-2">
                  <Button size="sm" variant="primary" loading={busy} onClick={() => void run(async () => { const result = await answer({ companyId, agreementId: detail.id as Id<"agreements">, baseVersion: detail.currentVersion, answers: { [key]: value }, regenerate: true }); if (!result.ok) throw refuse(result.message); setEditing(null); })}>
                    Save
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Points a person should look at twice, and why. General knowledge, never legal advice: the notice always shows whole. */
export function SecondLook({ detail }: { detail: Detail }) {
  return (
    <div className="grid gap-3">
      <ul className="grid gap-2">
        {detail.reviewNotes.map((note) => (
          <li key={note.topic}>
            <details className="group rounded-2xl border border-border px-4 text-sm">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 font-semibold text-strong">
                {note.title}
                <span className="flex items-center gap-2">
                  {note.severity === "specialist" ? <span className="font-medium text-brand-700 dark:text-brand-300">Needs a specialist</span> : null}
                  <ChevronDown aria-hidden className="size-4 text-muted-foreground group-open:rotate-180" />
                </span>
              </summary>
              <p className="pb-2 leading-relaxed text-muted-foreground">{note.why}</p>
              <p className="pb-3.5 font-medium text-strong">{note.ask}</p>
            </details>
          </li>
        ))}
      </ul>
      <p className="text-sm leading-relaxed text-muted-foreground">{detail.legalNotice}</p>
    </div>
  );
}

const ROLE: Record<string, string> = { company: "Your company", worker: "Worker", customer: "Client" };
const KINDS = [
  { id: "customers", label: "Client" },
  { id: "properties", label: "Place" },
  { id: "cleaners", label: "Worker" },
] as const;

/** Who it is between, who signs and in what order, and the records it shows on. */
export function WhoSigns({ detail, editable }: { detail: Detail; editable: boolean }) {
  const { companyId } = useCompany();
  const setParties = useMutation(api.companyAgreements.setParties);
  const { busy, error, run } = useRun();
  const [parties, setLocal] = useState(detail.parties);
  const [saved, setSaved] = useState(false);
  const partiesKey = JSON.stringify(detail.parties);
  const [seenParties, setSeenParties] = useState(partiesKey);
  if (seenParties !== partiesKey) {
    setSeenParties(partiesKey);
    setLocal(detail.parties);
  }
  const dirty = JSON.stringify(parties) !== partiesKey;
  const edit = (index: number, patch: Partial<(typeof parties)[number]>) => (setSaved(false), setLocal((current) => current.map((party, at) => (at === index ? { ...party, ...patch } : party))));
  return (
    <div className="grid gap-6">
      <section className="grid gap-3" aria-label="Who signs">
        <ul className="grid gap-3">
          {parties.map((party, index) => (
            <li key={index} className="grid gap-3 rounded-2xl border border-border p-4">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-semibold text-strong capitalize">{ROLE[party.role] ?? party.role}</span>
                <label className="flex min-h-9 items-center gap-2 text-sm text-strong">
                  <Checkbox checked={party.signer} disabled={!editable} onCheckedChange={(checked) => edit(index, { signer: checked })} /> Signs
                </label>
              </div>
              <Field label="Name">
                <TextInput value={party.name} disabled={!editable} onChange={(event) => edit(index, { name: event.target.value })} />
              </Field>
              <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-3">
                <Field label="Email">
                  <EmailInput value={party.email ?? ""} disabled={!editable} onChange={(text) => edit(index, { email: text })} />
                </Field>
                <Field label="Order">
                  <TextInput inputMode="numeric" value={String(party.order ?? index + 1)} disabled={!editable} onChange={(event) => edit(index, { order: Number(event.target.value) || undefined })} />
                </Field>
              </div>
              {editable ? (
                <button type="button" className="min-h-8 justify-self-start text-sm text-muted-foreground underline-offset-2 hover:underline" onClick={() => (setSaved(false), setLocal((current) => current.filter((_, at) => at !== index)))}>
                  Take them off
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">Everyone marked &ldquo;Signs&rdquo; has to sign before it counts as signed. Their email is only used to send it to them. The order counts only where a signing service keeps one: Selestial&apos;s own sends to everyone at once.</p>
        {editable ? (
          <div className="grid gap-2">
            <FormError message={error} />
            {detail.workflow === "approved" && dirty ? <Notice>Changing who signs means it has to be approved again.</Notice> : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" loading={busy} disabled={!dirty} onClick={() => void run(async () => { await setParties({ companyId, agreementId: detail.id as Id<"agreements">, parties: parties as never }); setSaved(true); })}>
                Save
              </Button>
              <Button variant="outline" onClick={() => (setSaved(false), setLocal((current) => [...current, { role: "other", name: "", signer: false }]))}>
                Add someone
              </Button>
              <span role="status" className="text-sm text-muted-foreground">{saved && !dirty ? "Saved." : ""}</span>
            </div>
          </div>
        ) : null}
      </section>
      <Linked detail={detail} editable={editable} />
    </div>
  );
}

function Linked({ detail, editable }: { detail: Detail; editable: boolean }) {
  const { companyId } = useCompany();
  const link = useMutation(api.companyAgreements.linkRecord);
  const unlink = useMutation(api.companyAgreements.unlinkRecord);
  const { busy, error, run } = useRun();
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<(typeof KINDS)[number]["id"]>("customers");
  const [customerId, setCustomerId] = useState("");
  const [recordId, setRecordId] = useState("");
  const customers = useQuery(api.customers.list, adding ? { companyId } : "skip");
  const cleaners = useQuery(api.cleaners.list, adding && kind === "cleaners" ? { companyId } : "skip");
  const property = useQuery(api.customers.get, adding && kind === "properties" && customerId ? { companyId, customerId: customerId as Id<"customers"> } : "skip");
  return (
    <section className="grid gap-2 border-t border-border pt-5" aria-label="Shows on">
      <h3 className="text-base font-semibold tracking-[-0.02em] text-strong">Shows on</h3>
      {detail.links.length === 0 ? <p className="text-sm text-muted-foreground">Not on anyone&apos;s page yet.</p> : null}
      <ul className="divide-y divide-border">
        {detail.links.map((row) => (
          <li key={row.id} className="flex min-h-12 items-center justify-between gap-3 text-sm">
            <span className="min-w-0 truncate">
              <span className="font-medium text-strong">{row.label}</span>
              <span className="text-muted-foreground">, {(KINDS.find((entry) => entry.id === row.table)?.label ?? row.table.replace(/s$/, "")).toLowerCase()}</span>
            </span>
            {editable ? (
              <Button size="sm" variant="ghost" onClick={() => void run(() => unlink({ companyId, agreementId: detail.id as Id<"agreements">, linkId: row.id as Id<"agreementLinks"> }))}>
                Take off
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      <FormError message={error} />
      {editable && !adding ? (
        <div>
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
            Show it on another page
          </Button>
        </div>
      ) : null}
      {editable && adding ? (
        <div className="grid gap-3 rounded-2xl border border-border p-4">
          <Field label="Whose page">
            <Select value={kind} onValueChange={(next) => (setKind((next ?? "customers") as never), setRecordId(""), setCustomerId(""))} options={KINDS.map((entry) => ({ value: entry.id, label: entry.label }))} />
          </Field>
          {kind === "properties" ? (
            <Field label="Whose place">
              <SearchableSelect value={customerId} onValueChange={(next) => (setCustomerId(next ?? ""), setRecordId(""))} options={(customers ?? []).map(customerOption)} loading={customers === undefined} placeholder="Search clients" />
            </Field>
          ) : null}
          <Field label={KINDS.find((entry) => entry.id === kind)!.label}>
            <SearchableSelect
              key={kind}
              value={recordId}
              onValueChange={(next) => setRecordId(next ?? "")}
              options={kind === "customers" ? (customers ?? []).map(customerOption) : kind === "cleaners" ? (cleaners ?? []).map(cleanerOption) : (property?.properties ?? []).map((row) => propertyOption(row, property?.customer.name))}
              loading={kind === "customers" ? customers === undefined : kind === "cleaners" ? cleaners === undefined : Boolean(customerId) && property === undefined}
              disabled={kind === "properties" && !customerId}
              placeholder={kind === "properties" && !customerId ? "Pick the client first" : "Search"}
            />
          </Field>
          <div className="flex gap-2">
            <Button variant="primary" loading={busy} disabled={!recordId} onClick={() => void run(async () => { await link({ companyId, agreementId: detail.id as Id<"agreements">, link: { table: kind, id: recordId } }); setRecordId(""); setAdding(false); })}>
              Show it there
            </Button>
            <Button variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">People see it there only if their role may read this kind of document.</p>
        </div>
      ) : null}
    </section>
  );
}
