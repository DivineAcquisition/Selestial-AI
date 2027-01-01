"use client";

/**
 * Care's Playbook: how Care works for this company. Settings that live elsewhere are shown and linked, never
 * copied: authority (Agent Controls' one policy), operating hours (Business & hours), the sender and quiet hours
 * (texting), each person's notifications (their own settings) and the pause (the company's agent list). Only the
 * Owner changes anything here; everyone else reads it.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { ChangeReview, HowItWorks, MessagePreview, OriginChip, PlaybookHistory, PlaybookSections, type PlaybookFlow, type PlaybookSection } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { SaveBar } from "@/components/app/settings/save-bar";
import { MoneyField, NumberField } from "@/components/ui/fields";
import { changeLines, type ChangeField } from "@/lib/app/agentic";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Headline, onVioletQuiet } from "@/components/app/one-answer";
import { Panel } from "@/components/app/shell";
import { AlertTriangle, ArrowUpRight, BellRing, CheckCircle2, ClipboardList, Hand, HistoryIcon, Mail, MessagesSquare, PauseCircleIcon, Play, Workflow as WorkflowIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CheckboxRow, Select, SwitchRow } from "@/components/ui/selection";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { compose, numbered, type Voice } from "../../../../../convex/lib/clientCare/words";
import { ComplaintWorkflow } from "./complaint-workflow";
import type { CareSetupView } from "./shared";

const LEVELS = [
  { value: "off", label: "Off" },
  { value: "propose", label: "Ask me first" },
  { value: "execute_and_report", label: "Act and notify me" },
  { value: "execute", label: "Act automatically" },
] as const;
type Level = (typeof LEVELS)[number]["value"];
const RANK: Record<Level, number> = { off: 0, propose: 1, execute_and_report: 2, execute: 3 };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const clock = (minute: number) => `${Math.floor(minute / 60) % 12 || 12}:${String(minute % 60).padStart(2, "0")} ${minute >= 720 ? "PM" : "AM"}`;

type Draft = { requestTypes: string[]; notice: string; fee: string; source: string; tone: "warm" | "direct" | "formal"; signature: string; escalation: string[]; respond: string; update: string; readInbox: boolean };

function draftOf(view: CareSetupView): Draft {
  const s = view.settings;
  return {
    requestTypes: [...s.requestTypes],
    notice: s.policy.changeNoticeHours === null ? "" : String(s.policy.changeNoticeHours),
    fee: s.policy.lateChangeFeeCents === null ? "" : (s.policy.lateChangeFeeCents / 100).toFixed(2),
    source: s.policy.source ?? "",
    tone: s.tone,
    signature: s.signature ?? "",
    escalation: s.escalationMemberIds.map(String),
    respond: String(s.respondWithinMinutes),
    update: String(s.updateEveryHours),
    readInbox: s.readInbox,
  };
}

/** Who acts on each kind of request when Care works it, as the workflows in convex/lib/clientCare/workflows.ts do. */
const ROUTES: Record<string, string> = {
  appointment: "Care answers from the schedule.",
  preference: "Care records it on the client.",
  access: "Care records it; Dispatch checks anything about supplies.",
  reschedule: "Care moves it within your policy and the team’s capacity.",
  cancellation: "Care skips or cancels within your policy.",
  complaint: "Quality reviews the visit; Retention prepares any remedy.",
  billing: "Care answers; Revenue checks a payment. Refunds are yours.",
  extra: "Care adds a priced extra, or asks you.",
  new_service: "Sales gets a new inquiry.",
  general: "Care answers or hands it to a person.",
};

