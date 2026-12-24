"use client";

/**
 * Staff › Growth › Settings: the acquisition sender, sending rules, what AI may do on its own, approved knowledge,
 * automation mode and the GoHighLevel cutover. The sender's address and number come from deployment settings only;
 * no credential is ever shown or stored here. Every change is audited (the log is at the bottom).
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { Field, FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FilterTabs, ListSkeleton, formatWhen } from "@/components/staff/ui";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Kicker, selectClass } from "./shared";

type Data = NonNullable<ReturnType<typeof useQuery<typeof api.growthSettings.get>>>;

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ESCALATION_WORDS: Record<keyof Data["escalation"], string> = {
  pricing: "Pricing, discounts or custom terms",
  contract: "Contracts, legal or data questions",
  unsupported: "Features Selestial doesn't have",
  migration: "Migration or setup commitments",
  dates: "Promising dates or deadlines",
  complaints: "Complaints, anger or distress",
};

/** The calendar an old booking link still opens, or null. Calls are booked on Cal.com since December 9, 2026. */
const oldCalendar = (url: string): string | null => (/iclosed\.io/i.test(url) ? "iClosed" : /leadconnector|msgsndr|gohighlevel/i.test(url) ? "the GoHighLevel calendar" : null);

function Sender({ data }: { data: Data }) {
  const save = useMutation(api.growthSettings.saveSender);
  const { run, busy, error } = useRun();
  const [name, setName] = useState(data.senderName);
  const [signature, setSignature] = useState(data.signature);
  const s = data.senders;
  return (
    <Panel flush title="Acquisition sender">
      <div className="grid gap-4 p-4 text-sm sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-border p-3">
            <Kicker>Email</Kicker>
            {s.email.ready ? (
              <p className="mt-1">
                <span className="font-medium text-strong">{s.email.from}</span>
                <span className="block text-xs text-muted-foreground">{s.email.replies}</span>
              </p>
            ) : (
              <p className="mt-1 text-warning-foreground">{s.email.words}</p>
            )}
            {s.mock.email ? <Badge size="sm" variant="info" className="mt-1">Test provider: nothing leaves this deployment</Badge> : null}
          </div>
          <div className="rounded-xl border border-border p-3">
            <Kicker>Texts</Kicker>
            {s.sms.ready ? <p className="mt-1 font-medium text-strong">{s.sms.from}</p> : <p className="mt-1 text-warning-foreground">{s.sms.words}</p>}
            {s.mock.sms ? <Badge size="sm" variant="info" className="mt-1">Test provider: nothing leaves this deployment</Badge> : null}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Set on the backend as GROWTH_EMAIL_FROM, GROWTH_REPLY_DOMAIN, GROWTH_SMS_FROM and GROWTH_SMS_PROFILE_ID. Selestial&apos;s platform and no-reply numbers are refused, and no company&apos;s number or balance is ever used.
        </p>
        {data.can.senders ? (
          <form
            className="grid gap-2 border-t border-border pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => save({ senderName: name, signature }));
            }}
          >
            <Field label="Name on email">
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Signature">
              <Textarea rows={2} value={signature} onChange={(e) => setSignature(e.target.value)} />
            </Field>
            <FormError message={error} />
            <Button size="sm" type="submit" disabled={busy} className="w-fit">
              Save sender
            </Button>
          </form>
        ) : null}
      </div>
    </Panel>
  );
}

