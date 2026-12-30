import { FACTS, type DocumentText } from "./types";

export const COOKIES: DocumentText = {
  versionId: "cookies-2026-11-16",
  kind: "cookies",
  lead: `This page lists the cookies and similar tools ${FACTS.site} may use, what each is for, and how you choose. Anything optional stays off until you turn it on.`,
  sections: [
    {
      id: "what-this-covers",
      heading: "What this page covers",
      blocks: [
        {
          p: `A cookie is a small file a website stores in your browser. Some tools use similar browser storage instead. This page covers both, on ${FACTS.site} and the ${FACTS.product} service.`,
        },
        {
          p: `There are three categories. Essential cookies are always on, because sign-in and your cookie choice cannot work without them. Analytics and Advertising are optional and are off until you choose to turn them on.`,
        },
      ],
    },
    {
      id: "categories",
      heading: "Categories",
      blocks: [
        {
          table: {
            head: ["Category", "What it is for", "Until you choose"],
            rows: [
              ["Essential", `Signing in, keeping you signed in, and remembering your cookie choice.`, "On"],
              ["Analytics", "Counting visits and seeing which public pages are read.", "Off"],
              ["Advertising", `Measuring whether our ads lead people to ${FACTS.product}.`, "Off"],
            ],
          },
        },
      ],
    },
    {
      id: "cookie-list",
      heading: "The cookies and tools",
      blocks: [
        {
          table: {
            head: ["Tool", "Provider", "Category", "Cookies or storage", "Purpose"],
            rows: [
              ["Sign-in", "Clerk", "Essential", "Sign-in and session cookies, on the app pages", "Signs you in and keeps your session secure."],
              ["Cookie choice", FACTS.product, "Essential", "selestial_consent, kept for 12 months", "Remembers what you chose, so the banner does not ask again."],
              ["Vercel Web Analytics", "Vercel", "Analytics", "No cookies, according to Vercel", "Counts page views and where visitors come from."],
              ["Google Analytics 4", "Google", "Analytics", "_ga and _ga_<id>", "Measures how the public site is used."],
              ["Google Ads conversion tag", "Google", "Advertising", "_gcl_au and other Google ad-measurement cookies", "Tells us when someone who clicked our ad goes on to start the assessment."],
              ["Meta Pixel", "Meta", "Advertising", "_fbp, and _fbc after an ad click", "Measures visits that come from our ads on Facebook and Instagram."],
            ],
          },
        },
        {
          note: "Some of the optional tools may not be switched on yet. Cookie preferences shows which ones are in use right now.",
        },
      ],
    },
    {
      id: "your-choice",
      heading: "How you choose",
      blocks: [
        {
          list: [
            "Optional tools stay off until you choose. Nothing optional loads before then.",
            "Closing the banner is not a choice. Optional tools stay off and the banner asks again on your next visit.",
            "Rejecting is as easy as accepting: both are one click, side by side.",
            "You can choose Analytics and Advertising separately.",
            "Your choice lasts 12 months, or until you change it. Then we ask again.",
            "If we add tools or categories that need a new choice, we ask again.",
          ],
        },
      ],
    },
    {
      id: "changing-your-choice",
      heading: "Changing your mind",
      blocks: [
        {
          p: `Open Cookie preferences in the footer of any public page. It shows the tools in use right now and lets you turn each category on or off.`,
        },
        {
          p: "When you turn a category off, the page reloads and the optional cookies our site can remove are removed. Cookies stored by another company's website can only be removed from your browser settings.",
        },
      ],
    },
    {
      id: "global-privacy-control",
      heading: "Global Privacy Control",
      blocks: [
        {
          p: "If your browser sends a Global Privacy Control signal, we treat it as opting out. Advertising stays off whatever else you choose. Analytics stays off unless you turn it on yourself after the signal was sent.",
        },
      ],
    },
    {
      id: "where-tools-never-run",
      heading: "Where optional tools never run",
      blocks: [
        {
          p: "Optional tools run only on our public pages. Whatever you choose, they never run on:",
        },
        {
          list: [
            "the signed-in workspace;",
            "sign-in and account pages;",
            "invitation pages;",
            "the task pages cleaners and applicants open from a link;",
            "the privacy and security request forms;",
            "any address that carries a token or other secret.",
          ],
        },
        {
          p: "When an optional tool runs, it is told the path of the page only. It is never given the rest of the address, so a code or email address in a link is not passed on.",
        },
      ],
    },
    {
      id: "more-information",
      heading: "More information and contact",
      blocks: [
        {
          p: `The [Privacy Notice](/privacy) explains how we use personal information, including what these tools collect. The [Subprocessors](/security/subprocessors) page lists the providers that process data for ${FACTS.product}.`,
        },
        {
          p: `When this page changes, we publish a new version with a new date. Questions: [${FACTS.privacyEmail}](mailto:${FACTS.privacyEmail}).`,
        },
      ],
    },
  ],
};

const ATTRIBUTION_ROW = [
  "Campaign attribution",
  FACTS.product,
  "Analytics or Advertising",
  "selestial_attr, kept for 90 days, on selestial.io and its subdomains",
  "Remembers which campaign link brought you here (its utm_ and placement values), so we know which ads lead to customers. The ad click id (fbclid) is kept only if you allow Advertising.",
];

