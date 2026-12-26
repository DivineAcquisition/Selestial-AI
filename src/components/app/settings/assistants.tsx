"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { IntegrationMark, logoFile } from "@/components/app/integration-mark";
import { Modal } from "@/components/app/modal";
import { CopyButton } from "@/components/app/recruiter-forms/share";
import { formatDay, formatWhen, LastUsed, SecretReveal, StatusDot } from "@/components/app/settings/developers/shared";
import { Guard } from "@/components/app/settings/guard";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { MessagesSquare, Plus, Trash } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/fields/confirm";
import { CheckboxRow, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type Overview = FunctionReturnType<typeof api.mcpAccess.overview>;
type Access = Overview["access"][number];
type Scope = Overview["choices"][number]["scope"];

const DAYS = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
] as const;

const TOKEN_NOTES = [
  "Treat it like a password. Anyone who has it can see what this access allows, as you.",
  "Never put it in an email, a chat, a document or a web address. If it gets out, revoke it here at once.",
] as const;

/** What an assistant asked for, in words. A name not listed here is a request that was refused before any question. */
const ASKED: Record<string, string> = {
  objective_progress: "Asked how your objectives are going",
  service_capacity: "Asked about open cleaner time",
  draft_objective: "Asked to save a draft objective",
  connect: "Tried to connect",
};

/** Why nothing can connect right now, and what to do about it. */
const BLOCKED: Record<Exclude<Overview["blocked"], null>, { title: string; body: string }> = {
  off: { title: "Not available yet", body: "Selestial isn't offering assistants at the moment. There's nothing you need to do." },
  not_open: { title: "Not open for your company yet", body: "Selestial is opening this to invited companies first. Contact support if you'd like to be one of them." },
  stopped: { title: "You stopped assistant access", body: "Every assistant is refused until you turn it back on. Access that's still in date will work again." },
  plan_not_included: { title: "Part of the Operate plan", body: "Assistants come with Operate and above. Change plan in Plan & usage to connect one." },
  managers: { title: "Ask the Owner", body: "Only the Owner can connect an assistant at the moment. They can let Managers connect their own here." },
  plan: { title: "Needs an active plan", body: "Assistants are refused while your company has no active Selestial plan or a payment is overdue. Check Plan & usage." },
  company_unavailable: { title: "Your company's account isn't available", body: "Assistants are refused until it is. Contact support if you didn't expect this." },
};

/**
 * Settings › Assistants (docs/mcp/00-architecture.md): connect an outside assistant by signing in, or give one an access
 * token (shown once), see what each may do and has asked for, and take it away. The Owner sees everyone's, and decides
 * whether Managers may connect theirs; a Manager sees their own. "Connected" is never claimed:
 * the screen says when an assistant last got an answer, or that none has.
 */
