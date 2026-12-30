"use client";

/**
 * One company notice in full: whether it runs, its channels, timing and approval, who else already does this, and its words.
 *
 * The words are versioned. A draft is used for nothing until an Owner publishes it, an earlier version can be brought back,
 * and the previews come from the functions that make the real message. "Capture a test" goes one step further: it takes
 * what the sender would hand the email provider and shows that, without sending it.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useDeferredValue, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { CircleAlertIcon, DesktopIcon, DeviceMobileIcon, FileText, MessageSquareText } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Disclosure, DurationField } from "@/components/ui/fields";
import { CheckboxRow, RadioGroup, SegmentedControl, Select, SwitchRow } from "@/components/ui/selection";
import { Sheet, SheetDescription, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { NoticeRow, Overview } from "./company-notices";
import { overlapWords } from "./company-notices";
import { Frame } from "./email-previews";

type Words = { sms: string; subject: string; preheader: string; email: string; action: string };
type Shown = (typeof api.notices.previewWords)["_returnType"];
type Captured = (typeof api.notices.captureTest)["_returnType"];
type View = "desktop" | "mobile" | "text" | "sms";

const when = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));
/** Cost is kept in units of $0.0001. */
const cents = (units: number) => `$${(units / 10_000).toFixed(units % 100 ? 4 : 2)}`;

export function smsWords(sms: { segments: number; encoding: string; characters: number; cost: number }): string {
  return `About ${sms.characters} characters with a private link: ${sms.segments} text segment${sms.segments === 1 ? "" : "s"}, ${cents(sms.cost)} each time${sms.encoding === "ucs2" ? ". A special character makes it longer to send" : ""}.`;
}

function Bubble({ body }: { body: string }) {
  return <blockquote className="max-w-sm rounded-2xl rounded-bl-md border border-border bg-card px-3.5 py-2.5 text-sm leading-relaxed break-words whitespace-pre-line text-strong">{body}</blockquote>;
}

/** The message as each reader gets it: a desktop or phone mail program, plain text, or a text message. */
export function NoticePreview({ shown, customer = false }: { shown: Shown; /** Whether it goes to customers, whose first text says how to stop. */ customer?: boolean }) {
  const views: { id: View; label: React.ReactNode }[] = [
    ...(shown.sms ? [{ id: "sms" as const, label: <span className="inline-flex items-center gap-1.5"><MessageSquareText aria-hidden className="size-3.5" />Text</span> }] : []),
    ...(shown.email
      ? [
          { id: "desktop" as const, label: <span className="inline-flex items-center gap-1.5"><DesktopIcon aria-hidden className="size-3.5" />Email</span> },
          { id: "mobile" as const, label: <span className="inline-flex items-center gap-1.5"><DeviceMobileIcon aria-hidden className="size-3.5" />Phone</span> },
          { id: "text" as const, label: <span className="inline-flex items-center gap-1.5"><FileText aria-hidden className="size-3.5" />Plain text</span> },
        ]
      : []),
  ];
  const [picked, setView] = useState<View | null>(null);
  const view = views.find((one) => one.id === picked)?.id ?? views[0]?.id;
  if (!view) return <p className="text-sm text-muted-foreground">Correct the words to see the preview again.</p>;
  return (
    <div className="grid gap-3">
      {views.length > 1 ? <SegmentedControl label="Preview as" hideLabel density="compact" value={view} onChange={setView} options={views} /> : null}
      {view === "sms" && shown.sms ? (
        <>
          <Bubble body={shown.sms.body} />
          <p className="text-xs text-muted-foreground">{smsWords(shown.sms)}</p>
          {customer ? <p className="text-xs text-muted-foreground">The first text each customer gets from you also ends with “Reply STOP to opt out.” That one can cost a segment more.</p> : null}
        </>
      ) : shown.email ? (
        <>
          <p className="text-sm text-strong">
            <span className="text-muted-foreground">Subject:</span> {shown.email.subject}
          </p>
          {view === "text" ? <pre className="max-h-96 overflow-auto rounded-xl border border-border bg-card p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-strong">{shown.email.text}</pre> : <Frame key={view} html={shown.email.html} width={view === "mobile" ? "mobile" : "desktop"} title="Email preview" />}
        </>
      ) : null}
      <p className="text-xs text-muted-foreground">Made-up customer and times. Nothing is sent from here.</p>
    </div>
  );
}

