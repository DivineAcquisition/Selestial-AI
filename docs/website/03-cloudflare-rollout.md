# Cloudflare: discoverability baseline, Turnstile, and the pilots

What Selestial uses from Cloudflare, what it deliberately does not, and how each piece is turned on, watched and
turned off. Written December 14, 2026 against `main` at `7668b9c`. Cloudflare's and Vercel's behaviour was checked
against their own documentation that day (sources at the end).

Nothing here moves Selestial off Vercel, Convex or Clerk. Nothing here changes DNS, proxy status, a Cloudflare
account or a production setting: every such step below is written for the Owner to do, and is marked **(Owner)**.

## 1. What was found

| Area | Current behaviour | Evidence | Risk | Change in this work | How it is checked |
|---|---|---|---|---|---|
| Edge | Every reachable host answers from Vercel directly (`x-vercel-id`, no `cf-ray`, no challenge) | `scripts/public-baseline.mjs` run, §2 | None today; a future orange-cloud would add a second cache, change the client IP and break Vercel's bot rules | None. Keep DNS-only (§3) | Baseline `edge` column stays `vercel` |
| Search | Public pages 200, canonical, in the sitemap; private hosts `noindex` + `Disallow: /`; training crawlers refused | Baseline + `src/lib/seo/crawlers.ts` | A challenge page served to crawlers would read as the page | Baseline script; the Staff › Search audit now names a Vercel or Cloudflare challenge | `scripts/public-baseline.test.mjs`, `searchVisibility.test.ts` |
| Waitlist (`/waitlist/expand`, `/waitlist/enterprise`) | Server action → Convex `serverMutation` (shared secret), rate limited, one row per plan + email, confirmation email on first save only | `src/app/waitlist/actions.ts`, `convex/waitlist.ts` | Automated sign-ups fill the list and send confirmation emails | Turnstile, off by default (§4) | `src/app/waitlist/actions.test.ts`, browser check §4.7 |
| Early access | Action and Convex mutation exist; **no page renders the form today** | `src/app/actions.ts`, no importer of `requestEarlyAccess` | Same as waitlist once a page uses it | Turnstile at the action (§4) | `actions.test.ts` |
| Direct Convex route | Closed: public mutations need `PUBLIC_FORM_SECRET`, compared in constant time | `convex/lib/builders.ts` | Turnstile at the Next.js action would be pointless if Convex could be called directly; it can't | None | Existing tests |
| CSP | No site-wide Content-Security-Policy (only `frame-ancestors` on embed routes) | `next.config.ts`, `src/proxy.ts` | None for Turnstile today | None. If a CSP is added: `script-src` and `frame-src` `https://challenges.cloudflare.com` | — |
| Waitlist after an error | With Turnstile **off** (today's production), a failed submission empties the form (React's form-action reset) | Browser check §4.7, `emailAfter: ""` | Visitor retypes everything | Not changed here (separate fix). With Turnstile on, answers are kept | §4.7 |

The first irreversible action in this whole plan is **changing a DNS record or its proxy status** for any
`selestial.io` host. It is not done here and is not needed for anything here.

## 2. Discoverability baseline

`scripts/public-baseline.mjs` fetches each public host's pages, `robots.txt`, `sitemap.xml` and a few private paths
with plain GETs: no cookies, no credentials, redirects followed only to Selestial's own hosts, at most 5 hops. It
judges each answer (page, redirect, private, robots, sitemap) and says when a bot challenge was served instead of the
page. It changes nothing.

```bash
NODE_USE_ENV_PROXY=1 node --no-warnings scripts/public-baseline.mjs
NODE_USE_ENV_PROXY=1 node --no-warnings scripts/public-baseline.mjs --json > baseline.json
BASELINE_ORIGIN=https://<preview>.vercel.app node --no-warnings scripts/public-baseline.mjs --preview
```

