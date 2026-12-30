import { FACTS, FORMER_ADDRESS, FORMER_ENTITY, underNewOperator, underOperator, withFullAddress, type DocumentText } from "./types";

const OLD_RETENTION_LINE = `A company's records: while the company uses ${FACTS.product}. When a company leaves, we delete its records within 90 days.`;
const NEW_RETENTION_LINE = `A company's records: while the company has an account with ${FACTS.product}, including after its plan ends, so it can come back or export them. When the company's Owner asks us to delete the company, or its plan is cancelled for non-payment, we delete its records within 90 days, except the records this section says we keep.`;

export const PRIVACY: DocumentText = {
  versionId: "privacy-2026-11-16",
  kind: "privacy",
  lead: `This notice explains what personal information ${FACTS.product} handles, why, who else handles it, and what you can ask us to do with it. It covers our website, our sign-up and request forms, and the ${FACTS.product} service that cleaning companies use.`,
  sections: [
    {
      id: "who-we-are",
      heading: "Who we are",
      blocks: [
        {
          p: `${FACTS.product} (at ${FACTS.site}) is an operating platform for cleaning companies in the United States and Canada. It is run by ${FORMER_ENTITY}, ${FORMER_ADDRESS}. In this notice, "we" and "us" mean ${FORMER_ENTITY}.`,
        },
        {
          p: `${FACTS.product} is in early access and still being built. This notice describes what the service does today. Where something is not in use yet, we say so.`,
        },
      ],
    },
    {
      id: "two-roles",
      heading: "Two roles: on a business's behalf, and for ourselves",
      blocks: [
        {
          p: `Cleaning companies use ${FACTS.product} to run their work. When a cleaning company puts records into ${FACTS.product} about its customers, properties, jobs, cleaners, job applicants and messages, the cleaning company decides what is collected and why. We process those records on the company's behalf and on its instructions, as its service provider (sometimes called a processor).`,
        },
        {
          p: `For the people who sign up for ${FACTS.product} accounts, for visitors to our website, and for people who ask for early access or an assessment, we decide what is collected and why. For that information we are the business responsible (sometimes called a controller).`,
        },
        {
          p: "If you are a customer, cleaner or applicant of a cleaning company, that company's own privacy notice also applies to you, and it is the first place to take questions about its records. If you contact us instead, we send your request to that company and help it respond.",
        },
      ],
    },
    {
      id: "what-we-collect",
      heading: "What we collect",
      blocks: [
        { p: "From people who create an account:" },
        {
          list: [
            "Your name and email address.",
            "Your password, which is handled by our sign-in provider, Clerk. We do not store it.",
            "The session and device information Clerk needs to keep your account secure, such as recognising a new device.",
            "Your membership of a workspace: your name, email address and role.",
            "Invitations you send or receive.",
          ],
        },
        { p: "From a cleaning company, about its business and the people it works with:" },
        {
          list: [
            "The company: its name, time zone, settings, the permissions it gives each agent, and its compliance profile (legal and trading name, address, representative, support contacts, the sender name and texting number it uses, and its quiet hours).",
            "Customers and their properties: name, contact details, notes, addresses and access notes.",
            "Cleaners: name, contact details, availability, time off, skills and areas, and pay rate. Pay is visible to the company's Owner only.",
            `Job applicants, if the company uses ${FACTS.product} for hiring: the details the company records or the applicant gives when applying.`,
            "Jobs, assignments and offers, and when each happened.",
            "Check-ins: the time, and the location only if the cleaner's phone allows it. Photos the cleaner uploads, and checklist results.",
            "Messages sent to cleaners. The private link inside a message is not stored in readable form.",
            "Tasks, approvals, and an activity log that records what was done, by whom and when. Entries in the log are added, never edited.",
            "Contact permissions and opt-outs: who agreed to what, how and when, the exact wording they were shown, and any withdrawal.",
          ],
        },
        { p: "From visitors and the forms on our website:" },
        {
          list: [
            "Early-access and assessment requests: your name, email address, company and your answers.",
            "Privacy and security requests: your contact details and what you tell us.",
            "We do not store your IP address with a form you send. We keep only a one-way hash of it, used only to slow down abuse.",
            "Our website host, Vercel, keeps standard request logs.",
          ],
        },
        {
          p: `From people who write to us: when you email [${FACTS.supportEmail}](mailto:${FACTS.supportEmail}), [${FACTS.privacyEmail}](mailto:${FACTS.privacyEmail}) or [${FACTS.securityEmail}](mailto:${FACTS.securityEmail}), we keep your email address and what you write, so we can answer and keep a record of what was asked.`,
        },
        {
          p: "From cookies and similar tools: the sign-in cookies the service needs, and, only if you allow them, analytics and advertising tools on our public pages. [Cookies and Tracking](/cookies) lists each one.",
        },
        {
          p: "The service does not ask for payment card or bank details. Notes fields accept free text, so we ask companies not to put sensitive information in them, such as health details or government identity numbers, unless the work needs it.",
        },
      ],
    },
    {
      id: "how-we-use",
      heading: "How we use it",
      blocks: [
        {
          list: [
            "To provide the service: storing a company's records, showing them to its members according to their role, and carrying out the work its agents are permitted to do.",
            "To keep the service and its users secure, and to detect and prevent abuse and fraud.",
            "To give support when you ask for it.",
            "To communicate with account holders about their account, the service and changes to these documents.",
            "To answer early-access, assessment, privacy and security requests.",
            "To improve the service, using aggregate information about how our own product is used.",
            "To meet legal obligations, and to establish or defend legal claims.",
          ],
        },
        {
          p: `We use a cleaning company's records only to provide the service to that company, on its instructions, and as this notice describes. No AI model provider is connected to ${FACTS.product} today, and no company's records are used to train any model.`,
        },
        {
          p: "Any future use of a company's records across companies would need a separately reviewed purpose, and an update to this notice, before it starts.",
        },
      ],
    },
    {
      id: "ai-and-automated-decisions",
      heading: "AI and automated decisions",
      blocks: [
        {
          p: `${FACTS.product}'s agents currently run on rules written in code. They act only within the permissions each company's Owner sets for each action. Actions a customer, cleaner or applicant would see start on Propose, which means a person approves them until the Owner chooses otherwise.`,
        },
        {
          p: "Prices and pay are computed by code from the company's own settings. Hiring decisions are not made automatically, and characteristics protected by law are not used in them.",
        },
        {
          p: "If an AI model provider is connected in future, this notice and the [Subprocessors](/security/subprocessors) page will say so.",
        },
      ],
    },
    {
      id: "sharing",
      heading: "Who we share it with",
      blocks: [
        {
          p: "We do not sell personal information. We share it only as follows.",
        },
        {
          list: [
            `Service providers that run parts of ${FACTS.product} for us. Today these are Clerk (sign-in), Convex (database and file storage for business records and cleaners' job photos) and Vercel (website hosting). Resend (email for workspace invitations) and Telnyx (text messages) are connected in code but not live yet. The [Subprocessors](/security/subprocessors) page lists each provider.`,
            "Within a cleaning company: its members see its records according to their role.",
            "Professional advisers, such as lawyers and accountants, who need it to advise us.",
            `Authorities or others, when the law requires it, or to protect the rights, safety or property of people or of ${FACTS.product}.`,
            `A buyer or successor, if ${FACTS.product}'s business is merged, sold or transferred. We will say so on this page if that happens.`,
          ],
        },
        {
          p: `${FACTS.product} does not take payments through the service today, so no payment provider receives your information.`,
        },
        {
          p: "We do not share personal information for cross-context behavioural advertising, with one exception: if you allow advertising cookies on our public website, the Google Ads conversion tag and the Meta Pixel measure visits that come from our ads. Those tags are only on our public pages. They never run in the signed-in workspace, on sign-in pages, on cleaner or applicant pages, or on our request forms. Advertising stays off unless you turn it on.",
        },
      ],
    },
    {
      id: "retention",
      heading: "How long we keep it",
      blocks: [
        {
          list: [
            "Account information: while the account exists.",
            OLD_RETENTION_LINE,
            `Requests to ${FACTS.product} (privacy requests, security reports and security questions), and the records that a deletion was done: three years after the request or deletion is closed, then deleted.`,
            "Data exports: the download file is deleted 24 hours after it is ready.",
            "Opt-out records: kept, so that an opt-out is never forgotten, even after other details are deleted.",
            "The activity log: when a person's details are erased, the log keeps the record ids of what happened, without those details.",
            "Backups: managed by our database provider. They are not rewritten when one record is erased.",
          ],
        },
      ],
    },
    {
      id: "your-rights",
      heading: "Your choices and rights",
      blocks: [
        {
          p: "Depending on where you live, you may have the right to:",
        },
        {
          list: [
            "know what personal information we hold about you and get a copy;",
            "correct information that is wrong;",
            "have information deleted;",
            "opt out of the sale or sharing of personal information. We do not sell it. To keep advertising tools off our website, use Cookie preferences in the footer, or turn on Global Privacy Control in your browser;",
            "withdraw consent you gave, such as to texts or to optional cookies. This does not undo what was done before you withdrew it;",
            "appeal if we decline your request.",
          ],
        },
        {
          p: "If you live in Canada, you may also contact the Office of the Privacy Commissioner of Canada. If you live in a US state with its own privacy law, you may have additional rights under that law.",
        },
        {
          p: "You will not be treated differently, such as by being refused the service or charged differently, for using these rights.",
        },
      ],
    },
    {
      id: "making-a-request",
      heading: "How to make a request",
      blocks: [
        {
          p: `Use the [Data requests](/privacy/requests) form, or write to [${FACTS.privacyEmail}](mailto:${FACTS.privacyEmail}).`,
        },
        {
          list: [
            "We confirm your identity before we act, by checking details against what we already hold, such as confirming an email address. We use what you give us for that check only to verify you and keep a record of the request.",
            "Someone you authorise may make a request for you. We will ask for proof of their authority, and we may ask you to confirm your identity with us directly.",
            "If your request is about a cleaning company's records, we send it to that company and help it respond, and we tell you that we have.",
            "We answer within the time the law that applies to you requires. If we need more time, we tell you.",
            "To appeal a decision, reply to our answer and ask us to look at it again. We will tell you the result, and how to contact the relevant authority if you still disagree.",
          ],
        },
      ],
    },
    {
      id: "children",
      heading: "Children",
      blocks: [
        {
          p: `${FACTS.product} is not for anyone under 18 and is not directed to children. Accounts are for adults acting for a business. If you believe a child has given us personal information through our website or an account, write to [${FACTS.privacyEmail}](mailto:${FACTS.privacyEmail}) and we will delete it. If it is in a cleaning company's records, we will tell that company.`,
        },
      ],
    },
    {
      id: "security",
      heading: "Security",
      blocks: [
        {
          p: "Every read and write of a company's records is checked on our server against the person's membership of that company. Links sent to cleaners are signed, limited and expire. The [Security Overview](/security) explains what we do, and what we do not yet claim. No system is perfectly secure.",
        },
      ],
    },
    {
      id: "international",
      heading: "Where information is processed",
      blocks: [
        {
          p: "Our providers may process personal information outside your province or state, including in the United States. If you live in Canada, your information may be stored in the United States, where it may be accessible to authorities under the laws there.",
        },
        {
          p: "The [Subprocessors](/security/subprocessors) page lists each provider. It shows where each one processes information once we have verified it.",
        },
      ],
    },
    {
      id: "changes",
      heading: "Changes to this notice",
      blocks: [
        {
          p: "When we change this notice, we publish a new version with a new date. Earlier versions are listed on this page. We tell account holders about material changes in the product.",
        },
      ],
    },
    {
      id: "contact",
      heading: "Contact",
      blocks: [
        {
          p: `Privacy questions and requests: [${FACTS.privacyEmail}](mailto:${FACTS.privacyEmail}).`,
        },
        {
          p: `By post: ${FORMER_ENTITY}, ${FORMER_ADDRESS}.`,
        },
      ],
    },
  ],
};