const REVIEW_FIELDS: ChangeField<Draft>[] = [
  { key: "types", label: "Requests Care handles", read: (d) => [...d.requestTypes].sort(), format: (v) => `${(v as string[]).length} kinds` },
  { key: "notice", label: "Change notice", read: (d) => d.notice.trim() || null, format: (v) => (v ? `${v} hours` : "Every change comes to you") },
  { key: "fee", label: "Late-change fee", read: (d) => d.fee.trim() || null, format: (v) => (v ? `$${v}` : "Not set") },
  { key: "source", label: "Policy source", read: (d) => d.source.trim() || null },
  { key: "tone", label: "Tone", read: (d) => d.tone },
  { key: "signature", label: "Email signature", read: (d) => d.signature.trim() || null },
  { key: "respond", label: "First answer within", read: (d) => d.respond, format: (v) => `${v} minutes` },
  { key: "update", label: "Update a waiting client every", read: (d) => d.update, format: (v) => `${v} hours` },
  { key: "escalation", label: "Escalation contacts", read: (d) => [...d.escalation].sort(), format: (v) => ((v as string[]).length ? `${(v as string[]).length} chosen` : "Every Owner and Manager") },
  { key: "inbox", label: "Read client email", read: (d) => d.readInbox },
];

function Readiness({ ready, words }: { ready: boolean; words: string }) {
  return (
    <p className={cn("flex items-start gap-2 text-sm", ready ? "text-foreground" : "text-strong")}>
      {ready ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-foreground" aria-hidden /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />}
      <span className="[overflow-wrap:anywhere]">{words}</span>
    </p>
  );
}

function Authority({ view }: { view: CareSetupView }) {
  const { companyId } = useCompany();
  const set = useMutation(api.permissions.set);
  const { busy, error, run } = useRun();
  return (
    <Panel title="What Care may do" action={<Link href="/app/settings/agents" className="inline-flex items-center gap-1 text-sm font-medium text-brand-300 hover:underline">Agent Controls <ArrowUpRight className="size-3.5" aria-hidden /></Link>}>
      <div className="grid gap-3">
        <p className="text-sm text-muted-foreground">One setting per kind of action, the same policy Agent Controls shows. Refunds, credits, contract changes and anything a policy doesn’t allow are never Care’s: they stay on their existing decision path.</p>
        <FormError message={error} />
        <ul className="divide-y divide-border rounded-xl border border-border">
          {view.permissions.map((p) => (
            <li key={p.key} className="grid gap-2 px-3.5 py-3 sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-center">
              <div className="min-w-0">
                <p className="text-sm font-medium text-strong">{p.label}</p>
                {p.note ? <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{p.note}</p> : null}
                {!p.implemented ? <p className="text-xs font-medium text-warning-foreground">Not available yet: a person does this.</p> : null}
              </div>
              {p.implemented && p.level ? (
                <Select
                  aria-label={`Level for ${p.label}`}
                  value={p.level}
                  disabled={!view.canEdit || busy}
                  onValueChange={(value) => value && run(() => set({ companyId, action: p.key, level: value as Level }))}
                  options={LEVELS.filter((l) => RANK[l.value] <= RANK[p.ceiling as Level]).map((l) => ({ value: l.value, label: l.label }))}
                />
              ) : (
                <span className="text-sm text-muted-foreground">{p.state === "paused" ? "Paused" : "A person, always"}</span>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

/**
 * Two messages as Care would write them in the chosen tone, through the same code the server uses
 * (convex/lib/clientCare/words.ts). The email carries the signature exactly as the outbox appends it.
 */
function CarePreview({ tone, signature, companyName }: { tone: Voice["tone"]; signature: string; companyName: string }) {
  const first: Voice = { tone, sender: companyName, clientName: "Dana Lee", first: true };
  const options = [{ label: "Just the next visit (Friday)" }, { label: "Every visit from now on" }];
  const text = compose(first, `Got it. Should that apply ${numbered(options)}? Reply with the number.`);
  const handOff = compose({ ...first, first: false, channel: "email" }, "Thanks for your message. I've passed it to the team, who'll get back to you.");
  const email = signature.trim() ? `${handOff}\n\n${signature.trim()}` : handOff;
  return (
    <div className="mt-4 grid gap-3 rounded-xl border border-border bg-muted/30 p-3">
      <p className="text-sm font-medium text-strong">How this sounds</p>
      <MessagePreview channel="sms" body={text} note="Care's first reply on a request, asking which visit a change is for. With a sample client; it names your sender name from messaging settings if you have one." />
      <MessagePreview channel="email" body={email} note="A request handed to your team, by email, with your signature." />
    </div>
  );
}

/** What Care does with a client's message, from the settings being edited (convex/lib/clientCare). */
function requestFlow(draft: Draft): PlaybookFlow {
  const hours = draft.update.trim() || "24";
  return {
    id: "request",
    label: "A client writes",
    title: "When a client writes",
    steps: [
      { id: "arrives", kind: "trigger", when: "First", title: "A text or email arrives", summary: "Care opens a request for it and works out what the client is asking for." },
      { id: "answer", kind: "message", when: `Within ${draft.respond.trim() || "30"} minutes`, title: "Care answers", summary: "It answers from the client’s own bookings and invoices, or asks one question if it needs to. What it may do alone is set under Permissions." },
      { id: "team", kind: "agent", when: "If it needs work", title: "The right agent takes it", summary: "Dispatch for the schedule, Sales for extras, Quality and Retention for a complaint, Revenue for money." },
      { id: "update", kind: "message", when: `Every ${hours} hours`, title: "The client hears where it stands", summary: "Only while it’s really with the team, at most four times." },
      { id: "you", kind: "person", when: "Then", title: "It comes to you", summary: "A refund, a late change, anything Care has no way to do, or a request still open after its last update." },
    ],
    action: <a href="#voice" className={onVioletQuiet}>Change the timing</a>,
  };
}

export function CareSetupScreen() {
  const { companyId, name: companyName } = useCompany();
  const view = useStableQuery(api.clientCare.setup, { companyId });
  const save = useMutation(api.clientCare.saveSetup);
  const pause = useMutation(api.companies.pauseAgent);
  const resume = useMutation(api.companies.resumeAgent);
  const { busy, error, run } = useRun();
  // Edits are kept apart from what is saved: until someone changes a field, the form shows the saved settings.
  const [edited, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState(false);
  const [base, setBase] = useState<number | null>(null);
  const draft = edited ?? (view ? draftOf(view) : null);

  if (!view || !draft) {
    return (
      <>
        <Headline over="Playbook" title="When a client writes" />
        <div className="grid gap-5" aria-busy="true" aria-label="Loading Care’s Playbook">
          <Skeleton className="h-40 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      </>
    );
  }
  const edit = view.canEdit;
  const dirty = edited !== null && JSON.stringify(edited) !== JSON.stringify(draftOf(view));
  // Someone else saved after these edits began: the server refuses the save (expectedRevision), so say so first.
  const stale = dirty && base !== null && base !== view.settings.revision;
  const patch = (next: Partial<Draft>) => {
    setSaved(false);
    if (edited === null) setBase(view.settings.revision);
    setDraft({ ...draft, ...next });
  };
  const number = (value: string) => (value.trim() === "" ? undefined : Number(value));
  const submit = () =>
    run(async () => {
      await save({
        companyId,
        expectedRevision: base ?? view.settings.revision,
        settings: {
          requestTypes: draft.requestTypes as never,
          policy: { changeNoticeHours: number(draft.notice), lateChangeFeeCents: draft.fee.trim() === "" ? undefined : Math.round(Number(draft.fee) * 100), source: draft.source.trim() || undefined },
          tone: draft.tone,
          signature: draft.signature.trim() || undefined,
          escalationMemberIds: draft.escalation as Id<"members">[],
          respondWithinMinutes: number(draft.respond),
          updateEveryHours: number(draft.update),
          readInbox: draft.readInbox,
        },
      });
      setDraft(null);
      setBase(null);
      setSaved(true);
    });
  const changeReview = changeLines(view ? draftOf(view) : draft, draft, REVIEW_FIELDS);

  const requests = (
    <div className="grid gap-4">
      <Panel title="Which requests Care handles">
        <p className="mb-3 text-sm text-muted-foreground">Turned off, a request is recorded and handed to a person. Where Care works it, this is who acts.</p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {view.categories.map((c) => {
            const on = draft.requestTypes.includes(c.id);
            return (
              <li key={c.id}>
                <CheckboxRow checked={on} onCheckedChange={(checked) => patch({ requestTypes: checked ? [...draft.requestTypes, c.id] : draft.requestTypes.filter((id) => id !== c.id) })} title={c.words} description={on ? (ROUTES[c.id] ?? "Care answers it.") : "Goes to a person."} disabled={!edit} bordered />
              </li>
            );
          })}
        </ul>
      </Panel>
      <Panel title="Change policy">
        <p className="mb-3 text-sm text-muted-foreground">A client&apos;s own agreement comes first. This applies when it says nothing.</p>
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Change notice" hint="Changes inside this window come to you. Empty: every change does.">
            <NumberField value={draft.notice} onChange={(text) => patch({ notice: text })} disabled={!edit} suffix="hours" />
          </Field>
          <Field label="Late-change fee" hint="Shown to you on a late change. Care never applies or quotes it.">
            <MoneyField value={draft.fee} onChange={(text) => patch({ fee: text })} disabled={!edit} placeholder="Not set" />
          </Field>
          <Field label="Where this rule comes from" hint="For example, Service terms section 4.">
            <TextInput value={draft.source} onChange={(event) => patch({ source: event.target.value })} disabled={!edit} maxLength={200} />
          </Field>
        </div>
      </Panel>
    </div>
  );

  const voice = (
    <Panel title="How Care sounds and how fast it answers">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="grid gap-1.5">
          <span id="care-tone" className="text-sm font-medium text-strong">Tone</span>
          <Select aria-labelledby="care-tone" value={draft.tone} disabled={!edit} onValueChange={(value) => value && patch({ tone: value as Draft["tone"] })} options={[{ value: "warm", label: "Warm" }, { value: "direct", label: "Direct" }, { value: "formal", label: "Formal" }]} />
        </div>
        <Field label="Email signature" hint="Never a person’s name presented as the writer.">
          <TextArea rows={2} value={draft.signature} onChange={(event) => patch({ signature: event.target.value })} disabled={!edit} maxLength={300} />
        </Field>
        <Field label="First answer within">
          <NumberField value={draft.respond} onChange={(text) => patch({ respond: text })} disabled={!edit} suffix="minutes" />
        </Field>
        <Field label="Update a waiting client every" hint="Only while it’s really with the team; at most four times, then it comes to you.">
          <NumberField value={draft.update} onChange={(text) => patch({ update: text })} disabled={!edit} suffix="hours" />
        </Field>
      </div>
      <CarePreview tone={draft.tone} signature={draft.signature} companyName={companyName} />
    </Panel>
  );

  const escalation = (
    <Panel title="Who hears about urgent requests" action={<Link href="/app/settings/notifications" className="inline-flex items-center gap-1 text-sm font-medium text-brand-300 hover:underline">Notification settings <ArrowUpRight className="size-3.5" aria-hidden /></Link>}>
      <p className="mb-3 text-sm text-muted-foreground">With nobody chosen, every Owner and Manager is told, under their own notification settings.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {view.escalation.map((m) => (
          <CheckboxRow key={m.id} checked={draft.escalation.includes(m.id)} onCheckedChange={(checked) => patch({ escalation: checked ? [...draft.escalation, m.id] : draft.escalation.filter((id) => id !== m.id) })} title={m.name} description={m.role === "owner" ? "Owner" : "Manager"} disabled={!edit} bordered />
        ))}
      </div>
    </Panel>
  );

  const channels = (
    <div className="grid gap-4">
      <Panel title="Channels">
        <div className="grid gap-2.5">
          <Readiness ready={view.channels.sms.ready} words={view.channels.sms.words} />
          <Readiness ready={view.channels.email.ready} words={view.channels.email.words} />
          <p className="text-xs text-muted-foreground">
            Messages go as {view.channels.sender}. Sending hours, opt-outs and texting registration are checked for every message.{" "}
            <Link href="/app/texting" className="font-medium text-brand-300 hover:underline">
              Business texting
            </Link>{" "}
            ·{" "}
            <Link href="/app/settings/connected-apps?tool=gmail" className="font-medium text-brand-300 hover:underline">
              Connected inbox
            </Link>
          </p>
          <SwitchRow title="Read clients' email in the Care & Retention inbox" description="Only mail from an address on exactly one client's record, only new lines, nothing from before you turn this on. Nothing is deleted or moved." checked={draft.readInbox} onChange={(checked) => patch({ readInbox: checked })} disabled={!edit} effect="on-save" />
        </div>
      </Panel>
      <Panel title="Operating hours" action={<Link href="/app/settings/business" className="inline-flex items-center gap-1 text-sm font-medium text-brand-300 hover:underline">Change for everything <ArrowUpRight className="size-3.5" aria-hidden /></Link>}>
        <div className="grid gap-2 text-sm">
          <OriginChip origin="company" from="Business & hours" className="justify-self-start" />
          {view.hours.length ? (
            <ul className="grid gap-1 sm:grid-cols-2">
              {view.hours.map((h, i) => (
                <li key={i}>
                  <span className="font-medium text-strong">{DAYS[h.weekday]}</span> {clock(h.from)} to {clock(h.to)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">No operating hours are set, so Care offers times from the team’s availability alone.</p>
          )}
        </div>
      </Panel>
      <p className="text-xs text-muted-foreground">{view.readerNote}</p>
    </div>
  );

  const off = view.categories.filter((c) => !draft.requestTypes.includes(c.id)).length;
  const sections: PlaybookSection[] = [
    { id: "steps", label: "Step by step", flows: [requestFlow(draft)] },
    { id: "requests", label: "Requests", icon: ClipboardList, detail: draft.notice.trim() ? `Changes need ${draft.notice} hours’ notice` : "Which it handles, and your change policy", content: requests, badge: off ? `${off} to a person` : undefined },
    { id: "voice", label: "Voice & timing", icon: MessagesSquare, detail: `${draft.tone.charAt(0).toUpperCase()}${draft.tone.slice(1)}, first answer within ${draft.respond || "30"} minutes`, content: voice },
    { id: "permissions", label: "Permissions", icon: Hand, group: "detailed", detail: "What Care may do without asking", content: <Authority view={view} /> },
    { id: "escalation", label: "Escalation", icon: BellRing, group: "detailed", detail: draft.escalation.length ? `${draft.escalation.length} ${draft.escalation.length === 1 ? "person hears" : "people hear"} about urgent requests` : "Every Owner and Manager hears about urgent requests", content: escalation },
    { id: "channels", label: "Channels & hours", icon: Mail, group: "detailed", detail: "Texting, email and your hours", badge: !view.channels.sms.ready || !view.channels.email.ready ? "Needs setup" : undefined, attention: true, content: channels },
    { id: "workflows", label: "Workflows", icon: WorkflowIcon, group: "detailed", detail: "Your own rules for a complaint", content: <ComplaintWorkflow /> },
    { id: "history", label: "Change history", icon: HistoryIcon, group: "detailed", detail: "Who changed what, and when", content: <Panel title="Change history"><PlaybookHistory agent="care" /></Panel> },
  ];

  return (
    <>
      <div className="grid gap-5">
        {view.agent.reason ? <Readiness ready={false} words={view.agent.reason} /> : null}
        <PlaybookSections
          sections={sections}
          label="Care Playbook"
          actions={
            edit ? (
              <Button variant="outline" loading={busy} onClick={() => run(() => (view.agent.paused ? resume({ companyId, agent: "customer-care" }) : pause({ companyId, agent: "customer-care" })))}>
                {view.agent.paused ? <Play className="size-4" aria-hidden /> : <PauseCircleIcon className="size-4" aria-hidden />}
                {view.agent.paused ? "Resume Care" : "Pause Care"}
              </Button>
            ) : null
          }
          how={
            <HowItWorks
              does={["Understands each request from the shared Inbox", "Moves, skips and answers visits within your change policy", "Hands work to Dispatch, Sales, Quality, Retention or Revenue, and keeps the client updated"]}
              comesToYou={["Refunds, credits, discounts and contract changes", "Changes inside your notice window", "Anything it has no workflow for, or a type you leave to people"]}
            />
          }
        />
        {edit && dirty ? <ChangeReview changes={changeReview} affects={["New requests from now on"]} inFlight="Requests already open keep their promised update times." communication={[]} approvals={[]} /> : null}
        {edit ? (
          <SaveBar quiet canEdit dirty={dirty} saving={busy} error={error} notice={saved ? "Saved. Care uses it from its next step." : null} stale={stale} saveLabel="Save the Playbook" onSave={() => void submit()} onDiscard={() => setDraft(null)} />
        ) : (
          <p className="text-sm text-muted-foreground">Only the Owner changes Care’s Playbook.</p>
        )}
      </div>
    </>
  );
}