function AssistantsInner() {
  const { companyId, role, timezone } = useCompany();
  const data = useQuery(api.mcpAccess.overview, canManage(role) ? { companyId } : "skip");
  const setStopped = useMutation(api.mcpAccess.setStopped);
  const setManagers = useMutation(api.mcpAccess.setManagers);
  const confirm = useConfirm();
  const resume = useRun();
  const [creating, setCreating] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  if (!canManage(role)) return <p className="rounded-2xl border border-dashed border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">Only Owners and Managers can connect an assistant.</p>;
  if (data === undefined) return <Skeleton className="h-72 rounded-2xl" />;
  const owner = role === "owner";
  // "waiting": the person chose what it may see but hasn't been seen to finish approving it.
  const active = data.access.filter((row) => row.state === "active" || row.state === "waiting");
  const ended = data.access.filter((row) => row.state === "revoked" || row.state === "expired");
  const offered = data.blocked === null || data.access.length > 0;
  return (
    <div className="grid gap-5">
      {data.blocked ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-5 py-4">
          <div className="min-w-0">
            <p className="font-semibold text-strong">{data.blocked === "stopped" && !owner ? "The Owner stopped assistant access" : BLOCKED[data.blocked].title}</p>
            <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">{data.blocked === "stopped" && !owner ? "Every assistant is refused until the Owner turns it back on." : BLOCKED[data.blocked].body}</p>
          </div>
          {data.blocked === "stopped" && owner ? (
            <Button size="sm" variant="primary" loading={resume.busy} onClick={() => void resume.run(() => setStopped({ companyId, stopped: false }))}>
              Turn back on
            </Button>
          ) : null}
          <FormError message={resume.error} />
        </div>
      ) : null}

      <Panel title="How it works">
        <ul className="grid gap-2 text-sm text-foreground">
          <li>
            <span className="font-medium text-strong">It can ask and prepare.</span> An assistant can answer questions from your live records and save a draft for you to review.
          </li>
          <li>
            <span className="font-medium text-strong">It can&rsquo;t act.</span> It can&rsquo;t send a message, charge anyone, book or move a visit, start an objective, approve anything or change a setting. You do that in Selestial.
          </li>
          <li>
            <span className="font-medium text-strong">Where your information goes.</span> What you ask for is sent to the assistant you connect and handled under that provider&rsquo;s terms.
          </li>
        </ul>
      </Panel>

      {offered ? (
        <Panel
          title="Assistants with access"
          action={
            data.blocked === null ? (
              <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
                <Plus aria-hidden className="size-4" /> {data.signIn ? "Create an access token" : "Give an assistant access"}
              </Button>
            ) : null
          }
        >
          {active.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">
              <MessagesSquare aria-hidden className="mx-auto mb-2 size-6 text-brand-600" />
              No assistant has access.
            </div>
          ) : (
            <ul className="grid gap-3">
              {active.map((row) => (
                <AccessCard key={row.id} row={row} timezone={timezone} idleDays={data.idleDays} />
              ))}
            </ul>
          )}
          {ended.length ? (
            <details className="mt-4 text-sm">
              <summary className="cursor-pointer rounded font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">Revoked and expired ({ended.length})</summary>
              <ul className="mt-2 divide-y divide-border rounded-xl border border-border">
                {ended.map((row) => (
                  <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-muted-foreground">
                    <span className="font-medium text-strong">{row.name}</span>
                    <span>{row.state === "revoked" && row.revokedAt ? `Revoked ${formatDay(row.revokedAt, timezone)}` : row.expiresAt ? `Expired ${formatDay(row.expiresAt, timezone)}` : row.lastUsedAt ? "Ended after not being used" : "Never finished connecting"}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </Panel>
      ) : null}

      {data.blocked === null && data.signIn ? <SignInSteps address={data.address} /> : null}
      {data.blocked === null ? <ConnectSteps address={data.address} signIn={data.signIn} /> : null}

      {data.access.length ? (
        <Panel title="Recent activity">
          {data.activity.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing yet. What an assistant asks for shows up here.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {data.activity.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 first:pt-0 last:pb-0">
                  <span className="min-w-0">
                    <span className="text-strong">{ASKED[row.operation] ?? "Asked for something"}</span>
                    <span className="text-muted-foreground"> · {row.name}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <StatusDot tone={row.allowed ? "good" : "attention"}>{row.allowed ? "Allowed" : `Refused${row.why ? `: ${row.why}` : ""}`}</StatusDot>
                    <span className="text-muted-foreground">{formatWhen(row.at, timezone)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-muted-foreground">Kept for {data.logDays} days. Selestial records what was asked for and whether it was allowed, never the question&rsquo;s wording or the answer.</p>
        </Panel>
      ) : null}

      {owner && (data.blocked === null || data.blocked === "stopped") ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-5 py-4">
          <div className="min-w-0">
            <p className="font-medium text-strong">Managers: {data.managersAllowed ? "may connect their own" : "not allowed"}</p>
            <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">Each Manager&rsquo;s assistant sees only what that Manager can, never the dollar amounts on your objectives. You see and can revoke every one here.</p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void confirm.ask(
                data.managersAllowed
                  ? { title: "Stop Managers connecting assistants?", body: "Their assistants are refused from their next question. Yours keep working.", confirmLabel: "Stop Managers", cancelLabel: "Keep it on", tone: "danger", action: () => setManagers({ companyId, allowed: false }) }
                  : { title: "Let Managers connect assistants?", body: "Each Manager can connect their own assistant, with their own access. What they ask for is sent to the assistant they connect.", confirmLabel: "Let Managers", cancelLabel: "Not now", action: () => setManagers({ companyId, allowed: true }) },
              )
            }
          >
            {data.managersAllowed ? "Stop Managers" : "Let Managers"}
          </Button>
        </div>
      ) : null}

      {owner && data.blocked === null && active.length ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-5 py-4">
          <div className="min-w-0">
            <p className="font-medium text-strong">Stop all assistant access</p>
            <p className="mt-0.5 text-sm text-muted-foreground">Every assistant is refused at once until you turn it back on. Nothing is revoked.</p>
          </div>
          <Button
            size="sm"
            variant="destructive-outline"
            onClick={() =>
              void confirm.ask({
                title: "Stop all assistant access?",
                body: "Every assistant is refused from its next question. You can turn it back on here.",
                confirmLabel: "Stop access",
                cancelLabel: "Keep it on",
                tone: "danger",
                action: () => setStopped({ companyId, stopped: true }),
              })
            }
          >
            Stop access
          </Button>
        </div>
      ) : null}

      <Modal open={creating} onClose={() => setCreating(false)} title="Give an assistant access" description="It acts as you, and only with what you choose here.">
        <CreateForm choices={data.choices} onClose={() => setCreating(false)} onCreated={setToken} />
      </Modal>
      <SecretReveal open={token !== null} onClose={() => setToken(null)} title="Your access token" what="access token" value={token} notes={TOKEN_NOTES} />
      {confirm.element}
    </div>
  );
}

function AccessCard({ row, timezone, idleDays }: { row: Access; timezone: string; idleDays: number }) {
  const { companyId } = useCompany();
  const revoke = useMutation(api.mcpAccess.revokeToken);
  const disconnect = useMutation(api.mcpAccess.disconnect);
  const confirm = useConfirm();
  const now = useNow();
  const soon = row.expiresAt !== null && now > 0 && row.expiresAt - now < 3 * 86_400_000;
  const signedIn = row.kind === "connection";
  return (
    <li className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-[1fr_auto] sm:items-start">
      <div className="grid min-w-0 gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Only what signed in as itself has a logo: a token's name is whatever the person typed. */}
          {signedIn && logoFile(row.name) ? <IntegrationMark id={row.name} size="md" /> : null}
          <h3 className="font-semibold text-strong">{row.name}</h3>
          <Badge variant="outline" size="sm">
            {row.scopes.some(({ scope }) => scope === "objectives:draft") ? "Can save drafts" : "Read-only"}
          </Badge>
        </div>
        <ul className="grid gap-0.5 text-sm text-strong">
          {row.scopes.map(({ scope, words }) => (
            <li key={scope}>{words}</li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <span className="text-muted-foreground">Acts as {row.yours ? "you" : row.person}</span>
          <span className="text-muted-foreground">{signedIn ? "Connected by signing in" : "Access token"}</span>
          <LastUsed at={row.lastUsedAt} timezone={timezone} />
          {row.expiresAt !== null ? <StatusDot tone={soon ? "attention" : "info"}>Expires {formatDay(row.expiresAt, timezone)}</StatusDot> : row.state === "waiting" ? <StatusDot tone="attention">Waiting for you to finish approving it</StatusDot> : <StatusDot tone="info">Ends after {idleDays} days unused</StatusDot>}
        </div>
      </div>
      <div className="flex sm:justify-end">
        <Button
          size="sm"
          variant="destructive-outline"
          aria-label={`Revoke ${row.name}`}
          onClick={() =>
            void confirm.ask({
              title: `Revoke “${row.name}”?`,
              body: "It's refused from its next question, for good. To let it back in, connect it again.",
              confirmLabel: "Revoke access",
              cancelLabel: "Keep it",
              tone: "danger",
              action: () => (signedIn ? disconnect({ companyId, connectionId: row.id as Id<"mcpConnections"> }) : revoke({ companyId, tokenId: row.id as Id<"mcpTokens"> })),
            })
          }
        >
          <Trash aria-hidden className="size-4" /> Revoke
        </Button>
      </div>
      {confirm.element}
    </li>
  );
}

function CreateForm({ choices, onClose, onCreated }: { choices: Overview["choices"]; onClose: () => void; onCreated: (token: string) => void }) {
  const { companyId } = useCompany();
  const create = useMutation(api.mcpAccess.createToken);
  const [name, setName] = useState("");
  const [days, setDays] = useState("30");
  // Read-only to begin with: saving drafts is its own choice.
  const [scopes, setScopes] = useState<Scope[]>(choices.filter((row) => !row.writes).map((row) => row.scope));
  const { busy, error, run } = useRun();
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const made = await create({ companyId, name, scopes, days: Number(days) });
          onClose();
          onCreated(made.token);
        });
      }}
    >
      <Field label="Name" hint="Where it's used, for example “Claude Code on my laptop”." required>
        <TextInput value={name} onChange={(event) => setName(event.target.value)} maxLength={60} />
      </Field>
      <fieldset className="grid gap-2">
        <legend className="pb-1.5 text-sm font-medium text-strong">What it may do</legend>
        {choices.map((row) => (
          <CheckboxRow key={row.scope} density="compact" checked={scopes.includes(row.scope)} onCheckedChange={(on) => setScopes(on ? [...scopes, row.scope] : scopes.filter((scope) => scope !== row.scope))} title={row.words} />
        ))}
      </fieldset>
      <Field label="Stops working after">
        <Select value={days} onValueChange={(next) => setDays(next ?? "30")} options={DAYS} />
      </Field>
      <p className="text-xs text-muted-foreground">What you ask for is sent to the assistant you connect and handled under that provider&rsquo;s terms.</p>
      <FormError message={error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy} disabled={scopes.length === 0}>
          Create access token
        </Button>
      </div>
    </form>
  );
}

