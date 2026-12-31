# Demo video watch tracking

Booked-call leads and Meta lead-form leads get a link like `https://www.selestial.io/demo?cid={{contact.id}}` in GoHighLevel nurture
email and SMS. The page plays the Selestial demo. Unique seconds watched and the highest percent of the
298-second video are written to that contact, and tags `demo-video-25`, `demo-video-50`, `demo-video-75`
and `demo-video-100` are added as those marks are reached.

`/demo/confirmed` and `/demo/confirmation` are unchanged. `/demo` is noindex and is not in the sitemap.

## What is counted

Nothing is recorded on page load, so a mail scanner that only fetches the link does not count as a view.
The player counts unique played ranges only: seeking over a stretch, or watching the same seconds twice,
does not inflate the numbers. Progress is sent at most every 10 seconds, immediately at each milestone,
and again when the page is hidden or closed.

With no `cid`, an invalid id, or an unreplaced `{{contact.id}}` merge tag, the video still plays and
nothing is recorded.

## GoHighLevel

Writes use the same Convex credentials as funnel tracking (`docs/marketing/ghl-funnel-tracking.md`):

| Name | Purpose |
| --- | --- |
| `GHL_TRACKING_TOKEN` | Private Integration token for location `lD4QK8YDVqL9cLDI2xKI`. Needs contacts read/write and custom fields read. Opportunity scopes are unused here. |
| `GHL_TRACKING_LOCATION_ID` | `lD4QK8YDVqL9cLDI2xKI` |

The backend writes only when all of these are true:

- the contact exists in that location
- the contact already has one of `demo-booked`, `demo-rescheduled`, `demo-cancelled`, `demo-attended`, `demo-no-show`, or `fb-lead-form`

A contact with none of those tags is skipped. An unknown id is skipped. The video still plays either way.

It never creates a contact, never changes an opportunity, never removes a tag, and never writes a lower
progress value. Custom fields are looked up by name at runtime:

- **Demo Video Seconds Watched** (number)
- **Demo Video Max Percent** (number)

If those fields are missing, the miss is logged and tags are still added.

Create the two fields and the four tags in the location before relying on workflows.

## Hosting

The 1080p and 720p files and the poster are on the public Vercel Blob store used for tutorials:

- https://xwucmtbkqpspavpz.public.blob.vercel-storage.com/demo-video/v2/demo-1080.mp4
- https://xwucmtbkqpspavpz.public.blob.vercel-storage.com/demo-video/v2/demo-720.mp4
- https://xwucmtbkqpspavpz.public.blob.vercel-storage.com/demo-video/v2/poster.jpg

The page plays 720p on a narrow screen or a slow connection, otherwise 1080p, and falls back to 720p if
the first file fails.

`/ai-team` and the main site's "Watch Demo" play the same 720p file (`AI_TEAM_VSL` in `src/lib/demo/video.ts`), without
the per-contact tracking. Their captions and poster are `public/videos/selestial-demo-film.en.vtt` and `.webp`: a new
cut needs new ones.

## After merge

1. Confirm production Convex still has `GHL_TRACKING_TOKEN` and `GHL_TRACKING_LOCATION_ID`.
2. Open `https://www.selestial.io/demo` with no query: the video plays, and the contact in GHL is unchanged.
3. Open the link for a controlled booked contact, and separately for a contact tagged `fb-lead-form`, watch past 25%, then check that contact's fields and tags.
4. Open the link for a contact that has neither a booking tag nor `fb-lead-form`: the video plays, and that contact is unchanged.
5. Confirm `/demo` is absent from `https://www.selestial.io/sitemap.xml` and sends `noindex`.