Run it before and after any change at the edge (DNS, proxy, Vercel firewall, Turnstile). The two runs must match.

Result on December 14, 2026 (29 of 32 URLs reached; `admin` and `status` were not reachable from the checking
machine, so they are **pending, not passing**):

- `www`: home, pricing, agents, book-a-call 200, `index, follow`, canonical to itself, in the sitemap (62 URLs).
- `selestial.io` → 308 → `www`. `www/app/...` → the app host's sign-in; `www/c/...` → the link host.
- `access`: `/founding` indexable and in the sitemap; `/` and `/book-a-call` `noindex, follow`.
- `docs` and `partners`: public pages indexable; `partners/dashboard` `noindex`.
- `app` and `link`: `noindex, nofollow`, private caching, `Disallow: /`.
- robots: search and assistant-fetch crawlers read public pages; GPTBot, ClaudeBot, Google-Extended,
  Applebot-Extended and CCBot are refused (training); every crawler is kept from private paths.
- No Cloudflare challenge, no Vercel checkpoint, anywhere.

Two small inconsistencies, documented and left alone: `/waitlist/expand` is `index, follow` but not in the sitemap,
and `access/recruiter` has no robots meta and is not in the sitemap.

## 3. DNS and the Cloudflare proxy: keep as it is

Vercel recommends pointing domains straight at Vercel, and treats a Cloudflare proxy in front as unsupported for
most setups: two caches to purge, the visitor's address replaced by Cloudflare's, Vercel's bot protection rules not
working behind it, and redirect loops under Flexible TLS. Nothing in this work needs the proxy:

- Turnstile works on any page, proxied or not.
- AI Gateway is an API address called from Convex, not a DNS change.
- R2 would be reached from Convex, not through the site's hosts.

So: **keep every record and its proxy status exactly as they are**. If the Owner ever wants the proxy anyway, it is a
separate project with its own plan (Full (strict) TLS, Vercel's documented proxy settings, a certificate check
before switching any record back to DNS-only, and a baseline run before and after). Never edit records from a
template, and never trust a Cloudflare client-IP header on a host that can be reached directly.

## 4. Turnstile on Selestial's own forms

### 4.1 How it works

```
browser                        Next.js server action                 Cloudflare Siteverify        Convex
───────                        ─────────────────────                 ─────────────────────        ──────
widget (invisible first) ──►   1. read settings for this form
token put in turnstileToken    2. off → straight to step 5
                               3. POST token + secret ─────────────► success? action? host? age?
                               4. enforce and not passed → refuse, nothing written
                               5. existing serverMutation (PUBLIC_FORM_SECRET) ───────────────────► write, rate limit,
                               6. one log line: form, mode, outcome, reason, saved or not           confirmation email
```

- The token is checked at the server action, before anything is written, sent, scheduled or counted. The browser
  never says whether it passed. A token is not a business key: the waitlist row is still one per plan and email.
