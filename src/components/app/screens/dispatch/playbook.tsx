"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useMemo, useState } from "react";

import { ChecklistEditor, HowItWorks, PlaybookHistory, PlaybookSections, StepFact, WorkflowSteps, WorkflowView, type PlaybookFlow, type WorkflowStep } from "@/components/app/agentic";
import { onVioletQuiet } from "@/components/app/one-answer";
import { CalendarCheckIcon, Hand, HistoryIcon, HouseIcon, Link2, MessagesSquare, ShieldCheck, Users, Workflow as WorkflowIcon, type LucideIcon } from "@/components/icons";
import { ScopeArea } from "@/components/checklists/areas";
import { checklistProblems, checklistRules, checklistSummary, flattenChecklist, groupChecklist, minutesWords, newAreaId, type ChecklistSection } from "@/lib/app/agentic";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { PermissionRow, type Action } from "@/components/app/screens/agent-permissions";
import { useUnsavedWarning } from "@/components/app/settings/save-bar";
import { Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { coverFlow, type CoverInputs } from "@/lib/app/dispatch-flows";
import { linkTo } from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import { CATEGORY_LABELS } from "../../../../../convex/lib/services/spec";
import { Checkbox, Select } from "@/components/ui/selection";
import { CalloutWorkflow } from "./callout-workflow";
import { ResidentialPlaybook } from "./residential-playbook";
import { NumberField } from "@/components/ui/fields";

type Policy = FunctionReturnType<typeof api.dispatchOps.policy>;
type Settings = FunctionReturnType<typeof api.dispatch.settings>;

const SECTIONS = [
  { id: "assignment", label: "Assignment Rules" },
  { id: "coverage", label: "Coverage & Escalations" },
  { id: "day-of", label: "Day-of Requirements" },
  { id: "communication", label: "Communication" },
  { id: "permissions", label: "Permissions" },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];
const SECTION_ICON: Record<SectionId, LucideIcon> = { assignment: Users, coverage: ShieldCheck, "day-of": CalendarCheckIcon, communication: MessagesSquare, permissions: Hand };

/** Which Dispatch permissions each section shows next to its settings. */
const SECTION_ACTIONS: Record<SectionId, string[]> = {
  assignment: ["dispatch.request_acceptance", "dispatch.send_replacement_offer", "dispatch.override_time_between_jobs"],
  coverage: ["dispatch.run_backup_coverage", "dispatch.broadcast_offer", "dispatch.reassign_confirmed_visit", "dispatch.request_urgent_hire"],
  "day-of": ["dispatch.send_reminder", "dispatch.declare_no_show", "dispatch.close_visit"],
  communication: ["dispatch.act_on_cleaner_reply", "dispatch.notify_running_late"],
  permissions: [],
};

type NumberKey = "weeklyHoursMark" | "offerWindowMinutes" | "travelBufferMinutes" | "lookAheadDays" | "broadcastSize" | "backupOfferWindowMinutes" | "reminderLeadMinutes" | "contactAfterMinutes" | "alertAfterMinutes" | "noShowAfterMinutes" | "jobAccessGraceHours" | "beforePhotosRequired" | "afterPhotosRequired" | "leadPremiumPercent";
type Row = { key: NumberKey; label: string; unit: string; hint: string };

const ROWS: Record<Exclude<SectionId, "communication" | "permissions">, Row[]> = {
  assignment: [
    { key: "offerWindowMinutes", label: "Time a cleaner has to answer an offer", unit: "minutes", hint: "After this the offer expires and the next cleaner is asked. Never later than the visit’s start." },
    { key: "lookAheadDays", label: "How far ahead Dispatch staffs visits", unit: "days", hint: "Visits further out wait until they come into view." },
    { key: "travelBufferMinutes", label: "Time kept free between a cleaner’s visits", unit: "minutes", hint: "A fixed allowance, not a measured drive. The drive can be added for visits at homes." },
    { key: "leadPremiumPercent", label: "Extra pay for the lead of a crew", unit: "%", hint: "On top of what the lead would otherwise get. Only on visits that need more than one cleaner." },
    { key: "weeklyHoursMark", label: "Tell me when a shift would take a cleaner past", unit: "hours a week", hint: "Sunday to Saturday, from recorded and booked time. A planning warning, not a payroll or overtime decision. 0 turns it off." },
  ],
  coverage: [
    { key: "backupOfferWindowMinutes", label: "Time a cleaner has to answer a cover offer", unit: "minutes", hint: "When a place lost its cleaner close to the visit." },
    { key: "broadcastSize", label: "Cleaners asked at once for one open place", unit: "cleaners", hint: "Only when asking several at once is on. The first to accept gets the place; it never fills more places than are open." },
  ],
  "day-of": [
    { key: "reminderLeadMinutes", label: "When the reminder goes out", unit: "minutes before", hint: "It says when the job is. It never says the cleaner is on the way." },
    { key: "contactAfterMinutes", label: "Ask a cleaner who has not checked in", unit: "minutes after the window", hint: "Step one: a text asking them to check in, send an ETA, or say they cannot come." },
    { key: "alertAfterMinutes", label: "Alert a person", unit: "minutes after the window", hint: "Step two: a task to call the cleaner. Not a no-show yet." },
    { key: "noShowAfterMinutes", label: "A no-show can be declared", unit: "minutes after the window", hint: "Step three. Dispatch declares it only if allowed below and the cleaner was actually reached; otherwise a person confirms." },
    { key: "beforePhotosRequired", label: "Before photos required", unit: "photos", hint: "Needed before a cleaner can submit the visit as done." },
    { key: "afterPhotosRequired", label: "After photos required", unit: "photos", hint: "Needed before a cleaner can submit the visit as done." },
    { key: "jobAccessGraceHours", label: "How long a job link works after the visit ends", unit: "hours", hint: "For late photos and the completion report. Reassigning a cleaner closes their link at once." },
  ],
};

const SETTINGS_KEYS: NumberKey[] = ["offerWindowMinutes", "travelBufferMinutes", "lookAheadDays"];

function Health({ policy }: { policy: Policy }) {
  const { companyId } = useCompany();
  const readiness = useQuery(api.compliance.readiness, { companyId });
  const sms = readiness?.operations.find((operation) => operation.key === "sms");
  const settings = linkTo("settings");
  const rows = [
    {
      label: "Texting",
      state: sms === undefined ? "Checking" : sms.state === "ready" ? "Ready" : sms.label,
      ok: sms?.state === "ready",
      detail: sms && sms.state !== "ready" ? sms.blockers.map((blocker) => blocker.words).join(" ") : null,
    },
    {
      label: "Text provider",
      state: policy.messaging === null ? "Not connected: texts are recorded as not sent" : policy.messaging === "mock" ? "Test mode: texts are recorded, not delivered" : `Connected (${policy.messaging})`,
      ok: policy.messaging !== null && policy.messaging !== "mock",
      detail: null,
    },
    { label: "Cleaner links", state: policy.linksReady ? "Can be issued" : "Not set up: no link can be issued or opened", ok: policy.linksReady, detail: null },
  ];
  return (
    <Panel title="What Dispatch can reach">
      <ul className="grid gap-2 text-sm">
        {rows.map((row) => (
          <li key={row.label} className="grid gap-0.5">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-strong">{row.label}</span>
              <Badge variant={row.ok ? "success" : "warning"} size="sm">
                {row.state}
              </Badge>
            </span>
            {row.detail ? <span className="text-xs leading-relaxed text-muted-foreground">{row.detail}</span> : null}
          </li>
        ))}
      </ul>
      {settings ? (
        <p className="mt-3 text-xs text-muted-foreground">
          Texting setup is in{" "}
          <Link href={`${settings}/messaging`} className="font-medium text-brand-300 underline-offset-4 hover:underline">
            Settings › Email &amp; texting
          </Link>
          .
        </p>
      ) : null}
    </Panel>
  );
}

function NumbersForm({ section, policy, settings, canEdit, coverLevels }: { section: Exclude<SectionId, "communication" | "permissions">; policy: Policy; settings: Settings; canEdit: boolean; coverLevels: CoverInputs["levels"] }) {
  const { companyId } = useCompany();
  const saveRules = useMutation(api.dispatchOps.setRules);
  const { busy, error, run } = useRun();
  const current = (key: NumberKey) => String(SETTINGS_KEYS.includes(key) ? settings[key as "offerWindowMinutes"] : policy[key as Exclude<NumberKey, "offerWindowMinutes" | "travelBufferMinutes" | "lookAheadDays">]);
  const rows = ROWS[section];
  const [form, setForm] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((row) => [row.key, current(row.key)])));
  const [toggles, setToggles] = useState({ broadcastEnabled: policy.broadcastEnabled, sendBeforePhotoLink: policy.sendBeforePhotoLink, crewPayMode: policy.crewPayMode });
  const [saved, setSaved] = useState(false);
  const changed = rows.some((row) => form[row.key] !== current(row.key)) || toggles.broadcastEnabled !== policy.broadcastEnabled || toggles.sendBeforePhotoLink !== policy.sendBeforePhotoLink || toggles.crewPayMode !== policy.crewPayMode;
  const leave = useUnsavedWarning(canEdit && changed, undefined, "Dispatch's rules");
  return (
    <form
      className="@container grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(false);
        void run(async () => {
          const settingRows = rows.filter((row) => SETTINGS_KEYS.includes(row.key));
          const nextSettings = settingRows.some((row) => form[row.key] !== current(row.key))
            ? {
                offerWindowMinutes: Number(form.offerWindowMinutes ?? settings.offerWindowMinutes),
                travelBufferMinutes: Number(form.travelBufferMinutes ?? settings.travelBufferMinutes),
                lookAheadDays: Number(form.lookAheadDays ?? settings.lookAheadDays),
              }
            : undefined;
          const policyRows = rows.filter((row) => !SETTINGS_KEYS.includes(row.key) && form[row.key] !== current(row.key));
          const next: Record<string, number | boolean | string> = Object.fromEntries(policyRows.map((row) => [row.key, Number(form[row.key])]));
          if (section === "coverage" && toggles.broadcastEnabled !== policy.broadcastEnabled) next.broadcastEnabled = toggles.broadcastEnabled;
          if (section === "day-of" && toggles.sendBeforePhotoLink !== policy.sendBeforePhotoLink) next.sendBeforePhotoLink = toggles.sendBeforePhotoLink;
          if (section === "assignment" && toggles.crewPayMode !== policy.crewPayMode) next.crewPayMode = toggles.crewPayMode;
          // One call: timing and policy are saved together or not at all.
          if (nextSettings || Object.keys(next).length > 0) await saveRules({ companyId, ...(nextSettings ? { settings: nextSettings } : {}), ...(Object.keys(next).length > 0 ? { policy: next } : {}) });
          setSaved(true);
        });
      }}
    >
      {leave}
      {section === "assignment" ? (
        <Field label="How a crew is paid" hint="For cleaners paid a share of the job. Hourly cleaners are paid for their own hours either way. Every offer states the exact amount, and a person offering by hand can enter any pay.">
          <Select value={toggles.crewPayMode} onValueChange={(next) => setToggles((current) => ({ ...current, crewPayMode: (next ?? "") as Policy["crewPayMode"] }))} options={[{ value: "share_of_whole", label: "Each cleaner gets their share of the whole price" }, { value: "split_by_crew", label: "Their share is split across the cleaners the visit needs" }]} disabled={!canEdit} />
        </Field>
      ) : null}
      {section === "coverage" ? (
        <label className="flex items-start gap-2 text-sm text-strong">
          <Checkbox disabled={!canEdit} checked={toggles.broadcastEnabled} onCheckedChange={(checked) => setToggles((current) => ({ ...current, broadcastEnabled: checked }))} className="mt-1" />
          <span>
            Ask several cleaners at once for an open place
            <span className="block text-xs text-muted-foreground">Off: one offer per open place. On: Dispatch may ask up to the number below, only if its permission to broadcast allows it.</span>
          </span>
        </label>
      ) : null}
      {section === "day-of" ? (
        <label className="flex items-start gap-2 text-sm text-strong">
          <Checkbox disabled={!canEdit} checked={toggles.sendBeforePhotoLink} onCheckedChange={(checked) => setToggles((current) => ({ ...current, sendBeforePhotoLink: checked }))} className="mt-1" />
          <span>
            Text the photo page at check-in
            <span className="block text-xs text-muted-foreground">A second text with the before-photo page, sent once when the cleaner checks in.</span>
          </span>
        </label>
      ) : null}
      {section === "coverage" ? <CoverSequence minutes={form.backupOfferWindowMinutes} saved={policy.backupOfferWindowMinutes} broadcastEnabled={toggles.broadcastEnabled} broadcastSize={form.broadcastSize} levels={coverLevels} rule={policy.coverRule} /> : null}
      {section === "day-of" ? <NoCheckInLadder contact={form.contactAfterMinutes} alert={form.alertAfterMinutes} noShow={form.noShowAfterMinutes} /> : null}
      {section === "assignment" ? <CoverageWords offerMinutes={form.offerWindowMinutes} /> : null}
      <div className="grid gap-4 @lg:grid-cols-2">
        {rows.map((row) => {
          const limit = SETTINGS_KEYS.includes(row.key) ? settings.limits[row.key as "offerWindowMinutes"] : policy.limits[row.key as keyof Policy["limits"]];
          return (
            <Field key={row.key} label={row.label} hint={`${row.hint} ${limit ? `From ${limit.min} to ${limit.max}.` : ""}`}>
              <span className="flex items-center gap-2">
                <NumberField disabled={!canEdit} value={form[row.key]} onChange={(text) => setForm((current) => ({ ...current, [row.key]: text }))} className="w-28" />
                <span className="text-xs text-muted-foreground">{row.unit}</span>
              </span>
            </Field>
          );
        })}
      </div>
      <FormError message={error} />
      {canEdit ? (
        <div className="flex items-center gap-3">
          <Button type="submit" variant="primary" size="sm" loading={busy} disabled={!changed}>
            Save
          </Button>
          <span role="status" aria-live="polite" className={saved && !changed ? "text-xs text-success-foreground" : "text-xs text-muted-foreground"}>
            {busy ? "Saving…" : changed ? "You have unsaved changes." : saved ? "Saved. It applies from now on; offers already out keep what they said." : ""}
          </span>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Only the Owner changes these.</p>
      )}
    </form>
  );
}

