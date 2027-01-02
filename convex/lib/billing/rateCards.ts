/**
 * The task rate card: how many Selestial Credits one defined unit of AI work costs.
 *
 * A credit is a unit of defined AI work. It is not a token, not money, and not a promise of a business
 * result. Each task below names exactly one billable unit, and that unit is charged when it is
 * completed, whatever number of model calls, tool uses or internal retries it took.
 *
 * Cards are versioned and never edited once published: a change is a new version. Each execution stores
 * the version and the credits it was priced at, so completed work is never repriced.
 *
 * Which card is in force is the deployment setting BILLING_RATE_CARD. A fixture card exists only to test
 * the whole flow in Autumn's sandbox; it can never be used with a live key. The production card has no
 * values until Selestial approves them, and until it does, no paid AI work and no credit purchase can
 * happen in production.
 */

export const TASK_IDS = ["chat_response_standard", "chat_response_advanced", "hiring_message_reading", "image_generation", "image_edit", "video_generation", "applicant_evaluation", "follow_up_draft", "dispatch_exception_analysis", "retention_assessment", "quality_review", "agreement_draft", "campaign_generation", "research_brief", "sales_message_reading", "hiring_reply_draft", "care_message_reading", "knowledge_document_draft", "knowledge_page_reading", "knowledge_preview_answer", "knowledge_transcription", "applicant_document_reading", "prospector_account_research", "prospector_email_lookup", "prospector_email_verification", "prospector_message_draft", "prospector_reply_reading", "inbox_reply_assist", "agent_run", "walkthrough_reading", "layout_ad", "static_ad", "carousel_ad", "before_after_ad", "animated_ad", "narrated_ad", "presenter_ad", "cinematic_ad"] as const;
export type Task = (typeof TASK_IDS)[number];

export const TASKS: Record<Task, { label: string; unit: string; available: boolean }> = {
  chat_response_standard: {
    label: "Chat response",
    unit: "One completed Company Chat response on a standard model, within the response limits (at most 8 tool steps).",
    available: true,
  },
  chat_response_advanced: {
    label: "Chat response, advanced model",
    unit: "One completed Company Chat response on a higher-cost model, within the same limits.",
    available: true,
  },
  hiring_message_reading: {
    label: "Hiring email read by AI",
    unit: "One hiring email read by the AI reader for Recruiter. Mail the reader is not used for (rule-read job-board notices, unrelated mail) is not charged.",
    available: true,
  },
  image_generation: {
    label: "Image generated",
    unit: "One finished image from Creative Studio. A batch is charged per image delivered.",
    available: true,
  },
  image_edit: {
    label: "Image edited",
    unit: "One finished edited image from Creative Studio.",
    available: true,
  },
  video_generation: {
    label: "Video generated",
    unit: "One finished video from Creative Studio, up to the length the request allows.",
    available: true,
  },
  applicant_evaluation: {
    label: "Applicant evaluation",
    unit: "One applicant's application evaluated against one role. Evaluating ten applicants is ten units.",
    available: false,
  },
  follow_up_draft: {
    label: "Personalized follow-up draft",
    unit: "One personalized message drafted for one recipient. Sending it, by email or text, is measured separately.",
    /** Released with the communication designer (docs/workflows/06-communication-designer.md). It runs only on a card with an approved rate. */
    available: true,
  },
  dispatch_exception_analysis: {
    label: "Dispatch exception analysis",
    unit: "One analysis of one visit's exception (a decline, a delay, a missed check-in).",
    available: false,
  },
  retention_assessment: {
    label: "Retention assessment",
    unit: "One reading of one customer's own words about a service, for a retention case.",
    available: true,
  },
  quality_review: {
    label: "Quality reading",
    unit: "One reading of one quality case's evidence by an AI reader: suggested findings that cite the evidence, and a plain summary. A person reviews every finding.",
    available: true,
  },
  agreement_draft: {
    label: "Agreement draft",
    unit: "One agreement drafted with AI guidance, as one Chat response.",
    available: false,
  },
  campaign_generation: {
    label: "Marketing draft",
    unit: "One campaign's content drafted by Marketing (audience, offer, message, ad copy and launch details for one campaign version), or one month's organic content plan. Editing by hand is free, and a draft that fails or is not saved is not charged.",
    available: true,
  },
  research_brief: {
    label: "Pricing research brief",
    unit: "One research brief for Services: up to 5 web searches and one written brief with its sources. A brief that finds nothing usable is still one unit; one that fails to finish is not charged.",
    available: true,
  },
  sales_message_reading: {
    label: "Sales message read by AI",
    unit: "One customer message read, and one reply worded, by the AI reader for the Sales agent. Messages read by the company's rules are not charged.",
    available: true,
  },
  care_message_reading: {
    label: "Care message read by AI",
    unit: "One client message read by the AI reader for Care. Messages read by the company's rules are not charged, and a reading that fails is not charged.",
    available: true,
  },
  inbox_reply_assist: {
    label: "Inbox writing help by AI",
    unit: "One suggested reply, rewrite or conversation summary written by AI when a person asks for it in the Inbox. Saved replies, sending, and help the AI declines to write are not charged.",
    available: true,
  },
  agent_run: {
    label: "Agent run",
    unit: "One agent run that finished its work on its own, within the run's limits (at most 12 steps and a few minutes). A run that fails, is stopped, or is refused before it starts is not charged.",
    available: true,
  },
  hiring_reply_draft: {
    label: "Hiring reply drafted by AI",
    unit: "One reply to an applicant's question drafted by AI from the role's approved details and the company's Hiring FAQ. Template messages (application links, reminders, replies with approved pay) are not charged, and a draft the AI declines to write is not charged.",
    available: true,
  },
  knowledge_document_draft: {
    label: "Knowledge drafted from a document",
    unit: "One document, web page or Drive file drafted into knowledge entries by AI, for a person to review. Typing entries, reading text, Word, Excel, CSV and Google files, search and re-syncing an unchanged file are free, and a draft that fails is not charged.",
    available: true,
  },
  knowledge_page_reading: {
    label: "Document pages read by AI",
    unit: "Each started block of 10 PDF pages, or one image, read by AI because it has no text Selestial can read itself. Charged only for pages actually read.",
    available: true,
  },
  knowledge_transcription: {
    label: "Recording transcribed",
    unit: "Each started 10 minutes of a voice note or training recording transcribed for Company Knowledge, charged for the recording's actual length. Call transcripts HighLevel or Quo already made are free, and a transcription that fails is not charged.",
    available: true,
  },
  knowledge_preview_answer: {
    label: "Knowledge test answer",
    unit: "One answer in Test what Selestial knows, the same as one Company Chat response. Agents' own use of company knowledge adds no charge.",
    available: true,
  },
  applicant_document_reading: {
    label: "Applicant file read by AI",
    unit: "One applicant file (resume, application, interview notes, certificate) read into an applicant brief. Unreadable, unsupported, sensitive, cancelled and duplicate files are not charged, and a retry of the same file is not charged twice.",
    available: true,
  },
  prospector_account_research: {
    label: "Prospector account researched",
    unit: "One commercial business checked against your strategy and researched for outreach (its public website read by AI, its facts recorded with their sources). Businesses set aside by the free checks (outside your area, already a customer, excluded) are not charged.",
    available: true,
  },
  prospector_email_lookup: {
    label: "Prospector email found",
    unit: "One work email found for one contact through a paid data source. A search that finds nothing is not charged, and an address from your own list or the business's website is free.",
    available: true,
  },
  prospector_email_verification: {
    label: "Prospector email verified",
    unit: "One email address checked with a verification service before Prospector writes to it. Answers the service does not charge for (it couldn't check) are not charged, and a recent answer is reused rather than bought again.",
    available: true,
  },
  prospector_message_draft: {
    label: "Prospector email written",
    unit: "One outreach email or follow-up written by AI for one contact from verified facts and approved claims. Emails composed from your approach without AI are free; sending is not a credit charge.",
    available: true,
  },
  walkthrough_reading: {
    label: "Walkthrough read by AI",
    unit: "One walkthrough's notes and up to 6 photos read by AI to suggest counts for a bid, for a person to check. A reading that fails, or that is asked for again when nothing changed, is not charged. Typing the counts yourself is free.",
    available: true,
  },
  layout_ad: {
    label: "Ad put together",
    unit: "One finished ad arranged only from pictures already in Creative Studio, or one finished ad put together again after a change to its words or shape. Nothing new is made for it.",
    available: true,
  },
  static_ad: {
    label: "Picture ad",
    unit: "One finished picture ad with one new illustrative picture, in every shape chosen for it.",
    available: true,
  },
  carousel_ad: {
    label: "Carousel ad",
    unit: "One finished carousel, with its cards and up to three new illustrative pictures.",
    available: true,
  },
  before_after_ad: {
    label: "Before-and-after ad",
    unit: "One finished before-and-after from two of the company's own photos of the same job, unedited, in every shape chosen for it.",
    available: true,
  },
  animated_ad: {
    label: "Animated ad",
    unit: "One finished animated ad from pictures and words, up to 15 seconds, in every shape chosen for it.",
    available: true,
  },
  narrated_ad: {
    label: "Narrated reel",
    unit: "One finished reel up to 30 seconds, with one new clip, narration and captions. The clip, the pictures and the voice inside it are not charged on their own.",
    available: true,
  },
  presenter_ad: {
    label: "Presenter ad",
    unit: "One finished ad around the company's own video of a person who agreed to appear.",
    available: true,
  },
  cinematic_ad: {
    label: "Cinematic ad",
    unit: "One finished ad up to 30 seconds with up to three new clips and titles. The clips inside it are not charged on their own.",
    available: true,
  },
  prospector_reply_reading: {
    label: "Prospector reply read",
    unit: "One reply from a business read by AI to classify it and, within your permission, answer it. Opt-outs, bounces and auto-replies recognized without AI are free.",
    available: true,
  },
};

