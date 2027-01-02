/**
 * Which part of the product a change belongs to, for the audit log (convex/auditLog.ts), and which presses aren't changes.
 *
 * A change is known by the function that made it, "services:publish". Each file belongs to one place. A new file with a
 * change in it has to be given one: convex/auditLog.test.ts fails until it is.
 */

export const AUDIT_AREAS = ["business", "team", "clients", "schedule", "cleaners", "hiring", "sales", "messages", "money", "marketing", "agents", "agreements", "apps", "billing", "privacy"] as const;
export type AuditArea = (typeof AUDIT_AREAS)[number];

export const AUDIT_AREA_NAMES: Record<AuditArea, string> = {
  business: "Business settings",
  team: "Team and sign-in",
  clients: "Clients",
  schedule: "Visits and schedule",
  cleaners: "Cleaners",
  hiring: "Hiring",
  sales: "Sales and booking",
  messages: "Messages",
  money: "Revenue and pay",
  marketing: "Marketing",
  agents: "Agents",
  agreements: "Agreements",
  apps: "Connected apps",
  billing: "Your Selestial plan",
  privacy: "Privacy and support",
};

/** The first that matches a file's name wins, so what is more particular comes first. */
const PLACES: readonly [RegExp, AuditArea][] = [
  [/^(members|invitations|teamSecurity|singleSignOn|branches|membership|developer|apiKeys|mcp)/, "team"],
  [/^(recruiter|applica|hiring|interviews|phoneScreens|screening|assessments|onboarding|requirements|orientation)/, "hiring"],
  [/^(finance|expenses|teamPay|pay[A-Z]|paymentHolds|connectPay|ownStripe|stripeSignIn|clientBilling|quickbooks|commercialBilling|messagingFunds|cleanerPay|tax)/, "money"],
  [/^(billing|cancellation|trial|founding|referral|enterprise|entitlement|credits|plans?Offer)/, "billing"],
  [/^(google|connectors|jobber|highlevel|quo|integrations|inboxes|migration|sandbox|serpapi|zapier|webhooks)/, "apps"],
  [/^(marketing|creative|growth|launch|prospector|emailBranding)/, "marketing"],
  [/^(sales|proposals|pipeline|booking|quotes|estimates|commercialBids|commercialReading|requests)/, "sales"],
  [/^(companyAgreements|agreement|commercialCommitments|commercialContracts|commercialHandoff|commercialPortal|consentDisclosures)/, "agreements"],
  [/^(clientConversations|inbox|sms|texting|businessTexting|managedEmail|email|notices|notifications|communications|messag)/, "messages"],
  [/^(jobs|assignments|dispatch|coverage|crews|fieldOps|fieldTime|calendar|commercialFacilities|commercialWorkOrders|commercialReports|commercialSupplies|commercialInspections|schedule|quality|routes)/, "schedule"],
  [/^(cleaner|personnel|availability|workforce|coaching|subcontract|myWork|portal|teamDirectory)/, "cleaners"],
  [/^(clients|clientImports|clientProperties|servicePlans|customers|properties|propertyPrices|plans|clientCare|retention|care|recurring|memberships|planLinks|contacts)/, "clients"],
  [/^(agent|tasks|approval|permissions|controls|configurationPlans|configure|objectives|workflow|chatArtifacts|learning|knowledge|activation|impact|performance|valueReport|standingGrants|ai$|ai[A-Z]|setupWork|setupPreview)/, "agents"],
  [/^(consent|compliance|dataRights|companyDeletion|trust|support|fileChecks|operations|auditLog)/, "privacy"],
  [/^(companies|services|setup|checklists?|businessRules|settings|mobile|waitlist|acquisition)/, "business"],
];

export function placeOf(module: string): AuditArea | null {
  return PLACES.find(([pattern]) => pattern.test(module))?.[1] ?? null;
}

/** Files where a press changes nothing about the company: what someone read, typed and hasn't sent, or said to an agent. What an agent then does for them is recorded. */
const QUIET_FILES = new Set(["tutorials", "drafts", "clientFailures", "releaseFeed", "mobile", "acquisition", "acquisitionIntake", "agentChat", "chat", "supportAssistant", "sandboxMeta", "sandboxSample"]);
/** The same, by the function's own name wherever it is: getting ready to upload, marking read, asking for a fresh look. */
const QUIET = new Set([
  "uploadUrl", "photoUploadUrl", "generateUploadUrl", "registerUpload", "checkUpload", "recordingUrl",
  "markRead", "markAllRead", "markSeen", "heartbeat", "leave", "dismissDocumentNotice", "dismissIntent", "dismissChecklist",
  "refresh", "refreshChoices", "refreshLocations", "refreshForms", "refreshAccount", "refreshResults", "refreshOne", "recheck", "checkNow", "checkAgain", "checkPayment", "checkPayout", "checkCard", "checkBank", "checkLogo", "checkMessage", "locate", "readNow", "readInboxNow", "loadMoreInvoices",
  "ensure", "ensureStarter", "prepareDirectory", "noteCheckout", "goTo", "enter", "touch",
]);

/** Whether a press is worth a line. */
export function countsAsChange(did: string): boolean {
  const [module, name] = did.split(":");
  return Boolean(name) && !QUIET_FILES.has(module) && !QUIET.has(name);
}

/** What kind of change a function's name says it is, for one with no words of its own. */
export function verbOf(did: string): "added" | "removed" | "approved" | "sent" | "changed" {
  const name = did.split(":")[1] ?? "";
  if (/^(create|add|invite|start|import|new)/.test(name)) return "added";
  if (/^(remove|delete|archive|discard|revoke|cancel|withdraw|end)/.test(name)) return "removed";
  if (/^(approve|publish|confirm|accept)/.test(name)) return "approved";
  if (/^(send|reply|share|resend)/.test(name)) return "sent";
  return "changed";
}
