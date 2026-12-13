"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, messageOf, TextArea, TextInput, useRun } from "@/components/app/form";
import { ConfirmInbox } from "@/components/app/integrations/confirm-inbox";
import { IntegrationMark } from "@/components/app/integration-mark";
import { Guard } from "@/components/app/settings/guard";
import { SaveBar, useSavedDraft, useUnsavedWarning } from "@/components/app/settings/save-bar";
import { Plus, Trash2 } from "@/components/icons";
import { Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formFrom, recruitingProblems, requirementKey, type RecruitingForm, type RecruitingSettings, settingsFrom } from "@/lib/app/recruiting-form";
import { WEEKDAYS } from "@/lib/app/settings-draft";
import { timeZoneLabel } from "@/lib/app/timezones";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Checkbox, Select } from "@/components/ui/selection";
import { NumberField } from "@/components/ui/fields";

function RecruitingInner({ inbox }: { inbox: boolean }) {
  const { companyId, role } = useCompany();
  const playbook = useQuery(api.recruiter.playbook, { companyId });
  if (!playbook) return <Skeleton className="h-96 rounded-2xl" />;
  return (
    <div className="grid gap-5">
      {inbox ? <HiringInbox canEdit={role === "owner"} companyId={companyId} /> : null}
      <RecruitingFormView saved={playbook.settings as RecruitingSettings} timezone={playbook.timezone} canEdit={role === "owner"} companyId={companyId} reminderRule={playbook.reminderRule} />
    </div>
  );
}

/** Recruiting settings. `inbox: false` leaves the hiring inbox out, for a page that shows it on its own. */
export function RecruitingRules({ inbox = true }: { inbox?: boolean } = {}) {
  return (
    <Guard>
      <RecruitingInner inbox={inbox} />
    </Guard>
  );
}

/** The hiring inbox on its own: connect, reconnect, disconnect. */
export function HiringInboxPanel() {
  const { companyId, role } = useCompany();
  return <HiringInbox canEdit={role === "owner"} companyId={companyId} />;
}

/** What Google sent the Owner back with, in words. */
const RETURN_WORDS: Record<string, string> = {
  failed: "Gmail wasn't connected because Google didn't give Selestial permission to read the inbox. Try again, and allow reading when Google asks.",
  expired: "That sign-in had already been used or took longer than ten minutes. Please start again.",
};

