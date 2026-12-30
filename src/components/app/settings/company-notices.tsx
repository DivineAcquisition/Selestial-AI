"use client";

/**
 * Settings › Notifications for the company: what customers, contractors and the office are told, when, how, and who sends
 * it (docs/notifications/00-architecture.md). Owners and Managers only; the server checks every read and change again.
 *
 * Each row says what makes it go, who owns it, its channels and timing, whether it can go now and, when it can't, why.
 * Rows another part of Selestial already sends are listed too, with where they are changed, so nothing is turned on twice.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { StatusPill, type StatusTone } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { useReasonPrompt } from "@/components/app/reason-prompt";
import { Panel } from "@/components/app/shell";
import { ChevronRight, CircleAlertIcon, Mail, MessageSquareText } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { RadioGroup } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import { NoticeDrawer } from "./notice-drawer";

export type Overview = (typeof api.notices.overview)["_returnType"];
export type NoticeRow = Overview["rules"][number];
export type Audience = "customer" | "cleaner" | "office";

const STATE: Record<NoticeRow["state"], { label: string; tone: StatusTone }> = {
  ready: { label: "Ready", tone: "done" },
  off: { label: "Off", tone: "neutral" },
  no_channel: { label: "No channel", tone: "attention" },
  blocked: { label: "Can't send", tone: "attention" },
  unsupported: { label: "Not available", tone: "neutral" },
};

/** What a row's state is while the whole feature is off, previewing or paused: "Ready" alone would read as "sending". */
export function rowState(row: Pick<NoticeRow, "state" | "audience">, data: Pick<Overview, "inForce" | "paused">): { label: string; tone: StatusTone } {
  if (row.state !== "ready") return STATE[row.state];
  if (data.paused) return { label: "Paused", tone: "attention" };
  if (data.inForce === "preview") return { label: "Previewing", tone: "info" };
  if (data.inForce !== "on") return { label: "Ready, not running", tone: "neutral" };
  return { label: "On", tone: "done" };
}

function Channels({ channels }: { channels: readonly ("sms" | "email")[] }) {
  if (!channels.length) return <span className="text-xs text-muted-foreground">No channel</span>;
  return (
    <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
      {channels.includes("sms") ? (
        <span className="inline-flex items-center gap-1">
          <MessageSquareText aria-hidden className="size-3.5" /> Text
        </span>
      ) : null}
      {channels.includes("email") ? (
        <span className="inline-flex items-center gap-1">
          <Mail aria-hidden className="size-3.5" /> Email
        </span>
      ) : null}
    </span>
  );
}

