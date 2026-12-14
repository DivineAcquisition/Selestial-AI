"use client";

/**
 * Staff › Developers: the invite-only API from Selestial's side. Requests to decide, companies with access, and
 * integration partners. Every decision needs a reason, which the Owner sees, and is recorded with who made it and
 * when. Nothing here shows a key's or webhook's secret (nobody can see those), and nothing here opens a company's
 * workspace: that is a support session, which cannot open developer access.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { PageHeader, Panel } from "@/components/app/shell";
import { EmptyState, FilterTabs, formatWhen, ListSkeleton, QueueCard, type Tone } from "@/components/staff/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { planName } from "../../../convex/lib/subscriptions/names";

type Overview = FunctionReturnType<typeof api.developerStaff.overview>;
type CompanyRow = Overview["companies"][number];
type Decision = "granted" | "declined" | "suspended" | "revoked";

const STATUS: Record<string, { label: string; variant: "info" | "success" | "warning" | "outline" | "destructive"; tone: Tone }> = {
  requested: { label: "Asked for access", variant: "info", tone: "brand" },
  granted: { label: "Access on", variant: "success", tone: "success" },
  declined: { label: "Declined", variant: "outline", tone: "neutral" },
  suspended: { label: "Suspended", variant: "warning", tone: "warning" },
  revoked: { label: "Revoked", variant: "destructive", tone: "danger" },
};

const NEXT: Record<string, readonly Decision[]> = {
  requested: ["granted", "declined"],
  granted: ["suspended", "revoked"],
  suspended: ["granted", "revoked"],
  declined: ["granted"],
  revoked: ["granted"],
};

const DECISION: Record<Decision, { label: string; body: string; placeholder: string; danger?: boolean }> = {
  granted: { label: "Grant access", body: "The Owner can make connections, keys and webhooks at once. The API still follows the company's plan and every intake rule.", placeholder: "Why access is granted, e.g. pilot for website inquiries." },
  declined: { label: "Decline", body: "The Owner sees this reason and can ask again later.", placeholder: "Why not now, in words the Owner will read." },
  suspended: { label: "Suspend", body: "Every request is refused and no webhooks go out until access is granted again. Keys and connections are kept.", placeholder: "What is wrong, in words the Owner will read.", danger: true },
  revoked: { label: "Revoke", body: "Every connection and key is revoked for good, and waiting deliveries are cancelled. The Owner would have to ask again and start over.", placeholder: "Why access ended, in words the Owner will read.", danger: true },
};

type Filter = "requested" | "granted" | "ended" | "partners";

export function DevelopersConsole() {
  const data = useQuery(api.developerStaff.overview, {});
  const [filter, setFilter] = useState<Filter>("requested");
  const [open, setOpen] = useState<Id<"companies"> | null>(null);
  const counts = {
    requested: data?.companies.filter((row) => row.status === "requested").length,
    granted: data?.companies.filter((row) => row.status === "granted").length,
    ended: data?.companies.filter((row) => row.status === "suspended" || row.status === "declined" || row.status === "revoked").length,
    partners: data?.partners.length,
  };
  const rows = data?.companies.filter((row) => (filter === "ended" ? ["suspended", "declined", "revoked"].includes(row.status) : row.status === filter)) ?? [];
  return (
    <>
      <PageHeader
        eyebrow="Operate"
        title="Developers"
        lead="Companies asking for the invite-only API, companies that have it, and integration partners. Each decision needs a reason the Owner will see. Keys and webhook secrets are never visible here or anywhere else."
      />
      <FilterTabs
        label="Show"
        value={filter}
        onChange={setFilter}
        className="mb-5"
        options={[
          { value: "requested", label: "Requests", count: counts.requested },
          { value: "granted", label: "With access", count: counts.granted },
          { value: "ended", label: "Suspended or ended", count: counts.ended },
          { value: "partners", label: "Partners", count: counts.partners },
        ]}
      />
      {data === undefined ? (
        <ListSkeleton />
      ) : filter === "partners" ? (
        <Partners partners={data.partners} />
      ) : rows.length === 0 ? (
        <EmptyState title="Nothing here" body={filter === "requested" ? "When an Owner asks for developer access, the request shows here and in Support." : "No companies in this list."} />
      ) : (
        <div className="grid gap-3">
          {rows.map((row) => (
            <CompanyCard key={row.companyId} row={row} open={open === row.companyId} onToggle={() => setOpen(open === row.companyId ? null : row.companyId)} />
          ))}
        </div>
      )}
    </>
  );
}

function CompanyCard({ row, open, onToggle }: { row: CompanyRow; open: boolean; onToggle: () => void }) {
  const status = STATUS[row.status] ?? { label: row.status, variant: "outline" as const, tone: "neutral" as Tone };
  const [deciding, setDeciding] = useState<Decision | null>(null);
  return (
    <QueueCard
      tone={status.tone}
      title={row.companyName}
      meta={`${row.plan ? `On ${planName(row.plan) ?? row.plan}` : "No paid plan"} · ${row.activeConnections} active connection${row.activeConnections === 1 ? "" : "s"} · ${row.requests7d} requests in 7 days${row.refused7d ? `, ${row.refused7d} refused` : ""}`}
      status={<Badge variant={status.variant}>{status.label}</Badge>}
    >
      <div className="grid gap-2 text-sm">
        {row.request ? (
          <div className="grid gap-1 rounded-lg bg-muted px-3 py-2">
            <p className="text-strong">“{row.request.useCase}”</p>
            <p className="text-xs text-muted-foreground">
              {row.request.by} · {formatWhen(row.request.at)} · built by {row.request.kind === "own" ? "their own developer" : row.request.kind === "partner" ? "a partner" : "both"}
              {row.request.partnerName ? ` (${row.request.partnerName})` : ""}
              {row.request.supportRequestId ? (
                <>
                  {" · "}
                  <Link href={`/staff/support/${row.request.supportRequestId}`} className="text-brand-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-500">
                    Support request {row.request.supportReference ?? ""}
                  </Link>
                </>
              ) : null}
            </p>
          </div>
        ) : null}
        {row.reason ? <p className="text-xs text-muted-foreground">Last reason given: {row.reason}</p> : null}
        <div className="flex flex-wrap gap-2">
          {(NEXT[row.status] ?? []).map((decision) => (
            <Button key={decision} size="sm" variant={decision === "granted" ? "primary" : DECISION[decision].danger ? "destructive-outline" : "outline"} onClick={() => setDeciding(decision)}>
              {DECISION[decision].label}
            </Button>
          ))}
          <Button size="sm" variant="ghost" onClick={onToggle} aria-expanded={open}>
            {open ? "Hide details" : "Details"}
          </Button>
        </div>
        {open ? <CompanyDetail companyId={row.companyId} /> : null}
      </div>
      {deciding ? <DecideDialog companyId={row.companyId} companyName={row.companyName} decision={deciding} onClose={() => setDeciding(null)} /> : null}
    </QueueCard>
  );
}

function DecideDialog({ companyId, companyName, decision, onClose }: { companyId: Id<"companies">; companyName: string; decision: Decision; onClose: () => void }) {
  const decide = useMutation(api.developerStaff.decide);
  const [reason, setReason] = useState("");
  const { busy, error, run } = useRun();
  const info = DECISION[decision];
  return (
    <Modal open onClose={onClose} title={`${info.label}: ${companyName}`} description={info.body}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await decide({ companyId, status: decision, reason });
            onClose();
          });
        }}
      >
        <Field label="Reason" hint="Recorded with your name and the time. The Owner sees it." required>
          <TextArea value={reason} onChange={(event) => setReason(event.target.value)} placeholder={info.placeholder} maxLength={500} autoFocus />
        </Field>
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant={info.danger ? "destructive" : "primary"} loading={busy} disabled={reason.trim().length < 3}>
            {info.label}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** A small dialog that asks for a reason, then does one thing. */