/** What Dispatch does when a cleaner hasn't checked in, as the sequence it runs. Reads the values being edited. */
function noCheckInSteps({ contact, alert, noShow }: { contact: string; alert: string; noShow: string }): WorkflowStep[] {
  const after = (text: string) => (Number(text) > 0 ? `${minutesWords(Number(text))} after the arrival window opens` : "Enter a time below");
  const when = (text: string) => (Number(text) > 0 ? `After ${minutesWords(Number(text))}` : undefined);
  return [
    { id: "window", kind: "trigger", title: "Arrival window opens, no check-in", when: "First", summary: "Dispatch watches every visit that has started its window.", fixed: "Starts on its own for every scheduled visit." },
    { id: "ask", kind: "message", title: "Text the cleaner", when: when(contact), summary: after(contact), details: <StepFact label="What it says">Asks them to check in, send an ETA, or say they can’t come. See Communication for the exact words.</StepFact> },
    { id: "alert", kind: "person", title: "A person is alerted", when: when(alert), summary: after(alert), details: <StepFact label="What happens">A task to call the cleaner. It is not a no-show yet.</StepFact> },
    { id: "no-show", kind: "end", title: "A no-show can be declared", when: when(noShow), summary: after(noShow), details: <StepFact label="Who decides">Dispatch declares it only if its permission below allows it and the cleaner was reached. Otherwise a person confirms.</StepFact> },
  ];
}