/** The exact setup a media rate covers. Work outside it has no published price, so it cannot run. */
export type Spec = {
  sizes?: readonly string[];
  durations?: readonly number[];
  fastAllowed?: boolean;
  /** For a finished ad: the most its rate covers. Anything over has no price. */
  maxSeconds?: number;
  maxShots?: number;
  maxNewImages?: number;
  maxNewClips?: number;
  maxClipSeconds?: number;
  maxNarration?: number;
  ratios?: readonly string[];
  describe: string;
};

export type RateCard = {
  version: string;
  /** Only for Autumn's sandbox. Refused with a live key. */
  fixture: boolean;
  /** Credits per unit. Null means not approved: that work cannot be charged, so it cannot run. */
  rates: Record<Task, number | null>;
  /** For media, what the rate covers. Absent: every setup Creative Studio offers. */
  specs?: Partial<Record<Task, Spec>>;
  /** Shown as "starting at" until an exact estimate is made for the chosen setup. */
  startingAt?: Partial<Record<Task, boolean>>;
  note: string;
};

/** The setup of one piece of media work, for pricing it exactly. */
export type Variant = {
  size?: string;
  fast?: boolean;
  durationSeconds?: number;
  /** A finished ad's own setup: its length, shots, shapes and everything new made for it. */
  ad?: { seconds: number; shots: number; newImages: number; newClips: number; clipSeconds: number; narration: number; ratios: string[] };
};

/** Finished ads were not priced when these cards were approved. No rate: creative sets that need one can't run on them. */
const NO_FINISHED_ADS = { layout_ad: null, static_ad: null, carousel_ad: null, before_after_ad: null, animated_ad: null, narrated_ad: null, presenter_ad: null, cinematic_ad: null } as const;

const SHAPES = ["1:1", "4:5", "9:16"] as const;
/** What each finished ad's rate covers. Shared by the test card and the proposal, so a rate is always for the same work. */
export const AD_SPECS: Partial<Record<Task, Spec>> = {
  layout_ad: { ratios: SHAPES, maxShots: 6, maxSeconds: 30, maxNewImages: 0, maxNewClips: 0, maxNarration: 0, describe: "One ad put together from pictures you already have, up to 30 seconds." },
  static_ad: { ratios: SHAPES, maxShots: 1, maxSeconds: 0, maxNewImages: 1, maxNewClips: 0, maxNarration: 0, describe: "One picture ad with one new picture." },
  carousel_ad: { ratios: ["1:1", "4:5"], maxShots: 5, maxSeconds: 0, maxNewImages: 3, maxNewClips: 0, maxNarration: 0, describe: "One carousel of up to five cards with up to three new pictures, square or feed shape." },
  before_after_ad: { ratios: SHAPES, maxShots: 2, maxSeconds: 0, maxNewImages: 0, maxNewClips: 0, maxNarration: 0, describe: "One before-and-after from two real photos of the same job." },
  animated_ad: { ratios: SHAPES, maxShots: 5, maxSeconds: 15, maxNewImages: 2, maxNewClips: 0, maxNarration: 0, describe: "One animated ad up to 15 seconds with up to two new pictures." },
  narrated_ad: { ratios: ["9:16", "4:5"], maxShots: 5, maxSeconds: 30, maxNewImages: 1, maxNewClips: 1, maxClipSeconds: 6, maxNarration: 600, describe: "One narrated reel up to 30 seconds with one new six-second clip and up to one new picture." },
  presenter_ad: { ratios: ["9:16", "4:5"], maxShots: 4, maxSeconds: 45, maxNewImages: 0, maxNewClips: 0, maxNarration: 0, describe: "One presenter ad up to 45 seconds from your own video." },
  cinematic_ad: { ratios: ["9:16", "4:5"], maxShots: 5, maxSeconds: 30, maxNewImages: 0, maxNewClips: 3, maxClipSeconds: 18, maxNarration: 0, describe: "One cinematic ad up to 30 seconds with up to three new six-second clips." },
};