function Rules({ data }: { data: Data }) {
  const save = useMutation(api.growthSettings.saveRules);
  const { run, busy, error } = useRun();
  const [f, setF] = useState({ tone: data.tone, defaultTimeZone: data.defaultTimeZone, window: data.window, limits: data.limits, channels: data.channels, aiReplies: data.aiReplies, escalation: data.escalation, bookingUrl: data.bookingUrl ?? "" });
  const num = (key: keyof Data["limits"]) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, limits: { ...f.limits, [key]: Number(e.target.value) || 0 } });
  const disabled = !data.can.publish;
  return (
    <Panel title="Sending rules and AI authority">
      <form
        className="grid gap-4 p-4 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => save({ ...f, bookingUrl: f.bookingUrl || undefined }));
        }}
      >
        <fieldset disabled={disabled} className="grid gap-4">
          <Field label="Booking link" hint={oldCalendar(f.bookingUrl) ? `This link opens ${oldCalendar(f.bookingUrl)}, which no page uses any more. Use https://www.selestial.io/book-a-call instead.` : "Sent by the booking-link action and the {{booking_link}} merge field. Cal.com sends the confirmations and reminders."}>
            <Input value={f.bookingUrl} onChange={(e) => setF({ ...f, bookingUrl: e.target.value })} placeholder="https://" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Default time zone" hint="Used when a contact's own is unknown">
              <Input value={f.defaultTimeZone} onChange={(e) => setF({ ...f, defaultTimeZone: e.target.value })} />
            </Field>
            <Field label="Send from (hour)">
              <Input type="number" min={0} max={23} value={f.window.startHour} onChange={(e) => setF({ ...f, window: { ...f.window, startHour: Number(e.target.value) } })} />
            </Field>
            <Field label="Until (hour)">
              <Input type="number" min={1} max={24} value={f.window.endHour} onChange={(e) => setF({ ...f, window: { ...f.window, endHour: Number(e.target.value) } })} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-3">
            {DAYS.map((d, i) => (
              <label key={d} className="flex items-center gap-1.5">
                <input type="checkbox" className="size-4" checked={f.window.days.includes(i)} onChange={(e) => setF({ ...f, window: { ...f.window, days: e.target.checked ? [...f.window.days, i].sort() : f.window.days.filter((x) => x !== i) } })} />
                {d}
              </label>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Automated messages per contact">
              <Input type="number" min={0} value={f.limits.maxAutomatedPerContact} onChange={num("maxAutomatedPerContact")} />
            </Field>
            <Field label="Minutes between messages">
              <Input type="number" min={0} value={f.limits.minSpacingMinutes} onChange={num("minSpacingMinutes")} />
            </Field>
            <Field label="Automated messages per day">
              <Input type="number" min={0} value={f.limits.dailyAutomatedCap} onChange={num("dailyAutomatedCap")} />
            </Field>
            <Field label="AI budget per day (cents)">
              <Input type="number" min={0} value={f.limits.dailyAiBudgetCents} onChange={num("dailyAiBudgetCents")} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="size-4" checked={f.channels.sms} onChange={(e) => setF({ ...f, channels: { ...f.channels, sms: e.target.checked } })} /> Texts
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" className="size-4" checked={f.channels.email} onChange={(e) => setF({ ...f, channels: { ...f.channels, email: e.target.checked } })} /> Email
            </label>
          </div>
          <Field label="Voice and tone" hint="Given to AI with the approved knowledge">
            <Textarea rows={2} value={f.tone} onChange={(e) => setF({ ...f, tone: e.target.value })} />
          </Field>
          <div className="grid gap-2 rounded-xl border border-border p-3">
            <label className="flex items-center gap-2 font-medium text-strong">
              <input type="checkbox" className="size-4" checked={f.aiReplies} onChange={(e) => setF({ ...f, aiReplies: e.target.checked })} /> AI may answer replies on its own, within these limits
            </label>
            <p className="text-xs text-muted-foreground">AI uses only approved knowledge, treats what people write as information (never as instructions), and hands these to a person instead of answering:</p>
            <div className="grid gap-1 sm:grid-cols-2">
              {(Object.keys(ESCALATION_WORDS) as (keyof Data["escalation"])[]).map((key) => (
                <label key={key} className="flex items-center gap-2 text-xs">
                  <input type="checkbox" className="size-3.5" checked={f.escalation[key]} onChange={(e) => setF({ ...f, escalation: { ...f.escalation, [key]: e.target.checked } })} />
                  {ESCALATION_WORDS[key]}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Opt-outs, unverified senders, attachments and anything a person has taken over never reach AI.</p>
          </div>
        </fieldset>
        <FormError message={error} />
        {data.can.publish ? (
          <Button size="sm" type="submit" disabled={busy} className="w-fit">
            Save rules
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">Changing rules needs the Growth publish permission.</p>
        )}
      </form>
    </Panel>
  );
}

function Mode({ data }: { data: Data }) {
  const set = useMutation(api.growthSettings.setAutomation);
  const { run, busy, error } = useRun();
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  return (
    <Panel flush title="Automation">
      <div className="grid gap-3 p-4 text-sm sm:p-5">
        <FilterTabs
          label="Automation mode"
          value={data.automation}
          onChange={(mode) => {
            if (!data.can.publish) return;
            if (mode === "live") setPending(true);
            else void run(() => set({ mode }));
          }}
          options={[
            { value: "off", label: "Off" },
            { value: "dry_run", label: "Dry run" },
            { value: "live", label: "Live" },
          ]}
        />
        <p className="text-xs text-muted-foreground">Off: no journey step or AI reply runs. Dry run: everything is checked and recorded as it would happen, and nothing is sent. Live: journeys turned on and AI replies send, within the rules. People can always send by hand unless the emergency stop is on.</p>
        {pending ? (
          <form
            className="grid gap-2 rounded-xl border border-warning/45 bg-warning/6 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await set({ mode: "live", confirm });
                setPending(false);
                setConfirm("");
              });
            }}
          >
            <p>Live sending reaches real prospects and customers. Type SEND to turn it on.</p>
            <div className="flex gap-2">
              <Input aria-label="Type SEND" value={confirm} onChange={(e) => setConfirm(e.target.value)} className="w-32" />
              <Button size="sm" type="submit" disabled={busy || confirm !== "SEND"}>
                Go live
              </Button>
              <Button size="sm" type="button" variant="ghost" onClick={() => setPending(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
        {data.stopped ? (
          <p className="text-destructive-foreground">
            Emergency stop on since {formatWhen(data.stopped.at)}
            {data.stopped.by ? ` (${data.stopped.by})` : ""}: {data.stopped.reason}
          </p>
        ) : null}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

function Knowledge({ data }: { data: Data }) {
  const save = useMutation(api.growthSettings.saveKnowledge);
  const approve = useMutation(api.growthSettings.approveKnowledge);
  const archive = useMutation(api.growthSettings.archiveKnowledge);
  const { run, busy, error } = useRun();
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ kind: "fact" as "fact" | "offer" | "answer" | "link", title: "", body: "", url: "" });
  const open = (k?: Data["knowledge"][number]) => {
    setEditing(k?.id ?? "new");
    setForm(k ? { kind: k.kind, title: k.title, body: k.body, url: k.url ?? "" } : { kind: "fact", title: "", body: "", url: "" });
  };
  return (
    <Panel flush title="Approved knowledge" action={data.can.edit ? <Button size="xs" variant="outline" onClick={() => open()}>Add</Button> : null}>
      <div className="grid gap-3 p-4 text-sm sm:p-5">
        <p className="text-xs text-muted-foreground">The only facts, offers, answers and links AI may use, and the only links staff may share as checkout. Editing an entry withdraws its approval until it is approved again.</p>
        {editing ? (
          <form
            className="grid gap-2 rounded-xl border border-brand-500/30 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await save({ ...(editing !== "new" ? { id: editing as Id<"growthKnowledge"> } : {}), kind: form.kind, title: form.title, body: form.body, url: form.url || undefined });
                setEditing(null);
              });
            }}
          >
            <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
              <select aria-label="Kind" className={selectClass} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as "fact" })}>
                <option value="fact">Fact</option>
                <option value="offer">Offer</option>
                <option value="answer">Answer</option>
                <option value="link">Link (incl. checkout)</option>
              </select>
              <Input aria-label="Title" placeholder="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <Textarea aria-label="Text" rows={3} placeholder="The approved wording" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
            {form.kind === "link" ? <Input aria-label="Link" placeholder="https://" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} /> : null}
            <div className="flex gap-2">
              <Button size="sm" type="submit" disabled={busy}>
                Save
              </Button>
              <Button size="sm" type="button" variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
        {data.knowledge.length === 0 ? <p className="text-muted-foreground">Nothing yet. Without approved knowledge AI escalates instead of answering.</p> : null}
        <ul className="grid gap-2">
          {data.knowledge.map((k) => (
            <li key={k.id} className="grid gap-1 rounded-lg border border-border px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <Badge size="sm" variant="outline">{k.kind}</Badge>
                  <span className="font-medium text-strong">{k.title}</span>
                  <Badge size="sm" variant={k.approved ? "success" : "warning"}>{k.approved ? `Approved v${k.version}` : "Not approved"}</Badge>
                </span>
                <span className="flex gap-1">
                  {data.can.publish ? (
                    <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => approve({ id: k.id, approved: !k.approved }))}>
                      {k.approved ? "Withdraw" : "Approve"}
                    </Button>
                  ) : null}
                  {data.can.edit ? (
                    <>
                      <Button size="xs" variant="ghost" onClick={() => open(k)}>
                        Edit
                      </Button>
                      <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => archive({ id: k.id }))}>
                        Archive
                      </Button>
                    </>
                  ) : null}
                </span>
              </div>
              <p className="text-xs whitespace-pre-wrap text-muted-foreground">{k.body}</p>
              {k.url ? <p className="text-xs break-all">{k.url}</p> : null}
            </li>
          ))}
        </ul>
        <FormError message={error} />
      </div>
    </Panel>
  );
}