/**
 * Version of November 27, 2026 (the Owner's approval of that date): the retention line says what actually
 * happens when a plan ends. A cancelled plan keeps the company's records, so it can come back or export them;
 * deletion follows the Owner's request or a plan cancelled for non-payment. Every other word is the
 * 2026-11-16 text, which stays published as it was.
 */
export const PRIVACY_2026_11_27: DocumentText = {
  ...PRIVACY,
  versionId: "privacy-2026-11-27",
  sections: PRIVACY.sections.map((section) =>
    section.id !== "retention"
      ? section
      : {
          ...section,
          blocks: section.blocks.map((block) =>
            "list" in block && block.list
              ? { ...block, list: block.list.map((item) => (item === OLD_RETENTION_LINE ? NEW_RETENTION_LINE : item)) }
              : block,
          ),
        },
  ),
};

const OLD_PROVIDERS_LINE = `Service providers that run parts of ${FACTS.product} for us. Today these are Clerk (sign-in), Convex (database and file storage for business records and cleaners' job photos) and Vercel (website hosting). Resend (email for workspace invitations) and Telnyx (text messages) are connected in code but not live yet. The [Subprocessors](/security/subprocessors) page lists each provider.`;
const NEW_PROVIDERS_LINE = `Service providers that run parts of ${FACTS.product} for us. Today these are Clerk (sign-in), Convex (database and file storage for business records and cleaners' job photos), Vercel (website hosting) and Telnyx (delivering text messages). Resend (email for workspace invitations) is connected in code but not live yet. The [Subprocessors](/security/subprocessors) page lists each provider.`;