export const RATE_CARDS: readonly RateCard[] = [
  {
    version: "fixture-2026-11",
    fixture: true,
    note: "Test values for verifying the full flow in Autumn's sandbox. Not an offer and never shown as one.",
    rates: {
      ...NO_FINISHED_ADS,
      chat_response_standard: 1,
      chat_response_advanced: 3,
      hiring_message_reading: 1,
      image_generation: 10,
      image_edit: 8,
      video_generation: 60,
      applicant_evaluation: 2,
      follow_up_draft: 1,
      dispatch_exception_analysis: 2,
      retention_assessment: 2,
      quality_review: 3,
      agreement_draft: 5,
      campaign_generation: 20,
      research_brief: 5,
      sales_message_reading: 1,
      hiring_reply_draft: 1,
      care_message_reading: 1,
      knowledge_document_draft: 1,
      knowledge_page_reading: 1,
      knowledge_preview_answer: 1,
      knowledge_transcription: 1,
      applicant_document_reading: 1,
      prospector_account_research: 2,
      prospector_email_lookup: 2,
      prospector_email_verification: 1,
      prospector_message_draft: 1,
      prospector_reply_reading: 1,
      inbox_reply_assist: 1,
      agent_run: 1,
      walkthrough_reading: 1,
    },
  },
  {
    version: "2026-11",
    fixture: false,
    note: "The production card, approved by the owner on November 16, 2026. Never in force with other values.",
    rates: {
      ...NO_FINISHED_ADS,
      chat_response_standard: 1,
      chat_response_advanced: 5,
      hiring_message_reading: 1,
      image_generation: 20,
      image_edit: 15,
      video_generation: 200,
      applicant_evaluation: null,
      follow_up_draft: null,
      dispatch_exception_analysis: null,
      retention_assessment: null,
      quality_review: null,
      agreement_draft: null,
      campaign_generation: null,
      /** Research briefs did not exist when this card was approved. Under this card they have no rate, so they cannot run. */
      research_brief: null,
      /** The Sales agent did not exist when this card was approved: its AI reading has no rate, so the company's rules read instead. */
      sales_message_reading: null,
      /** Drafted hiring replies did not exist when this card was approved: no rate, so a person writes the reply. */
      hiring_reply_draft: null,
      /** Care did not exist when this card was approved: its AI reading has no rate, so the company's rules read instead. */
      care_message_reading: null,
      knowledge_document_draft: null,
      knowledge_page_reading: null,
      knowledge_preview_answer: null,
      knowledge_transcription: null,
      /** Applicant Brief did not exist when this card was approved: applicant files are not read by AI on it. */
      applicant_document_reading: null,
      /** Prospector is priced on 2026-12p, which includes this card's rates. */
      prospector_account_research: null,
      prospector_email_lookup: null,
      prospector_email_verification: null,
      prospector_message_draft: null,
      prospector_reply_reading: null,
      /** Not on this card: the Owner approves a rate first. Until then the Inbox offers no AI writing help. */
      inbox_reply_assist: null,
      agent_run: null,
      /** Not on this card: approved on 2026-12y. */
      walkthrough_reading: null,
    },
    specs: {
      image_generation: { sizes: ["1024x1024"], fastAllowed: false, describe: "Standard quality, 1024 × 1024, one image per charge." },
      image_edit: { sizes: ["1024x1024"], describe: "Standard quality, 1024 × 1024, one edited image per charge." },
      video_generation: { durations: [6], describe: "One 6-second clip at the standard resolution with the model's default audio. Other lengths have no published price yet." },
    },
    startingAt: { video_generation: true },
  },
  {
    version: "2026-11b",
    fixture: false,
    note: "The 2026-11 rates unchanged, plus pricing research briefs at 10 credits, approved by the owner on November 16, 2026. Put in force by setting BILLING_RATE_CARD to 2026-11b.",
    rates: {
      ...NO_FINISHED_ADS,
      chat_response_standard: 1,
      chat_response_advanced: 5,
      hiring_message_reading: 1,
      image_generation: 20,
      image_edit: 15,
      video_generation: 200,
      applicant_evaluation: null,
      follow_up_draft: null,
      dispatch_exception_analysis: null,
      retention_assessment: null,
      quality_review: null,
      agreement_draft: null,
      campaign_generation: null,
      research_brief: 10,
      /** Not approved on this card either: until a card gives it a rate, the Sales agent reads by rule and charges nothing. */
      sales_message_reading: null,
      /** Drafted hiring replies did not exist when this card was approved: no rate, so a person writes the reply. */
      hiring_reply_draft: null,
      /** Care did not exist when this card was approved: its AI reading has no rate, so the company's rules read instead. */
      care_message_reading: null,
      knowledge_document_draft: null,
      knowledge_page_reading: null,
      knowledge_preview_answer: null,
      knowledge_transcription: null,
      /** Applicant Brief did not exist when this card was approved: applicant files are not read by AI on it. */
      applicant_document_reading: null,
      /** Prospector is priced on 2026-12p, which includes this card's rates. */
      prospector_account_research: null,
      prospector_email_lookup: null,
      prospector_email_verification: null,
      prospector_message_draft: null,
      prospector_reply_reading: null,
      /** Not on this card: the Owner approves a rate first. Until then the Inbox offers no AI writing help. */
      inbox_reply_assist: null,
      agent_run: null,
      /** Not on this card: approved on 2026-12y. */
      walkthrough_reading: null,
    },
    specs: {
      image_generation: { sizes: ["1024x1024"], fastAllowed: false, describe: "Standard quality, 1024 × 1024, one image per charge." },
      image_edit: { sizes: ["1024x1024"], describe: "Standard quality, 1024 × 1024, one edited image per charge." },
      video_generation: { durations: [6], describe: "One 6-second clip at the standard resolution with the model's default audio. Other lengths have no published price yet." },
    },
    startingAt: { video_generation: true },
  },
  {
    version: "2026-11c",
    fixture: false,
    note: "The 2026-11b rates unchanged, plus Sales message reading at 1 credit (the same as a hiring email read by AI), approved by the owner on November 22, 2026. Put in force by setting BILLING_RATE_CARD to 2026-11c.",
    rates: {
      ...NO_FINISHED_ADS,
      chat_response_standard: 1,
      chat_response_advanced: 5,
      hiring_message_reading: 1,
      image_generation: 20,
      image_edit: 15,
      video_generation: 200,
      applicant_evaluation: null,
      follow_up_draft: null,
      dispatch_exception_analysis: null,
      retention_assessment: null,
      quality_review: null,
      agreement_draft: null,
      campaign_generation: null,
      research_brief: 10,
      /** One customer message read by the AI reader. Messages the rules settle alone, and mail Sales ignores, are not charged. */
      sales_message_reading: 1,
      /** Not on this card: a person writes each reply to an applicant's question. */
      hiring_reply_draft: null,
      /** Care did not exist when this card was approved: its AI reading has no rate, so the company's rules read instead. */
      care_message_reading: null,
      knowledge_document_draft: null,
      knowledge_page_reading: null,
      knowledge_preview_answer: null,
      knowledge_transcription: null,
      /** Applicant Brief did not exist when this card was approved: applicant files are not read by AI on it. */
      applicant_document_reading: null,
      /** Prospector is priced on 2026-12p, which includes this card's rates. */
      prospector_account_research: null,
      prospector_email_lookup: null,
      prospector_email_verification: null,
      prospector_message_draft: null,
      prospector_reply_reading: null,
      /** Not on this card: the Owner approves a rate first. Until then the Inbox offers no AI writing help. */
      inbox_reply_assist: null,
      agent_run: null,
      /** Not on this card: approved on 2026-12y. */
      walkthrough_reading: null,
    },
    specs: {
      image_generation: { sizes: ["1024x1024"], fastAllowed: false, describe: "Standard quality, 1024 × 1024, one image per charge." },
      image_edit: { sizes: ["1024x1024"], describe: "Standard quality, 1024 × 1024, one edited image per charge." },
      video_generation: { durations: [6], describe: "One 6-second clip at the standard resolution with the model's default audio. Other lengths have no published price yet." },
    },
    startingAt: { video_generation: true },
  },
  {
    version: "2026-11d",
    fixture: false,
    note: "The 2026-11c rates unchanged, plus a hiring reply drafted by AI at 1 credit (the same as a hiring email read by AI), approved by the owner on November 23, 2026. Put in force by setting BILLING_RATE_CARD to 2026-11d.",
    rates: {
      ...NO_FINISHED_ADS,
      chat_response_standard: 1,
      chat_response_advanced: 5,
      hiring_message_reading: 1,
      image_generation: 20,
      image_edit: 15,
      video_generation: 200,
      applicant_evaluation: null,
      follow_up_draft: null,
      dispatch_exception_analysis: null,
      retention_assessment: null,
      quality_review: null,
      agreement_draft: null,
      campaign_generation: null,
      research_brief: 10,
      sales_message_reading: 1,
      /** One reply to an applicant's question, drafted from approved information. A draft it declines to write is not charged. */
      hiring_reply_draft: 1,
      /** Care did not exist when this card was approved: its AI reading has no rate, so the company's rules read instead. */
      care_message_reading: null,
      knowledge_document_draft: null,
      knowledge_page_reading: null,
      knowledge_preview_answer: null,
      knowledge_transcription: null,
      /** Applicant Brief did not exist when this card was approved: applicant files are not read by AI on it. */
      applicant_document_reading: null,
      /** Prospector is priced on 2026-12p, which includes this card's rates. */
      prospector_account_research: null,
      prospector_email_lookup: null,
      prospector_email_verification: null,
      prospector_message_draft: null,
      prospector_reply_reading: null,
      /** Not on this card: the Owner approves a rate first. Until then the Inbox offers no AI writing help. */
      inbox_reply_assist: null,
      agent_run: null,
      /** Not on this card: approved on 2026-12y. */
      walkthrough_reading: null,
    },
    specs: {
      image_generation: { sizes: ["1024x1024"], fastAllowed: false, describe: "Standard quality, 1024 × 1024, one image per charge." },
      image_edit: { sizes: ["1024x1024"], describe: "Standard quality, 1024 × 1024, one edited image per charge." },
      video_generation: { durations: [6], describe: "One 6-second clip at the standard resolution with the model's default audio. Other lengths have no published price yet." },
    },
    startingAt: { video_generation: true },
  },
  {
    version: "2026-12a",
    fixture: false,
    note: "The 2026-11d rates unchanged, plus a Marketing draft (campaign_generation) at 10 credits, set by the owner on December 5, 2026 (docs/marketing/00-architecture.md). Put in force by setting BILLING_RATE_CARD to 2026-12a.",
    rates: {
      ...NO_FINISHED_ADS,
      chat_response_standard: 1,
      chat_response_advanced: 5,
      hiring_message_reading: 1,
      image_generation: 20,
      image_edit: 15,
      video_generation: 200,
      applicant_evaluation: null,
      follow_up_draft: null,
      dispatch_exception_analysis: null,
      retention_assessment: null,
      quality_review: null,
      agreement_draft: null,
      /** One campaign's content, or one month's content plan, drafted by Marketing and saved. */
      campaign_generation: 10,
      research_brief: 10,
      sales_message_reading: 1,
      hiring_reply_draft: 1,
      /** Care did not exist when this card's base was approved: its AI reading has no rate, so the company's rules read instead. */
      care_message_reading: null,
      knowledge_document_draft: null,
      knowledge_page_reading: null,
      knowledge_preview_answer: null,
      knowledge_transcription: null,
      /** Applicant Brief did not exist when this card was approved: applicant files are not read by AI on it. */
      applicant_document_reading: null,
      /** Prospector is priced on 2026-12p, which includes this card's rates. */
      prospector_account_research: null,
      prospector_email_lookup: null,
      prospector_email_verification: null,
      prospector_message_draft: null,
      prospector_reply_reading: null,
      /** Not on this card: the Owner approves a rate first. Until then the Inbox offers no AI writing help. */
      inbox_reply_assist: null,
      agent_run: null,
      /** Not on this card: approved on 2026-12y. */
      walkthrough_reading: null,
    },
    specs: {
      image_generation: { sizes: ["1024x1024"], fastAllowed: false, describe: "Standard quality, 1024 × 1024, one image per charge." },
      image_edit: { sizes: ["1024x1024"], describe: "Standard quality, 1024 × 1024, one edited image per charge." },
      video_generation: { durations: [6], describe: "One 6-second clip at the standard resolution with the model's default audio. Other lengths have no published price yet." },
    },
    startingAt: { video_generation: true },
  },
  {
    version: "2026-12b",
    fixture: false,
    note: "The 2026-12a rates unchanged, plus an applicant file read into an Applicant Brief (applicant_document_reading) at 1 credit per file, set by the owner on December 6, 2026 (docs/recruiter/12-applicant-brief.md). Put in force by setting BILLING_RATE_CARD to 2026-12b.",
    rates: {
      ...NO_FINISHED_ADS,
      chat_response_standard: 1,
      chat_response_advanced: 5,
      hiring_message_reading: 1,
      image_generation: 20,
      image_edit: 15,
      video_generation: 200,
      applicant_evaluation: null,
      follow_up_draft: null,
      dispatch_exception_analysis: null,
      retention_assessment: null,
      quality_review: null,
      agreement_draft: null,
      /** One campaign's content, or one month's content plan, drafted by Marketing and saved. */
      campaign_generation: 10,
      research_brief: 10,
      sales_message_reading: 1,
      hiring_reply_draft: 1,
      /** Care did not exist when this card's base was approved: its AI reading has no rate, so the company's rules read instead. */
      care_message_reading: null,
      /** One applicant file read into an Applicant Brief. Unreadable, unsupported, sensitive, cancelled and duplicate files are not charged. */
      applicant_document_reading: 1,
      /** Prospector is priced on 2026-12p, which includes this card's rates. */
      prospector_account_research: null,
      prospector_email_lookup: null,
      prospector_email_verification: null,
      prospector_message_draft: null,
      prospector_reply_reading: null,
      /** Not on this card: the Owner approves a rate first. Until then the Inbox offers no AI writing help. */
      inbox_reply_assist: null,
      agent_run: null,
      /** Not on this card: approved on 2026-12y. */
      walkthrough_reading: null,
      /** Company Knowledge is priced on 2026-12k, which includes this card's rates. */
      knowledge_document_draft: null,
      knowledge_page_reading: null,
      knowledge_preview_answer: null,
      knowledge_transcription: null,
    },
    specs: {
      image_generation: { sizes: ["1024x1024"], fastAllowed: false, describe: "Standard quality, 1024 × 1024, one image per charge." },
      image_edit: { sizes: ["1024x1024"], describe: "Standard quality, 1024 × 1024, one edited image per charge." },
      video_generation: { durations: [6], describe: "One 6-second clip at the standard resolution with the model's default audio. Other lengths have no published price yet." },
    },
    startingAt: { video_generation: true },
  },
  {
    version: "2026-12k",
    fixture: false,
    note: "The 2026-12b rates unchanged (2026-12a plus Applicant Brief), plus the Company Knowledge Base, set by the owner on December 6, 2026 (docs/knowledge/00-architecture.md): 1 credit to draft entries from a document, 1 credit per started 10 pages (or one image) read by AI, 1 credit per Test what Selestial knows answer, the same as a Chat answer, and 1 credit per started 10 minutes of a recording transcribed (ElevenLabs Scribe, chosen by the owner the same day). Put in force by setting BILLING_RATE_CARD to 2026-12k.",
    rates: {
      ...NO_FINISHED_ADS,
      chat_response_standard: 1,
      chat_response_advanced: 5,
      hiring_message_reading: 1,
      image_generation: 20,
      image_edit: 15,
      video_generation: 200,
      applicant_evaluation: null,
      follow_up_draft: null,
      dispatch_exception_analysis: null,
      retention_assessment: null,
      quality_review: null,
      agreement_draft: null,
      /** One campaign's content, or one month's content plan, drafted by Marketing and saved. */
      campaign_generation: 10,
      research_brief: 10,
      sales_message_reading: 1,
      hiring_reply_draft: 1,
      /** Care did not exist when this card's base was approved: its AI reading has no rate, so the company's rules read instead. */
      care_message_reading: null,
      /** One applicant file read into an Applicant Brief. Unreadable, unsupported, sensitive, cancelled and duplicate files are not charged. */
      applicant_document_reading: 1,
      /** Prospector is priced on 2026-12p, which includes this card's rates. */
      prospector_account_research: null,
      prospector_email_lookup: null,
      prospector_email_verification: null,
      prospector_message_draft: null,
      prospector_reply_reading: null,
      /** Not on this card: the Owner approves a rate first. Until then the Inbox offers no AI writing help. */
      inbox_reply_assist: null,
      agent_run: null,
      /** Not on this card: approved on 2026-12y. */
      walkthrough_reading: null,
      /** One document drafted into entries for review. Reading text formats, typing and re-syncing unchanged files are free. */
      knowledge_document_draft: 1,
      /** Each started block of 10 PDF pages, or one image, read by AI. */
      knowledge_page_reading: 1,
      /** One test answer, priced as a standard Chat answer. */
      knowledge_preview_answer: 1,
      /** Each started 10 minutes of a recording transcribed, charged for its measured length. */
      knowledge_transcription: 1,
    },
    specs: {
      image_generation: { sizes: ["1024x1024"], fastAllowed: false, describe: "Standard quality, 1024 × 1024, one image per charge." },
      image_edit: { sizes: ["1024x1024"], describe: "Standard quality, 1024 × 1024, one edited image per charge." },
      video_generation: { durations: [6], describe: "One 6-second clip at the standard resolution with the model's default audio. Other lengths have no published price yet." },
    },
    startingAt: { video_generation: true },
  },
  {
    version: "2026-12p",
    fixture: false,
    note: "Approved by the owner on December 23, 2026 and in force in production since then. The 2026-12r rates unchanged (2026-12k plus an agent run at 1 credit, approved by the owner on December 9, 2026), with the 2026-12w follow-up draft at 1 credit (set by the owner on December 13, 2026), plus Prospector (docs/prospector/01-decisions.md, decision 3): 2 credits per business researched, 2 per email found through a paid source, 1 per email verified, 1 per email written by AI and 1 per reply read by AI. Uploaded lists and the free fit checks stay free. BILLING_RATE_CARD=2026-12r takes Prospector's paid steps and the follow-up draft off again.",
    rates: {
      ...NO_FINISHED_ADS,
      chat_response_standard: 1,
      chat_response_advanced: 5,
      hiring_message_reading: 1,
      image_generation: 20,
      image_edit: 15,
      video_generation: 200,
      applicant_evaluation: null,
      /** As on 2026-12w, so approving Prospector keeps workflow reminders' AI writing priced. */
      follow_up_draft: 1,
      dispatch_exception_analysis: null,
      retention_assessment: null,
      quality_review: null,
      agreement_draft: null,
      /** One campaign's content, or one month's content plan, drafted by Marketing and saved. */
      campaign_generation: 10,
      research_brief: 10,
      sales_message_reading: 1,
      hiring_reply_draft: 1,
      /** Care did not exist when this card's base was approved: its AI reading has no rate, so the company's rules read instead. */
      care_message_reading: null,
      /** One applicant file read into an Applicant Brief. Unreadable, unsupported, sensitive, cancelled and duplicate files are not charged. */
      applicant_document_reading: 1,
      /** One business researched: its public site read by AI and its facts recorded. Free checks first. */
      prospector_account_research: 2,
      /** One email found through Hunter; nothing found is not charged. Hunter's Email Finder costs one Hunter credit. */
      prospector_email_lookup: 2,
      /** One address verified; Hunter's verifier costs half a Hunter credit, and "unknown" is free. */
      prospector_email_verification: 1,
      /** One email written by AI from verified facts and approved claims. */
      prospector_message_draft: 1,
      /** One reply read by AI. */
      prospector_reply_reading: 1,
      /** Not on this card: the Owner approves a rate first. Until then the Inbox offers no AI writing help. */
      inbox_reply_assist: null,
      /** One agent run that finished its work on its own, as on 2026-12r. */
      agent_run: 1,
      /** Not on this card: approved on 2026-12y. */
      walkthrough_reading: null,
      /** One document drafted into entries for review. Reading text formats, typing and re-syncing unchanged files are free. */
      knowledge_document_draft: 1,
      /** Each started block of 10 PDF pages, or one image, read by AI. */
      knowledge_page_reading: 1,
      /** One test answer, priced as a standard Chat answer. */
      knowledge_preview_answer: 1,
      /** Each started 10 minutes of a recording transcribed, charged for its measured length. */
      knowledge_transcription: 1,
    },
    specs: {
      image_generation: { sizes: ["1024x1024"], fastAllowed: false, describe: "Standard quality, 1024 × 1024, one image per charge." },
      image_edit: { sizes: ["1024x1024"], describe: "Standard quality, 1024 × 1024, one edited image per charge." },
      video_generation: { durations: [6], describe: "One 6-second clip at the standard resolution with the model's default audio. Other lengths have no published price yet." },
    },
    startingAt: { video_generation: true },
  },
  {
    version: "2026-12r",
    fixture: false,
    note: "The 2026-12k rates unchanged, plus an agent run at 1 credit, approved by the owner on December 9, 2026 (docs/intelligence/00-architecture.md): one agent run that finished its work on its own, the same as a Chat answer. Failed, stopped and refused runs are not charged. Put in force by setting BILLING_RATE_CARD to 2026-12r. Prospector stays unpriced here, as on 2026-12k.",
    rates: {
      ...NO_FINISHED_ADS,
      chat_response_standard: 1,
      chat_response_advanced: 5,
      hiring_message_reading: 1,
      image_generation: 20,
      image_edit: 15,
      video_generation: 200,
      applicant_evaluation: null,
      follow_up_draft: null,
      dispatch_exception_analysis: null,
      retention_assessment: null,
      quality_review: null,
      agreement_draft: null,
      /** One campaign's content, or one month's content plan, drafted by Marketing and saved. */
      campaign_generation: 10,
      research_brief: 10,
      sales_message_reading: 1,
      hiring_reply_draft: 1,
      /** Care did not exist when this card's base was approved: its AI reading has no rate, so the company's rules read instead. */
      care_message_reading: null,
      /** One applicant file read into an Applicant Brief. Unreadable, unsupported, sensitive, cancelled and duplicate files are not charged. */
      applicant_document_reading: 1,
      /** Prospector is priced on 2026-12p, which includes this card's rates. */
      prospector_account_research: null,
      prospector_email_lookup: null,
      prospector_email_verification: null,
      prospector_message_draft: null,
      prospector_reply_reading: null,
      /** Not on this card: the Owner approves a rate first. Until then the Inbox offers no AI writing help. */
      inbox_reply_assist: null,
      /** One agent run that finished its work on its own (agent runtime). Failed, stopped and refused runs are not charged. */
      agent_run: 1,
      /** Not on this card: approved on 2026-12y. */
      walkthrough_reading: null,
      /** One document drafted into entries for review. Reading text formats, typing and re-syncing unchanged files are free. */
      knowledge_document_draft: 1,
      /** Each started block of 10 PDF pages, or one image, read by AI. */
      knowledge_page_reading: 1,
      /** One test answer, priced as a standard Chat answer. */
      knowledge_preview_answer: 1,
      /** Each started 10 minutes of a recording transcribed, charged for its measured length. */
      knowledge_transcription: 1,
    },
    specs: {
      image_generation: { sizes: ["1024x1024"], fastAllowed: false, describe: "Standard quality, 1024 × 1024, one image per charge." },
      image_edit: { sizes: ["1024x1024"], describe: "Standard quality, 1024 × 1024, one edited image per charge." },
      video_generation: { durations: [6], describe: "One 6-second clip at the standard resolution with the model's default audio. Other lengths have no published price yet." },
    },
    startingAt: { video_generation: true },
  },
  {
    version: "2026-12w",
    fixture: false,
    note: "The 2026-12r rates unchanged, plus a personalized follow-up draft (follow_up_draft) at 1 credit, set by the owner on December 13, 2026 (docs/workflows/06-communication-designer.md): one sentence or one message AI writes for one recipient of a published workflow reminder, the same as a hiring reply drafted by AI. Words that fail the checks are not used and not charged, and sending is measured separately. Put in force by setting BILLING_RATE_CARD to 2026-12w. Prospector stays unpriced here, as on 2026-12r.",
    rates: {
      ...NO_FINISHED_ADS,
      chat_response_standard: 1,
      chat_response_advanced: 5,
      hiring_message_reading: 1,
      image_generation: 20,
      image_edit: 15,
      video_generation: 200,
      applicant_evaluation: null,
      /** One personalized message, or one sentence of it, written by AI for one recipient of a workflow reminder. Failing words are not charged. */
      follow_up_draft: 1,
      dispatch_exception_analysis: null,
      retention_assessment: null,
      quality_review: null,
      agreement_draft: null,
      /** One campaign's content, or one month's content plan, drafted by Marketing and saved. */
      campaign_generation: 10,
      research_brief: 10,
      sales_message_reading: 1,
      hiring_reply_draft: 1,
      /** Care did not exist when this card's base was approved: its AI reading has no rate, so the company's rules read instead. */
      care_message_reading: null,
      /** One applicant file read into an Applicant Brief. Unreadable, unsupported, sensitive, cancelled and duplicate files are not charged. */
      applicant_document_reading: 1,
      /** Prospector is priced on 2026-12p, which includes this card's rates. */
      prospector_account_research: null,
      prospector_email_lookup: null,
      prospector_email_verification: null,
      prospector_message_draft: null,
      prospector_reply_reading: null,
      /** Not on this card: the Owner approves a rate first. Until then the Inbox offers no AI writing help. */
      inbox_reply_assist: null,
      /** One agent run that finished its work on its own (agent runtime). Failed, stopped and refused runs are not charged. */
      agent_run: 1,
      /** Not on this card: approved on 2026-12y. */
      walkthrough_reading: null,
      /** One document drafted into entries for review. Reading text formats, typing and re-syncing unchanged files are free. */
      knowledge_document_draft: 1,
      /** Each started block of 10 PDF pages, or one image, read by AI. */
      knowledge_page_reading: 1,
      /** One test answer, priced as a standard Chat answer. */
      knowledge_preview_answer: 1,
      /** Each started 10 minutes of a recording transcribed, charged for its measured length. */
      knowledge_transcription: 1,
    },
    specs: {
      image_generation: { sizes: ["1024x1024"], fastAllowed: false, describe: "Standard quality, 1024 × 1024, one image per charge." },
      image_edit: { sizes: ["1024x1024"], describe: "Standard quality, 1024 × 1024, one edited image per charge." },
      video_generation: { durations: [6], describe: "One 6-second clip at the standard resolution with the model's default audio. Other lengths have no published price yet." },
    },
    startingAt: { video_generation: true },
  },
  {
    version: "2026-12y",
    fixture: false,
    note: "The 2026-12p rates unchanged, plus a commercial walkthrough read by AI (walkthrough_reading) at 8 credits: the least that keeps a 65% margin on the cheapest credits sold (early Operate), as the owner asked on December 26, 2026 (docs/commercial/01-walkthrough-reading.md). Put in force by setting BILLING_RATE_CARD to 2026-12y; 2026-12p takes it off again.",
    rates: {
      ...NO_FINISHED_ADS,
      chat_response_standard: 1,
      chat_response_advanced: 5,
      hiring_message_reading: 1,
      image_generation: 20,
      image_edit: 15,
      video_generation: 200,
      applicant_evaluation: null,
      /** As on 2026-12w, so approving Prospector keeps workflow reminders' AI writing priced. */
      follow_up_draft: 1,
      dispatch_exception_analysis: null,
      retention_assessment: null,
      quality_review: null,
      agreement_draft: null,
      /** One campaign's content, or one month's content plan, drafted by Marketing and saved. */
      campaign_generation: 10,
      research_brief: 10,
      sales_message_reading: 1,
      hiring_reply_draft: 1,
      /** Care did not exist when this card's base was approved: its AI reading has no rate, so the company's rules read instead. */
      care_message_reading: null,
      /** One applicant file read into an Applicant Brief. Unreadable, unsupported, sensitive, cancelled and duplicate files are not charged. */
      applicant_document_reading: 1,
      /** One business researched: its public site read by AI and its facts recorded. Free checks first. */
      prospector_account_research: 2,
      /** One email found through Hunter; nothing found is not charged. Hunter's Email Finder costs one Hunter credit. */
      prospector_email_lookup: 2,
      /** One address verified; Hunter's verifier costs half a Hunter credit, and "unknown" is free. */
      prospector_email_verification: 1,
      /** One email written by AI from verified facts and approved claims. */
      prospector_message_draft: 1,
      /** One reply read by AI. */
      prospector_reply_reading: 1,
      /** Not on this card: the Owner approves a rate first. Until then the Inbox offers no AI writing help. */
      inbox_reply_assist: null,
      /** One agent run that finished its work on its own, as on 2026-12r. */
      agent_run: 1,
      /** One walkthrough's notes and photos read together. Failed and repeated readings are not charged. The margin is held by convex/commercialReading.test.ts. */
      walkthrough_reading: 8,
      /** One document drafted into entries for review. Reading text formats, typing and re-syncing unchanged files are free. */
      knowledge_document_draft: 1,
      /** Each started block of 10 PDF pages, or one image, read by AI. */
      knowledge_page_reading: 1,
      /** One test answer, priced as a standard Chat answer. */
      knowledge_preview_answer: 1,
      /** Each started 10 minutes of a recording transcribed, charged for its measured length. */
      knowledge_transcription: 1,
    },
    specs: {
      image_generation: { sizes: ["1024x1024"], fastAllowed: false, describe: "Standard quality, 1024 × 1024, one image per charge." },
      image_edit: { sizes: ["1024x1024"], describe: "Standard quality, 1024 × 1024, one edited image per charge." },
      video_generation: { durations: [6], describe: "One 6-second clip at the standard resolution with the model's default audio. Other lengths have no published price yet." },
    },
    startingAt: { video_generation: true },
  },
  {
    version: "2027-01a",
    fixture: false,
    note: "The 2026-12y rates unchanged (a walkthrough reading stays 8 credits), plus writing help in the Inbox (inbox_reply_assist) at 1 credit, approved by the Owner on January 2, 2027 (docs/inbox/00-architecture.md §5). Put in force by setting BILLING_RATE_CARD to 2027-01a, once the live backend has this card; 2026-12y takes it off again.",
    rates: {
      ...NO_FINISHED_ADS,
      chat_response_standard: 1,
      chat_response_advanced: 5,
      hiring_message_reading: 1,
      image_generation: 20,
      image_edit: 15,
      video_generation: 200,
      applicant_evaluation: null,
      /** As on 2026-12w, so approving Prospector keeps workflow reminders' AI writing priced. */
      follow_up_draft: 1,
      dispatch_exception_analysis: null,
      retention_assessment: null,
      quality_review: null,
      agreement_draft: null,
      /** One campaign's content, or one month's content plan, drafted by Marketing and saved. */
      campaign_generation: 10,
      research_brief: 10,
      sales_message_reading: 1,
      hiring_reply_draft: 1,
      /** Care did not exist when this card's base was approved: its AI reading has no rate, so the company's rules read instead. */
      care_message_reading: null,
      /** One applicant file read into an Applicant Brief. Unreadable, unsupported, sensitive, cancelled and duplicate files are not charged. */
      applicant_document_reading: 1,
      /** One business researched: its public site read by AI and its facts recorded. Free checks first. */
      prospector_account_research: 2,
      /** One email found through Hunter; nothing found is not charged. Hunter's Email Finder costs one Hunter credit. */
      prospector_email_lookup: 2,
      /** One address verified; Hunter's verifier costs half a Hunter credit, and "unknown" is free. */
      prospector_email_verification: 1,
      /** One email written by AI from verified facts and approved claims. */
      prospector_message_draft: 1,
      /** One reply read by AI. */
      prospector_reply_reading: 1,
      /** One suggested reply, rewrite or summary in the Inbox that came back. One refused or failed is not charged. */
      inbox_reply_assist: 1,
      /** One agent run that finished its work on its own, as on 2026-12r. */
      agent_run: 1,
      /** One walkthrough's notes and photos read together. Failed and repeated readings are not charged. The margin is held by convex/commercialReading.test.ts. */
      walkthrough_reading: 8,
      /** One document drafted into entries for review. Reading text formats, typing and re-syncing unchanged files are free. */
      knowledge_document_draft: 1,
      /** Each started block of 10 PDF pages, or one image, read by AI. */
      knowledge_page_reading: 1,
      /** One test answer, priced as a standard Chat answer. */
      knowledge_preview_answer: 1,
      /** Each started 10 minutes of a recording transcribed, charged for its measured length. */
      knowledge_transcription: 1,
    },
    specs: {
      image_generation: { sizes: ["1024x1024"], fastAllowed: false, describe: "Standard quality, 1024 × 1024, one image per charge." },
      image_edit: { sizes: ["1024x1024"], describe: "Standard quality, 1024 × 1024, one edited image per charge." },
      video_generation: { durations: [6], describe: "One 6-second clip at the standard resolution with the model's default audio. Other lengths have no published price yet." },
    },
    startingAt: { video_generation: true },
  },
  {
    version: "fixture-2026-12s",
    fixture: true,
    note: "The fixture-2026-11 test values, plus test values for finished ads in a creative set. For Autumn's sandbox only: a live key refuses it. Not an offer, not a proposal and never shown as one.",
    rates: {
      chat_response_standard: 1,
      chat_response_advanced: 3,
      hiring_message_reading: 1,
      image_generation: 10,
      image_edit: 8,
      video_generation: 60,
      applicant_evaluation: 2,
      follow_up_draft: 1,
      dispatch_exception_analysis: 2,
      retention_assessment: 2,
      quality_review: 3,
      agreement_draft: 5,
      campaign_generation: 20,
      research_brief: 5,
      sales_message_reading: 1,
      hiring_reply_draft: 1,
      care_message_reading: 1,
      knowledge_document_draft: 1,
      knowledge_page_reading: 1,
      knowledge_preview_answer: 1,
      knowledge_transcription: 1,
      applicant_document_reading: 1,
      prospector_account_research: 2,
      prospector_email_lookup: 2,
      prospector_email_verification: 1,
      prospector_message_draft: 1,
      prospector_reply_reading: 1,
      inbox_reply_assist: 1,
      agent_run: 1,
      walkthrough_reading: 1,
      layout_ad: 2,
      static_ad: 14,
      carousel_ad: 30,
      before_after_ad: 4,
      animated_ad: 24,
      narrated_ad: 90,
      presenter_ad: 20,
      cinematic_ad: 220,
    },
    specs: AD_SPECS,
  },
];

