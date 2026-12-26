# Outside assistants (MCP): ledger

Follows the Owner's brief of December 26, 2026. Evidence words: **live verified**, **tested with doubles**, **inspected**,
**not verified**.

## Where it stands

| Phase | State |
|---|---|
| 1. Audit and plan | Done |
| 2. Harden what exists | Done |
| 3. Sign-in (OAuth) and protocol 2026-07-28 | Sign-in is built, and on in production since December 26, 2026, with the Owner's approval. The newer protocol is not built: it needs SDK 2 |
| 4. More tools | Not started |
| 5. Screens | Settings, the approval page and the staff switch are done. A help guide is not written |
| 6. Release check | Not started |

The Owner asked for the token screen first, so part of phase 5 came with phase 2 and before sign-in.

## Audit: the gaps, each confirmed by a failing test first unless it says otherwise

| # | Gap | Now |
|---|---|---|
| 1 | Suspension, billing lock or stop, and plan weren't checked | Fixed |
| 2 | Functional areas weren't checked (inspected) | Fixed. Today's three scopes are all Operations |
| 3 | No rate limit | Fixed |
| 4 | Refusals weren't logged | Fixed |
| 5 | No retention cleanup (inspected) | Fixed: 30 days, daily |
| 6 | The 401 named a metadata address nothing serves (inspected) | It names the real one while sign-in is on, and none while it's off |
| 7 | No Owner screen (inspected) | Settings › Assistants |
| 8 | An Owner could make a token that acts as someone else | Removed; no reason for it was documented |
| 9 | SDK 1.x can't serve 2026-07-28 | Observed: Claude Code 2.1.358 asks for 2026-07-28, gets 400, and falls back to 2025-11-25 |
| 10 | Connected apps said MCP would use the webhook address and wasn't available | Sentence removed: assistants have their own address |

## Differences from the brief

- `MCP_SERVER` was already on in production, at the Owner's request, before the brief. There was no screen to
  make a token with, and none had been made for a customer to our knowledge (not verified).
- Limits use `lib/developer/limits.ts` `take` for the minute and day windows, because it says when the window reopens. It
  counts in the same table as `lib/rateLimit.ts`.
- The app itself lets a member limited to other areas open Operations screens. MCP is stricter: it refuses them.
- `needs_attention` and the other new tools wait for phase 4, so record text marked as untrusted, paging and size caps do too.
- The log has no duration yet.

## Decisions

| # | Decision |
|---|---|
| M1 to M6 | As in the brief. M5 is the staff switch: closed for every company until Selestial opens one. Changed by the Owner on December 26, 2026: open to every company on Operate or above, and staff can close any one |
| L1 | Only an assistant that was really tried is named on the screen. Today that is Claude Code |
| L2 | "Connected" is never shown. The screen says when an assistant last got an answer |

Q1 to Q3 were answered on December 26, 2026. The Owner asked for the answers that serve Selestial best.

- **Q1. Plans: Operate and above** (Expand and Enterprise contracts, and an Operate trial). No extra charge and no credits
  during the beta: the assistant's own provider bills its AI work. Not Launch: it gives a reason to move up, and it is easier to
  open later than to take back. Not Recruiter: today's tools read objectives and visits. Look at it again from pilot use
  before setting any price. **Built** (`ASSISTANT_PLANS`).
- **Q2. Who may connect: the Owner first, Managers once the Owner allows it**, off by default. Each person connects as
  themselves, with their own role and areas, so a Manager never sees objective amounts (D18). The Owner sees every
  connection and can revoke any. Not Office. The internal pilot stays Owner-only. **Built** ("Let Managers" in Settings › Assistants).
- **Q3. The consent page is Selestial's own**, on `app.selestial.io`. Clerk's documentation (read December 26, 2026) lets a
  production instance send people to a page on the same domain that shows its `<OAuthConsent />` component in the app's own
  style, and calls that the safest custom way. So the page is ours and the form inside it is Clerk's, styled; we don't
  rebuild the form by hand. **Built** (`src/components/auth/connect-assistant.tsx`). Consent is never switched off: Clerk warns that anyone signed in would then grant access by
  opening a link. Clerk Organizations are off, so the person picks the company on our page and Selestial's own record keeps
  it. **Not verified:** the page with a real Claude sign-in, and whether Clerk charges for any of this (its pages don't say).

## Checks

- `convex/mcpAccess.test.ts`, `src/lib/mcp/mcp.test.ts`, `src/components/app/settings/assistants.test.tsx`: tested with doubles.
- `tests/visual/assistants.mjs`: giving and revoking access by keyboard; `tests/visual/app.mjs … settings-assistants`: both
  themes, 1440 to 320 pixels wide. Made-up records.
- Claude Code 2.1.358 connected to the protocol server on one machine with a header token, and was refused with a wrong one.
  Stand-in backend, December 26, 2026.
- **Signing in, on Clerk's development instance, December 26, 2026** (made-up person, Claude Code's published identity):
  signed in, chose a company on our page, approved Clerk's form there, and got a real token. `verifySignIn` accepted it for its
  own address and refused it for production's. The page's Convex calls were stand-ins.
- `src/lib/mcp/sign-in.test.ts`: tokens signed with a test key, refused when for another server or none, out of date, signed by
  someone else, unsigned, or a browser session.
- **Production, live verified, December 26, 2026:** the live Clerk instance has the server, audience claims, client metadata
  documents and our three page addresses. The 401 names the metadata, which answers. Claude's own request, followed signed
  out, goes Clerk → our `/login` with the request kept. Made-up tokens get a 401.
- **Not verified:** a person finishing the sign-in from Claude (web, desktop or phone); a real company's access on the live
  address; what Clerk charges, if anything.

Learned on the way: Clerk may ask to come back to the approval page's address instead of its own; both are accepted. Its
development instance now lists `http://localhost:3000/api/mcp` and `/connect-assistant` as the consent path.

## Next

1. Connect Claude from a real company and ask a question. Opened to every company before this was done, at the Owner's request.
2. Phase 4 (more questions), then the help guide and the release check.