/**
 * Version of December 10, 2026: a section on mobile numbers and text messages, which the carrier (10DLC)
 * registration of Selestial's own texts requires, and Telnyx named as the provider that delivers them.
 * Every other word is the 2026-11-27 text, which stays published as it was.
 */
export const PRIVACY_2026_12_10: DocumentText = {
  ...PRIVACY_2026_11_27,
  versionId: "privacy-2026-12-10",
  sections: PRIVACY_2026_11_27.sections.flatMap((section) => {
    if (section.id !== "sharing") return [section];
    const sharing = {
      ...section,
      blocks: section.blocks.map((block) =>
        "list" in block && block.list ? { ...block, list: block.list.map((item) => (item === OLD_PROVIDERS_LINE ? NEW_PROVIDERS_LINE : item)) } : block,
      ),
    };
    const texts = {
      id: "text-messages",
      heading: "Mobile numbers and text messages",
      blocks: [
        {
          p: `If you give ${FACTS.product} your mobile number and agree to receive texts from us (verification codes, security notices and account notifications), we use the number and your consent record only to send you those texts, to honour STOP and HELP, and to keep a record of your consent and any opt-out.`,
        },
        {
          p: "No mobile information will be shared with third parties or affiliates for marketing or promotional purposes. Text messaging originator opt-in data and consent will not be shared with any third parties, except the service providers that deliver our texts (such as Telnyx and the mobile carriers) when they need it to do so.",
        },
        {
          p: "Reply STOP to any text to stop them, or HELP for help. [Messaging Practices](/messaging) gives the full terms of our text program.",
        },
      ],
    };
    return [sharing, texts];
  }),
};

