"use client";

/**
 * Retention's Playbook: what it may do without asking, action by action, and the company's own rules it
 * works from. A policy the company has not written stays "not set": Retention never invents a guarantee.
 */
import { useMutation, useQuery } from "convex/react";
import { useMemo, useState } from "react";

import { ChangeReview, HowItWorks, MessagePreview, PlaybookHistory, PlaybookSections, type PlaybookFlow, type PlaybookSection } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { SaveBar, useSavedDraft, useUnsavedWarning } from "@/components/app/settings/save-bar";
import { changeLines, type ChangeField } from "@/lib/app/agentic";
import { Field, TextArea, TextInput, useRun } from "@/components/app/form";
import { PermissionRow } from "@/components/app/screens/agent-permissions";
import { onVioletQuiet } from "@/components/app/one-answer";
import { Clock, Hand, HistoryIcon, Link2, ShieldCheck, Workflow as WorkflowIcon } from "@/components/icons";
import { Panel } from "@/components/app/shell";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../../convex/_generated/api";
import { firstFeedbackMessage } from "../../../../../convex/lib/retention/messages";
import type { FunctionReturnType } from "convex/server";
import { FollowUpPlanCard } from "./follow-up-plan";
import { ReturnOffersWorkflow } from "./return-offers-workflow";
import { NotConnected } from "./shared";
import { Checkbox, CheckboxRow, RadioGroup } from "@/components/ui/selection";
import { NumberField } from "@/components/ui/fields";

type Settings = FunctionReturnType<typeof api.retentionAgent.settings>;

const SECTIONS: { title: string; lead: string; keys: string[] }[] = [
  { title: "Writing to customers", lead: "Anything a customer sees starts on Ask me first.", keys: ["retention.request_feedback", "retention.send_case_message", "retention.reactivation_offer"] },
  { title: "Remedies and money", lead: "A remedy acts without asking only inside both limits, and only when its cost is known. Refunds are always the Owner's.", keys: ["retention.remedy_within_limit", "retention.refund_above_limit"] },
  { title: "Recurring service", lead: "A customer's own request from their private link. Cancelling is always recorded at once.", keys: ["retention.apply_plan_change", "retention.cancel_on_request"] },
  { title: "Work with other agents", lead: "Handing a case's work to Dispatch, Sales, Quality or Revenue.", keys: ["retention.hand_off", "retention.draft_review_reply"] },
];

type RulesForm = { guarantee: string; days: string; review: string; first: boolean; later: string; every: string; inbox: boolean; linkDays: string; due: string; quiet: string; lead: string; offered: string[] };

const toRules = (s: Settings["settings"]): RulesForm => ({
  guarantee: s.guarantee?.text ?? "",
  days: String(s.guarantee?.days ?? 3),
  review: s.reviewUrl ?? "",
  first: s.feedbackAfterFirstService,
  // A version saved before this choice existed has neither: it asked only when a person did.
  later: s.feedbackLater ?? "none",
  every: String(s.feedbackEveryDays ?? 90),
  inbox: s.readCareInbox,
  linkDays: String(s.linkDays),
  due: String(s.recoveryDueHours),
  quiet: String(s.quietDays),
  lead: String(s.renewalLeadDays),
  offered: [...s.selfService],
});

const LATER = [
  { value: "none", label: "Only when a person asks", description: "How it has always worked." },
  { value: "service_change", label: "When the service changes", description: "After the first visit of a different service." },
  { value: "periodic", label: "Once in a while", description: "At most once in the days you set." },
  { value: "every", label: "After every visit", description: "Three requests in a row with no answer, and Retention stops asking that customer." },
] as const;

const REVIEW_FIELDS: ChangeField<RulesForm>[] = [
  { key: "guarantee", label: "Service guarantee", read: (f) => (f.guarantee.trim() ? `${f.guarantee.trim()} (${f.days} days)` : null), format: (v) => (v ? String(v) : "Not set: no guarantee is applied") },
  { key: "review", label: "Public review page", read: (f) => f.review.trim() || null },
  { key: "first", label: "Feedback after the first service", read: (f) => f.first },
  { key: "later", label: "Feedback after later visits", read: (f) => (f.later === "periodic" ? `At most every ${f.every} days` : LATER.find((one) => one.value === f.later)!.label) },
  { key: "offered", label: "Plan link choices", read: (f) => [...f.offered].sort() },
  { key: "inbox", label: "Read customer email", read: (f) => f.inbox },
  { key: "linkDays", label: "Customer link stays open", read: (f) => f.linkDays, format: (v) => `${v} days` },
  { key: "due", label: "Time to act on a concern", read: (f) => f.due, format: (v) => `${v} hours` },
  { key: "quiet", label: "Wait for a customer", read: (f) => f.quiet, format: (v) => `${v} days` },
  { key: "lead", label: "Prepare before a renewal", read: (f) => f.lead, format: (v) => `${v} days` },
];