function NoCheckInLadder(props: { contact: string; alert: string; noShow: string }) {
  return (
    <div className="rounded-xl border border-border bg-background p-3">
      <p className="mb-2 text-sm font-medium text-strong">When a cleaner hasn’t checked in</p>
      <WorkflowSteps steps={noCheckInSteps(props)} label="No check-in sequence" />
    </div>
  );
}

/**
 * What Dispatch does when a confirmed cleaner drops out, drawn from the values being edited and the permissions
 * as they stand. A list by default, a map on request: both read the same definition (lib/app/dispatch-flows).
 */
function CoverSequence({ minutes, saved, broadcastEnabled, broadcastSize, levels, rule }: { minutes: string; saved: number; broadcastEnabled: boolean; broadcastSize: string; levels: CoverInputs["levels"]; rule?: Policy["coverRule"] }) {
  const answerMinutes = Number(minutes) > 0 ? Number(minutes) : saved;
  const size = Number(broadcastSize) > 0 ? Number(broadcastSize) : 1;
  // The owner's published callout rule, while Workflows are on. The Workflows section edits it.
  const hasRule = rule !== null && rule !== undefined;
  const withinHours = rule?.withinHours ?? null;
  const maxAttempts = rule?.maxAttempts ?? null;
  const careUpdate = rule?.careUpdate === true;
  const flow = useMemo(
    () => coverFlow({ backupOfferWindowMinutes: answerMinutes, broadcastEnabled, broadcastSize: size, levels, rule: hasRule ? { withinHours, maxAttempts, careUpdate } : null }),
    [answerMinutes, broadcastEnabled, size, levels, hasRule, withinHours, maxAttempts, careUpdate],
  );
  return (
    <div className="rounded-xl border border-border bg-background p-3">
      <p className="mb-2 text-sm font-medium text-strong">When a confirmed cleaner drops out</p>
      <WorkflowView flow={flow} label="Cover sequence" />
      {rule ? <p className="mt-2 text-xs text-muted-foreground">Includes your published callout workflow (revision {rule.revision}). Change it under Workflows.</p> : null}
    </div>
  );
}