function ReasonDialog({ title, body, label, onSubmit, onClose }: { title: string; body: string; label: string; onSubmit: (reason: string) => Promise<unknown>; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const { busy, error, run } = useRun();
  return (
    <Modal open onClose={onClose} title={title} description={body}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await onSubmit(reason);
            onClose();
          });
        }}
      >
        <Field label="Reason" hint="Recorded with your name and the time." required>
          <TextArea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} autoFocus />
        </Field>
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="destructive" loading={busy} disabled={reason.trim().length < 3}>
            {label}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function CompanyDetail({ companyId }: { companyId: Id<"companies"> }) {
  const data = useQuery(api.developerStaff.company, { companyId });
  const revokeKey = useMutation(api.developerStaff.revokeKey);
  const revokeConnection = useMutation(api.developerStaff.revokeConnection);
  const [asking, setAsking] = useState<{ title: string; body: string; label: string; act: (reason: string) => Promise<unknown> } | null>(null);
  if (data === undefined) return <ListSkeleton rows={2} />;
  return (
    <div className="grid gap-4 rounded-xl border border-border p-3">
      <section aria-label="History" className="grid gap-1">
        <h3 className="text-xs font-semibold text-muted-foreground">History</h3>
        {data.history.length === 0 ? <p className="text-xs text-muted-foreground">Nothing recorded.</p> : null}
        <ol className="grid gap-1 text-xs">
          {data.history.map((entry, index) => (
            <li key={index} className="text-strong">
              {formatWhen(entry.at)} · <span className="font-medium">{STATUS[entry.status]?.label ?? entry.status}</span> by {entry.by}
              {entry.reason ? <span className="text-muted-foreground"> · {entry.reason}</span> : null}
            </li>
          ))}
        </ol>
      </section>
      {data.access ? <Limits companyId={companyId} current={data.access.effectiveLimits} custom={data.access.limits} /> : null}
      <section aria-label="Connections" className="grid gap-2">
        <h3 className="text-xs font-semibold text-muted-foreground">Connections and keys</h3>
        {data.connections.length === 0 ? <p className="text-xs text-muted-foreground">No connections.</p> : null}
        {data.connections.map((connection) => (
          <div key={connection.id} className="grid gap-1.5 rounded-lg bg-muted/60 px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-strong">
                {connection.name}
                {connection.partner ? <span className="font-normal text-muted-foreground"> · partner</span> : null}
              </span>
              <div className="flex items-center gap-2">
                <Badge variant={connection.status === "active" ? "success" : "outline"} size="sm">
                  {connection.status === "active" ? "Active" : "Revoked"}
                </Badge>
                {connection.status === "active" ? (
                  <Button size="xs" variant="destructive-outline" onClick={() => setAsking({ title: `Revoke ${connection.name}?`, body: "Its keys stop at once, its webhooks are turned off and waiting deliveries cancelled. The Owner sees that Selestial did it.", label: "Revoke connection", act: (reason) => revokeConnection({ connectionId: connection.id, reason }) })}>
                    Revoke
                  </Button>
                ) : null}
              </div>
            </div>
            <p className="text-muted-foreground">
              {connection.scopes.join(", ")} · authorized {formatWhen(connection.authorizedAt)} · last used {connection.lastUsedAt ? formatWhen(connection.lastUsedAt) : "never"}
            </p>
            <ul className="grid gap-1">
              {data.keys
                .filter((key) => key.connectionId === connection.id)
                .map((key) => (
                  <li key={key.id} className="flex flex-wrap items-center gap-2">
                    <code className="font-mono text-strong">{key.hint}</code>
                    <span className="text-muted-foreground">
                      {key.label} · {key.mode} · {key.state} · last used {key.lastUsedAt ? formatWhen(key.lastUsedAt) : "never"}
                    </span>
                    {key.state === "active" ? (
                      <Button size="xs" variant="ghost" onClick={() => setAsking({ title: `Revoke key ${key.hint}?`, body: "Use this when a key was exposed. It stops at once; the Owner sees that Selestial revoked it and can make a new one.", label: "Revoke key", act: (reason) => revokeKey({ apiKeyId: key.id, reason }) })}>
                        Revoke key
                      </Button>
                    ) : null}
                  </li>
                ))}
            </ul>
            {data.endpoints
              .filter((endpoint) => endpoint.connectionId === connection.id)
              .map((endpoint) => (
                <p key={endpoint.id} className="text-muted-foreground">
                  Webhook to {endpoint.host} ({endpoint.mode}) · {endpoint.status === "enabled" ? "on" : `off (${endpoint.disabledReason ?? "unknown"})`}
                  {endpoint.failedInRow ? ` · ${endpoint.failedInRow} failed in a row` : ""}
                </p>
              ))}
          </div>
        ))}
      </section>
      <section aria-label="Recent requests" className="grid gap-1">
        <h3 className="text-xs font-semibold text-muted-foreground">Recent requests</h3>
        {data.requests.length === 0 ? <p className="text-xs text-muted-foreground">None.</p> : null}
        <ul className="grid gap-0.5 text-xs">
          {data.requests.slice(0, 15).map((request) => (
            <li key={request.requestId} className="flex flex-wrap gap-x-2 text-muted-foreground">
              <span>{formatWhen(request.at)}</span>
              <span className="text-strong">{request.route}</span>
              <span>{request.status}</span>
              {request.code ? <code className="font-mono">{request.code}</code> : null}
              <code className="font-mono">{request.requestId}</code>
            </li>
          ))}
        </ul>
      </section>
      {asking ? <ReasonDialog title={asking.title} body={asking.body} label={asking.label} onSubmit={asking.act} onClose={() => setAsking(null)} /> : null}
    </div>
  );
}