/** Retention's rules, in one draft shared by the Policies, Timing and Connections sections, saved together. */
function useRules(data: Settings | undefined) {
  const saved = useMemo(() => (data ? toRules(data.settings) : undefined), [data]);
  const draft = useSavedDraft<RulesForm>(saved);
  const set = <K extends keyof RulesForm>(key: K, value: RulesForm[K]) => draft.change((current) => ({ ...current, [key]: value }));
  return { saved, draft, form: draft.value, set };
}

function Policies({ data, rules }: { data: Settings; rules: ReturnType<typeof useRules> }) {
  const f = rules.form!;
  const { name: companyName } = useCompany();
  const edit = data.canEdit;
  return (
    <Panel title="Your policies">
      <div className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
          <Field label="Your service guarantee, in your words" hint={f.guarantee.trim() ? "Shown on a case as your own policy." : "Not set. Retention applies no guarantee until you write one, and says so on each case."}>
            <TextArea rows={2} disabled={!edit} value={f.guarantee} onChange={(event) => rules.set("guarantee", event.target.value)} />
          </Field>
          <Field label="Days it covers">
            <NumberField disabled={!edit} value={f.days} onChange={(text) => rules.set("days", text)} suffix="days" stepper />
          </Field>
        </div>
        <Field label="Public review page" hint="Shown to everyone who gives feedback, whatever they answered.">
          <TextInput type="url" placeholder="https://" disabled={!edit} value={f.review} onChange={(event) => rules.set("review", event.target.value)} />
        </Field>
        <CheckboxRow disabled={!edit} checked={f.first} onCheckedChange={(checked) => rules.set("first", checked)} title="Ask for feedback after a customer’s first service" description="Only after it is completed and reviewed, and never while they have an open concern." />
        {f.first ? (
          <MessagePreview
            channel="sms"
            linkLabel="feedback link"
            body={firstFeedbackMessage({ customerName: "Dana Lee", companyName })}
            note="With a sample customer. Sent once, after a first service is completed and reviewed."
          />
        ) : null}
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium text-strong">After later visits</legend>
          <RadioGroup aria-label="Ask for feedback after later visits" value={f.later} onValueChange={(next) => rules.set("later", next)} disabled={!edit} options={LATER.map((one) => (one.value === "none" || data.laterFeedbackAvailable ? one : { ...one, disabled: true, disabledReason: "Not available on this account yet." }))} />
          {f.later === "periodic" ? (
            <Field label="Fewest days between requests" className="max-w-48">
              <NumberField disabled={!edit} value={f.every} onChange={(text) => rules.set("every", text)} suffix="days" stepper />
            </Field>
          ) : null}
        </fieldset>
        <fieldset className="grid gap-2">
          <legend className="text-sm font-medium text-strong">What a customer may ask for from their plan link</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {data.changes.map((change) => (
              <label key={change.id} className="flex items-center gap-2 text-sm text-foreground">
                <Checkbox disabled={!edit || change.id === "end_service"} checked={f.offered.includes(change.id) || change.id === "end_service"} onCheckedChange={(checked) => rules.set("offered", checked ? [...f.offered, change.id] : f.offered.filter((id) => id !== change.id))} />
                {change.words}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Ending service is always offered, as easy to reach as every other choice.</p>
        </fieldset>
      </div>
    </Panel>
  );
}

function Timing({ data, rules }: { data: Settings; rules: ReturnType<typeof useRules> }) {
  const f = rules.form!;
  const edit = data.canEdit;
  return (
    <Panel title="Timing">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="A customer link stays open">
          <NumberField disabled={!edit} value={f.linkDays} onChange={(text) => rules.set("linkDays", text)} suffix="days" stepper />
        </Field>
        <Field label="Time to act on a concern" hint="A new case is due this long after it opens.">
          <NumberField disabled={!edit} value={f.due} onChange={(text) => rules.set("due", text)} suffix="hours" stepper />
        </Field>
        <Field label="Wait for a customer" hint="Then a question closes as “no response”.">
          <NumberField disabled={!edit} value={f.quiet} onChange={(text) => rules.set("quiet", text)} suffix="days" stepper />
        </Field>
        <Field label="Prepare before a renewal" hint="For commercial accounts.">
          <NumberField disabled={!edit} value={f.lead} onChange={(text) => rules.set("lead", text)} suffix="days" stepper />
        </Field>
      </div>
    </Panel>
  );
}

function Connections({ data, rules }: { data: Settings; rules: ReturnType<typeof useRules> }) {
  const f = rules.form!;
  return (
    <div className="grid gap-4">
      <Panel title="Customer email">
        <CheckboxRow disabled={!data.canEdit || !data.careInbox} checked={f.inbox} onCheckedChange={(checked) => rules.set("inbox", checked)} title="Read customers’ email replies in the Care & Retention inbox" description={data.careInbox ? `Reads ${data.careInbox} from when this is turned on. Only mail from an address on a customer’s record is opened. Nothing is sent, deleted or marked.` : "No inbox is connected for Care & Retention yet. Connect one in Settings › Connected apps, then turn this on."} />
      </Panel>
      <Panel title="Ready to work">
        <ul className="grid gap-2">
          {data.readiness.map((row) => (
            <li key={row.key} className="flex items-start gap-3 rounded-xl border border-border bg-background px-3.5 py-3">
              <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${row.ok ? "bg-success" : "bg-muted-foreground/50"}`} />
              <span className="text-sm">
                <span className="font-medium text-strong">
                  {row.label}: {row.ok ? "ready" : "not set up"}
                </span>
                <span className="block text-xs text-muted-foreground">{row.detail}</span>
              </span>
            </li>
          ))}
        </ul>
        <div className="mt-3">
          <NotConnected items={data.missing} />
        </div>
      </Panel>
    </div>
  );
}

/** What Retention does after a customer's first visit, from the rules being edited (convex/lib/retention/recovery.ts followThrough). */
function firstServiceFlow(f: RulesForm, companyName: string): PlaybookFlow {
  return {
    id: "first-service",
    label: "First visit",
    title: "After a customer’s first visit",
    steps: [
      { id: "done", kind: "trigger", when: "First", title: "The visit is done and reviewed", summary: "Once for each customer, after their first completed and reviewed visit.", fixed: f.later === "none" ? "Later visits are asked about only when a person chooses to." : "Later visits follow your rule under Policies. Nobody is asked while they have an open concern." },
      f.first
        ? {
            id: "ask",
            kind: "message",
            when: "Then",
            title: "Retention asks how it went",
            summary: "One request, with a private link. It goes by itself only if its permission allows; otherwise it waits for you.",
            details: <MessagePreview channel="sms" linkLabel="feedback link" body={firstFeedbackMessage({ customerName: "Dana Lee", companyName })} note={`With a sample customer. The link stays open for ${f.linkDays} days.`} />,
          }
        : { id: "ask", kind: "end", when: "Turned off", title: "Nobody is asked", summary: "Asking after a first visit is turned off under Policies, so nothing goes out." },
      { id: "read", kind: "agent", when: "When they answer", title: "The answer is recorded", summary: "Kept with the customer and the visit. A concern opens a case, so someone acts on it." },
      { id: "you", kind: "person", when: `Within ${f.due} hours`, title: "A concern comes to you", summary: "The case shows what happened and what to do about it.", fixed: "Safety, damage, theft and staff-conduct concerns always come to a person." },
    ],
    action: <a href="#policies" className={onVioletQuiet}>Change your policies</a>,
  };
}

export function RetentionPlaybookScreen() {
  const { companyId, role, name: companyName } = useCompany();
  const permissions = useQuery(api.permissions.list, { companyId });
  const data = useQuery(api.retentionAgent.settings, { companyId });
  const rules = useRules(data);
  const save = useMutation(api.retentionAgent.saveSettings);
  const { busy, error, run, setError } = useRun();
  const [notice, setNotice] = useState<string | null>(null);
  const leave = useUnsavedWarning(rules.draft.dirty, undefined, "Retention’s rules");
  const f = rules.form;
  const changes = rules.saved && f ? changeLines(rules.saved, f, REVIEW_FIELDS) : [];
  const gaps = data ? data.readiness.filter((row) => !row.ok).length : 0;

  const authority = (
    <div className="grid gap-4">
      {SECTIONS.map((section) => (
        <Panel key={section.title} title={section.title}>
          <p className="mb-3 text-sm text-muted-foreground">{section.lead}</p>
          {permissions ? (
            <ul className="divide-y divide-border">
              {permissions.actions
                .filter((action) => section.keys.includes(action.key))
                .map((action) => (
                  <PermissionRow key={action.key} action={action} canEdit={role === "owner"} />
                ))}
            </ul>
          ) : (
            <Skeleton className="h-20 rounded-xl" />
          )}
        </Panel>
      ))}
    </div>
  );

  const loading = <Skeleton className="h-64 rounded-xl" />;
  const sections: PlaybookSection[] = [
    { id: "steps", label: "Step by step", flows: f ? [firstServiceFlow(f, companyName)] : [], content: f ? undefined : loading },
    { id: "policies", label: "Policies", icon: ShieldCheck, detail: f?.guarantee.trim() ? `Your guarantee, ${f.days} days` : "Your guarantee, review page and plan link", content: data && f ? <Policies data={data} rules={rules} /> : loading, badge: data && !data.set.guarantee ? "Guarantee not set" : undefined, attention: true },
    { id: "authority", label: "What Retention may do", icon: Hand, detail: "What it does alone, and what it asks first", content: authority },
    { id: "timing", label: "Timing", icon: Clock, group: "detailed", detail: f ? `${f.due} hours to act on a concern` : "How long each thing waits", content: data && f ? <Timing data={data} rules={rules} /> : loading },
    { id: "workflows", label: "Workflows", icon: WorkflowIcon, group: "detailed", detail: "Inviting former customers back", content: <ReturnOffersWorkflow /> },
    { id: "connections", label: "Connections", icon: Link2, group: "detailed", detail: gaps ? "Something isn’t set up yet" : "Email, texting and the rest", badge: gaps ? `${gaps} to set up` : undefined, attention: true, content: data && f ? <Connections data={data} rules={rules} /> : loading },
    { id: "history", label: "Change history", icon: HistoryIcon, group: "detailed", detail: "Who changed what, and when", content: <Panel title="Change history"><PlaybookHistory agent="retention" /></Panel> },
  ];

  return (
    <>
      <div className="grid gap-5">
        {leave}
        <PlaybookSections
          sections={sections}
          label="Retention Playbook"
          notice={<FollowUpPlanCard />}
          how={
            <HowItWorks
              does={["Notices relationships that need attention and opens a case", "Coordinates recovery with Dispatch, Sales, Quality or Revenue", "Asks for feedback and records what happened afterward"]}
              comesToYou={["Safety, damage, theft and staff-conduct concerns", "Anything about a cleaner’s pay or standing", "Changing a price or what a customer owes, and every refund"]}
            />
          }
        />
        {data?.canEdit && rules.draft.dirty ? <ChangeReview changes={changes} affects={["Cases and customer links from now on"]} inFlight="Open cases keep their current deadlines." communication={[]} approvals={[]} /> : null}
        {data ? (
          data.canEdit ? (
            <SaveBar quiet
              canEdit
              dirty={rules.draft.dirty}
              saving={busy}
              error={error}
              notice={notice}
              stale={rules.draft.stale}
              saveLabel="Save the rules"
              onDiscard={() => {
                setError(null);
                rules.draft.reset();
              }}
              onSave={() =>
                void run(async () => {
                  if (!f) return;
                  await save({
                    companyId,
                    settings: { feedbackAfterFirstService: f.first, feedbackLater: f.later as never, feedbackEveryDays: Number(f.every), readCareInbox: f.inbox, linkDays: Number(f.linkDays), recoveryDueHours: Number(f.due), quietDays: Number(f.quiet), renewalLeadDays: Number(f.lead), selfService: f.offered as never, ...(f.guarantee.trim() ? { guarantee: { text: f.guarantee, days: Number(f.days) } } : {}), ...(f.review.trim() ? { reviewUrl: f.review } : {}) },
                    clear: [...(f.guarantee.trim() ? [] : (["guarantee"] as const)), ...(f.review.trim() ? [] : (["reviewUrl"] as const))],
                  });
                  rules.draft.reset();
                  setNotice("Saved. Retention uses these from now on.");
                })
              }
            />
          ) : (
            <p className="text-xs text-muted-foreground">Only the Owner changes these rules.</p>
          )
        ) : null}
      </div>
    </>
  );
}
