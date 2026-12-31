# Getting it done in chat (December 30, 2026)

Asked for something in chat, an agent used to stop and name a page: no service, no property, a detail missing on the lead,
a permission off. A person asked for the same thing on that page and it worked. The Owner asked for that to end: whatever
a person can do on a screen, they can ask for in Company Chat or in any agent's own chat.

## How

`convex/chatScreens.ts` lists the screens' own writes that chat may run. `companyMutation` (`convex/lib/builders.ts`) keeps
each write callable as a known member, so chat runs **the same function** with the same role, area, plan and branch checks.
There is no second way to write a record. Tools reach it through `perform` and `rehearse` in `convex/lib/chat/screens.ts`.

- Each write is its own transaction: refused half way, it leaves nothing behind, and chat says why.
- A **rehearsal** does the write and undoes it. A preview uses it, so nobody approves something that would then be
  refused, and prices, crew and message words in the preview are the server's own.
- An agent's own chat offers every one of these through `use_app_action`, with the same approval.

| Tools | File |
|---|---|
| `add_client` `update_client` `save_property` `add_lead` `update_lead` `add_cleaner` `set_cleaner_availability` `update_task` `update_care_request` | `recordTools.ts` |
| `book_visit` `move_visit` `cancel_visit` `change_visit_crew` `change_recurring_plan` | `visitTools.ts` |
| `create_invoice` `send_invoice` `send_payment_reminders` `record_payment` `log_expense` | `moneyTools.ts` |
| `agent_permissions` `set_agent_permission` `pause_agent` `resume_agent` `set_service_area` `set_business_hours` `turn_on_business_email` `record_message_permission` `set_agreement_signers` `remind_signers` `set_role_pay` `send_job_application` `add_interview_times` `list_marketing_posts` `approve_marketing_post` `ask_visit_feedback` `invite_client_back` | `controlTools.ts` |
| `list_integrations` `request_integration` | `integrationTools.ts` |

`edit_service_draft` also takes a person's answer that a template's amounts are right (`amountsConfirmed`) and that the
company has what the service needs (`confirmRequirements`). Before, a service started from a template in chat could never
be published from chat.

## What waits for approval

Anything that messages someone outside, moves or records money received, cancels, changes a company setting or lets an
agent do more: the person approves the exact preview, and a change to the record after that asks again. Keeping a record at
the person's request (a client, a lead's details, a draft invoice, an expense) is done at once. So is pausing an agent.

## What stays a rule

These are not blockers to clear: a STOP, or messaging someone who never agreed (chat records an agreement only from what
the person says, `record_message_permission`); quiet hours; hiring decisions and rejections; who may see pay; money for
anyone but the Owner; authorizing ad spend; signing in to another service; access codes, which never enter chat.

## Adding one

List the screen's function in `chatScreens.ts`, write the tool, and classify it in `convex/chatToolCoverage.test.ts`. A
function that needs a fresh sign-in or reads the caller's identity must not be listed: chat has no sign-in to show.
Tests: `convex/screenTools.test.ts`.
