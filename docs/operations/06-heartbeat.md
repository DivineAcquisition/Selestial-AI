# Heartbeat: knowing when monitoring itself has stopped

Selestial's checks find incidents and email staff (`02-incidents.md`). If the checks stop, or the alert
emails stop going, nothing inside Selestial can say so: the thing that would raise the alarm is the thing
that is broken. `GET /health` exists so something **outside** Selestial can notice.

Code: `convex/operations.ts` (`health`, `sendStaffAlerts`, `recordAlertDelivery`), `convex/http.ts`
(`/health`), `convex/lib/builders.ts` (`selfCheckRoute`). Tests: `convex/operations.test.ts`.

> **Partly in place.** The GitHub Actions monitor below (added December 6, 2026) polls `/health` and the site
> every 15 minutes from outside Vercel and Convex. It alerts through GitHub issues, so it reaches people only
> if someone watches the repository or the `uptime` label. A paging service with phone or SMS alerts
> (below) is still an owner action.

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

## External monitor (in the repository)

`.github/workflows/uptime.yml` runs `scripts/uptime-probe.mjs` at :07, :22, :37 and :52 past each hour on
GitHub's machines. It checks:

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

- GitHub starts scheduled runs late under load, and occasionally skips them.
- Scheduled workflows pause after 60 days without repository activity.

It is an independent second opinion, not a pager. Read-only and public: it needs no secret.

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
