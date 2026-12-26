# Getting started with commercial cleaning

## Setup

"What do you clean?" already takes several answers. Choosing "Offices and businesses" opens seven optional questions
(`lib/commercial/advice.ts`), each saved as it is answered as a company fact: where they are with commercial work, buildings,
places crews run from, kinds of buildings, shifts, billing, and what would help. No contract is needed to go on.

The advice under them names the smallest plan that covers the answers, says what Operate adds, and lists what isn't available on any plan
yet. It chooses nothing and buys nothing.

## Public pages

`/commercial`, `/residential` and `/short-term-rentals` come from `src/lib/marketing/service-pages.ts`. A test holds their plan lines to the
billing catalog and keeps out what isn't built, Expand's price and promises about how a visit turns out. "Track labor against the
bid" is left out until it exists (phase 4).

Sign-up carries `?clean=<kind>`. This device remembers it, and setup offers it as one button. It never selects anything. Campaign tracking
works as on the other public pages, under the visitor's cookie choice.

They are linked from the homepage's "Who it's for". The footer is as the Owner set it on December 26, 2026.

## Continuing a bid from the public calculator

The calculator still runs in the browser and sends nothing. "Continue this bid in Selestial" is offered once the numbers are the
visitor's own, and says what it sends first.

- Kept: the ten numbers, under a hash of a random key. No name, company, address or email.
- The link carries the key only. It works for 24 hours, once.
- An Owner or Manager confirms which company it goes to. The price is worked out again on the server.
- Unclaimed numbers are deleted by an hourly sweep.

It needs `PUBLIC_FORM_SECRET` on the site and the backend, which the other public forms already use. Without it the button says it
didn't work and the numbers stay on the page.

## Checks

`tests/e2e/service-pages.mjs` opens the pages and the calculator in a real browser.
