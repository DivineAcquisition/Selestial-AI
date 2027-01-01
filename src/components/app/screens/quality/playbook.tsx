"use client";

/**
 * How Quality works for this company: what it may do without asking, the company's own timing rules, where
 * its evidence comes from (each capability as checked, never assumed), the phone platform connection, and the
 * queue of conversations a person needs to link to the right visit.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { HowItWorks, MessagePreview, PlaybookHistory, PlaybookSections, type PlaybookFlow, type PlaybookSection, EmptyState } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { Field, FormError, useRun } from "@/components/app/form";
import { PermissionRow } from "@/components/app/screens/agent-permissions";
import { useUnsavedWarning } from "@/components/app/settings/save-bar";
import { onVioletQuiet } from "@/components/app/one-answer";
import { CameraIcon, Clock, Hand, HistoryIcon, Link2, MessagesSquare } from "@/components/icons";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/fields/number";
import { Checkbox } from "@/components/ui/selection/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";

import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { cleanerReminderMessage, cleanerRequestMessage } from "../../../../../convex/lib/quality/messages";
type Playbook = FunctionReturnType<typeof api.quality.playbook>;

const SECTIONS: { title: string; lead: string; keys: string[] }[] = [
  { title: "Reviewing visits", lead: "Checking a completed visit against your standard, and opening a case when something needs looking into.", keys: ["quality.review_completion", "quality.open_case", "quality.verify_correction"] },
  { title: "Asking for evidence", lead: "Asking the crew for missing photos or their account, and one reminder. Nothing about blame is ever written.", keys: ["quality.request_cleaner_evidence", "quality.remind_outstanding"] },
  { title: "The customer and corrections", lead: "Retention owns the customer conversation. Quality prepares the question or the correction and hands it over.", keys: ["quality.customer_clarification", "quality.prepare_correction"] },
  { title: "Improvements", lead: "A proposal always goes to the Owner. Quality never changes a standard or a policy by itself.", keys: ["quality.propose_improvement"] },
];

const SOURCE_TONE = { connected: "success", needs_attention: "warning", checking: "info", not_connected: "outline", not_available: "outline" } as const;
const SOURCE_WORDS = { connected: "Connected", needs_attention: "Needs attention", checking: "Checking", not_connected: "Not connected", not_available: "Not available" } as const;
const CAP_WORDS = { available: "Available", unavailable: "Not available", unknown: "Not checked yet", not_used: "Not used", limited: "Limited" } as const;

function Rules({ data }: { data: Playbook }) {
  const { companyId, role, name: companyName } = useCompany();
  const save = useMutation(api.quality.saveSettings);
  const { busy, error, run } = useRun();
  const s = data.settings;
  const edit = role === "owner";
  const [linkDays, setLinkDays] = useState(String(s.linkDays));
  const [answerHours, setAnswerHours] = useState(String(s.cleanerAnswerHours));
  const [combine, setCombine] = useState(String(s.combineMinutes));
  const [maxRequests, setMaxRequests] = useState(String(s.maxRequestsPerVisit));
  const [pattern, setPattern] = useState(String(s.patternMinimum));
  const [preserve, setPreserve] = useState(s.preserveDays === null ? "" : String(s.preserveDays));
  const [readPhone, setReadPhone] = useState(s.readPhonePlatform);
  const [reader, setReader] = useState(s.reader);
  const num = (text: string) => Number(text.replace(/[^\d]/g, ""));
  const values = { linkDays: num(linkDays), cleanerAnswerHours: num(answerHours), combineMinutes: num(combine), maxRequestsPerVisit: num(maxRequests), patternMinimum: num(pattern), preserveDays: preserve.trim() ? num(preserve) : undefined, readPhonePlatform: readPhone, reader };
  const stored = JSON.stringify({ linkDays: s.linkDays, cleanerAnswerHours: s.cleanerAnswerHours, combineMinutes: s.combineMinutes, maxRequestsPerVisit: s.maxRequestsPerVisit, patternMinimum: s.patternMinimum, preserveDays: s.preserveDays ?? undefined, readPhonePlatform: s.readPhonePlatform, reader: s.reader });
  // What was last saved from here, until the stored settings say otherwise; "Saved." only while nothing has changed since.
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const changed = JSON.stringify(values) !== (savedAs ?? stored);
  const leave = useUnsavedWarning(edit && changed, undefined, "Quality's rules");
  return (
    <div className="grid gap-4">
      {leave}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="A request link stays open for"><NumberField disabled={!edit} value={linkDays} onChange={setLinkDays} suffix="days" stepper /></Field>
        <Field label="Time the crew has to answer"><NumberField disabled={!edit} value={answerHours} onChange={setAnswerHours} suffix="hours" stepper /></Field>
        <Field label="Wait after completion before asking" hint="So related gaps go out in one message"><NumberField disabled={!edit} value={combine} onChange={setCombine} suffix="minutes" stepper /></Field>
        <Field label="Most requests to one person per visit" hint="Past this, a person decides"><NumberField disabled={!edit} value={maxRequests} onChange={setMaxRequests} stepper /></Field>
        <Field label="Cases before a pattern is proposed"><NumberField disabled={!edit} value={pattern} onChange={setPattern} stepper /></Field>
        <Field label="Keep preserved evidence after closing" hint="Empty: your company's ordinary deletion rules"><NumberField disabled={!edit} value={preserve} onChange={setPreserve} suffix="days" /></Field>
      </div>
      <div className="grid gap-3 rounded-xl border border-border bg-muted/30 p-3">
        <p className="text-sm font-medium text-strong">What the crew receives</p>
        <MessagePreview
          channel="sms"
          linkLabel="photo and answer page"
          body={cleanerRequestMessage({ cleanerName: "Maria Santos", companyName, where: "Oak Park", when: "Monday", due: "Tuesday", purpose: "missing_evidence", count: 2 })}
          note="A request for two missing photos, with a sample cleaner and visit. Each real request names only what is missing from that visit."
        />
        <MessagePreview
          channel="sms"
          linkLabel="photo and answer page"
          body={cleanerReminderMessage({ cleanerName: "Maria Santos", companyName, when: "Monday" })}
          note="The one reminder, sent only when Quality may send it without asking. After that, an unanswered request is recorded, never treated as an admission."
        />
      </div>
      <label className="flex items-start gap-3 text-sm">
        <Checkbox className="mt-1" disabled={!edit} checked={readPhone} onCheckedChange={(c) => setReadPhone(c)} />
        <span><span className="font-medium text-strong">Read calls and texts from the connected phone platform</span><span className="block text-xs text-muted-foreground">Only what the platform already holds. Quality never starts a recording or changes recording settings.</span></span>
      </label>
      <label className="flex items-start gap-3 text-sm">
        <Checkbox className="mt-1" disabled={!edit} checked={reader} onCheckedChange={(c) => setReader(c)} />
        <span><span className="font-medium text-strong">Ask the AI reader to suggest findings</span><span className="block text-xs text-muted-foreground">Suggestions only: a person reviews each one, and anything not tied to a record is dropped. Credits are held before each read and charged once.</span></span>
      </label>
      {edit ? (
        <div className="flex items-center gap-3">
          <Button size="sm" loading={busy} disabled={!changed} onClick={() => run(async () => { await save({ companyId, settings: values }); setSavedAs(JSON.stringify(values)); })}>Save rules</Button>
          <span className="text-xs text-muted-foreground" role="status" aria-live="polite">{busy ? "Saving…" : changed ? "You have unsaved changes." : savedAs ? "Saved." : ""}</span>
        </div>
      ) : <p className="text-xs text-muted-foreground">Only the Owner changes these.</p>}
      <FormError message={error} />
    </div>
  );
}

type Reader = NonNullable<Playbook["quo"]["reader"]>;

/** Where Quality's reading of one platform stands, and the Owner's controls for it. */
function ReaderState({ reader, onStop }: { reader: Reader; onStop: () => Promise<unknown> }) {
  const { companyId, role, timezone } = useCompany();
  const now = useNow();
  const recheck = useMutation(api.qualityComms.recheck);
  const { busy, error, run } = useRun();
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={reader.status === "connected" ? "success" : reader.status === "checking" ? "info" : "warning"} size="sm">{reader.status === "connected" ? "Reading" : reader.status === "checking" ? "Checking" : reader.status === "expired" ? "Needs reconnecting" : "Needs attention"}</Badge>
        {reader.lastSuccessAt ? <span className="text-xs text-muted-foreground">Last read {whenLabel(reader.lastSuccessAt, now, timezone)}</span> : null}
        {reader.failures ? <span className="text-xs text-warning-foreground">{reader.failures} failed {reader.failures === 1 ? "attempt" : "attempts"} in a row</span> : null}
        <span className="text-xs text-muted-foreground">Reading from {whenLabel(reader.readFrom, now, timezone)}</span>
      </div>
      {reader.problem ? <p className="text-sm text-warning-foreground">{reader.problem}</p> : null}
      {role === "owner" ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" loading={busy} onClick={() => run(() => recheck({ companyId, connectionId: reader.id }))}>Check again</Button>
          <Button size="sm" variant="ghost" loading={busy} onClick={() => run(onStop)}>Stop reading</Button>
        </div>
      ) : null}
      <FormError message={error} />
    </div>
  );
}