/** Names Selestial LLC as the operator. */
export const PRIVACY_2026_12_22 = underNewOperator(PRIVACY_2026_12_10, "privacy-2026-12-22");

/** Gives the address with its suite. */
export const PRIVACY_2026_12_22_B = withFullAddress(PRIVACY_2026_12_22, "privacy-2026-12-22b");

/** Names Divine Agency LLC, which operates Selestial. */
export const PRIVACY_2026_12_24 = underOperator(PRIVACY_2026_12_22_B, "privacy-2026-12-24");

/**
 * Version of December 25, 2026: live chat with Selestial (Crisp, removed the next day), in the words the Owner
 * approved that day: what is kept, and that Crisp provides it. Every other word is the 2026-12-24 text.
 */
export const PRIVACY_2026_12_25: DocumentText = {
  ...PRIVACY_2026_12_24,
  versionId: "privacy-2026-12-25",
  sections: PRIVACY_2026_12_24.sections.map((section) => {
    if (section.id === "what-we-collect")
      return {
        ...section,
        // After what an account holder gives us, before what a cleaning company does.
        blocks: section.blocks.flatMap((block, index) => (index === 1 ? [block, { p: "When you use live chat in the app, we keep your name, email address, company name and what you write or attach, so we can answer you." }] : [block])),
      };
    if (section.id === "sharing")
      return {
        ...section,
        blocks: section.blocks.map((block) =>
          "list" in block && block.list
            ? { ...block, list: block.list.flatMap((item, index) => (index === 0 ? [item, "Crisp IM SAS, which provides our live chat, receives those details and your browser and IP address. It is not given your customers', cleaners' or applicants' records."] : [item])) }
            : block,
        ),
      };
    return section;
  }),
};

