# Getting-started lessons: review notes

For Selestial staff. The customer-facing index and transcripts are in `lessons/`; how the videos are made is in
`videos/lessons/README.md`. Eight of ten so far:

| Lessons | Recorded | State |
|---|---|---|
| 1 and 2 | December 24, 2026 | Live. On December 25 the Owner asked for them to replace the earlier videos of guides 1 and 2 |
| 1, again | December 26, 2026 | Live. Setup was redesigned on December 25; the Owner asked for this one to replace version 2, which was deleted |
| 3 and 4 | December 25, 2026 | Live. The Owner asked for this the same day. Guides 3 and 4 were drafts until then |
| 5 and 6 | December 26, 2026 | Live. The Owner asked for this the same day. Guides 5 and 6 were drafts until then |
| 4 and 6, again | December 27, 2026 | Waiting for review, as version 2. Version 1 is still what owners see |
| 7 and 8 | December 27, 2026 | Live. The Owner asked for this the same day. Guides 7 and 8 are new |

**Lessons 4 and 6 were recorded again on December 27, and version 2 of each waits for the Owner's go-ahead.** On December 26 Cleaners (#448)
and Approvals (#440) were redesigned, so the live version 1 of both shows older screens. Version 2 follows the new ones: Cleaners answers "who
can work", a person's page has Paperwork, Schedule and Pay, and Approvals is a desk of cards. The written steps of guides 4 and 6 already use
the new labels; the transcript in `setup.ts` stays with version 1 until version 2 goes live.

## Where they are

- **Lessons 1 and 2:** in the catalog (`convex/lib/tutorials/catalog.ts`) as the video, steps and transcript of guides 1 and 2,
  published. Files: `public/tutorials/setup-company/v3/` and `public/tutorials/setup-services/v2/`.
- **Lesson 1 opens by itself once for each person,** paused, the first time an Owner lands on Home. Never over setup or another page. The
  server remembers it (`members.welcomeVideoAt`). Until December 26 only the browser did, for each company and video version, so it came back
  on another device, in a private window, for a second company and after every re-recording.
- **Lessons 3 and 4:** in `convex/lib/tutorials/setup.ts`, published, as guides 3 and 4. Files: `public/tutorials/setup-clients/v1/`
  and `public/tutorials/setup-cleaners/v1/`. Owners see them on Clients, Move to Selestial, Cleaners, Home, Help and the public guides.
- **Lessons 5 and 6:** in `convex/lib/tutorials/setup.ts`, published, as guides 5 and 6. Files: `public/tutorials/setup-communication/v1/`
  and `public/tutorials/setup-agents/v1/`. Owners see them on Email & texting, Connected apps, texting setup, Agent permissions, Home and Help.
- **Lessons 7 and 8:** in `convex/lib/tutorials/setup.ts`, published, as guides 7 and 8. Files: `public/tutorials/setup-booking-form/v1/` and
  `public/tutorials/setup-first-booking/v1/`. Owners see them on Booking Forms, Internal Booking, Home and Help.
- **Lessons 4 and 6, version 2:** in `convex/lib/tutorials/lessons.ts`, shown at `/staff/tutorials` only. Files: `public/tutorials/setup-cleaners/v2/`
  and `public/tutorials/setup-agents/v2/`.
- Lessons 9 and 10 will wait for review in `convex/lib/tutorials/lessons.ts`, which shows them at `/staff/tutorials` only.
- If staff ever set the *state* of a guide by hand, that choice wins over the release: check `/staff/tutorials` shows 3 to 8 as Published.
- If staff ever set a media version by hand for either guide, `/staff/tutorials` shows "(set here)". Choose
  **Use the release's media** there, or owners keep seeing that older address.

## How they were recorded

- **In the isolated local environment, not the sandbox.** sandbox.selestial.io is invitation-only and this session had no
  account there, so the company, role and plan in it could not be checked. The recording is the real application
  from this repository, on a throwaway local backend. No message, invitation or charge was made.
- One fictional company, Juniper Cleaning Co. (Austin, Central Time), created on camera in lesson 1. Lesson 2 carries on
  with the same company and its real drafts. Every price, count and status on screen came from the app.
- Pictures are taken after each real click, key and scroll. Waiting for the app is cut out: the build in lesson 1
  takes longer than the film shows, and the narration says "in a few moments".
- **Done off camera:** the company was put on the Operate plan right after it was created, because billing is not
  connected locally. An owner without a plan sees "The plan for what you chose", with prices, on "Here's what they'll make". The film
  doesn't show that part; the narration says it is there.
- **Lesson 1, not shown:** reading a website. The example company has none, so the owner chooses "I don't have a website". What the narration
  says about Read it and That's right comes from the code and docs/setup/simple-onboarding.md, not from a run.
- **Left out of the picture:** the floating shortcuts ("Your team", "Ask Selestial") and the reminder card "1 thing
  left on this draft". They sit over the price being taught.
- The time zone card's second clock (8:00) is an illustration, not a screen from the app.
- **Lessons 3 and 4** carry on with the same company. The sidebar is folded, with the app's own button, so the import fits. The three
  files imported are in `videos/lessons/samples/`. Some address fields are filled between two pictures instead of typed on camera.
- **Lesson 4, done off camera:** Maya Torres was added with **Add manually**, which sends nothing. The working agreement was waived with
  a reason ("Signing on Maya's first day, in person.") and two items were accepted. Version 2 makes Maya active on camera. The film shows the agreement as
  Waived and says it is not a signature. "Called the number. Maya answered." is part of the story: no call was made.
- One line on Maya's checklist is hidden: a note that tax collection isn't set up on the recording copy. Owners don't see it on a
  deployment where it is set up.
- No imported visit was released and no offer was sent. Both lessons stop before that, and say so.
- **Lesson 5, done off camera:** two made-up emails were handed to the app by a local-only function that is not in this repository.
  Priya's went through the receiver for a company's own address (`emailInbound.file`), Marcus's straight to Care's intake
  (`clientCare/intake.receive`), as a connected inbox would pass it on. What the app did next is its own doing: the "Check the sender"
  note, the "Needs you" state, Care's reply, and the refusal to send it.
- **Lesson 5, settings of the recording copy:** the business email domain and the Google sign-in were given values, so "Ready" and "Connect
  Gmail" look as they do where Selestial has finished that setup. The two addresses were put on `mail.selestial.io` for the same
  reason. No mail service or Google account was connected, and the film stops before Google's sign-in.
- **Lesson 6 follows one real decision.** The brief suggested a reply about a recurring price. The app has no such reply waiting for
  approval without a live AI run, so the lesson follows a reminder Recruiter had prepared by itself for Maya. It is approved on
  camera. The app refuses to send it, because texting isn't set up, and the lesson teaches that result. Nothing was sent.

- **Lessons 7 and 8** were recorded on main as of December 26 (e1fdf9ea), after the redesigns above. Both use the booking form setup drafted in lesson 1.
- **Lesson 7, done off camera:** after the form was published on the recording copy, one request was sent through its public page as Dana
  Whitfield, a made-up customer. The narration says so. Services' two unpublished drafts were removed from the form, not deleted.
- **Lesson 7, settings of the recording copy:** booking links use `https://link.selestial.io`, as they do live, and the page's server was allowed to
  reach the local backend, which it refuses without https. The test opens in the same tab instead of a new one. Nothing was published outside the copy.
- **Lesson 8:** "I asked, and it's three bedrooms" and "Dana calls back, and says yes" are part of the story. No call or message was made. The quote, the
  booking, the visit and the closed request are real records on the recording copy.

## Checked in the app

| Claim | How it was checked |
|---|---|
| Setup ends with 7 drafts and 2 decisions, and Home lists the same 9 | Seen on both screens in the same run |
| The area field doesn't limit who can book; ZIP codes do | The field's own help text; ZIP codes are in Company profile |
| 3 bedrooms, 2 bathrooms: $120 + 2 × $20 + 1 × $25 = $185 | Preview and "How it adds up" |
| Base price $130 gives $195; inside the oven makes it $230 | Preview, with one line added and the first unchanged |
| Four customer rows: 3 created, 1 matched; every row accounted for | The import's own report |
| One dental office, two addresses | The client page, "Properties (2)" |
| Priya arrived once, with one visit on Tue, Jan 5 at 9:00 AM and one past clean | The client page and its Services tab |
| Imported visits are on hold until the Owner turns them on | Activation review, and the import step's own words |
| With the phone item open, nobody can work | "Nobody can work yet." on Cleaners, and "Still needed before work" in Paperwork |
| Ready but no pay: left out of offers. With 45%: asked, at $87.75 | "No pay arrangement" on the cleaner's page, then the visit |
| Ready but not for ZIP code 78745 | Marcus Bell's visit |
| An Owner or Manager makes someone active; only the Owner waives the agreement or sets pay | The permission checks in the code, not tried as a Manager |
| Someone hired in Recruiter arrives in Cleaners by themselves | The code that hands over a hire. Not shown on screen |
| Email says Ready, then agents' email is still Blocked until "Emails are sent from" is filled in | Both on the same page, before and after saving |
| Saving that address doesn't send the reply that was refused | The message was still "not sent" afterwards |
| Customers still see the address under Sending identity | The sending code (`resolveManagedFrom`). "Emails are sent from" is only checked for being filled in |
| Leaving "Let agents send as this address" off means Selestial only reads | The setting's own words. Not tried with a real inbox |
| Reconnect is in the same place | The code of the Gmail panel (`inboxes.tsx`). Not shown on screen |
| A person answers an email written straight to the business address | The conversation's own "Why" line |
| Recruiter's reminder waits: "Nothing goes out until you approve it in Approvals" | Approvals and Maya's record |
| Approved, but not carried out | The notice in Approvals, then "Could not be sent" on Maya's record |
| Asking more applies at once; asking less shows a preview to confirm | Both tried. The preview is described, not shown |
| Care acknowledges a client's request without asking, unless changed | Care's permissions on a company that changed nothing |
| Pausing keeps the settings; Resume brings the agent back | Agent permissions, before and after |
| "Publish (3 to fix)": a booking address and two unpublished services | The form's own Publish checklist, before and after |
| With no ZIP codes set, every ZIP code is accepted | The checklist's own note |
| A test booking makes no client and no task | Home and Clients after the test, and `sendRequest` in the code |
| The form's estimate is $243.75: $195 plus a $48.75 first-clean reset | The checkout page, and later the Live quote with First-clean price |
| The last page didn't say whether the clean was booked | "Ask for a clean every two weeks.", shown after sending |
| Customers keep seeing the published version until the Owner publishes again | The publish dialog, and "Customers see v1" in the form |
| A real request makes a client and a task on Home, and no visit | Clients, Home and the calendar |
| Dana was already in Clients, once, with nothing booked | Clients, searched by name |
| Regular price $195; First-clean price $243.75 | The Live quote, before and after |
| One cleaner is free on Thu, Jan 7 at 9:00 AM | The booking's Schedule step (Maya works Thursdays, and in 78704) |
| Save quote books nothing, holds no time and sends nothing | The card's own words, and `saveQuoteFromDraft` in the code |
| After confirming, "No crew is free at that time" counts the booking just made | The same page before and after, with one cleaner and no other visit that day |
| Dana's clean is on the calendar once: Thu, Jan 7, 9:00 AM, $243.75, nobody assigned | The calendar week and the visit's own details |
| Booking the clean doesn't close the request | Home, after confirming |
| Publishing the service doesn't open online booking | The publish dialog; afterwards the service card says "On a booking form that isn't published" |

For lessons 9 and 10: Dana Whitfield (2207 Alder Creek Ln, 78704, 3 bedrooms, 2 bathrooms) is booked once for Thu, Jan 7, 9:00 AM to 1:40 PM, at $243.75,
with no cleaner. Maya is free then. Dana chose "One time"; every two weeks would be $175.50. The Standard clean is now $195 for the example home. "First visit" adds 25% ($243.75), and every two
weeks takes 10% off. Priya Raman (1408 Elm Hollow Dr, 3 bedrooms, 2 bathrooms, $195, Tue Jan 5 at 9:00 AM) and Maya Torres
(Mon, Tue, Thu, 8 to 5; 78701 and 78704; 45%) are on record. Any quote, booking or plan shown later has to agree with these.
After lesson 6: Priya has asked by email what every two weeks would cost, and hasn't been answered. Marcus asked what to do before
Wednesday, and Care's reply wasn't sent. Texting isn't set up. Care asks before acknowledging a request.

Version 2 of lessons 4 and 6 was recorded on main as of December 27 (1dceab4c), and the client page and visit in lesson 4 are from the same run.
Lesson 6 starts from the data at the end of lesson 5, so its record of Maya is the one made on December 24.

**A product point from recording lesson 6, not changed here.** On Approvals, choosing **Skip** puts "Never mind" outside the card, far to its right.
The desk makes every button in that row full width (`approvals/desk.tsx`), and the two buttons of the reason form don't shrink.

## For you to decide

1. **Voice.** These use Kokoro, the voice of the films in `videos/`. The Owner chose ElevenLabs' Eric for tutorials
   on November 20, but that service was blocked from the session that made these. Switching needs only a new voice track and render.
2. **Music.** There is quiet music under the voice, as in the films. `tutorials/README.md` says tutorials have none. It is one
   track in `score.py` and easy to take out.
3. **Length.** These run about three and a half minutes, because each one covers a whole job and its decision. The older
   rule was 60 to 120 seconds. Owners can skip around in the player.

## Product points noticed while recording

From lessons 7 and 8:

- **After a customer sends a request, the page invites them to ask for one.** Setup writes its opening line ("Ask for a clean every two weeks.") into the
  "Request received" title and text, which only show after sending (`convex/configure.ts`, `requestTitle`). Every company set up with that
  answer has it. Lesson 7 teaches owners to change it.
- **A form that asks for an estimate still promises a price.** It says "Prices below are for this property" and "Review and reserve", and its last step is
  called "Confirmed". Its What happens next says "The team arrives inside the window you picked".
- **Pets and getting in are asked twice:** once by the service, once by the form's own starting questions.
- **A booking request never reaches the Pipeline,** which says a deal lands there from "your booking form". It's only a task on Home, and the task says
  "Sales is working on this" while its next action is for a person.
- **What the customer typed isn't carried over.** The home's size and how the crew gets in must be entered again in Internal Booking.
- **A new customer defaults to Regular price** in Internal Booking, $48.75 less than the form told them.
- **A confirmed booking looks blocked.** The page counts its own visit and says "No crew is free at that time: pick another time". An owner could book twice.
- **Nothing closes the loop.** After booking, the quote still says "Held until" with **Continue to booking**, the request stays open on Home, and the form still
  shows "Request sent" and 0 booked.
- A screen reader hears "Remove undefined" on a form's unpublished service.

From lessons 1 to 6:

- **"Ready" for business email doesn't mean agents can email.** Email & texting says Business email is Ready and shows the addresses, but
  every agent email is refused with "Email needs the address messages are sent from" until the Owner fills in "Emails are sent from", far
  down the same page. That address is never the one customers see. `senderGaps` in `convex/lib/messaging/policy.ts` could accept a ready
  business address instead. Lesson 5 teaches today's way round it, so that part would need a new recording after a fix.
- **An action can say "Email is ready" when it goes by text.** Reminding new cleaners shows "Approval required. Email is ready", and is then
  refused because texting isn't set up. The owner learns it only after approving.
- **A first email from a client is described as suspicious.** One written straight to the business address says "This didn't come from the
  person this conversation is with, or failed the sender checks", though it did and it passed. Its list row also says "No subject" when it has one.
- **"Connect Gmail instead" lands at the top of Connected apps,** on a list of internal readiness checks, and the owner has to scroll to Gmail.
- **A business's second address was lost on import: fixed December 26.** In a customer file with no ID column, two rows of one business
  at different addresses shared one key, so the second was taken for a repeat. It was dropped after **Group them** and after **Keep
  separate**, and the report still said everything was accounted for. Each row of such a business is now known by its address
  too (`stableKey` in `convex/lib/migration/write.ts`). Importing the file again brings in an address that was left out before.
- **A held visit doesn't say so.** On the client page and in the visit itself it reads "Booked", with an **Offer to** button. Only the
  import's last step says it is on hold.
- "This page couldn't load" (seen three times on the local copy) is explained: the local backend stops any query at one second, and
  `companies:mine` passed that while the machine was busy. It is the recording setup, not a fault found in the product.
- The service preview says "Firm price: the customer can book this online" while the service is still a draft. The publish
  dialog says they can't book it online yet. An owner may read these as a contradiction.
