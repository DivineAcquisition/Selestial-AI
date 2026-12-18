"use client";

/**
 * Quality Standards: what successful service means for this company. Templates are editable starting points,
 * not claims about the industry. Company defaults, service, account and property standards and visit
 * exceptions apply in a fixed order shown on the page. Every change is a new version: a draft is published by
 * the Owner and applies to visits scheduled after that, never to a visit already held to an earlier version.
 */
import { useMutation } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { PageHeader, PageSection, Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useConfirm } from "@/components/ui/fields/confirm";
import { useUnsavedWarning } from "@/components/app/settings/save-bar";
import { whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import type { Requirement } from "../../../../../convex/lib/quality/schema";
import { Flag } from "./shared";
import { ChangeReview, InheritedField, EmptyState } from "@/components/app/agentic";
import { NumberField } from "@/components/ui/fields";
import { SegmentedControl } from "@/components/ui/selection";
import { additions, customize, freshId, layered, requirementDiff, requirementWords, restore, updateOwn, waive } from "@/lib/app/quality-standards";

const KIND_WORDS: Record<Requirement["kind"], string> = { checklist_completion: "Checklist completion", required_evidence: "Required evidence", guide_acknowledgment: "Guide acknowledged", inspection: "Inspection", site_confirmation: "Customer or site confirmation", document: "Document or certificate", timing: "Timing" };

const PHOTO_WORDS: Record<NonNullable<NonNullable<Requirement["evidence"]>["photoKind"]>, string> = { before: "before", after: "after", item: "item", issue: "issue" };

/** One requirement as a card: what it asks for, required or advisory, and its photo count. Never its internal id. */
function RequirementCard({ r, editable, onChange, onRemove, tag }: { r: Requirement; editable: boolean; onChange: (patch: Partial<Requirement>) => void; onRemove?: () => void; tag?: React.ReactNode }) {
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-strong">{KIND_WORDS[r.kind]}</span>
        <Flag>{r.level === "required" ? "Required" : "Advisory"}</Flag>
        {tag}
      </div>
      {editable ? (
        <>
          <TextInput aria-label="Requirement" value={r.label} onChange={(e) => onChange({ label: e.target.value })} />
          <div className="flex flex-wrap items-end gap-3">
            <SegmentedControl label="How strict" density="compact" value={r.level} onChange={(level) => onChange({ level })} options={[{ id: "required", label: "Required", hint: "A gap holds the review for a person." }, { id: "advisory", label: "Advisory", hint: "A gap is noted and never blocks anything." }]} />
            {r.kind === "required_evidence" ? (
              <Field label={`Minimum ${r.evidence?.photoKind ? PHOTO_WORDS[r.evidence.photoKind] + " " : ""}photos`}>
                <NumberField value={String(r.evidence?.minPhotos ?? 1)} min={1} max={60} onChange={(text) => onChange({ evidence: { ...(r.evidence ?? {}), minPhotos: Math.max(1, Math.min(60, Math.round(Number(text) || 1))) } })} className="w-24" />
              </Field>
            ) : null}
            {onRemove ? (
              <Button size="sm" variant="ghost" onClick={onRemove}>
                Remove
              </Button>
            ) : null}
          </div>
        </>
      ) : (
        <p className="text-sm text-foreground">{r.label}</p>
      )}
      <p className="text-xs text-muted-foreground">
        {requirementWords(r)}
        {r.evidence?.checklistLabels?.length ? ` · for ${r.evidence.checklistLabels.join(", ")}` : ""}
      </p>
    </div>
  );
}

