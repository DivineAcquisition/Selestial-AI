"use client";

/**
 * One edition of product news: its notes and who each is for, the email as different readers would get it, the approval of
 * exactly that, and what happened afterwards in counts. No recipient is ever named here.
 */
import { useMutation, useQuery } from "convex/react";
import { useId, useState } from "react";

import { Field, FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { X } from "@/components/icons";
import { FilterTabs, ListSkeleton, formatWhen } from "@/components/staff/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CheckboxRow } from "@/components/ui/selection";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { AGENT_CATALOG, AGENT_IDS } from "../../../../convex/lib/billing/publicCatalog";
import { AREA_LABEL, CATEGORY_LABEL, RELEASE_AREAS, RELEASE_CATEGORIES, type ReleaseArea, type ReleaseCategory } from "../../../../convex/lib/docs/releaseNotes";
import { CONDITION_WORD, suggestedRule } from "../../../../convex/lib/releases/rules";
import { sendTimeWords } from "../../../../convex/lib/releases/schedule";
import type { ApprovalMode, Condition } from "../../../../convex/lib/releases/schema";
import { Kicker, selectClass } from "../sales/shared";
import { AUDIENCE_LABEL, CopyButton, editionLabel, entrySource, fromInputs, MODE_LABEL, publicationWords, StatusBadge, toInputs, type EditionDetail } from "./shared";

type Draft = Pick<EditionDetail, "subject" | "preheader" | "intro" | "sendAt"> & { cta: { label: string; href: string }; items: EditionDetail["items"] };
const ROLES = [
  { id: "owner", label: "Owners" },
  { id: "manager", label: "Managers" },
  { id: "office", label: "Office" },
] as const;

export function ReleaseEdition({ id }: { id: string }) {
  const editionId = id as Id<"releaseEditions">;
  const data = useQuery(api.releases.get, { editionId });
  if (data === undefined) return <ListSkeleton />;
  if (data === null) {
    return <PageHeader title="Edition not found" crumbs={[{ label: "Release notes", href: "/releases" }, { label: "Not found" }]} lead="It may have been removed, or the link is wrong." />;
  }
  // Saving makes a new revision, and the form starts again from what was saved.
  return <Edition key={`${data.id}:${data.revision}`} data={data} />;
}

export function Edition({ data }: { data: EditionDetail }) {
  const [draft, setDraft] = useState<Draft>({ subject: data.subject, preheader: data.preheader, intro: data.intro, sendAt: data.sendAt, cta: data.cta ?? { label: "", href: "" }, items: data.items });
  const [dirty, setDirty] = useState(false);
  const change = (patch: Partial<Draft>) => {
    setDraft((before) => ({ ...before, ...patch }));
    setDirty(true);
  };
  return (
    <>
      <PageHeader title={data.name} crumbs={[{ label: "Release notes", href: "/releases" }, { label: editionLabel(data) }]} lead={`${editionLabel(data)} · ${AUDIENCE_LABEL[data.audience]} · Revision ${data.revision} · ${data.preparedBy ?? "Someone who has left"}`} />
      <div className="grid gap-5">
        <Standing data={data} />
        {data.results ? <Results results={data.results} /> : null}
        <div className="grid items-start gap-5 xl:grid-cols-2">
          <div className="grid gap-5">
            <Notes data={data} draft={draft} change={change} />
            <Words data={data} draft={draft} change={change} dirty={dirty} onSaved={() => setDirty(false)} />
          </div>
          <div className="grid gap-5">
            <Approval data={data} dirty={dirty} />
            <EmailPreview editionId={data.id} dirty={dirty} />
            <Destinations rows={data.destinations} />
          </div>
        </div>
      </div>
    </>
  );
}

// ── Where it stands ──────────────────────────────────────────────────────────────────────────────

function Standing({ data }: { data: EditionDetail }) {
  const pause = useMutation(api.releases.pause);
  const resume = useMutation(api.releases.resume);
  const cancel = useMutation(api.releases.cancel);
  const withdraw = useMutation(api.releases.withdraw);
  const checkNow = useMutation(api.releases.checkNow);
  const { run, busy, error } = useRun();
  const [canceling, setCanceling] = useState(false);
  const publication = publicationWords(data.publication);
  const { approval } = data;
  const started = data.results !== null;
  const active = data.can.pause;
  return (
    <Panel flush>
      <div className="grid gap-4 p-4 text-sm sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">Email</span>
          {approval?.mode === "publish_only" ? <Badge variant="outline">None: publication only</Badge> : <StatusBadge status={data.status} />}
          <span className="ml-3 text-muted-foreground">Public note</span>
          <Badge variant={publication.tone}>{publication.label}</Badge>
        </div>
        {data.hold ? (
          <p role="status" className="rounded-xl border border-warning/40 bg-warning/5 px-3 py-2 [overflow-wrap:anywhere] text-strong">
            {data.hold.reason}
          </p>
        ) : null}
        {active && data.publication.state !== "live" ? (
          <p className="text-muted-foreground">
            {data.publication.words ?? "Waiting for the public changelog to be read."} It is checked every five minutes and goes on by itself. To publish, put the note in the changelog with a normal reviewed release.
          </p>
        ) : null}
        {active && data.publication.state === "live" && approval && approval.mode !== "publish_only" && !data.sending.ok ? <p className="text-warning-foreground">Ready, and waiting: {data.sending.words}</p> : null}
        {approval ? (
          <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
            <Fact label="Approved">
              {approval.by ?? "Someone who has left"}, {formatWhen(approval.at)}, revision {data.revision}
            </Fact>
            <Fact label="How">
              {MODE_LABEL[approval.mode]}
              {approval.sendWords ? `, ${approval.sendWords}` : ""}
            </Fact>
            {approval.mode !== "publish_only" ? (
              <Fact label="Who">
                {approval.audienceWords}. About {approval.eligible === 1 ? "1 person" : `${approval.eligible} people`} when approved, {approval.excluded} left out.
              </Fact>
            ) : null}
            {!started && data.publication.state !== "live" ? <Fact label="Good until">{approval.untilWords}</Fact> : null}
          </dl>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {active ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => checkNow({ editionId: data.id }))}>
              Check the changelog now
            </Button>
          ) : null}
          {active && approval?.mode !== "publish_only" ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => pause({ editionId: data.id, reason: "Paused by hand" }))}>
              Pause
            </Button>
          ) : null}
          {data.can.resume ? (
            <Button size="sm" disabled={busy} onClick={() => void run(() => resume({ editionId: data.id }))}>
              Go on
            </Button>
          ) : null}
          {data.can.withdraw ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => withdraw({ editionId: data.id }))}>
              Take the approval back
            </Button>
          ) : null}
          {data.can.cancel ? (
            canceling ? (
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">{started ? "Nobody else will get it, and this can’t be undone." : "This can’t be undone."}</span>
                <Button size="sm" variant="destructive-outline" disabled={busy} onClick={() => void run(() => cancel({ editionId: data.id }))}>
                  Cancel it for good
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setCanceling(false)}>
                  Keep it
                </Button>
              </span>
            ) : (
              <Button size="sm" variant="ghost" className="text-destructive-foreground" onClick={() => setCanceling(true)}>
                {started ? "Cancel the rest" : "Cancel edition"}
              </Button>
            )
          ) : null}
        </div>
        <FormError message={error} />
      </div>
    </Panel>
  );
}