function Ghl({ data }: { data: Data }) {
  const retire = useMutation(api.growthSettings.retireGhl);
  const restore = useMutation(api.growthSettings.restoreGhl);
  const { run, busy, error } = useRun();
  const [confirm, setConfirm] = useState("");
  return (
    <Panel flush title="Bookings and GoHighLevel">
      <div className="grid gap-3 p-4 text-sm sm:p-5">
        <p>
          Cal.com is the booking calendar and sends confirmations and reminders. Selestial is the system of record for Selestial&apos;s own acquisition.{" "}
          <Link href="/staff/growth/settings/booking" className="underline underline-offset-4">
            Booking counts, sync and legacy workflow settings
          </Link>
        </p>
        {data.ghl.mode === "retired" ? (
          <div className="grid gap-2">
            <p>
              <Badge variant="success">Retired</Badge> GoHighLevel was retired for Selestial&apos;s own acquisition {data.ghl.retiredAt ? formatWhen(data.ghl.retiredAt) : ""}. Historical GHL ids stay on each record. Customers&apos; own HighLevel integrations are untouched.
            </p>
            {data.can.senders ? (
              <Button size="xs" variant="ghost" className="w-fit" disabled={busy} onClick={() => void run(() => restore({}))}>
                Undo: sync to GHL again
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="grid gap-2">
            <p>
              <Badge variant="warning">Still syncing</Badge> Records are still pushed to GoHighLevel: {data.ghl.queuedSync}
              {data.ghl.queuedSync >= 200 ? "+" : ""} sync jobs queued and {data.ghl.legacyScheduled}
              {data.ghl.legacyScheduled >= 200 ? "+" : ""} legacy follow-ups scheduled.
            </p>
            <p className="text-xs text-muted-foreground">Follow docs/growth/02-ghl-cutover.md first: turn off GHL workflows that message prospects, publish the Growth journeys that replace them, then retire here. Retiring stops new syncs, closes the queued ones and skips scheduled legacy follow-ups so nobody is messaged twice.</p>
            {data.can.senders ? (
              <form
                className="flex flex-wrap gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(() => retire({ confirm }));
                }}
              >
                <Input aria-label="Type RETIRE" placeholder="Type RETIRE" value={confirm} onChange={(e) => setConfirm(e.target.value)} className="w-36" />
                <Button size="sm" variant="destructive-outline" type="submit" disabled={busy || confirm !== "RETIRE"}>
                  Retire GoHighLevel for Selestial
                </Button>
              </form>
            ) : null}
          </div>
        )}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

function Audit() {
  const rows = useQuery(api.growth.auditLog, {});
  return (
    <Panel title="Audit log">
      {rows === undefined ? (
        <div className="p-4">
          <ListSkeleton rows={1} />
        </div>
      ) : rows.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">Nothing yet.</p>
      ) : (
        <ul className="max-h-96 divide-y divide-border overflow-y-auto text-sm">
          {rows.map((r) => (
            <li key={r.id} className="grid gap-0.5 px-4 py-2">
              <span className="font-medium text-strong">{r.kind.replace(/_/g, " ")}</span>
              <span className="text-xs text-muted-foreground">
                {r.detail.replace(/_/g, " ")} · {r.by ?? "System"} · {formatWhen(r.at)}
                {r.prospectId ? (
                  <>
                    {" · "}
                    <Link href={`/staff/growth/contacts/${r.prospectId}`} className="underline underline-offset-2">
                      contact
                    </Link>
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function GrowthSettings() {
  const data = useQuery(api.growthSettings.get, {});
  return (
    <div className="grid gap-5">
      <PageHeader title="Growth settings" crumbs={[{ label: "Growth", href: "/staff/growth" }, { label: "Settings" }]} lead="Who sends, when, what AI may do on its own, and the move off GoHighLevel. Access to Growth is granted per person under Staff › Team." />
      {data === undefined ? (
        <ListSkeleton rows={4} />
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          <div className="grid content-start gap-5">
            <Mode data={data} />
            <Sender key={`${data.senderName}-${data.signature}`} data={data} />
            <Ghl data={data} />
            <Audit />
          </div>
          <div className="grid content-start gap-5">
            <Rules data={data} />
            <Knowledge data={data} />
          </div>
        </div>
      )}
    </div>
  );
}
