# Heartbeat: knowing when monitoring itself has stopped

Selestial's checks find incidents and email staff (`02-incidents.md`). If the checks stop, or the alert
emails stop going, nothing inside Selestial can say so: the thing that would raise the alarm is the thing
that is broken. `GET /health` exists so something **outside** Selestial can notice.

Code: `convex/operations.ts` (`health`, `sendStaffAlerts`, `recordAlertDelivery`), `convex/http.ts`
(`/health`), `convex/lib/builders.ts` (`selfCheckRoute`). Tests: `convex/operations.test.ts`.

> **Partly in place.** The website and the backend watch each other every five minutes (below). A person is called only
> once the paging service is set up: two settings in Vercel, still an owner action. The GitHub monitor (added December 6,
> 2026) is meant to run every 15 minutes, but GitHub starts it far less often: 12 runs between December 28 and 31, 4 to 11
> hours apart. Don't count on it to notice an outage.

## The address

| Backend | Address |
|---|---|
| Production | `https://stoic-gazelle-731.convex.site/health` |
| Production, custom domain | `https://api.selestial.io/health` |
| Test backend | `https://terrific-avocet-835.convex.site/health` (answers for itself; see below) |

Both production addresses reach the same backend. Monitor the `convex.site` one first: it does not depend on
the custom domain's DNS. Monitoring both also tells you when only the custom domain is down.

## What it answers

| Answer | Meaning |
|---|---|
| `200 {"ok":true}` | Every operations check finished recently (one a deployment just added may still be waiting for its first run), and no staff alert has been waiting more than 20 minutes. |
| `503 {"ok":false,"reasons":[…]}` | One or more of the reason codes below. |
| No answer, a timeout, any other status | The backend or its HTTP routes are down. Treat as failing. |

| Reason code | Meaning | First thing to look at |
|---|---|---|
| `checks_not_run` | No check has ever finished on this backend, or a newly added check still hasn't finished ten minutes after it was first started. | Normal for a few minutes after a backend's first deploy. Otherwise: Convex dashboard › Logs for `operations:runCheck` (a new check that throws), and Schedules › cron jobs. |
| `checks_stale` | A check has not finished for three of its intervals plus ten minutes. | Convex dashboard › Logs for `operations:runCheck` and `operations:tick`; `/staff/operations` shows which check. |
| `alerts_undelivered` | The oldest staff alert has waited over 20 minutes. Staff are not being told about incidents. | `/staff/operations` shows why (no email service, the service refused, no active admin or support staff). Check `RESEND_API_KEY`, the sending domain, and the staff list. |
| `check_failed` | The health read itself failed. | Convex status and dashboard logs. |

The answer never carries a company, an id, a count or a secret. It is one indexed read per check and one for
the oldest waiting alert, sent with `Cache-Control: no-store`, so polling every minute is fine.

**It answers for the backend you asked.** `/health` is never forwarded. The old backend
(`terrific-avocet-835`) passes old links and webhooks on to production (`MOVED_TO`), but its `/health`
describes itself, so it cannot make production look healthy or unhealthy.

## How staff alerts are counted as delivered

An alert is marked sent only when the email service accepted it for at least one person. If the service
refuses (a revoked key, an unverified domain), is not set up, or no active admin or support staff member
exists, every alert stays waiting and is tried again every five minutes under the same key, so nobody who
did receive it gets it twice. `/staff/operations` shows "Alerts are not being delivered" with the reason,
and `/health` turns to `alerts_undelivered` after 20 minutes.

On a backend that is not production, alerts go only to `TEST_RECIPIENTS`; with no staff address on that
list they are dropped (recorded as such) rather than left to grow.

## The website and the backend watch each other

Vercel serves the website and Convex runs the backend, so when one stops the other can still say so.

| Who asks | What | When it fails |
|---|---|---|
| The backend (`convex/siteWatch.ts`, every 5 minutes, production only) | `APP_ORIGIN/login` and `LINK_ORIGIN/robots.txt` | Two misses in a row open the critical incident `website_down`, and staff are emailed as for any other |
| Vercel (`/api/watch`, every 5 minutes, `vercel.json`) | The backend's `/health`, two tries | It stops checking in with the paging service, which then calls someone |

**The paging service is told when things are well, not when they aren't.** So a dead backend, a dead website, a failed
deployment and a schedule that stopped all look the same to it, and all reach a person.

To set it up (about ten minutes, once):

1. In a paging service that offers heartbeats (Better Stack, Healthchecks.io, Cronitor and others do), add one: expected
   every **5 minutes**, with **10 minutes** of grace. Have it phone or text a person, and name who covers nights.