/** Connecting by signing in: the assistant opens Selestial's own approval page (src/components/auth/connect-assistant.tsx). */
function SignInSteps({ address }: { address: string }) {
  return (
    <Panel title="Connect Claude">
      <ol className="grid list-decimal gap-3 pl-5 text-sm">
        <li>
          In Claude, open Settings, then Connectors, and add a custom connector with this address:
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="rounded bg-muted px-2 py-1 font-mono text-xs break-all text-strong">{address}</code>
            <CopyButton value={address} label="Copy address" />
          </div>
        </li>
        <li>Press Connect. Claude opens Selestial, where you sign in, choose the company and what Claude may see, and approve it.</li>
        <li>Back in Claude, ask something, like &ldquo;How are my Selestial objectives going?&rdquo;</li>
      </ol>
    </Panel>
  );
}

/** Only an assistant that was really tried is named (docs/mcp/ledger.md). */
function ConnectSteps({ address, signIn }: { address: string; signIn: boolean }) {
  const command = `claude mcp add --transport http selestial ${address} --header "Authorization: Bearer YOUR_TOKEN"`;
  return (
    <Panel title={signIn ? "Or connect Claude Code with an access token" : "Connect Claude Code"}>
      <ol className="grid list-decimal gap-3 pl-5 text-sm">
        <li>{signIn ? "Create an access token above" : "Give an assistant access above"}, and copy the token when it&rsquo;s shown.</li>
        <li>
          In a terminal, run this with your token in place of <code className="font-mono text-xs text-strong">YOUR_TOKEN</code>:
          <pre tabIndex={0} aria-label="Command to connect Claude Code" className="mt-2 overflow-x-auto rounded-lg border border-border bg-muted/60 px-3 py-2 font-mono text-xs text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
            {command}
          </pre>
          <div className="mt-2">
            <CopyButton value={command} label="Copy command" />
          </div>
        </li>
        <li>Ask it something, like “How are my Selestial objectives going?”</li>
      </ol>
      <div className="mt-4 grid gap-2 border-t border-border pt-4 text-sm">
        <p className="text-muted-foreground">
          Selestial&rsquo;s address for assistants: <code className="font-mono text-xs break-all text-strong">{address}</code>
        </p>
        <div>
          <CopyButton value={address} label="Copy address" />
        </div>
        {signIn ? null : <p className="text-muted-foreground">Claude&rsquo;s website and phone apps can&rsquo;t connect yet. They need to sign in to Selestial, and that isn&rsquo;t switched on.</p>}
      </div>
    </Panel>
  );
}

export function AssistantsSettings() {
  return (
    <Guard>
      <AssistantsInner />
    </Guard>
  );
}
