"use client";

/**
 * Internal Administration › Demo Access (docs/environments/03-access.md), for Founders, on the demo and the sandbox:
 * invite someone in a role, send or resend their sign-in invitation, see when they were last active, suspend,
 * restore, revoke, reset their demo workspace, and read the audit history. No shared passwords: each person signs in
 * with their own invited address. The backend checks every change again; nobody can change their own access.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { changeInternalAccess, sendInternalInvitation } from "@/app/(product)/app/internal-access-actions";
import { messageOf } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { InternalRole } from "../../../../convex/lib/presenter/roles";

type Said = { ok: boolean; words: string } | null;

function when(at: number | null): string {
  if (!at) return "never";
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 2) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return new Date(at).toLocaleDateString();
}

const STATUS_STYLE: Record<string, string> = {
  invited: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100",
  active: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100",
  suspended: "bg-amber-100 text-amber-950 dark:bg-amber-900/40 dark:text-amber-100",
};

export function AccessPanel({ canResetOthers, canAudit }: { canResetOthers: boolean; canAudit: boolean }) {
  const list = useQuery(api.internalAccess.list, {});
  const invite = useMutation(api.internalAccess.invite);
  const setRole = useMutation(api.internalAccess.setRole);
  const resetWorkspace = useMutation(api.presenter.resetWorkspaceOf);
  const [view, setView] = useState<"people" | "history">("people");
  const [said, setSaid] = useState<Said>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState<{ email: string; name: string; role: InternalRole }>({ email: "", name: "", role: "editor" });
  const [confirm, setConfirm] = useState<string | null>(null);

  const act = async (key: string, work: () => Promise<{ ok: boolean; words: string } | string>) => {
    setBusy(key);
    setSaid(null);
    try {
      const result = await work();
      setSaid(typeof result === "string" ? { ok: true, words: result } : result);
    } catch (error) {
      setSaid({ ok: false, words: messageOf(error) });
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  if (list === undefined) return <p className="text-muted-foreground">Loading…</p>;
  const here = list.kind === "demo" ? "demo" : "sandbox";
  const roles = list.roles.filter((row) => row.allowedHere);

  return (
    <div className="space-y-3 text-xs">
      <div className="flex gap-1">
        {(["people", "history"] as const)
          .filter((key) => key === "people" || canAudit)
          .map((key) => (
            <button key={key} type="button" onClick={() => setView(key)} aria-pressed={view === key} className={cn("rounded-md px-2 py-0.5 font-medium capitalize text-muted-foreground", view === key && "bg-muted text-strong")}>
              {key === "people" ? "People" : "Audit history"}
            </button>
          ))}
      </div>

      {view === "history" ? (
        <History />
      ) : (
        <>
          <form
            className="space-y-1.5 rounded-lg border border-border p-2"
            onSubmit={(event) => {
              event.preventDefault();
              void act("invite", async () => {
                await invite({ email: form.email, role: form.role, ...(form.name.trim() ? { name: form.name } : {}) });
                setForm({ email: "", name: "", role: form.role });
                return `Added ${form.email.trim().toLowerCase()}. Press Send invitation to email them a sign-in link.`;
              });
            }}
          >
            <p className="font-semibold text-strong">Invite someone to the {here}</p>
            <input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="Their work email" className="w-full rounded border border-border bg-card px-2 py-1" />
            <div className="flex gap-1.5">
              <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Name (optional)" className="min-w-0 flex-1 rounded border border-border bg-card px-2 py-1" />
              <select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value as InternalRole })} className="rounded border border-border bg-card px-1.5 py-1">
                {roles.map((row) => (
                  <option key={row.role} value={row.role}>
                    {row.name}
                  </option>
                ))}
              </select>
            </div>
            <p className="text-2xs text-muted-foreground">{roles.find((row) => row.role === form.role)?.summary}</p>
            <Button size="xs" variant="primary" type="submit" loading={busy === "invite"}>
              Add
            </Button>
            <p className="text-2xs text-muted-foreground">Adding records their access only. The invitation email is sent when you press Send invitation, through this {here}’s own sign-in service. No password is ever shared.</p>
          </form>

          {said ? <p className={cn("rounded-md px-2 py-1.5", said.ok ? "bg-muted text-strong" : "bg-destructive/10 text-destructive")}>{said.words}</p> : null}

          <ul className="space-y-1.5">
            {list.bootstrap.map((row) => (
              <li key={row.email} className="rounded-lg border border-border p-2">
                <p className="flex items-center gap-2">
                  <span className="font-medium text-strong">{row.email}</span>
                  <span className="ml-auto rounded bg-brand-50 px-1.5 py-0.5 text-2xs text-brand-700 dark:bg-brand-900/40 dark:text-brand-100">Founder</span>
                </p>
                <p className="text-2xs text-muted-foreground">From the backend’s {row.source} setting. Change it in the Convex dashboard, not here.</p>
              </li>
            ))}
            {list.people.map((row) => {
              const key = (name: string) => `${name}:${row.id}`;
              return (
                <li key={row.id} className="rounded-lg border border-border p-2">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 truncate font-medium text-strong">{row.name ? `${row.name} · ` : ""}{row.email}</span>
                    <span className={cn("ml-auto shrink-0 rounded px-1.5 py-0.5 text-2xs font-medium capitalize", STATUS_STYLE[row.status])}>{row.status}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground">
                    <label className="inline-flex items-center gap-1">
                      Role
                      <select value={row.role} disabled={busy !== null} onChange={(event) => void act(key("role"), async () => (await setRole({ accessId: row.id, role: event.target.value as InternalRole }), "Role changed."))} className="rounded border border-border bg-card px-1 py-0.5">
                        {list.roles.map((role) => (
                          <option key={role.role} value={role.role} disabled={!role.allowedHere}>
                            {role.name}
                            {role.allowedHere ? "" : ` (not on the ${here})`}
                          </option>
                        ))}
                      </select>
                    </label>
                    <span>Last active {when(row.lastActiveAt)}</span>
                    <span>Invited {new Date(row.invitedAt).toLocaleDateString()} by {row.invitedBy}</span>
                    {row.invitation ? <span>Invitation sent {when(row.invitation.sentAt)}{row.invitation.sends > 1 ? ` (${row.invitation.sends}×)` : ""}</span> : row.status === "invited" ? <span>Invitation not sent yet</span> : null}
                    {row.workspace ? <span>Workspace {row.workspace.status}, built {when(row.workspace.builtAt)}</span> : null}
                    {!row.allowedHere ? <span className="text-destructive">Their role has no access on the {here}.</span> : null}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {row.status === "invited" ? (
                      <Button size="xs" variant="outline" loading={busy === key("send")} onClick={() => void act(key("send"), () => sendInternalInvitation(row.id))}>
                        {row.invitation ? "Resend invitation" : "Send invitation"}
                      </Button>
                    ) : null}
                    {row.status === "suspended" ? (
                      <Button size="xs" variant="outline" loading={busy === key("restore")} onClick={() => void act(key("restore"), () => changeInternalAccess(row.id, "restored"))}>
                        Restore
                      </Button>
                    ) : (
                      <Button size="xs" variant="ghost" loading={busy === key("suspend")} onClick={() => void act(key("suspend"), () => changeInternalAccess(row.id, "suspended"))}>
                        Suspend
                      </Button>
                    )}
                    {canResetOthers && list.kind === "demo" && row.workspace ? (
                      confirm === key("reset") ? (
                        <Button size="xs" variant="destructive" loading={busy === key("reset")} onClick={() => void act(key("reset"), async () => (await resetWorkspace({ accessId: row.id as Id<"internalAccess"> }), `${row.email}'s demo workspace was closed; they get a fresh one on their next visit.`))}>
                          Confirm reset
                        </Button>
                      ) : (
                        <Button size="xs" variant="ghost" onClick={() => setConfirm(key("reset"))}>
                          Reset workspace
                        </Button>
                      )
                    ) : null}
                    {confirm === key("revoke") ? (
                      <Button size="xs" variant="destructive" loading={busy === key("revoke")} onClick={() => void act(key("revoke"), () => changeInternalAccess(row.id, "revoked"))}>
                        Confirm revoke
                      </Button>
                    ) : (
                      <Button size="xs" variant="ghost" onClick={() => setConfirm(key("revoke"))}>
                        Revoke
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {list.people.length === 0 ? <p className="text-muted-foreground">Nobody invited yet.</p> : null}
        </>
      )}
    </div>
  );
}

const ACTION_WORDS: Record<string, string> = {
  invited: "invited",
  invitation_sent: "sent an invitation to",
  invitation_resent: "resent an invitation to",
  first_sign_in: "first signed in:",
  role_changed: "changed the role of",
  suspended: "suspended",
  restored: "restored",
  revoked: "revoked",
};

function History() {
  const rows = useQuery(api.internalAccess.history, { limit: 150 });
  if (rows === undefined) return <p className="text-muted-foreground">Loading…</p>;
  if (rows.length === 0) return <p className="text-muted-foreground">Nothing recorded yet.</p>;
  return (
    <ul className="space-y-1">
      {rows.map((row) => (
        <li key={row.id} className="rounded border border-border px-2 py-1">
          <span className="text-muted-foreground">{new Date(row.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>{" "}
          <span className="text-strong">{row.actor}</span> {ACTION_WORDS[row.action] ?? row.action.replace(/_/g, " ")} {row.target ? <span className="text-strong">{row.target}</span> : null}
          {row.detail ? <span className="text-muted-foreground"> · {row.detail}</span> : null}
        </li>
      ))}
    </ul>
  );
}
