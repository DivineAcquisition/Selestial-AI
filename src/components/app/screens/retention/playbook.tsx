"use client";

/**
 * Retention's Playbook: what it may do without asking, action by action, and the company's own rules it
 * works from. A policy the company has not written stays "not set": Retention never invents a guarantee.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { PermissionRow } from "@/components/app/screens/agent-permissions";
import { PageHeader, Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../../convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { NotConnected } from "./shared";
import { Checkbox, SwitchRow } from "@/components/ui/selection";
import { AskAbout, ChangeReview, DetailedControls, DetailSection, SaveState, Workflow } from "@/components/app/guided";
import { StickyBar } from "@/components/app/layout";
import { AlertTriangle, CheckCircle2 } from "@/components/icons";
import { NumberField } from "@/components/ui/fields";

type Settings = FunctionReturnType<typeof api.retentionAgent.settings>;

const SECTIONS: { title: string; lead: string; keys: string[] }[] = [
  { title: "Writing to customers", lead: "Anything a customer sees starts on Ask me first.", keys: ["retention.request_feedback", "retention.send_case_message", "retention.reactivation_offer"] },
  { title: "Remedies and money", lead: "A remedy acts without asking only inside both limits, and only when its cost is known. Refunds are always the Owner's.", keys: ["retention.remedy_within_limit", "retention.refund_above_limit"] },
  { title: "Recurring service", lead: "A customer's own request from their private link. Cancelling is always recorded at once.", keys: ["retention.apply_plan_change", "retention.cancel_on_request"] },
  { title: "Work with other agents", lead: "Handing a case's work to Dispatch, Sales, Quality or Finance.", keys: ["retention.hand_off", "retention.draft_review_reply"] },
];

function useRules(data: Settings) {
  const s = data.settings;
  const initial = {
    guarantee: s.guarantee?.text ?? "",
    days: String(s.guarantee?.days ?? 3),
    review: s.reviewUrl ?? "",
    first: s.feedbackAfterFirstService,
    linkDays: String(s.linkDays),
    due: String(s.recoveryDueHours),
    quiet: String(s.quietDays),
    lead: String(s.renewalLeadDays),
    offered: s.selfService as string[],
    inbox: s.readCareInbox,
  };
  const [form, setForm] = useState(initial);
  const set = <K extends keyof typeof initial>(key: K, value: (typeof initial)[K]) => setForm((before) => ({ ...before, [key]: value }));
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  return { form, set, dirty, initial, reset: () => setForm(initial) };
}
type Rules = ReturnType<typeof useRules>;

function Policies({ data, rules }: { data: Settings; rules: Rules }) {
  const { form, set } = rules;
  const edit = data.canEdit;
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <Field label="Your service guarantee, in your words" hint={data.set.guarantee ? "Shown on a case as the company's own policy." : "Not set. Until you write one, Retention offers no guarantee and says so on each case."}>
          <TextArea rows={2} disabled={!edit} value={form.guarantee} onChange={(event) => set("guarantee", event.target.value)} />
        </Field>
        <Field label="Days it covers">
          <NumberField disabled={!edit} value={form.days} onChange={(text) => set("days", text)} suffix="days" stepper />
        </Field>
      </div>
      <Field label="Public review page" hint="Shown to everyone who gives feedback, whatever they answered. Nobody is steered to or away from it.">
        <TextInput type="url" placeholder="https://" disabled={!edit} value={form.review} onChange={(event) => set("review", event.target.value)} />
      </Field>
      <SwitchRow title="Ask for feedback after a customer's first service" description="After their first completed and reviewed visit. Later visits are asked only when a person chooses to." checked={form.first} onChange={(checked) => set("first", checked)} disabled={!edit} effect="on-save" />
      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium text-strong">What a customer may ask for from their plan link</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {data.changes.map((change) => (
            <label key={change.id} className="flex items-center gap-2 text-sm text-foreground">
              <Checkbox disabled={!edit || change.id === "end_service"} checked={form.offered.includes(change.id) || change.id === "end_service"} onCheckedChange={(checked) => set("offered", checked ? [...form.offered, change.id] : form.offered.filter((id) => id !== change.id))} />
              {change.words}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Ending service is always offered, and stays as easy to reach as every other choice.</p>
      </fieldset>
    </div>
  );
}

function Timing({ data, rules }: { data: Settings; rules: Rules }) {
  const { form, set } = rules;
  const edit = data.canEdit;
  return (
    <div className="grid gap-3 sm:grid-cols-2 @3xl/main:grid-cols-4">
      <Field label="Days a customer link stays open">
        <NumberField disabled={!edit} value={form.linkDays} onChange={(text) => set("linkDays", text)} suffix="days" stepper />
      </Field>
      <Field label="Hours to act on a concern">
        <NumberField disabled={!edit} value={form.due} onChange={(text) => set("due", text)} suffix="hours" stepper />
      </Field>
      <Field label="Days to wait for a customer">
        <NumberField disabled={!edit} value={form.quiet} onChange={(text) => set("quiet", text)} suffix="days" stepper />
      </Field>
      <Field label="Days before a renewal">
        <NumberField disabled={!edit} value={form.lead} onChange={(text) => set("lead", text)} suffix="days" stepper />
      </Field>
    </div>
  );
}

function InboxConsent({ data, rules }: { data: Settings; rules: Rules }) {
  return (
    <SwitchRow
      title="Read customers' email replies in the Care & Retention inbox"
      description={data.careInbox ? `Reads ${data.careInbox} from the moment this is turned on. Only mail from an address on a customer's record is opened. Nothing is sent, deleted or marked, and an email can't change a rule or approve anything.` : "No inbox is connected for Care & Retention yet, so there's nothing to read. Connect one in Settings, then turn this on."}
      checked={rules.form.inbox}
      onChange={(checked) => rules.set("inbox", checked)}
      disabled={!data.canEdit}
      effect="on-save"
    />
  );
}

function SaveRules({ data, rules }: { data: Settings; rules: Rules }) {
  const { companyId } = useCompany();
  const save = useMutation(api.retentionAgent.saveSettings);
  const { busy, error, run } = useRun();
  const [saved, setSaved] = useState(false);
  const { form, initial } = rules;
  if (!data.canEdit) return <p className="text-xs text-muted-foreground">Only the Owner changes these.</p>;
  if (!rules.dirty && !saved && !error) return null;
  const words: Record<string, string> = { guarantee: "Service guarantee", days: "Days the guarantee covers", review: "Public review page", first: "Feedback after the first service", linkDays: "Days a customer link stays open", due: "Hours to act on a concern", quiet: "Days to wait for a customer", lead: "Days before a renewal", offered: "What customers may ask for", inbox: "Reading customers' email replies" };
  const show = (value: unknown) => (typeof value === "boolean" ? (value ? "On" : "Off") : Array.isArray(value) ? `${value.length} choices` : String(value || "Not set"));
  const changes = (Object.keys(form) as (keyof typeof form)[]).filter((key) => JSON.stringify(form[key]) !== JSON.stringify(initial[key])).map((key) => ({ label: words[key], before: show(initial[key]), after: show(form[key]) }));
  return (
    <StickyBar className="grid gap-3 rounded-2xl border border-border bg-card/95 px-4 py-3 shadow-[0_18px_40px_-24px_rgba(27,14,69,0.5)] backdrop-blur">
      {rules.dirty ? <ChangeReview title="Review your changes" changes={changes} affects={["Applies to cases from now on. Messages already sent and remedies already given are unchanged."]} audience="none" /> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          loading={busy}
          disabled={!rules.dirty}
          onClick={() =>
            void run(async () => {
              await save({
                companyId,
                settings: { feedbackAfterFirstService: form.first, readCareInbox: form.inbox, linkDays: Number(form.linkDays), recoveryDueHours: Number(form.due), quietDays: Number(form.quiet), renewalLeadDays: Number(form.lead), selfService: form.offered as never, ...(form.guarantee.trim() ? { guarantee: { text: form.guarantee, days: Number(form.days) } } : {}), ...(form.review.trim() ? { reviewUrl: form.review } : {}) },
                clear: [...(form.guarantee.trim() ? [] : (["guarantee"] as const)), ...(form.review.trim() ? [] : (["reviewUrl"] as const))],
              });
              setSaved(true);
            })
          }
        >
          Save changes
        </Button>
        {rules.dirty ? (
          <Button variant="ghost" disabled={busy} onClick={rules.reset}>
            Undo changes
          </Button>
        ) : null}
        <SaveState state={busy ? "saving" : rules.dirty ? "unsaved" : "saved"} message={!rules.dirty && saved ? "Saved." : undefined} />
        <div className="w-full empty:hidden">
          <FormError message={error} />
        </div>
      </div>
    </StickyBar>
  );
}

export function RetentionPlaybookScreen() {
  const { companyId, role } = useCompany();
  const permissions = useQuery(api.permissions.list, { companyId });
  const data = useQuery(api.retentionAgent.settings, { companyId });
  return (
    <>
      <PageHeader title="Playbook" lead="How Retention notices relationships that need attention, and what it may do about them." actions={<AskAbout prompt="Which customers need attention this week, and why?" label="Ask about retention" />} />
      {data === undefined ? <Skeleton className="h-96 rounded-2xl" /> : <Body data={data} permissions={permissions} role={role} />}
    </>
  );
}

function Body({ data, permissions, role }: { data: Settings; permissions: ReturnType<typeof useQuery<typeof api.permissions.list>>; role: string }) {
  const rules = useRules(data);
  const notReady = data.readiness.filter((row) => !row.ok).length;
  return (
    <div className="grid gap-5">
      <Panel title="When a relationship needs attention">
        <Workflow
          label="When a relationship needs attention"
          steps={[
            { id: "signal", kind: "trigger", title: "Retention notices a signal", summary: "Low feedback, a complaint, skipped or cancelled visits, or a renewal coming up." },
            { id: "case", kind: "action", title: "A recovery case opens", summary: `Someone should act within ${rules.form.due || "?"} hours. Retention gathers what happened from the visit, Quality and the conversation.` },
            { id: "message", kind: "message", title: "A message to the customer is prepared", summary: "Anything a customer sees starts on Ask me first, until you allow more under Permissions.", fixed: "Whether it sends without asking follows its permission to write to customers, and every message goes through the same consent and quiet-hours checks as the rest of Selestial." },
            { id: "remedy", kind: "action", title: "A remedy, only from your own policy", summary: data.set.guarantee ? `Your guarantee covers ${rules.form.days} days. A remedy acts without asking only inside your limits and when its cost is known.` : "You haven't written a guarantee, so none is offered. Retention never invents compensation.", fixed: "An unknown cost is never treated as zero: that remedy waits for you. Refunds are always the Owner's." },
            { id: "wait", kind: "wait", title: `Wait up to ${rules.form.quiet || "?"} days for the customer`, summary: "A reply, or a booking, moves the case on." },
            { id: "outcome", kind: "person", title: "Outcome recorded, or it comes to you", summary: "Retention checks what happened afterward and records it. Anything it can't resolve is yours to decide." },
          ]}
        />
      </Panel>

      <Panel title="Your policies">
        <Policies data={data} rules={rules} />
      </Panel>

      <Panel title="Always a person">
        <ul className="grid list-disc gap-1 pl-5 text-sm text-foreground">
          <li>Safety, damage, theft and staff-conduct concerns. Retention organises the evidence and tracks the follow-through.</li>
          <li>Anything about a cleaner&rsquo;s pay or standing.</li>
          <li>Changing a price, and what a customer owes. A new schedule&rsquo;s price is confirmed by a person.</li>
        </ul>
      </Panel>

      <DetailedControls lead="Timing, permissions and connections.">
        <DetailSection kind="timing" summary={`Act within ${rules.form.due} h · wait ${rules.form.quiet} days · links open ${rules.form.linkDays} days`}>
          <Timing data={data} rules={rules} />
        </DetailSection>
        <DetailSection kind="permissions" summary="What Retention may do without asking">
          {permissions ? (
            <div className="grid gap-4">
              {SECTIONS.map((section) => (
                <div key={section.title} className="grid gap-2">
                  <p className="text-sm font-medium text-strong">{section.title}</p>
                  <p className="-mt-1 text-xs text-muted-foreground">{section.lead}</p>
                  {permissions.actions
                    .filter((action) => section.keys.includes(action.key))
                    .map((action) => (
                      <PermissionRow key={action.key} action={action} canEdit={role === "owner"} />
                    ))}
                </div>
              ))}
            </div>
          ) : (
            <Skeleton className="h-20 rounded-xl" />
          )}
        </DetailSection>
        <DetailSection kind="diagnostics" title="Ready to work" summary={notReady ? `${notReady} ${notReady === 1 ? "thing" : "things"} not set up` : "Everything Retention needs is set up"}>
          <div className="grid gap-3">
            <InboxConsent data={data} rules={rules} />
            <ul className="grid gap-2">
              {data.readiness.map((row) => (
                <li key={row.key} className="flex items-start gap-3 rounded-xl border border-border bg-background px-3.5 py-3">
                  {row.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />}
                  <span className="text-sm">
                    <span className="font-medium text-strong">
                      {row.label}: {row.ok ? "ready" : "not set up"}
                    </span>
                    <span className="block text-xs text-muted-foreground">{row.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
            <NotConnected items={data.missing} />
          </div>
        </DetailSection>
      </DetailedControls>

      <SaveRules data={data} rules={rules} />
    </div>
  );
}
