"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { PermissionRow, type Action } from "@/components/app/screens/agent-permissions";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { linkTo } from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import { Select, SwitchRow } from "@/components/ui/selection";
import { AskAbout, ChangeReview, DetailedControls, DetailSection, minutesWords, SaveState, Workflow, type WorkflowStepSpec } from "@/components/app/guided";
import { StickyBar } from "@/components/app/layout";
import { ChecklistTemplates } from "./checklist-editor";
import { NumberField } from "@/components/ui/fields";

type Policy = FunctionReturnType<typeof api.dispatchOps.policy>;
type Settings = FunctionReturnType<typeof api.dispatch.settings>;

/** The permissions shown beside each part of the Playbook. Every Dispatch permission is also listed in full under Permissions. */
const COVERAGE_ACTIONS = ["dispatch.request_acceptance", "dispatch.send_replacement_offer", "dispatch.run_backup_coverage", "dispatch.broadcast_offer", "dispatch.reassign_confirmed_visit", "dispatch.request_urgent_hire"];
const DAY_OF_ACTIONS = ["dispatch.send_reminder", "dispatch.act_on_cleaner_reply", "dispatch.notify_running_late", "dispatch.declare_no_show", "dispatch.close_visit"];

type NumberKey = "offerWindowMinutes" | "travelBufferMinutes" | "lookAheadDays" | "broadcastSize" | "backupOfferWindowMinutes" | "reminderLeadMinutes" | "contactAfterMinutes" | "alertAfterMinutes" | "noShowAfterMinutes" | "jobAccessGraceHours" | "beforePhotosRequired" | "afterPhotosRequired" | "leadPremiumPercent";
type Row = { key: NumberKey; label: string; unit: string; hint: string };

