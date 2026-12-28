# How agents' messages say who is writing

One module holds the rules, `convex/lib/messaging/smsVoice.ts`, and every path that writes to someone outside the
company uses it. It is pure: no database, safe in the browser.

## The rules

- **First contact names the business.** Sales and Care open with "Hi Dana, this is Alpha Cleaning's assistant.", by text
  or email. The name is the sender name in messaging settings, else the public name in the booking rules, else the
  company's own (`lib/messaging/sender.ts`). Sales' first text also ends with "Reply STOP to opt out."
- **An active text thread isn't introduced again.** With a message in the last 24 hours, a text starts with what it is
  about, without a greeting. After a quiet spell it says "Hi Dana, it's Alpha Cleaning.", because a text shows no sender
  name. Emails greet each time.
- **The sender is the business or its assistant.** Never an invented person, an agent's job title, or a claim to be
  human. A name the company wrote itself (a signature, an owner's template, the person asking in chat) is allowed.
- **"Is this a bot?" gets the true answer.** Sales says so and carries on. Care says so and passes the message to a
  person. Someone who asks Sales for a person goes to one, and the agent sends nothing.
- **A first name is used only when it reads like one.** Never a number, an address, a placeholder ("Unknown Caller",
  "Lead 12") or a title. Otherwise the greeting is "Hi there" (`lib/greeting.ts`).
- **A room count is said back once**, in the reply to the text that gave it, and never from a form or an import. An
  approved answer to their question comes first.

## Where it is enforced

| Path | What happens |
|---|---|
| Sales' and Care's templates (`lib/sales/words.ts`, `lib/clientCare/words.ts`) | They follow the rules by construction. |
| An AI rewording of a Sales draft (`words.ts#acceptWording`) | Used only if it keeps every figure, the link, the signature, STOP and the introduction, and adds none of its own. Otherwise the draft goes. |
| AI in a workflow message (`lib/workflows/messageDesign.ts#aiTextProblem`) | Not used if it breaks a rule. The message falls back as for any other failed check. |
| The agent runtime's send tools (`agents/tools/common.ts#sendProblem`) | The call is refused with the reason, before any approval or send, so the model can correct it. |

Words a person approved are sent as approved: the check runs when an agent proposes a message, not again when the
approval is carried out. Messages already queued, and wording an owner wrote, are never changed.

## What it can't do

`voiceProblem` recognises common English introductions. It doesn't judge every paraphrase, and it doesn't read other
languages: check non-English wording by hand.

Tests: `convex/lib/messaging/smsVoice.test.ts`, `convex/lib/sales/words.test.ts` and `convex/agentVoice.test.ts`.
