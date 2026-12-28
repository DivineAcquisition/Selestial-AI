# The premium look: Higgsfield

An optional second maker of pictures and clips for [creative sets](./09-creative-sets.md). Off by default. With it off, or missing its key, everything else
works as before.

**State on December 28, 2026.** Written from Higgsfield's published documentation and tested against a stand-in that speaks it. **No key was available, so
no request has reached Higgsfield.**

## What it can ask for

Two requests, listed in `ENDPOINTS` (`convex/lib/ai/higgsfield.ts`). A browser never names a model, an address or an option.

| | Pictures | Clips |
| --- | --- | --- |
| Request | `higgsfield-ai/soul/v2/standard` | `kling-video/v4.5-preview/image-to-video` |
| Size | One, 1080p | 6 seconds, 1080p, from a first frame made just before |
| Published price | None. The documentation's $0.094 is only an example answer. | $0.197 a second direct. A $0.049 draft and its $0.197 finish are two charges, so drafts aren't used. |
| Sent | A checked description | A checked description and the made frame |

Never sent: a real photo, a customer, an address, a person's name, a company name. **Not built:** characters, avatars, lip-sync, creator-style video.

## Settings

On the Convex deployment, with `npx convex env set`:

| Variable | |
| --- | --- |
| `HF_API_KEY_ID`, `HF_API_KEY_SECRET` | The key, in two parts. Secret. |
| `HIGGSFIELD_IMAGE`, `HIGGSFIELD_VIDEO` | `on`. Separate, so one can run without the other. Clips also need pictures, for the first frame. |
| `HF_OUTPUT_HOSTS` | Where finished files may be fetched from. `cdn.higgsfield.ai` when unset. |
| `HF_UPLOAD_HOSTS` | Where a first frame may be sent. **No default:** the documentation doesn't name the address. Read it from the first upload answer. Clips wait until it is set. |
| `HF_WEBHOOK_SECRET` | Optional, secret (`whsec_…`). Point the webhook at `https://<deployment>.convex.site/webhooks/higgsfield`. Without it Selestial asks instead. |
| `HIGGSFIELD_CONCURRENCY` | Requests in flight at once, 4 when unset. |

Then in Staff › AI models, record the evaluation and switch on `image_premium` or `video_premium`.

## How money is kept safe

1. **Priced first.** Before a person can approve, the account's own estimate is read for the exact request. The quote stands 14 minutes.
2. **Checked against the regular price too,** so a promotion can't carry a rate it doesn't cover (`creativeCeilings.ts`). Over the ceiling, it isn't offered.
3. **Priced again just before sending.** Higher than what was approved: nothing is sent, and the ad asks for a new approval.
4. **Saved, then sent.** The body and its idempotency key are stored first. A lost answer is asked about under the same key and body.
5. **Never bought twice.** While an outcome isn't known, nothing else is asked to make that piece. The cost stays under **Open charges**.
6. **A webhook proves nothing.** It is checked by signature and time, then only makes Selestial ask for the request itself.

A price from an estimate is labeled estimated. It becomes measured only when a person enters the billed amount: the API returns no charge.

| Higgsfield says | Selestial does |
| --- | --- |
| 403 | The account is out of money (not a bad key). The ad ends, uncharged. Staff see it. |
| 429 | Waits as long as asked. It isn't counted as an attempt. |
| Failed, or refused for its content | The ad ends, uncharged. Higgsfield doesn't bill these. |
| Canceled while still in line | Not billed. Once started, it can't be canceled, so it is followed and its cost recorded. |
| Nothing at all | Asked about a few times, then left open for a person. |

Files are copied to Selestial at once. Higgsfield deletes its own after seven days.

Logs hold a status and Higgsfield's reference. Never a key, a description, an address or an answer's text.

## Before it is switched on

- [ ] **The Privacy Notice names Higgsfield**, and Kling where counsel says it must. So does the provider list. Neither does today, and a test holds the
      premium look to "off unless staff approve it" until they do (`src/lib/trust/documents/documents.test.ts`).
- [ ] Counsel has read Higgsfield's terms: training on inputs, ownership, commercial use in ads, where data is processed.
- [ ] The account's plan offers both requests above, and its limit on requests at once is known.
- [ ] **One controlled live test, approved by the owner, with a dollar ceiling.** Read an estimate for each request, make one picture and one 6-second clip, record
      the upload and output addresses, and compare what the console says was billed with what Selestial recorded.
- [ ] Someone has looked at results for cleaning ads and recorded the evaluation.
- [ ] The rate in force has a ceiling for each format that uses it.

## Turning it off

Remove `HIGGSFIELD_IMAGE` or `HIGGSFIELD_VIDEO`. New requests stop; what was sent is still followed and stored. Keep the key until Open charges is empty.