const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <>
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="min-w-0 [overflow-wrap:anywhere] text-strong">{children}</dd>
  </>
);

export function Results({ results }: { results: NonNullable<EditionDetail["results"]> }) {
  const figures = [
    { label: "Accepted by the email service", value: results.accepted },
    { label: "Reported delivered", value: results.delivered },
    { label: "Waiting to go", value: results.waiting },
    { label: "Bounced", value: results.bounced },
    { label: "Marked as spam", value: results.complained },
    { label: "Failed", value: results.failed },
    { label: "Not confirmed", value: results.unconfirmed },
    { label: "Opened a link", value: results.clicked },
    { label: "Unsubscribed", value: results.unsubscribed },
  ];
  return (
    <Panel flush title="What happened">
      <div className="grid gap-4 p-4 text-sm sm:p-5">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-5">
          {figures.map((figure) => (
            <div key={figure.label} className="flex flex-col-reverse justify-end">
              <dt className="text-xs text-muted-foreground">{figure.label}</dt>
              <dd className="text-lg font-semibold tabular-nums text-strong">{figure.value.toLocaleString("en-US")}</dd>
            </div>
          ))}
        </dl>
        {results.reasons.length ? (
          <ul className="grid gap-1 text-muted-foreground">
            {results.reasons.map((row) => (
              <li key={row.words}>
                {row.times} · {row.words}
              </li>
            ))}
          </ul>
        ) : null}
        <p className="text-xs text-muted-foreground">
          Accepted means the email service took it, not that it arrived. Links opened are counted only if click tracking is on for the news address{results.partial ? ". Counts cover the first 5,000 addresses" : ""}.
        </p>
      </div>
    </Panel>
  );
}

