"use client";

/**
 * HQ › Sales › one contact's workspace: who they are and what we know (context), what happened (activity and
 * the conversation), and what to do next (actions). The recommendation is rule-based and names the records it
 * rests on; the AI call brief is labelled as inference. Nothing here dials a phone: a call is logged after it.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { Field, FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { AlertTriangle, ArrowUpRight, CalendarCheckIcon, CheckCircle2, ClipboardList, LinkIcon, PauseCircleIcon, Phone, Play, Sparkles, Users } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Detail, EmptyState, FilterTabs, ListSkeleton, formatWhen } from "@/components/staff/ui";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CALENDAR_NAMES } from "../../../../convex/lib/prospects/pipeline";
import { Conversation } from "./inbox";
import { CONSENT_WORDS, ConsentBadges, IMPLEMENTATION_WORDS, Kicker, LEVEL_WORDS, SOURCE_OPTIONS, localInput, selectClass } from "./shared";

type Data = NonNullable<ReturnType<typeof useQuery<typeof api.growth.workspace>>>;

const PANEL = "grid gap-3 p-4";

// ── Context ─────────────────────────────────────────────────────────────────────────────────────

function ContactCard({ data }: { data: Data }) {
  const update = useMutation(api.growth.updateContact);
  const { run, busy, error } = useRun();
  const [edit, setEdit] = useState(false);
  const [form, setForm] = useState({ name: data.contact.name ?? "", company: data.contact.company ?? "", email: data.contact.email ?? "", phone: data.contact.phone ?? "", website: data.contact.website ?? "", timeZone: data.contact.timeZone ?? "" });
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value });
  return (
    <Panel title="Contact" action={data.can.edit ? <Button size="xs" variant="ghost" onClick={() => setEdit(!edit)}>{edit ? "Close" : "Edit"}</Button> : null}>
      {edit ? (
        <form
          className={PANEL}
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await update({ prospectId: data.id, ...form });
              setEdit(false);
            });
          }}
        >
          {(["name", "company", "email", "phone", "website", "timeZone"] as const).map((key) => (
            <Field key={key} label={key === "timeZone" ? "Time zone" : key[0]!.toUpperCase() + key.slice(1)}>
              <Input value={form[key]} onChange={set(key)} />
            </Field>
          ))}
          <FormError message={error} />
          <Button size="sm" type="submit" disabled={busy} className="w-fit">
            Save
          </Button>
        </form>
      ) : (
        <dl className={cn(PANEL, "text-sm")}>
          <Detail label="Name">{data.contact.name}</Detail>
          <Detail label="Company">{data.contact.company}</Detail>
          <Detail label="Email">{data.contact.email}</Detail>
          <Detail label="Mobile">{data.contact.phone}</Detail>
          <Detail label="Website">{data.contact.website}</Detail>
          <Detail label="Time zone">{data.contact.timeZone}</Detail>
          <div>
            <dt className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Permission</dt>
            <dd className="mt-1">
              <ConsentBadges consent={data.consent} />
            </dd>
          </div>
        </dl>
      )}
    </Panel>
  );
}

function Stakeholders({ data }: { data: Data }) {
  const add = useMutation(api.growth.addStakeholder);
  const remove = useMutation(api.growth.removeStakeholder);
  const { run, busy, error } = useRun();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", phone: "", role: "", decisionMaker: false });
  return (
    <Panel title="People" action={data.can.edit ? <Button size="xs" variant="ghost" onClick={() => setOpen(!open)}>{open ? "Close" : "Add"}</Button> : null}>
      <div className={PANEL}>
        <p className="text-xs text-muted-foreground">The primary contact is above. Add partners, managers or whoever else is part of the decision.</p>
        {data.stakeholders.length ? (
          <ul className="grid gap-2">
            {data.stakeholders.map((s) => (
              <li key={s.id} className="flex items-start justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block font-medium text-strong">
                    {s.name ?? s.email ?? s.phone} {s.decisionMaker ? <Badge size="sm" variant="info">Decides</Badge> : null}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">{[s.role, s.email, s.phone].filter(Boolean).join(" · ")}</span>
                </span>
                {data.can.edit ? (
                  <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => remove({ contactId: s.id }))}>
                    Remove
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {open ? (
          <form
            className="grid gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await add({ prospectId: data.id, name: form.name || undefined, email: form.email || undefined, phone: form.phone || undefined, role: form.role || undefined, decisionMaker: form.decisionMaker });
                setForm({ name: "", email: "", phone: "", role: "", decisionMaker: false });
                setOpen(false);
              });
            }}
          >
            <Input aria-label="Name" placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <Input aria-label="Role" placeholder="Role (partner, ops manager…)" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} />
            <Input aria-label="Email" placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <Input aria-label="Mobile" placeholder="Mobile" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4" checked={form.decisionMaker} onChange={(e) => setForm({ ...form, decisionMaker: e.target.checked })} /> Makes or shares the decision
            </label>
            <Button size="sm" type="submit" disabled={busy} className="w-fit">
              Add person
            </Button>
          </form>
        ) : null}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

function Attribution({ data }: { data: Data }) {
  const setLast = useMutation(api.growth.setLastSource);
  const setTags = useMutation(api.growth.setTags);
  const { run, busy, error } = useRun();
  const [tag, setTag] = useState("");
  const [source, setSource] = useState("direct_outreach");
  const [detail, setDetail] = useState("");
  const [editSource, setEditSource] = useState(false);
  return (
    <Panel title="Source and tags">
      <div className={PANEL}>
        <dl className="grid gap-2 text-sm">
          <Detail label="First touch">{data.source.first ? `${data.source.first.words}${data.source.first.detail ? ` · ${data.source.first.detail}` : ""}` : (data.source.firstTouch ?? data.source.label ?? "Not recorded")}</Detail>
          <Detail label="Latest touch">{data.source.last ? `${data.source.last.words}${data.source.last.detail ? ` · ${data.source.last.detail}` : ""} (${formatWhen(data.source.last.at)})` : (data.source.lastTouch ?? "Same as first")}</Detail>
          {data.source.first?.referrer ? <Detail label="Referred by">{data.source.first.referrer}</Detail> : null}
        </dl>
        {data.can.edit ? (
          editSource ? (
            <div className="grid gap-2">
              <select aria-label="Latest source" className={selectClass} value={source} onChange={(e) => setSource(e.target.value)}>
                {SOURCE_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
              <Input aria-label="Detail" placeholder="Detail" value={detail} onChange={(e) => setDetail(e.target.value)} />
              <Button size="xs" className="w-fit" disabled={busy} onClick={() => void run(async () => { await setLast({ prospectId: data.id, channel: source as "meta", detail: detail || undefined }); setEditSource(false); })}>
                Record latest touch
              </Button>
              <p className="text-[11px] text-muted-foreground">The first touch is kept as it was; this records the newest one beside it.</p>
            </div>
          ) : (
            <Button size="xs" variant="ghost" className="w-fit" onClick={() => setEditSource(true)}>
              Record a new touch
            </Button>
          )
        ) : null}
        <div className="flex flex-wrap gap-1.5">
          {data.tags.map((t) => (
            <Badge key={t} variant="outline">
              {t}
              {data.can.edit ? (
                <button type="button" aria-label={`Remove ${t}`} className="ml-1 text-muted-foreground hover:text-strong" onClick={() => void run(() => setTags({ prospectId: data.id, tags: data.tags.filter((x) => x !== t) }))}>
                  ×
                </button>
              ) : null}
            </Badge>
          ))}
          {data.can.edit ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (tag.trim()) void run(async () => { await setTags({ prospectId: data.id, tags: [...data.tags, tag.trim()] }); setTag(""); });
              }}
            >
              <Input aria-label="Add a tag" placeholder="+ tag" value={tag} onChange={(e) => setTag(e.target.value)} className="h-6 w-24 text-xs" />
            </form>
          ) : null}
        </div>
        <FormError message={error} />
      </div>
    </Panel>
  );
}

const TIMELINES = [
  { value: "now", label: "Ready now" },
  { value: "30_days", label: "Within 30 days" },
  { value: "quarter", label: "This quarter" },
  { value: "later", label: "Later" },
] as const;

function Triage({ data }: { data: Data }) {
  const save = useMutation(api.growth.updateProfile);
  const { run, busy, error } = useRun();
  const [edit, setEdit] = useState(false);
  const p = data.profile as { currentSoftware?: string; teamSize?: number; services?: string[]; bottleneck?: string; decisionMaker?: "yes" | "shared" | "no"; timeline?: "now" | "30_days" | "quarter" | "later"; integrations?: string[]; migrationNeeds?: string; priorities?: string[] };
  const [form, setForm] = useState({ currentSoftware: p.currentSoftware ?? "", teamSize: p.teamSize?.toString() ?? "", services: (p.services ?? []).join(", "), bottleneck: p.bottleneck ?? "", decisionMaker: p.decisionMaker ?? "", timeline: p.timeline ?? "", integrations: (p.integrations ?? []).join(", "), migrationNeeds: p.migrationNeeds ?? "" });
  const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
  const t = data.triage;
  return (
    <Panel title="Triage" action={data.can.edit ? <Button size="xs" variant="ghost" onClick={() => setEdit(!edit)}>{edit ? "Close" : "Update answers"}</Button> : null}>
      <div className={PANEL}>
        {t ? (
          <>
            <div className="grid gap-2">
              {(["fit", "need", "complexity", "readiness"] as const).map((key) => (
                <div key={key} className="rounded-lg border border-border p-2">
                  <p className="flex items-center justify-between text-xs font-medium text-muted-foreground capitalize">
                    {key}
                    <Badge size="sm" variant={LEVEL_WORDS[t[key].level]?.variant}>
                      {LEVEL_WORDS[t[key].level]?.label}
                    </Badge>
                  </p>
                  <ul className="mt-1 grid gap-0.5 text-[11px] text-muted-foreground">
                    {t[key].reasons.slice(0, 3).map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            {t.focus ? (
              <p className="rounded-lg bg-brand-500/8 px-3 py-2 text-sm">
                <span className="font-medium text-strong">Suggested starting focus:</span> {t.focus}. <span className="text-muted-foreground">They buy the full platform; this is only where setup begins.</span>
              </p>
            ) : null}
            {t.missing.length ? <p className="text-xs text-muted-foreground">Unknown until someone learns it: {t.missing.join(", ")}.</p> : null}
            <p className="text-[11px] text-muted-foreground">
              Scored by {t.version} on {formatWhen(t.at)}
              {data.qualification ? ` · booking answers: ${data.qualification.status === "complete" ? `${data.qualification.score} (${data.qualification.tier})` : "incomplete"}` : ""}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Not triaged yet: add what you know.</p>
        )}
        {edit ? (
          <form
            className="grid gap-2 border-t border-border pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await save({
                  prospectId: data.id,
                  profile: {
                    currentSoftware: form.currentSoftware || undefined,
                    teamSize: form.teamSize ? Number(form.teamSize) : undefined,
                    services: form.services ? list(form.services) : undefined,
                    bottleneck: form.bottleneck || undefined,
                    decisionMaker: (form.decisionMaker || undefined) as "yes" | undefined,
                    timeline: (form.timeline || undefined) as "now" | undefined,
                    integrations: form.integrations ? list(form.integrations) : undefined,
                    migrationNeeds: form.migrationNeeds || undefined,
                    priorities: p.priorities,
                  },
                });
                setEdit(false);
              });
            }}
          >
            <Field label="Current software">
              <Input value={form.currentSoftware} onChange={(e) => setForm({ ...form, currentSoftware: e.target.value })} />
            </Field>
            <Field label="Cleaners on the team">
              <Input type="number" min={0} value={form.teamSize} onChange={(e) => setForm({ ...form, teamSize: e.target.value })} />
            </Field>
            <Field label="Services" hint="Comma separated">
              <Input value={form.services} onChange={(e) => setForm({ ...form, services: e.target.value })} />
            </Field>
            <Field label="Biggest bottleneck">
              <Textarea rows={2} value={form.bottleneck} onChange={(e) => setForm({ ...form, bottleneck: e.target.value })} />
            </Field>
            <Field label="Decision-maker">
              <select className={selectClass} value={form.decisionMaker} onChange={(e) => setForm({ ...form, decisionMaker: e.target.value })}>
                <option value="">Unknown</option>
                <option value="yes">They decide</option>
                <option value="shared">Shared decision</option>
                <option value="no">Someone else decides</option>
              </select>
            </Field>
            <Field label="Timeline">
              <select className={selectClass} value={form.timeline} onChange={(e) => setForm({ ...form, timeline: e.target.value })}>
                <option value="">Unknown</option>
                {TIMELINES.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Integrations they need" hint="Comma separated">
              <Input value={form.integrations} onChange={(e) => setForm({ ...form, integrations: e.target.value })} />
            </Field>
            <Field label="Migration needs">
              <Textarea rows={2} value={form.migrationNeeds} onChange={(e) => setForm({ ...form, migrationNeeds: e.target.value })} />
            </Field>
            <FormError message={error} />
            <Button size="sm" type="submit" disabled={busy} className="w-fit">
              Save and rescore
            </Button>
          </form>
        ) : null}
      </div>
    </Panel>
  );
}

function ConsentPanel({ data }: { data: Data }) {
  const record = useMutation(api.growth.recordConsent);
  const { run, busy, error } = useRun();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ channel: "sms" as "sms" | "email", state: "granted" as "granted" | "revoked", source: "verbal", note: "" });
  return (
    <Panel title="Consent evidence" action={data.can.edit ? <Button size="xs" variant="ghost" onClick={() => setOpen(!open)}>{open ? "Close" : "Record"}</Button> : null}>
      <div className={PANEL}>
        {data.consentEvents.length ? (
          <ul className="grid gap-1.5 text-xs">
            {data.consentEvents.map((c) => (
              <li key={c.id} className="flex flex-wrap items-baseline gap-1.5">
                <Badge size="sm" variant={CONSENT_WORDS[c.state]?.variant ?? "outline"}>
                  {c.channel === "sms" ? "Text" : "Email"}: {CONSENT_WORDS[c.state]?.label ?? c.state}
                </Badge>
                <span className="text-muted-foreground">
                  {c.source.replace(/_/g, " ")} · {formatWhen(c.at)}
                  {c.by ? ` · ${c.by}` : ""}
                </span>
                {c.note ? <span className="w-full text-muted-foreground">“{c.note}”</span> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">No consent recorded. Unknown is never treated as permission for automated messages.</p>
        )}
        {open ? (
          <form
            className="grid gap-2 border-t border-border pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await record({ prospectId: data.id, channel: form.channel, state: form.state, source: form.source as "verbal", note: form.note });
                setOpen(false);
                setForm({ ...form, note: "" });
              });
            }}
          >
            <div className="flex flex-wrap gap-2">
              <select aria-label="Channel" className={selectClass} value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value as "sms" })}>
                <option value="sms">Texts</option>
                <option value="email">Email</option>
              </select>
              <select aria-label="Decision" className={selectClass} value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value as "granted" })}>
                <option value="granted">Gave permission</option>
                <option value="revoked">Asked to stop</option>
              </select>
              <select aria-label="How" className={selectClass} value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>
                <option value="verbal">On a call</option>
                <option value="written">In writing</option>
                <option value="form_opt_in">Opt-in form</option>
                <option value="inbound_message">They messaged first</option>
                <option value="staff">Staff decision</option>
              </select>
            </div>
            <Input aria-label="Evidence" placeholder="What they said, where and when" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            <FormError message={error} />
            <Button size="sm" type="submit" disabled={busy} className="w-fit">
              Record
            </Button>
          </form>
        ) : null}
      </div>
    </Panel>
  );
}

function Account({ data }: { data: Data }) {
  const associate = useMutation(api.acquisitionWorkspace.associateAccount);
  const [search, setSearch] = useState("");
  const found = useQuery(api.acquisitionWorkspace.findAccounts, data.can.export && search.trim().length >= 2 ? { search } : "skip");
  const dupes = useQuery(api.growth.duplicates, { prospectId: data.id });
  const merge = useMutation(api.growth.merge);
  const { run, busy, error } = useRun();
  const [reason, setReason] = useState("");
  return (
    <Panel title="Account and duplicates">
      <div className={PANEL}>
        {data.account ? (
          <p className="text-sm">
            Selestial account: <span className="font-medium text-strong">{data.account.name}</span>
            {data.account.method ? <span className="text-xs text-muted-foreground"> · linked by {data.account.method.replace(/_/g, " ")}</span> : null}
          </p>
        ) : data.can.export ? (
          <div className="grid gap-2">
            {data.suggestedAccount ? <p className="text-xs text-muted-foreground">Possible match: {data.suggestedAccount.name}. Check it is the same business before linking.</p> : null}
            <Input aria-label="Find the account" placeholder="Find their Selestial account by name" value={search} onChange={(e) => setSearch(e.target.value)} />
            {found?.length ? (
              <ul className="grid gap-1">
                {found.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2 text-sm">
                    {c.name}
                    <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => associate({ prospectId: data.id, accountId: c.id }))}>
                      Link
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="text-[11px] text-muted-foreground">Linking is audited. It never happens on a company name, a shared phone or a domain alone.</p>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">No account linked.</p>
        )}
        {dupes && dupes.length ? (
          <div className="grid gap-2 rounded-xl border border-warning/45 bg-warning/6 p-3">
            <p className="flex items-center gap-1.5 text-sm font-medium text-strong">
              <AlertTriangle className="size-4" aria-hidden /> Possible duplicate
            </p>
            {dupes.map((d) => (
              <div key={d.id} className="grid gap-1 text-sm">
                <Link href={`/sales/contacts/${d.id}`} className="font-medium text-strong underline-offset-4 hover:underline">
                  {d.title}
                </Link>
                <span className="text-xs text-muted-foreground">Matches on {d.reasons.join(", ")} · {d.stageName}</span>
                {data.can.export ? (
                  <div className="flex flex-wrap gap-2">
                    <Input aria-label="Why these are the same" placeholder="Why these are the same person" value={reason} onChange={(e) => setReason(e.target.value)} className="h-8 min-w-48 flex-1" />
                    <Button size="xs" variant="outline" disabled={busy || reason.trim().length < 5} onClick={() => void run(() => merge({ survivorId: data.id, mergedId: d.id, reason }))}>
                      Merge into this record
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

// ── Actions ─────────────────────────────────────────────────────────────────────────────────────

const ACTION_ICON = { reply: Sparkles, brief: ClipboardList, record_outcome: CalendarCheckIcon, next_step: CheckCircle2, checkout_follow_up: Phone, scope: ClipboardList, ask: Users, booking_link: LinkIcon, onboarding: ArrowUpRight, none: CheckCircle2 } as const;

function Recommendation({ data, onPick }: { data: Data; onPick: (tab: ActionTab) => void }) {
  const r = data.recommendation;
  const Icon = ACTION_ICON[r.action];
  const go: Partial<Record<typeof r.action, ActionTab>> = { reply: "message", record_outcome: "call", next_step: "next", checkout_follow_up: "call", booking_link: "booking", brief: "brief", ask: "call" };
  return (
    <div className="grid gap-2 rounded-2xl border border-brand-500/30 bg-brand-500/6 p-4">
      <p className="text-[11px] font-semibold tracking-wide text-brand-300 uppercase">Next best action</p>
      <p className="flex items-center gap-2 text-[0.9375rem] font-semibold text-strong">
        <Icon className="size-4 text-brand-300" aria-hidden /> {r.title}
      </p>
      <p className="text-sm text-muted-foreground">{r.why}</p>
      {r.basis.length ? <p className="text-[11px] text-muted-foreground">Based on: {r.basis.map((b) => b.label).join(", ")}</p> : null}
      <div className="flex flex-wrap gap-2">
        {go[r.action] ? (
          <Button size="xs" onClick={() => onPick(go[r.action]!)}>
            Do it
          </Button>
        ) : null}
        {r.action === "scope" ? (
          <Button size="xs" render={<Link href={`/sales/contacts/${data.id}/scope`} />}>
            Open the scope
          </Button>
        ) : null}
        {r.action === "reply" && data.conversationId ? (
          <Button size="xs" variant="outline" render={<Link href={`/sales/inbox?thread=${data.conversationId}`} />}>
            Open in Inbox
          </Button>
        ) : null}
      </div>
    </div>
  );
}

type ActionTab = "message" | "call" | "next" | "booking" | "brief" | "checkout" | "stage";

function LogCall({ data }: { data: Data }) {
  const log = useMutation(api.growth.logCall);
  const attend = useMutation(api.acquisitionWorkspace.recordAttendance);
  const { run, busy, error } = useRun();
  const [outcome, setOutcome] = useState<"connected" | "no_answer" | "voicemail" | "wrong_number" | "call_back">("connected");
  const [notes, setNotes] = useState("");
  const [next, setNext] = useState("");
  const [due, setDue] = useState(() => localInput(Date.now() + 86_400_000));
  const current = data.appointments.find((a) => a.current && a.status === "scheduled");
  return (
    <div className="grid gap-3">
      {current && current.startAt && current.startAt < data.now ? (
        <div className="grid gap-2 rounded-xl border border-warning/45 bg-warning/6 p-3 text-sm">
          <p>
            The booked call ({formatWhen(current.startAt)}) has passed. Did it happen? <span className="text-muted-foreground">A no-show is never assumed from the clock.</span>
          </p>
          <div className="flex gap-2">
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => attend({ prospectId: data.id, attended: true }))}>
              It happened
            </Button>
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => attend({ prospectId: data.id, attended: false }))}>
              They didn&apos;t show
            </Button>
          </div>
        </div>
      ) : null}
      <form
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await log({ prospectId: data.id, outcome, notes: notes || undefined, nextStep: next || undefined, dueAt: next ? new Date(due).getTime() : undefined });
            setNotes("");
            setNext("");
          });
        }}
      >
        <p className="text-xs text-muted-foreground">Call them from your own phone ({data.contact.phone ?? "no number on record"}), then log how it went.</p>
        <select aria-label="Outcome" className={selectClass} value={outcome} onChange={(e) => setOutcome(e.target.value as "connected")}>
          <option value="connected">Talked</option>
          <option value="no_answer">No answer</option>
          <option value="voicemail">Left a voicemail</option>
          <option value="call_back">Asked to call back</option>
          <option value="wrong_number">Wrong number</option>
        </select>
        <Textarea aria-label="Call notes" rows={3} placeholder="What you learned" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <div className="grid gap-2">
          <Input aria-label="Next step" placeholder="Next step (optional)" value={next} onChange={(e) => setNext(e.target.value)} />
          <Input aria-label="Next step due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </div>
        <FormError message={error} />
        <Button size="sm" type="submit" disabled={busy} className="w-fit">
          Log the call
        </Button>
      </form>
    </div>
  );
}

function NextStep({ data }: { data: Data }) {
  const save = useMutation(api.growth.setNextStep);
  const { run, busy, error } = useRun();
  const [what, setWhat] = useState(data.nextAction.what ?? "");
  const [due, setDue] = useState(() => localInput(data.nextAction.dueAt ?? Date.now() + 86_400_000));
  const [owner, setOwner] = useState<string>(data.owner.id ?? "");
  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => save({ prospectId: data.id, what, dueAt: new Date(due).getTime(), ...(owner ? { ownerStaffId: owner as Id<"staff"> } : {}) }));
      }}
    >
      <Input aria-label="Next step" placeholder="What happens next" value={what} onChange={(e) => setWhat(e.target.value)} />
      <div className="grid gap-2 sm:grid-cols-2">
        <Input aria-label="Due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        <select aria-label="Who" className={selectClass} value={owner} onChange={(e) => setOwner(e.target.value)}>
          <option value="">Keep the owner</option>
          {data.staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      <FormError message={error} />
      <Button size="sm" type="submit" disabled={busy || !what.trim()} className="w-fit">
        Save next step
      </Button>
    </form>
  );
}

function BookingLink({ data }: { data: Data }) {
  const send = useMutation(api.growth.sendBookingLink);
  const { run, busy, error } = useRun();
  const [done, setDone] = useState(false);
  if (!data.bookingUrl) return <p className="text-sm text-muted-foreground">No booking link is set. Add one in Sales settings.</p>;
  return (
    <div className="grid gap-2">
      <p className="text-sm">
        Sends the booking link: <span className="break-all text-muted-foreground">{data.bookingUrl}</span>. Cal.com sends the confirmation and reminders after they book.
      </p>
      <div className="flex gap-2">
        {(["sms", "email"] as const).map((channel) => (
          <Button key={channel} size="sm" variant="outline" disabled={busy || !data.can.send} onClick={() => void run(async () => { await send({ prospectId: data.id, channel }); setDone(true); })}>
            By {channel === "sms" ? "text" : "email"}
          </Button>
        ))}
      </div>
      {done ? <p className="text-xs text-success-foreground">Queued. It goes when the send checks pass; see the conversation.</p> : null}
      <FormError message={error} />
    </div>
  );
}

function Brief({ data }: { data: Data }) {
  const request = useMutation(api.acquisitionWorkspace.requestBrief);
  const { run, busy, error } = useRun();
  const b = data.brief;
  return (
    <div className="grid gap-2 text-sm">
      <p className="text-xs text-muted-foreground">AI-prepared from their answers, messages and notes. It is inference for your preparation, not a record of fact.</p>
      {b?.state === "queued" || b?.state === "working" ? <p className="text-muted-foreground">Writing the brief…</p> : null}
      {b?.state === "failed" ? <p className="text-destructive-foreground">The brief couldn&apos;t be written: {b.error}</p> : null}
      {b && b.state === "completed" ? (
        <div className="grid gap-2">
          {b.priority ? (
            <p>
              <span className="font-medium text-strong">Their priority:</span> {b.priority}
            </p>
          ) : null}
          {[
            ["What we know", b.facts],
            ["Workflows to show", b.workflows],
            ["Ask on the call", b.openQuestions],
            ["Setup to plan", b.setup],
          ].map(([label, items]) =>
            (items as string[]).length ? (
              <div key={label as string}>
                <Kicker>{label as string}</Kicker>
                <ul className="mt-1 list-disc pl-5 text-sm">
                  {(items as string[]).map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              </div>
            ) : null,
          )}
          {b.generatedAt ? <p className="text-[11px] text-muted-foreground">Written {formatWhen(b.generatedAt)}</p> : null}
        </div>
      ) : null}
      <FormError message={error} />
      {data.can.edit ? (
        <Button size="sm" variant="outline" className="w-fit" disabled={busy} onClick={() => void run(() => request({ prospectId: data.id }))}>
          <Sparkles className="size-4" aria-hidden /> {b ? "Write a fresh brief" : "Generate the call brief"}
        </Button>
      ) : null}
    </div>
  );
}

function Checkout({ data }: { data: Data }) {
  const share = useMutation(api.growth.shareCheckout);
  const { run, busy, error } = useRun();
  const [link, setLink] = useState<string>(data.approvedLinks[0]?.id ?? "");
  const [note, setNote] = useState("");
  const scopeAgreed = data.scope?.state === "agreed";
  return (
    <div className="grid gap-2 text-sm">
      <p className="text-xs text-muted-foreground">Only approved checkout links can be shared. A contact becomes a customer when billing verifies the payment, never by sharing a link or moving a card.</p>
      {data.scope && !scopeAgreed ? <p className="text-warning-foreground">The setup scope isn&apos;t agreed yet. Finish the review before sharing checkout.</p> : null}
      {data.commercial.checkoutRef ? <p className="text-xs">Shared: <span className="break-all text-muted-foreground">{data.commercial.checkoutRef}</span></p> : null}
      {data.approvedLinks.length === 0 ? (
        <p className="text-muted-foreground">No approved links yet. Add the checkout link under Sales settings › Approved knowledge.</p>
      ) : (
        <>
          <select aria-label="Checkout link" className={selectClass} value={link} onChange={(e) => setLink(e.target.value)}>
            {data.approvedLinks.map((l) => (
              <option key={l.id} value={l.id}>
                {l.title}
              </option>
            ))}
          </select>
          <Textarea aria-label="A line to go with it" rows={2} placeholder="A short line to go with it (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex gap-2">
            {(["sms", "email"] as const).map((channel) => (
              <Button key={channel} size="sm" variant="outline" disabled={busy || !data.can.send || Boolean(data.scope && !scopeAgreed)} onClick={() => void run(() => share({ prospectId: data.id, linkId: link as Id<"growthKnowledge">, channel, note: note || undefined }))}>
                Share by {channel === "sms" ? "text" : "email"}
              </Button>
            ))}
          </div>
        </>
      )}
      <FormError message={error} />
    </div>
  );
}

function StageControl({ data }: { data: Data }) {
  const move = useMutation(api.growth.moveStage);
  const lose = useMutation(api.acquisitionWorkspace.closeLost);
  const nurture = useMutation(api.acquisitionWorkspace.nurture);
  const { run, busy, error } = useRun();
  const [stage, setStage] = useState(data.stage === "customer_paid" ? "" : data.stage);
  const [lost, setLost] = useState("not_a_fit");
  const [lostNote, setLostNote] = useState("");
  if (data.stage === "customer_paid") return <p className="text-sm text-muted-foreground">A paying customer (verified by billing). Their commercial stage is kept; work continues on the Implementation board.</p>;
  return (
    <div className="grid gap-3 text-sm">
      <div className="flex flex-wrap gap-2">
        <select aria-label="Stage" className={selectClass} value={stage} onChange={(e) => setStage(e.target.value)}>
          {data.stages.map((s) => (
            <option key={s.key} value={s.key}>
              {s.name}
            </option>
          ))}
        </select>
        <Button size="sm" variant="outline" disabled={busy || stage === data.stage} onClick={() => void run(() => move({ prospectId: data.id, stage }))}>
          Move
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">Moving by hand is recorded as an override. Paid only ever comes from billing.</p>
      <div className="grid gap-2 border-t border-border pt-3">
        <Kicker>Close or park</Kicker>
        <div className="flex flex-wrap gap-2">
          <select aria-label="Why lost" className={selectClass} value={lost} onChange={(e) => setLost(e.target.value)}>
            <option value="not_a_fit">Not a fit</option>
            <option value="chose_another_product">Chose another product</option>
            <option value="declined">Declined</option>
            <option value="unreachable_after_sequence">Unreachable</option>
            <option value="duplicate">Duplicate</option>
            <option value="other">Other</option>
          </select>
          <Input aria-label="Note" placeholder="Note" value={lostNote} onChange={(e) => setLostNote(e.target.value)} className="h-9 w-40 flex-1" />
          <Button size="sm" variant="destructive-outline" disabled={busy} onClick={() => void run(() => lose({ prospectId: data.id, reason: lost as "other", note: lostNote || undefined }))}>
            Close as lost
          </Button>
        </div>
        <Button size="sm" variant="ghost" className="w-fit" disabled={busy} onClick={() => void run(() => nurture({ prospectId: data.id, reason: lostNote || "Not now", contactAfter: Date.now() + 90 * 86_400_000 }))}>
          Nurture: check back in 90 days
        </Button>
      </div>
      <FormError message={error} />
    </div>
  );
}

function Actions({ data }: { data: Data }) {
  const [tab, setTab] = useState<ActionTab>("call");
  const pause = useMutation(api.growth.pauseAutomation);
  const { run, busy, error } = useRun();
  const tabs = [
    { value: "call", label: "Log call" },
    { value: "next", label: "Next step" },
    { value: "booking", label: "Booking link" },
    { value: "brief", label: "Call brief" },
    { value: "checkout", label: "Checkout" },
    { value: "stage", label: "Stage" },
  ] as const;
  return (
    <div className="grid gap-4">
      <Recommendation
        data={data}
        onPick={(t) => {
          if (t === "message") document.getElementById("conversation")?.scrollIntoView({ behavior: "smooth" });
          else setTab(t);
        }}
      />
      <Panel flush title="Act">
        <div className="grid gap-3 p-4 sm:p-5">
          <FilterTabs label="Action" value={tab === "message" ? "call" : tab} onChange={setTab} options={tabs} className="flex-wrap" />
          {tab === "call" ? <LogCall data={data} /> : null}
          {tab === "next" ? <NextStep data={data} /> : null}
          {tab === "booking" ? <BookingLink data={data} /> : null}
          {tab === "brief" ? <Brief data={data} /> : null}
          {tab === "checkout" ? <Checkout data={data} /> : null}
          {tab === "stage" ? <StageControl data={data} /> : null}
        </div>
      </Panel>
      <Panel flush title="Setup and migration">
        <div className="grid gap-2 p-4 text-sm sm:p-5">
          <p>
            Implementation: <span className="font-medium text-strong">{IMPLEMENTATION_WORDS[data.implementation]}</span>
          </p>
          {data.scope ? (
            <p className="text-muted-foreground">
              Scope v{data.scope.version}: {data.scope.state.replace(/_/g, " ")} · updated {formatWhen(data.scope.updatedAt)}
            </p>
          ) : (
            <p className="text-muted-foreground">No setup scope yet. The subscription is sold with a reviewed setup and migration plan.</p>
          )}
          <Button size="sm" variant="outline" className="w-fit" render={<Link href={`/sales/contacts/${data.id}/scope`} />}>
            {data.scope ? "Open the scope" : "Prepare the setup scope"}
          </Button>
        </div>
      </Panel>
      <Panel flush title="Automation">
        <div className="grid gap-3 p-4 text-sm sm:p-5">
          {data.automation.stopped ? <p className="text-destructive-foreground">Every sales message is stopped (emergency stop).</p> : null}
          {data.automation.takeover ? <p>{data.automation.takeover.mine ? "You have" : `${data.automation.takeover.by ?? "Staff"} has`} taken over this conversation: nothing automated goes until it is released.</p> : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{data.automation.paused ? `Paused for this contact${data.automation.reason ? `: ${data.automation.reason}` : ""}` : "Automation may run for this contact"}</span>
            {data.can.edit ? (
              <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => pause({ prospectId: data.id, paused: !data.automation.paused, reason: data.automation.paused ? undefined : "Paused from the workspace" }))}>
                {data.automation.paused ? (
                  <>
                    <Play className="size-3.5" aria-hidden /> Resume
                  </>
                ) : (
                  <>
                    <PauseCircleIcon className="size-3.5" aria-hidden /> Pause
                  </>
                )}
              </Button>
            ) : null}
          </div>
          {data.pending.length ? (
            <div className="grid gap-1.5">
              <Kicker>Scheduled to send</Kicker>
              {data.pending.map((m) => (
                <p key={m.id} className="rounded-lg border border-border px-3 py-2 text-xs">
                  <span className="font-medium text-strong">
                    {m.channel === "sms" ? "Text" : "Email"} · {formatWhen(m.dueAt)} · {m.author}
                  </span>
                  <span className="block text-muted-foreground">{m.body}</span>
                </p>
              ))}
            </div>
          ) : null}
          {data.enrollments.length ? (
            <div className="grid gap-1.5">
              <Kicker>Journeys</Kicker>
              {data.enrollments.map((e) => (
                <details key={e.id} className="rounded-lg border border-border px-3 py-2 text-xs">
                  <summary className="cursor-pointer">
                    <span className="font-medium text-strong">{e.journey}</span> v{e.version} · {e.mode === "dry_run" ? "dry run" : "live"} · {e.state}
                    {e.nextStep && e.state === "active" ? ` · next: ${e.nextStep}${e.nextRunAt ? ` ${formatWhen(e.nextRunAt)}` : ""}` : ""}
                    {e.reason ? ` · ${e.reason}` : ""}
                  </summary>
                  <ul className="mt-1.5 grid gap-1">
                    {e.runs.map((r) => (
                      <li key={r.id}>
                        {r.step}: <span className={r.state === "failed" ? "text-destructive-foreground" : undefined}>{r.state.replace(/_/g, " ")}</span>
                        {r.detail ? ` · ${r.detail}` : ""}
                      </li>
                    ))}
                  </ul>
                  <Link href={`/sales/journeys/${e.journeyId}`} className="mt-1 inline-block underline underline-offset-2">
                    Open journey
                  </Link>
                </details>
              ))}
            </div>
          ) : null}
          <FormError message={error} />
        </div>
      </Panel>
    </div>
  );
}

// ── Activity ────────────────────────────────────────────────────────────────────────────────────

function Timeline({ data }: { data: Data }) {
  const addNote = useMutation(api.acquisitionWorkspace.addNote);
  const complete = useMutation(api.acquisitionWorkspace.completeTask);
  const { run, busy, error } = useRun();
  const [note, setNote] = useState("");
  const openTasks = data.tasks.filter((t) => t.status === "open");
  return (
    <div className="grid gap-4 p-4">
      {openTasks.length ? (
        <div className="grid gap-1.5">
          <Kicker>Open tasks</Kicker>
          {openTasks.map((t) => (
            <div key={t.id} className="flex items-start justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="block font-medium text-strong">{t.title}</span>
                <span className={cn("block text-xs", t.dueAt < data.now ? "text-warning-foreground" : "text-muted-foreground")}>
                  Due {formatWhen(t.dueAt)}
                  {t.assignee ? ` · ${t.assignee}` : ""}
                  {t.origin === "ai_escalation" ? " · raised by AI" : ""}
                </span>
                {t.detail ? <span className="block text-xs text-muted-foreground">{t.detail}</span> : null}
              </span>
              {data.can.edit ? (
                <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => complete({ taskId: t.id }))}>
                  Done
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {data.appointments.length ? (
        <div className="grid gap-1.5">
          <Kicker>Calls</Kicker>
          {data.appointments.map((a) => (
            <p key={a.id} className="text-sm">
              {a.startAt ? formatWhen(a.startAt) : "No time"} · {CALENDAR_NAMES[a.provider]} · <span className="font-medium text-strong">{a.status.replace(/_/g, " ")}</span>
              {a.host ? <span className="text-muted-foreground"> · {a.host}</span> : null}
            </p>
          ))}
        </div>
      ) : null}
      {data.can.edit ? (
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await addNote({ prospectId: data.id, body: note });
              setNote("");
            });
          }}
        >
          <Textarea aria-label="Add a note" rows={2} placeholder="Add a note to the record" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button size="xs" type="submit" variant="outline" className="w-fit" disabled={busy || !note.trim()}>
            Add note
          </Button>
        </form>
      ) : null}
      <FormError message={error} />
      <ol className="relative grid gap-3 border-l border-border pl-4">
        {data.timeline.map((item) => (
          <li key={item.key} className="relative text-sm">
            <span aria-hidden className={cn("absolute top-1.5 -left-[1.3rem] size-2 rounded-full", item.kind === "milestone" ? "bg-success" : item.kind.startsWith("message_inbound") ? "bg-brand-500" : "bg-border")} />
            <p className="font-medium text-strong">{item.title}</p>
            {item.body ? <p className="line-clamp-4 whitespace-pre-wrap text-muted-foreground">{item.body}</p> : null}
            <p className="text-[11px] text-muted-foreground">
              {formatWhen(item.at)} · {item.by}
            </p>
          </li>
        ))}
      </ol>
      {data.timeline.length === 0 ? <EmptyState title="Nothing recorded yet" /> : null}
    </div>
  );
}

function Owner({ data }: { data: Data }) {
  const setOwner = useMutation(api.growth.setOwner);
  const { run, busy, error, again } = useRun({ repeatable: true });
  if (!data.can.edit) return data.owner.name ? <Badge variant="outline">Owner: {data.owner.name}</Badge> : null;
  return (
    <div className="grid gap-2">
    <select aria-label="Owner" className={cn(selectClass, "h-8 text-xs")} disabled={busy} value={data.owner.id ?? ""} onChange={(e) => void run(() => setOwner({ prospectId: data.id, ownerStaffId: (e.target.value || null) as Id<"staff"> | null }))}>
      <option value="">No owner</option>
      {data.staff.map((s) => (
        <option key={s.id} value={s.id}>
          Owner: {s.name}
        </option>
      ))}
    </select>
    <FormError message={error} onRetry={again} busy={busy} />
    </div>
  );
}

export function GrowthContact({ prospectId }: { prospectId: Id<"prospects"> }) {
  const data = useQuery(api.growth.workspace, { prospectId });
  const [center, setCenter] = useState<"conversation" | "activity">("conversation");
  if (data === undefined) return <ListSkeleton rows={4} />;
  if (data === null) return <EmptyState title="This contact no longer exists" body="It may have been merged into another record." />;
  if (data.merged)
    return (
      <div className="grid justify-items-center gap-3">
        <EmptyState title="This record was merged" body="Its history now lives on the surviving record." />
        <Button size="sm" render={<Link href={`/sales/contacts/${data.merged}`} />}>
          Open the surviving record
        </Button>
      </div>
    );
  return (
    <div className="grid gap-5">
      <PageHeader
        title={data.title}
        crumbs={[{ label: "Contacts", href: "/sales/contacts" }, { label: data.title }]}
        eyebrow={
          <span className="flex flex-wrap items-center gap-1.5">
            <Badge variant={data.stage === "customer_paid" ? "success" : data.stage === "closed_lost" ? "outline" : "info"}>{data.stageName}</Badge>
            {data.implementation !== "none" ? <Badge variant={data.implementation === "blocked" ? "warning" : "outline"}>{IMPLEMENTATION_WORDS[data.implementation]}</Badge> : null}
            {data.lost ? <Badge variant="outline">Lost: {data.lost.reason}</Badge> : null}
          </span>
        }
        actions={<Owner data={data} />}
      />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,19rem)_minmax(0,1fr)_minmax(0,22rem)]">
        <div className="order-3 grid content-start gap-4 xl:order-1">
          <ContactCard key={`${data.contact.email}-${data.contact.phone}-${data.contact.name}`} data={data} />
          <Triage key={data.triage?.at ?? 0} data={data} />
          <Attribution data={data} />
          <Stakeholders data={data} />
          <ConsentPanel data={data} />
          <Account data={data} />
        </div>
        <div className="order-2 min-w-0 xl:order-2" id="conversation">
          <Panel title={center === "conversation" ? "Conversation" : "Activity"} action={<FilterTabs label="Show" value={center} onChange={setCenter} options={[{ value: "conversation", label: "Conversation" }, { value: "activity", label: "Activity" }]} />} flush>
            {center === "conversation" ? <Conversation prospectId={data.id} className="h-[38rem]" /> : <Timeline data={data} />}
          </Panel>
        </div>
        <div className="order-1 grid content-start gap-4 xl:order-3">
          <Actions data={data} />
        </div>
      </div>
    </div>
  );
}
