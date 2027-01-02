# Agent chat

You can talk to each agent directly, the way you would with a chat assistant. The agent looks things up and acts
in its own lane, shows its steps as it goes, and asks for approval inline. Company Chat stays the general
assistant: there, nobody picks an agent first. Agent chat is for when you know who you want.

## Where it is

**In Chat**, since December 27, 2026: `/app/chat/agent/<id>` for a conversation, `/app/chat/updates/<agent>` for what an agent
posted on its own. See [../chat/03-one-chat.md](../chat/03-one-chat.md). The corner button, "Ask <agent>", an agent's page and
handoff cards all lead there. There is no separate panel or page.

Owners and Managers can chat. A member whose areas leave out an agent's work (for example Recruiting) doesn't see
that agent. An agent can chat only once the Owner has switched it on as an agent (Settings → Agents) and it is on
the company's plan.

## How a message runs

Every message starts a run of that agent on the runtime ([runtime.md](runtime.md)):

- **Goal.** The goal is the conversation so far (the last 14 messages and the agent's answers), the new message,
  and the page you are on, unless you turn that off with the page chip.
- **Tools and permissions.** The agent uses the same tools, gate, levels, caps and approvals as when it works on its
  own. Chatting never gives an agent more permission.
- **Joining a run.** A message sent while the agent is still working joins that run and is read at its next step.
  You can attach pictures only once it has answered.
- **Stop.** Stop ends the run. Anything it already did stays done.
- **Pictures.** Attach up to four PNG, JPEG or WebP pictures, 5 MB each. They pass the same file checks as other
  uploads and are shown to the model. Only the person who uploaded a picture can attach it.

## What an answer shows

- **The work.** While the agent works you see a live line of what it is doing. When it finishes, this collapses
  into "Worked for N steps". Opening it shows each tool call with what the gate decided, its input and its result,
  redacted like the run log.
- **What its tools showed.** Record cards that link to the record, a few numbers, a small bar chart, or pictures in
  a grid that opens full size.
- **Approvals, inline.** You can hold to approve or skip in the chat. "Edit or see details" opens the full approval
  card, which has Edit and approve.
- **Its words**, last.

## Agents speak first

When a run started by an event or a daily sweep did something, or asked for an approval, the agent posts in its
**Updates** thread. A run that only looked and found nothing stays quiet. There is one post per run, updated as the
run moves on. Every manager who may use the agent reads its Updates thread. Writing there starts a new chat.

Work that came of a person's own chat (another agent asked for part of it, a follow-up later) is answered in that chat,
to that person alone, whether it was done, needs their approval or couldn't be finished. The agent that asked isn't started
again by the answer: it reads it in the conversation when the person writes next.

## Records

- **Tables.** `agentThreads` (chat or feed), `agentThreadMessages`, `agentChatFiles` (who uploaded each picture)
  and `agentThreadReads` (for unread dots). They are defined in `convex/agents/chat/schema.ts`. The API is
  `convex/agentChat.ts`.
- **Privacy.** Chats are private to the person who wrote them and are not exported, the same as Company Chat. What
  an agent did is exported as its runs and steps. Work that comes of a chat is as private as the chat: what another agent
  was asked, the run that goes on with its answer, a follow-up, and what a watch brought (`chat/feed.ts` `chatBehind`). A new
  way for one run to come of another is added to `COMES_OF` there, or other managers read its words in Activity.
- **Deletion.** Deleting a company deletes all of these tables, with the pictures. Deleting a chat removes the
  conversation and the files attached in it (a file another record came to keep stays), and keeps the runs in the run log.
- **Long chats.** The newest 60 messages are shown, with "Show earlier messages" up to 240. The agent reads the last 14.

## Selestial AI

Company Chat is now **Selestial AI**. It answers questions and does work with its own tools, as before, and it also directs the agents (`convex/lib/chat/agentTeamTools.ts`):

- `team_status` lists each agent the person may use: whether it can take work now (and why not), whether it is working or waiting on an approval, and its last answer.
- `hand_to_agent` gives one agent a task. It opens a chat between the person and that agent, or continues one named by `threadId`, through the same `startAgentChat` the agent chat uses (`convex/agents/chat/start.ts`). The message reads "Selestial AI: …", the run's trigger is `selestial_ai`, and the agent works under its own gate, levels and approvals. Selestial AI never widens what an agent may do. It is a write for Owners and Managers.
- `read_agent_chat` reports where a handed task stands: working, waiting on an approval (and for what), or done with the answer and the actions taken.
- While agents may work together for the company ([collaboration.md](collaboration.md)): `ask_team` asks two or more agents one question that needs each of their records, `read_team_answer` reads where it stands, and `read_shared_context` reads what the agents know and did about one record.

In the thread, a handoff shows as a live card with the agent's portrait, status and answer, and a link to that same conversation, which links back. Selestial AI's face is the logo filling the whole circle (`LogoCircle`, `SelestialOrb`).

Work an agent does with another shows as one **Agent conversation** card in the chat, under the latest thing said about it. A run that waits for another agent (`waiting_reply`) is not working and not finished: the chat is free meanwhile, and the answer comes as a new run in the same chat.