const PART: Record<keyof Words, string> = { sms: "Text message", subject: "Email subject", preheader: "Line after the subject", email: "Email", action: "Button" };

function WordsEditor({ rule, customer }: { rule: NoticeRow["key"]; customer: boolean }) {
  const { companyId } = useCompany();
  const found = useQuery(api.notices.template, { companyId, rule });
  if (found === undefined) return <Skeleton className="h-64 rounded-xl" />;
  if (found === null) return null;
  // A save, a publish or a revert elsewhere starts the editor again from what is kept now.
  return <WordsForm key={`${found.current.version}:${found.draft?.version ?? 0}`} rule={rule} customer={customer} found={found} />;
}

function WordsForm({ rule, customer, found }: { rule: NoticeRow["key"]; customer: boolean; found: NonNullable<(typeof api.notices.template)["_returnType"]> }) {
  const { companyId, role, timezone } = useCompany();
  const saveWords = useMutation(api.notices.saveWords);
  const publish = useMutation(api.notices.publishWords);
  const restore = useMutation(api.notices.restoreWords);
  const capture = useMutation(api.notices.captureTest);
  const kept = found.draft?.words ?? found.current.words;
  const [words, setWords] = useState<Words>(kept);
  const [captured, setCaptured] = useState<Captured | null>(null);
  const { busy, error, run } = useRun();
  const dirty = (Object.keys(words) as (keyof Words)[]).some((part) => words[part] !== kept[part]);
  // The preview follows a moment behind the typing, and the last good one stays while the next is made.
  const asked = useDeferredValue(words);
  const live = useQuery(api.notices.previewWords, dirty ? { companyId, rule, words: asked } : "skip");
  const [last, setLast] = useState<Shown>(found.preview);
  const shown = dirty ? (live ?? last) : found.preview;
  if (live && live !== last) setLast(live);
  const problem = (part: keyof Words) => shown.problems.find((one) => one.part === part)?.words ?? null;
  const set = (part: keyof Words) => (event: { target: { value: string } }) => setWords((now) => ({ ...now, [part]: event.target.value }));
  const sms = found.channels.includes("sms");
  const email = found.channels.includes("email");
  const owner = role === "owner";
  return (
    <div className="grid gap-5">
      <div className="grid gap-4">
        {sms ? (
          <Field label={PART.sms} error={problem("sms")}>
            <TextArea rows={4} value={words.sms} onChange={set("sms")} maxLength={400} />
          </Field>
        ) : null}
        {email ? (
          <>
            <Field label={PART.subject} error={problem("subject")}>
              <TextInput value={words.subject} onChange={set("subject")} maxLength={160} />
            </Field>
            <Field label={PART.preheader} hint="Inboxes show it beside the subject." error={problem("preheader")}>
              <TextInput value={words.preheader} onChange={set("preheader")} maxLength={180} />
            </Field>
            <Field label={PART.email} error={problem("email")}>
              <TextArea rows={7} value={words.email} onChange={set("email")} maxLength={1700} />
            </Field>
            {found.variables.some((one) => one.name === "link") ? (
              <Field label={PART.action} hint="Say what it does. “Powered by Selestial” is added beneath, small, on every customer email." error={problem("action")}>
                <TextInput value={words.action} onChange={set("action")} maxLength={50} />
              </Field>
            ) : null}
          </>
        ) : null}
        <Disclosure title="What you can fill in" summary={found.variables.map((one) => `{${one.name}}`).join(" ")}>
          <dl className="grid gap-1.5 text-xs">
            {found.variables.map((one) => (
              <div key={one.name} className="flex flex-wrap gap-x-2">
                <dt className="font-mono text-strong">
                  {`{${one.name}}`}
                  {one.required ? <span className="font-sans text-muted-foreground"> (needed)</span> : null}
                </dt>
                <dd className="text-muted-foreground">{one.about}</dd>
              </div>
            ))}
          </dl>
        </Disclosure>
      </div>
      <NoticePreview shown={shown} customer={customer} />
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" loading={busy} disabled={!dirty || shown.problems.length > 0} onClick={() => void run(() => saveWords({ companyId, rule, words, expectedVersion: found.current.version }))}>
          Save as a draft
        </Button>
        {found.draft && !dirty ? (
          <Button size="sm" variant="outline" loading={busy} disabled={!owner} title={owner ? undefined : "Only an Owner can publish words"} onClick={() => void run(() => publish({ companyId, rule, version: found.draft!.version }))}>
            Publish version {found.draft.version}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" loading={busy} disabled={dirty || shown.problems.length > 0} onClick={() => void run(async () => setCaptured(await capture({ companyId, rule })))}>
          Capture a test
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {found.draft && !dirty ? `A draft is saved. Messages keep using ${found.current.version ? `version ${found.current.version}` : "the standard words"} until ${owner ? "you publish it" : "an Owner publishes it"}.` : `In use: ${found.current.version ? `your version ${found.current.version}` : "Selestial's standard words"}. Messages already on their way keep the words they were made with.`}
      </p>
      {captured ? (
        <div role="status" className="grid gap-1.5 rounded-xl border border-border bg-muted/40 p-3 text-sm">
          <p className="font-medium text-strong">Captured, not sent</p>
          {captured.email ? (
            <dl className="grid gap-1 text-xs text-muted-foreground">
              <div><dt className="inline font-medium text-strong">From: </dt><dd className="inline break-all">{captured.email.from}</dd></div>
              <div><dt className="inline font-medium text-strong">To: </dt><dd className="inline">{captured.email.to}</dd></div>
              <div><dt className="inline font-medium text-strong">Subject: </dt><dd className="inline">{captured.email.subject}</dd></div>
            </dl>
          ) : null}
          {captured.problem ? <p className="text-xs text-warning-foreground">{captured.problem}</p> : null}
          <p className="text-xs text-muted-foreground">{captured.agrees ? "What the sender would hand over is the same as the preview above." : captured.problem ? "The preview above shows how it would read once that is set up." : "What the sender would hand over differs from the preview. Don't publish these words; tell Selestial Support."}</p>
        </div>
      ) : null}
      {found.versions.length ? (
        <Disclosure title="Earlier versions" summary={`${found.versions.length} kept`}>
          <ul className="grid gap-2">
            {found.versions.map((version) => (
              <li key={version.version} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="min-w-0">
                  <span className="text-strong">Version {version.version}</span>
                  {version.status === "published" ? <span className="text-muted-foreground"> · in use</span> : null}
                  <span className="block text-xs text-muted-foreground">
                    {version.publishedAt ? `Published ${when(version.publishedAt, timezone)}` : ""}
                    {version.by ? ` by ${version.by}` : ""}
                    {version.restoredFrom !== null ? ` · brought back from ${version.restoredFrom === 0 ? "the standard words" : `version ${version.restoredFrom}`}` : ""}
                  </span>
                </span>
                {version.status !== "published" ? (
                  <Button size="xs" variant="outline" disabled={!owner || busy} onClick={() => void run(() => restore({ companyId, rule, version: version.version }))}>
                    Bring back
                  </Button>
                ) : null}
              </li>
            ))}
            {found.current.version ? (
              <li>
                <Button size="xs" variant="ghost" disabled={!owner || busy} onClick={() => void run(() => restore({ companyId, rule, version: 0 }))}>
                  Go back to the standard words
                </Button>
              </li>
            ) : null}
          </ul>
        </Disclosure>
      ) : null}
    </div>
  );
}

function Choices({ row, data }: { row: NoticeRow; data: Overview }) {
  const { companyId } = useCompany();
  const saveRule = useMutation(api.notices.saveRule);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState({ enabled: row.choice.enabled, sms: row.choice.sms, email: row.choice.email, mode: row.choice.mode, minutes: row.timing ? String(row.timing.minutes) : "", backupId: row.choice.backupId ?? "" });
  const [read, setRead] = useState(false);
  const [saved, setSaved] = useState(false);
  const minutes = Number(form.minutes);
  const dirty = form.enabled !== row.choice.enabled || form.sms !== row.choice.sms || form.email !== row.choice.email || form.mode !== row.choice.mode || (row.timing !== null && minutes !== row.timing.minutes) || form.backupId !== (row.choice.backupId ?? "");
  const patch = (next: Partial<typeof form>) => {
    setSaved(false);
    setForm((now) => ({ ...now, ...next }));
  };
  const turningOn = form.enabled && !row.choice.enabled;
  const overlapUnread = turningOn && row.overlap.length > 0 && !read;
  if (row.state === "unsupported") return <p className="text-sm text-muted-foreground">{row.blocked.join(" ")}</p>;
  const both = row.channels.length > 1;
  const backs = row.key === "office_update_overdue" || row.key === "office_urgent_request";
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await saveRule({ companyId, rule: row.key, expectedRevision: data.revision, choice: { enabled: form.enabled, sms: form.sms, email: form.email, mode: form.mode, ...(row.timing ? { minutes } : {}), ...(form.backupId ? { backupId: form.backupId as Id<"members"> } : {}) } });
          setSaved(true);
        });
      }}
    >
      <SwitchRow title="Use this notice" description={data.inForce === "on" ? "Goes by itself when its own rules allow." : "Kept for when automatic notices are on."} checked={form.enabled} onChange={(enabled) => patch({ enabled })} effect="on-save" dirty={form.enabled !== row.choice.enabled} />
      {row.overlap.length ? (
        <div className="grid gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-strong">
          <p className="flex items-start gap-2">
            <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
            <span>
              {overlapWords(row.overlap)}{" "}
              {row.overlap.map((one) => (
                <Link key={one.id} href={`/app/workflows/${one.id}`} className="mr-2 font-medium text-brand-600 underline-offset-2 hover:underline">
                  Open {one.name}
                </Link>
              ))}
            </span>
          </p>
          {turningOn ? <CheckboxRow checked={read} onCheckedChange={(checked) => setRead(Boolean(checked))} title="Leave those visits to the workflow" description="This notice covers only the visits no workflow has." /> : null}
        </div>
      ) : null}
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium text-strong">Channels</legend>
        {row.channels.map((channel) => (
          <CheckboxRow key={channel} checked={form[channel]} onCheckedChange={(checked) => patch({ [channel]: Boolean(checked) })} title={channel === "sms" ? "Text" : "Email"} description={row.audience === "office" ? (channel === "sms" ? "Only to people who confirmed their own phone and turned texts on." : "To the address each person signs in with.") : (data.channels[channel] ?? (channel === "sms" ? "Never without their permission, or outside sending hours." : "From your connected inbox, or through Selestial."))} />
        ))}
      </fieldset>
      {both && form.sms && form.email && row.audience !== "office" ? (
        <RadioGroup
          aria-label="When both are chosen"
          value={form.mode}
          onValueChange={(mode) => patch({ mode })}
          options={[
            { value: "first", label: row.channels[0] === "email" ? "Email, or a text if an email can't go" : "Text, or an email if a text can't go", description: "One message each time." },
            { value: "both", label: "Both, every time" },
          ]}
        />
      ) : null}
      {row.timing ? (
        <Field label={row.key === "running_late" || row.key === "office_urgent_request" ? "Tell someone else if nobody has acted within" : row.timing.when === "before" ? `How long before ${row.timing.from}` : `How long after ${row.timing.from}`} hint={`Standard: ${row.timing.standard >= 120 ? `${row.timing.standard / 60} hours` : `${row.timing.standard} minutes`}.`}>
          <DurationField value={form.minutes} onChange={(text) => patch({ minutes: text })} min={row.timing.min} max={row.timing.max} step={row.timing.min >= 60 ? 30 : 5} stepper />
        </Field>
      ) : null}
      {row.approval ? (
        <div className="text-sm">
          <p className="font-medium text-strong">Approval: {row.approval.words}</p>
          <p className="text-xs text-muted-foreground">
            {row.approval.sendsItself ? "Dispatch sends it as soon as the delay is known." : "The words are written and wait on the visit for someone to approve."}{" "}
            <Link href={row.approval.href} className="font-medium text-brand-600 underline-offset-2 hover:underline">
              Change it in Dispatch&apos;s permissions
            </Link>
          </p>
        </div>
      ) : null}
      {backs ? (
        <Field label="Backup person" hint="Told when nobody has acted in time. Without one, every Owner and Manager is.">
          <Select value={form.backupId} onValueChange={(next) => patch({ backupId: next ?? "" })} options={data.members.map((one) => ({ value: one.id, label: one.name }))} emptyLabel="Every Owner and Manager" placeholder="Every Owner and Manager" searchable="auto" />
        </Field>
      ) : null}
      <FormError message={error} />
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!dirty || overlapUnread || (row.timing !== null && !Number.isInteger(minutes))}>
          Save
        </Button>
        {saved && !dirty ? <span role="status" className="text-xs text-muted-foreground">Saved.</span> : null}
      </div>
    </form>
  );
}

