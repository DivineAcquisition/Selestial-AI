# Email branding

Settings › Email & texting › Email branding (`/app/settings/email-branding`). The Owner chooses how the email Selestial
sends for the company looks. Managers can see the page. Every plan has it.

| Choice | Options |
|---|---|
| Logo | The company's own (Booking rules), another one uploaded here, or the name only. Left or centered |
| Accent color | Links and the company's name. The brand color from Booking rules until one is chosen |
| Button color | The accent until one is chosen |
| Layout | Classic, Banner or Letter |
| Header | Light or dark |

Who email is from, the signature and where replies go are in Business email (`06-managed-email.md`), and the page links
there. There is one editor for each.

## Pieces

| File | Does |
|---|---|
| `convex/lib/email/branding.ts` | Pure: the choices, their checks, and putting them on a company's brand |
| `convex/lib/email/brandingSchema.ts` | `emailBranding`: one row for each save, never edited |
| `convex/lib/email/brandingStore.ts` | The latest save, and the one a message uses |
| `convex/emailBranding.ts` | The page's query, its save, and the logo upload |
| `convex/lib/messaging/companyMail.ts` | `companyBrand` puts the branding on, so real email, the Business email preview and the notice previews all have it |
| `convex/lib/email/kit.ts` | The frame. Without a look it is the one every email has |
| `src/components/app/settings/email-branding.tsx` | The page. Its preview calls `companyLetter`, the renderer real email uses |

## Rules

- **A company that sets nothing sends exactly what it sent before.** No row is written for it. "Back to the standard look"
  gives the same email again.
- **The footer isn't a choice.** The reason, the company's mailing address, the unsubscribe link and Selestial's line are the
  renderer's (`07-footers.md`). The plain-text version doesn't change at all.
- **Colors** must reach 4.5:1 with white words on them, and on the email's white card and tinted page. The renderer falls back
  to Selestial's violet if a color still can't be read.
- **Logos** are PNG, JPEG or WebP under 2 MB, registered to the company in `bookingImages` and checked like any upload
  (`docs/operations/09-file-intake.md`). One can't be saved until its check is done. Another company's file is refused.
  They are deleted with the company. A replaced logo is kept until then, because email already sent still shows it.
- **Retries match.** A message keeps the save its first attempt used (`messages.brandingId`). One first tried with no
  branding is retried with none. The email service refuses different content under the same key.
- **Two people at once:** a save names the revision it started from, and a stale one is refused.

The test on the page is Business email's own test (`managedEmail.sendTest`): free, only to the Owner's confirmed sign-in
address, five an hour with the other test. It needs Business email to be on.

## What doesn't use it

Email from the company's own Gmail or HighLevel (plain, from that inbox), Selestial's own notices, and Stripe's receipts.
