# Presenter demo: Recruiter and Marketing scenarios

Code: `convex/lib/presenter/scenarios/recruiter.ts`, `convex/lib/presenter/scenarios/marketing.ts`, with internal
helpers in `convex/presenterRecruiter.ts`. Tests: `convex/presenterRecruiter.test.ts`, `convex/presenterMarketing.test.ts`.

Both scenarios move only through the product's own doors. The applicant's actions go through her own public pages
(careers page, application form, interview link and offer link), using the token the simulated email carried.
Every decision and approval is the presenter's, made as the Owner in the normal interface. **Advance** never
approves anything. On a presenter step it does nothing and says "Your turn: …".

## Before you present

- **Recruiter needs 8 AM to 9 PM Central.** Juniper's quiet hours (9 PM to 8 AM) hold recruiting email, as they
  do for any company. Outside those hours the interview and offer emails wait, and the scenario stops at "Recruiter
  emails her the open interview times". Recruiter's own sending hours are set to every hour of every day for the demo.
- **Email and the Marketing draft need nothing extra.** On the presenter demo every company email is "sent" from
  the reserved `messages@mail.selestial.test` sender into the demo outbox (`convex/lib/email/senders.ts`), and
  Marketing's writer answers with the prepared draft (`convex/lib/presenter/marketingDraft.ts`, handed over by
  `lib/marketing/drafter.ts`), labelled "Prepared demonstration draft (no AI model was called)".

## Recruiter: from an application to a new hire in onboarding

**What the reset seeds** (dataset.ts `APPLICANTS`, all through the product's doors):

| Applicant | Where they are |
| --- | --- |
| Hannah Lowe | Invited, after Rosa's referral; hasn't opened the application yet |
| Diego Alvarez | Started on the careers page, saved part of the form |
| Tasha Greene, Fatima Siddiqui, Luis Herrera, Jordan Blake | Submitted and screened (shown as **Screening**) |
| Brianna Scott | Interview booked for Thursday 10:00 (the Owner set it, by phone) |
| Maya Thompson | First interview held 3 days ago ("hold"); a second interview requested |
| Kofi Mensah | Interviewed yesterday, strong references: decision pending |
| Grace Liu | Offer approved by the Owner and sent; waiting on her answer |
| Elena Petrova | Accepted her offer; in onboarding |
| Andre Dubois | Withdrew; took a full-time role (shown as **Withdrawn**) |

The role is House Cleaner (contractor, 48% of each job, Central and South Austin). It is open on Juniper's
careers page, and the Owner has open interview times on the next working day from 9:00 to 17:00.

Interviews that already took place can't be booked through any door, because a time can only be reserved in the
future. `presenterRecruiter.interviewHeld` writes them the way booking leaves them. The interviewer's notes then
go through the normal Interviews door.

**Click order.** Each run brings a new applicant (Camila Reyes, then Owen Fletcher, and so on).

1. **Start scenario.** The role is open on the careers page. Say: "Someone is about to apply from our website."
2. **Advance** (outside event): Camila applies on `/apply/<handle>/<role>` and submits the form. Recruiter screens
   it right away, so the same click also shows "Done: Recruiter screens the application".
   Open **Recruiter › Applicants**, then Camila. Say: "Recruiter checked each answer against our published
   criteria. It shows the evidence, gives no score and decides nothing."
3. **Your turn:** click **Interview** on her application.
4. **Advance**: Recruiter has emailed her the open times. Show the email in the **Outbox**.
5. **Advance** (outside event): she picks the first time from her link, and the interview is confirmed.
   Open **Recruiter › Interviews**.
6. **Your turn:** record the interview (attended, notes, **Advance**). Then on her application, click
   **Make an offer**.
7. **Your turn:** in **Recruiter › Offers & Agreements**, click **Draft the offer**. Pay and worker type come from
   the role's approved terms. Add the start conditions, then click **Ask for approval to send**.
8. **Your turn:** open **Approvals** and read exactly what will be sent, and to whom. Click **Approve**. Say:
   "No setting lets Recruiter send an offer by itself."
9. **Advance**: the offer email goes out. Show it in the Outbox; it carries her own offer page.
10. **Advance** (outside event): she taps **Accept** on her offer page. Recruiter hands her to onboarding.
    Open **Recruiter › Onboarding readiness**. Say: "Accepting signs nothing and makes nobody ready for work.
    Dispatch can't offer her visits until I approve her readiness."

The scenario ends at the onboarding handoff. Approving readiness is not part of it.

**If something goes wrong**

- "Still working: Recruiter emails her the open interview times" doesn't clear:
  - Check the time: is it within 8 AM to 9 PM Central?
  - Read the email's problem text in the Outbox: it says why it is waiting.
  - Check whether every interview time was used up. If so, add times in **Recruiter › Interviews**, then press
    **Advance**.
- "Every sample applicant has already applied in this run": reset the demo. The pool holds 10 new applicants per reset.
- You pressed Advance before acting: nothing moves. Do the step it names, then press Advance again.
- To start over: **Restart scenario** brings the next new applicant. Earlier ones stay where they were.

## Marketing: a campaign package, approved and launched by hand

**What the reset seeds**:

- **Marketing's Playbook:** goals, Juniper's service area and cities, voice, words to avoid, a $900 monthly
  budget, discount limits, a 10-minute first reply, and the website `https://juniper-cleaning.example.com`.
- **One confirmed claim:** "Not happy with a room? Tell us within 24 hours and we re-clean it free."
- **An earlier campaign**, "Recurring home cleaning · Google Search (demo data)". The Owner wrote and approved it,
  and launched it by hand 30 days ago with the fictional campaign id 2026110801. Its launch note starts with
  "Demo data:". It has 15 days of results typed in by hand, all example figures. Nothing was read from an ad platform.

**Click order**

1. **Start scenario.** Any campaign from an earlier run is ended and archived. The Owner opens
   "Weekday deep cleans · Central Austin" (Google Search, ZIPs 78701–78705), prefilled from Juniper's records,
   and asks Marketing to draft it.
2. **Advance:** "Done: Marketing drafted the campaign". Open the campaign. Walk through the stages:
   - the audience is described by need and place, never by personal traits;
   - the offer shows the price online first;
   - there are 8 headlines of 30 characters or less, and keywords;
   - the Sales note.

   Point at the version note: "Prepared demonstration draft (no AI model was called)." Say: "It may only claim
   what we confirmed. Here, that's our re-clean guarantee."
3. **Your turn:** click **Approve version N**. Say: "Approving launches nothing. It builds the package."
4. **Advance:** "Done: The launch package is ready". Show the package: ads, keywords, budget, and the tracking
   link with the campaign's code.
5. **Your turn:** say you would now create it in Google Ads yourself. Under **After you launch it, tell Selestial**,
   paste a made-up campaign id (for example `2026120801`) and click **I launched it**.
6. **Advance:** the scenario is complete. The campaign shows **Launched**, with platform status
   "not connected". Selestial never reached Google.

**If something goes wrong**

- "Marketing's draft did not finish: The draft could not be written…": this backend is not running as the presenter
  demo (check Readiness › Simulated services). The run charged nothing.
- "Marketing has drafted 20 times in the last day": this is the product's daily cap. Reset the demo, or show the
  earlier run's campaign from **Campaigns › Archived**.
- Approval is refused with a list of problems: an edit you made has broken a rule (headline length, an
  unconfirmed claim). Fix what it names, or **Restart scenario** for a fresh draft.
