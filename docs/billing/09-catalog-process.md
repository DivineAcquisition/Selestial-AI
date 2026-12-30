# Changing Selestial's Autumn catalog safely

`atmn push --yes` makes Autumn match `billing/autumn.config.ts` exactly. Any plan left out of the file is removed
from Autumn, and a changed price changes what subscribers are billed. Selestial therefore never pushes without the
steps below.

## The one source

`billing/catalog.plan.ts` is the planned catalog as plain data, versioned by `CATALOG_VERSION`. It is built from
the app's own plan-to-agent mapping (`convex/lib/billing/catalog.ts`). `autumn.config.ts` only translates it for
`atmn`.

Every commercial value is approved and in code: plan prices, included credits (Essentials 1,500, Operate 5,000,
Expand 7,500, Recruiter 500) and the four credit packs. The sandbox may override included credits through the environment
(`billing/sandbox.env.example`). A pack's price is never edited in place: a new price is a new plan id.

Retired items that still exist live stay listed: `agent_team_coordinator`, and the `agent_quality` bonus on
`operate_early`.

## Steps

1. **Drift check (read-only):**

   ```
   AUTUMN_SECRET_KEY=… SELESTIAL_ESSENTIALS_CREDITS=1500 SELESTIAL_OPERATE_CREDITS=5000 SELESTIAL_EXPAND_CREDITS=7500 node scripts/billing-catalog-check.mjs
   ```

   It lists additions, changes and blocking problems. It exits 1 on any of these:
   - a deletion;
   - an in-place price edit;
   - sandbox test values (`SELESTIAL_CATALOG_VALUES=sandbox`) with a live key.
2. **Preview:** `cd billing && npx atmn push` with the same environment.
3. **Review:** a person reads steps 1 and 2. Price changes are never edits. Make a new plan id (or a new Autumn
   version) and migrate subscribers only with an explicit, approved plan. Autumn's dashboard has "Migrate
   customers"; fixed-price changes apply from the next cycle.
4. **Apply:** `cd billing && npx atmn push --yes`, then run step 1 again. It should report no changes.
5. Bump `CATALOG_VERSION` and record what changed in the billing docs.

To retire a live plan or feature, archive it in Autumn's dashboard after checking that no subscription or invoice
names it. Then remove it from `catalog.plan.ts`.

## Next run (Recruiter $69, decided December 30, 2026)

Catalog `2026-12-30.1` changes one live price: `recruiter` from $49 to $69 a month. Its 500 credits, and the $39
introductory month (`recruiter_intro`), stay as they are. Checkout charges what Autumn holds, so change it once this code
is live, not before: until both are done, the site and the charge disagree.

1. Merge the code and wait for the production release.
2. Count the customers on `recruiter` and `recruiter_intro` again. On December 30, 2026 there were none on either, so the
   plan can be updated in place. If someone is on `recruiter`, Autumn keeps them on their version at $49, and HQ would
   count them at the list price. Someone on `recruiter_intro` was told "$39, then $49": decide what they pay first.
3. `plans.update` for `recruiter` only: price 69, its items unchanged. Never a push: the drift check refuses an in-place
   price edit.
4. Check: the drift check reports no changes. Then move this section to "Last run".

To undo: set `recruiter` back to $49 the same way, and revert the code.

## Last run

December 30, 2026, against live Autumn, at the Owner's request: `operate_early_249` created with `plans.create`, the
early-user price of Operate at $249 a month for new companies. Same group, features and 5,000 credits as `operate_early`,
which stays at $199 for the three companies in their free trial on it. Every other plan and every customer's plan read the
same before and after. It had to exist before the code that sells it was released.

The same day, in live Stripe, the seven products Autumn made (Launch, Operate, Operate (early-user), 185 credits, Selestial
Credits, Messaging funds, Messaging balance) were given descriptions. Autumn doesn't send its own plan descriptions to
Stripe, so a product it makes later (Recruiter, the $249 plan, other credit packs) needs one added after its first checkout.
They name no price, but Launch's and Operate's name agents and credits: change them when those change.

### December 28

December 28, 2026, against live Autumn (catalog `2026-12-28.1`), at the Owner's request: `feature_advanced_workflows` added
to `operate` (version 2), `operate_early` and `operate_founding_partner` (version 1), matching the app, which already gave
Operate workflows. Each was a `catalog.update` with `versioning: "existing"` and `skip_deletions: true`, one plan at a time,
sending the live items unchanged plus the one feature and no price. `catalog.preview_update` came first each time and showed
one added feature, no price or allowance change, no new version and no migration. `operate_early` has two subscriptions in
their trial; every customer's record read the same before and after. NovaraCleaning stays on `operate` version 1, which
doesn't list the feature; the app reads its access from the plan, so it has workflows.