const OUTCOME: Record<string, string> = { awaiting_approval: "waiting for approval", pending: "on the way or waiting", sent: "sent", delivered: "delivered", unknown: "not known whether it went", blocked: "could not go", failed: "failed", met: "told another way", superseded: "replaced by a newer one", preview: "would have been told" };

/** What this one did in the last week: counts, never people. */
function Lately({ rule }: { rule: NoticeRow["key"] }) {
  const { companyId } = useCompany();
  const data = useQuery(api.notices.outcomes, { companyId, days: 7 });
  const counts = data?.rules[rule];
  if (!data) return null;
  return <p className="text-xs text-muted-foreground">Last 7 days: {counts ? Object.entries(counts).map(([state, n]) => `${n} ${OUTCOME[state] ?? state}`).join(", ") : "none"}.</p>;
}

export function NoticeDrawer({ row, data, onClose }: { row: NoticeRow | null; data: Overview; onClose: () => void }) {
  return (
    <Sheet open={row !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetPopup className="max-w-2xl max-sm:w-full">
        {row ? (
          <>
            <SheetHeader>
              <SheetTitle>{row.label}</SheetTitle>
              <SheetDescription>{row.trigger}</SheetDescription>
            </SheetHeader>
            <SheetPanel>
              <div className="grid gap-8">
                <Choices key={data.revision} row={row} data={data} />
                <section className="grid gap-2">
                  <h3 className="text-sm font-medium text-strong">How it behaves</h3>
                  <ul className="grid list-disc gap-1 pl-5 text-sm text-muted-foreground">
                    <li>Applies to every branch. A person only sees the visits and people of their own branches.</li>
                    {row.critical ? <li>If it can&apos;t go, or nobody knows whether it went, someone gets a to-do with a time to act by.</li> : null}
                    {row.notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                  {row.audience !== "office" ? <Lately rule={row.key} /> : null}
                </section>
                {row.words ? (
                  <section className="grid gap-3">
                    <h3 className="text-sm font-medium text-strong">Words</h3>
                    <WordsEditor rule={row.key} customer={row.audience === "customer"} />
                  </section>
                ) : null}
              </div>
            </SheetPanel>
          </>
        ) : null}
      </SheetPopup>
    </Sheet>
  );
}
