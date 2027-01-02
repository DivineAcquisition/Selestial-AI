import { FACTS, type DocumentText } from "./types";

export const SECURITY: DocumentText = {
  versionId: "security-2026-11-16",
  kind: "security",
  lead: `How ${FACTS.product} protects the records cleaning companies keep in it, what we do not claim yet, and how to report a problem or ask for a security review.`,
  sections: [
    {
      id: "separation",
      heading: "Each company's records stay with that company",
      blocks: [
        {
          p: `Every read and every write of a company's records is checked on ${FACTS.product}'s server against the person's membership of that company. The check happens on the server, not in the browser, so it cannot be skipped by changing the page.`,
        },
        {
          p: `A record that belongs to another company answers as "not found". It does not reveal that the record exists.`,
        },
        {
          p: `${FACTS.product} staff have no access to a company's records through being staff.`,
        },
      ],
    },
    {
      id: "roles",
      heading: "Roles",
      blocks: [
        {
          p: "Each member of a workspace has one of three roles: Owner, Manager or Office. Some settings, and cleaners' pay, are visible to and changeable by the Owner only.",
        },
      ],
    },
    {
      id: "agents",
      heading: "What agents may do",
      blocks: [
        {
          p: "The Owner sets, for each action an agent can take, one of four levels:",
        },
        {
          list: [
            "Off: the agent does not take the action.",
            "Propose: the agent prepares the action and a person approves it before it happens.",
            "Execute and report: the agent takes the action and reports it.",
            "Execute: the agent takes the action.",
          ],
        },
        {
          p: "Actions a customer, cleaner or applicant would see start on Propose in every new workspace. What agents and people do is written to an activity log. Entries are added to the log and never edited.",
        },
        {
          p: "Some decisions always need a person, whatever the settings. They are not permissions, so nothing can switch them on for an agent:",
        },
        {
          list: [
            "Any consequence for a cleaner, including rejecting or ending a worker.",
            "Any decision that follows a background check.",
            "Paying out a pay run.",
            "Changing prices, pay rates or policies.",
            "Anything legal, an injury, property damage or a payment dispute.",
          ],
        },
      ],
    },
    {
      id: "links",
      heading: "Links sent to cleaners and invitations",
      blocks: [
        {
          p: "A cleaner opens their task from a link instead of signing in. Each link is:",
        },
        {
          list: [
            "random and signed;",
            "limited to one assignment and the actions allowed for it;",
            "set to expire, and revoked when the assignment ends;",
            "never stored in readable form, including in the record of the message that carried it.",
          ],
        },
        {
          p: "Opening a link changes nothing. Nothing happens until the cleaner acts.",
        },
        {
          p: "Invitations to join a workspace use signed links in the same way, and expire after 7 days.",
        },
      ],
    },
    {
      id: "sign-in",
      heading: "Sign-in",
      blocks: [
        {
          p: "Sign-in is handled by Clerk. It:",
        },
        {
          list: [
            "confirms a new account's email address with a code;",
            "enforces password rules, including refusing passwords found in known breaches;",
            "asks for a code sent by email when you sign in from a new device;",
            "asks you to confirm your password again before sensitive changes.",
          ],
        },
        {
          p: "The workspace and sign-in pages are sent with no-store caching, so browsers and shared caches do not keep copies of them. They are not indexed by search engines, and optional analytics and advertising tools never run on them.",
        },
      ],
    },
    {
      id: "not-yet-stated",
      heading: "What we do not state yet",
      blocks: [
        {
          p: "We will describe encryption, backups and our own staff access controls here once each has been checked. Until then we make no claim about them.",
        },
        {
          p: "We also make no claim here about security certifications, outside security testing, or how quickly incidents are notified.",
        },
      ],
    },
    {
      id: "providers",
      heading: "Providers",
      blocks: [
        {
          p: `${FACTS.product} runs on a small number of providers, such as Clerk for sign-in, Convex for the database and file storage, and Vercel for hosting. The [Subprocessors](/security/subprocessors) page lists each one and what it does.`,
        },
      ],
    },
    {
      id: "incidents",
      heading: "When something goes wrong",
      blocks: [
        {
          list: [
            "The person on call triages the report and decides how serious it is.",
            "We contain the problem, for example by revoking links, pausing agents or suspending access.",
            "We investigate what happened and what it affected.",
            "We notify affected customers, and authorities, when the law that applies requires it.",
          ],
        },
      ],
    },
    {
      id: "report",
      heading: "Reporting a vulnerability",
      blocks: [
        {
          p: `If you think you have found a security problem in ${FACTS.product}, use the [report form](/security/report) or write to [${FACTS.securityEmail}](mailto:${FACTS.securityEmail}). Tell us what you found, where, and how to see it.`,
        },
        {
          p: "We welcome research done in good faith. Please use only your own accounts and test data, and do not access, change or keep other people's information. In return, we will not ask you for anything more than we need to understand and fix the problem, we will keep you informed while we work on it, and we will credit you if you want to be credited.",
        },
      ],
    },
    {
      id: "review",
      heading: "Asking for a security review",
      blocks: [
        {
          p: `If your business needs to review ${FACTS.product}'s security before using it, use the [security review request](/security/review) or write to [${FACTS.securityEmail}](mailto:${FACTS.securityEmail}). We answer from what is true today, including the things this page does not yet claim. Data processing terms are available on request.`,
        },
      ],
    },
  ],
};