/**
 * The way a drop-out usually goes, as a line of steps, from the same definition the cover sequence draws in full: who is
 * found, the offer, and where it comes to a person. Every other way forward is in the sequence itself, under Coverage.
 */
const COVER_LINE = ["lost", "find", "approve", "offer", "care", "you"];
const COVER_WHEN: Record<string, string> = { lost: "First", find: "At once", approve: "Then", offer: "Next", care: "Once covered", you: "If nobody can" };
function coverLine(policy: Policy, levels: CoverInputs["levels"]): WorkflowStep[] {
  const rule = policy.coverRule ? { withinHours: policy.coverRule.withinHours ?? null, maxAttempts: policy.coverRule.maxAttempts ?? null, careUpdate: policy.coverRule.careUpdate === true } : null;
  const flow = coverFlow({ backupOfferWindowMinutes: policy.backupOfferWindowMinutes, broadcastEnabled: policy.broadcastEnabled, broadcastSize: policy.broadcastSize, levels, rule });
  return COVER_LINE.flatMap((id) => flow.steps.filter((step) => step.id === id)).map((step) => ({ ...step, when: COVER_WHEN[step.id] }));
}

/** Preferred, offered and confirmed are different things; the screen says which is which. */
function CoverageWords({ offerMinutes }: { offerMinutes: string }) {
  const rows = [
    { term: "Preferred", words: "A cleaner the client or you would like. A wish, not an assignment." },
    { term: "Offered", words: `Asked to take the visit. Expires after ${Number(offerMinutes) > 0 ? minutesWords(Number(offerMinutes)) : "the time below"} without an answer; then the next cleaner is asked.` },
    { term: "Confirmed", words: "Accepted. Only this counts as covered." },
  ];
  return (
    <dl className="grid gap-2 rounded-xl border border-border bg-background p-3 text-sm sm:grid-cols-3">
      {rows.map((row) => (
        <div key={row.term} className="min-w-0">
          <dt className="font-medium text-strong">{row.term}</dt>
          <dd className="text-xs text-muted-foreground">{row.words}</dd>
        </div>
      ))}
    </dl>
  );
}

