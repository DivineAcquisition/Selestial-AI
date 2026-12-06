# Presenter demo: the Juniper dataset

`convex/lib/presenter/dataset.ts`, built into a fresh company by every reset (`lib/presenter/seed.ts` and each
scenario's `seed`). Version: `SEED_VERSION` (bump it whenever the dataset changes; readiness flags a run built
from an older one).

Everything is invented. No record comes from Novara, Instant Shine or any other customer.

- **Company**: Juniper Cleaning Co., Austin TX, America/Chicago. Mon–Sat 8:00–20:00, Sun 10:00–16:00 (rental
  turnovers). Ten Austin ZIP codes.
- **Services** (published through Services): Standard home clean and Deep clean (priced by bedrooms and
  bathrooms), Office clean and Rental turnover (fixed).
- **Cleaners** (8): contractors and employees with skills (deep clean, commercial, turnover), areas, weekly
  hours, pay (share or hourly), and permission for work texts.
- **Clients** (30): 20 homes, 6 offices and commercial sites, 4 short-term rentals; weekly, every other week,
  monthly and one-time cleans; each with a property and permission for visit texts.
- **Applicants** (12) at every hiring stage (Recruiter's seed).
- **Schedule**: 28 days of history and 14 days ahead, relative to the reset's day on the company's clock. Past
  visits are completed with the regular cleaner's acceptance, check-in and report; visits older than yesterday
  are reviewed. Upcoming visits are accepted by the regular cleaner.
- **Money**: invoices for reviewed visits in the last two weeks; most paid (manual payments labeled "Demo data:
  simulated payment"; no money moved), the newest open.
- **Sales**: five deals the Owner runs by hand, one in each stage (new, qualifying, quoting, won, lost).
- **Hiring**: one open House Cleaner role with interview times; 12 applicants at their stages; two offers (one
  sent, one accepted) and one new hire in onboarding.
- **Quality**: a published home standard; four recent visits reviewed against it with synthetic photos; one open
  request for a missing after photo.
- **Marketing**: the Playbook, one confirmed claim, and one earlier campaign launched a month ago with example
  results. Its name, launch note and results say "demo data".
- **Conversations**: once the company is ready, three clients text in (a supplies question, a thank-you with a
  request, an arrival-time question). Care answers them live, so Care → Requests and the follow-up tasks are real.

Not in the dataset yet: signed or unsigned service agreements (signing needs a signature provider or an uploaded
signed copy), and quotes or proposals other than the ones the Sales scenario makes.

Contact details: phone numbers are in the 555-0100–0199 range reserved for fiction (+1 512 clients, +1 737
cleaners, +1 254 applicants, +1 254 555-0150–0199 for demo companies' own numbers); email addresses are on
`example.com`, which cannot receive mail.

`convex/lib/presenter/dataset.test.ts` checks the dataset hangs together: every client's regular visit fits
its cleaner's skills, area and hours, and the business hours.