Later the same day, at the Owner's request, `agent_quality` was added the same way to `operate` (version 2) and
`operate_founding_partner` (catalog `2026-12-20.1`; `operate_early` already had it). Customers' records again read the same
before and after, and the drift check reports no changes.

From a cloud session the check needs `NODE_USE_ENV_PROXY=1`, and `AUTUMN_SECRET_KEY` set to a placeholder that starts with
`am_sk_live_`: the environment's network adds the real key.

### December 19

December 19, 2026, against live Autumn (catalog `2026-12-18.2`), with the Owner's approval: `agent_prospector` added to
`operate` (version 2), `operate_early` and `operate_founding_partner` (version 1), the three lines the December 18 drift
check had left. `plans.update` sent each plan's existing items unchanged plus Prospector, and its price unchanged; each
was updated in place, and no migration was drafted. The drift check then reported no changes. Then, with the Owner's
approval, the one Operate subscription (the Owner's test company, on Operate version 1 with its own item changes) got
`agent_prospector` the same way as on December 15: `billing.update` with `customize.add_items`, `no_billing_changes: true`
and `proration_behavior: "none"`, after `billing.preview_update` showed $0, no invoice, no usage reset and no
processor change. It returned no payment link. Its flags now match the `operate` plan exactly; credits untouched
(5,000 a month, same reset date). The app already gave it Prospector: it reads agent access from the verified plan.

### December 18

Against live Autumn (catalog `2026-12-18.2`), with the Owner's approval: Recruiter $49 and 500
credits (was $39 and 650), the Recruiter introductory month $39 and 500 (was $29 and 650), Expand $699 and 7,500 (was
$499 and 10,000). `plans.update` set each price and allowance; none of the three had a subscription, so each was updated
in place (still version 1). The code was merged first (#361); the Owner asked for Autumn before its production build
finished. The drift check then reported no price or allowance change. Its only remaining lines are Prospector on
`operate`, `operate_early` and `operate_founding_partner`, planned with Prospector's release and left for the Owner's
approval. The one Operate subscription (the Owner's test company) stays on Operate version 1.

### December 17

December 17, 2026, against live Autumn (catalog `2026-12-17.1`), with the Owner's decision: Launch (`essentials`) $149
(was $129) and Operate $349 (was $299); credits unchanged; the early-user price stays $199 for 12 months, then $349.
The site changed first (deployed 16:17 UTC); then `plans.update` set each price. Operate had one subscription (granted
without billing, nothing charged), so Autumn made Operate version 2 and left it on version 1; Launch had none and was
updated in place. The drift check then reported no changes, and `billing.preview_attach` showed $149 and $349 for a
company with no plan. A price change is a `plans.update`, never a push: the drift check still refuses an in-place edit.

### Before

December 15, 2026, against live Autumn, approved by the Owner. No catalog change; one migration run and one subscription
corrected.

- **Migration `operate-update-7zx`** (from the Prospector push below): a dry run (`migrations.run` with `dry_run`)
  matched 0 customers, then the live run matched 0 and changed nobody. Autumn now lists it as run. The "one customer"
  in the push preview was the count on the plan, not a customer the migration's filter (`operate` version 1, not
  custom) selects.
- **The one live Operate subscription** (`company_kx72rbwxp32esrg80gj0hav15d8jg3t5`) carried an older copy of Operate's
  items: Sales, Recruiter, Dispatch and Retention only. `billing.update` added `agent_customer_care`, `agent_marketing`,
  `feature_creative_studio` and `feature_client_triage` with `customize.add_items`, `no_billing_changes: true` and
  `proration_behavior: "none"`. `billing.preview_update` showed $0, no invoice and no usage reset before it was applied;
  `billing.update` returned no invoice and no payment link. Its flags now match the `operate` plan exactly. Credits were
  untouched (5,000 a month, same reset date). Nothing changed in the app: it already read the company's plan as Operate.
- **Customised subscriptions:** that subscription now carries its own item changes, and migrations whose filter says
  "not custom" may skip it. After any later change to Operate's items, check it by hand (`customers.get` with
  `expand: ["subscriptions.plan"]`) against the plan.
- **Migration `operate-update-jg3`** (drafted by an earlier Operate push, before Prospector left Operate): a dry run
  matched 0 customers, then the live run matched 0 and changed nobody. Autumn now lists it as run. It would have
  *added* `agent_prospector` (with `agent_customer_care`, `agent_marketing` and `feature_creative_studio`) to
  non-custom Operate subscriptions, which no longer fits the plan: never re-run it. No drafted migration is left.

How to run a migration Autumn drafted after a push (`migrations:write` scope):

1. `POST /v1/migrations.list` to see each draft and how many customers its filter matches now.
2. `POST /v1/migrations.run` with `{"id": "<migration>", "dry_run": true}`, then `POST /v1/migrations.runs.list` and
   `POST /v1/migrations.item_events.list` (`{"migration_id": "<migration>"}`) to read what it would change.
3. `POST /v1/migrations.run` with `{"id": "<migration>"}` (add `only` or `limit` to try a few customers first), and
   read the same two lists for the result.

### December 14, 2026 (Founding Partner)

December 14, 2026, against live Autumn (catalog `2026-12-14.1`), with the Owner's go-ahead. The drift check listed one
addition, `operate_founding_partner`, and no changes, deletions or price edits. `atmn push --safe --yes` created it:
"Operate (Founding Partner)", no price, Operate's agents and features, 5,000 `selestial_credits` a month
(docs/billing/13-founding-partners.md). The drift check then reported no changes.

### December 14, 2026 (Prospector off Operate)

Earlier the same day, against live Autumn (recorded as catalog `2026-12-14.2`), approved by the Owner. The drift check
listed five changes and nothing blocking: `agent_prospector` leaving `operate` and `operate_early` (Prospector is on
Expand only), and `feature_client_triage` joining `operate`, `operate_early` and `expand`. `atmn push --yes` applied
them. Autumn made a **draft** migration (`operate-update-7zx`, one Operate customer) to move existing subscriptions to
the new plan items; it was left as a draft at the time, so no live subscription was changed. The app decides access, not
Autumn's flags: Prospector is refused on Operate in the app either way. A second drift check reported no differences.
The draft was run on December 15 and matched no one (above).

Enterprise plans (`enterprise_*`, one per company, made by the app when staff offer a contract) are not in this file.
The drift check skips them and warns that a full push would delete them: once any exists, push with `--safe` for
additions, and make other changes to existing plans one at a time.

### December 14, 2026 (Launch)

December 14, 2026, against live Autumn (catalog `2026-12-13.1`). The Owner directed going live without the sandbox step.
The drift check listed `essentials` and `feature_client_triage` as additions, and `feature_client_triage` joining
`operate`, `operate_early` and `expand` as changes; no deletions or price edits. `atmn push --safe --yes` (create-only)
created `essentials` ("Launch", group `selestial`, $129 a month, 1,500 `selestial_credits` a month, Sales, Recruiter,
Dispatch, `feature_client_triage`) and the `feature_client_triage` feature. The three changes to existing plans were
skipped on purpose (the app decides access, not Autumn's flags) and the drift check still lists them.

Checkout check: a throwaway live customer was previewed at $129 for Launch and attached with no card, which returned a
live Stripe Checkout session; the customer was then deleted in Autumn and Stripe. Nothing was charged.

### December 10, 2026

Against live Autumn (catalog `2026-12-10.1`), with the Owner's go-ahead. The drift check listed one
addition, `recruiter_free`, and nothing blocking. `atmn push --safe --yes` (create-only: no updates, no deletions)
created it: group `selestial`, no price, `agent_recruiter`, 150 `selestial_credits` a month. The drift check then
reported no changes. `atmn` is installed with `npm i --no-save atmn@2.0.360`, and Node needs `NODE_USE_ENV_PROXY=1`
behind a proxy.

### Earlier

December 8, 2026, against live Autumn with the approved values (catalog `2026-12-08.1`). No blocking problems:
no deletions and no in-place price edits. Nothing was pushed.

- **New plans:**
  - `recruiter` and `recruiter_intro` (650 credits);
  - `credit_pack_10`, `credit_pack_25`, `credit_pack_50` and `credit_pack_100`.
- **New features:** `agent_prospector` and `feature_custom_domain`.
- **Item changes:**
  - Operate and `operate_early` gain Marketing, Care, Prospector and Creative Studio, which the app already
    grants on Operate.
  - Expand gains Prospector and custom domain.
