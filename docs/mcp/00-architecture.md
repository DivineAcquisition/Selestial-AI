# Outside assistants (MCP)

An Owner can let an assistant they already use ask Selestial questions and prepare work.
**The assistant can ask and prepare. Selestial decides and acts.**

What is built, what isn't and what was checked is in the [ledger](ledger.md).

## The path of one call

```
Claude Code (a bearer token on every request)
   │
   ▼
/api/mcp on the workspace host   src/app/api/mcp/route.ts, src/lib/mcp/server.ts
   │  404 unless MCP_SERVER=on (Vercel); 401, 403 or 429 before any protocol work
   ▼  server-only call (PUBLIC_FORM_SECRET)
convex/mcpAccess.ts → lib/mcp/access.ts authorize()
   token → company → person → role → scope → area → limit, on every call
   ▼
the functions the app itself uses (objectives, booking capacity)
```

## What is checked, every time

Nothing is remembered between calls (`convex/lib/mcp/access.ts`).

| Check | Refused as |
|---|---|
| Token known by its hash, not revoked, not expired, issued for this address | 401 |
| Company not suspended or being deleted | 403 |
| Verified plan, not locked or stopped as unpaid | 403 |
| Selestial opened assistants to the company (`companies.assistants.open`) | 403 |
| The Owner hasn't stopped assistants (`companies.assistants.stoppedAt`) | 403 |
| The person is still an active Owner or Manager | 403 |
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

- Settings › Assistants, for the Owner alone and never in a support session. Making access needs a recent sign-in.
- A token acts as the Owner who made it. It lasts 7, 30 or 90 days, is shown once, and only its hash is kept.
- Read-only to begin with; saving drafts is a separate choice.

## Three stops

1. **One assistant:** Settings › Assistants › Revoke.
2. **One company:** the Owner's "Stop access", or staff's "Close assistants" (staff console, with a reason).
3. **Everyone:** remove `MCP_SERVER` in Vercel and redeploy. The endpoint answers 404.

Each takes effect on the next call. `MCP_SERVER=on` is also set on the Convex backend, so the screens know the endpoint is on.

## The log

`mcpCalls` keeps the operation, allowed or refused, the reason, the token's id and a reference, for 30 days. It never keeps
arguments, answers or tokens. A client that keeps retrying is logged at most five times a minute. Unknown tokens are only
counted (`mcp:unknown`).