function Permissions({ keys, canEdit, all }: { keys: string[] | "all"; canEdit: boolean; all: { actions: Action[] & { agent?: string }[]; personOnly: readonly { key: string; label: string }[] } }) {
  const actions = (all.actions as (Action & { agent: string })[]).filter((action) => (keys === "all" ? action.agent === "dispatch" : keys.includes(action.key)));
  if (actions.length === 0) return null;
  return (
    <div>
      <p className="text-sm font-medium text-strong">What Dispatch may do on its own</p>
      <p className="text-xs text-muted-foreground">Off: it does not. Propose: it prepares, you decide. Execute and report: it acts and tells you. Execute: it acts, and it is in the history.</p>
      <ul className="mt-1 divide-y divide-border">
        {actions.map((action) => (
          <PermissionRow key={action.key} action={action} canEdit={canEdit} />
        ))}
      </ul>
    </div>
  );
}

type Template = FunctionReturnType<typeof api.dispatchOps.checklistTemplates>[number];

/** Which checklist this is, when a name isn't enough: the kind of work its published service is for, or that it goes by name alone. */
function aboutTemplate(template: Template, all: readonly Template[]): string {
  const kind = (row: Template) => (row.service ? `${CATEGORY_LABELS[row.service.category]}${row.service.status === "archived" ? ", archived" : ""}` : "By service name");
  const twins = all.filter((row) => row.serviceType.trim().toLowerCase() === template.serviceType.trim().toLowerCase() && kind(row) === kind(template));
  // Two services with one name for one kind of work: the first task tells them apart.
  return twins.length > 1 ? `${kind(template)}, starts with “${template.items[0]?.label ?? ""}”` : kind(template);
}

/** A checklist's rooms as the crew's cards show them, to read. */
function AreaPreview({ sections, base }: { sections: readonly ChecklistSection[]; base: string }) {
  const filled = sections.map((section) => ({ ...section, items: section.items.filter((item) => item.label.trim()) })).filter((section) => section.items.length);
  return (
    <div className="mt-2 grid gap-3 @container">
      {filled.map((section, index) => (
        <div key={section.id ?? index} className="grid gap-1.5">
          <ScopeArea index={index + 1} id={`${base}-area-${index + 1}`} name={section.name.trim() || "General"} tasks={section.items.map((item) => item.label)} photos={new Set(section.items.flatMap((item, at) => (item.requiresPhoto ? [at] : [])))} heading="h4" />
          {section.confirm ? <p className="px-1 text-xs text-muted-foreground">Needs before and after photos, and the crew lead confirms it.</p> : section.photos ? <p className="px-1 text-xs text-muted-foreground">Needs its own before and after photos.</p> : null}
        </div>
      ))}
    </div>
  );
}

