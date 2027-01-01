"use client";

/**
 * Settings › Email & texting › Business email: the company's own email identity on Selestial
 * (convex/managedEmail.ts, docs/email/06-managed-email.md). Who email comes from, how it looks, where replies go,
 * sending preferences, usage and delivery health, and the company's own domain.
 *
 * Every state is read from real records. Turning business email on sends nothing; the test goes only to the
 * Owner's own sign-in address.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { canManage, useCompany } from "@/components/app/company";
import { Field, TextArea, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { AlertTriangle, CheckCircle2, Copy, Globe, Mail, ShieldCheck } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { copiedLabel, useCopy } from "@/lib/app/clipboard";

type Overview = (typeof api.managedEmail.overview)["_returnType"];
type Team = "hiring" | "team";

const STATE: Record<Overview["state"], { label: string; tone: "success" | "warning" | "info" | "error" | "outline" }> = {
  ready: { label: "Ready", tone: "success" },
  waiting: { label: "Not ready yet", tone: "warning" },
  paused: { label: "Paused", tone: "error" },
  off: { label: "Off", tone: "outline" },
};
/** The requests the server counts toward its limit of two (convex/emailDomains.ts OPEN). */
const OPEN_DOMAIN: readonly string[] = ["requested", "creating", "pending", "verified", "needs_attention"];
const DOMAIN_STATE: Record<string, { label: string; tone: "success" | "warning" | "info" | "error" | "outline" }> = {
  requested: { label: "Requested", tone: "info" },
  creating: { label: "Approved, preparing records", tone: "info" },
  pending: { label: "Add DNS records", tone: "warning" },
  verified: { label: "Verified", tone: "success" },
  needs_attention: { label: "Needs attention", tone: "error" },
  failed: { label: "Couldn't be added", tone: "error" },
  declined: { label: "Declined", tone: "outline" },
  removed: { label: "Removed", tone: "outline" },
};
const TEAM_WORDS: Record<Team, string> = { hiring: "Hiring email (Recruiter)", team: "Everything else (Sales, Care, Dispatch, Retention, Marketing)" };

export function clientKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function Said({ error, said }: { error: string | null; said: string | null }) {
  return (
    <div aria-live="polite">
      {error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error}
        </p>
      ) : said ? (
        <p className="text-sm text-success-foreground">{said}</p>
      ) : null}
    </div>
  );
}

function Section({ title, children, id }: { title: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className="grid gap-3 border-t border-border pt-5 first:border-t-0 first:pt-0">
      <h3 className="text-sm font-semibold text-strong">{title}</h3>
      {children}
    </section>
  );
}

function CopyButton({ value }: { value: string }) {
  const { state, copy } = useCopy(1500);
  return (
    <Button
      size="xs"
      variant="ghost"
      aria-label={`Copy ${value}`}
      onClick={() => void copy(value)}
    >
      <Copy aria-hidden />
      {copiedLabel(state, "Copy")}
    </Button>
  );
}

// ── Identity ────────────────────────────────────────────────────────────────────────────────────

