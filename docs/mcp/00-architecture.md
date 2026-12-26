# Outside assistants (MCP)

An Owner can let an assistant they already use ask Selestial questions and prepare work.
**The assistant can ask and prepare. Selestial decides and acts.**

What is built, what isn't and what was checked is in the [ledger](ledger.md).

## The path of one call

```
Claude, Claude Code (a bearer token on every request: a sign-in, or an access token from Settings)
   │
   ▼
/api/mcp on the workspace host   src/app/api/mcp/route.ts, src/lib/mcp/server.ts
   │  404 unless MCP_SERVER=on (Vercel); 401, 403 or 429 before any protocol work
   │  a sign-in token is verified here (src/lib/mcp/sign-in.ts): signature, date, and issued for exactly this address
   ▼  server-only call (PUBLIC_FORM_SECRET)
convex/mcpAccess.ts → lib/mcp/access.ts authorize()
   token or connection → company → person → role → scope → area → limit, on every call
   ▼
the functions the app itself uses (objectives, booking capacity)
```

## What is checked, every time

Nothing is remembered between calls (`convex/lib/mcp/access.ts`).

| Check | Refused as |
|---|---|
| Access token known by its hash, not revoked, not expired, issued for this address | 401 |
| Or: the person's latest connection for that assistant, not disconnected, approved within the hour, used in the last 90 days | 401 |
| Company not suspended or being deleted | 403 |
| On Operate or above (a trial or an Enterprise contract counts), not locked or stopped as unpaid | 403 |
| Selestial staff haven't closed assistants for the company (`companies.assistants.open` isn't false) | 403 |
| The Owner hasn't stopped assistants (`companies.assistants.stoppedAt`) | 403 |
| The person is still an active Owner, or a Manager while the Owner lets Managers connect (`assistants.managers`) | 403 |
| The token has the operation's scope, and the person works in its area | 403 |
| Within the limits (`MCP_LIMITS`): 60 a minute per token, 120 per company, 50 drafts a day | 429 with `Retry-After` |

## Tools

| Tool | Scope | Does |
|---|---|---|
| `objective_progress` | `objectives:read` | Where each objective stands. Amounts for the Owner only (D18, `docs/objectives/ledger.md`) |
| `service_capacity` | `capacity:read` | Open and booked cleaner minutes by day |
| `draft_objective` | `objectives:draft` | Saves a draft and returns its review link. Starts nothing; a retry returns the first draft |

No tool sends, charges, books, publishes, starts or approves anything.

## Access

Settings › Assistants is for Owners and Managers, never in a support session. Giving access needs a recent sign-in, and
always acts as the person who gives it. Read-only to begin with; saving drafts is a separate choice. A Manager sees their
own; the Owner sees and can revoke everyone's.

**An access token** (Claude Code) lasts 7, 30 or 90 days, is shown once, and only its hash is kept.

**Signing in** (Claude and Claude Code), while `MCP_SIGN_IN=on`:

1. The 401 names `/.well-known/oauth-protected-resource/api/mcp`, which names Clerk as the sign-in service.
2. Clerk sends a signed-out person to our sign-in page. We keep only the request's own fields
   (`src/lib/mcp/sign-in-request.ts`) and send them back to Clerk afterwards, never anywhere else.
3. Clerk opens `/connect-assistant`. The person picks the company and what the assistant may do, which saves an
   `mcpConnections` row, and then approves Clerk's own form on the same page.
4. The token says who the person is and which assistant is asking. What it may do is read from the row on every call, so
   disconnecting works at once although Clerk's token lasts a day.

Only assistants in `convex/lib/mcp/clients.ts` can connect. Each is known by the https address it publishes about itself, so
a look-alike can't use the name. One connection is in force per person and assistant; connecting again ends the last one.

### Turning signing in on (production)

Done on December 26, 2026, with the Owner's approval. Kept for doing it again elsewhere. In order:

1. **Clerk, production:** add the MCP server `https://app.selestial.io/api/mcp`. This also turns on audience claims and client
   metadata documents. Without the audience every token is refused.
2. **Clerk, production › Paths:** sign-in `https://app.selestial.io/login`, sign-up `https://app.selestial.io/signup`, OAuth
   consent `https://app.selestial.io/connect-assistant`. Only a person can save these, in the dashboard: the API takes only
   paths, not addresses.
3. **Convex, production:** `MCP_SIGN_IN=on`.
4. **Vercel, production:** `MCP_SIGN_IN=on`, then redeploy.
5. Connect Claude from one internal company and ask it a question before inviting anyone.

To turn it off, remove `MCP_SIGN_IN` in Vercel and redeploy: signed-in assistants get a 401, access tokens keep working.

## Three stops

1. **One assistant:** Settings › Assistants › Revoke. All Managers' at once: the Owner's "Stop Managers".
2. **One company:** the Owner's "Stop access", or staff's "Close assistants" (staff console, with a reason).
3. **Everyone:** remove `MCP_SERVER` in Vercel and redeploy. The endpoint answers 404.

Each takes effect on the next call. `MCP_SERVER=on` is also set on the Convex backend, so the screens know the endpoint is on.

## The log

`mcpCalls` keeps the operation, allowed or refused, the reason, the token's id and a reference, for 30 days. It never keeps
arguments, answers or tokens. A client that keeps retrying is logged at most five times a minute. Unknown tokens are only
counted (`mcp:unknown`).
