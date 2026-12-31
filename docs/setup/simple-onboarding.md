# Simple onboarding (December 25)

One question to a screen, with a drawing that shows where it stands. It replaces the forms and the side panel in
[full-platform-onboarding.md](full-platform-onboarding.md); what is saved, checked, bought and built is unchanged.

| Screen | Address | What it asks |
|---|---|---|
| What should your team help with? | `?step=outcome` | Which agents. Their own words are optional, folded under it. |
| What's your website? | `?step=essentials&part=website` | An address, or "I don't have a website". One of the two is needed. |
| Where are you based? / Is this right? | `part=place` | Place, name and time zone, shown to confirm when known. |
| What do you clean? | `part=kinds` | Six pictures. |
| Each agent's questions | `?step=context` | One at a time, the first agent's first. Only its own can hold up Continue; "Do the rest later" leaves the others open. |
| Here's what they'll make | `?step=build` | A sheet for each agent, then the plan when one is needed. |
| Your team is setting up / You've got a team | `?step=result` | One button, to the first thing ready. |

Recruiter asks five things: hiring now, which role, how many, on what terms, and pay (with the amount on the same screen).
Days, how often they're paid, who cleans across the business and where applicants come from are marked `afterDraft`
(`convex/lib/setup/path.ts`): they are finished on the draft itself, and still kept if the Owner says them in their own words.
A company with Recruiter only has its own setup in this same frame: docs/recruiter/13-purchase-onboarding.md.

The browser's Back goes one screen at a time inside "Your company". Between questions, use Back on the page.

## The website

`convex/setupWebsite.ts` starts a read; `lib/setup/readSite.ts` walks the site, `crawl.ts` decides which pages and in what
order, `website.ts` takes facts from them.

- **Finding pages:** robots.txt's sitemaps, the usual sitemap addresses, sitemap indexes, and every link on every page read,
  however deep. One address is one page: "www.", a trailing slash, a query or a fragment don't make another.
- **Limits:** 200 pages, six at a time, six minutes. Service, price, question, policy, area and about pages take turns first,
  so hundreds of town pages can't crowd them out. Reaching the limit is said on screen.
- **Left alone:** other sites, files, sign-in, account and cart pages, and what robots.txt disallows.
- **Getting in:** "www." and http are tried when the bare address doesn't answer. A Google Site is read under its own path. A
  social profile is refused, with "I don't have a website" suggested.
- **Can't be read:** a site that turns us away, or that builds its words in the browser, says so in those words.
- **Safety is unchanged:** every address must resolve to a public host, redirects stay on the site, pages are data and never
  instructions, and nothing found is used until the Owner presses "That's right".

**What the agents get.** Confirmed facts reach every agent as before. The services the site names (`services.offered`) decide
which service drafts are prepared. Up to 12 useful pages become drafts in Company Knowledge when the workspace is built
(`teachFromWebsite`): no agent uses one until a person approves it. Without a website, agents are told to use the company's
Selestial booking and quote pages when a link is needed.

**Tried on real sites (December 25), rules only, no model:** novaracleaning.com 22 of 22 pages in 4 seconds; tidycasa.com 115
of 115 in 7; maidthis.com 200 of about 1,700 in 32.

## Not checked

The model's reading of these pages against the live API, a real account, Safari, Firefox or a physical phone.