function Identity({ view }: { view: Overview }) {
  const rows = (["hiring", "team"] as const).map((team) => ({ team, identity: view[team] }));
  return (
    <Section title="Sending identity" id="email-identity">
      <ul className="grid gap-2">
        {rows.map(({ team, identity }) => (
          <li key={team} className="grid gap-1 rounded-xl border border-border bg-muted/30 px-4 py-3">
            <span className="text-xs text-muted-foreground">{TEAM_WORDS[team]}</span>
            {identity ? (
              <span className="flex flex-wrap items-center gap-2 text-sm text-strong">
                <span className="font-medium">{identity.fromName}</span>
                <span className="text-muted-foreground">&lt;{identity.address}&gt;</span>
                {identity.source === "custom" ? <Badge variant="info">Your domain</Badge> : null}
              </span>
            ) : (
              <span className="text-sm text-muted-foreground">Not set up yet.</span>
            )}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">These addresses belong to your company and are never given to anyone else. A conversation always stays on the address it started from.</p>
      {view.gmail.some((row) => row.status === "connected") ? (
        <p className="text-xs text-muted-foreground">
          Gmail is connected ({view.gmail.map((row) => row.address).join(", ")}). Email for the purposes you connected it for goes from Gmail instead; conversations already on your Selestial address stay there.
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Prefer to send from your own Gmail?{" "}
          <Link href="/app/settings/integrations" className="font-medium text-strong underline-offset-2 hover:underline">
            Connect Gmail instead
          </Link>
          .
        </p>
      )}
    </Section>
  );
}

// ── Branding, signature and preview ─────────────────────────────────────────────────────────────

function Preview() {
  const { companyId, role } = useCompany();
  const owner = role === "owner";
  const [kind, setKind] = useState<"service" | "marketing">("service");
  const [team, setTeam] = useState<Team>("hiring");
  const [size, setSize] = useState<"desktop" | "mobile">("desktop");
  const view = useQuery(api.managedEmail.preview, { companyId, team: kind === "marketing" ? "team" : team, kind });
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">Sample</Badge>
        <div role="group" aria-label="Kind of email" className="flex gap-1">
          {(["service", "marketing"] as const).map((value) => (
            <Button key={value} size="xs" variant={kind === value ? "secondary" : "ghost"} aria-pressed={kind === value} onClick={() => setKind(value)}>
              {value === "service" ? "Service email" : "Marketing email"}
            </Button>
          ))}
        </div>
        {kind === "service" ? (
          <div role="group" aria-label="Which email" className="flex gap-1">
            {(["hiring", "team"] as const).map((value) => (
              <Button key={value} size="xs" variant={team === value ? "secondary" : "ghost"} aria-pressed={team === value} onClick={() => setTeam(value)}>
                {value === "hiring" ? "To an applicant" : "To a customer"}
              </Button>
            ))}
          </div>
        ) : null}
        <div role="group" aria-label="Screen size" className="flex gap-1">
          {(["desktop", "mobile"] as const).map((value) => (
            <Button key={value} size="xs" variant={size === value ? "secondary" : "ghost"} aria-pressed={size === value} onClick={() => setSize(value)}>
              {value === "desktop" ? "Desktop" : "Phone"}
            </Button>
          ))}
        </div>
      </div>
      {view === undefined ? (
        <Skeleton className="h-72" />
      ) : (
        <div className="grid gap-2 rounded-xl border border-border bg-surface-canvas p-3">
          <dl className="grid gap-0.5 text-xs">
            <div className="flex gap-2">
              <dt className="w-16 shrink-0 text-muted-foreground">From</dt>
              <dd className="min-w-0 break-all text-strong">{view.from}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-16 shrink-0 text-muted-foreground">Reply to</dt>
              <dd className="min-w-0 text-strong">{view.replyTo}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-16 shrink-0 text-muted-foreground">Subject</dt>
              <dd className="min-w-0 text-strong">{view.subject}</dd>
            </div>
          </dl>
          {/* The email's own HTML, isolated: no scripts, no same-origin access. */}
          <iframe title="Sample email" sandbox="" srcDoc={view.html} className={cn("h-[420px] rounded-lg border border-border bg-white", size === "mobile" ? "mx-auto w-[375px] max-w-full" : "w-full")} />
          <p className="text-xs text-muted-foreground">
            A sample with made-up names. Real emails use the words your agents or your team write. {kind === "marketing" ? "Marketing email goes only to people who agreed to it, and always has your mailing address and a way to stop." : "Selestial adds the footer; nobody can edit it out."}
          </p>
          {view.missing.length ? (
            <ul className="grid gap-1.5 text-xs" aria-label="Missing details">
              {view.missing.map((row) => (
                <li key={row.key} className={row.required ? "text-warning-foreground" : "text-muted-foreground"}>
                  {row.words}{" "}
                  {owner ? (
                    <Link href={row.href} className="font-medium text-strong underline underline-offset-2">
                      Open booking rules
                    </Link>
                  ) : (
                    "Your company's Owner can add it."
                  )}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </div>
  );
}

function Branding({ view, owner }: { view: Overview; owner: boolean }) {
  const { companyId } = useCompany();
  const update = useMutation(api.managedEmail.update);
  const { busy, error, run } = useRun();
  const [said, setSaid] = useState<string | null>(null);
  const [hiring, setHiring] = useState(view.labels.hiring);
  const [team, setTeam] = useState(view.labels.team);
  const [signature, setSignature] = useState(view.signature ?? "");
  return (
    <Section title="Branding and signature">
      <p className="text-sm text-muted-foreground">
        Emails show your company name and logo from your public profile. The part after the dot says which team is writing.{" "}
        <Link href="/app/settings/email-branding" className="font-medium text-strong underline-offset-2 hover:underline">
          Change the logo, colors and layout
        </Link>
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Hiring team name" hint="For example: Hiring Team">
          <TextInput value={hiring} onChange={(event) => setHiring(event.target.value)} disabled={!owner} maxLength={30} />
        </Field>
        <Field label="Everyone else" hint="For example: Team, or Customer Care">
          <TextInput value={team} onChange={(event) => setTeam(event.target.value)} disabled={!owner} maxLength={30} />
        </Field>
      </div>
      <Field label="Signature" hint="Plain text, added at the end of every email from your Selestial address. Up to 400 characters.">
        <TextArea value={signature} onChange={(event) => setSignature(event.target.value)} disabled={!owner} rows={3} maxLength={400} />
      </Field>
      {owner ? (
        <Button size="sm" className="w-fit" loading={busy} onClick={() => void run(async () => {
            await update({ companyId, labels: { hiring, team }, signature });
            setSaid("Saved. New emails use these.");
          })}>
          Save branding
        </Button>
      ) : null}
      <Said error={error} said={said} />
      <Preview />
    </Section>
  );
}

// ── Replies ─────────────────────────────────────────────────────────────────────────────────────

function Replies({ view, owner }: { view: Overview; owner: boolean }) {
  const { companyId } = useCompany();
  const update = useMutation(api.managedEmail.update);
  const { busy, error, run } = useRun();
  const [said, setSaid] = useState<string | null>(null);
  const [mode, setMode] = useState<"selestial" | "business">(view.replies);
  const [address, setAddress] = useState(view.replyTo ?? "");
  return (
    <Section title="Replies and inbox">
      <fieldset className="grid gap-2" disabled={!owner}>
        <legend className="sr-only">Where replies go</legend>
        <label className="flex items-start gap-3 rounded-xl border border-border px-4 py-3 has-[:checked]:border-[#6838ef]/50 has-[:checked]:bg-brand-soft/50">
          <input type="radio" name="replies" className="mt-1 accent-[#6838ef]" checked={mode === "selestial"} onChange={() => setMode("selestial")} />
          <span className="grid gap-0.5">
            <span className="text-sm font-medium text-strong">Into Selestial (recommended)</span>
            <span className="text-xs text-muted-foreground">Replies come back to your Inbox, on the conversation they belong to, so your agents can follow up and you can take over any time.</span>
          </span>
        </label>
        <label className="flex items-start gap-3 rounded-xl border border-border px-4 py-3 has-[:checked]:border-[#6838ef]/50 has-[:checked]:bg-brand-soft/50">
          <input type="radio" name="replies" className="mt-1 accent-[#6838ef]" checked={mode === "business"} onChange={() => setMode("business")} />
          <span className="grid gap-0.5">
            <span className="text-sm font-medium text-strong">To my own business address</span>
            <span className="text-xs text-muted-foreground">Replies go to your own inbox. Selestial won&apos;t see them, so agents can&apos;t follow up on them.</span>
          </span>
        </label>
      </fieldset>
      {mode === "business" ? (
        <Field label="Reply address">
          <TextInput type="email" value={address} onChange={(event) => setAddress(event.target.value)} disabled={!owner} placeholder="office@yourcompany.com" />
        </Field>
      ) : null}
      {!view.receivingReady && mode === "selestial" ? <p className="text-xs text-warning-foreground">Receiving isn&apos;t set up on this deployment yet, so replies can&apos;t come back into Selestial.</p> : null}
      {owner && (mode !== view.replies || (mode === "business" && address !== (view.replyTo ?? ""))) ? (
        <Button size="sm" className="w-fit" loading={busy} onClick={() => void run(async () => {
            await update({ companyId, replies: mode, ...(mode === "business" ? { businessReplyTo: address } : {}) });
            setSaid("Saved. New emails use this.");
          })}>
          Save
        </Button>
      ) : null}
      <Said error={error} said={said} />
    </Section>
  );
}

// ── Preferences, usage and health ───────────────────────────────────────────────────────────────

function Preferences({ view, owner }: { view: Overview; owner: boolean }) {
  const { companyId } = useCompany();
  const update = useMutation(api.managedEmail.update);
  const { busy, error, run } = useRun();
  const [said, setSaid] = useState<string | null>(null);
  const [limit, setLimit] = useState(String(view.dailyLimit));
  const chosen = (team: Team) => (view.senders?.[team].kind === "custom" ? (view.senders[team].senderId ?? "") : "managed");
  return (
    <Section title="Sending preferences">
      {view.customSenders.length ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {(["hiring", "team"] as const).map((team) => (
            <Field key={team} label={team === "hiring" ? "Hiring email goes from" : "Other email goes from"} hint="New conversations only. Conversations under way keep their address.">
              <select
                className="block min-h-10 w-full rounded-lg border border-border bg-card px-3 text-sm text-strong"
                value={chosen(team)}
                disabled={!owner || busy}
                onChange={(event) => {
                  const value = event.target.value;
                  void run(async () => {
                    await update({ companyId, sender: value === "managed" ? { team, kind: "managed" } : { team, kind: "custom", senderId: value as Id<"emailSenders"> } });
                    setSaid("Saved.");
                  });
                }}
              >
                <option value="managed">Your Selestial address</option>
                {view.customSenders.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.address}
                  </option>
                ))}
              </select>
            </Field>
          ))}
        </div>
      ) : null}
      {view.customSenders.length ? (
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-1 accent-[#6838ef]" checked={view.fallbackToManaged} disabled={!owner || busy} onChange={(event) => void run(async () => update({ companyId, fallbackToManaged: event.target.checked }))} />
          <span className="grid gap-0.5">
            <span className="text-strong">If my domain stops working, start new conversations from my Selestial address</span>
            <span className="text-xs text-muted-foreground">Conversations that started on your domain always wait for it; they never switch address.</span>
          </span>
        </label>
      ) : null}
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Daily email limit" hint="You can lower it. Selestial support can raise it." className="w-44">
          <TextInput type="number" inputMode="numeric" min={10} value={limit} onChange={(event) => setLimit(event.target.value)} disabled={!owner} />
        </Field>
        {owner && Number(limit) !== view.dailyLimit ? (
          <Button size="sm" loading={busy} onClick={() => void run(async () => {
              await update({ companyId, dailyLimit: Number(limit) });
              setSaid("Saved.");
            })}>
            Save limit
          </Button>
        ) : null}
      </div>
      <Said error={error} said={said} />
      <p className="text-xs text-muted-foreground">
        Sending hours and time zone follow your company&apos;s quiet hours, on each recipient&apos;s own clock where it&apos;s known.{" "}
        <Link href="/app/settings/compliance" className="font-medium text-strong underline-offset-2 hover:underline">
          Quiet hours
        </Link>
        {" · "}
        <Link href="/app/settings/agents" className="font-medium text-strong underline-offset-2 hover:underline">
          What each agent may do
        </Link>
      </p>
    </Section>
  );
}

function Health({ view }: { view: Overview }) {
  const h = view.health;
  const rows = [
    { label: "Sent today", value: `${view.sentToday} of ${view.dailyLimit}` },
    { label: "Sent (last 30 days)", value: String(h.sent) },
    { label: "Delivered", value: String(h.delivered) },
    { label: "Bounced", value: h.sent ? `${h.bounced} (${(h.bounceRate * 100).toFixed(1)}%)` : "0" },
    { label: "Marked as spam", value: String(h.complained) },
  ];
  const verdict = { good: "Delivering well.", watch: "More bounces than usual. Check the addresses on your records.", paused: "Paused to protect delivery.", quiet: "Not enough email yet to judge delivery." }[h.verdict];
  return (
    <Section title="Usage and delivery health">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {rows.map((row) => (
          <div key={row.label} className="flex items-baseline justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2">
            <dt className="text-xs text-muted-foreground">{row.label}</dt>
            <dd className="text-sm font-semibold tabular-nums text-strong">{row.value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        {verdict} Each email to someone outside your company is charged from your messaging funds, like a text; your own test, emails you receive, and email sent from Gmail are free.{" "}
        {view.isOwner ? (
          <Link href="/app/settings/billing?tab=messaging" className="font-medium text-strong underline-offset-2 hover:underline">
            Messaging charges
          </Link>
        ) : null}
      </p>
    </Section>
  );
}

// ── Your business domain ────────────────────────────────────────────────────────────────────────

function Domains({ view, owner }: { view: Overview; owner: boolean }) {
  const { companyId } = useCompany();
  const request = useMutation(api.emailDomains.request);
  const check = useMutation(api.emailDomains.check);
  const remove = useMutation(api.emailDomains.remove);
  const { busy, error, run } = useRun();
  const [said, setSaid] = useState<string | null>(null);
  const [domain, setDomain] = useState("");
  const [local, setLocal] = useState("hiring");
  const [team, setTeam] = useState<Team>("hiring");
  const [authority, setAuthority] = useState(false);
  const open = view.domains.filter((row) => row.status !== "removed");
  // The server allows two open requests; declined or failed ones don't count, so they never block a new one.
  const active = open.filter((row) => OPEN_DOMAIN.includes(row.status));
  return (
    <Section title="Your business domain" id="email-domain">
      <p className="text-sm text-muted-foreground">Send from an address on your own domain, like hiring@yourcompany.com. Selestial reviews each request, then gives you the exact DNS records to add. Your Selestial address keeps working. Once the domain is verified, choose it under Sending preferences to send from it.</p>
      {open.length ? (
        <ul className="grid gap-3">
          {open.map((row) => (
            <li key={row.id} className="grid gap-2 rounded-xl border border-border px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-medium text-strong">
                  <Globe className="size-4 text-muted-foreground" aria-hidden />
                  {row.domain}
                </span>
                <Badge variant={DOMAIN_STATE[row.status]?.tone ?? "outline"}>{DOMAIN_STATE[row.status]?.label ?? row.status}</Badge>
              </div>
              {row.status === "requested" ? <p className="text-xs text-muted-foreground">Waiting for Selestial to review it. Nothing changes until then.</p> : null}
              {row.declineReason ? <p className="text-xs text-muted-foreground">{row.declineReason}</p> : null}
              {row.problem ? <p className="text-xs text-warning-foreground">{row.problem}</p> : null}
              {row.records.length && row.status !== "verified" ? (
                <div className="grid gap-1">
                  <p className="text-xs text-muted-foreground">Add these records at your DNS provider exactly as shown, then check:</p>
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full min-w-[36rem] text-left text-xs">
                      <thead className="bg-muted/50 text-muted-foreground">
                        <tr>
                          <th className="px-2 py-1.5 font-medium">Type</th>
                          <th className="px-2 py-1.5 font-medium">Name</th>
                          <th className="px-2 py-1.5 font-medium">Value</th>
                          <th className="px-2 py-1.5 font-medium">Priority</th>
                          <th className="px-2 py-1.5 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {row.records.map((record, index) => (
                          <tr key={index}>
                            <td className="px-2 py-1.5 whitespace-nowrap">{record.type}</td>
                            <td className="px-2 py-1.5 font-mono">
                              {record.name} <CopyButton value={record.name} />
                            </td>
                            <td className="max-w-[16rem] px-2 py-1.5 font-mono break-all">
                              {record.value} <CopyButton value={record.value} />
                            </td>
                            <td className="px-2 py-1.5 whitespace-nowrap">{record.priority ?? ""}</td>
                            <td className="px-2 py-1.5 whitespace-nowrap">{record.status === "verified" ? "Found" : "Not found yet"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
              {owner ? (
                <div className="flex flex-wrap gap-2">
                  {row.status === "pending" || row.status === "needs_attention" || row.status === "verified" ? (
                    <Button size="xs" variant="secondary" loading={busy} onClick={() => void run(async () => {
                        await check({ companyId, domainId: row.id });
                        setSaid("Checking with the email service. This can take a few minutes after you add the records.");
                      })}>
                      Check now
                    </Button>
                  ) : null}
                  {row.status === "declined" ? null : (
                    <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(async () => {
                        await remove({ companyId, domainId: row.id });
                        setSaid(`${row.domain} removed.`);
                      })}>
                      Remove
                    </Button>
                  )}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {owner && active.length < 2 ? (
        <form
          className="grid gap-3 rounded-xl border border-dashed border-border p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await request({ companyId, domain, localPart: local, team, authorityConfirmed: authority });
              setSaid("Requested. Selestial will review it and email you the next step.");
              setDomain("");
              setAuthority(false);
            });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
            <Field label="Address">
              <TextInput value={local} onChange={(event) => setLocal(event.target.value)} placeholder="hiring" />
            </Field>
            <Field label="Domain">
              <TextInput value={domain} onChange={(event) => setDomain(event.target.value)} placeholder="yourcompany.com" />
            </Field>
            <Field label="Used for">
              <select className="block min-h-10 w-full rounded-lg border border-field bg-card px-3 text-sm text-strong" value={team} onChange={(event) => setTeam(event.target.value as Team)}>
                <option value="hiring">Hiring</option>
                <option value="team">Everything else</option>
              </select>
            </Field>
          </div>
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" className="mt-1 accent-[#6838ef]" checked={authority} onChange={(event) => setAuthority(event.target.checked)} />
            <span className="text-strong">I control this domain&apos;s DNS, or have permission to change it.</span>
          </label>
          <Button size="sm" type="submit" className="w-fit" loading={busy} disabled={!domain || !local || !authority}>
            Request this domain
          </Button>
        </form>
      ) : null}
      <Said error={error} said={said} />
    </Section>
  );
}

// ── The three ways to send ──────────────────────────────────────────────────────────────────────

/** Selestial email, your own domain, or Gmail: each with its real state, so the Owner sees what's set up at a glance. */
function Options({ view }: { view: Overview }) {
  const verified = view.domains.filter((row) => row.status === "verified").map((row) => row.domain);
  const waiting = view.domains.some((row) => ["requested", "creating", "pending", "needs_attention"].includes(row.status));
  const gmail = view.gmail.filter((row) => row.status === "connected");
  const options = [
    {
      key: "selestial",
      title: "Use Selestial email",
      body: "Start sending business email without connecting an inbox.",
      state: view.state === "ready" ? "Ready" : view.state === "off" ? "Not set up" : view.state === "paused" ? "Paused" : "Not ready yet",
      tone: view.state === "ready" ? ("success" as const) : view.state === "paused" ? ("error" as const) : ("outline" as const),
      href: "#email-identity",
    },
    {
      key: "domain",
      title: "Use your business domain",
      body: "Send from your own domain after a guided verification.",
      state: verified.length ? `Verified: ${verified.join(", ")}` : waiting ? "In progress" : "Not set up",
      tone: verified.length ? ("success" as const) : waiting ? ("info" as const) : ("outline" as const),
      href: "#email-domain",
    },
    {
      key: "gmail",
      title: "Connect Gmail",
      body: "Connect your existing inbox so agents can work with conversations already in it.",
      state: gmail.length ? `Connected: ${gmail.map((row) => row.address).join(", ")}` : "Not connected",
      tone: gmail.length ? ("success" as const) : ("outline" as const),
      href: "/app/settings/integrations",
    },
  ];
  return (
    <div className="grid gap-2">
      <ul className="grid gap-2 sm:grid-cols-3">
        {options.map((option) => (
          <li key={option.key}>
            <Link href={option.href} className="grid h-full gap-1 rounded-xl border border-border bg-card px-3 py-2.5 text-left transition-colors hover:border-[#6838ef]/50 focus-visible:outline-2 focus-visible:outline-[#6838ef]">
              <span className="flex items-center gap-2 text-sm font-medium text-strong">
                {option.key === "gmail" ? <IntegrationMark id="gmail" size="xs" /> : null}
                {option.title}
              </span>
              <span className="text-xs text-muted-foreground">{option.body}</span>
              <Badge size="sm" variant={option.tone} className="mt-1 w-fit max-w-full justify-start" title={option.state}>
                <span className="truncate">{option.state}</span>
              </Badge>
            </Link>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">Using Selestial email doesn&apos;t give Selestial access to an existing Gmail inbox. You can use more than one; each kind of email has one sender, and a conversation stays on the address it started from.</p>
    </div>
  );
}

// ── The panel ───────────────────────────────────────────────────────────────────────────────────

export function BusinessEmail() {
  const { companyId, role } = useCompany();
  const owner = role === "owner";
  const manages = owner || role === "manager";
  const view = useQuery(api.managedEmail.overview, manages ? { companyId } : "skip");
  const enable = useMutation(api.managedEmail.enable);
  const sendTest = useMutation(api.managedEmail.sendTest);
  const { busy, error, run } = useRun();
  const [said, setSaid] = useState<string | null>(null);

  if (!manages)
    return (
      <Section title="Business email" id="business-email">
        <p className="text-sm text-muted-foreground">The Owner and Managers set up the email address your company sends from.</p>
      </Section>
    );
  if (view === undefined) return <Skeleton className="h-64" />;
  const state = STATE[view.state];

  return (
    <div id="email">
      <Panel title="Business email" action={<Badge variant={state.tone}>{state.label}</Badge>}>
        <div className="grid gap-5">
          <div className="flex items-start gap-3">
            <Mail className="mt-0.5 size-5 shrink-0 text-[#6838ef] dark:text-brand-300" aria-hidden />
            <div className="grid gap-1">
              {view.state === "ready" && view.hiring ? (
                <p className="text-sm text-strong">
                  Your agents email applicants as <span className="font-medium">{view.hiring.fromName}</span>, and replies come back to your Inbox. No Gmail needed.
                </p>
              ) : view.state === "off" ? (
                <p className="text-sm text-strong">Give your agents a professional business address on Selestial, so they can email applicants and customers without connecting Gmail.</p>
              ) : (
                <p className="flex items-start gap-1.5 text-sm text-strong">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
                  {view.why}
                </p>
              )}
              {view.restriction?.kind === "health_paused" ? <p className="text-xs text-muted-foreground">Emails your agents prepare are kept and go once Selestial support resumes it.</p> : null}
            </div>
          </div>

          <Options view={view} />

          {view.state === "off" ? (
            owner ? (
              <div className="grid gap-2">
                <Button size="sm" className="w-fit" loading={busy} onClick={() => void run(async () => {
                    await enable({ companyId });
                    setSaid("Business email is on. Nothing was sent.");
                  })}>
                  Set up business email
                </Button>
                {/* Said here too: what stopped it was only ever shown on the part of the page that opens once it worked. */}
                <Said error={error} said={null} />
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Your company&apos;s Owner sets this up.</p>
            )
          ) : (
            <>
              <Identity view={view} />
              {owner && view.state === "ready" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="secondary" loading={busy} onClick={() => void run(async () => {
                      const sent = await sendTest({ companyId, clientKey: clientKey() });
                      setSaid(sent.problem ? sent.problem : `Test sent to ${sent.to}. Reply to it, and your reply will show up in your Inbox.`);
                    })}>
                    Send a test to myself
                  </Button>
                  {view.test?.replyAt ? (
                    <span className="flex items-center gap-1 text-xs text-success-foreground">
                      <CheckCircle2 className="size-4" aria-hidden /> Your reply came back: replies are working.
                    </span>
                  ) : view.test?.sentAt ? (
                    <span className="text-xs text-muted-foreground">Test sent. Waiting for your reply.</span>
                  ) : null}
                </div>
              ) : null}
              <Said error={error} said={said} />
              <Branding view={view} owner={owner} />
              <Replies view={view} owner={owner} />
              <Preferences view={view} owner={owner} />
              <Health view={view} />
              <Domains view={view} owner={owner} />
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
                Prospecting outreach never goes from these addresses: Prospector only writes from a mailbox you connect yourself.
              </p>
            </>
          )}
        </div>
      </Panel>
    </div>
  );
}

// ── The onboarding card ─────────────────────────────────────────────────────────────────────────

const CARD_DISMISSED = "selestial:hiring-email-card";
const noSubscription = () => () => undefined;

/**
 * "Your hiring email is ready": shown on Recruiter's overview only when business email really works for hiring
 * (api.managedEmail.card returns null otherwise), and never once Gmail sends hiring mail or the Owner set it
 * aside. Opening it sends nothing; the test goes only to the Owner's own sign-in address.
 */
export function HiringEmailCard() {
  const { companyId, role } = useCompany();
  // The preview is for managers and Owners; office staff don't set up email.
  const card = useQuery(api.managedEmail.card, canManage(role) ? { companyId } : "skip");
  const sendTest = useMutation(api.managedEmail.sendTest);
  const { busy, error, run } = useRun();
  const [said, setSaid] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [hidden, setHidden] = useState(false);
  // Read from this browser; the server render treats it as hidden so the card never flashes.
  const dismissed = useSyncExternalStore(
    noSubscription,
    () => window.localStorage.getItem(`${CARD_DISMISSED}:${companyId}`) === "1",
    () => true,
  ) || hidden;

  if (!card || card.gmailSends || dismissed || card.testReplied) return null;
  return (
    <section aria-labelledby="hiring-email-ready" className="grid gap-3 rounded-2xl border border-[#6838ef]/30 bg-[#eee8ff]/60 p-4 dark:bg-[#5126c7]/10">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#6838ef] text-white">
          <Mail className="size-4" aria-hidden />
        </span>
        <div className="grid min-w-0 flex-1 gap-1">
          <h2 id="hiring-email-ready" className="text-sm font-semibold text-strong">
            Your hiring email is ready
          </h2>
          <p className="text-sm text-strong">
            Recruiter emails applicants as <span className="font-medium">{card.fromName}</span>
            <span className="break-all text-muted-foreground"> &lt;{card.address}&gt;</span>. Replies come back to your Inbox, no Gmail needed.
          </p>
          {card.tested ? <p className="text-xs text-muted-foreground">Test sent. Reply to it from your own email to see the reply arrive in your Inbox.</p> : null}
        </div>
        <Button size="xs" variant="ghost" aria-label="Hide this" onClick={() => {
            window.localStorage.setItem(`${CARD_DISMISSED}:${companyId}`, "1");
            setHidden(true);
          }}>
          Hide
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" aria-expanded={previewing} onClick={() => setPreviewing((open) => !open)}>
          {previewing ? "Hide preview" : "Preview"}
        </Button>
        {card.isOwner ? (
          <Button size="sm" variant="primary" loading={busy} onClick={() => void run(async () => {
              const sent = await sendTest({ companyId, clientKey: clientKey() });
              setSaid(sent.problem ? sent.problem : `Test sent to ${sent.to}.`);
            })}>
            Send a test to myself
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" render={<Link href="/app/settings/messaging#email" />}>
          Customize
        </Button>
        {card.isOwner ? (
          <Button size="sm" variant="ghost" render={<Link href="/app/settings/integrations" />}>
            <IntegrationMark id="gmail" size="xs" /> Connect Gmail instead
          </Button>
        ) : null}
      </div>
      <Said error={error} said={said} />
      {previewing ? <Preview /> : null}
    </section>
  );
}
