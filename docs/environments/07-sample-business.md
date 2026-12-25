# The sample business

A made-up cleaning company for the sandbox: customers, properties, cleaners, schedules, past visits, balances and work
for all eight agents. It is loaded **by hand** into one company you name. New companies stay empty, so onboarding can
still be tested from the start.

Everything it adds is an ordinary record. It goes in through the same functions the app calls, signed in as the
company's Owner, so it can be edited, moved, converted or cancelled like anything else and it survives a redeploy.

## What it is made of

| Part | Where |
| --- | --- |
| The batch: seven CSV files and `agent-inputs.jsonl`, from a seed | `scripts/sandbox-data/generate.py`, checked by `validate.mjs` |
| The loader | `scripts/sandbox-data/load.mjs` (`core`, `visits`, `ops`, `agents`) |
| The few backend functions the app has no equivalent for | `convex/sandboxSample.ts` |

The seven files go through **Migration**, as one linked import, and its holds stand: imported cleaners start in
onboarding, imported plans and bookings wait for the Owner, past visits are read-only reference and opening balances
are never payable. The loader does not release any of them. The working calendar beside it is made of visits of its
own, for the same customers, staffed by the cleaners who are already ready to work.

The counts are three different things: 593 rows in the files, 126 agent inputs, and the records the app made from
them. Many inputs rightly make nothing: a customer Retention would not write to, or a past visit Quality can't review.

## Where it will run

Only on the sandbox (`SANDBOX=on` and the deployment named in `SANDBOX_DEPLOYMENT`), only for the company's Owner,
and only while nothing can leave: no host in `SANDBOX_ALLOWED_HOSTS`, live AI off and no `TEST_RECIPIENTS`. The backend
checks that on every call, retries included. Elsewhere the functions answer "Not found." `load.mjs` also refuses any key that
is not a `dev:` key, and an address that is not that key's own.

## Running it

Set these in the shell, never on the command line:

- `CONVEX_DEV_URL` and `CONVEX_DEV_DEPLOY_KEY`: the sandbox's backend.
- `SANDBOX_OWNER_IDENTITY`: the Owner's sign-in as JSON, `{"issuer":"…","subject":"user_…","email":"…","emailVerified":true}`.
  The issuer and subject are on the Owner's row in `members`. Everything the loader does is recorded as theirs.

Generate a batch once and keep the folder, outside the repository:

```bash
python3 scripts/sandbox-data/generate.py --seed 861835b93b --customers 80 --cleaners 12 --timezone America/New_York --start 2026-12-24 --out ../sample-batch
```

See what a run would do. It writes nothing:

```bash
node scripts/sandbox-data/load.mjs preview --batch ../sample-batch --company COMPANY_ID
```

Load it, or carry on with a load that stopped:

```bash
node scripts/sandbox-data/load.mjs apply --batch ../sample-batch --company COMPANY_ID --report ../sample-report.json
```

Add today's activity to a company that has it:

```bash
node scripts/sandbox-data/load.mjs day --batch ../sample-batch --company COMPANY_ID
```

`day` closes sample visits that have been and gone, books one visit with a crew and one without, and adds an inquiry
and a customer's message. It does this once per local day. Nothing schedules it: run it when you want it, or put the
command on a schedule of your own.

`status` prints how every input and record ended. `cleanup-preview` counts the records a cleanup would cover. There is no
cleanup command.

## Running it again

Every record is remembered in the event log under its sample key, so running `apply` again adds only what is missing
or failed before. It never edits a record that is there, so what you changed stays changed. One run writes at a time;
a second one is told to wait.

A namespace belongs to the first day it was loaded with. The same seed with another `--start` is refused, because it
would move dates under the same IDs.

## What it does not show

- Nothing is sent, so messages read "not sent", and no applicant is invited.
- No payment is recorded as received and nobody is paid. Invoices are drafts; pay is what Finance calculated.
- Prospector's businesses are in a draft campaign with no research. Marketing's campaigns are drafts with no results.
- Dispatch inputs that name an imported booking are kept as held; a working visit is handled in its place.