// ── The notes ────────────────────────────────────────────────────────────────────────────────────

type Item = EditionDetail["items"][number];
const emptyNote = (audience: EditionDetail["audience"]): Item => ({ entry: { id: "", date: "", audience, title: "", body: "", links: [] }, rule: null, evidence: null, published: false, ruleWords: "" });

function Notes({ data, draft, change }: { data: EditionDetail; draft: Draft; change: (patch: Partial<Draft>) => void }) {
  const editable = data.can.edit;
  const set = (at: number, item: Item) => change({ items: draft.items.map((row, index) => (index === at ? item : row)) });
  return (
    <Panel
      flush
      title="Notes"
      action={
        editable ? (
          <Button size="xs" variant="outline" onClick={() => change({ items: [...draft.items, emptyNote(data.audience)] })}>
            Write a note
          </Button>
        ) : null
      }
    >
      {draft.items.length === 0 ? <p className="px-5 py-6 text-sm text-muted-foreground">No notes yet. Write one for the next release, or start a new edition from published ones.</p> : null}
      <ol className="divide-y divide-border">
        {draft.items.map((item, at) => (
          <li key={item.published ? item.entry.id : `new-${at}`} className="grid gap-3 px-4 py-4 text-sm sm:px-5">
            <div className="flex items-start justify-between gap-3">
              <div className="grid min-w-0 gap-1">
                <p className="font-medium [overflow-wrap:anywhere] text-strong">{item.entry.title || "New note"}</p>
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant={item.published ? "success" : "outline"}>{item.published ? "Already public" : "For the next release"}</Badge>
                  {item.entry.category ? <Badge variant="outline">{CATEGORY_LABEL[item.entry.category]}</Badge> : null}
                </div>
              </div>
              {editable ? (
                <Button size="xs" variant="ghost" aria-label={`Remove ${item.entry.title || "this note"}`} onClick={() => change({ items: draft.items.filter((_, index) => index !== at) })}>
                  <X className="size-3.5" aria-hidden />
                </Button>
              ) : null}
            </div>
            {item.published || !editable ? <NoteWords entry={item.entry} /> : <NoteFields item={item} onChange={(next) => set(at, next)} />}
            {editable ? <Audience item={item} audience={data.audience} service={data.reach === "affected"} features={data.features} onChange={(rule) => set(at, { ...item, rule })} /> : <p className="text-muted-foreground">For: {item.ruleWords}</p>}
            {!item.published && item.evidence && !editable ? (
              <p className="text-muted-foreground">
                Evidence, for staff only: {item.evidence.note} (available {item.evidence.availableOn})
              </p>
            ) : null}
            {!item.published && item.entry.title ? (
              <details className="rounded-lg border border-border">
                <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">Changelog entry for the release</summary>
                <div className="grid gap-2 border-t border-border p-3">
                  <p className="text-xs text-muted-foreground">Add it to the top of the list in convex/lib/docs/changelog.ts, in a normal reviewed change. Exactly these words are what gets approved.</p>
                  <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs">{entrySource(item.entry)}</pre>
                  <CopyButton text={entrySource(item.entry)} label="Copy entry" />
                </div>
              </details>
            ) : null}
          </li>
        ))}
      </ol>
    </Panel>
  );
}