2. In Vercel, on the production project, add for Production: `UPTIME_HEARTBEAT_URL`, the address it gave you, and
   `CRON_SECRET`, a random value of 16 characters or more. Vercel sends the secret with each scheduled call; without it
   `/api/watch` does nothing. Redeploy.
3. Test it: pause the heartbeat's cron in Vercel (Settings › Cron Jobs) for 20 minutes and check that the phone rings.
4. Write in `00-decisions.md` which service it is and who is called.

`/api/watch` answers `{"ok":true,"problem":null,"checkedIn":"yes"}` when all is well. `checkedIn` is `not_set` until the
address is added, and `no` when the paging service didn't take it (Vercel's logs say so).

A check of `/health` made by the paging service itself, from its own machines, is a good second one (below). It doesn't
notice a website that is down, and the heartbeat doesn't notice a network problem between the paging service and Convex.

## The status page

`status.selestial.io` (`src/app/status`) says whether each part of Selestial is working: the website, records and scheduled
work, agents, texting and email. Anyone can open it, without signing in.

- It reads the backend's `GET /status` each time it is opened, and again every minute. `/status` gives a state for each part
  and when it began: never a company, a provider's name, a count or a message.
- The states come from the platform incidents staff work on (`website_down`, `telnyx_key_refused`, `telnyx_unreachable`,
  `provider_paused`), once one has lasted **ten minutes**. Scheduled work is late when the checks themselves have stopped. One
  company's own problem is never on it: that is on its Home.
- When the backend doesn't answer, the page still does, and says so.
- **What it can't do:** it runs on Vercel, so when Vercel is down it is down too. A page hosted by the paging service would
  not be. It keeps no history, and nobody can post a message to it.

## External monitor (in the repository)

`.github/workflows/uptime.yml` asks to run `scripts/uptime-probe.mjs` at :07, :22, :37 and :52 past each hour on
GitHub's machines. In practice it runs three or four times a day. It checks:

- `stoic-gazelle-731.convex.site/health`: `200` with `"ok":true`;
- `www.selestial.io`: `200`;
- `www.selestial.io/app`: any answer below 400.

Each target gets a second try ten seconds later before it counts as down.

How it alerts:

- When production fails, it opens one issue labelled **uptime**, comments on it while production stays
  down, and closes it on recovery. The workflow run also fails, so GitHub emails whoever is set up for
  failed-run notifications.
- **Who is notified:** repository watchers and anyone subscribed to the label. GitHub is the route, so a
  Resend, Convex or Vercel outage cannot silence it. Owner action: name the person who watches it, and
  turn on GitHub mobile push for them.

**Safe alert test:** Actions › Uptime › Run workflow › tick *test_alert*. It opens and immediately closes an
issue titled `[TEST] Uptime alert route check`, probes nothing and touches no customer. Confirm that the
named person received the notification.

**Limits:**

- GitHub starts scheduled runs late and skips most of them (see the top of this page).
- Scheduled workflows pause after 60 days without repository activity.

It is an independent second opinion, not a pager. Read-only and public: it needs no secret.

## Checkly (in the repository)

`monitoring/` asks both `/health` addresses and five public pages every two minutes, and walks through sign-up in a browser
every hour: `15-production-checks.md`. It also has the heartbeat for `/api/watch` ready, switched off until the two settings
above are in Vercel.

## Setting up a paging monitor (any uptime service)

1. Create an **HTTP(S) check** for `https://stoic-gazelle-731.convex.site/health`, method GET.
2. Interval: every 1 to 5 minutes. Timeout: 10 seconds.
3. Alert when the status is **not 200**, or on timeout. If the service can match the body, also require
   `"ok":true`. Wait for two failures in a row before alerting, to ride out a single slow answer.
4. Notify somewhere that does **not** depend on what is being watched: a phone call or SMS, a push
   notification, or an email address on a different mail provider. Not an address that is delivered through
   Selestial's own Resend account, and not only the same inbox the staff alerts go to.
5. Add a second check for `https://api.selestial.io/health` if you want to know about the custom domain.
6. Test it: point the monitor at a wrong path once (for example `/health-test`, which answers 404) and
   confirm the alert reaches a phone. Then put the real address back.
7. Write down in `00-decisions.md` which service, who is notified, and who covers nights and weekends.

## What it does not cover

- The website, beyond the two public pages the GitHub monitor loads. A paging service should check
  `https://www.selestial.io` as well.
- Individual providers. Those are incidents inside Selestial, shown on `/staff/operations`.
- A check that runs and finishes but is wrong. The checks have tests; the heartbeat only proves they run.