function HiringInbox({ canEdit, companyId }: { canEdit: boolean; companyId: Id<"companies"> }) {
  const overview = useQuery(api.recruiter.overview, { companyId });
  const start = useMutation(api.recruiterMailbox.startGmailConnect);
  const disconnect = useMutation(api.recruiter.disconnectMailbox);
  const { busy, error, run } = useRun();
  const [label, setLabel] = useState("");
  const [canSend, setCanSend] = useState(true);
  const [confirming, setConfirming] = useState<string | null>(null);
  // Google sends the Owner back here with ?mailbox=<outcome>. "confirm" also carries ?pending=<one-time value>:
  // the mailbox is waiting, and is connected only once the Owner has seen its address and confirmed it.
  const params = useSearchParams();
  const outcome = params.get("mailbox");
  const pending = outcome === "confirm" ? params.get("pending") : null;
  const returned = outcome ? (RETURN_WORDS[outcome] ?? null) : null;
  if (!overview) return <Skeleton className="h-32 rounded-2xl" />;
  const inboxes = overview.inbox.filter((row) => row.status !== "disconnected" && row.provider !== "mock");
  const sender = inboxes.find((row) => row.sendsApplicantEmail);
  const hasGmail = inboxes.some((row) => row.provider === "gmail");
  return (
    <Panel title="Hiring inbox">
      {pending ? (
        <div className="mb-3">
          <ConfirmInbox token={pending} />
        </div>
      ) : null}
      {returned ? (
        <p role="status" className="mb-3 rounded-lg border border-border bg-muted px-3 py-2 text-sm text-strong">
          {returned}
        </p>
      ) : null}
      {inboxes.length > 0 ? (
        <ul className="mb-3 grid gap-2">
          {inboxes.map((row) => (
            <li key={row.connectionId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
              <div className="flex min-w-0 items-start gap-2.5">
              {row.provider === "gmail" ? <IntegrationMark id="gmail" size="sm" className="mt-0.5" /> : null}
              <div className="grid min-w-0 gap-0.5">
                <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-strong">
                  {row.address}
                  {row.status === "connected" ? (
                    <Badge variant="success" size="sm">
                      Connected
                    </Badge>
                  ) : (
                    <Badge variant="warning" size="sm">
                      Needs attention
                    </Badge>
                  )}
                </span>
                <span className="text-xs text-muted-foreground">
                  {row.status === "connected" ? (row.lastSyncAt ? `Last checked ${new Date(row.lastSyncAt).toLocaleString()}.` : "Waiting for the first check.") : "Selestial can't read this inbox right now. Reconnect Gmail to fix it."}
                  {row.sendsApplicantEmail ? " Applicant email is sent from this address." : ""}
                </span>
              </div>
              </div>
              {canEdit ? (
                confirming === row.connectionId ? (
                  <span className="flex gap-2">
                    <Button type="button" size="sm" variant="destructive-outline" disabled={busy} onClick={() => void run(async () => { await disconnect({ companyId, connectionId: row.connectionId }); setConfirming(null); })}>
                      Disconnect now
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                      Cancel
                    </Button>
                  </span>
                ) : (
                  <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(row.connectionId)}>
                    Disconnect
                  </Button>
                )
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mb-3 text-sm text-muted-foreground">
        {sender
          ? `Applicants get email from ${sender.address}, and their replies come back to it.`
          : "Until you connect an inbox for sending, applicants get email from a Selestial address under your company's name, and replies go to the reply address you set below."}
      </p>
      {canEdit && overview.gmailAvailable ? (
        <div className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <div className="grid gap-2">
            <p className="flex items-center gap-2 text-sm font-medium text-strong">
              <IntegrationMark id="gmail" size="sm" />
              {hasGmail ? "Reconnect Gmail" : "Connect a Gmail inbox"}
            </p>
            <Field label="Gmail label to read (optional)" hint="If you file hiring mail under a label, name it: Recruiter then reads only that label. Leave it empty for an inbox kept for hiring, or choose how Recruiter searches a shared inbox once it is connected.">
              <TextInput value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Hiring" />
            </Field>
            <label className="flex items-center gap-2 text-sm text-strong">
              <Checkbox checked={canSend} onCheckedChange={(checked) => setCanSend(checked)} />
              Also send applicant email from this inbox
            </label>
          </div>
          <Button
            type="button"
            size="sm"
            variant="primary"
            loading={busy}
            onClick={() =>
              void run(async () => {
                const { url } = await start({ companyId, canSend, returnTo: window.location.origin, ...(label.trim() ? { folder: label.trim() } : {}) });
                window.location.assign(url);
              })
            }
          >
            {hasGmail ? "Reconnect Gmail" : "Connect Gmail"}
          </Button>
        </div>
      ) : canEdit ? (
        <p className="text-sm text-muted-foreground">Connecting Gmail isn&apos;t available yet. Selestial&apos;s team needs to finish setting it up for your account.</p>
      ) : (
        <p className="text-xs text-muted-foreground">Only the Owner can connect the hiring inbox.</p>
      )}
      <FormError message={error} />
    </Panel>
  );
}

const hoursWords = (value: string) => {
  const hours = Number(value);
  if (!Number.isInteger(hours) || hours <= 0) return null;
  if (hours % 24 === 0) return `${hours / 24} day${hours === 24 ? "" : "s"}`;
  return hours > 24 ? `${Math.floor(hours / 24)} day${hours < 48 ? "" : "s"} ${hours % 24} hr` : `${hours} hr`;
};

function RecruitingFormView({ saved, timezone, canEdit, companyId, reminderRule }: { saved: RecruitingSettings; timezone: string; canEdit: boolean; companyId: Id<"companies">; reminderRule: { revision: number; summary: string } | null }) {
  const update = useMutation(api.recruiter.updatePlaybook);
  const savedForm = useMemo(() => formFrom(saved), [saved]);
  const { value: form, dirty, stale, change, reset } = useSavedDraft(savedForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const leaveGuard = useUnsavedWarning(dirty, undefined, "the Recruiter's hiring settings");
  const problems = useMemo(() => (form && canEdit ? recruitingProblems(form) : []), [form, canEdit]);
  if (!form) return null;
  const savedKeys = new Set(saved.onboardingRequirements.map((row) => row.key));
  const set = <K extends keyof RecruitingForm>(key: K, value: RecruitingForm[K]) => {
    setNotice(null);
    change((current) => ({ ...current, [key]: value }));
  };
  const text = (key: "linkTtlDays" | "offerTtlDays" | "retentionDays" | "interviewMinutes" | "interviewReminderHours" | "decideWithinHours" | "fromName" | "replyTo", label: string, hint?: string, numeric = true) => (
    <Field label={label} hint={hint}>
      <TextInput inputMode={numeric ? "numeric" : undefined} value={form[key]} disabled={!canEdit} onChange={(event) => set(key, event.target.value)} className={numeric ? "max-w-[10rem]" : undefined} />
    </Field>
  );
  const save = async () => {
    if (saving || problems.length > 0) return;
    setSaving(true);
    setError(null);
    try {
      await update({ companyId, settings: settingsFrom(form) as never });
      reset();
      setNotice("Saved. Recruiter uses these rules from now on.");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSaving(false);
    }
  };
  const reminders = form.followUpHours;
  const maxChoices = Array.from({ length: reminders.length + 1 }, (_, n) => n);

  return (
    <div className="grid gap-5">
      <Panel title="Application links">
        <p className="mb-3 text-sm text-muted-foreground">Whether links go out by themselves is set under &ldquo;What Recruiter sends&rdquo; in Recruiter&apos;s Playbook.</p>
        <div className="grid gap-4 sm:grid-cols-2">{text("linkTtlDays", "Application link works for (days)", "After this, the applicant needs a new link.")}</div>
      </Panel>

      <Panel title="Follow-ups">
        <p className="mb-3 text-sm text-muted-foreground">Reminders to applicants who were invited but haven&apos;t applied yet. Example: 48 and 120 send reminders 2 days and 5 days after the invitation.</p>
        {reminderRule ? (
          <p className="mb-3 rounded-xl border border-info/40 bg-info/10 px-3 py-2 text-xs leading-relaxed text-strong">
            Applicants follow your published workflow (revision {reminderRule.revision}): {reminderRule.summary.toLowerCase()}. These times are used again only if Workflows are switched off.{" "}
            <a href="#workflows" className="font-medium text-brand-300 underline-offset-4 hover:underline">
              Open Workflows
            </a>
          </p>
        ) : null}
        {reminders.length === 0 ? <p className="mb-2 text-sm text-strong">No reminders. Applicants only get the invitation.</p> : null}
        <ol className="grid gap-2">
          {reminders.map((value, index) => (
            <li key={index} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="w-24 font-medium text-strong">Reminder {index + 1}</span>
              <NumberField
                aria-label={`Reminder ${index + 1}, hours after the invitation`}
                value={value}
                disabled={!canEdit}
                onChange={(text) => set("followUpHours", reminders.map((row, i) => (i === index ? text : row)))}
                className="w-24 py-1.5" />
              <span className="text-muted-foreground">hours after the invitation{hoursWords(value) ? ` (${hoursWords(value)})` : ""}</span>
              {canEdit ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const next = reminders.filter((_, i) => i !== index);
                    change((current) => ({ ...current, followUpHours: next, maxFollowUps: String(Math.min(Number(current.maxFollowUps) || 0, next.length)) }));
                  }}
                >
                  <Trash2 aria-hidden className="size-4" />
                  <span className="sr-only">Remove reminder {index + 1}</span>
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
        <div className="mt-3 flex flex-wrap items-end gap-4">
          {canEdit && reminders.length < 5 ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                const last = Number(reminders[reminders.length - 1]) || 0;
                const next = [...reminders, String(last ? last + 48 : 48)];
                change((current) => ({ ...current, followUpHours: next, maxFollowUps: Number(current.maxFollowUps) === reminders.length ? String(next.length) : current.maxFollowUps }));
              }}
            >
              <Plus aria-hidden className="size-4" />
              Add a reminder
            </Button>
          ) : null}
          {reminders.length > 0 ? (
            <Field label="Reminders to send at most" className="w-48">
              <Select value={form.maxFollowUps} onValueChange={(next) => set("maxFollowUps", next ?? "")} options={maxChoices.map((n) => ({ value: String(n), label: n === 0 ? "None" : n === reminders.length ? `All ${n}` : String(n) }))} disabled={!canEdit} searchable="auto" />
            </Field>
          ) : null}
        </div>
      </Panel>

      <Panel title="Interviews">
        <div className="grid gap-4 sm:grid-cols-2">
          {text("interviewMinutes", "Interview length (minutes)")}
          {text("interviewReminderHours", "Remind the applicant (hours before)", "For example, 24 sends the reminder a day before.")}
        </div>
      </Panel>

      <Panel title="New-hire requirements">
        <p className="mb-3 text-sm text-muted-foreground">What a new cleaner needs before their first job. A person marks each one done; nothing here is checked automatically.</p>
        <ul className="grid gap-2">
          {form.requirements.map((row, index) => (
            <li key={index} className="flex items-center gap-2">
              <TextInput
                aria-label={`Requirement ${index + 1}`}
                value={row.label}
                disabled={!canEdit}
                placeholder="Signed contractor agreement"
                onChange={(event) =>
                  set(
                    "requirements",
                    form.requirements.map((item, i) => {
                      if (i !== index) return item;
                      // A saved requirement keeps its key; a new one takes it from its name.
                      const key = savedKeys.has(item.key) ? item.key : requirementKey(event.target.value, form.requirements.filter((_, j) => j !== i).map((other) => other.key));
                      return { key, label: event.target.value };
                    }),
                  )
                }
              />
              {canEdit ? (
                <Button type="button" size="sm" variant="ghost" onClick={() => set("requirements", form.requirements.filter((_, i) => i !== index))}>
                  <Trash2 aria-hidden className="size-4" />
                  <span className="sr-only">Remove {row.label || `requirement ${index + 1}`}</span>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
        {canEdit ? (
          <div className="mt-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => set("requirements", [...form.requirements, { key: "", label: "" }])}>
              <Plus aria-hidden className="size-4" />
              Add a requirement
            </Button>
          </div>
        ) : null}
      </Panel>

      <Panel title="Communication preferences">
        <p className="mb-3 text-sm text-muted-foreground">
          When Recruiter may message applicants, on your company&apos;s clock ({timeZoneLabel(timezone)}). Recruiter&apos;s sending hours are also limited by your company&apos;s quiet hours and consent rules in{" "}
          <Link href="/app/settings/messaging#messaging" className="font-medium text-brand-600 underline-offset-2 hover:underline">
            Email &amp; texting
          </Link>
          : a text goes out only when both allow it.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Send messages from">
            <TextInput type="time" value={form.sendFrom} disabled={!canEdit} onChange={(event) => set("sendFrom", event.target.value)} className="max-w-[10rem]" />
          </Field>
          <Field label="Until" hint="12:00 AM means the end of the day.">
            <TextInput type="time" value={form.sendUntil} disabled={!canEdit} onChange={(event) => set("sendUntil", event.target.value)} className="max-w-[10rem]" />
          </Field>
        </div>
        <fieldset className="mt-4">
          <legend className="text-sm font-medium text-strong">On these days</legend>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {WEEKDAYS.map((day, weekday) => (
              <label key={day} className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-sm text-strong has-[:checked]:border-brand-500/60 has-[:checked]:bg-brand-500/5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand-500">
                <Checkbox disabled={!canEdit} checked={form.sendDays.includes(weekday)} onCheckedChange={(checked) => set("sendDays", checked ? [...form.sendDays, weekday] : form.sendDays.filter((value) => value !== weekday))} />
                {day.slice(0, 3)}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {text("fromName", "Sender name applicants see", undefined, false)}
          {text("replyTo", "Reply-to email", "Where applicants' replies go, like your hiring inbox. Leave empty for none.", false)}
        </div>
      </Panel>

      <details className="group rounded-2xl border border-border bg-card">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:px-5 [&::-webkit-details-marker]:hidden">
          Offers, record keeping and your instructions to Recruiter
          <span className="text-xs font-normal text-muted-foreground group-open:hidden">Less often changed</span>
        </summary>
        <div className="grid gap-4 border-t border-border px-4 py-4 sm:px-5">
          <div className="grid gap-4 sm:grid-cols-3">
            {text("offerTtlDays", "Job offers stay open (days)")}
            {text("decideWithinHours", "Time you have to approve a step (hours)", "After this, the step closes without being done.")}
            {text("retentionDays", "Keep applicant records (days)", "Counted after an application closes. From 30 to 2,555 days (7 years).")}
          </div>
          <p className="text-sm text-muted-foreground">Your own words. Recruiter reads these for tone and when to hand things to you. They never give it more permission than Agent permissions allows.</p>
          <Field label="Recruiting guidelines">
            <TextArea value={form.recruitingRules} disabled={!canEdit} onChange={(event) => set("recruitingRules", event.target.value)} />
          </Field>
          <Field label="How to talk to applicants">
            <TextArea value={form.communicationPolicy} disabled={!canEdit} onChange={(event) => set("communicationPolicy", event.target.value)} />
          </Field>
          <Field label="When to hand a decision to you">
            <TextArea value={form.escalationRules} disabled={!canEdit} onChange={(event) => set("escalationRules", event.target.value)} />
          </Field>
        </div>
      </details>

      {leaveGuard}
      <SaveBar
        canEdit={canEdit}
        dirty={dirty}
        stale={stale}
        problems={problems}
        saving={saving}
        error={error}
        notice={notice}
        saveLabel="Save recruiting rules"
        onSave={() => void save()}
        onDiscard={() => {
          reset();
          setError(null);
        }}
        staleMessage="Someone else changed the recruiting rules after you started editing. Saving will replace their changes with yours. Discard to see theirs."
      />
    </div>
  );
}