/**
 * Version of November 29, 2026 (the Owner's approval of that date): lists the campaign attribution cookie and
 * says what is sent to Meta from Selestial's servers when Advertising is allowed (docs/marketing/meta-conversions.md).
 * Every other word is the 2026-11-16 text, which stays published as it was.
 */
export const COOKIES_2026_11_29: DocumentText = {
  ...COOKIES,
  versionId: "cookies-2026-11-29",
  sections: COOKIES.sections.flatMap((section) => {
    if (section.id === "cookie-list") {
      const updated = {
        ...section,
        blocks: section.blocks.map((block) => ("table" in block && block.table ? { ...block, table: { ...block.table, rows: [...block.table.rows, ATTRIBUTION_ROW] } } : block)),
      };
      return [
        updated,
        {
          id: "server-events",
          heading: "Measurement from our servers",
          blocks: [
            {
              p: `If you allow Advertising and then create a ${FACTS.product} account, open a checkout or pay for your first plan, we also tell Meta about it from our servers, so we can see which ads lead to customers.`,
            },
            {
              list: [
                "What happened: an account was created, a checkout was opened, or a first payment was made, with its amount and currency.",
                "Your email address, hashed so it can't be read, and an id for your company, hashed the same way.",
                "Meta's own cookies from your browser (_fbp, _fbc) and your browser type.",
              ],
            },
            {
              p: "We never send names, messages, applicant, cleaner or customer information, documents, or anything from inside your workspace. If you don't allow Advertising, or your browser sends a Global Privacy Control signal, nothing is sent from our servers either.",
            },
          ],
        },
      ];
    }
    if (section.id === "where-tools-never-run") {
      return [{ ...section, blocks: [...section.blocks, { p: "Our own campaign cookie keeps only the campaign values listed above and the path of the page you arrived on. It never keeps a code, an email address or anything else from the rest of the address." }] }];
    }
    return [section];
  }),
};

const LIVE_CHAT_ROW = ["Live chat", "Crisp", "Essential", "crisp-client cookie and storage, on the app pages, up to 6 months", "Keeps your conversation with our team."];

/**
 * Version of December 25, 2026: lists live chat (Crisp, removed the next day), in the words the Owner approved that
 * day. Every other word is the 2026-11-29 text.
 */
export const COOKIES_2026_12_25: DocumentText = {
  ...COOKIES_2026_11_29,
  versionId: "cookies-2026-12-25",
  sections: COOKIES_2026_11_29.sections.map((section) =>
    section.id === "cookie-list"
      ? {
          ...section,
          // With the other essential ones: after sign-in and the cookie choice.
          blocks: section.blocks.map((block) => ("table" in block && block.table ? { ...block, table: { ...block.table, rows: [...block.table.rows.slice(0, 2), LIVE_CHAT_ROW, ...block.table.rows.slice(2)] } } : block)),
        }
      : section,
  ),
};

/** Live chat with Crisp was removed on December 26, 2026: the 2026-11-29 words again, exactly. */
export const COOKIES_2026_12_26: DocumentText = { ...COOKIES_2026_11_29, versionId: "cookies-2026-12-26" };

const WEBSITE_CHAT_ROW = ["Website chat", "HighLevel", "Advertising", "Browser storage: a visit id, how you arrived, and your place in the chat", "Lets you message our team from a public page."];

/**
 * Version of December 30, 2026: lists the website chat (docs/marketing/ghl-chat-widget.md), which waits for the visitor's
 * Advertising choice, and says what it receives. Every other word is the 2026-12-26 text.
 */
export const COOKIES_2026_12_30: DocumentText = {
  ...COOKIES_2026_12_26,
  versionId: "cookies-2026-12-30",
  sections: COOKIES_2026_12_26.sections.flatMap((section) => {
    if (section.id === "cookie-list") {
      return [
        {
          ...section,
          blocks: section.blocks.map((block) => ("table" in block && block.table ? { ...block, table: { ...block.table, rows: [...block.table.rows, WEBSITE_CHAT_ROW] } } : block)),
        },
        {
          id: "website-chat",
          heading: "The website chat",
          blocks: [
            {
              p: "If you allow Advertising, some public pages show a chat where you can message our team. HighLevel provides it. HighLevel and our team receive what you write and the contact details you give.",
            },
            {
              p: "The chat also keeps a visit id in your browser, with how you arrived: the address of the page, the site you came from, and the campaign values and ad click ids in the link. HighLevel can receive these too.",
            },
            {
              p: "If you don't allow Advertising, or your browser sends a Global Privacy Control signal, the chat never loads. You can still reach us from the Contact links on our pages.",
            },
          ],
        },
      ];
    }
    if (section.id === "where-tools-never-run") {
      return [{ ...section, blocks: [...section.blocks, { p: "The website chat runs HighLevel's own program, which can read the whole address of the page, campaign values included. It never loads on an address that carries a token or other secret." }] }];
    }
    return [section];
  }),
};
