# What things are called

One name per feature, everywhere a person can read it: the sidebar, the page title, the breadcrumb, Settings, buttons,
error messages, emails, Chat and the help pages. `src/lib/app/names.test.ts` fails when a title or a direction
("Settings › …", "Recruiter › …") uses a name the app doesn't have.

The names come from two lists in code. Change a name there first, then here:
`src/lib/app/navigation.ts` (the sidebar and each agent's tabs) and `src/lib/app/settings.ts` (Settings).

| Say | Not | Address | What it is |
| --- | --- | --- | --- |
| **Connected apps** | Integrations, Connections | `/app/settings/connected-apps` | The apps Selestial works with for a company. One of them is "an app" or "a connection". The public website may still say "integrations". |
| **Booking form** | Booking experience | `/app/agents/sales/booking-forms` | What an owner builds and publishes under Sales. The *page* a customer opens, its web address included, may be called the booking page. |
| **Playbook** | Setup, Hiring setup, Care setup, Adjust strategy | `/app/agents/<agent>/playbook` | The rules one agent follows. Every agent has exactly one: "Recruiter's Playbook". |
| **Set up with Recruiter** | Hiring setup | `/app/agents/recruiter/setup` | The conversation that prepares a first role, application form and messages. What it saves is in Recruiter's Playbook. "Your hiring setup" may describe what it prepares, never a place to go. |
| **Set up your company** | Onboarding | `/app/setup` | What a new owner does first. *Onboarding* is only for a new cleaner. |
| **Client** | Customer (as the name of the record or its page) | `/app/clients` | A person or business in the company's records, prospects included. |
| **Customer** | | | Plain English for the people a company cleans for, when no record or page is meant ("so customers can book it themselves"). |
| **Cleaner** | Team member, Personnel | `/app/cleaners` | Someone who cleans. People who use the office app are the **office team**. |
| **Conversations** | Calls & messages | `/app/agents/<agent>/conversations` | The texts and emails an agent handles. In Prospector's five views its tab is called **Replies**. |
| **Services** | Services & pricing | `/app/services` | What the company sells and what it costs. |
| **Plan & usage** | Billing, AI & usage | `/app/settings/billing` | The company's Selestial plan. Money from clients is **Revenue** (`/app/finance`). |
| **Email & texting** | Messaging, Compliance | `/app/settings/messaging` | Who messages come from, carrier registration, quiet hours and consent wording. |
| **Agent permissions** | Agents, Controls | `/app/settings/agents` | What each agent may do on its own, and pausing one. |
| **Company profile** | Business, Business & hours | `/app/settings/business` | Name, time zone, service area and booking hours. |
| **Privacy & data** | Data rights, Trust & compliance | `/app/settings/compliance` | Exporting, erasing and deleting what the company holds. |
| **Performance** | Reports, Insights | `/app/reports` | How the company is doing. |
| **Company knowledge** | | `/app/knowledge` | What the company has written down. The sidebar says "Knowledge", under Library. |

## Titles

- A sidebar or Settings page is titled with its name: "Clients".
- A page under an agent says whose it is: "Playbook · Recruiter".

## Changing a name or an address

1. Change it in `navigation.ts` or `settings.ts`, then in this table.
2. Moving a page? Add the old address to `src/lib/app/moved-pages.ts` and leave a page there that uses `forward`.
   Old addresses are in emails, notifications and bookmarks, so they keep working, with everything after the `?`.

Some addresses still carry an older word (`billing`, `messaging`, `business`, `compliance`, `finance`, `reports`,
`customer-care`). The name on screen is right; the address is only changed together with a redirect.
