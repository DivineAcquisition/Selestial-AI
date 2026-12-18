# Access: roles, invitations and the audit history

Internal Administration › **Access** is in Content Studio on the demo and in the Sandbox panel on the sandbox, for
Founders only. Each person signs in with their own invited email address. There are no shared passwords.

## Roles

| Role | Demo | Sandbox | What they can do |
| --- | --- | --- | --- |
| Founder | ✓ | ✓ | Everything: access, other people's workspaces, audit history, health, live-AI caps |
| Developer | — | ✓ | Unreleased work, diagnostics, Health, live AI inside the caps and its emergency pause |
| Video editor | ✓ | — | Their own fictional company, scenes, Recording mode, Companies, Reply as |
| Sales presenter | ✓ | — | Their own fictional company, approved scenes, Reply as |

Roles and capabilities are in `convex/lib/presenter/roles.ts`; every function checks the capability it needs.
A role that the environment does not allow is refused even if the row exists.

## Inviting someone

1. **Access › Invite someone**: their work email, optional name, role › **Add**. This records their access only.
2. **Send invitation**. The site's server asks the backend (as you) for the invitation, then has this environment's
   own Clerk application email them a sign-up link. **Resend invitation** sends it again.
3. When they first sign in, their status turns **active** and **Last active** starts updating.

Nothing is sent without your click. Inviting real people is your decision; the build never does it on its own.

## Changing access

- **Role**: from the row's menu. Takes effect on their next request.
- **Suspend / Restore**: pauses access and keeps their workspace.
- **Revoke**: ends access. An invitation they never accepted is withdrawn too.
- **Reset workspace** (demo): closes their fictional company; they get a fresh one on their next visit.
- Nobody can change their own access; ask another Founder.
- Bootstrap Founders come from the backend's settings (`DEMO_PRESENTERS`, `SANDBOX_FOUNDERS`); change them in the
  Convex dashboard.

## Audit history

**Access › Audit history** lists every invitation, send, first sign-in, role change, suspension, restore, revoke,
workspace reset and live-AI change, newest first, with who did it.