function QuoPanel({ data }: { data: Playbook }) {
  const { companyId, role } = useCompany();
  const start = useMutation(api.qualityComms.startQuoReading);
  const stop = useMutation(api.qualityComms.stopReading);
  const { busy, error, run } = useRun();
  const [days, setDays] = useState<0 | 7 | 30>(0);
  const { shared, reader } = data.quo;
  const owner = role === "owner";
  return (
    <div className="grid gap-3 p-4">
      <p className="text-sm text-foreground">Quality reads calls, transcripts Quo has finished, Quo&rsquo;s own summaries and incoming texts through the same Quo connection your agents text through: one key, one setup. Selestial never copies recordings, changes recording settings, or sends anything to read.</p>
      {!shared ? (
        <p className="text-sm text-muted-foreground">Quo isn&rsquo;t connected. {owner ? <Link className="font-medium text-brand-300 underline-offset-4 hover:underline" href="/app/settings/connected-apps/quo">Connect it in Settings › Connected apps › Quo</Link> : "The Owner connects it in Settings › Connected apps › Quo."}</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">Connected numbers: {shared.numbers.length ? shared.numbers.join(", ") : "none chosen yet"}{shared.webhook ? "" : " · Quo's notices aren't set up yet, so new calls arrive only when Quality next checks"}</p>
          {reader ? (
            <ReaderState reader={reader} onStop={() => stop({ companyId, connectionId: reader.id })} />
          ) : owner ? (
            <>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Read from">
                {([0, 7, 30] as const).map((d) => <Button key={d} size="sm" variant={days === d ? "secondary" : "ghost"} aria-pressed={days === d} onClick={() => setDays(d)}>{d === 0 ? "From now" : `Last ${d} days`}</Button>)}
              </div>
              <p className="text-xs text-muted-foreground">Conversations from before you turn this on are kept as history: they never start a request or a correction on their own.</p>
              <div><Button size="sm" loading={busy} disabled={!shared.numbers.length} onClick={() => run(() => start({ companyId, readDays: days }))}>Read calls through Quo</Button></div>
            </>
          ) : <p className="text-xs text-muted-foreground">The Owner turns call reading on.</p>}
          {reader && !data.settings.readPhonePlatform ? <p className="text-xs font-medium text-warning-foreground">Reading is on for Quo, but reading for quality evidence is off. Turn it on under Your rules.</p> : null}
        </>
      )}
      <FormError message={error} />
    </div>
  );
}

