# The key for cleaners' taxpayer numbers (`TAX_ID_KEY`)

A cleaner's SSN, EIN or ITIN is sealed with AES-256-GCM before it is stored, bound to that worker
(`convex/lib/cleaners/tax.ts`). Only its last four digits are ever kept in the open.

**Without the key, nothing is collected.** The W-9 step says secure collection isn't set up, no number is accepted or
stored, and everything else in onboarding carries on. A key that isn't 32 bytes of base64 counts as no key. Set it only
before 1099 collection is turned on for a company; W-2 workers don't need it.

## Setting it the first time

1. On your own computer: `openssl rand -base64 32`. Don't paste it into a chat, a ticket or a document.
2. Convex › the production deployment › Settings › Environment variables: add `TAX_ID_KEY`.
3. Put a copy in the company password manager, marked "Convex production, TAX_ID_KEY, <date>". If it is lost, every
   number sealed with it is lost and each cleaner has to give theirs again.
4. Staff › Key health › Check all keys: "Sealing key for taxpayer numbers" reads Key accepted.

Use a different key on the sandbox. Never copy production's there, and never let code generate one.

## Replacing it

1. Add the current key's value as `TAX_ID_KEY_PREVIOUS`, then set `TAX_ID_KEY` to the new one. From then on new numbers
   are sealed with the new key, and older ones still open with the previous one. The previous key never seals anything
   and doesn't turn collection on by itself.
2. Keep both until every document sealed with the old key has been prepared, or re-seal the remaining ones (there is no
   job for that yet; it needs a one-off internal action and Malik's approval, because it opens every number once).
3. Remove `TAX_ID_KEY_PREVIOUS`. Any number still sealed with the old key is unreadable from then on.

If a key may have leaked, do step 1 at once, then treat the numbers sealed with the old key as exposed
(`docs/operations/10-security-events.md`).
