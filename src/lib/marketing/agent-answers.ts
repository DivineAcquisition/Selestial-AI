/**
 * The questions Dispatch's and Recruiter's pages answer in full, as plain text in the page's own HTML
 * (docs/website/08-dispatch-and-recruiter-pages.md lists the code each line was checked against on December 30, 2026).
 *
 * Rules: say what happens, who decides and what isn't done. A default is written as the default. Nothing here promises a
 * replacement, a hire, a time saved or a message to a customer. Names, times and addresses are made up and the page says so.
 */
import type { AgentPageId } from "./agent-pages";

export type Step = { when?: string; text: string };
export type Ending = { id: string; label: string; title: string; good: boolean; steps: Step[] };
export type Answers = {
  /** The section's address on the page. */
  id: string;
  title: string;
  lead: string;
  /** One example told to both of its endings. */
  example?: { label: string; start: Step[]; endings: [Ending, Ending] };
  /** The work in order, when there is one path. */
  path?: { title: string; body: string }[];
  facts: { title: string; items: { term: string; detail: string }[] }[];
  /** How this agent and the one beside it share the work. */
  together: { agent: AgentPageId; title: string; body: string };
  links: { href: string; label: string; note: string }[];
};

export const ANSWERS: Partial<Record<AgentPageId, Answers>> = {
  dispatch: {
    id: "when-a-cleaner-calls-out",
    title: "A cleaner calls out. Then what?",
    lead: "Follow one visit to both endings: a replacement accepts, or nobody does and it comes back to you.",
    example: {
      label: "An example. The names, times and address are made up.",
      start: [
        { when: "4:12 PM", text: "Jo opens the job link and reports that tomorrow’s 9 AM at 14 Oak Ave won’t work. The visit has no cleaner now." },
        { when: "4:13 PM", text: "Dispatch checks everyone against your rules. Rosa and Luis are free, qualified and work in 78704. Rosa usually cleans there, so Rosa is first." },
        { when: "4:15 PM", text: "You approve the offer to Rosa, or it goes out by itself if you’ve allowed that. The text gives the time, length, area, estimated pay and a link." },
      ],
      endings: [
        {
          id: "accepted",
          label: "Covered",
          title: "Rosa accepts",
          good: true,
          steps: [
            { when: "4:19 PM", text: "Rosa opens the link and presses Accept job. No app and no login." },
            { text: "Dispatch checks once more that Rosa is still free, then gives them the visit and the street address." },
            { text: "Your schedule shows Rosa at 9 AM. The customer’s time hasn’t changed." },
          ],
        },
        {
          id: "uncovered",
          label: "Back to you",
          title: "Nobody accepts",
          good: false,
          steps: [
            { when: "4:21 PM", text: "Rosa declines. Luis is next and doesn’t answer in the 20 minutes allowed." },
            { text: "Nobody else passes your rules, so Dispatch stops. It doesn’t text Rosa or Luis again about this visit." },
            { text: "The visit comes back to you for a decision: how many were asked, why others couldn’t be, and when you need to decide by. Offers & Coverage lists each offer and its answer." },
            { text: "It stays on the schedule at 9 AM with no cleaner. You offer it yourself, move it with the customer, or ask Recruiter for an urgent hire." },
          ],
        },
      ],
    },
    facts: [
      {
        title: "The rules it follows",
        items: [
          { term: "Who can be asked", detail: "Cleaners marked ready for work who have the skills the job needs, cover its ZIP code, are available then, and have no visit or time off in the way. Travel time between jobs counts." },
          { term: "Who is asked first", detail: "The customer’s usual cleaner, then anyone who has cleaned for them, then whoever has the lighter day. You can weigh distance, rating and reliability instead." },
          { term: "How long they have", detail: "20 minutes for cover to start with. You can set 5 minutes to 4 hours. Then the next cleaner is lined up." },
          { term: "Ways to report it", detail: "The cleaner’s job link, a text to your number, or your office records it. A texted call-out waits for you to confirm it, unless you change that." },
        ],
      },
      {
        title: "What stays with you",
        items: [
          { term: "Approving offers", detail: "Cover offers start on Ask me first, so each one waits for your yes. Set them to Act and notify me when you’re ready." },
          { term: "Telling the customer", detail: "Dispatch doesn’t message them about a new cleaner or an open visit. That stays with you." },
          { term: "A visit nobody takes", detail: "Cleaners decide, and some days nobody can. Dispatch can’t promise a replacement, and it never moves or cancels the visit." },
          { term: "What it needs first", detail: "Each cleaner’s hours, ZIP codes and pay, and a number to text from: a Selestial number once the carriers approve it, or your own Quo number." },
        ],
      },
    ],
    together: {
      agent: "recruiter",
      title: "Short on people? That’s Recruiter’s half.",
      body: "Dispatch can only ask cleaners you’ve marked ready. Recruiter screens applicants, books interviews and gets new cleaners to that point, so the list Dispatch asks from grows in the same place.",
    },
    links: [
      { href: "/resources/cleaner-call-out-plan", label: "Cleaner call-out plan", note: "Free. Six steps and seven texts to cover a visit by hand." },
      { href: "/using-selestial/dispatch-agent", label: "Dispatch in the docs", note: "Settings, offers and what to check when a visit stays open." },
      { href: "/pricing", label: "Pricing", note: "What each plan includes and how the trial works." },
    ],
  },
  recruiter: {
    id: "from-application-to-first-visit",
    title: "From an application to a first visit",
    lead: "What Recruiter does at each step, and where it stops and waits for you.",
    path: [
      { title: "Applications come in", body: "From your own apply page, which you can link to or put on your website; from a Gmail hiring inbox, if you connect one; or added by hand. Selestial doesn’t post jobs or connect to job boards." },
      { title: "Each one is checked the same way", body: "Years of experience, days, weekly hours, service areas and your own questions. Every requirement reads as met, not met or unclear, beside the applicant’s own answer. A person decides what happens next." },
      { title: "Missing answers are followed up", body: "An unfinished application gets two reminders to start with, two and five days after the link. They stop when the person finishes, asks something or withdraws. Silence never closes an application." },
      { title: "You choose who to interview", body: "They pick from the times you opened and can move it themselves. A reminder goes out the day before. You hold the interview: Selestial doesn’t run, record or score it." },
      { title: "You approve the offer", body: "Recruiter prepares it from pay the owner has approved. The applicant accepts or declines on a private page. Accepting isn’t signing: the working agreement is a separate step." },
      { title: "You mark them ready", body: "Onboarding tracks the agreement, contact details, availability, service areas and anything else you require. Once the owner approves them as ready, Dispatch can offer them visits. Being hired isn’t enough by itself." },
    ],
    facts: [
      {
        title: "Who decides what",
        items: [
          { term: "Messages to applicants", detail: "They start on Ask me first, so they wait for your yes. You can let routine ones go out on their own, one kind at a time." },
          { term: "Turning someone down", detail: "You, whenever it’s a judgment. If someone misses a fixed requirement you published, Recruiter proposes the decline; you can let it send those itself." },
          { term: "Pay and offers", detail: "The owner sets what a role pays. An offer goes out only once it’s approved." },
          { term: "What it doesn’t do", detail: "Find applicants for you, check ID or work eligibility, or run background checks. If you use a background check, that decision stays with a person." },
        ],
      },
      {
        title: "What to set up first",
        items: [
          { term: "One role", detail: "Title, area, hours, duties, employee or contractor, and how many people you need." },
          { term: "Your requirements", detail: "What everyone must meet, and any questions of your own." },
          { term: "Times you can interview", detail: "Connect Google Calendar if you want your busy times left out." },
          { term: "How messages go out", detail: "By email. Applicants who agree to texts can get those too, once your number is set up." },
        ],
      },
    ],
    together: {
      agent: "dispatch",
      title: "Ready means Dispatch can ask them.",
      body: "The cleaner you approve is the cleaner Dispatch offers visits to, with the hours and areas already on file. When a call-out can’t be covered, Dispatch can hand Recruiter an urgent hire for that visit.",
    },
    links: [
      { href: "/resources/cleaner-interview-questions", label: "Cleaner interview questions", note: "Free. Eight questions, what good answers sound like and a scorecard." },
      { href: "/using-selestial/recruiter-agent", label: "Recruiter in the docs", note: "Setting up a role, screening and onboarding." },
      { href: "/pricing", label: "Pricing", note: "What each plan includes and how the trial works." },
    ],
  },
};
