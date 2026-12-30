# Release notes, rollout and rollback

Nothing here has been deployed, and no switch has been turned on.

## 1. What changes the day the code ships

People notice these without anyone turning anything on:

1. Moving, cancelling, skipping, pausing, resuming or ending asks what the client should be told, and shows the message.
2. A cleaner whose accepted visits are taken away by a Sales plan is told. One text for the whole change.
3. Customer emails carry the public business name, a button that says what it does, and a small "Powered by Selestial".
4. A booking's earlier links keep working. The confirmation page says how to prepare.
5. Every notice of a visit's time is checked as it goes, a company's own workflow texts included.
6. "Tell the office" and "Acknowledge the customer" are two switches on a booking form. Today's behaviour is kept.
7. Settings › Notifications has Customers, Contractors and Office beside My notifications. Automatic notices read "Off".
8. Nobody is asked how a visit went while they have a concern open.

`VISIT_NOTICES` unset keeps every automatic notice off, and "On" can't be chosen. Preview can.

## 2. Schema and data

Additive only (`docs/foundation/06-deployments.md`): three new tables for notices, one for booking links, optional fields on
`messages`, `jobs`, booking forms and Retention's settings, two new message purposes and one hold reason. No row has to be
rewritten for the code to work.

One optional, repeatable step writes down what each booking form already does, so its editor shows two explicit switches:

```
npx convex run notices:migrateForms '{"dryRun":true}'     # counts only
npx convex run notices:migrateForms '{"dryRun":false}'    # writes drafts; published versions are never edited
```

Run twice, the second changes nothing. Nothing historical is replayed: a reminder due before the switch was turned on is
over, and an old event makes no notice.

## 3. Turning it on, in this order

1. **Isolated sandbox.** `npx convex run noticesSmoke:run`. It refuses unless the backend is the sandbox with no allowed
   host, no listed recipient and no `MOVED_TO`.
2. **Production, still off.** Ship. Run the form migration. Watch that queue failures don't change.
3. **`VISIT_NOTICES=on`.** Still nothing goes: every company is Off.
4. **One company, Preview, for a week.** `notices:outcomes` counts who would have been told and what was blocked. Settle the
   overlaps it names with the Owner.
5. **On, one notice at a time**: moved, cancelled and plan changed by rule; then the day-before reminder; then running late
   at "Ask me first"; then the rest.

**Watch**: `unknown` and `failed` in `notices:outcomes`, to-dos titled "Tell …", texts per visit, STOP replies, and the
messaging balance. A day-before reminder with a private link is two text segments.

## 4. What each company settles first

| Question | Where | Standard |
|---|---|---|
| A published workflow already messages clients about visits | Shown on the row and before saving | The workflow keeps its visits; the notice covers the rest |
| Public booking name differs from the name the carriers have on file, or from the sender name agents use | Beside the On switch, until it is on; then under How customers see you | Notices use the public name (confirmed by the owner, December 30, 2026). Agents' own texts keep the sender name. It says how to correct either, and stops nothing. Saving another sender name doesn't change what the carriers have, so the warning stays until that is corrected |
| Who is told when nobody acts | Office › "A customer still has to be told" | Every Owner and Manager |
| Whether Dispatch tells clients about delays by itself | Dispatch's permissions | Ask me first |

The first text a company sends a customer by itself ends with "Reply STOP to opt out." (the owner's decision, December 30, 2026):
once for each number, whichever notice, reminder or receipt that is, and not after a text that says it in its own words. A
person's own message and an answer in a conversation are left as written. If the first one never went, the next one says it. A
company whose texting registration promises the line in every text adds it to its own words.

**Sending needs** a texting number whose registration covers customer care and scheduling texts, and a verified email
sender. A row that can't send says which is missing.

## 5. Rollback, quickest first

| Step | Effect | Proven by |
|---|---|---|
| **Pause them all** in Settings (Owner or Manager) | Automatic notices of that company stop at once. What waits keeps its place and is checked again before it goes | `convex/notices.test.ts` "the pause stops what is waiting" |
| **Turn one notice off** | Its waiting messages are refused as they come up | `noticeClaim` |
| **Unset `VISIT_NOTICES`** | Every company. Waiting automatic messages are refused with `notices_off`, timers do nothing, Dispatch's old delay draft is back, a person's own choices still go, nothing is replayed if it is set again | "Rolling back with messages and timers already waiting" |
| **Promote the previous site** in Vercel | The old screens work against the new backend: `client` is optional, and a move or cancel from them tells nobody, as before | the same test |
| **The backend's code** | Fix forward. Once a notice exists, the older schema does not know its purposes, and Convex refuses the push. Don't delete rows to make it fit (`docs/operations/05-recovery-runbook.md`) | – |

What went cannot be called back. After any of these, look at Live Jobs for visits marked "In the way", and at the to-dos.
