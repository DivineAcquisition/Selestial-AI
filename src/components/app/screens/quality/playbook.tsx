"use client";

/**
 * How Quality works for this company: what it may do without asking, the company's own timing rules, where
 * its evidence comes from (each capability as checked, never assumed), the phone platform connection, and the
 * queue of conversations a person needs to link to the right visit.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, useRun } from "@/components/app/form";
import { PermissionRow } from "@/components/app/screens/agent-permissions";
import { PageHeader, Panel } from "@/components/app/shell";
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
import { Empty } from "./shared";
import { AskAbout, DetailedControls, DetailSection, Workflow } from "@/components/app/guided";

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
  const { companyId, role } = useCompany();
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
  const [saved, setSaved] = useState(false);
  const num = (text: string) => Number(text.replace(/[^\d]/g, ""));
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="A request link stays open for"><NumberField disabled={!edit} value={linkDays} onChange={setLinkDays} suffix="days" stepper /></Field>
        <Field label="Time the crew has to answer"><NumberField disabled={!edit} value={answerHours} onChange={setAnswerHours} suffix="hours" stepper /></Field>
        <Field label="Wait after completion before asking" hint="So related gaps go out in one message"><NumberField disabled={!edit} value={combine} onChange={setCombine} suffix="minutes" stepper /></Field>
        <Field label="Most requests to one person per visit" hint="Past this, a person decides"><NumberField disabled={!edit} value={maxRequests} onChange={setMaxRequests} stepper /></Field>
        <Field label="Cases before a pattern is proposed"><NumberField disabled={!edit} value={pattern} onChange={setPattern} stepper /></Field>
        <Field label="Keep preserved evidence after closing" hint="Empty: your company's ordinary deletion rules"><NumberField disabled={!edit} value={preserve} onChange={setPreserve} suffix="days" /></Field>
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
          <Button size="sm" loading={busy} onClick={() => run(async () => { await save({ companyId, settings: { linkDays: num(linkDays), cleanerAnswerHours: num(answerHours), combineMinutes: num(combine), maxRequestsPerVisit: num(maxRequests), patternMinimum: num(pattern), preserveDays: preserve.trim() ? num(preserve) : undefined, readPhonePlatform: readPhone, reader } }); setSaved(true); })}>Save rules</Button>
          {saved && !busy ? <span className="text-xs text-muted-foreground" role="status">Saved.</span> : null}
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
        <p className="text-sm text-muted-foreground">Quo isn&rsquo;t connected. {owner ? <Link className="font-medium text-brand-300 underline-offset-4 hover:underline" href="/app/settings/integrations/quo">Connect it in Settings › Integrations › Quo</Link> : "The Owner connects it in Settings › Integrations › Quo."}</p>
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
  if (!rows.length) return <div className="p-4"><Empty title="Nothing to link" body="When a call or text could be about more than one visit, or no visit at all, it waits here for a person. Quality never guesses." /></div>;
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
  const { companyId, role, timezone } = useCompany();
  const now = useNow();
  const permissions = useQuery(api.permissions.list, { companyId });
  const data = useStableQuery(api.quality.playbook, { companyId });
  const sourcesNeedingWork = data ? data.sources.filter((src) => src.state === "needs_attention").length : 0;
  return (
    <>
      <PageHeader title="Playbook" lead="How Quality reviews every completed visit and brings you only the exceptions." actions={<AskAbout prompt="Summarize completed visits that are missing evidence." label="Ask about quality" />} />
      <div className="grid gap-5">
        {data && !data.agent.ok ? <p className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-strong" role="status">{data.agent.reason}</p> : null}
        <Panel title="How a visit is reviewed">
          {data ? (
            <Workflow
              label="How a visit is reviewed"
              steps={[
                { id: "done", kind: "trigger", title: "A cleaner reports a visit done", summary: "Every completed visit is reviewed, not a sample." },
                { id: "check", kind: "action", title: "Quality checks it against your standards", summary: "Checklist, photos and timing, as your published standards ask. With none published, the checklist and Dispatch's photo counts are used.", fixed: <>Quality uses your standards as written and never invents a requirement. <Link href="/app/agents/quality/standards" className="font-medium text-brand-300 underline-offset-4 hover:underline">Edit standards and evidence</Link></> },
                { id: "evidence", kind: "message", title: "Missing evidence: ask the crew", summary: `The crew has ${data.settings.cleanerAnswerHours} hours to answer, with at most ${data.settings.maxRequestsPerVisit} ${data.settings.maxRequestsPerVisit === 1 ? "request" : "requests"} per visit. Nothing about blame is written.`, fixed: "Change these numbers under Timing and limits below." },
                { id: "case", kind: "action", title: "A concern: Quality opens a case", summary: "With the evidence for and against, kept apart from the customer's own words." },
                { id: "correct", kind: "action", title: "Corrective work is prepared", summary: "A correction visit or a question for the customer, handed to Retention, which owns the customer conversation." },
                { id: "you", kind: "person", title: "You decide what happened", summary: "Quality suggests a finding; a person confirms it." },
              ]}
            />
          ) : (
            <Skeleton className="h-64 rounded-xl" />
          )}
        </Panel>

        <Panel title="Always a person">
          <ul className="grid list-disc gap-1 pl-5 text-sm text-foreground">
            <li>Confirming or rejecting a finding. Quality suggests; a person decides what happened.</li>
            <li>Anything about a cleaner&rsquo;s pay, standing, discipline or schedule.</li>
            <li>Serious incidents: injury, damage, theft, safety and conduct. Owner only, evidence preserved, nothing admitted or promised.</li>
            <li>Publishing a standard and adopting an improvement.</li>
          </ul>
        </Panel>

        <section id="associations">
          <Panel title="Conversations to link">
            <LinkQueue />
          </Panel>
        </section>

        <DetailedControls lead="Timing, permissions and the connections Quality reads evidence from.">
          <DetailSection kind="timing" summary={data ? `Crew answers within ${data.settings.cleanerAnswerHours} h · ${data.settings.maxRequestsPerVisit} requests per visit` : undefined}>
            {data ? <Rules data={data} /> : <Skeleton className="h-64 rounded-xl" />}
          </DetailSection>
          <DetailSection kind="permissions" summary="What Quality may do without asking">
            {permissions ? (
              <div className="grid gap-4">
                {SECTIONS.map((section) => (
                  <div key={section.title} className="grid gap-2">
                    <p className="text-sm font-medium text-strong">{section.title}</p>
                    <p className="-mt-1 text-xs text-muted-foreground">{section.lead}</p>
                    {permissions.actions.filter((a) => section.keys.includes(a.key)).map((action) => <PermissionRow key={action.key} action={action} canEdit={role === "owner"} />)}
                  </div>
                ))}
              </div>
            ) : <Skeleton className="h-20 rounded-xl" />}
          </DetailSection>
          <DetailSection kind="diagnostics" id="diagnostics" title="Where evidence comes from" summary={data ? (sourcesNeedingWork ? `${sourcesNeedingWork} ${sourcesNeedingWork === 1 ? "source needs" : "sources need"} attention` : "Connections and what each can read") : undefined}>
            {data ? (
              <div className="grid gap-4">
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
                <div className="grid gap-2"><p className="text-sm font-semibold text-strong">Quo (formerly OpenPhone)</p><QuoPanel data={data} /></div>
                <div className="grid gap-2"><p className="text-sm font-semibold text-strong">HighLevel</p><HighLevelPanel data={data} /></div>
              </div>
            ) : <Skeleton className="h-40 rounded-xl" />}
          </DetailSection>
        </DetailedControls>
      </div>
    </>
  );
}