/** Live chat with Crisp was removed on December 26, 2026: the 2026-12-24 words again, exactly. */
export const PRIVACY_2026_12_26: DocumentText = { ...PRIVACY_2026_12_24, versionId: "privacy-2026-12-26" };

/**
 * Version of December 27, 2026: leads and ad results from Facebook and Instagram, which a cleaning company can connect
 * (docs/marketing/04-meta-ads.md): what arrives, what it is used for, what a company can choose to send back, how long it is kept and how to have it
 * deleted. Every other word is the 2026-12-26 text, which stays published as it was.
 */
export const PRIVACY_2026_12_27: DocumentText = {
  ...PRIVACY_2026_12_26,
  versionId: "privacy-2026-12-27",
  sections: PRIVACY_2026_12_26.sections.flatMap((section) => {
    if (section.id === "what-we-collect")
      return [
        section,
        {
          id: "facebook-and-instagram",
          heading: "Leads and ad results from Facebook and Instagram",
          blocks: [
            {
              p: `A cleaning company can connect its own Facebook Page and its own Meta ad account to ${FACTS.product}. Meta runs Facebook and Instagram. What we receive this way we handle on that company's behalf, as its service provider:`,
            },
            {
              list: [
                "When you send that company's lead form on Facebook or Instagram: your answers (such as your name, phone number, email address, ZIP code and the cleaning you want), any box you ticked to give permission and the words beside it, when you sent the form, and the form, ad and campaign it came from.",
                "From the company's ad account: its campaigns and their totals, such as what was spent and how many times an ad was seen or clicked. These totals do not say who you are.",
                "From the person at the company who connects it: their name and Meta user number, which Pages, ad accounts and datasets they can use, and an access key from Meta. We store the key encrypted, and delete it when the connection ends.",
              ],
            },
            {
              p: "We use a lead to bring your request to that company so it can answer you, quote and book the work, to show the company which of its ads led to it, and to avoid recording it twice. Sending a form is not treated as agreement to texts or marketing: we record that permission only if you ticked a box on the form that asks for it.",
            },
            {
              p: "We do not sell these leads, give one company's leads to another, or use them for our own advertising.",
            },
            {
              p: "A company's Owner can choose to tell Meta what became of a lead that came from its form, so its ads can improve. We then send the company's own Meta account the number Meta gave the lead, whether it was qualified, scheduled or paid, when, and the amount paid. We do not send your name, contact details, address or answers. This is off until the Owner turns it on, and we do not do it for someone who is recorded as asking the company not to contact them.",
            },
            {
              p: "Your request is kept with the company's other records, as How long we keep it says. Our separate record that a lead arrived is deleted about 90 days after we finish handling it. Meta keeps its own copy under its own privacy policy.",
            },
            {
              p: `To see, correct or delete a lead you sent, ask the company or use the [Data requests](/privacy/requests) form. If you connected Meta to ${FACTS.product}, you can remove ${FACTS.product} in your Facebook settings: the connections you made then end. If you also ask there for your data to be deleted, we erase your name and Meta user number.`,
            },
            {
              p: "When this version was published, receiving leads from these forms and telling Meta what became of them were built but not switched on for any company.",
            },
          ],
        },
      ];
    if (section.id === "sharing")
      return [
        {
          ...section,
          blocks: section.blocks.map((block) =>
            "list" in block && block.list
              ? { ...block, list: block.list.flatMap((item, index) => (index === 1 ? [item, "Meta, only for a cleaning company whose Owner turns it on: what became of a lead that came from that company's own Facebook or Instagram form, as Leads and ad results from Facebook and Instagram explains."] : [item])) }
              : block,
          ),
        },
      ];
    return [section];
  }),
};

