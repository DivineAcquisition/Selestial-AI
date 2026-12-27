"use client";

/**
 * "What's your website?" The Owner gives one address and Selestial reads the whole site (convex/setupWebsite.ts), or
 * says there isn't one: either is an answer, and nothing else on the screen asks for it again.
 *
 * What was found is drawn as lines running out of the address, each to one plain fact. Nothing is used until the Owner
 * presses "That's right", which confirms exactly what is shown; tapping a fact corrects it first. A fact the Owner had
 * already given stays theirs. Prices and policies on the site are never used from here: its useful pages wait in Company
 * Knowledge for approval instead.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, messageOf, TextInput } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Check, Globe, LoaderCircle, PenLine } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useReportFailure } from "@/lib/app/report-failure";
import { SelectionCards } from "@/components/ui/selection";
import { cn } from "@/lib/utils";

import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import { choiceFor } from "../../../../convex/lib/configure/catalog";
import { CATEGORY_CHOICES } from "../../../../convex/lib/setup/facts";

type Facts = FunctionReturnType<typeof api.setup.state>["facts"];
type Value = string | string[];

const KEYS = [
  { key: "company.location", label: "Where you’re based" },
  { key: "services.categories", label: "What you clean" },
  { key: "services.offered", label: "Services" },
  { key: "company.areas", label: "Areas" },
  { key: "contact.phone", label: "Phone" },
  { key: "contact.email", label: "Email" },
] as const;
type Key = (typeof KEYS)[number]["key"];

export type Found = { key: Key; label: string; value: Value; /** The Owner already gave another answer, which is what is shown; this is the site's. */ theirs: Value | null };

const list = (value: Value) => (Array.isArray(value) ? value : [value]);
const nameOf = (key: Key, item: string) => (key === "services.categories" ? CATEGORY_CHOICES.find((choice) => choice.value === item)?.label : key === "services.offered" ? choiceFor(item)?.label : null) ?? item;

const SHORT: Record<string, string> = { residential: "Homes", commercial: "Offices", short_term_rental: "Rentals", property_management: "Property managers", post_construction: "Construction", specialty: "Specialty" };

/** In a few words: "Homes and Offices", "Austin, Round Rock and 6 more". */
export function shortly(key: Key, value: Value): string {
  const names = key === "company.areas" ? String(value).split(/,\s+(?![A-Z]{2}\b)|,(?=\S)/) : list(value).map((item) => (key === "services.categories" ? SHORT[item] : null) ?? nameOf(key, item));
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

/** The website part of setup: where the read is, what it found, and what "Continue" would confirm. */
export function useWebsite(facts: Facts, current: Partial<Record<string, Value>>) {
  const { companyId } = useCompany();
  const read = useQuery(api.setupWebsite.status, { companyId });
  const startRead = useMutation(api.setupWebsite.start);
  const report = useReportFailure();
  const stopRead = useMutation(api.setupWebsite.stop);
  const sayNone = useMutation(api.setupWebsite.none);
  const saved = typeof facts["company.website"]?.value === "string" ? (facts["company.website"].value as string) : "";
  const none = facts["company.has_website"]?.value === "no";
  const [edits, setEdits] = useState<Partial<Record<Key, Value>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const found: Found[] = KEYS.flatMap(({ key, label }) => {
    const row = facts[key];
    const offered = row?.state === "found" && row.source === "website" ? row.value : row?.conflict?.source === "website" ? row.conflict.value : row?.source === "website" ? row.value : null;
    if (none || offered === null || offered === undefined) return [];
    const theirs = row?.state === "confirmed" && row.conflict ? row.value : null;
    return [{ key, label, value: edits[key] ?? current[key] ?? theirs ?? offered, theirs: row?.conflict ? offered : null }];
  });
  async function run(act: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await act();
    } catch (caught) {
      setError(messageOf(caught));
      report(caught, "setup.action");
    } finally {
      setBusy(false);
    }
  }
  const reading = !none && (read?.status === "queued" || read?.status === "reading");
  return {
    read: none ? null : (read ?? null),
    loading: read === undefined,
    saved,
    none,
    reading,
    busy,
    error,
    confirm,
    found,
    /** A website is being, or was, read; or there isn't one. */
    answered: none || Boolean(read && saved),
    /** What pressing on confirms. */
    values: Object.fromEntries(found.map((row) => [row.key, row.value])) as Record<string, Value>,
    edit: (key: Key, value: Value) => setEdits((before) => ({ ...before, [key]: value })),
    begin: (url: string, replace = false) =>
      run(async () => {
        const result = await startRead({ companyId, url, ...(replace ? { replace: true } : {}) });
        setConfirm(result.confirm ? result.confirm.current : null);
        if (!result.confirm) setEdits({});
      }),
    stop: () => run(async () => void (read && (await stopRead({ companyId, readId: read.readId })))),
    sayNone: () => run(async () => void (await sayNone({ companyId }))),
    keep: () => setConfirm(null),
  };
}
export type Website = ReturnType<typeof useWebsite>;

