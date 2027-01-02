/**
 * @vitest-environment node
 *
 * Convex runs a scheduled action once. If it throws, loses its last write or its machine stops, nothing runs it again. So
 * every action that is scheduled needs an answer to "who finds it if it dies?", and this list is where that is asked.
 *
 * A new one fails here until it is added. Before adding it, make sure one of these is true:
 *
 *   - its record says it is under way, and a sweep looks for records that have said so too long (convex/stuckWork.ts has the
 *     pattern, and tests lose the job with `loseJob` and `sweepAfter` from tests/harness.ts); or
 *   - something that runs on a schedule does the same work again anyway; or
 *   - losing it costs nobody anything, and the person who asked can simply ask again.
 *
 * Those here on December 31, 2026 were read for the first and third in docs/reliability/44-stress-pass.md and
 * docs/reliability/45-provider-recovery.md. Being on the list isn't proof by itself.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

const KNOWN: Record<string, string> = {
  // A press's own record says it is under way and the sweep reads what is true (singleSignOn.test.ts). Forgetting tries again for a day and a half, then says so.
  singleSignOn: "forget work",
  acquisition: "invoicePaid",
  activation: "execute",
  "agents.collab.again": "insist",
  "agents.memory.embed": "embedOne",
  "agents.runtime.loop": "run",
  agreementFiles: "inspect",
  agreementSigning: "dispatch fetchSigned remindAtProvider withdrawAtProvider",
  // Opens months ahead of time. A company it never reached has its month opened by its first paid call (lib/aiBudget/paid.ts).
  aiBudget: "prepare",
  applicantReading: "read",
  billing: "checkPurchase runIntent settle syncCompany",
  billingCardCheck: "authenticationEnded retryRelease run",
  billingCardUpdate: "create finish",
  billingCheckoutForm: "check",
  billingHosted: "check",
  billingLock: "cancelUnpaid recheck",
  billingWorkspace: "run",
  cancellation: "applyOffer loadFacts",
  cardForms: "close create sync",
  chatRuns: "execute",
  cleanerOnboarding: "prepareTaxDocument",
  clientCareWork: "read",
  commercialReading: "runDictation runReading",
  companyDeletion: "run",
  configurationPlans: "drive",
  configure: "run",
  connectPay: "bankPage payeePage readBank readPayees step",
  connectors: "checkHousecall run",
  coverage: "locateProperty locateSession locateSessionZip",
  creativeProduction: "authorize price renderStep",
  dataRights: "buildExport",
  demoFollowUp: "openVideo",
  demoResearch: "run",
  demoSequence: "alertHost deliver reconcile",
  demoTexts: "readNumber",
  demoVideo: "sync",
  developerWebhooks: "deliver",
  dispatchReplies: "read",
  earlyOffer: "scheduleSwitch",
  emailDomains: "createAtProvider deleteAtProvider verify",
  emailInbound: "fetchAndFile storeAttachments",
  enterprise: "cancelInAutumn createInAutumn",
  expenseReading: "read",
  fieldGeo: "locate",
  fileChecks: "inspect",
  financeSquare: "refreshTokens revokeMerchant syncLocations",
  financeSquarePay: "closeLink createLink endAccess matchPayment matchRefund sendRefund syncDashboardRefunds syncPayment syncRefund",
  financeStripe: "cancelStarted chargeSaved createIntent onboard sendRefund syncAccount syncPayment syncRefund syncStripeRefunds",
  foundingPartners: "checkDelivery deliver endPlan sendReminder",
  ghlTracking: "run",
  google: "revokeGrant revokePending",
  googleCalendar: "ensureWatch pullChanges refreshBusy refreshEvents",
  // The same step that schedules it has already told whoever asked, in the app, that every sheet is in their reports folder.
  googleDrive: "emailSchedule",
  googleSheets: "inspect loadPreview readWorksheet",
  googleWork: "listChoices run verifyResource",
  grokResearch: "run",
  growthAi: "assess",
  growthInbox: "deliver",
  higgsfieldJobs: "step",
  highlevel: "check",
  highlevelContacts: "lookup",
  highlevelMirror: "loadChoices run",
  highlevelSend: "reconcile",
  highlevelSync: "importHistory sync",
  hiringOffers: "sendEnvelope",
  hiringPath: "insist",
  iclosedSync: "hint reconcile",
  inbox: "runAssist",
  inboxMedia: "fetchInbound",
  inboxes: "revokeGrant",
  interviews: "releaseCalendar reserve",
  invitations: "deliver",
  jobberActions: "sendFollowUp write",
  jobberSync: "processEvent recount step tellJobber verifyRecord",
  keyHealth: "run",
  knowledge: "index",
  knowledgePreview: "answer",
  knowledgeSources: "extract organizeRun readWithModel",
  knowledgeWeb: "read",
  launch: "run",
  launchCreativeRender: "draw",
  marketingAdCampaigns: "sync",
  marketingConversions: "send test",
  marketingExecution: "publishMeta",
  marketingLeadDelivery: "leavePage readForms readHistory reconcile retrieve setUpPage",
  marketingMeta: "read",
  marketingMetaAds: "build change checkAccount observe",
  marketingResearch: "siteCheck",
  marketingWork: "runCreative runDraft runPlan",
  media: "poll run",
  messaging: "deliver",
  messagingBilling: "settle",
  messagingFunds: "applyAutoTopUp",
  messagingNotices: "emailOwner",
  metaConversions: "deliver runCheck",
  migration: "check readFile",
  mobilePush: "deliver receipts",
  ownStripe: "check",
  partnerNotices: "send",
  partners: "sendPayout syncPartnerAccount",
  payAch: "probe",
  payRelease: "cancelAch checkBalance findAch sendAch",
  paymentHolds: "check work",
  platformSms: "deliverNotice",
  prospectBrief: "generate",
  prospectSync: "refreshSetup run",
  // A business it never placed says so beside the price of its first paid step, and a batch places it before spending anything else on it.
  prospectorImports: "placeRows",
  prospectorInbox: "sync",
  prospectorSend: "deliver",
  prospectorTouches: "locate",
  prospectorWork: "advance",
  qualityComms: "check sync",
  qualityWork: "interpret",
  quickbooks: "check refreshDiscovery revokePending revokeSealed",
  quickbooksSync: "loadAccounts run",
  quo: "askWebhook check checkRotation cleanup sendTestText",
  quoSend: "reconcile",
  recruiterDrafts: "run",
  recruiterGmailWatch: "ensure",
  recruiterInbox: "sync",
  recruiterMailbox: "revokePending",
  recruiterOffer: "scheduleSwitch",
  recruiterOnboarding: "execute",
  recruiterPossible: "read",
  releaseWorker: "check deliver reconcile",
  requests: "notify",
  retentionInbox: "sync",
  retentionWork: "diagnose",
  salesAgent: "run",
  salesInbound: "fetch",
  searchVisibility: "runAudit",
  servicesImports: "runArranging",
  servicesResearch: "run",
  setup: "runContinue",
  setupWebsite: "run",
  signupAlerts: "send",
  squareCards: "charge save",
  staffFinance: "read",
  supportAssistant: "execute",
  supportEmailAgent: "run",
  supportMail: "helpAnswer sendStaffAlerts",
  supportRequests: "inspect",
  teamSetup: "tellStaff",
  stripeSignIn: "letGo",
  telnyxCheck: "execute",
  texting: "checkActive checkCode offboard provision runSearch",
  textingCase: "inspect",
  textingReview: "readOnlyCheck runPortability",
  textingSetup: "checkPages",
  waitlist: "sendConfirmation",
  workflowRuns: "write",
  workflowWriting: "recruiterReminder",
};

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? (entry.name === "_generated" ? [] : sources(join(dir, entry.name))) : entry.name.endsWith(".ts") && !entry.name.includes(".test.") ? [join(dir, entry.name)] : []));
}

it("every scheduled action is one someone has asked: who finds it if it dies?", () => {
  const files = sources("convex").map((path) => ({ path, text: readFileSync(path, "utf8") }));
  const actions = new Set(files.flatMap(({ path, text }) => [...text.matchAll(/^export const (\w+)\s*=\s*internalAction\(/gm)].map((match) => `${path.slice("convex/".length, -".ts".length).replaceAll("/", ".")}.${match[1]}`)));
  const scheduled = new Set(files.flatMap(({ text }) => [...text.matchAll(/run(?:After|At)\([^;]*?;/g)].flatMap((call) => [...call[0].matchAll(/internal\.([\w.]+)/g)].map((match) => match[1]))));
  const found = [...actions].filter((name) => scheduled.has(name)).sort();
  const known = Object.entries(KNOWN).flatMap(([module, names]) => names.split(" ").map((name) => `${module}.${name}`)).sort();
  expect(found.length).toBeGreaterThan(200);
  expect(found.filter((name) => !known.includes(name)), "Newly scheduled actions: decide who finds each one if it dies, then add it").toEqual([]);
  expect(known.filter((name) => !found.includes(name)), "No longer scheduled: take these off the list").toEqual([]);
});