function NoteWords({ entry }: { entry: Item["entry"] }) {
  return (
    <div className="grid gap-2 text-muted-foreground">
      <p>{entry.body}</p>
      {entry.steps?.length ? (
        <ol className="grid list-decimal gap-1 pl-5">
          {entry.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48)
    .replace(/-$/, "");

function NoteFields({ item, onChange }: { item: Item; onChange: (item: Item) => void }) {
  const { entry, evidence } = item;
  const link = entry.links[0] ?? { label: "", href: "" };
  const set = (patch: Partial<Item["entry"]>) => {
    const next = { ...entry, ...patch };
    // The id follows the date and title only until the note has been public once; after that it never changes.
    onChange({ ...item, entry: { ...next, id: `${next.date || "date"}-${slug(next.title) || "note"}` } });
  };
  const prove = (patch: Partial<NonNullable<Item["evidence"]>>) => onChange({ ...item, evidence: { availableOn: entry.date, note: "", ...evidence, ...patch } });
  return (
    <div className="grid gap-3">
      <Field label="Title" hint="Name the task: what someone can now do.">
        <Input value={entry.title} maxLength={90} onChange={(event) => set({ title: event.target.value })} />
      </Field>
      <Field label="What changed" hint="One to three plain sentences: what is different, where to find it, and anything they need to do.">
        <Textarea rows={3} value={entry.body} onChange={(event) => set({ body: event.target.value })} />
      </Field>
      <div className="flex flex-wrap gap-3">
        <Field label="Kind">
          <select className={selectClass} value={entry.category ?? ""} onChange={(event) => set({ category: (event.target.value || undefined) as ReleaseCategory | undefined })}>
            <option value="">Choose…</option>
            {RELEASE_CATEGORIES.map((id) => (
              <option key={id} value={id}>
                {CATEGORY_LABEL[id]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Part of Selestial">
          <select
            className={selectClass}
            value={entry.area ?? ""}
            onChange={(event) => {
              const area = (event.target.value || undefined) as ReleaseArea | undefined;
              const next = { ...entry, area };
              onChange({ ...item, entry: next, rule: suggestedRule(next) ?? item.rule });
            }}
          >
            <option value="">Choose…</option>
            {RELEASE_AREAS.map((id) => (
              <option key={id} value={id}>
                {AREA_LABEL[id]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Became available on">
          <Input
            type="date"
            value={entry.date}
            onChange={(event) => {
              const date = event.target.value;
              onChange({ ...item, entry: { ...entry, date, id: `${date || "date"}-${slug(entry.title) || "note"}` }, evidence: { note: "", ...evidence, availableOn: date } });
            }}
          />
        </Field>
      </div>
      <Field label="How to use it, one step a line" hint="The words on the screen, in order. Needed when something moved, works differently or needs an owner to act.">
        <Textarea rows={3} value={(entry.steps ?? []).join("\n")} onChange={(event) => set({ steps: event.target.value ? event.target.value.split("\n") : undefined })} />
      </Field>
      <CheckboxRow checked={entry.major === true} onCheckedChange={(on) => set({ major: on ? true : undefined })} title="Major update" description="Worth an email of its own. Everything else is on the weekly updates page." />
      <Field label="Who it is for (optional)" hint="Only when it isn’t everyone: a plan, a role, or something to connect first.">
        <Input value={entry.who ?? ""} maxLength={160} onChange={(event) => set({ who: event.target.value || undefined })} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Link label (optional)">
          <Input value={link.label} onChange={(event) => set({ links: event.target.value || link.href ? [{ label: event.target.value, href: link.href }] : [] })} />
        </Field>
        <Field label="Link" hint="A guide, as doc:its-id, or a path such as /app/dispatch.">
          <Input value={link.href} spellCheck={false} onChange={(event) => set({ links: event.target.value || link.label ? [{ label: link.label, href: event.target.value }] : [] })} />
        </Field>
      </div>
      <div className="grid gap-3 rounded-xl border border-dashed border-border p-3">
        <Kicker>For staff only, never published</Kicker>
        <Field label="What shows it is live" hint="Where you saw it working in production, including any backend release, flag or plan it depends on. A merge, a passing test or a preview isn’t enough.">
          <Textarea rows={2} value={evidence?.note ?? ""} onChange={(event) => prove({ note: event.target.value })} />
        </Field>
        <Field label="Reference (optional)" hint="A pull request or deployment.">
          <Input value={evidence?.reference ?? ""} onChange={(event) => prove({ reference: event.target.value || undefined })} />
        </Field>
      </div>
    </div>
  );
}

function Audience({ item, audience, service, features, onChange }: { item: Item; audience: EditionDetail["audience"]; service: boolean; features: EditionDetail["features"]; onChange: (rule: NonNullable<Item["rule"]>) => void }) {
  const rule: NonNullable<Item["rule"]> = item.rule ?? { agents: [], fullPlan: false, roles: [] };
  const scope = rule.agents.length ? "agents" : rule.feature ? "feature" : rule.fullPlan ? "full" : "any";
  const toggle = <T extends string>(list: readonly T[], id: T, on: boolean) => (on ? [...list, id] : list.filter((row) => row !== id));
  return (
    <fieldset className="grid gap-2 rounded-xl border border-border p-3">
      <legend className="px-1 text-xs font-medium text-muted-foreground">Who this note is for{audience === "developers" ? " (with developer access)" : ""}</legend>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {ROLES.map((role) => (
          <CheckboxRow key={role.id} checked={rule.roles.includes(role.id)} onCheckedChange={(on) => onChange({ ...rule, roles: toggle(rule.roles, role.id, on) })} title={role.label} />
        ))}
        <select
          aria-label="Plan"
          className={selectClass}
          value={scope}
          onChange={(event) => {
            const to = event.target.value;
            onChange({ roles: rule.roles, ...(rule.condition ? { condition: rule.condition } : {}), fullPlan: to === "full", agents: to === "agents" ? [rule.agents[0] ?? "dispatch"] : [], ...(to === "feature" ? { feature: rule.feature ?? features[0].id } : {}) });
          }}
        >
          <option value="any">On any plan</option>
          <option value="full">On Launch, Operate or Expand</option>
          <option value="agents">Whose plan has these agents…</option>
          <option value="feature">Whose plan has this feature…</option>
        </select>
      </div>
      {service ? (
        <select aria-label="What makes a company affected" className={cn(selectClass, "max-w-full justify-self-start")} value={rule.condition ?? ""} onChange={(event) => onChange({ ...rule, condition: (event.target.value || undefined) as Condition | undefined })}>
          <option value="">Choose what makes a company affected…</option>
          {(Object.keys(CONDITION_WORD) as Condition[]).map((id) => (
            <option key={id} value={id}>
              Only {CONDITION_WORD[id]}
            </option>
          ))}
        </select>
      ) : null}
      {scope === "feature" ? (
        <select aria-label="Feature" className={cn(selectClass, "max-w-full justify-self-start")} value={rule.feature} onChange={(event) => onChange({ ...rule, feature: event.target.value as NonNullable<typeof rule.feature> })}>
          {features.map((feature) => (
            <option key={feature.id} value={feature.id}>
              {feature.name}
            </option>
          ))}
        </select>
      ) : null}
      {scope === "agents" ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {AGENT_IDS.map((agent) => (
            <CheckboxRow key={agent} checked={rule.agents.includes(agent)} onCheckedChange={(on) => onChange({ ...rule, agents: toggle(rule.agents, agent, on) })} title={AGENT_CATALOG[agent].name} />
          ))}
        </div>
      ) : null}
    </fieldset>
  );
}

// ── The email's own words ────────────────────────────────────────────────────────────────────────

function Words({ data, draft, change, dirty, onSaved }: { data: EditionDetail; draft: Draft; change: (patch: Partial<Draft>) => void; dirty: boolean; onSaved: () => void }) {
  const save = useMutation(api.releases.save);
  const submit = useMutation(api.releases.submit);
  const { run, busy, error } = useRun();
  const { fallback } = data;
  const store = () =>
    run(async () => {
      await save({
        editionId: data.id,
        revision: data.revision,
        subject: draft.subject,
        preheader: draft.preheader,
        intro: draft.intro,
        cta: draft.cta,
        items: draft.items.map(({ entry, rule, evidence }) => ({ entry, ...(rule ? { rule } : {}), ...(evidence ? { evidence } : {}) })),
        ...(draft.sendAt ? { sendAt: draft.sendAt } : {}),
      });
      onSaved();
    });
  return (
    <Panel flush title="The email’s own words">
      <form
        className="grid gap-4 p-4 text-sm sm:p-5"
        onSubmit={(event) => {
          event.preventDefault();
          void store();
        }}
      >
        <fieldset disabled={!data.can.edit} className="grid gap-4">
          <p className="text-muted-foreground">Leave any of these empty and it is written from the notes. Someone who doesn’t get every note never sees these words: they get a subject made from their own notes.</p>
          <Field label="Subject">
            <Input value={draft.subject} placeholder={fallback.subject} maxLength={100} onChange={(event) => change({ subject: event.target.value })} />
          </Field>
          <Field label="Preheader" hint="The line after the subject in the inbox.">
            <Input value={draft.preheader} placeholder={fallback.preheader} maxLength={160} onChange={(event) => change({ preheader: event.target.value })} />
          </Field>
          <Field label="Opening (optional)">
            <Textarea rows={2} value={draft.intro} maxLength={400} onChange={(event) => change({ intro: event.target.value })} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Button">
              <Input value={draft.cta.label} placeholder={fallback.cta?.label} maxLength={40} onChange={(event) => change({ cta: { ...draft.cta, label: event.target.value } })} />
            </Field>
            <Field label="Button opens">
              <Input value={draft.cta.href} placeholder={fallback.cta?.href} spellCheck={false} onChange={(event) => change({ cta: { ...draft.cta, href: event.target.value } })} />
            </Field>
          </div>
          {data.can.edit ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" disabled={busy || !dirty}>
                Save
              </Button>
              {data.status === "draft" ? (
                <Button type="button" size="sm" variant="outline" disabled={busy || dirty} onClick={() => void run(() => submit({ editionId: data.id }))}>
                  Ask for a review
                </Button>
              ) : null}
              {dirty ? <span className="text-muted-foreground">Not saved yet</span> : null}
            </div>
          ) : null}
        </fieldset>
        <FormError message={error} />
      </form>
    </Panel>
  );
}

// ── Approval ─────────────────────────────────────────────────────────────────────────────────────

function Approval({ data, dirty }: { data: EditionDetail; dirty: boolean }) {
  const approve = useMutation(api.releases.approve);
  const audience = useQuery(api.releases.audience, data.can.edit ? { editionId: data.id } : "skip");
  const { run, busy, error } = useRun();
  const [mode, setMode] = useState<ApprovalMode>(data.kind === "announcement" ? "send_when_live" : "schedule");
  const [when, setWhen] = useState(() => (data.sendAt ? toInputs(data.sendAt, data.timezone) : { date: "", time: "10:00" }));
  const group = useId();
  if (!data.can.edit) return null;
  const at = fromInputs(when.date, when.time, data.timezone);
  const email = mode !== "publish_only";
  const why = dirty ? "Save your changes first: an approval is for what is saved." : (data.problems[0] ?? null);
  const blocked = why !== null || (email && (!data.sending.ok || !audience || audience.eligible === 0)) || (mode === "schedule" && at === null);
  const choices: { id: ApprovalMode; detail: string }[] = [
    { id: "publish_only", detail: "The note goes public with its release. This sends no email." },
    { id: "send_when_live", detail: "Goes as soon as these exact words are on the public changelog." },
    { id: "schedule", detail: `Goes at a time you choose, if the words are live by then. A missed time needs a new approval.` },
  ];
  return (
    <Panel flush title="Approve">
      <div className="grid gap-4 p-4 text-sm sm:p-5">
        {data.problems.length ? (
          <div className="grid gap-1.5">
            <Kicker>To settle first</Kicker>
            <ul className="grid list-disc gap-1 pl-5 text-strong">
              {data.problems.map((problem) => (
                <li key={problem} className="[overflow-wrap:anywhere]">
                  {problem}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="grid gap-1.5" aria-live="polite">
          <Kicker>Who would get it now</Kicker>
          {audience === undefined ? (
            <p className="text-muted-foreground">Counting…</p>
          ) : audience === null ? null : (
            <>
              <p className="text-strong">
                <span className="font-semibold">{audience.eligible}</span> {audience.eligible === 1 ? "person" : "people"}, and {audience.excluded} left out{audience.partial ? " in the part of the member list one count can read. Everyone is read when it goes" : ""}.
              </p>
              {audience.versions.length > 1 || audience.versions.some((version) => !version.all) ? (
                <ul className="grid gap-1 text-muted-foreground">
                  {audience.versions.map((version) => (
                    <li key={version.titles.join("|")} className="[overflow-wrap:anywhere]">
                      {version.count} {version.count === 1 ? "gets" : "get"} {version.all ? "every note" : version.titles.map((title) => `“${title}”`).join(", ")}, with the subject “{version.subject}”
                    </li>
                  ))}
                </ul>
              ) : null}
              {audience.why.length ? (
                <details>
                  <summary className="cursor-pointer text-xs font-medium text-muted-foreground focus-visible:outline-2 focus-visible:outline-brand-500">Why {audience.excluded === 1 ? "1 is" : `${audience.excluded} are`} left out</summary>
                  <ul className="mt-1 grid gap-0.5 text-xs text-muted-foreground">
                    {audience.why.map((row) => (
                      <li key={row.reason}>
                        {row.count} · {row.words}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </>
          )}
        </div>
        {data.can.approve ? (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void run(() => approve({ editionId: data.id, revision: data.revision, mode, eligible: email ? (audience?.eligible ?? 0) : 0, ...(mode === "schedule" && at !== null ? { sendAt: at } : {}) }));
            }}
          >
            <fieldset className="grid gap-2">
              <legend className="sr-only">What to approve</legend>
              {choices.map((choice) => (
                <label key={choice.id} className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3 has-focus-visible:outline-2 has-focus-visible:outline-brand-500", mode === choice.id ? "border-brand-500/50 bg-brand-500/5" : "border-border")}>
                  <input type="radio" name={group} checked={mode === choice.id} onChange={() => setMode(choice.id)} className="mt-0.5 accent-brand-500" />
                  <span className="grid gap-0.5">
                    <span className="font-medium text-strong">{MODE_LABEL[choice.id]}</span>
                    <span className="text-muted-foreground">{choice.detail}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            {mode === "schedule" ? (
              <div className="flex flex-wrap gap-3">
                <Field label="Day">
                  <Input type="date" value={when.date} onChange={(event) => setWhen({ ...when, date: event.target.value })} required />
                </Field>
                <Field label={`Time (${data.timezone})`}>
                  <Input type="time" value={when.time} onChange={(event) => setWhen({ ...when, time: event.target.value })} required />
                </Field>
                <p className="basis-full text-muted-foreground" aria-live="polite">
                  {at === null ? "Choose a day and a time." : `Goes ${sendTimeWords(at, data.timezone)}.`}
                </p>
              </div>
            ) : null}
            {email && !data.sending.ok ? <p className="text-warning-foreground">No email can be approved yet: {data.sending.words}</p> : null}
            {why ? <p className="text-muted-foreground">{why}</p> : null}
            <Button type="submit" size="sm" className="justify-self-start" disabled={busy || blocked}>
              {MODE_LABEL[mode]}
              {email && audience ? ` for ${audience.eligible === 1 ? "1 person" : `${audience.eligible} people`}` : ""}
            </Button>
            <p className="text-xs text-muted-foreground">You approve revision {data.revision} exactly as previewed here: its words, links, audience and time. Any change needs a new approval. {data.reach === "affected" ? "This is a service notice: it goes to everyone it affects, wanted or not, so it says only what they have to act on." : "It goes only to people who turned on Product news. Something an owner has to act on goes as a service notice."}</p>
          </form>
        ) : (
          <p className="text-muted-foreground">Someone who may approve release notes takes it from here.</p>
        )}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

function Destinations({ rows }: { rows: EditionDetail["destinations"] }) {
  if (!rows.length) return null;
  return (
    <Panel flush title="Where its links go">
      <ul className="grid gap-2 p-4 text-sm sm:p-5">
        {rows.map((row) => (
          <li key={row.url} className="min-w-0">
            <span className="text-strong">{row.label}</span>
            <a href={row.url} target="_blank" rel="noreferrer" className="block text-xs [overflow-wrap:anywhere] text-brand-600 underline-offset-4 hover:underline">
              {row.url}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

// ── Preview ──────────────────────────────────────────────────────────────────────────────────────

function EmailPreview({ editionId, dirty }: { editionId: EditionDetail["id"]; dirty: boolean }) {
  const shown = useQuery(api.releases.preview, { editionId });
  return <PreviewView readers={shown ?? null} loading={shown === undefined} dirty={dirty} />;
}

export type PreviewReader = { id: string; label: string; email: { subject: string; preheader: string; html: string; text: string } | null };

export function PreviewView({ readers, loading = false, dirty = false }: { readers: PreviewReader[] | null; loading?: boolean; dirty?: boolean }) {
  const [reader, setReader] = useState("all");
  const [view, setView] = useState<"desktop" | "mobile" | "text">("desktop");
  const current = readers?.find((row) => row.id === reader) ?? readers?.[0];
  return (
    <Panel flush title="Preview">
      <div className="grid gap-4 p-4 text-sm sm:p-5">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="As seen by" hint="Made-up readers. Nothing is sent.">
            <select className={cn(selectClass, "max-w-full")} value={current?.id ?? reader} onChange={(event) => setReader(event.target.value)}>
              {(readers ?? []).map((row) => (
                <option key={row.id} value={row.id}>
                  {row.label}
                </option>
              ))}
            </select>
          </Field>
          <FilterTabs label="How to show it" value={view} onChange={setView} options={[{ value: "desktop", label: "Desktop" }, { value: "mobile", label: "Phone" }, { value: "text", label: "Plain text" }]} />
        </div>
        {dirty ? <p className="text-warning-foreground">This is the last saved version. Save to see your changes.</p> : null}
        {loading ? (
          <p className="text-muted-foreground">Loading…</p>
        ) : !current?.email ? (
          <p className="rounded-xl border border-border bg-muted/30 p-4 text-muted-foreground">This reader gets no email: no note in it is for them.</p>
        ) : (
          <>
            <div className="min-w-0 rounded-xl border border-border px-4 py-3">
              <p className="font-medium [overflow-wrap:anywhere] text-strong">{current.email.subject}</p>
              <p className="[overflow-wrap:anywhere] text-muted-foreground">{current.email.preheader}</p>
            </div>
            {view === "text" ? (
              <pre className="max-h-[42rem] overflow-auto rounded-xl border border-border bg-muted/30 p-4 text-xs leading-relaxed whitespace-pre-wrap text-strong">{current.email.text}</pre>
            ) : (
              <iframe key={`${current.id}:${view}`} title={`Email as seen by: ${current.label}`} sandbox="" srcDoc={current.email.html} className={cn("h-[42rem] rounded-xl border border-border bg-white", view === "mobile" ? "mx-auto w-[375px] max-w-full" : "w-full")} />
            )}
          </>
        )}
      </div>
    </Panel>
  );
}