export function StandardEditor({ standardId, parentId, onDone }: { standardId: Id<"qualityStandards">; parentId: Id<"qualityStandards"> | null; onDone: () => void }) {
  const { companyId, role } = useCompany();
  const standard = useStableQuery(api.quality.standard, { companyId, standardId });
  const parent = useStableQuery(api.quality.standard, parentId && parentId !== standardId ? { companyId, standardId: parentId } : "skip");
  const save = useMutation(api.quality.saveDraft);
  const publish = useMutation(api.quality.publish);
  const discard = useMutation(api.quality.discardDraft);
  const { busy, error, run } = useRun();
  const [draft, setDraftState] = useState<Requirement[] | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [waiving, setWaiving] = useState<{ id: string; reason: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const changed = Boolean(standard && standard.status === "draft" && ((draft !== null && JSON.stringify(draft) !== JSON.stringify(standard.requirements)) || (name !== null && name !== standard.name)));
  const leave = useUnsavedWarning(changed, undefined, "this standard's draft");
  const { ask, element: confirming } = useConfirm();
  if (!standard || (parentId && parentId !== standardId && parent === undefined)) return <Skeleton className="h-40 rounded-xl" />;
  const reqs = draft ?? standard.requirements;
  // Every edit clears "Draft saved." so the status always describes what is on screen.
  const setDraft = (next: Requirement[]) => (setSaved(false), setDraftState(next));
  const editable = standard.status === "draft";
  const inherits = standard.level !== "company" && parent ? parent : null;
  const shared = inherits?.requirements ?? [];
  const rows = layered(shared, reqs);
  const own = inherits ? additions(shared, reqs) : reqs;
  const taken = [...shared, ...reqs].map((r) => r.id);
  const addRequirement = (r: Omit<Requirement, "id">) => setDraft([...reqs, { ...r, id: freshId(r.label, taken) } as Requirement]);
  const changes = changed && draft
    ? [
        ...rows
          .filter((row) => row.state !== layered(shared, standard.requirements).find((b) => b.id === row.id)?.state || (row.own && JSON.stringify(row.own) !== JSON.stringify(standard.requirements.find((x) => x.id === row.id))))
          .map((row) => {
            const was = layered(shared, standard.requirements).find((b) => b.id === row.id)?.state ?? "inherited";
            const words = (state: string) => (state === "inherited" ? "Company default" : state === "waived" ? "Waived here" : "Customized here");
            return { key: row.id, label: row.shared.label, before: words(was), after: row.state === "inherited" ? "Company default" : row.state === "waived" ? `Waived: ${row.own?.waived?.reason ?? ""}` : `Customized${row.own ? `: ${requirementDiff(row.shared, row.own).join(", ") || "same as the default for now"}` : ""}` };
          }),
        ...(own.length !== (inherits ? additions(shared, standard.requirements) : standard.requirements).length || JSON.stringify(own) !== JSON.stringify(inherits ? additions(shared, standard.requirements) : standard.requirements) ? [{ key: "own", label: inherits ? "Requirements added here" : "Requirements", before: String((inherits ? additions(shared, standard.requirements) : standard.requirements).length), after: String(own.length) }] : []),
      ]
    : [];

  return (
    <div className="grid gap-4 rounded-2xl border border-brand-500/30 bg-background p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={editable ? "info" : "outline"} size="sm">{editable ? `Draft v${standard.version}` : `v${standard.version} · ${standard.status}`}</Badge>
        <span className="text-xs text-muted-foreground">{standard.levelWords}</span>
      </div>
      {editable ? <Field label="Name"><TextInput value={name ?? standard.name} onChange={(e) => (setSaved(false), setName(e.target.value))} /></Field> : <p className="text-sm font-semibold text-strong">{standard.name}</p>}

      {inherits ? (
        <section className="grid gap-2" aria-label="From the company default">
          <div>
            <h3 className="text-sm font-semibold text-strong">From the company default</h3>
            <p className="text-xs text-muted-foreground">These apply here and follow later versions of {inherits.name} v{inherits.version}, unless you customize or waive one for this standard.</p>
          </div>
          {rows.map((row) => (
            <InheritedField
              key={row.id}
              label={row.shared.label}
              shared={`${row.shared.level === "required" ? "Required" : "Advisory"}${row.shared.evidence?.minPhotos ? ` · at least ${row.shared.evidence.minPhotos} photos` : ""} · ${requirementWords(row.shared)}`}
              sharedFrom={`${inherits.name} v${inherits.version}`}
              origin={row.state === "inherited" ? "company" : "custom"}
              editing={row.state !== "inherited"}
              disabled={!editable}
              onCustomize={() => setDraft(customize(reqs, row.shared))}
              onRestore={() => setDraft(restore(reqs, row.id))}
            >
              {row.own && row.state === "customized" ? <RequirementCard r={row.own} editable={editable} onChange={(patch) => setDraft(updateOwn(reqs, row.id, patch))} /> : null}
              {row.state === "waived" ? <p className="text-sm text-warning-foreground">Waived here: {row.own?.waived?.reason}</p> : null}
              {editable && row.state === "customized" ? (
                waiving?.id === row.id ? (
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="Why it doesn't apply here" className="min-w-[14rem] flex-1">
                      <TextInput value={waiving.reason} onChange={(e) => setWaiving({ id: row.id, reason: e.target.value })} placeholder="The client declined photos inside the home" />
                    </Field>
                    <Button size="sm" variant="outline" disabled={waiving.reason.trim().length < 3} onClick={() => { setDraft(waive(reqs, row.shared, waiving.reason.trim())); setWaiving(null); }}>Waive it here</Button>
                    <Button size="sm" variant="ghost" onClick={() => setWaiving(null)}>Cancel</Button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setWaiving({ id: row.id, reason: "" })} className="justify-self-start text-xs font-medium text-muted-foreground underline-offset-4 hover:text-strong hover:underline">
                    Doesn&rsquo;t apply here? Waive it with a reason
                  </button>
                )
              ) : null}
            </InheritedField>
          ))}
          {rows.length === 0 ? <p className="text-sm text-muted-foreground">The company default has no requirements yet.</p> : null}
        </section>
      ) : null}

      <section className="grid gap-2" aria-label={inherits ? "Added for this standard" : "Requirements"}>
        <h3 className="text-sm font-semibold text-strong">{inherits ? "Added for this standard" : "Requirements"}</h3>
        {own.length === 0 ? <p className="text-sm text-muted-foreground">{inherits ? "Nothing added. The company default applies as shown above." : "No requirements yet. Add one below."}</p> : null}
        <ul className="grid gap-2">
          {own.map((r) => (
            <li key={r.id} className="rounded-xl border border-border bg-card p-3">
              <RequirementCard r={r} editable={editable} onChange={(patch) => setDraft(updateOwn(reqs, r.id, patch))} onRemove={() => setDraft(reqs.filter((x) => x.id !== r.id))} />
            </li>
          ))}
        </ul>
      </section>

      {editable ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => addRequirement({ kind: "required_evidence", label: "At least 2 after photos", level: "required", responsible: "crew", phase: "completion", evidence: { photoKind: "after", minPhotos: 2 } })}>Add a photo requirement</Button>
          <Button size="sm" variant="outline" onClick={() => addRequirement({ kind: "inspection", label: "A manager looks over the record", level: "advisory", responsible: "office", phase: "after" })}>Add an inspection</Button>
        </div>
      ) : null}

      {editable && changed ? <ChangeReview changes={changes} affects={["Saving keeps this a draft. Publishing applies it to visits scheduled after that; visits already held to an earlier version keep it"]} communication={[]} approvals={role === "owner" ? [] : ["The Owner publishes standards."]} /> : null}

      {editable ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" loading={busy} disabled={!changed} onClick={() => run(async () => { await save({ companyId, standardId, name: name ?? standard.name, requirements: reqs }); setDraftState(null); setName(null); setSaved(true); })}>Save draft</Button>
          {role === "owner" ? <Button size="sm" variant="secondary" loading={busy} onClick={() => run(async () => { await save({ companyId, standardId, name: name ?? standard.name, requirements: reqs }); await publish({ companyId, standardId }); onDone(); })}>Publish</Button> : <span className="self-center text-xs text-muted-foreground">The Owner publishes.</span>}
          <Button size="sm" variant="ghost" loading={busy} onClick={() => void ask({ title: "Discard this draft?", body: `Draft v${standard.version} of ${standard.name} is deleted, with its changes. The published version, if there is one, stays as it is.`, confirmLabel: "Discard draft", cancelLabel: "Keep the draft", tone: "danger", action: async () => { await discard({ companyId, standardId }); onDone(); } })}>Discard draft</Button>
          <span role="status" aria-live="polite" className="self-center text-xs text-muted-foreground">
            {busy ? "Saving…" : error && changed ? "Not saved. Your changes are still here." : changed ? "You have unsaved changes." : saved ? "Draft saved. Publish it to use it on visits." : ""}
          </span>
        </div>
      ) : null}
      <FormError message={error} />
      {leave}
      {confirming}
    </div>
  );
}

