"use client";

/**
 * Staff › Subscriptions › Founding partners: every complimentary Operate grant (convex/foundingPartners.ts), with its email
 * delivery, activation and end dates, and the form that sends a new invitation. Sending takes the offer version typed in,
 * after the email has been previewed exactly as it will go. Grants are $0 and never counted as recurring revenue.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, QueueCard, StatTile, type Tone } from "@/components/staff/ui";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

const day = (at: number | null | undefined) => (at ? new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");
const when = (at: number | null | undefined) => (at ? new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

const STATE_TONE: Record<string, Tone> = { invited: "info", activating: "brand", active: "success", converted: "success", ended: "neutral", revoked: "neutral" };
const DELIVERY: Record<string, { words: string; variant: "success" | "warning" | "error" | "info" | "outline" }> = {
  queued: { words: "Sending", variant: "info" },
  sent: { words: "Sent", variant: "info" },
  delivered: { words: "Delivered", variant: "success" },
  delayed: { words: "Delayed", variant: "warning" },
  bounced: { words: "Bounced", variant: "error" },
  complained: { words: "Marked as spam", variant: "error" },
  failed: { words: "Failed", variant: "error" },
  not_sent: { words: "Not sent", variant: "error" },
};

/** Founding Partner grants are plans given at no charge, so the tab needs the per-person "Billing adjustments" capability. */
export function FoundingPartners() {
  const me = useQuery(api.staff.me, {});
  if (me === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  if (!me?.capabilities.includes("billing.adjust")) {
    return (
      <Panel title="Founding partners">
        <p className="text-sm text-muted-foreground">
          Sending and seeing Founding Partner invitations needs the <strong className="text-strong">Billing adjustments</strong> capability, which is granted to each
          person rather than to a role. A staff admin grants it in Staff › People (Grant a capability). It takes effect straight away.
        </p>
      </Panel>
    );
  }
  return <Grants />;
}

function Grants() {
  const data = useQuery(api.foundingPartners.list, {});
  if (data === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  return (
    <div className="grid gap-5">
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Active grants" value={data.summary.active} hint={`${data.summary.activating} activating`} />
        <StatTile label="Invited, not yet activated" value={data.summary.invited} />
        <StatTile label="Moved to a paid plan" value={data.summary.converted} hint={`${data.summary.ended} ended without one`} />
        <StatTile label="Complimentary value a month" value={usd(data.summary.complimentaryValueCents)} hint="At Operate's price. Excluded from recurring revenue." />
      </dl>
      <Invite blocked={data.blocked} terms={data.terms} />
      <Panel title="Grants">
        {data.grants.length === 0 ? (
          <EmptyState title="No Founding Partner invitations yet" />
        ) : (
          <div className="grid gap-3">
            {data.grants.map((grant) => (
              <Grant key={grant._id} grant={grant} limits={data.terms} />
            ))}
          </div>
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          Terms {data.terms.version}: {data.terms.months} months of Operate, {data.terms.credits.toLocaleString("en-US")} credits a month, no charge, card required to verify ($1 hold, released). The months start when billing shows the plan active; at the end the plan is cancelled and nothing renews.
        </p>
      </Panel>
    </div>
  );
}

type GrantRow = NonNullable<ReturnType<typeof useQuery<typeof api.foundingPartners.list>>>["grants"][number];

type Limits = { minMonths: number; maxMonths: number };

function Grant({ grant, limits }: { grant: GrantRow; limits: Limits }) {
  const revoke = useMutation(api.foundingPartners.revoke);
  const changeLength = useMutation(api.foundingPartners.changeLength);
  const [editing, setEditing] = useState(false);
  const [months, setMonths] = useState(String(grant.months));
  const [reason, setReason] = useState("");
  const running = grant.state === "invited" || grant.state === "activating" || grant.state === "active";
  const retry = useMutation(api.foundingPartners.retryDelivery);
  const { busy, error, run } = useRun();
  const [showLog, setShowLog] = useState(false);
  const delivery = DELIVERY[grant.delivery.state] ?? DELIVERY.sent;
  return (
    <QueueCard
      tone={STATE_TONE[grant.state] ?? "neutral"}
      title={
        <span>
          {grant.companyName} <span className="font-normal text-muted-foreground">· {grant.contactName}</span>
        </span>
      }
      meta={
        <span>
          {grant.email}
          {grant.cc.length ? ` · cc ${grant.cc.join(", ")}` : ""} · invited {day(grant.invitedAt)} by {grant.invitedBy}
        </span>
      }
      status={
        <span className="flex flex-wrap gap-1.5">
          <Badge variant={grant.state === "active" || grant.state === "converted" ? "success" : grant.state === "revoked" || grant.state === "ended" ? "outline" : "info"}>{grant.stateWords}</Badge>
          <Badge variant={delivery.variant}>Email: {delivery.words}</Badge>
        </span>
      }
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
        <Fact label="Length" value={`${grant.months} month${grant.months === 1 ? "" : "s"}`} />
        <Fact label="Activated" value={day(grant.activatedAt)} />
        <Fact label="Ends" value={grant.endsAt ? `${day(grant.endsAt)}${grant.daysLeft !== null ? ` (${grant.daysLeft} days)` : ""}` : "—"} />
        <Fact label="Workspace" value={grant.workspaceName ?? "—"} />
        <Fact label="Billing plan" value={grant.billingPlan ?? "—"} />
        <Fact label="Email status at" value={when(grant.delivery.checkedAt ?? grant.delivery.at)} />
        <Fact label="Reminder" value={grant.reminderSentAt ? day(grant.reminderSentAt) : "—"} />
        <Fact label="Recurring revenue" value="$0 (complimentary)" />
        <Fact label="Offer version" value={grant.offerVersion} />
        <Fact label="Referral account" value={grant.partner ? `${grant.partner.code} · ${grant.partner.status}${grant.partner.rateBps !== null ? ` · ${grant.partner.rateBps / 100}%` : ""}` : grant.state === "invited" ? "Set up on activation" : "—"} />
      </dl>
      {grant.delivery.problem ? <p className="text-sm text-warning-foreground">Email: {grant.delivery.problem}</p> : null}
      {grant.endProblem ? <p className="text-sm text-warning-foreground">Ending: {grant.endProblem}</p> : null}
      {grant.revokeReason ? <p className="text-sm text-muted-foreground">Revoked {day(grant.revokedAt)}: {grant.revokeReason}</p> : null}
      <div className="flex flex-wrap gap-2">
        {grant.state === "invited" && (grant.delivery.state === "failed" || grant.delivery.state === "not_sent") ? (
          <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => retry({ grantId: grant._id as Id<"foundingPartnerGrants"> }))}>
            Send the email again
          </Button>
        ) : null}
        {grant.state === "invited" ? (
          <Button
            size="sm"
            variant="outline"
            loading={busy}
            onClick={() => {
              const reason = window.prompt("Why is this invitation being revoked? The link stops working at once.");
              if (reason) void run(() => revoke({ grantId: grant._id as Id<"foundingPartnerGrants">, reason }));
            }}
          >
            Revoke
          </Button>
        ) : null}
        {running ? (
          <Button size="sm" variant="outline" onClick={() => setEditing((open) => !open)}>
            Change length
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={() => setShowLog((open) => !open)}>
          {showLog ? "Hide history" : "History"}
        </Button>
      </div>
      {editing ? (
        <div className="flex flex-wrap items-end gap-3 border-t border-border pt-3">
          <Field label="Months" hint={`${limits.minMonths} to ${limits.maxMonths}. ${grant.state === "active" ? "Counted from activation." : "Counted from when they activate."}`}>
            <TextInput type="number" inputMode="numeric" min={limits.minMonths} max={limits.maxMonths} value={months} onChange={(event) => setMonths(event.target.value)} className="w-24" />
          </Field>
          <Field label="Reason" hint="Kept in the history.">
            <TextInput value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
          <Button
            size="sm"
            variant="primary"
            loading={busy}
            disabled={!reason.trim() || !months.trim()}
            onClick={() =>
              void run(async () => {
                await changeLength({ grantId: grant._id as Id<"foundingPartnerGrants">, months: Number(months), reason });
                setEditing(false);
                setReason("");
              })
            }
          >
            Save length
          </Button>
        </div>
      ) : null}
      {showLog ? (
        <ol className="grid gap-1 border-t border-border pt-3 text-xs text-muted-foreground">
          {grant.log.map((row, index) => (
            <li key={index}>
              <span className="tabular-nums">{when(row.at)}</span> · {row.what}
              {row.by ? ` (${row.by})` : ""}
            </li>
          ))}
        </ol>
      ) : null}
      <FormError message={error} />
    </QueueCard>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-strong">{value}</dd>
    </div>
  );
}

function Invite({ blocked, terms }: { blocked: string | null; terms: { months: number; minMonths: number; maxMonths: number; credits: number; version: string; partnerRateBps: number } }) {
  const invite = useMutation(api.foundingPartners.invite);
  const { busy, error, run } = useRun();
  const [form, setForm] = useState({ email: "", contactName: "", companyName: "", cc: "", replyTo: "", senderName: "", months: String(terms.months) });
  const [confirm, setConfirm] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const args = { email: form.email, contactName: form.contactName, companyName: form.companyName, cc: form.cc.split(/[,\s]+/).filter(Boolean), ...(form.replyTo.trim() ? { replyTo: form.replyTo } : {}), ...(form.senderName.trim() ? { senderName: form.senderName } : {}), months: Number(form.months) };
  const complete = form.email.trim() && form.contactName.trim() && form.companyName.trim() && form.months.trim();
  const answer = useQuery(api.foundingPartners.previewEmail, previewing && complete ? args : "skip");
  const preview = answer && !answer.problem ? answer : null;
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => {
    setForm({ ...form, [key]: event.target.value });
    setSent(null);
  };
  return (
    <Panel title="Invite a Founding Partner">
      <p className="mb-4 text-sm text-muted-foreground">
        Operate at no charge for the months you choose ({terms.minMonths} to {terms.maxMonths}), {terms.credits.toLocaleString("en-US")} credits a month. A card is required to verify ($1 hold, released). On activation they also get a Selestial Partners referral account, active at once, earning {terms.partnerRateBps / 100}% on companies they refer. One invitation per email address. Only the invited address can activate it.
      </p>
      {blocked ? <p className="mb-4 rounded-xl border border-warning/50 bg-warning/10 px-3 py-2 text-sm">{blocked}</p> : null}
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Email" required>
          <TextInput type="email" value={form.email} onChange={set("email")} placeholder="name@company.com" />
        </Field>
        <Field label="Name" required>
          <TextInput value={form.contactName} onChange={set("contactName")} />
        </Field>
        <Field label="Company" required>
          <TextInput value={form.companyName} onChange={set("companyName")} />
        </Field>
        <Field label="Months of Operate" required hint={`${terms.minMonths} to ${terms.maxMonths}. Changeable later.`}>
          <TextInput type="number" inputMode="numeric" min={terms.minMonths} max={terms.maxMonths} value={form.months} onChange={set("months")} />
        </Field>
        <Field label="CC" hint="Up to 3 addresses, separated by commas.">
          <TextInput value={form.cc} onChange={set("cc")} />
        </Field>
        <Field label="Replies go to" hint="Optional. A Selestial person, so the reply reaches someone.">
          <TextInput type="email" value={form.replyTo} onChange={set("replyTo")} />
        </Field>
        <Field label="Signed by" hint="Optional. Defaults to your name.">
          <TextInput value={form.senderName} onChange={set("senderName")} />
        </Field>
      </div>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <Button variant="outline" disabled={!complete} onClick={() => setPreviewing(true)}>
          Preview the email
        </Button>
        {preview ? (
          <>
            <Field label={`Type ${terms.version} to confirm the terms`}>
              <TextInput value={confirm} onChange={(event) => setConfirm(event.target.value)} />
            </Field>
            <Button
              variant="primary"
              loading={busy}
              disabled={confirm !== terms.version || Boolean(preview.duplicate) || Boolean(preview.blocked)}
              onClick={() =>
                void run(async () => {
                  await invite({ ...args, confirmVersion: confirm });
                  setSent(form.email);
                  setForm({ email: "", contactName: "", companyName: "", cc: "", replyTo: "", senderName: "", months: String(terms.months) });
                  setConfirm("");
                  setPreviewing(false);
                })
              }
            >
              Send the invitation
            </Button>
          </>
        ) : null}
      </div>
      {sent ? <p className="mt-3 text-sm text-success-foreground">Invitation queued for {sent}. Its delivery shows on the grant below.</p> : null}
      {answer?.problem ? <p role="alert" className="mt-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive-foreground">{answer.problem}</p> : null}
      {preview?.duplicate ? <p className="mt-3 text-sm text-warning-foreground">This address already has an invitation ({preview.duplicate.state}, {day(preview.duplicate.invitedAt)}). It won&apos;t be sent twice.</p> : null}
      <FormError message={error} />
      {preview ? (
        <div className="mt-4 grid gap-2">
          <p className="text-sm">
            <span className="text-muted-foreground">Subject:</span> <span className="font-medium text-strong">{preview.subject}</span>
          </p>
          <iframe title="Invitation email preview" sandbox="" srcDoc={preview.html} className="h-[900px] w-full rounded-xl border border-border bg-white" />
        </div>
      ) : null}
    </Panel>
  );
}
