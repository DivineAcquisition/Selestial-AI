"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { OwnerOnly } from "@/components/app/settings/billing";
import { Guard } from "@/components/app/settings/guard";
import { Panel } from "@/components/app/shell";
import { KeyIcon, Plus, RefreshCw, Trash } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/fields/confirm";
import { CheckboxRow, RadioGroup, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { DeveloperTabs, DocsLink, formatDay, formatWhen, KEY_NOTES, LastUsed, ModeBadge, NotYetGranted, SecretReveal, StatusDot } from "./shared";

type Overview = FunctionReturnType<typeof api.developer.overview>;
type KeyRow = FunctionReturnType<typeof api.developer.keys>[number];

const EXPIRY = [
  { value: "none", label: "No expiry" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "180", label: "180 days" },
  { value: "365", label: "1 year" },
] as const;

const MODES = [
  { value: "live", label: "Live", description: "Real inquiries and applications that your AI team works on." },
  { value: "test", label: "Test", description: "Checked exactly like live requests, then kept only as labelled test records. Nothing reaches your team, no agent works on it, and no one is contacted." },
] as const;

/**
 * Settings › Developer access › API keys. A key belongs to one connection and can have no more than that
 * connection's permissions. Its whole value is shown once, when it is made; after that only its hint is.
 */
function KeysInner() {
  const { companyId, role, timezone } = useCompany();
  const overview = useQuery(api.developer.overview, role === "owner" ? { companyId } : "skip");
  const keys = useQuery(api.developer.keys, role === "owner" ? { companyId } : "skip");
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<{ title: string; value: string } | null>(null);
  if (role !== "owner") return <OwnerOnly what="Developer access" />;
  if (overview === undefined || keys === undefined) return <Skeleton className="h-72 rounded-2xl" />;
  const granted = overview.access?.status === "granted";
  if (!granted && keys.length === 0) return <NotYetGranted />;
  const active = keys.filter((key) => key.state === "active");
  const ended = keys.filter((key) => key.state !== "active");
  const connections = overview.connections.filter((row) => row.status === "active");
  return (
    <div className="grid gap-5">
      <Panel
        title="API keys"
        action={
          granted ? (
            <Button size="sm" variant="primary" onClick={() => setCreating(true)} disabled={connections.length === 0}>
              <Plus aria-hidden className="size-4" /> Create a key
            </Button>
          ) : null
        }
      >
        <div className="mb-4 grid gap-1 text-sm text-muted-foreground">
          <p>
            A key lets one connection call the API for your company. It works only for this company, only with the permissions you give it, and is sent in the <code className="font-mono text-xs text-strong">Authorization</code> header from a server, never from a web page. <DocsLink anchor="authentication">How keys work</DocsLink>
          </p>
          {granted && connections.length === 0 ? <p className="text-strong">Add a connection on the Overview first; keys belong to a connection.</p> : null}
        </div>
        {active.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">
            <KeyIcon aria-hidden className="mx-auto mb-2 size-6 text-brand-600" />
            No active keys.
          </div>
        ) : (
          <ul className="grid gap-3">
            {active.map((key) => (
              <KeyCard key={key.id} row={key} timezone={timezone} onSecret={setSecret} />
            ))}
          </ul>
        )}
        {ended.length ? (
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer rounded font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">Revoked and expired keys ({ended.length})</summary>
            <ul className="mt-2 divide-y divide-border rounded-xl border border-border">
              {ended.map((key) => (
                <li key={key.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-muted-foreground">
                  <span className="font-medium text-strong">{key.label}</span>
                  <code className="font-mono text-xs">{key.hint}</code>
                  <span>{key.connectionName}</span>
                  <span>{key.state === "revoked" ? `Revoked ${key.revokedAt ? formatDay(key.revokedAt, timezone) : ""}` : `Expired ${key.expiresAt ? formatDay(key.expiresAt, timezone) : ""}`}</span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </Panel>
      <CreateKey open={creating} onClose={() => setCreating(false)} connections={connections} onCreated={(value) => setSecret({ title: "Your new API key", value })} />
      <SecretReveal open={secret !== null} onClose={() => setSecret(null)} title={secret?.title ?? ""} what="API key" value={secret?.value ?? null} notes={KEY_NOTES} />
    </div>
  );
}

function KeyCard({ row, timezone, onSecret }: { row: KeyRow; timezone: string; onSecret: (secret: { title: string; value: string }) => void }) {
  const { companyId } = useCompany();
  const rotate = useMutation(api.developer.rotateKey);
  const revoke = useMutation(api.developer.revokeKey);
  const confirm = useConfirm();
  const narrowed = row.scopes.filter((scope) => !row.effectiveScopes.includes(scope));
  const now = useNow();
  const expiringSoon = row.expiresAt !== null && now > 0 && row.expiresAt - now < 3 * 86_400_000;
  return (
    <li className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-[1fr_auto] sm:items-start">
      <div className="grid min-w-0 gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold text-strong">{row.label}</h3>
          <ModeBadge mode={row.mode} />
          {row.replacedBy ? <Badge variant="warning" size="sm">Being replaced</Badge> : null}
        </div>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-strong">{row.hint}</code>
          <span>{row.connectionName}</span>
          <span>
            Made {formatDay(row.createdAt, timezone)}
            {row.createdBy ? ` by ${row.createdBy}` : ""}
          </span>
        </p>
        <p className="text-sm">
          <span className="text-muted-foreground">Can: </span>
          <span className="text-strong">{row.effectiveScopes.length ? row.effectiveScopes.join(", ") : "nothing at the moment"}</span>
          {narrowed.length ? <span className="text-xs text-muted-foreground"> · {narrowed.join(", ")} not allowed by its connection or plan now</span> : null}
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <LastUsed at={row.lastUsedAt} timezone={timezone} />
          {row.expiresAt ? <StatusDot tone={expiringSoon ? "attention" : "info"}>{row.replacedBy ? "Stops working" : "Expires"} {formatWhen(row.expiresAt, timezone)}</StatusDot> : <span className="text-muted-foreground">No expiry</span>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 sm:justify-end">
        {!row.replacedBy ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void confirm.ask({
                title: `Rotate “${row.label}”?`,
                body: "You get a new key with the same permissions. The current key keeps working for 24 hours so you can switch without a gap, then stops.",
                details: [
                  { label: "Key", value: row.hint },
                  { label: "Connection", value: row.connectionName },
                ],
                confirmLabel: "Make the new key",
                cancelLabel: "Keep this key",
                action: async () => {
                  const made = await rotate({ companyId, apiKeyId: row.id });
                  onSecret({ title: "Your replacement API key", value: made.key });
                },
              })
            }
          >
            <RefreshCw aria-hidden className="size-4" /> Rotate
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="destructive-outline"
          onClick={() =>
            void confirm.ask({
              title: `Revoke “${row.label}”?`,
              body: "It stops working at once. Anything still using it gets an error until it has a new key.",
              details: [
                { label: "Key", value: row.hint },
                { label: "Connection", value: row.connectionName },
              ],
              confirmLabel: "Revoke key",
              cancelLabel: "Keep it",
              tone: "danger",
              action: () => revoke({ companyId, apiKeyId: row.id }),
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

function CreateKey({ open, onClose, connections, onCreated }: { open: boolean; onClose: () => void; connections: Overview["connections"]; onCreated: (key: string) => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Create an API key" description="You'll see the whole key once, right after it's made.">
      <CreateKeyForm onClose={onClose} connections={connections} onCreated={onCreated} />
    </Modal>
  );
}

function CreateKeyForm({ onClose, connections, onCreated }: { onClose: () => void; connections: Overview["connections"]; onCreated: (key: string) => void }) {
  const { companyId } = useCompany();
  const create = useMutation(api.developer.createKey);
  const [connectionId, setConnectionId] = useState<string>(connections[0]?.id ?? "");
  const connection = connections.find((row) => row.id === connectionId);
  const [mode, setMode] = useState<"live" | "test">("test");
  const [label, setLabel] = useState("");
  const [expiry, setExpiry] = useState<string>("365");
  const [picked, setPicked] = useState<string[] | null>(null);
  const scopes = picked ?? connection?.scopes ?? [];
  const { busy, error, run } = useRun();
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!connection) return;
        void run(async () => {
          const made = await create({ companyId, connectionId: connection.id as Id<"integrationConnections">, mode, label, scopes, ...(expiry !== "none" ? { expiresInDays: Number(expiry) } : {}) });
          onClose();
          onCreated(made.key);
        });
      }}
    >
      <Field label="Connection" required>
        <Select
          value={connectionId}
          onValueChange={(next) => {
            setConnectionId(next ?? "");
            setPicked(null);
          }}
          options={connections.map((row) => ({ value: row.id as string, label: row.name, meta: row.kind === "partner" ? "Integration partner" : "Your own integration" }))}
        />
      </Field>
      <Field label="Label" hint="Where it's used, for example “Website server” or “Staging”." required>
        <TextInput value={label} onChange={(event) => setLabel(event.target.value)} maxLength={60} />
      </Field>
      <div className="grid gap-1.5 text-sm">
        <p id="key-mode" className="font-medium text-strong">
          Kind of key
        </p>
        <RadioGroup aria-labelledby="key-mode" value={mode} onValueChange={(next) => setMode(next)} options={MODES} />
      </div>
      {connection ? (
        <fieldset className="grid gap-2">
          <legend className="pb-1.5 text-sm font-medium text-strong">Permissions</legend>
          <p className="-mt-1 text-xs text-muted-foreground">A key can have only what its connection has. Give it the least it needs.</p>
          {connection.scopeWords.map((row) => (
            <CheckboxRow key={row.scope} density="compact" checked={scopes.includes(row.scope)} onCheckedChange={(on) => setPicked(on ? [...scopes, row.scope] : scopes.filter((scope) => scope !== row.scope))} title={row.words} description={row.scope} />
          ))}
        </fieldset>
      ) : null}
      <Field label="Expires">
        <Select value={expiry} onValueChange={(next) => setExpiry(next ?? "365")} options={EXPIRY} />
      </Field>
      <FormError message={error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy} disabled={!connection}>
          Create key
        </Button>
      </div>
    </form>
  );
}

export function DeveloperKeys() {
  return (
    <>
      <DeveloperTabs active="keys" />
      <Guard>
        <KeysInner />
      </Guard>
    </>
  );
}