function HighLevelPanel({ data }: { data: Playbook }) {
  const { companyId, role } = useCompany();
  const start = useMutation(api.qualityHighLevel.start);
  const stop = useMutation(api.qualityComms.stopReading);
  const { busy, error, run } = useRun();
  const { available, reader } = data.highlevel;
  const owner = role === "owner";
  return (
    <div className="grid gap-3 p-4">
      <p className="text-sm text-foreground">Install Selestial&rsquo;s HighLevel app on your sub-account so Quality can read its texts, emails and call transcriptions as evidence. The app asks only to read. Selestial never sends through HighLevel and never fetches call recordings.</p>
      {!available ? (
        <p className="text-sm text-muted-foreground">Not available yet: Selestial&rsquo;s app is waiting on HighLevel&rsquo;s Marketplace registration.</p>
      ) : reader ? (
        <ReaderState reader={reader} onStop={() => stop({ companyId, connectionId: reader.id })} />
      ) : owner ? (
        <div><Button size="sm" loading={busy} onClick={() => run(async () => { const { url } = await start({ companyId, returnTo: window.location.origin }); window.location.assign(url); })}>Install the HighLevel app</Button></div>
      ) : <p className="text-xs text-muted-foreground">The Owner installs the HighLevel app.</p>}
      {reader?.status === "expired" && owner ? <div><Button size="sm" variant="outline" loading={busy} onClick={() => run(async () => { const { url } = await start({ companyId, returnTo: window.location.origin }); window.location.assign(url); })}>Install again</Button></div> : null}
      <FormError message={error} />
    </div>
  );
}