const STARTS_ON_PROPOSE = "Actions a customer, cleaner or applicant would see start on Propose in every new workspace. What agents and people do is written to an activity log. Entries are added to the log and never edited.";

/**
 * Version of December 26, 2026: says which client-care actions start without approval, and the one hiring step an Owner can
 * hand to an agent. Every other word is the 2026-11-16 text, which stays published as it was.
 */
export const SECURITY_2026_12_26: DocumentText = {
  ...SECURITY,
  versionId: "security-2026-12-26",
  sections: SECURITY.sections.map((section) =>
    section.id !== "agents"
      ? section
      : {
          ...section,
          blocks: [
            ...section.blocks.flatMap((block) =>
              "p" in block && block.p === STARTS_ON_PROPOSE
                ? [
                    {
                      p: "In a new workspace, most actions a customer, cleaner or applicant would see start on Propose. The agent that looks after clients starts out able to do four things without approval: answer a client's question from their own records, acknowledge a request, acknowledge a complaint, and send the payment link for an existing invoice. The Owner can change any of these.",
                    },
                    { p: "What agents and people do is written to an activity log. Entries are added to the log and never edited." },
                  ]
                : [block],
            ),
            {
              p: "There is one hiring step the Owner can hand over: letting an agent decline an applicant whose answers do not meet a fixed requirement published with the job.",
            },
          ],
        },
  ),
};

const NO_STAFF_ACCESS = `${FACTS.product} staff have no access to a company's records through being staff.`;

/** Second version of December 26, 2026: says how Selestial staff can open a company's workspace. Every other word is the first's. */
export const SECURITY_2026_12_26_B: DocumentText = {
  ...SECURITY_2026_12_26,
  versionId: "security-2026-12-26b",
  sections: SECURITY_2026_12_26.sections.map((section) => ({
    ...section,
    blocks: section.blocks.map((block) =>
      "p" in block && block.p === NO_STAFF_ACCESS
        ? {
            p: `${FACTS.product} staff can open a company's workspace only through a support session. It needs a second sign-in check and a written reason, ends after an hour unless the check is passed again to extend it, and is recorded.`,
          }
        : block,
    ),
  })),
};

const ONE_HIRING_STEP = "There is one hiring step the Owner can hand over: letting an agent decline an applicant whose answers do not meet a fixed requirement published with the job.";

/** Version of December 29, 2026: lists every hiring step an Owner can hand over and what holds each. Every other word is the 2026-12-26b text. */
export const SECURITY_2026_12_29: DocumentText = {
  ...SECURITY_2026_12_26_B,
  versionId: "security-2026-12-29",
  sections: SECURITY_2026_12_26_B.sections.map((section) => ({
    ...section,
    blocks: section.blocks.flatMap((block) =>
      "p" in block && block.p === ONE_HIRING_STEP
        ? [
            {
              p: "Where these are offered, the Owner can hand over some hiring steps, each by its own approval: declining an applicant whose answers do not meet a fixed requirement published with the job; and, for one role at a time, sending an offer the Owner approved to applicants who meet every requirement, adding the Owner's signature to a working agreement they read and signed ahead, and making a new cleaner active once every required check is recorded.",
            },
            {
              p: "These steps run on rules in code, not on an AI model. Each approval names the exact words, pay and requirements it covers, is checked again before every step, and stops when any of them changes or when the Owner, a pause or a stop turns it off. The activity log says which approval a step was taken under.",
            },
          ]
        : [block],
    ),
  })),
};