- The server checks Cloudflare's answer itself: `success`, the `action` equals the form (`waitlist`,
  `early_access`), the `hostname` is one of `TURNSTILE_HOSTNAMES` (default: the public site's host), and the token
  was solved within 5 minutes. Test keys skip action and host, which Cloudflare's test keys don't fill in.
- One Siteverify request per submission, retried once (with the same `idempotency_key`) only when Cloudflare did not
  answer or answered `internal-error`; each try is limited to 3.5 seconds; redirects are refused.
- The visitor's address is sent to Cloudflare only when it looks like an address, and never logged.
- The log line holds no token, secret, address, name, email or form field. Example:
  `{"event":"turnstile","environment":"production","form":"waitlist","mode":"observe","outcome":"passed","reason":"ok","proceeded":true,"business":"saved"}`
- The widget is rendered with `execution: "execute"` and `appearance: "interaction-only"`: most visitors never see
  it; a visitor Cloudflare wants to check sees it appear above the button. An expired or timed-out token is
  refreshed once; a failed check shows "We couldn't verify your request. Your answers are still here." with
  **Try again**, and the answers stay in the form.
- Off means off: no script, no widget, no Siteverify call, the forms exactly as before.

Kept away from Turnstile on purpose: `robots.txt`, sitemaps, Clerk sign-in and sign-up, the scheduler embed and
`/demo/confirmed`, payment returns, signed visit and booking links, every unsubscribe and opt-out, OAuth callbacks
and webhooks.

### 4.2 Settings (Vercel, the Next.js server)

| Name | Value | Where | Notes |
|---|---|---|---|
| `TURNSTILE_MODE` | `off` (default), `observe`, `enforce` | Vercel | Anything else is refused at build time |
| `TURNSTILE_FORMS` | `waitlist`, `early_access`, comma-separated | Vercel | Unknown names are refused |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Site key (plain name `TURNSTILE_SITE_KEY` also read) | Vercel | Public. A value shaped like a secret is refused |
| `TURNSTILE_SECRET_KEY` | Secret key | Vercel, **Production only**, marked Sensitive | Server only. Never in a `NEXT_PUBLIC_` name |
| `TURNSTILE_HOSTNAMES` | e.g. `www.selestial.io` | Vercel | Optional. No wildcards. Never a preview host on production |

The build (`next.config.ts` → `assertTurnstileBuild`) fails, naming the setting but never its value, when a mode
other than off has a missing or malformed key, when the site key holds the secret, when Cloudflare's test keys are
set on production, or when only one of the two keys is a test key. Builds with nothing set pass, so unrelated work
never needs Cloudflare settings.

Preview and development use only Cloudflare's published test keys:
site key `1x00000000000000000000AA` (passes) or `2x00000000000000000000AB` (fails), secret
`1x0000000000000000000000000000000AA` (passes), `2x0000000000000000000000000000000AA` (fails) or
`3x0000000000000000000000000000000AA` ("already used"). Previews keep writing to their own Convex backend, never to
production.

### 4.3 Turning it on

1. **Merge with nothing set.** Behaviour is unchanged; the baseline (§2) must match.
2. **(Owner) Create the widget.** Cloudflare dashboard › Turnstile › Add widget. Name "Selestial public forms";
   hostname `www.selestial.io` only; widget mode **Managed**; pre-clearance off. Turnstile has no charge on the free
   plan. Copy the site key and the secret key into Vercel yourself (never into chat, a ticket or a commit).
3. **Preview:** `TURNSTILE_MODE=observe`, `TURNSTILE_FORMS=waitlist`, the test keys. Submit the Expand waitlist with
   a synthetic address on the preview's own backend; check the log line.
4. **Production, observe:** `TURNSTILE_MODE=observe`, `TURNSTILE_FORMS=waitlist`, the real keys (secret Production
   only), redeploy. Watch for at least a week (§4.4). Nobody is refused in this mode.
5. **Production, enforce:** only after the Owner has looked at the observe numbers and decided (see the decision in
   the PR). `TURNSTILE_MODE=enforce`, redeploy.
6. `early_access` is added to `TURNSTILE_FORMS` only when a page renders that form again; it then passes
   `turnstileWidget("early_access")` to it.

Every setting is read at build time for the static waitlist pages, so each change takes effect with a redeploy.

### 4.4 Watching it

Vercel › selestial-ai › Logs, filtered on `"event":"turnstile"`:

- **outcome** `passed`, `missing`, `rejected`, `expired`, `unavailable`; **reason** a short code
  (`ok`, `no_token`, `token_too_long`, `invalid_token`, `expired_or_used`, `wrong_action`, `wrong_host`, `stale`,
  `secret_rejected`, `bad_request`, `cloudflare_error`, `no_answer`, `misconfigured`, `off`).
- **proceeded** whether the submission went on; **business** `saved`, `not_saved` or `not_submitted`.

What to look for in observe: the share of `passed` among submissions that were `saved` (real people should almost
all pass); `wrong_host` or `wrong_action` (a configuration error, fix before enforcing); `unavailable` (Cloudflare
or the network). In enforce: any rise in `proceeded:false`, and the waitlist count in Staff dropping against the
week before. Cloudflare's own Turnstile analytics show solve and challenge rates for the widget.

### 4.5 Turning it off

- Fastest: Vercel › Deployments › the previous production deployment › **Instant Rollback**.
- Or set `TURNSTILE_MODE=off` and redeploy. No data changes either way; nothing to clean up.
- `secret_rejected` or `misconfigured` in enforce refuses every submission: roll back first, then fix the keys.

In enforce, a Cloudflare outage refuses submissions ("couldn't verify, try again"); the answers stay in the form.
Observe never refuses. Whether enforce should instead let submissions through when Cloudflare does not answer is the
Owner's decision before step 5.

### 4.6 The other public forms (second rollout, not done here)

| Form | Where | What a bot can do today | Existing protection | Recommendation |
|---|---|---|---|---|
| `signUpForTexts` | A company's text sign-up page (link host) | Record SMS consent for numbers it doesn't own, which the company may then text | 10/visitor/h, 500/page/h, page must exist | **First of the second rollout.** Observe, then enforce. Hostname: the link host. Consent ownership still needs the STOP/HELP flow |
| `startFoundingClaim` | `access.selestial.io/founding` | Start claims that hold founding places until they expire | Per-visitor and global hourly limits | Second. Observe first. Turnstile on the claim only, never on Clerk's sign-up that follows |
| `startApplication` | A company's hiring page | Fill a company's applicant list | 8/visitor/h, 300/role/h | Only with the company's agreement (it is their applicants' friction). Observe only |
| `startBooking` | A company's booking page | Start booking sessions | 12/visitor/h, 600/page/h | Defer. Real customers paying; turn on only if abuse is seen. Never on signing, payment return or unsubscribe |
| Privacy, vulnerability, security review requests | `www` trust pages | Fill the trust queue | Per visitor, per email, global | Observe at most; never refuse a privacy request because a check failed |
| `/demo/confirmed` actions | After the scheduler | — (needs the scheduler's booking id) | Scheduler, rate limits | Never (scheduler flow) |
| Doc signals | Docs pages | Skew helpful/not-helpful counts | Rate limits, no content stored | Not worth the script |
| Unsubscribe actions (`/p`, `/n`, `/g`, booking email) | Email links | — | Signed tokens | Never |

Each one is a new entry in `TURNSTILE_FORMS` (`src/lib/turnstile/config.ts`), a `checkTurnstile` call at the top of
its action, the widget in its form, and the same observe-then-enforce steps.

### 4.7 What was checked, and how

- `npx vitest run src/lib/turnstile src/app/waitlist scripts/public-env.test.mjs`: settings, Siteverify outcomes,
  retries and idempotency key, action/host/age checks, log contents, and both actions: off never calls Cloudflare;
  observe saves whatever the check says; enforce refuses without a token or with a rejected one before Convex is
  called, and saves once with a good one.
- In a browser (`next dev`, Cloudflare's test site key, Cloudflare's script replaced by a stand-in because
  `challenges.cloudflare.com` was not reachable from the checking machine): the widget is rendered with the site key
  and the `waitlist` action, the token reaches the server action, enforce with Siteverify unreachable refuses with
  the message and keeps the answers, observe goes on to the backend, off loads no Cloudflare script.
- **Pending:** a check against Cloudflare's real Siteverify with the test keys, and on a preview deployment.

## Sources

- Vercel, "Can I use a proxy on top of my Vercel deployment?" (vercel.com/kb), checked December 14, 2026.
- Cloudflare Turnstile: server-side validation, client-side rendering, testing (developers.cloudflare.com/turnstile).