const LINE = "#6838ef";

/** Lines from the address to each fact. Dotted while the site is still being read: where the facts will be. */
function Lines({ count, drawn }: { count: number; drawn: boolean }) {
  const x = (i: number) => ((i + 0.5) / count) * 1000;
  return (
    <svg viewBox="0 0 1000 110" preserveAspectRatio="none" aria-hidden focusable="false" className="pointer-events-none hidden h-20 w-full sm:block">
      {Array.from({ length: count }, (_, i) => {
        const from = 500 + (i - (count - 1) / 2) * 34;
        const d = `M${from} 0C${from} 80 ${x(i)} 30 ${x(i)} 110`;
        return drawn ? (
          <path key={i} d={d} className="thread-fade" fill="none" stroke={LINE} strokeWidth="4" vectorEffect="non-scaling-stroke" />
        ) : (
          <path key={i} d={d} className="thread-pulse" style={{ animationDelay: `${i * 0.25}s` }} fill="none" stroke={LINE} opacity=".6" strokeWidth="3" strokeDasharray="1 9" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        );
      })}
    </svg>
  );
}

export function WebsiteScreen({ website }: { website: Website }) {
  const { read, reading, none, found, busy } = website;
  const [url, setUrl] = useState(website.saved);
  const [editing, setEditing] = useState<Found | null>(null);
  const changed = url.trim() !== "" && url.trim() !== website.saved;
  const ready = read?.status === "ready" || read?.status === "stopped";
  const spots = found.length || 4;
  const count = read ? `${read.read} of ${read.known} ${read.known === 1 ? "page" : "pages"}` : "";
  return (
    <div className="grid gap-0">
      <form
        className="mx-auto w-full max-w-[36rem]"
        onSubmit={(event) => {
          event.preventDefault();
          if (changed || !website.answered || read?.status === "failed" || read?.status === "stopped") void website.begin(url);
        }}
      >
        <div className={cn("flex items-center gap-2 rounded-2xl border-2 bg-card py-2 pr-2 pl-4 shadow-(--panel-shadow) transition-colors focus-within:border-brand-500 sm:pl-5", none ? "border-border" : "border-brand-500/70")}>
          <Globe className="size-5 shrink-0 text-brand-600" aria-hidden />
          <input
            aria-label="Your website"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="yourcompany.com"
            inputMode="url"
            autoComplete="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={200}
            className="h-12 min-w-0 flex-1 bg-transparent text-lg font-medium text-strong outline-none placeholder:font-normal placeholder:text-placeholder sm:text-xl"
          />
          {reading ? (
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => void website.stop()}>
              Stop
            </Button>
          ) : (
            <Button type="submit" variant={ready && !changed ? "ghost" : "primary"} className="min-h-11" loading={busy} disabled={!url.trim() || (ready && !changed && read?.status === "ready")}>
              {ready && !changed ? (read?.status === "ready" ? <Check aria-label="Read" /> : "Read again") : read?.status === "failed" && !changed ? "Try again" : "Read it"}
            </Button>
          )}
        </div>
      </form>

      {reading || found.length ? <Lines count={spots} drawn={!reading && found.length > 0} /> : null}

      {reading ? (
        <div className="mx-auto mt-6 grid justify-items-center gap-1 text-center sm:mt-2">
          <p className="flex items-center gap-2 text-lg font-semibold text-strong">
            <LoaderCircle className="size-5 animate-spin text-brand-600 motion-reduce:animate-none" aria-hidden />
            Reading {count}
          </p>
          <p className="max-w-xs truncate text-sm text-muted-foreground sm:max-w-md">{read?.pages.at(-1)?.title}</p>
          <p className="mt-2 text-sm text-muted-foreground">You can carry on. We’ll keep reading.</p>
        </div>
      ) : found.length ? (
        <ul className="mt-5 grid gap-2.5 sm:mt-0 sm:grid-cols-[repeat(var(--n),minmax(0,1fr))] sm:gap-0" style={{ "--n": found.length } as React.CSSProperties}>
          {found.map((row) => (
            <li key={row.key}>
              <button type="button" onClick={() => setEditing(row)} aria-label={`${row.label}: ${list(row.value).map((item) => nameOf(row.key, item)).join(", ")}. Change it`} className="group flex w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-left hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500 sm:flex-col sm:gap-2 sm:border-transparent sm:bg-transparent sm:px-2 sm:pt-0 sm:text-center">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-500 text-white" aria-hidden>
                  <Check className="size-4 group-hover:hidden group-focus-visible:hidden" />
                  <PenLine className="hidden size-4 group-hover:block group-focus-visible:block" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] leading-snug font-semibold break-words text-strong">{shortly(row.key, row.value)}</span>
                  <span className="block text-[13px] text-muted-foreground">{row.theirs ? "Yours. Your site differs" : row.label}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mx-auto mt-6 w-full max-w-[36rem] text-center text-sm" aria-live="polite">
        {read?.status === "ready" ? (
          <p className="text-muted-foreground">
            {read.left?.limit ? `Read the ${read.read} most useful of ${read.known} pages.` : read.read === read.known ? `Read all ${read.read} ${read.read === 1 ? "page" : "pages"}.` : `Read ${count}. The rest didn’t open.`}{" "}
            {found.length ? "Tap anything to fix it." : "Nothing here answered our questions, so we’ll ask you."}
          </p>
        ) : read?.status === "failed" ? (
          <p className="text-strong">{read.problem}</p>
        ) : none ? (
          <p className="text-muted-foreground">No problem. We’ll ask you a few things instead.</p>
        ) : null}
        {website.error ? (
          <p role="alert" className="text-destructive-foreground">
            {website.error}
          </p>
        ) : null}
      </div>

      {!found.length || none ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={none}
          disabled={busy}
          onClick={() => (none ? undefined : void website.sayNone())}
          className={cn("mx-auto mt-4 flex min-h-14 w-full max-w-[36rem] items-center gap-3 rounded-2xl border px-4 text-left text-[15px] font-medium text-strong transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500", none ? "border-2 border-brand-500 bg-state-selected" : "border-border bg-card hover:border-brand-500/50")}
        >
          <span className={cn("grid size-6 shrink-0 place-items-center rounded-full border-2", none ? "border-brand-500 bg-brand-500 text-white" : "border-[var(--mark-border,var(--field-border))]")} aria-hidden>
            {none ? <Check className="size-3.5" /> : null}
          </span>
          I don’t have a website
        </button>
      ) : null}

      <EditFound row={editing} onClose={() => setEditing(null)} onSave={(value) => editing && website.edit(editing.key, value)} />
      <Modal open={website.confirm !== null} onClose={website.keep} title="Read a different website?" description={`Selestial already read ${website.confirm ?? "your website"}.`}>
        <div className="grid gap-3 text-sm">
          <p className="text-muted-foreground">What it found there and you haven’t confirmed is dropped, and {url.trim()} is read instead. Your own answers stay.</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" className="min-h-11" onClick={website.keep}>
              Keep {website.confirm}
            </Button>
            <Button variant="primary" className="min-h-11" loading={busy} onClick={() => void website.begin(url, true)}>
              Read {url.trim()}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function EditFound({ row, onClose, onSave }: { row: Found | null; onClose: () => void; onSave: (value: Value) => void }) {
  return (
    <Modal open={row !== null} onClose={onClose} title={row?.label ?? ""} description={row?.theirs ? `Your website says: ${shortly(row.key, row.theirs)}` : "From your website."}>
      {row ? <EditForm key={row.key} row={row} onClose={onClose} onSave={onSave} /> : null}
    </Modal>
  );
}

function EditForm({ row, onClose, onSave }: { row: Found; onClose: () => void; onSave: (value: Value) => void }) {
  const [value, setValue] = useState<Value>(row.value);
  const many = Array.isArray(row.value);
  // Kinds of cleaning can be added; services are only the ones the site named, each kept or left out.
  const options = row.key === "services.categories" ? CATEGORY_CHOICES.map((choice) => ({ value: choice.value, label: choice.label })) : [...new Set([...list(row.value), ...list(row.theirs ?? [])])].map((item) => ({ value: item, label: nameOf(row.key, item) }));
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(typeof value === "string" ? value.trim() : value);
        onClose();
      }}
    >
      {many ? (
        <SelectionCards type="multiple" aria-label={row.label} columns={2} value={list(value)} onValueChange={(next) => setValue(next)} options={options} />
      ) : (
        <Field label={row.label}>
          <TextInput value={String(value)} onChange={(event) => setValue(event.target.value)} maxLength={300} autoFocus />
        </Field>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {row.theirs ? (
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setValue(row.theirs!)}>
            Use my website’s
          </Button>
        ) : null}
        <Button type="submit" variant="primary" className="min-h-11">
          Save
        </Button>
      </div>
    </form>
  );
}