export function QualityStandardsScreen() {
  const { companyId, timezone, role } = useCompany();
  const now = useNow();
  const data = useStableQuery(api.quality.standards, { companyId });
  const create = useMutation(api.quality.createDraft);
  const { busy, error, run } = useRun();
  const [editing, setEditing] = useState<Id<"qualityStandards"> | null>(null);
  const [service, setService] = useState("");
  const manage = role !== "office";
  const companyDraft = Boolean(data?.groups.some((g) => g.key === "company" && g.draft));
  return (
    <>
      <PageHeader title="Standards" lead="What successful service means for your company. Templates are starting points you edit; nothing here is presented as an industry rule." />
      {data === undefined ? (
        <Skeleton className="h-48 rounded-2xl" aria-busy="true" />
      ) : (
        <div className="grid gap-5">
          <p className="rounded-lg bg-muted/70 px-4 py-3 text-sm text-pretty text-foreground">
            <span className="font-medium text-strong">How standards combine. </span>From least to most specific: {data.precedence.join(" → ")}. A more specific standard uses the company default as it is, unless you customize a requirement, waive it with a reason, or add one. Each review shows which standard every requirement came from, as of the visit&rsquo;s start.
          </p>
          <Panel flush title="Your standards">
            <div className="divide-y divide-border">
              {data.groups.length ? data.groups.map((g) => (
                <div key={g.key} className="grid gap-2 px-4 py-3.5 sm:px-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <span className="block text-sm font-semibold text-strong">{g.name}</span>
                      <span className="block text-xs text-muted-foreground">{g.levelWords}{g.target ? `: ${g.target}` : ""}{g.current ? ` · v${g.current.version}, ${g.current.requirements} requirements, published ${g.current.publishedAt ? whenLabel(g.current.publishedAt, now, timezone) : ""}` : " · not published"}</span>
                    </span>
                    <span className="flex gap-2">
                      {g.draft ? <Button size="sm" variant="outline" onClick={() => setEditing(g.draft!.id)}>Edit draft v{g.draft.version}</Button> : null}
                      {g.current && !g.draft && manage ? <Button size="sm" variant="ghost" loading={busy} onClick={() => run(async () => { const r = await create({ companyId, level: g.level, ref: g.level === "company" ? undefined : g.key.slice(g.key.indexOf(":") + 1), name: g.name }); setEditing(r.standardId); })}>New version</Button> : null}
                      {g.current ? <Button size="sm" variant="ghost" onClick={() => setEditing(g.current!.id)}>View</Button> : null}
                    </span>
                  </div>
                  <details className="text-xs text-muted-foreground">
                    <summary className="cursor-pointer">Version history ({g.history.length})</summary>
                    <ul className="mt-1 grid gap-0.5">{g.history.map((h) => <li key={h.id}>v{h.version} · {h.status}{h.publishedAt ? ` · from ${whenLabel(h.publishedAt, now, timezone)}` : ""}{h.endedAt ? ` until ${whenLabel(h.endedAt, now, timezone)}` : ""}{h.changeNote ? ` · ${h.changeNote}` : ""}</li>)}</ul>
                  </details>
                  {editing && g.history.some((h) => h.id === editing) ? <StandardEditor standardId={editing} parentId={data.groups.find((x) => x.key === "company")?.current?.id ?? null} onDone={() => setEditing(null)} /> : null}
                </div>
              )) : <div className="p-4 sm:p-5"><EmptyState art="standard" title="No standard yet" detail="Until a company standard is published, visits are reviewed against what is already on record: the checklist, and Dispatch's photo counts. Start from a template below." /></div>}
            </div>
          </Panel>
          {manage ? (
            <PageSection title="Start from a template" lead={companyDraft ? "A company draft is open above. Publish or finish it before starting from another template." : "Each one is a starting point you edit before anything is published."}>
              <div className="grid gap-3 md:grid-cols-2">
                {data.templates.map((t) => (
                  <div key={t.id} className="grid content-start gap-2 rounded-xl border border-border bg-card p-4">
                    <p className="text-sm font-semibold text-strong">{t.name}</p>
                    <p className="text-xs text-muted-foreground">{t.lead}</p>
                    <ul className="list-disc pl-4 text-xs text-foreground">{t.requirements.map((r) => <li key={r.id}>{r.label} <span className="text-muted-foreground">({r.level})</span></li>)}</ul>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" loading={busy} disabled={companyDraft} onClick={() => run(async () => { const r = await create({ companyId, level: "company", template: t.id, name: t.name }); setEditing(r.standardId); })}>Use as the company default</Button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap items-end gap-2">
                <Field label="A service-specific standard">
                  <TextInput value={service} onChange={(e) => setService(e.target.value)} placeholder="Deep clean" />
                </Field>
                <Button size="sm" variant="outline" loading={busy} disabled={!service.trim()} onClick={() => run(async () => { const r = await create({ companyId, level: "service", ref: service.trim(), name: `${service.trim()} standard` }); setEditing(r.standardId); setService(""); })}>Create</Button>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">Use the service&rsquo;s name as it appears on visits. Property and client standards are created from the property&rsquo;s or client&rsquo;s page; a visit exception from the visit.</p>
            </PageSection>
          ) : null}
          <FormError message={error} />
        </div>
      )}
    </>
  );
}
