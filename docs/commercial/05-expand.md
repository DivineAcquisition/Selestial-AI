# Expand's commercial extensions

Phase 5. **Built and tested, not released.** Four features, all for Expand only and all `built: false`:

| Feature | What it is | Where |
| --- | --- | --- |
| `commercial_supplies` | Site stock, a storeroom, equipment and work orders | Clients › Supplies, and each building's Getting in page |
| `commercial_portal` | A private page for a client's contact | `/c/facility/…`; access is given on the client's Overview |
| `commercial_commitments` | Response and resolution times from the contract | The contract's page |
| `commercial_portfolio` | Sites beside each other for a month | Clients › Portfolio |

Branches and the Supervisor role are phase 6.

## Release

While a feature isn't released, the server refuses every write on every plan, its panels and links aren't drawn, its two pages say it isn't available
yet, and a portal link opens nothing. The plan comparison and public pages don't mention any of them. Settings › Billing, inside the workspace, lists them under
Expand as "Included when available", like every other unreleased feature.

- **To try them:** on a backend whose billing is connected to Autumn's **sandbox**, set `UNRELEASED_FEATURES` to a comma-separated list, with a test
  company on Expand. The setting is ignored with a live billing key.
- **To release one:** change its `built` to `true` in `convex/lib/billing/catalog.ts` and deploy. Add its row to the plan comparison
  (`convex/lib/subscriptions/plans.ts`) in the same change. Each can go alone.
- **To withdraw one:** set `built` back to `false`. Records stay. Clocks already running still warn, and portal access can still be ended.

## Rules

**Supplies and work orders**
- What is on hand is the sum of its moves: delivery, use, transfer, count. It never goes below zero. Pressing twice records once.
- **A purchase is counted once.** It is one expense in Finance. No move creates an expense.
  - A delivery straight to a site is the purchase filed against that site. The Owner matches the two. Until then the site's month has no margin.
  - A storeroom purchase is overhead. A site is charged when the storeroom sends it something, at the unit cost known that day.
  - A purchase filed against a site can't be matched to a storeroom delivery, because the site would pay twice.
- What a client supplies costs nothing and can't be moved elsewhere. An unknown unit cost is never zero.
- Low stock opens one task and closes it when it is restocked. A restock already asked for isn't asked for again.
- Anyone in the office asks; an Owner or Manager approves. Approving buys nothing.

**Portal**
- A contact sees only the sites chosen for them, and only the sections chosen. A site added later isn't included.
- **A report, agreement or invoice that also covers another site is left out whole.**
- The link is checked on every call, together with the contact, client, sites and plan. Changing the address, the site or the visit opens nothing else.
- Never shown: pay, costs, margins, internal notes, door codes, cases, or an inspection that hasn't gone out in a report.
- Reports appear only after a person sent them. Invoices only once issued.
- A request becomes one request in Care. Door and alarm codes are refused. It orders, prices and promises nothing.
- The Owner alone can share invoices and agreements. Access ends at once when it is ended, replaced or expired, or when the contact is archived.
- Selestial sends the link to nobody.

**Commitments**
- Only times the Owner enters from the contract count. A time left empty has no deadline, so nothing can be late for it.
- Response and resolution are separate, and so are usual and urgent requests. Time is counted in the agreed hours, on the contract's clock.
- The clock can stop while waiting for the client. After a reopening, the time it was resolved doesn't count. Late stays late.
- A person's message or call through Care counts as the response. Any other answer is recorded by hand. An automatic message counts only if the contract says so.
- One task warns before a deadline and says when it has passed, naming the building's supervisor. Every step is kept with its time.
- Requests opened before the times were recorded aren't judged by them.

**Portfolio** (Owner only)
- Uses the same code as the contract's own page, and links to it.
- Totals say how many sites they are complete for. One undivided price is counted once, under its client, and never guessed for a site.
- Margins include only sites whose hours and costs are all known.

## Who can do what

| | Owner | Manager | Office |
| --- | --- | --- | --- |
| Record deliveries, uses, transfers and counts; ask for a work order | Yes | Yes | Yes |
| Choose what is kept, edit equipment, approve work orders | Yes | Yes | No |
| Unit costs, matching purchases | Yes | No | No |
| Give portal access | Yes | Yes, without invoices or agreements | No |
| Enter a contract's times | Yes | No | No |
| See the times, record an answer | Yes | Yes | Yes |
| Portfolio | Yes | No | No |

## Data and rollback

New tables: `supplyItems`, `siteSupplies`, `supplyMoves`, `siteEquipment`, `workOrders`, `portalGrants`, `portalRequests`, `serviceCommitments`,
`commitmentClocks`. A care request can now come from `portal`, and an event can name a `portal_contact`. No existing record is rewritten. Before anyone uses these
features the code can be reverted freely. Afterwards, records with the new values must be removed first.

No new AI work, so no credits. The added running cost is database reads and one check every 5 minutes for deadlines.

## Limits

- "City" stands for region until branches exist (phase 6).
- Public holidays aren't taken out of the agreed hours.
- A reply written in the Inbox isn't recognized as a response by itself: press "We answered them".
- The link works like a key: anyone who has it can open it. Ending it or making a new one is the remedy.
- The portfolio works out each site separately, up to 200 contracts. Large portfolios haven't been timed on a live backend.
- Screens: [supplies](screens/expand-supplies.png), [portal](screens/expand-portal.png), [giving access](screens/expand-portal-access.png),
  [times](screens/expand-times.png), [portfolio](screens/expand-portfolio.png).