const LIMIT_FIELDS = [
  { key: "requestsPerMinute", label: "Requests a minute, per key" },
  { key: "writesPerMinute", label: "Submissions a minute, per connection" },
  { key: "liveWritesPerDay", label: "Live submissions a day" },
  { key: "testWritesPerDay", label: "Test submissions a day" },
] as const;

type LimitKey = (typeof LIMIT_FIELDS)[number]["key"];

function Limits({ companyId, current, custom }: { companyId: Id<"companies">; current: Record<LimitKey, number>; custom: Partial<Record<LimitKey, number>> | null }) {
  const setLimits = useMutation(api.developerStaff.setLimits);
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<Record<LimitKey, string>>(() => Object.fromEntries(LIMIT_FIELDS.map((field) => [field.key, custom?.[field.key] !== undefined ? String(custom[field.key]) : ""])) as Record<LimitKey, string>);
  const [reason, setReason] = useState("");
  const { busy, error, run } = useRun();
  return (
    <section aria-label="Limits" className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-muted-foreground">Limits {custom && Object.keys(custom).length ? "(set for this company)" : "(defaults, proposed)"}</h3>
        <Button size="xs" variant="ghost" onClick={() => setEditing(!editing)} aria-expanded={editing}>
          {editing ? "Cancel" : "Change limits"}
        </Button>
      </div>
      <p className="text-xs text-strong">{LIMIT_FIELDS.map((field) => `${field.label}: ${current[field.key]}`).join(" · ")}</p>
      {editing ? (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const numbers = Object.fromEntries(LIMIT_FIELDS.filter((field) => values[field.key].trim()).map((field) => [field.key, Number(values[field.key])]));
              await setLimits({ companyId, ...numbers, reason });
              setEditing(false);
            });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {LIMIT_FIELDS.map((field) => (
              <Field key={field.key} label={field.label} hint={`Leave empty for the default (${current[field.key]} now).`}>
                <TextInput inputMode="numeric" value={values[field.key]} onChange={(event) => setValues({ ...values, [field.key]: event.target.value })} />
              </Field>
            ))}
          </div>
          <Field label="Reason" required>
            <TextInput value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} />
          </Field>
          <FormError message={error} />
          <div>
            <Button type="submit" size="sm" variant="primary" loading={busy} disabled={reason.trim().length < 3}>
              Save limits
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

function Partners({ partners }: { partners: Overview["partners"] }) {
  const create = useMutation(api.developerStaff.createPartner);
  const setStatus = useMutation(api.developerStaff.setPartnerStatus);
  const [name, setName] = useState("");
  const [website, setWebsite] = useState("");
  const [made, setMade] = useState<{ name: string; code: string } | null>(null);
  const [asking, setAsking] = useState<{ id: Id<"integrationPartners">; name: string; status: "active" | "suspended" } | null>(null);
  const { busy, error, run } = useRun();
  return (
    <div className="grid gap-5">
      <Panel title="Approve a partner">
        <form
          className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const result = await create({ name, ...(website.trim() ? { website } : {}) });
              setMade({ name, code: result.code });
              setName("");
              setWebsite("");
            });
          }}
        >
          <Field label="Partner's name" required>
            <TextInput value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
          </Field>
          <Field label="Website" hint="https:// address, optional.">
            <TextInput type="url" value={website} onChange={(event) => setWebsite(event.target.value)} maxLength={300} />
          </Field>
          <Button type="submit" variant="primary" loading={busy}>
            Approve partner
          </Button>
        </form>
        <FormError message={error} />
        {made ? (
          <p role="status" className="mt-3 text-sm text-strong">
            {made.name} is approved. Its code is <code className="rounded bg-muted px-1.5 py-0.5 font-mono">{made.code}</code>. Give it to the partner; each company&rsquo;s Owner enters it to connect them, for that company only.
          </p>
        ) : null}
      </Panel>
      {partners.length === 0 ? (
        <EmptyState title="No partners yet" body="Approved integration partners show here, with how many companies connected them." />
      ) : (
        <div className="grid gap-3">
          {partners.map((partner) => (
            <QueueCard
              key={partner.id}
              tone={partner.status === "active" ? "success" : "warning"}
              title={partner.name}
              meta={`${partner.code} · ${partner.companies} compan${partner.companies === 1 ? "y" : "ies"} connected · approved ${formatWhen(partner.createdAt)}${partner.website ? ` · ${partner.website}` : ""}`}
              status={<Badge variant={partner.status === "active" ? "success" : "warning"}>{partner.status === "active" ? "Active" : "Suspended"}</Badge>}
            >
              <div className="grid gap-2 text-sm">
                {partner.statusReason ? <p className="text-xs text-muted-foreground">Last reason: {partner.statusReason}</p> : null}
                <div>
                  <Button size="sm" variant={partner.status === "active" ? "destructive-outline" : "outline"} onClick={() => setAsking({ id: partner.id, name: partner.name, status: partner.status === "active" ? "suspended" : "active" })}>
                    {partner.status === "active" ? "Suspend partner" : "Reinstate partner"}
                  </Button>
                </div>
              </div>
            </QueueCard>
          ))}
        </div>
      )}
      {asking ? (
        <ReasonDialog
          title={asking.status === "suspended" ? `Suspend ${asking.name}?` : `Reinstate ${asking.name}?`}
          body={asking.status === "suspended" ? "Every company's connection to this partner stops at once: requests are refused and no webhooks go out. Each company's Owner sees it in their activity history. Connections are kept, so reinstating restores them." : "Every company that still has this partner connected can use it again."}
          label={asking.status === "suspended" ? "Suspend partner" : "Reinstate partner"}
          onSubmit={(reason) => setStatus({ partnerId: asking.id, status: asking.status, reason })}
          onClose={() => setAsking(null)}
        />
      ) : null}
    </div>
  );
}