const ROW_GROUPS: Record<"assignment" | "coverage" | "day-of", Row[]> = {
  assignment: [
    { key: "offerWindowMinutes", label: "Time a cleaner has to answer an offer", unit: "minutes", hint: "After this the offer expires and the next cleaner is asked. Never later than the visit’s start." },
    { key: "lookAheadDays", label: "How far ahead Dispatch staffs visits", unit: "days", hint: "Visits further out wait until they come into view." },
    { key: "travelBufferMinutes", label: "Time kept free between a cleaner’s visits", unit: "minutes", hint: "A fixed allowance. It is not a measured drive: travel time between properties is not looked up." },
    { key: "leadPremiumPercent", label: "Extra pay for the lead of a crew", unit: "%", hint: "On top of what the lead would otherwise get. Only on visits that need more than one cleaner." },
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

/** Every timing and limit, by key: its label, unit and help. */
const ROW: Record<NumberKey, Row> = Object.fromEntries(Object.values(ROW_GROUPS).flat().map((row) => [row.key, row])) as Record<NumberKey, Row>;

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
    <div>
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
    </div>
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

/** The field settings: who cleaners call in an emergency, what the customer's visit page asks them to prepare, and when a check-out counts as missing. */
function FieldSettings({ canEdit }: { canEdit: boolean }) {
  const { companyId } = useCompany();
  const current = useQuery(api.fieldOps.settings, { companyId });
  const save = useMutation(api.fieldOps.saveSettings);
  const { busy, error, run } = useRun();
  const [draft, setDraft] = useState<{ safetyPhone: string; emergencyGuidance: string; customerPrep: string; checkoutGraceHours: string } | null>(null);
  const [saved, setSaved] = useState(false);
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
          {saved ? <span className="text-xs text-muted-foreground">Saved.</span> : null}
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
        <p className="text-xs leading-relaxed text-muted-foreground">Worded exactly as they go out, shown here for an example visit. Each names the company and carries at most one link. They are fixed wording, kept short and factual; changing them is not built yet.</p>
      </div>
      {samples === undefined ? (
        <Skeleton className="h-32" />
      ) : (
        <ul className="grid gap-2 md:grid-cols-2">
          {samples.map((sample) => (
            <li key={sample.purpose} className="rounded-xl border border-border bg-background px-3 py-2.5">
              <p className="text-xs font-medium text-strong">{sample.purpose}</p>
              <p className="text-[11px] text-muted-foreground">{sample.when}</p>
              <p className="mt-1.5 rounded-lg bg-muted px-2.5 py-2 text-xs leading-relaxed text-strong">{sample.body.replace("{link}", "https://…/c/…")}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── The rules form: every timing and limit, edited from the workflow steps that use it ─────────────────

type Toggles = { broadcastEnabled: boolean; sendBeforePhotoLink: boolean; crewPayMode: Policy["crewPayMode"] };
const PAY_WORDS: Record<Policy["crewPayMode"], string> = { share_of_whole: "Each cleaner gets their share of the whole price", split_by_crew: "Their share is split across the cleaners the visit needs" };

function useRulesForm(policy: Policy, settings: Settings) {
  const current = (key: NumberKey) => String(SETTINGS_KEYS.includes(key) ? settings[key as "offerWindowMinutes"] : policy[key as Exclude<NumberKey, "offerWindowMinutes" | "travelBufferMinutes" | "lookAheadDays">]);
  const keys = Object.keys(ROW) as NumberKey[];
  const [form, setForm] = useState<Record<NumberKey, string>>(() => Object.fromEntries(keys.map((key) => [key, current(key)])) as Record<NumberKey, string>);
  const [toggles, setToggles] = useState<Toggles>({ broadcastEnabled: policy.broadcastEnabled, sendBeforePhotoLink: policy.sendBeforePhotoLink, crewPayMode: policy.crewPayMode });
  const changedKeys = keys.filter((key) => form[key] !== current(key));
  const changedToggles = (Object.keys(toggles) as (keyof Toggles)[]).filter((key) => toggles[key] !== policy[key]);
  const limit = (key: NumberKey) => (SETTINGS_KEYS.includes(key) ? settings.limits[key as "offerWindowMinutes"] : policy.limits[key as keyof Policy["limits"]]);
  const value = (key: NumberKey) => Number(form[key]);
  return { form, setForm, toggles, setToggles, current, changedKeys, changedToggles, limit, value, dirty: changedKeys.length + changedToggles.length > 0, reset: () => (setForm(Object.fromEntries(keys.map((key) => [key, current(key)])) as Record<NumberKey, string>), setToggles({ broadcastEnabled: policy.broadcastEnabled, sendBeforePhotoLink: policy.sendBeforePhotoLink, crewPayMode: policy.crewPayMode })) };
}
type RulesForm = ReturnType<typeof useRulesForm>;

/** One number, with its unit and allowed range, inside a workflow step. */
function NumberRow({ rules, k, canEdit }: { rules: RulesForm; k: NumberKey; canEdit: boolean }) {
  const row = ROW[k];
  const limit = rules.limit(k);
  return (
    <Field label={row.label} hint={`${row.hint}${limit ? ` From ${limit.min} to ${limit.max}.` : ""}`}>
      <span className="flex items-center gap-2">
        <NumberField disabled={!canEdit} value={rules.form[k]} onChange={(text) => rules.setForm((before) => ({ ...before, [k]: text }))} className="w-28" />
        <span className="text-xs text-muted-foreground">{row.unit}</span>
      </span>
    </Field>
  );
}

function coverageSteps(rules: RulesForm, canEdit: boolean): WorkflowStepSpec[] {
  const v = rules.value;
  const changed = (...keys: (NumberKey | keyof Toggles)[]) => keys.some((key) => rules.changedKeys.includes(key as NumberKey) || rules.changedToggles.includes(key as keyof Toggles));
  return [
    {
      id: "into-view",
      kind: "trigger",
      title: "A visit comes into view",
      summary: `Dispatch starts staffing a visit ${v("lookAheadDays")} ${v("lookAheadDays") === 1 ? "day" : "days"} before it. Visits further out wait.`,
      meta: `${v("lookAheadDays")} days ahead`,
      changed: changed("lookAheadDays"),
      controls: <NumberRow rules={rules} k="lookAheadDays" canEdit={canEdit} />,
    },
    {
      id: "who",
      kind: "action",
      title: "Choose who to ask",
      summary: "Only cleaners who are ready, qualified, in the area, available and free. A customer's preferred cleaner is asked first when they qualify.",
      fixed: (
        <>
          Selestial checks: ready for work, has the skills, works in the area, said they can work then, not on time off, and no overlapping job or one closer than {minutesWords(v("travelBufferMinutes"))} apart. Among those, it asks first a cleaner the customer prefers, then someone who has cleaned for this customer before, then the cleaner with the lighter day. A preferred cleaner is never booked without being asked. Distance isn&rsquo;t looked up.
        </>
      ),
      controls: <NumberRow rules={rules} k="travelBufferMinutes" canEdit={canEdit} />,
      changed: changed("travelBufferMinutes"),
    },
    {
      id: "offer",
      kind: "message",
      title: "Offer the visit",
      summary: `The cleaner gets a text with the visit and their pay, and has ${minutesWords(v("offerWindowMinutes"))} to answer. An offer isn't coverage until they accept.`,
      meta: minutesWords(v("offerWindowMinutes")),
      changed: changed("offerWindowMinutes"),
      controls: <NumberRow rules={rules} k="offerWindowMinutes" canEdit={canEdit} />,
    },
    {
      id: "next",
      kind: "wait",
      title: "No answer or a decline: ask the next cleaner",
      summary: rules.toggles.broadcastEnabled ? `Up to ${v("broadcastSize")} cleaners are asked at once for one open place. The first to accept gets it.` : "One offer at a time, in order, until someone accepts.",
      meta: rules.toggles.broadcastEnabled ? `${v("broadcastSize")} at once` : "One at a time",
      changed: changed("broadcastEnabled", "broadcastSize"),
      controls: (
        <>
          <SwitchRow title="Ask several cleaners at once" description="Only if Dispatch's permission to broadcast allows it. It never fills more places than are open." checked={rules.toggles.broadcastEnabled} onChange={(checked) => rules.setToggles((before) => ({ ...before, broadcastEnabled: checked }))} disabled={!canEdit} effect="on-save" dirty={changed("broadcastEnabled")} />
          {rules.toggles.broadcastEnabled ? <NumberRow rules={rules} k="broadcastSize" canEdit={canEdit} /> : null}
        </>
      ),
    },
    {
      id: "cover",
      kind: "message",
      title: "A place opens close to the visit",
      summary: `When a confirmed cleaner drops out, cover offers give each cleaner ${minutesWords(v("backupOfferWindowMinutes"))} to answer.`,
      meta: minutesWords(v("backupOfferWindowMinutes")),
      changed: changed("backupOfferWindowMinutes"),
      controls: <NumberRow rules={rules} k="backupOfferWindowMinutes" canEdit={canEdit} />,
    },
    {
      id: "you",
      kind: "person",
      title: "Still uncovered: it comes to you",
      summary: "When nobody eligible is left, or a step needs your approval, the visit appears in Needs attention with what was tried.",
      fixed: "Dispatch never confirms coverage a cleaner didn't accept, and never changes a cleaner's pay to fill a place.",
    },
  ];
}

function dayOfSteps(rules: RulesForm, canEdit: boolean): WorkflowStepSpec[] {
  const v = rules.value;
  const changed = (...keys: (NumberKey | keyof Toggles)[]) => keys.some((key) => rules.changedKeys.includes(key as NumberKey) || rules.changedToggles.includes(key as keyof Toggles));
  return [
    { id: "reminder", kind: "message", title: "Remind the cleaner", summary: `${minutesWords(v("reminderLeadMinutes"))} before the visit. It says when the job is, never that they're on the way.`, meta: `${minutesWords(v("reminderLeadMinutes"))} before`, changed: changed("reminderLeadMinutes"), controls: <NumberRow rules={rules} k="reminderLeadMinutes" canEdit={canEdit} /> },
    { id: "nudge", kind: "message", title: "No check-in: ask the cleaner", summary: `${minutesWords(v("contactAfterMinutes"))} after the arrival window, a text asks them to check in, send an arrival time, or say they can't come.`, meta: `+${minutesWords(v("contactAfterMinutes"))}`, changed: changed("contactAfterMinutes"), controls: <NumberRow rules={rules} k="contactAfterMinutes" canEdit={canEdit} /> },
    { id: "alert", kind: "person", title: "Still nothing: alert a person", summary: `${minutesWords(v("alertAfterMinutes"))} after the window, a task asks someone to call the cleaner. It isn't a no-show yet.`, meta: `+${minutesWords(v("alertAfterMinutes"))}`, changed: changed("alertAfterMinutes"), controls: <NumberRow rules={rules} k="alertAfterMinutes" canEdit={canEdit} /> },
    { id: "no-show", kind: "stop", title: "A no-show can be declared", summary: `From ${minutesWords(v("noShowAfterMinutes"))} after the window, only if Dispatch's permission allows it and the cleaner was reached. Otherwise a person confirms.`, meta: `+${minutesWords(v("noShowAfterMinutes"))}`, changed: changed("noShowAfterMinutes"), controls: <NumberRow rules={rules} k="noShowAfterMinutes" canEdit={canEdit} /> },
    {
      id: "done",
      kind: "action",
      title: "The cleaner reports the visit done",
      summary: `After the checklist, ${v("beforePhotosRequired")} before and ${v("afterPhotosRequired")} after ${v("afterPhotosRequired") === 1 ? "photo" : "photos"}, plus a photo for every task that requires one. Quality then reviews the visit.`,
      meta: `${v("beforePhotosRequired")} + ${v("afterPhotosRequired")} photos`,
      changed: changed("beforePhotosRequired", "afterPhotosRequired", "sendBeforePhotoLink"),
      controls: (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <NumberRow rules={rules} k="beforePhotosRequired" canEdit={canEdit} />
            <NumberRow rules={rules} k="afterPhotosRequired" canEdit={canEdit} />
          </div>
          <SwitchRow title="Text the photo page at check-in" description="A second text with the before-photo page, sent once when the cleaner checks in." checked={rules.toggles.sendBeforePhotoLink} onChange={(checked) => rules.setToggles((before) => ({ ...before, sendBeforePhotoLink: checked }))} disabled={!canEdit} effect="on-save" dirty={changed("sendBeforePhotoLink")} />
        </>
      ),
    },
  ];
}

function RulesSaveBar({ rules, policy }: { rules: RulesForm; policy: Policy }) {
  const { companyId } = useCompany();
  const saveRules = useMutation(api.dispatchOps.setRules);
  const { busy, error, run } = useRun();
  const [saved, setSaved] = useState(false);
  if (!rules.dirty && !saved && !error) return null;
  const changes = [
    ...rules.changedKeys.map((key) => ({ label: ROW[key].label, before: `${rules.current(key)} ${ROW[key].unit}`, after: `${rules.form[key]} ${ROW[key].unit}` })),
    ...rules.changedToggles.map((key) => ({
      label: key === "broadcastEnabled" ? "Ask several cleaners at once" : key === "sendBeforePhotoLink" ? "Text the photo page at check-in" : "How a crew is paid",
      before: key === "crewPayMode" ? PAY_WORDS[policy.crewPayMode] : policy[key] ? "On" : "Off",
      after: key === "crewPayMode" ? PAY_WORDS[rules.toggles.crewPayMode] : rules.toggles[key] ? "On" : "Off",
    })),
  ];
  const payChange = rules.changedKeys.includes("leadPremiumPercent") || rules.changedToggles.includes("crewPayMode");
  return (
    <StickyBar className="grid gap-3 rounded-2xl border border-border bg-card/95 px-4 py-3 shadow-[0_18px_40px_-24px_rgba(27,14,69,0.5)] backdrop-blur">
      {rules.dirty ? <ChangeReview title="Review your changes" changes={changes} affects={["Applies to work from now on. Offers already sent keep the time and pay they stated.", ...(payChange ? ["Changes what new offers pay. Cleaners see the exact amount on each offer before they accept."] : [])]} audience="none" /> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          loading={busy}
          disabled={!rules.dirty}
          onClick={() =>
            void run(async () => {
              const timing = rules.changedKeys.some((key) => SETTINGS_KEYS.includes(key)) ? { offerWindowMinutes: rules.value("offerWindowMinutes"), travelBufferMinutes: rules.value("travelBufferMinutes"), lookAheadDays: rules.value("lookAheadDays") } : undefined;
              const next: Record<string, number | boolean | string> = Object.fromEntries(rules.changedKeys.filter((key) => !SETTINGS_KEYS.includes(key)).map((key) => [key, rules.value(key)]));
              for (const key of rules.changedToggles) next[key] = rules.toggles[key];
              // One call: timing and policy are saved together or not at all.
              await saveRules({ companyId, ...(timing ? { settings: timing } : {}), ...(Object.keys(next).length ? { policy: next } : {}) });
              setSaved(true);
            })
          }
        >
          Save changes
        </Button>
        {rules.dirty ? (
          <Button variant="ghost" onClick={rules.reset} disabled={busy}>
            Undo changes
          </Button>
        ) : null}
        <SaveState state={busy ? "saving" : rules.dirty ? "unsaved" : "saved"} message={!rules.dirty && saved ? "Saved. Dispatch uses it from its next step." : undefined} />
        <div className="w-full empty:hidden">
          <FormError message={error} />
        </div>
      </div>
    </StickyBar>
  );
}

/**
 * Playbook: how Dispatch covers and runs visits, as two readable workflows, the checklists cleaners follow and
 * the texts they get. Pay, field details, permissions and connection checks are in Detailed controls. Every
 * value is the Owner's (Managers can change checklists). Everyone else can read them.
 */
export function PlaybookScreen() {
  const { companyId, role } = useCompany();
  const policy = useQuery(api.dispatchOps.policy, { companyId });
  const settings = useQuery(api.dispatch.settings, { companyId });
  const permissions = useQuery(api.permissions.list, { companyId });
  const ready = policy && settings && permissions;
  return (
    <>
      <PageHeader title="Playbook" lead="How Dispatch covers your visits and runs the day of service." actions={<AskAbout prompt="Explain what happens when a cleaner declines a visit." label="Ask about these rules" />} />
      {!ready ? <Skeleton className="h-64 rounded-2xl" /> : <PlaybookBody policy={policy} settings={settings} permissions={permissions} role={role} />}
    </>
  );
}

function PlaybookBody({ policy, settings, permissions, role }: { policy: Policy; settings: Settings; permissions: NonNullable<ReturnType<typeof useQuery<typeof api.permissions.list>>>; role: string }) {
  const owner = role === "owner";
  const rules = useRulesForm(policy, settings);
  const blocked = policy.messaging === null || policy.messaging === "mock" || !policy.linksReady;
  return (
    <div className="grid gap-5">
      {blocked ? (
        <p role="status" className="rounded-xl border border-warning/50 bg-warning/10 px-3.5 py-2.5 text-sm text-warning-foreground">
          {policy.messaging === null ? "Texts can't go out yet, so offers and reminders are recorded but not delivered." : policy.messaging === "mock" ? "Texting is in test mode: offers and reminders are recorded, not delivered." : "Cleaner links aren't set up, so offers can't include a link."}{" "}
          <a href="#diagnostics" className="font-medium underline underline-offset-2">
            See what to fix
          </a>
        </p>
      ) : null}
      <div className="grid items-start gap-5 @4xl/main:grid-cols-2">
        <Panel title="Covering a visit">
          <Workflow label="Covering a visit" steps={coverageSteps(rules, owner)} footer="A preferred cleaner, an offer and confirmed coverage are different: only an accepted offer counts as covered." />
        </Panel>
        <Panel title="The day of service">
          <Workflow label="The day of service" steps={dayOfSteps(rules, owner)} />
        </Panel>
      </div>
      {owner ? <RulesSaveBar rules={rules} policy={policy} /> : <p className="text-xs text-muted-foreground">Only the Owner changes these rules{role === "manager" ? ". Managers can change checklists" : ""}.</p>}

      <Panel title="Checklists by service">
        <p className="mb-3 text-xs text-muted-foreground">New visits for a service start with its checklist. A saved change is a new version for visits scheduled after it.</p>
        <ChecklistTemplates canEdit={role !== "office"} />
      </Panel>

      <Panel title="Texts cleaners receive">
        <Messages />
      </Panel>

      <DetailedControls lead="Pay, field details, permissions and connection checks.">
        <DetailSection kind="timing" title="Pay and timing" summary={`${PAY_WORDS[rules.toggles.crewPayMode]} · lead +${rules.form.leadPremiumPercent}% · links work ${rules.form.jobAccessGraceHours}h after a visit`}>
          <div className="grid gap-4">
            <Field label="How a crew is paid" hint="For cleaners paid a share of the job. Hourly cleaners are paid for their own hours either way. Every offer states the exact amount, and a person offering by hand can enter any pay.">
              <Select value={rules.toggles.crewPayMode} onValueChange={(next) => rules.setToggles((before) => ({ ...before, crewPayMode: (next ?? "share_of_whole") as Policy["crewPayMode"] }))} options={Object.entries(PAY_WORDS).map(([value, label]) => ({ value, label }))} disabled={!owner} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <NumberRow rules={rules} k="leadPremiumPercent" canEdit={owner} />
              <NumberRow rules={rules} k="jobAccessGraceHours" canEdit={owner} />
            </div>
            <p className="text-xs text-muted-foreground">Saved with the save bar above, which shows any pay change before it applies.</p>
          </div>
        </DetailSection>
        <DetailSection kind="conditions" title="In the field" summary="Emergency phone, guidance, customer preparation, missing check-outs">
          <FieldSettings canEdit={owner} />
        </DetailSection>
        <DetailSection kind="permissions" summary={permissions.pausedAgents.includes("dispatch") ? "Dispatch is paused" : "What Dispatch may do without asking"}>
          <div className="grid gap-4">
            <Permissions keys={COVERAGE_ACTIONS} canEdit={owner} all={permissions} />
            <Permissions keys={DAY_OF_ACTIONS} canEdit={owner} all={permissions} />
            <Permissions keys={(permissions.actions as (Action & { agent: string })[]).filter((action) => action.agent === "dispatch" && !COVERAGE_ACTIONS.includes(action.key) && !DAY_OF_ACTIONS.includes(action.key)).map((action) => action.key)} canEdit={owner} all={permissions} />
            <div className="border-t border-border pt-3">
              <p className="text-sm font-medium text-strong">Always a person</p>
              <ul className="mt-1 grid gap-1 text-sm text-strong">
                {permissions.personOnly.map((entry) => (
                  <li key={entry.key}>· {entry.label}</li>
                ))}
              </ul>
            </div>
            <p className="text-xs text-muted-foreground">{permissions.pausedAgents.includes("dispatch") ? "Dispatch is paused: it does nothing on its own until resumed, whatever is set here." : "Pausing Dispatch stops all of this at once, from the Dispatch overview."}</p>
          </div>
        </DetailSection>
        <DetailSection kind="diagnostics" id="diagnostics" summary={blocked ? "Something needs fixing" : "Texting and cleaner links are ready"} defaultOpen={false}>
          <Health policy={policy} />
        </DetailSection>
      </DetailedControls>
    </div>
  );
}