function Rows({ rows, data, onOpen }: { rows: NoticeRow[]; data: Overview; onOpen: (row: NoticeRow) => void }) {
  return (
    <ul className="divide-y divide-border">
      {rows.map((row) => {
        const state = rowState(row, data);
        const chosen = row.channels.filter((channel) => row.choice[channel]);
        return (
          <li key={row.key}>
            <button type="button" onClick={() => onOpen(row)} aria-haspopup="dialog" className="flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:px-5">
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-sm font-medium text-strong">{row.label}</span>
                  <StatusPill tone={state.tone} label={state.label} />
                </span>
                <span className="mt-0.5 block text-sm text-muted-foreground">{row.trigger}</span>
                <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Channels channels={chosen} />
                  {row.choice.enabled ? <span className="text-xs text-muted-foreground">{row.summary}</span> : null}
                  {row.approval ? <span className="text-xs text-muted-foreground">Approval: {row.approval.words}</span> : null}
                  <span className="text-xs text-muted-foreground">{row.version ? `Your words, version ${row.version}` : row.words ? "Standard words" : row.audience === "office" ? "Goes by each person's own settings" : "Words set in Booking"}</span>
                </span>
                {row.choice.enabled && row.blocked.length ? <span className="mt-1.5 block text-xs text-warning-foreground">{row.blocked.join(" ")}</span> : null}
                {row.overlap.length ? <span className="mt-1.5 block text-xs text-strong">{overlapWords(row.overlap)}</span> : null}
              </span>
              <ChevronRight aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Who already does this, before a second one is turned on. */
export function overlapWords(overlap: { name: string }[]): string {
  const names = overlap.map((one) => `“${one.name}”`);
  return `Your ${names.length === 1 ? "workflow" : "workflows"} ${names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`} already ${names.length === 1 ? "messages" : "message"} clients about visits. A visit in ${names.length === 1 ? "it" : "one of them"} is left to it, so nobody is reminded twice.`;
}

const RUNNING: Record<"off" | "preview" | "on", string> = {
  off: "Nothing in this list is sent by itself. A message you choose to send while moving or cancelling a visit still goes.",
  preview: "Selestial records who would have been told, and sends nothing.",
  on: "Each notice that is on goes by itself, when its own rules allow.",
};

/** What is said when a customer could meet two names for one business, and how each is put right. Null: there is only one. */
export function nameMismatch({ name, registeredName, textingName }: Pick<Overview["identity"], "name" | "registeredName" | "textingName">): { title: string; words: string; fixes: { when: string; action: string; href: string }[] } | null {
  if (!name || (!registeredName && !textingName)) return null;
  const other = registeredName ?? textingName!;
  const signs = textingName ? (textingName === registeredName ? " Replies your agents write use that name too." : ` Replies your agents write sign as \u201c${textingName}\u201d.`) : "";
  return {
    title: registeredName ? "Your texts are registered under another name" : "Your agents sign their texts with another name",
    words: `${registeredName ? `The phone carriers have \u201c${registeredName}\u201d on file.${signs}` : signs.trim()} These notices say \u201c${name}\u201d, so a customer may not be sure who is texting them.`,
    fixes: [
      ...(registeredName ? [{ when: `If \u201c${name}\u201d is right,`, action: "ask Selestial to correct the registration", href: "/app/help" }] : []),
      ...(textingName ? [{ when: `${registeredName ? "Then" : `If \u201c${name}\u201d is right,`}`, action: "change the sender name your agents use", href: "/app/settings/messaging#messaging" }] : []),
      { when: `If \u201c${other}\u201d is right,`, action: "change your public business name", href: "/app/agents/sales/booking-forms?panel=rules" },
    ],
  };
}

/** Beside the switch, while it isn't on yet: which name is right is easier to settle before the first customer reads one. */
export function NameWarning({ identity }: { identity: Overview["identity"] }) {
  const found = nameMismatch(identity);
  if (!found) return null;
  return (
    <div role="note" aria-label={found.title} className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-strong">
      <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
      <div className="grid min-w-0 gap-1.5">
        <p className="font-medium">{found.title}</p>
        <p>{found.words}</p>
        <ul className="grid gap-1">
          {found.fixes.map((fix) => (
            <li key={fix.href}>
              {fix.when}{" "}
              <Link href={fix.href} className="font-medium underline underline-offset-2 hover:no-underline">
                {fix.action}
              </Link>
              .
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">You can turn notices on either way. Nothing here changes a name by itself.</p>
      </div>
    </div>
  );
}

/** Whether any of it runs at all. The Owner's switch, with the pause a Manager can reach for. */
function RunPanel({ data }: { data: Overview }) {
  const { companyId } = useCompany();
  const setState = useMutation(api.notices.setState);
  const pause = useMutation(api.notices.pause);
  const resume = useMutation(api.notices.resume);
  const { busy, error, run } = useRun();
  const reasons = useReasonPrompt();
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <Panel
      title="Automatic notices"
      action={
        data.state === "off" && !data.paused ? null : data.paused ? (
          <Button size="sm" variant="primary" loading={busy} onClick={() => void run(async () => { const { checked } = await resume({ companyId }); setNotice(checked ? `Resumed. ${checked} waiting ${checked === 1 ? "message is" : "messages are"} being checked again. One that is out of date is dropped, not sent.` : "Resumed. Nothing was waiting."); })}>
            Resume
          </Button>
        ) : (
          <Button
            size="sm"
            variant="destructive-outline"
            loading={busy}
            onClick={async () => {
              const reason = await reasons.ask({ title: "Pause every automatic notice?", description: "Nothing more goes until someone resumes them. What is waiting keeps its place, and is checked again before it goes.", confirmLabel: "Pause them all", optional: true });
              if (reason !== null) void run(async () => { await pause({ companyId, ...(reason ? { reason } : {}) }); setNotice(null); });
            }}
          >
            Pause them all
          </Button>
        )
      }
    >
      {reasons.element}
      <div className="grid gap-4">
        {data.paused ? (
          <div role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-strong">
            Paused by {data.paused.by}.{data.paused.reason ? ` ${data.paused.reason}` : ""} Nothing goes until they are resumed.
          </div>
        ) : null}
        {data.state !== "on" ? <NameWarning identity={data.identity} /> : null}
        <RadioGroup
          aria-label="Automatic notices"
          value={data.state}
          disabled={busy || !data.canTurnOn}
          onValueChange={(state) => void run(async () => { await setState({ companyId, state, expectedRevision: data.revision }); setNotice(null); })}
          options={[
            { value: "off", label: "Off", description: RUNNING.off },
            { value: "preview", label: "Preview", description: RUNNING.preview },
            { value: "on", label: "On", description: RUNNING.on, disabled: !data.released, disabledReason: "Not available on this account yet. Use Preview to see who they would reach." },
          ]}
        />
        {!data.canTurnOn ? <p className="text-xs text-muted-foreground">Only an Owner can change this.</p> : null}
        {notice ? <p role="status" className="text-sm text-strong">{notice}</p> : null}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

const SOURCE: Record<string, string> = { booking_profile: "your public booking profile", business_identity: "your verified business identity", company: "your company name in Selestial" };

function IdentityPanel({ data }: { data: Overview }) {
  const { identity } = data;
  return (
    <Panel title="How customers see you">
      {identity.name ? (
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">Business name</dt>
            <dd className="font-medium text-strong">{identity.name}</dd>
            <dd className="text-xs text-muted-foreground">From {SOURCE[identity.source ?? ""] ?? "your records"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Email arrives from</dt>
            <dd className="font-medium text-strong">{identity.from ?? "Not set up yet"}</dd>
            <dd className="text-xs text-muted-foreground">Or your own connected inbox, where you use one. The email ends with a small “Powered by Selestial”. Texts never carry it.</dd>
          </div>
        </dl>
      ) : (
        <div role="alert" className="flex items-start gap-2 text-sm text-strong">
          <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
          <p>
            There is no business name customers would recognize, so nothing goes to them.{" "}
            <Link href="/app/agents/sales/booking-forms?panel=rules" className="font-medium text-brand-600 underline-offset-2 hover:underline">
              Add your business name
            </Link>
            .
          </p>
        </div>
      )}
      {/* Before they are on, this stands beside the switch. */}
      {data.state === "on" && nameMismatch(identity) ? (
        <div className="mt-4">
          <NameWarning identity={identity} />
        </div>
      ) : null}
    </Panel>
  );
}

const HEAD: Record<Audience, { title: string; lead: string }> = {
  customer: { title: "Customers", lead: "What a customer is told about a booking, a visit or their plan." },
  cleaner: { title: "Contractors", lead: "What the people who do the work are told, beside the offers and reminders Dispatch already texts them." },
  office: { title: "Office", lead: "What your own team hears about. Each person still chooses their channels under My notifications." },
};

export function CompanyNotices({ audience }: { audience: Audience }) {
  const { companyId } = useCompany();
  const data = useQuery(api.notices.overview, { companyId });
  if (data === undefined) {
    return (
      <div className="grid gap-3">
        <Skeleton className="h-40 rounded-2xl" />
        <Skeleton className="h-80 rounded-2xl" />
      </div>
    );
  }
  return <CompanyNoticesView data={data} audience={audience} />;
}

export function CompanyNoticesView({ data, audience, initialRule = null }: { data: Overview; audience: Audience; initialRule?: NoticeRow["key"] | null }) {
  const [open, setOpen] = useState<NoticeRow["key"] | null>(initialRule);
  const rows = data.rules.filter((row) => row.audience === audience);
  const managed = data.managed.filter((row) => row.audience === audience);
  const row = data.rules.find((one) => one.key === open) ?? null;
  return (
    <div className="grid gap-4">
      <RunPanel data={data} />
      {audience === "customer" ? <IdentityPanel data={data} /> : null}
      <Panel flush title={HEAD[audience].title}>
        <p className="border-b border-border px-4 py-2.5 text-xs text-muted-foreground sm:px-5">{HEAD[audience].lead} Open one to see its words, its timing and what stops it.</p>
        <Rows rows={rows} data={data} onOpen={(next) => setOpen(next.key)} />
      </Panel>
      {audience !== "cleaner" && data.forms.length ? (
        <Panel flush title="Booking forms">
          <p className="border-b border-border px-4 py-2.5 text-xs text-muted-foreground sm:px-5">Each form has its own two switches, under More options.</p>
          <ul className="divide-y divide-border">
            {data.forms.map((form) => (
              <li key={form.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <Link href={`/app/agents/sales/booking-forms/${form.id}`} className="text-sm font-medium text-strong underline-offset-4 hover:underline">
                    {form.name}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    Office told: {form.office ? "yes" : "no"} · Customer acknowledged: {form.acknowledges ? "yes" : "no"}
                    {form.inherited ? " · kept from when one switch did both" : ""}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      {managed.length ? (
        <Panel flush title="Sent by other parts of Selestial">
          <ul className="divide-y divide-border">
            {managed.map((one) => (
              <li key={one.key} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5 px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-strong">{one.label}</p>
                  <p className="text-sm text-muted-foreground">{one.trigger}</p>
                  <Channels channels={one.channels} />
                </div>
                <Link href={one.href} className="text-sm font-medium text-brand-600 underline-offset-2 hover:underline">
                  {one.owner}
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      <NoticeDrawer key={row?.key ?? "none"} row={row} data={data} onClose={() => setOpen(null)} />
    </div>
  );
}
