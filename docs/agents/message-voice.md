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
- **The sender is the business or its assistant.** Never a name nobody chose, an agent's job title, or a claim to be
  human. A name the company wrote itself (a signature, an owner's template, the person asking in chat) is allowed.
- **"Is this a bot?" gets the true answer.** Sales says so and carries on. Care says so and passes the message to a
  person. Someone who asks Sales for a person goes to one, and the agent sends nothing.
- **A first name is used only when it reads like one.** Never a number, an address, a placeholder ("Unknown Caller",
  "Lead 12") or a title. Otherwise the greeting is "Hi there" (`lib/greeting.ts`).
- **A room count is said back once**, in the reply to the text that gave it, and never from a form or an import. An
  approved answer to their question comes first.

## How messages read

The owner's SMS playbook (December 28, 2026), as rules. Its own conversations are review cases in
`lib/messaging/playbookFlows.test.ts`: the model replies must pass these rules and the robotic ones must not. They are
never given to an agent.

- **A name for the assistant, if the Owner gives one.** Settings, "Assistant's name" (`messaging.assistantName`). A first
  message then says "this is Jess, Alpha Cleaning's assistant."; after a quiet spell, in a visit reminder (`{sender}`)
  and in a payment text it is "it's Jess with Alpha Cleaning". Selestial never picks a name, "Is this a bot?" still gets
  the true answer, and applicants and cleaners hear from the business.

- **Short and plain.** One or two sentences, contractions, one question. `styleProblem` refuses stock phrases ("just
  checking in", "Certainly!", "I'd be happy to assist"), pressure, dashes, markup, lists, emoji strings, texts over
  420 characters and access codes. The rest is guidance in the runtime's prompt (`agents/runtime/prompt.ts`).
- **One question at a time.** Sales asks for the next detail only. Bedrooms and bathrooms go together, and "3 and 2"
  answers both.
- **A pause, and one answer.** A text is read about 5.5 to 7.5 seconds after it arrives. Texts sent in pieces, each within
  a minute of the last, are read together and answered once (`lib/messaging/replyPace.ts`; `REPLY_PAUSE_MS` changes it).
  Emails are read at once.
- **A long reply is two short texts.** An agent's Sales or Care reply that needs two segments goes as the answer, then the
  question, about 1.3 seconds apart, when each fits in one segment (`lib/messaging/splitReply.ts`). A reply with a price,
  a link, STOP or a signature stays whole, and so does anything a person wrote. The second waits until the provider took
  the first, passes the same checks, and doesn't go if they wrote again. Quo and HighLevel conversations aren't split.
- **Three reminders at most.** After a quote: the next day, three days later, then six more. The second asks whether they
  went another way; the last closes kindly. A sequence saved with four sends three.
- **Moving a visit.** Care offers two real openings, on different days when none was named, and says a plan's other
  visits stay as they are. A short-notice change gives the reason: that time was held for them.
- **Payment texts** say who they are from and which clean they are for, and get a little firmer. They never name a fee.
- **Late or locked out.** The task a person gets has the words to send the client. Nothing goes by itself.

- **Price concerns and deciding.** "Too expensive" about a quote gets one question (their budget, or comparing quotes?), and
  "still deciding" gets a "no rush". What they answer goes to a person. Sales offers no discount. "Too expensive, no thanks"
  still closes the lead.
- **Nobody came.** A no-show gets its own apology, not "it wasn't right after your visit".
- **No secrets in a text.** An agent never asks for a card number or an entry code in a message.

### The review set

`tests/fixtures/customer-texts.json` has 129 invented conversations from the owner's research into how cleaning customers
write (December 29, 2026). `convex/reviewSetReading.test.ts` runs every customer line through the rules that read a text
when no model does, with complete lists of what counts as a complaint, a cancellation, a move or a stop, and every
company line through the rules above. It is for evaluation: no agent is given it and nothing is trained on it. The
research notes, sources and raw captures stay out of the repository, because they name real people and businesses.

Words that mislead a single-word reader are in `lib/messaging/customerWords.ts`: "I completely forgot" isn't a complaint,
and "our last company broke a lamp" isn't a claim against this one.

### Visit reminders

Two workflow templates (`lib/workflows/custom/templates.ts`); a company uses one of them, once it publishes it:

- *Remind a customer of a visit*: one message, about 18 hours before, asking whether the visit is still good and how the
  crew gets in. A plan's client is asked if the plan is the same as last time, a building's contact who lets the crew in.
- *Remind a customer at each step*: a heads-up three days before a one-time visit, the day-before check, and one more that
  morning only if they haven't answered.

A workflow already published keeps its own words.

## Where it is enforced

| Path | What happens |
|---|---|
| Sales' and Care's templates (`lib/sales/words.ts`, `lib/clientCare/words.ts`) | They follow the rules by construction. |
| An AI rewording of a Sales draft (`words.ts#acceptWording`) | Used only if it keeps every figure, the link, the signature, STOP and the introduction, and adds none of its own. Otherwise the draft goes. |
| AI in a workflow message (`lib/workflows/messageDesign.ts#aiTextProblem`) | Not used if it breaks a rule. The message falls back as for any other failed check. |
| The agent runtime's send tools (`agents/tools/common.ts#sendProblem`) | The call is refused with the reason, before any approval or send, so the model can correct it. A fourth follow-up without an answer is refused too. |

Words a person approved are sent as approved: the check runs when an agent proposes a message, not again when the
approval is carried out. Messages already queued, and wording an owner wrote, are never changed.

## What it can't do

`voiceProblem` recognises common English introductions. It doesn't judge every paraphrase, and it doesn't read other
languages: check non-English wording by hand.

Tests: `convex/lib/messaging/smsVoice.test.ts`, `convex/lib/sales/words.test.ts` and `convex/agentVoice.test.ts`.