/** What the 2026-12-27 text said that is no longer so, and what replaces it. Each must be found exactly once (below). */
const CORRECTED_2026_12_28: readonly (readonly [old: string, now: string])[] = [
  [
    `The service does not ask for payment card or bank details. Notes fields accept free text, so we ask companies not to put sensitive information in them, such as health details or government identity numbers, unless the work needs it.`,
    `We do not keep full payment card or bank account numbers: Payments, below, explains. Notes fields accept free text, so we ask companies not to put sensitive information in them, such as health details or government identity numbers, unless the work needs it.`,
  ],
  [
    `We use a cleaning company's records only to provide the service to that company, on its instructions, and as this notice describes. No AI model provider is connected to ${FACTS.product} today, and no company's records are used to train any model.`,
    `We use a cleaning company's records only to provide the service to that company, on its instructions, and as this notice describes. Some of that work is done with AI models, as AI and automated decisions explains. We do not use any company's records to train AI models.`,
  ],
  [
    NEW_PROVIDERS_LINE,
    `Service providers that run parts of ${FACTS.product} for us: Clerk (sign-in), Convex (database and file storage), Vercel (website hosting), Resend (email), Telnyx (text messages), Stripe and Autumn (plans and payments), the AI companies named under AI and automated decisions, Google (address search, maps and drive times), the US Census Bureau (finding an address on a map), Hunter (work contact details of businesses), Cloudflare (telling people from bots on our website forms), Wistia (videos on our website), and Cal.com and HighLevel (booking and following up calls with people interested in ${FACTS.product}). The [Subprocessors](/security/subprocessors) page says more about them.`,
  ],
  [
    `${FACTS.product} does not take payments through the service today, so no payment provider receives your information.`,
    "Payment companies receive what they need to take a payment, as Payments explains.",
  ],
];

/** The makers of the AI models that work on a company's records, and what each does (convex/lib/ai/registry.ts, chatModels.ts). */
const AI_SECTION: DocumentText["sections"][number] = {
  id: "ai-and-automated-decisions",
  heading: "AI and automated decisions",
  blocks: [
    {
      p: `${FACTS.product}'s agents use rules written in code and AI models run by other companies. The models read and draft messages, answer questions from a company's own records, read documents such as job applications, contracts and policies, look over job photos and videos, and prepare marketing words and pictures.`,
    },
    {
      p: "For each task we send the model what the task needs. Depending on the task, that can include names, contact details, messages, call transcripts, job details, application documents and photos. These companies run the models:",
    },
    {
      list: [
        "Anthropic does most of this work.",
        "OpenRouter passes requests on to AI models: when Anthropic cannot answer, and when someone in a company chooses a model made by OpenAI, Google, xAI, DeepSeek or Moonshot in Chat. We ask it to use only model hosts that do not collect the data.",
        "OpenAI makes a company's documents and notes searchable, and makes and edits marketing pictures.",
        "Google reviews job videos and makes marketing videos.",
        "ElevenLabs writes out the words of audio recordings a company adds, where that feature is on.",
      ],
    },
    {
      p: "Agents act only within the permissions each company's Owner sets for each action. In a new workspace, most actions a customer, cleaner or applicant would see start on Propose, which means a person approves them. The agent that looks after clients starts out able to do four things without approval: answer a client's question from their own records, acknowledge a request, acknowledge a complaint, and send the payment link for an existing invoice. The Owner can change any of these.",
    },
    {
      p: "Prices and pay are computed by code from the company's own settings, never by an AI model. Agents do not decide who is hired. There is one hiring step the Owner can hand over: letting an agent decline an applicant whose answers do not meet a fixed requirement published with the job. Characteristics protected by law are not used in hiring decisions.",
    },
  ],
};

const PAYMENTS_SECTION: DocumentText["sections"][number] = {
  id: "payments",
  heading: "Payments",
  blocks: [
    { p: "Payment companies take the payments. Full card and bank account numbers go straight to them and never reach our servers." },
    {
      list: [
        `When a company buys a ${FACTS.product} plan or credits: Stripe takes the payment, and Autumn keeps track of the company's plan, credits and purchases. We keep the card's brand, last four digits and expiry date.`,
        "When a customer pays a cleaning company online: the payment goes to that company's own Stripe or Square account, whichever it connected. We keep the amount, date, status and kind of payment, and the card's brand and last four digits when the payment company gives them.",
        `How cleaners are paid: ${FACTS.product} does not move cleaners' pay. We keep how each cleaner asked to be paid, such as a Zelle email or phone number, a Venmo name, or an address for a check.`,
        "Tax numbers: a company that registers for business texting gives us its legal details and tax ID. We store the tax ID encrypted, and send these details to Telnyx and the mobile carriers to register the company. Collecting cleaners' taxpayer numbers is built but not in use yet.",
      ],
    },
  ],
};