function LinkQueue() {
  const { companyId, timezone, role } = useCompany();
  const now = useNow();
  const rows = useQuery(api.qualityComms.associations, role === "office" ? "skip" : { companyId });
  const link = useMutation(api.qualityComms.link);
  const dismiss = useMutation(api.qualityComms.dismiss);
  const unlink = useMutation(api.qualityComms.unlink);
  const { busy, error, run } = useRun();
  if (role === "office") return <p className="p-4 text-sm text-muted-foreground">A manager or the Owner links conversations to visits.</p>;
  if (rows === undefined) return <Skeleton className="m-4 h-24 rounded-xl" />;
  if (!rows.length) return <div className="p-4"><EmptyState title="Nothing to link" detail="When a call or text could be about more than one visit, or no visit at all, it waits here for a person. Quality never guesses." /></div>;
  return (
    <ul className="divide-y divide-border">
      {rows.map((a) => (
        <li key={a.id} className="grid gap-2 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="outline" size="sm">{a.kind === "call" ? "Call" : "Text"} · {a.direction === "incoming" ? "incoming" : "outgoing"}</Badge>
            <span>{whenLabel(a.occurredAt, now, timezone)}</span>
          </div>
          {a.excerpt ? <blockquote className="border-l-2 border-border pl-3 text-sm text-foreground">{a.excerpt}</blockquote> : null}
          <p className="text-xs text-muted-foreground">Why it needs a person: {a.why}</p>
          <ul className="grid gap-1.5">
            {a.candidates.map((c) => (
              <li key={c.jobId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                <span>
                  <span className="font-medium text-strong">{c.customer}</span> · {c.service} · {c.property} · {whenLabel(c.startsAt, now, timezone)}
                  {c.for.length ? <span className="block text-xs text-muted-foreground">Points to it: {c.for.join("; ")}</span> : null}
                  {c.against.length ? <span className="block text-xs text-muted-foreground">Against: {c.against.join("; ")}</span> : null}
                </span>
                <Button size="sm" variant="outline" loading={busy} onClick={() => run(() => link({ companyId, associationId: a.id, jobId: c.jobId as Id<"jobs"> }))}>Link to this visit</Button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" loading={busy} onClick={() => run(() => unlink({ companyId, associationId: a.id }))}>None of these</Button>
            <Button size="sm" variant="ghost" loading={busy} onClick={() => run(() => dismiss({ companyId, associationId: a.id }))}>Not about a visit</Button>
          </div>
        </li>
      ))}
      <FormError message={error} />
    </ul>
  );
}

export function QualityPlaybookScreen() {
  const { companyId, role, timezone, name: companyName } = useCompany();
  const now = useNow();
  const permissions = useQuery(api.permissions.list, { companyId });
  const data = useStableQuery(api.quality.playbook, { companyId });
  const toLink = useQuery(api.qualityComms.associations, role === "office" ? "skip" : { companyId });
  const sourceGaps = data ? data.sources.filter((src) => src.state === "needs_attention").length : 0;

  const authority = (
    <div className="grid gap-4">
      {SECTIONS.map((section) => (
        <Panel key={section.title} title={section.title}>
          <p className="mb-3 text-sm text-muted-foreground">{section.lead}</p>
          {permissions ? (
            <ul className="divide-y divide-border">
              {permissions.actions.filter((a) => section.keys.includes(a.key)).map((action) => <PermissionRow key={action.key} action={action} canEdit={role === "owner"} />)}
            </ul>
          ) : <Skeleton className="h-20 rounded-xl" />}
        </Panel>
      ))}
      <Panel title="Always a person">
        <ul className="grid list-disc gap-1 pl-5 text-sm text-foreground">
          <li>Confirming or rejecting a finding. Quality suggests; a person decides what happened.</li>
          <li>Anything about a cleaner&rsquo;s pay, standing, discipline or schedule. Their visit pass rate is information for owners and managers; it changes nothing by itself.</li>
          <li>Serious incidents: injury, damage, theft, safety and conduct. Restricted to the Owner, evidence preserved, and nothing admitted, promised or reported on the company&rsquo;s behalf.</li>
          <li>Publishing a standard and adopting an improvement.</li>
        </ul>
      </Panel>
    </div>
  );

  const sources = (
    <Panel title="Where evidence comes from">
      {data ? (
        <ul className="grid gap-3">
          {data.sources.map((src) => (
            <li key={src.id} className="grid gap-2 rounded-xl border border-border bg-background p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-strong">{src.name}</span>
                <Badge variant={SOURCE_TONE[src.state]} size="sm">{SOURCE_WORDS[src.state]}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">{src.detail}{src.lastSuccessAt ? ` Last read ${whenLabel(src.lastSuccessAt, now, timezone)}.` : ""}</p>
              <dl className="grid gap-1 text-xs sm:grid-cols-2">
                {src.capabilities.map((c) => (
                  <div key={c.label} className="flex gap-2">
                    <dt className="w-28 shrink-0 text-muted-foreground">{c.label}</dt>
                    <dd><span className="font-medium text-strong">{CAP_WORDS[c.state]}</span>{c.note ? <span className="text-muted-foreground"> · {c.note}</span> : null}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      ) : <Skeleton className="h-40 rounded-xl" />}
    </Panel>
  );

  const connections = (
    <div className="grid gap-4">
      <Panel title="Quo (formerly OpenPhone)" flush>{data ? <QuoPanel data={data} /> : <Skeleton className="m-4 h-24 rounded-xl" />}</Panel>
      <Panel title="HighLevel" flush>{data ? <HighLevelPanel data={data} /> : <Skeleton className="m-4 h-24 rounded-xl" />}</Panel>
    </div>
  );

  const sections: PlaybookSection[] = [
    { id: "steps", label: "Step by step", flows: data ? [visitFlow(data.settings, companyName)] : [], content: data ? undefined : <Skeleton className="h-64 rounded-[1.75rem]" /> },
    { id: "authority", label: "What Quality may do", icon: Hand, detail: "What it does alone, and what it asks first", content: authority },
    { id: "rules", label: "Timing & evidence", icon: Clock, group: "detailed", detail: data ? `The crew has ${data.settings.cleanerAnswerHours} hours to answer` : "How long each thing waits", content: <Panel title="Your rules">{data ? <Rules data={data} /> : <Skeleton className="h-64 rounded-xl" />}</Panel> },
    { id: "sources", label: "Evidence sources", icon: CameraIcon, group: "detailed", detail: "Photos, calls and texts it can read", badge: sourceGaps ? `${sourceGaps} to fix` : undefined, attention: true, content: sources },
    { id: "connections", label: "Connections", icon: Link2, group: "detailed", detail: "Quo and HighLevel", content: connections },
    { id: "associations", label: "Conversations to link", icon: MessagesSquare, group: "detailed", detail: toLink && toLink.length ? "Match each one to its visit" : "None waiting", badge: toLink && toLink.length ? `${toLink.length} to link` : undefined, attention: true, content: <Panel title="Conversations to link" flush><LinkQueue /></Panel> },
    { id: "history", label: "Change history", icon: HistoryIcon, group: "detailed", detail: "Who changed what, and when", content: <Panel title="Change history"><PlaybookHistory agent="quality" /></Panel> },
  ];

  return (
    <div className="grid gap-5">
      {data && !data.agent.ok ? <p className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-strong" role="status">{data.agent.reason}</p> : null}
      <PlaybookSections
        sections={sections}
        label="Quality Playbook"
        how={
          <HowItWorks
            does={["Reviews every completed visit against your standard", "Asks the crew for missing photos or their account, with one reminder", "Prepares corrections and hands the customer conversation to Retention"]}
            comesToYou={["Confirming or rejecting a finding", "Anything about a cleaner’s pay, standing or schedule", "Serious incidents: injury, damage, theft, safety and conduct (Owner only)", "Publishing a standard or adopting an improvement"]}
          />
        }
      />
    </div>
  );
}

/** What Quality does once a visit is done, from the company's saved rules (convex/lib/quality). */
function visitFlow(s: Playbook["settings"], companyName: string): PlaybookFlow {
  const sample = { cleanerName: "Maria Santos", companyName, when: "Monday" };
  return {
    id: "visit",
    label: "Visit done",
    title: "After a visit is done",
    steps: [
      { id: "done", kind: "trigger", when: "First", title: "The crew finishes", summary: "Every completed visit is reviewed." },
      { id: "check", kind: "agent", when: "Then", title: "Quality checks it", summary: "The checklist, the photos and anything reported, against your published standard.", fixed: "Quality uses your standards as written and never changes one." },
      {
        id: "ask",
        kind: "message",
        when: s.combineMinutes ? `After ${s.combineMinutes} minutes` : "At once",
        title: "It asks for what’s missing",
        summary: `Only when something is missing, in one message. ${s.cleanerAnswerHours} hours to answer, with one reminder. At most ${s.maxRequestsPerVisit} ${s.maxRequestsPerVisit === 1 ? "request" : "requests"} to one person about a visit.`,
        details: (
          <div className="grid gap-4 @3xl/line:grid-cols-2">
            <MessagePreview channel="sms" linkLabel="photo and answer page" body={cleanerRequestMessage({ ...sample, where: "Oak Park", due: "Tuesday", purpose: "missing_evidence", count: 2 })} note="With a sample cleaner and visit." />
            <MessagePreview channel="sms" linkLabel="photo and answer page" body={cleanerReminderMessage(sample)} note="The one reminder. It goes only when Quality may send it without asking." />
          </div>
        ),
      },
      { id: "you", kind: "person", when: "Then", title: "You decide the finding", summary: "Confirm it or reject it. Quality prepares the correction, and Retention talks to the customer.", fixed: "An unanswered request is recorded, never treated as an admission." },
    ],
    action: <a href="#rules" className={onVioletQuiet}>Change the timing</a>,
  };
}