export function rateCard(version: string | undefined): RateCard | null {
  return RATE_CARDS.find((card) => card.version === version?.trim()) ?? null;
}

export function activeRateCard(): RateCard | null {
  return rateCard(process.env.BILLING_RATE_CARD);
}

/** Whether a media setup is inside what the card's rate covers. */
export function withinSpec(card: RateCard, task: Task, variant: Variant = {}): boolean {
  const spec = card.specs?.[task];
  if (!spec) return true;
  if (spec.sizes && variant.size !== undefined && !spec.sizes.includes(variant.size)) return false;
  if (spec.sizes && variant.size === undefined && !spec.sizes.includes("1024x1024")) return false;
  if (spec.fastAllowed === false && variant.fast) return false;
  if (spec.durations && !spec.durations.includes(variant.durationSeconds ?? 6)) return false;
  if (spec.ratios) {
    // A finished ad says exactly what it holds. One that doesn't, or that holds more than the rate covers, has no price.
    const ad = variant.ad;
    if (!ad || !ad.ratios.length || ad.ratios.some((ratio) => !spec.ratios!.includes(ratio))) return false;
    if (ad.seconds > (spec.maxSeconds ?? 0) || ad.shots > (spec.maxShots ?? 0) || ad.newImages > (spec.maxNewImages ?? 0) || ad.newClips > (spec.maxNewClips ?? 0) || ad.clipSeconds > (spec.maxClipSeconds ?? 0) || ad.narration > (spec.maxNarration ?? 0)) return false;
  }
  return true;
}

/** Credits for `units` of a task on a card, or null when the card has no approved rate for it (or for this setup). */
export function priceOf(card: RateCard, task: Task, units: number, variant: Variant = {}): number | null {
  const rate = card.rates[task];
  if (rate === null || !Number.isFinite(rate) || rate < 0 || !Number.isInteger(units) || units < 1) return null;
  if (!withinSpec(card, task, variant)) return null;
  return rate * units;
}