const CONNECTED_SECTION: DocumentText["sections"][number] = {
  id: "connected-accounts",
  heading: "Other accounts a company connects",
  blocks: [
    { p: "A company's Owner can connect other accounts the company uses. We receive what each account shares, and use it for the jobs the company connected it for:" },
    {
      list: [
        "Google: Gmail (reading and sending email in the inboxes the company connects), Calendar (adding visits and interviews to the chosen calendar, and seeing when chosen calendars are busy), Drive and Sheets (only the files and folders someone picks), Business Profile (reviews, replies and posts) and Google Ads (leads, results and campaigns, and, if the Owner turns it on, telling Google Ads which leads became booked visits).",
        "HighLevel and Quo: contacts, texts, emails and calls, including call transcripts where the company has them.",
        "QuickBooks Online: which company is connected. We do not read or write its books yet.",
      ],
    },
    { p: "A company that moves to us from other software or a spreadsheet can also bring in its own records, such as clients, properties, visits and cleaners." },
    { p: "We store the access keys for these accounts encrypted, and an Owner can disconnect an account at any time. When an agent works on what an account shares, such as an application that arrives in a hiring inbox, AI and automated decisions applies." },
    { p: `${FACTS.product}'s use and transfer of information received from Google APIs follows the Google API Services User Data Policy, including its Limited Use requirements.` },
  ],
};

const BUSINESS_CONTACTS = "People at businesses a company may want to work for: name, job title, work email address and phone number, found on public websites, in lists the company adds, or through Hunter, which finds and checks work email addresses.";
const AFTER_APPLICANTS = "Jobs, assignments and offers, and when each happened.";

/**
 * Version of December 28, 2026: corrects what the notice said about AI, payments and providers, from the code that
 * uses them. It names the AI companies and what they do, says how payments work, names the accounts a company can connect, and lists
 * every provider. Every other word is the 2026-12-27 text, which stays published as it was.
 */
export const PRIVACY_2026_12_28: DocumentText = {
  ...PRIVACY_2026_12_27,
  versionId: "privacy-2026-12-28",
  sections: PRIVACY_2026_12_27.sections.flatMap((section) => {
    if (section.id === "ai-and-automated-decisions") return [AI_SECTION, PAYMENTS_SECTION];
    const now = (words: string) => CORRECTED_2026_12_28.find(([old]) => old === words)?.[1] ?? words;
    const corrected = {
      ...section,
      blocks: section.blocks.map((block) => {
        if ("p" in block && block.p !== undefined) return { ...block, p: now(block.p) };
        if ("list" in block && block.list) return { ...block, list: block.list.flatMap((item) => (item === AFTER_APPLICANTS ? [BUSINESS_CONTACTS, item] : [now(item)])) };
        return block;
      }),
    };
    return section.id === "facebook-and-instagram" ? [corrected, CONNECTED_SECTION] : [corrected];
  }),
};

/** What Prospector's searches send and keep (docs/prospector/07-watches.md), as the owner approved the words on 2026-12-28. */
const ELEVENLABS_LINE = "ElevenLabs writes out the words of audio recordings a company adds, where that feature is on.";
const XAI_LINE = "xAI searches the public web and X for a company's agents, for example to find businesses that have just opened or cleaning contracts out for bid. We send it the question, the area to search and the kinds of business the company wants to work for. We tell our agents not to put anyone's personal details in a question, and we block questions that contain an email address or phone number.";
const X_POSTS_LINE = "Public posts on X that ask for a cleaner, when a company's Owner turns that search on: what the post asked for, the general area, the date if there is one, and a link to the post. We do not keep the name or username of the person who posted. The link still leads to their public post.";
const AI_COMPANIES = "the AI companies named under AI and automated decisions";

/**
 * Second version of December 28, 2026: says that xAI searches the web and X for a company's agents, and what is kept from public
 * posts on X. Every other word is the first 2026-12-28 text, which stays published as it was.
 */
export const PRIVACY_2026_12_28_B: DocumentText = {
  ...PRIVACY_2026_12_28,
  versionId: "privacy-2026-12-28b",
  sections: PRIVACY_2026_12_28.sections.map((section) => ({
    ...section,
    blocks: section.blocks.map((block) => {
      if (!("list" in block) || !block.list) return block;
      return {
        ...block,
        list: block.list.flatMap((item) => {
          if (item === ELEVENLABS_LINE) return [item, XAI_LINE];
          if (item === BUSINESS_CONTACTS) return [item, X_POSTS_LINE];
          return [section.id === "sharing" ? item.replace(AI_COMPANIES, `${AI_COMPANIES} (including xAI, which also searches the public web and X for us)`) : item];
        }),
      };
    }),
  })),
};

