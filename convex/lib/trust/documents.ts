/**
 * The public documents and their versions: the one list the record and the website share. The text of
 * each version lives in the website (src/lib/trust/documents). A version is never edited after it is
 * published: a change is a new version with a new id, so an acceptance always points at the exact text.
 *
 * Pure: no Convex or Next.js imports, so both sides can use it.
 */
export const DOCUMENT_KINDS = ["terms", "privacy", "cookies", "messaging", "security", "eula"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export type DocumentVersion = {
  /** Never reused, for example "terms-2026-11-16". */
  id: string;
  kind: DocumentKind;
  title: string;
  /** The date it takes effect, YYYY-MM-DD. Chosen by the owner, not computed. */
  effectiveOn: string;
  /** What changed from the version before, in one line. */
  summary: string;
  /**
   * A material change people who already have an account are told about in the product (the Privacy notice
   * promises it): plain words shown in the workspace until they close it, for NOTICE_DAYS after effectiveOn.
   */
  notice?: string;
  /**
   * The owner approved this version for publication directly, so it is in force without a staff
   * publication record. Staff can still withdraw it in Staff › Trust: a record always wins.
   */
  ownerApproved?: { on: string; note: string };
};

export const DOCUMENT_TITLES: Record<DocumentKind, string> = {
  terms: "Terms of Service",
  privacy: "Privacy Notice",
  cookies: "Cookies and Tracking",
  messaging: "Messaging Practices",
  security: "Security Overview",
  eula: "End-User License Agreement",
};

/** Every version ever published, oldest first within a kind. */
export const DOCUMENT_VERSIONS: readonly DocumentVersion[] = [
  { id: "terms-2026-11-16", kind: "terms", title: DOCUMENT_TITLES.terms, effectiveOn: "2026-11-16", summary: "First version." },
  { id: "terms-2026-12-22", kind: "terms", title: DOCUMENT_TITLES.terms, effectiveOn: "2026-12-22", summary: "Names Selestial LLC, in place of Divine Agency LLC, as the company that runs Selestial. Nothing else changes.", notice: "Selestial is now run by Selestial LLC, in place of Divine Agency LLC. The Terms of Service name the new company; nothing else in them changes.", ownerApproved: { on: "2026-12-22", note: "The owner asked on 2026-12-22 to replace Divine Agency LLC with Selestial LLC and keep the mailing address." } },
  { id: "terms-2026-12-22b", kind: "terms", title: DOCUMENT_TITLES.terms, effectiveOn: "2026-12-22", summary: "Gives the mailing address with its suite: 7404 Executive Place, Suite 400 #1014. Nothing else changes.", notice: "Selestial is now run by Selestial LLC, in place of Divine Agency LLC. The Terms of Service name the new company and give its full mailing address; nothing else in them changes.", ownerApproved: { on: "2026-12-22", note: "The owner asked on 2026-12-22 to use the Suite 400 #1014 address everywhere." } },
  { id: "terms-2026-12-24", kind: "terms", title: DOCUMENT_TITLES.terms, effectiveOn: "2026-12-24", summary: "Names Divine Agency LLC, which operates Selestial, in place of Selestial LLC. Nothing else changes.", notice: "Selestial is operated by Divine Agency LLC. The Terms of Service name it again, in place of Selestial LLC; nothing else in them changes.", ownerApproved: { on: "2026-12-24", note: "The owner asked on 2026-12-24 to name Divine Agency LLC, which operates Selestial, again in place of Selestial LLC." } },
  { id: "terms-2026-12-28", kind: "terms", title: DOCUMENT_TITLES.terms, effectiveOn: "2026-12-28", summary: "Says how paying works: plans, credits and message funds are bought through the service with Stripe, and a company's own customers pay into its own Stripe or Square account. Nothing else changes.", notice: "The Terms of Service now say how paying works: plans, credits and message funds are bought through Selestial with Stripe, and your customers' payments go to your own Stripe or Square account. Your prices don't change. Selestial is operated by Divine Agency LLC. The Terms of Service name it again, in place of Selestial LLC; nothing else in them changes.", ownerApproved: { on: "2026-12-28", note: "The owner asked on 2026-12-28 to correct the line on payments and publish it." } },
  { id: "privacy-2026-11-16", kind: "privacy", title: DOCUMENT_TITLES.privacy, effectiveOn: "2026-11-16", summary: "First version." },
  { id: "privacy-2026-11-27", kind: "privacy", title: DOCUMENT_TITLES.privacy, effectiveOn: "2026-11-27", summary: "Says that a company's records are kept after its plan ends, and deleted within 90 days of the Owner asking or of a plan cancelled for non-payment.", notice: "A company's records now stay in its workspace after its plan ends, so it can come back or export them. They're deleted within 90 days when the Owner asks us to delete the company, or when a plan is cancelled for non-payment.", ownerApproved: { on: "2026-11-27", note: "The owner approved publishing the reworded retention line on 2026-11-27." } },
  { id: "privacy-2026-12-10", kind: "privacy", title: DOCUMENT_TITLES.privacy, effectiveOn: "2026-12-10", summary: "Adds a section on mobile numbers and text messages (never shared with third parties or affiliates for marketing), and names Telnyx as the provider that delivers texts.", notice: "A company's records now stay in its workspace after its plan ends, so it can come back or export them. They're deleted within 90 days when the Owner asks us to delete the company, or when a plan is cancelled for non-payment. The notice also has a new section on mobile numbers and text messages: they're never shared with third parties or affiliates for marketing.", ownerApproved: { on: "2026-12-11", note: "The owner asked on 2026-12-11 to publish this Privacy Notice version, which Selestial's 10DLC campaign links to." } },
  { id: "privacy-2026-12-22", kind: "privacy", title: DOCUMENT_TITLES.privacy, effectiveOn: "2026-12-22", summary: "Names Selestial LLC, in place of Divine Agency LLC, as the company that runs Selestial. Nothing else changes.", notice: "Selestial is now run by Selestial LLC, in place of Divine Agency LLC. A company's records now stay in its workspace after its plan ends, so it can come back or export them. They're deleted within 90 days when the Owner asks us to delete the company, or when a plan is cancelled for non-payment. The notice also has a new section on mobile numbers and text messages: they're never shared with third parties or affiliates for marketing.", ownerApproved: { on: "2026-12-22", note: "The owner asked on 2026-12-22 to replace Divine Agency LLC with Selestial LLC and keep the mailing address." } },
  { id: "privacy-2026-12-22b", kind: "privacy", title: DOCUMENT_TITLES.privacy, effectiveOn: "2026-12-22", summary: "Gives the mailing address with its suite: 7404 Executive Place, Suite 400 #1014. Nothing else changes.", notice: "Selestial is now run by Selestial LLC, in place of Divine Agency LLC. A company's records now stay in its workspace after its plan ends, so it can come back or export them. They're deleted within 90 days when the Owner asks us to delete the company, or when a plan is cancelled for non-payment. The notice also has a new section on mobile numbers and text messages: they're never shared with third parties or affiliates for marketing.", ownerApproved: { on: "2026-12-22", note: "The owner asked on 2026-12-22 to use the Suite 400 #1014 address everywhere." } },
  { id: "privacy-2026-12-24", kind: "privacy", title: DOCUMENT_TITLES.privacy, effectiveOn: "2026-12-24", summary: "Names Divine Agency LLC, which operates Selestial, in place of Selestial LLC. Nothing else changes.", notice: "Selestial is operated by Divine Agency LLC, which this notice names again in place of Selestial LLC. A company's records now stay in its workspace after its plan ends, so it can come back or export them. They're deleted within 90 days when the Owner asks us to delete the company, or when a plan is cancelled for non-payment. The notice also has a new section on mobile numbers and text messages: they're never shared with third parties or affiliates for marketing.", ownerApproved: { on: "2026-12-24", note: "The owner asked on 2026-12-24 to name Divine Agency LLC, which operates Selestial, again in place of Selestial LLC." } },
  { id: "privacy-2026-12-25", kind: "privacy", title: DOCUMENT_TITLES.privacy, effectiveOn: "2026-12-25", summary: "Adds live chat with our team: what we keep, and that Crisp provides it.", notice: "The Privacy Notice now covers live chat with our team: when you use it, we keep your name, email address, company name and what you write or attach, and Crisp, which provides the chat, receives them. Selestial is operated by Divine Agency LLC, which this notice names again in place of Selestial LLC. A company's records now stay in its workspace after its plan ends, so it can come back or export them. They're deleted within 90 days when the Owner asks us to delete the company, or when a plan is cancelled for non-payment. The notice also has a new section on mobile numbers and text messages: they're never shared with third parties or affiliates for marketing.", ownerApproved: { on: "2026-12-25", note: "The owner approved the live chat wording on 2026-12-25." } },
  { id: "privacy-2026-12-26", kind: "privacy", title: DOCUMENT_TITLES.privacy, effectiveOn: "2026-12-26", summary: "Takes out live chat, which was removed from the app. Nothing else changes.", notice: "Live chat with our team was removed from the app, so the Privacy Notice no longer covers it. Selestial is operated by Divine Agency LLC, which this notice names again in place of Selestial LLC. A company's records now stay in its workspace after its plan ends, so it can come back or export them. They're deleted within 90 days when the Owner asks us to delete the company, or when a plan is cancelled for non-payment. The notice also has a new section on mobile numbers and text messages: they're never shared with third parties or affiliates for marketing.", ownerApproved: { on: "2026-12-26", note: "The owner asked on 2026-12-26 to remove Crisp live chat completely; the words are the ones in force before it." } },
  { id: "privacy-2026-12-27", kind: "privacy", title: DOCUMENT_TITLES.privacy, effectiveOn: "2026-12-27", summary: "Adds a section on leads and ad results from Facebook and Instagram: what we receive, how it is used, what a company can choose to send back to Meta, how long it is kept and how to have it deleted.", notice: "The Privacy Notice now covers leads and ad results from Facebook and Instagram, for companies that connect them: what we receive, what we use it for, and what an Owner can choose to send back to Meta. Live chat with our team was removed from the app, so the Privacy Notice no longer covers it. Selestial is operated by Divine Agency LLC, which this notice names again in place of Selestial LLC. A company's records now stay in its workspace after its plan ends, so it can come back or export them. They're deleted within 90 days when the Owner asks us to delete the company, or when a plan is cancelled for non-payment. The notice also has a new section on mobile numbers and text messages: they're never shared with third parties or affiliates for marketing.", ownerApproved: { on: "2026-12-27", note: "The owner asked on 2026-12-27 to update the notice to cover leads from Meta. It is published when the owner has the change merged." } },
  { id: "privacy-2026-12-28", kind: "privacy", title: DOCUMENT_TITLES.privacy, effectiveOn: "2026-12-28", summary: "Corrects what it said about AI, payments and providers: names the companies that run the AI models and what they do, says how payments work, names the accounts a company can connect, and lists every provider.", notice: "The Privacy Notice now names the companies that run our AI models and what we send them, says how payments work, and lists every provider and the accounts a company can connect. The Privacy Notice now covers leads and ad results from Facebook and Instagram, for companies that connect them: what we receive, what we use it for, and what an Owner can choose to send back to Meta. Live chat with our team was removed from the app, so the Privacy Notice no longer covers it. Selestial is operated by Divine Agency LLC, which this notice names again in place of Selestial LLC. A company's records now stay in its workspace after its plan ends, so it can come back or export them. They're deleted within 90 days when the Owner asks us to delete the company, or when a plan is cancelled for non-payment. The notice also has a new section on mobile numbers and text messages: they're never shared with third parties or affiliates for marketing.", ownerApproved: { on: "2026-12-27", note: "The owner asked on 2026-12-27 to correct the lines on AI and payments from the integrations in the code. It is published when the owner has the change merged." } },
  { id: "privacy-2026-12-28b", kind: "privacy", title: DOCUMENT_TITLES.privacy, effectiveOn: "2026-12-28", summary: "Says that xAI searches the public web and X for a company's agents and what we send it, and what we keep from public posts on X that ask for a cleaner.", notice: "The Privacy Notice now says that xAI searches the public web and X for our agents, and what we keep from public posts that ask for a cleaner. It also names the companies that run our AI models and what we send them, says how payments work, and lists every provider and the accounts a company can connect. The Privacy Notice now covers leads and ad results from Facebook and Instagram, for companies that connect them: what we receive, what we use it for, and what an Owner can choose to send back to Meta. Live chat with our team was removed from the app, so the Privacy Notice no longer covers it. Selestial is operated by Divine Agency LLC, which this notice names again in place of Selestial LLC. A company's records now stay in its workspace after its plan ends, so it can come back or export them. They're deleted within 90 days when the Owner asks us to delete the company, or when a plan is cancelled for non-payment. The notice also has a new section on mobile numbers and text messages: they're never shared with third parties or affiliates for marketing.", ownerApproved: { on: "2026-12-28", note: "The owner approved the words on xAI and public X posts on 2026-12-28 and asked for them to be added to the site." } },
  { id: "cookies-2026-11-16", kind: "cookies", title: DOCUMENT_TITLES.cookies, effectiveOn: "2026-11-16", summary: "First version." },
  { id: "cookies-2026-11-29", kind: "cookies", title: DOCUMENT_TITLES.cookies, effectiveOn: "2026-11-29", summary: "Lists the campaign attribution cookie (selestial_attr) and says what is sent to Meta from our servers when Advertising is allowed.", ownerApproved: { on: "2026-11-29", note: "The owner asked to publish the cookie page update on 2026-11-29." } },
  { id: "cookies-2026-12-25", kind: "cookies", title: DOCUMENT_TITLES.cookies, effectiveOn: "2026-12-25", summary: "Lists live chat, which Crisp provides on the app pages.", ownerApproved: { on: "2026-12-25", note: "The owner approved the live chat wording on 2026-12-25." } },
  { id: "cookies-2026-12-26", kind: "cookies", title: DOCUMENT_TITLES.cookies, effectiveOn: "2026-12-26", summary: "Takes out live chat, which was removed from the app. Nothing else changes.", ownerApproved: { on: "2026-12-26", note: "The owner asked on 2026-12-26 to remove Crisp live chat completely; the words are the ones in force before it." } },
  { id: "messaging-2026-11-16", kind: "messaging", title: DOCUMENT_TITLES.messaging, effectiveOn: "2026-11-16", summary: "First version." },
  { id: "messaging-2026-12-10", kind: "messaging", title: DOCUMENT_TITLES.messaging, effectiveOn: "2026-12-10", summary: "Adds the terms of Selestial's own text program (codes, security notices and account notifications), which its carrier registration links to, and drops the note that texting is not live.", ownerApproved: { on: "2026-12-11", note: "The owner asked on 2026-12-11 to publish this Messaging Practices version, which Selestial's 10DLC campaign links to." } },
  { id: "messaging-2026-12-22", kind: "messaging", title: DOCUMENT_TITLES.messaging, effectiveOn: "2026-12-22", summary: "Names Selestial LLC, in place of Divine Agency LLC, as the company that runs Selestial. Nothing else changes.", ownerApproved: { on: "2026-12-22", note: "The owner asked on 2026-12-22 to replace Divine Agency LLC with Selestial LLC and keep the mailing address." } },
  { id: "messaging-2026-12-24", kind: "messaging", title: DOCUMENT_TITLES.messaging, effectiveOn: "2026-12-24", summary: "Names Divine Agency LLC, which operates Selestial, in place of Selestial LLC. Nothing else changes.", ownerApproved: { on: "2026-12-24", note: "The owner asked on 2026-12-24 to name Divine Agency LLC, which operates Selestial, again in place of Selestial LLC." } },
  { id: "security-2026-11-16", kind: "security", title: DOCUMENT_TITLES.security, effectiveOn: "2026-11-16", summary: "First version." },
  { id: "security-2026-12-26", kind: "security", title: DOCUMENT_TITLES.security, effectiveOn: "2026-12-26", summary: "Says which client-care actions start without approval, and the one hiring step an Owner can hand to an agent.", ownerApproved: { on: "2026-12-26", note: "The owner asked on 2026-12-26 to correct the Security Overview's line on actions that need approval, and to publish it." } },
  { id: "security-2026-12-26b", kind: "security", title: DOCUMENT_TITLES.security, effectiveOn: "2026-12-26", summary: "Says how Selestial staff can open a company's workspace: only through a support session.", ownerApproved: { on: "2026-12-26", note: "The owner approved replacing the staff access line on 2026-12-26 and asked to publish it. The words on extending a session were added so that it matches how sessions work." } },
  { id: "eula-2026-11-24", kind: "eula", title: DOCUMENT_TITLES.eula, effectiveOn: "2026-11-24", summary: "First version.", ownerApproved: { on: "2026-11-24", note: "The owner approved publishing the EULA on 2026-11-24." } },
  { id: "eula-2026-12-22", kind: "eula", title: DOCUMENT_TITLES.eula, effectiveOn: "2026-12-22", summary: "Names Selestial LLC, in place of Divine Agency LLC, as the company that runs Selestial. Nothing else changes.", ownerApproved: { on: "2026-12-22", note: "The owner asked on 2026-12-22 to replace Divine Agency LLC with Selestial LLC and keep the mailing address." } },
  { id: "eula-2026-12-22b", kind: "eula", title: DOCUMENT_TITLES.eula, effectiveOn: "2026-12-22", summary: "Gives the mailing address with its suite: 7404 Executive Place, Suite 400 #1014. Nothing else changes.", ownerApproved: { on: "2026-12-22", note: "The owner asked on 2026-12-22 to use the Suite 400 #1014 address everywhere." } },
  { id: "eula-2026-12-24", kind: "eula", title: DOCUMENT_TITLES.eula, effectiveOn: "2026-12-24", summary: "Names Divine Agency LLC, which operates Selestial, in place of Selestial LLC. Nothing else changes.", ownerApproved: { on: "2026-12-24", note: "The owner asked on 2026-12-24 to name Divine Agency LLC, which operates Selestial, again in place of Selestial LLC." } },
];

/** How long a changed document is announced in the product after it takes effect. */
export const NOTICE_DAYS = 90;

/** The changes to announce now: versions with a notice, in force, effective within NOTICE_DAYS and newest of their kind. */
export function noticesDue(publications: readonly PublicationLike[], now: number): DocumentVersion[] {
  return DOCUMENT_VERSIONS.filter((version) => {
    if (!version.notice || currentVersion(version.kind).id !== version.id || !inForce(version, publications)) return false;
    const from = Date.parse(`${version.effectiveOn}T00:00:00Z`);
    return now >= from && now < from + NOTICE_DAYS * 86_400_000;
  });
}

/** The newest version of a kind: the one in force and the one a person accepts. */
export function currentVersion(kind: DocumentKind): DocumentVersion {
  const rows = DOCUMENT_VERSIONS.filter((row) => row.kind === kind);
  return rows[rows.length - 1];
}

export function versionById(id: string): DocumentVersion | null {
  return DOCUMENT_VERSIONS.find((row) => row.id === id) ?? null;
}

/** A staff publication record for a version, as the trust records hold it. */
export type PublicationLike = { documentId: string; status: string };

/**
 * Whether a version is in force: published by staff, or approved by the owner with no staff record
 * saying otherwise. A withdrawal in Staff › Trust always takes it out of force.
 */
export function inForce(version: DocumentVersion, publications: readonly PublicationLike[]): boolean {
  const record = publications.find((row) => row.documentId === version.id);
  if (record) return record.status === "published";
  return version.ownerApproved !== undefined;
}