function Templates({ canEdit }: { canEdit: boolean }) {
  const { companyId } = useCompany();
  const templates = useQuery(api.dispatchOps.checklistTemplates, { companyId });
  const save = useMutation(api.dispatchOps.setChecklistTemplate);
  const retire = useMutation(api.dispatchOps.retireChecklistTemplate);
  const { busy, error, run } = useRun();
  // Rooms and tasks, edited as rows. An edit carries the record it was opened from: a service's name alone can't say
  // which checklist is meant when two services share it.
  const [editing, setEditing] = useState<{ templateId?: Template["templateId"]; serviceType: string; about: string | null; sections: ChecklistSection[]; version: number } | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const isNew = editing !== null && editing.templateId === undefined;
  const problems = editing ? [...(editing.serviceType.trim() ? [] : ["Name the service this checklist is for."]), ...checklistProblems(editing.sections)] : [];
  return (
    <div className="grid gap-3">
      <div>
        <p className="text-sm font-medium text-strong">Checklists by service</p>
        <p className="text-xs leading-relaxed text-muted-foreground">New visits start with their service’s checklist. A saved change applies to visits scheduled after it; visits already scheduled keep theirs.</p>
      </div>
      {templates === undefined ? (
        <Skeleton className="h-16" />
      ) : templates.length === 0 && !editing ? (
        <p className="text-sm text-muted-foreground">No service has a checklist yet, so new visits start with none.</p>
      ) : (
        <ul className="grid gap-2">
          {templates.map((template) => {
            const summary = checklistSummary(template.items);
            const rooms = groupChecklist(template.items, template.areas);
            const about = aboutTemplate(template, templates);
            const open = shown === template.templateId;
            return (
              <li key={template.templateId} className={cn("rounded-xl border border-border bg-background px-3 py-2.5 text-sm", template.retired && "opacity-60")}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p>
                    <span className="font-medium text-strong">{template.serviceType}</span>
                    {about ? <span className="ms-2 inline-flex rounded-md bg-brand-500/10 px-1.5 py-0.5 text-2xs font-semibold text-brand-300">{about}</span> : null}
                    <span className="text-xs text-muted-foreground">
                      {" "}
                      · {summary.rooms} {summary.rooms === 1 ? "room" : "rooms"} · {summary.tasks} {summary.tasks === 1 ? "task" : "tasks"}
                      {summary.photos ? ` · ${summary.photos} with a photo` : ""}
                      {template.areas.length ? ` · ${template.areas.length} with ${template.areas.length === 1 ? "its" : "their"} own photos` : ""} · version {template.version}
                      {template.by ? ` · by ${template.by}` : ""}
                      {template.retired ? " · not used for new visits" : ""}
                    </span>
                  </p>
                  {canEdit ? (
                    <div className="flex gap-2">
                      <Button variant="outline" size="xs" onClick={() => setEditing({ templateId: template.templateId, serviceType: template.serviceType, about, sections: rooms, version: template.version })}>
                        {template.retired ? "Use again, edited" : "Edit checklist"}
                      </Button>
                      {!template.retired ? (
                        <Button variant="ghost" size="xs" disabled={busy} onClick={() => void run(() => retire({ companyId, templateId: template.templateId }))}>
                          Stop using
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                {open ? (
                  <AreaPreview sections={rooms} base={template.templateId} />
                ) : (
                  <div className="mt-1.5 grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
                    {rooms.map((room, index) => (
                      <p key={index}>
                        <span className="font-medium text-strong">{room.name || "General"}</span>: {room.items.map((item) => `${item.label}${item.requiresPhoto ? " (photo)" : ""}`).join(", ")}
                      </p>
                    ))}
                  </div>
                )}
                <div className="mt-1.5">
                  <Button type="button" variant="ghost" size="xs" aria-expanded={open} onClick={() => setShown(open ? null : template.templateId)}>
                    {open ? "Show as a list" : "Preview the areas"}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editing ? (
        <form
          className="grid gap-3 rounded-xl border border-brand-500/30 bg-card p-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (problems.length) return;
            void run(async () => {
              // An edit names the version it started from, so a save made over someone else's newer version is refused.
              await save({ companyId, ...(editing.templateId ? { templateId: editing.templateId } : {}), serviceType: editing.serviceType.trim(), items: flattenChecklist(editing.sections), areas: checklistRules(editing.sections), expectedVersion: editing.version });
              setEditing(null);
            });
          }}
        >
          <Field label="Service" hint={isNew ? "Matched to a visit’s service, ignoring capitals and spacing." : (editing.about ?? undefined)}>
            <TextInput value={editing.serviceType} onChange={(event) => setEditing({ ...editing, serviceType: event.target.value })} required maxLength={80} readOnly={!isNew} />
          </Field>
          <ChecklistEditor sections={editing.sections} onChange={(sections) => setEditing({ ...editing, sections })} />
          <details className="rounded-xl border border-border bg-background px-3 py-2">
            <summary className="min-h-8 cursor-pointer text-sm font-medium text-strong">See it as the crew’s areas</summary>
            <AreaPreview sections={editing.sections} base="editing" />
          </details>
          {problems.length ? (
            <ul className="grid gap-0.5 text-xs text-warning-foreground">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          ) : null}
          <FormError message={error} />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" size="sm" loading={busy} disabled={problems.length > 0}>
              Save as a new version
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <span className="text-xs text-muted-foreground">Visits already scheduled keep their checklist.</span>
          </div>
        </form>
      ) : canEdit ? (
        <div>
          <Button variant="outline" size="sm" onClick={() => setEditing({ serviceType: "", about: null, sections: [{ id: newAreaId(), name: "Kitchen", items: [{ label: "", requiresPhoto: false }] }], version: 0 })}>
            Add a checklist for a service
          </Button>
        </div>
      ) : null}
      {!editing ? <FormError message={error} /> : null}
    </div>
  );
}

/** The field settings: who cleaners call in an emergency, what the customer's visit page asks them to prepare, and when a check-out counts as missing. */
function FieldSettings({ canEdit }: { canEdit: boolean }) {
  const { companyId } = useCompany();
  const current = useQuery(api.fieldOps.settings, { companyId });
  const save = useMutation(api.fieldOps.saveSettings);
  const { busy, error, run } = useRun();
  const [draft, setDraft] = useState<{ safetyPhone: string; emergencyGuidance: string; customerPrep: string; checkoutGraceHours: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const leave = useUnsavedWarning(canEdit && draft !== null, undefined, "the field settings");
  if (!current) return <Skeleton className="h-40 rounded-xl" />;
  const form = draft ?? { safetyPhone: current.safetyPhone ?? "", emergencyGuidance: current.emergencyGuidance ?? "", customerPrep: current.customerPrep ?? "", checkoutGraceHours: String(current.checkoutGraceHours) };
  const set = (key: keyof typeof form, value: string) => {
    setSaved(false);
    setDraft({ ...form, [key]: value });
  };
  return (
    <form
      className="grid gap-4 border-t border-border pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await save({ companyId, settings: { safetyPhone: form.safetyPhone || undefined, emergencyGuidance: form.emergencyGuidance || undefined, customerPrep: form.customerPrep || undefined, checkoutGraceHours: Number(form.checkoutGraceHours) || undefined } });
          setDraft(null);
          setSaved(true);
        });
      }}
    >
      {leave}
      <div>
        <p className="text-sm font-medium text-strong">In the field</p>
        <p className="text-xs text-muted-foreground">Shown to cleaners on their visit and to customers on their visit link.</p>
      </div>
      <Field label="Phone cleaners call in an emergency" hint="Shown with “Report an issue”. Leave empty to show only the guidance.">
        <TextInput type="tel" value={form.safetyPhone} onChange={(event) => set("safetyPhone", event.target.value)} disabled={!canEdit} maxLength={40} />
      </Field>
      <Field label="Emergency guidance" hint={`Empty uses: “${current.defaultEmergency}”`}>
        <TextArea value={form.emergencyGuidance} onChange={(event) => set("emergencyGuidance", event.target.value)} disabled={!canEdit} maxLength={1000} rows={3} />
      </Field>
      <Field label="How customers prepare for a visit" hint="On the customer’s visit link. Empty shows a short default.">
        <TextArea value={form.customerPrep} onChange={(event) => set("customerPrep", event.target.value)} disabled={!canEdit} maxLength={1000} rows={3} />
      </Field>
      <Field label="When a check-out counts as missing" hint="Hours after the visit should have ended. The session is flagged for a person; nothing is closed or deducted on its own.">
        <NumberField value={form.checkoutGraceHours} onChange={(text) => set("checkoutGraceHours", text)} aria-label="Hours" disabled={!canEdit} min={0.5} max={24} step={0.5} precision={1} suffix="hours" />
      </Field>
      <FormError message={error} />
      {canEdit ? (
        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" loading={busy} disabled={!draft}>
            Save
          </Button>
          <span role="status" aria-live="polite" className="text-xs text-muted-foreground">
            {busy ? "Saving…" : draft ? "You have unsaved changes." : saved ? "Saved." : ""}
          </span>
        </div>
      ) : null}
    </form>
  );
}

function Messages() {
  const { companyId } = useCompany();
  const samples = useQuery(api.dispatchOps.messageSamples, { companyId });
  return (
    <div className="grid gap-3">
      <div>
        <p className="text-sm font-medium text-strong">The texts cleaners receive</p>
        <p className="text-xs leading-relaxed text-muted-foreground">Worded exactly as they go out, shown here for an example visit. Each names the company and carries at most one link. They are kept short and factual. The reminder and the questions for visits at homes can be worded under <a href="#homes" className="font-medium text-brand-300 underline-offset-4 hover:underline">Visits at homes</a>.</p>
      </div>
      {samples === undefined ? (
        <Skeleton className="h-32" />
      ) : (
        <ul className="grid gap-2 md:grid-cols-2">
          {samples.map((sample) => (
            <li key={sample.purpose} className="rounded-xl border border-border bg-background px-3 py-2.5">
              <p className="text-xs font-medium text-strong">{sample.purpose}</p>
              <p className="text-2xs text-muted-foreground">{sample.when}</p>
              <p className="mt-1.5 rounded-lg bg-muted px-2.5 py-2 text-xs leading-relaxed text-strong">{sample.body.replace("{link}", "https://…/c/…")}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Playbook: how Dispatch works for this company, in five parts. Every value is the Owner's; the Owner
 * changes them, everyone else can read them. What Dispatch can reach is shown next to the settings it
 * affects, so a setting is never read as working when the connection behind it is not.
 */
export function PlaybookScreen() {
  const { companyId, role } = useCompany();
  const policy = useQuery(api.dispatchOps.policy, { companyId });
  const settings = useQuery(api.dispatch.settings, { companyId });
  const permissions = useQuery(api.permissions.list, { companyId });
  const owner = role === "owner";
  const homes = useQuery(api.dispatchPlaybook.view, { companyId });
  const ready = policy && settings && permissions;
  const levelOf = (key: string) => permissions?.actions.find((action) => action.key === key)?.level;
  const coverLevel = levelOf("dispatch.run_backup_coverage");
  const broadcastLevel = levelOf("dispatch.broadcast_offer");
  const urgentHireLevel = levelOf("dispatch.request_urgent_hire");
  const coverLevels = useMemo(() => ({ cover: coverLevel, broadcast: broadcastLevel, urgentHire: urgentHireLevel }), [coverLevel, broadcastLevel, urgentHireLevel]);

  const body = (section: SectionId) => {
    if (!ready) return <Skeleton className="h-64 rounded-2xl" />;
    return (
      <Panel>
        <div className="grid gap-6">
          {homes?.applied?.on && (section === "assignment" || section === "coverage" || section === "day-of") ? (
            <p className="rounded-xl border border-border bg-muted px-3 py-2 text-sm text-muted-foreground">
              Visits at homes follow your Residential playbook for the values it sets. These are for every other visit.{" "}
              <a href="#homes" className="font-medium text-brand-300 underline-offset-4 hover:underline">
                Open Visits at homes
              </a>
            </p>
          ) : null}
          {section === "assignment" || section === "coverage" || section === "day-of" ? <NumbersForm section={section} policy={policy} settings={settings} canEdit={owner} coverLevels={coverLevels} /> : null}
          {section === "day-of" ? <Templates canEdit={role !== "office"} /> : null}
          {section === "day-of" ? <FieldSettings canEdit={owner} /> : null}
          {section === "communication" ? <Messages /> : null}
          {section !== "permissions" ? (
            <div className="border-t border-border pt-4">
              <Permissions keys={SECTION_ACTIONS[section]} canEdit={owner} all={permissions} />
            </div>
          ) : (
            <>
              <Permissions keys="all" canEdit={owner} all={permissions} />
              <div className="border-t border-border pt-4">
                <p className="text-sm font-medium text-strong">Always a person</p>
                <p className="text-xs text-muted-foreground">No agent can be allowed to do these, at any level.</p>
                <ul className="mt-2 grid gap-1 text-sm text-strong">
                  {permissions.personOnly.map((entry) => (
                    <li key={entry.key}>· {entry.label}</li>
                  ))}
                </ul>
              </div>
              <p className="text-xs text-muted-foreground">{permissions.pausedAgents.includes("dispatch") ? "Dispatch is paused: it does nothing on its own until resumed, whatever is set here." : "Pausing Dispatch stops all of this at once, from the Dispatch overview."}</p>
            </>
          )}
          {!owner ? <p className="text-xs text-muted-foreground">Only the Owner changes the Playbook{role === "manager" ? ". Managers can change checklists" : ""}.</p> : null}
        </div>
      </Panel>
    );
  };

  const flows: PlaybookFlow[] = ready
    ? [
        { id: "cover", label: "A cleaner drops out", title: "When a cleaner drops out", steps: coverLine(policy, coverLevels), note: policy.coverRule ? <>Includes your published callout workflow (revision {policy.coverRule.revision}). <a href="#workflows">Open Workflows</a></> : undefined, action: <a href="#coverage" className={onVioletQuiet}>Every way it can go</a> },
        { id: "check-in", label: "No check-in", title: "When a cleaner hasn’t checked in", steps: noCheckInSteps({ contact: String(policy.contactAfterMinutes), alert: String(policy.alertAfterMinutes), noShow: String(policy.noShowAfterMinutes) }), action: <a href="#day-of" className={onVioletQuiet}>Change these times</a> },
      ]
    : [];
  const DETAIL: Record<SectionId, string> = {
    assignment: ready ? `${minutesWords(settings.offerWindowMinutes)} to answer an offer, staffed ${settings.lookAheadDays} days ahead` : "Who is asked, and for how long",
    coverage: ready ? `${minutesWords(policy.backupOfferWindowMinutes)} to answer a cover offer` : "What happens when someone drops out",
    "day-of": "Check-in times and checklists by service",
    communication: "Every text a cleaner receives",
    permissions: "What Dispatch may do without asking",
  };
  return (
    <PlaybookSections
      label="Dispatch Playbook"
      how={
        <HowItWorks
          does={["Offers each visit to the cleaners who fit it, and staffs days ahead", "Finds cover when a confirmed cleaner drops out", "Watches check-ins and texts a cleaner who hasn’t arrived"]}
          comesToYou={["A visit nobody can take", "A cleaner who still hasn’t checked in", "Anything its permissions leave to a person"]}
        />
      }
      sections={[
        { id: "steps", label: "Step by step", flows, content: ready ? undefined : <Skeleton className="h-64 rounded-[1.75rem]" /> },
        { id: "homes", aliases: ["residential"], label: "Visits at homes", icon: HouseIcon, detail: homes ? (homes.applied?.on ? "Your Residential playbook is on" : "A ready set of rules to look over") : "Rules for homes only", badge: homes ? (homes.applied?.on ? "On" : "Off") : undefined, group: "everyday" as const, content: <ResidentialPlaybook /> },
        ...SECTIONS.map((section) => ({ id: section.id, label: section.label, icon: SECTION_ICON[section.id], detail: DETAIL[section.id], group: section.id === "permissions" ? ("detailed" as const) : ("everyday" as const), content: body(section.id) })),
        { id: "reach", label: "Connections", icon: Link2, detail: "What Dispatch can reach right now", group: "detailed" as const, content: policy ? <Health policy={policy} /> : <Skeleton className="h-40 rounded-2xl" /> },
        { id: "workflows", label: "Workflows", icon: WorkflowIcon, detail: "Your own rules for a callout", group: "detailed" as const, content: <CalloutWorkflow /> },
        { id: "history", label: "Change history", icon: HistoryIcon, detail: "Who changed what, and when", group: "detailed" as const, content: <Panel title="Change history"><PlaybookHistory agent="dispatch" /></Panel> },
      ]}
    />
  );
}