const APPLICANTS_LINE = `Job applicants, if the company uses ${FACTS.product} for hiring: the details the company records or the applicant gives when applying.`;
const HIRING_BEFORE = "Prices and pay are computed by code from the company's own settings, never by an AI model. Agents do not decide who is hired. There is one hiring step the Owner can hand over: letting an agent decline an applicant whose answers do not meet a fixed requirement published with the job. Characteristics protected by law are not used in hiring decisions.";

/**
 * Version of December 29, 2026: says which hiring steps a company's Owner can hand over, how each works and how an applicant
 * gets a person (docs/recruiter/15-screening-and-hiring-path.md). Every other word is the 2026-12-28b text, which stays
 * published as it was.
 */
export const PRIVACY_2026_12_29: DocumentText = {
  ...PRIVACY_2026_12_28_B,
  versionId: "privacy-2026-12-29",
  sections: PRIVACY_2026_12_28_B.sections.map((section) => ({
    ...section,
    blocks: section.blocks.flatMap((block) => {
      if ("list" in block && block.list) return [{ ...block, list: block.list.map((item) => (item === APPLICANTS_LINE ? `${APPLICANTS_LINE.slice(0, -1)}, and what follows from them: the result of checking their answers, notes from calls, offers, and the name typed to sign an agreement.` : item)) }];
      if (!("p" in block) || block.p !== HIRING_BEFORE) return [block];
      return [
        { p: "Prices and pay are computed by code from the company's own settings, never by an AI model." },
        {
          p: "The cleaning company decides who it hires, and no AI model makes that decision. In a new workspace a person at the company makes each hiring decision. Where these are offered, the company's Owner can hand over some hiring steps, each by its own approval, and can take them back at any time:",
        },
        {
          list: [
            "Checking answers. Software compares an applicant's answers to the application's set questions with requirements the Owner approved for the role, and can show how much of what the role prefers they meet. It does not use names, contact details, addresses, files or answers written in the applicant's own words.",
            "Sending an offer without an interview. The Owner approves one offer for a role. Software sends it to applicants who meet every requirement, up to the number of openings. Anyone who does not clearly meet them goes to a person. This step turns nobody down.",
            "Signing for the company. The Owner reads a role's working agreement and signs it ahead. The Owner's signature is added only after the new worker has read and signed their own copy, and the signed copy says so.",
            "Starting work. A new cleaner is made active once every check the company requires before work is recorded.",
            "Turning someone down. An agent can decline an applicant whose answers do not meet a fixed requirement published with the job.",
          ],
        },
        {
          p: "When a role's answers are checked this way, its application says so before the applicant sends it, and says whether an offer may follow automatically. An applicant can ask for a person to look at their application, or correct an answer, by replying to an email from the company. Characteristics protected by law are not used in hiring decisions.",
        },
      ];
    }),
  })),
};

const CALENDAR_BEFORE = "Calendar (adding visits and interviews to the chosen calendar, and seeing when chosen calendars are busy)";
const CALENDAR_AFTER = "Calendar (adding visits and interviews to the chosen calendar, showing the events on the calendars the Owner chooses to the company's Owners and Managers, and seeing when chosen calendars are busy; we keep an event's title, place, times and link, never its description or guests, and only that the time is busy when it is marked private)";

/** Says that events on the Google calendars an Owner chooses are shown on the company's Calendar, and what is kept of them (convex/lib/google/calendar.ts, shownEvent). */
export const PRIVACY_2026_12_30: DocumentText = {
  ...PRIVACY_2026_12_29,
  versionId: "privacy-2026-12-30",
  sections: PRIVACY_2026_12_29.sections.map((section) => ({
    ...section,
    blocks: section.id !== "connected-accounts" ? section.blocks : section.blocks.map((block) => ("list" in block && block.list ? { ...block, list: block.list.map((line) => line.replace(CALENDAR_BEFORE, CALENDAR_AFTER)) } : block)),
  })),
};
