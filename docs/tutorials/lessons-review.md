# Getting-started lessons: review notes

For Selestial staff. The customer-facing index and transcripts are in `lessons/`; how the videos are made is in
`videos/lessons/README.md`. Four of ten so far:

| Lessons | Recorded | State |
|---|---|---|
| 1 and 2 | December 24, 2026 | Live. On December 25 the Owner asked for them to replace the earlier videos of guides 1 and 2 |
| 1, again | December 26, 2026 | **Draft, waiting for review.** Setup was redesigned on December 25, so the live version 2 shows the older screens |
| 3 and 4 | December 25, 2026 | Live. The Owner asked for this the same day. Guides 3 and 4 were drafts until then |

## Where they are

- **Lessons 1 and 2:** in the catalog (`convex/lib/tutorials/catalog.ts`) as the video, steps and transcript of guides 1 and 2,
  published. Files: `public/tutorials/setup-company/v2/` and `public/tutorials/setup-services/v2/`.
- **The new lesson 1:** in `convex/lib/tutorials/lessons.ts`. Staff can watch it at `/staff/tutorials`, on "Set up your company and find
  your first result". File: `public/tutorials/setup-company/v3/`. The customer index and transcript in `lessons/` already describe it.
  To put it live: set the guide's media to version 3 and its transcript to the new one in `catalog.ts`, raise `contentVersion`, remove
  the note there that the video shows an older setup, take it off the list and delete `v2`. The welcome is remembered for each
  video version, so every Owner will see it open once more.
- **Lessons 3 and 4:** in `convex/lib/tutorials/setup.ts`, published, as guides 3 and 4. Files: `public/tutorials/setup-clients/v1/`
  and `public/tutorials/setup-cleaners/v1/`. Owners see them on Clients, Move to Selestial, Cleaners, Home, Help and the public guides.
- Lessons 5 to 10 will wait for review in `convex/lib/tutorials/lessons.ts`, which shows them at `/staff/tutorials` only.
- If staff ever set the *state* of a guide by hand, that choice wins over the release: check `/staff/tutorials` shows 3 and 4 as Published.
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
  a reason ("Signing on Maya's first day, in person."), two items were accepted, and Maya was made active. The film shows the agreement as
  Waived and says it is not a signature. "Called the number. Maya answered." is part of the story: no call was made.
- One line on Maya's checklist is hidden: a note that tax collection isn't set up on the recording copy. Owners don't see it on a
  deployment where it is set up.
- No imported visit was released and no offer was sent. Both lessons stop before that, and say so.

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
| With the phone item open, no work can be offered | The cleaner's Readiness, and the visit's "Who Dispatch would ask" |
| Ready but no pay: not asked. With 45%: asked, at $87.75 | The same visit, before and after |
| Ready but not for ZIP code 78745 | Marcus Bell's visit |
| An Owner or Manager makes someone active; only the Owner waives the agreement or sets pay | The permission checks in the code, not tried as a Manager |
| Someone hired in Recruiter arrives in Cleaners by themselves | The code that hands over a hire. Not shown on screen |
| Publishing the service doesn't open online booking | The publish dialog; afterwards the service card says "On a booking form that isn't published" |

For lessons 7 to 10: the Standard clean is now $195 for the example home. "First visit" adds 25% ($243.75), and every two
weeks takes 10% off. Priya Raman (1408 Elm Hollow Dr, 3 bedrooms, 2 bathrooms, $195, Tue Jan 5 at 9:00 AM) and Maya Torres
(Mon, Tue, Thu, 8 to 5; 78701 and 78704; 45%) are on record. Any quote, booking or plan shown later has to agree with these.

Checked against main on December 26: a client's page and a visit still match lessons 3 and 4, with the same words, price and order. The
Services, import and Cleaners screens have not changed since the recording.

## For you to decide

1. **Voice.** These use Kokoro, the voice of the films in `videos/`. The Owner chose ElevenLabs' Eric for tutorials
   on November 20, but that service was blocked from the session that made these. Switching needs only a new voice track and render.
2. **Music.** There is quiet music under the voice, as in the films. `tutorials/README.md` says tutorials have none. It is one
   track in `score.py` and easy to take out.
3. **Length.** These run about three and a half minutes, because each one covers a whole job and its decision. The older
   rule was 60 to 120 seconds. Owners can skip around in the player.

## Product points noticed while recording

- **A business's second address can be lost on import.** If a customer file has no ID column, two rows of one business at different
  addresses share the same key (name, email and phone). After **Group them**, the first address is imported and the second is
  reported as "matched" while its address is dropped. The report still says everything is accounted for. With an ID column it
  works, and lesson 3 uses one and tells owners to keep it. Cause: `stableKey` in `convex/lib/migration/write.ts`, which
  leaves the address out for customer rows. Not fixed here.
- **A held visit doesn't say so.** On the client page and in the visit itself it reads "Booked", with an **Offer to** button. Only the
  import's last step says it is on hold.
- "This page couldn't load" (seen three times on the local copy) is explained: the local backend stops any query at one second, and
  `companies:mine` passed that while the machine was busy. It is the recording setup, not a fault found in the product.
- The service preview says "Firm price: the customer can book this online" while the service is still a draft. The publish
  dialog says they can't book it online yet. An owner may read these as a contradiction.
