/**
 * A Playbook's history. Each save keeps the agent's stored settings before and after it
 * (`playbookVersions`), so the history can say what changed from what. Saves made before versions
 * were kept are read back from their events, which say only who saved and, for some, which settings.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

export const PLAYBOOK_AGENTS = ["sales", "retention", "quality", "care", "dispatch", "recruiter", "marketing"] as const;
export type PlaybookAgent = (typeof PLAYBOOK_AGENTS)[number];

/** Each Playbook's save events. Their subject is the company, except Marketing's, whose subject is its setup record. */
export const PLAYBOOK_EVENTS: Record<PlaybookAgent, readonly string[]> = {
  sales: ["sales.playbook_changed"],
  retention: ["retention.settings_changed"],
  quality: ["quality.settings_changed"],
  care: ["care.setup_saved"],
  dispatch: ["company.dispatch_policy_changed", "company.dispatch_settings_changed", "company.residential_playbook_applied", "company.residential_playbook_changed", "company.residential_playbook_turned_off"],
  recruiter: ["recruiter.playbook_changed"],
  marketing: ["marketing.setup_confirmed", "marketing.setup_changed"],
};

/** `changed`: the settings the save sent. */
export type HistoryEntry = { revision: number | null; changed: string[]; proposal: string | null };

/**
 * The settings a save sent, from the comma list some saves record (`changed` or `fields`). Some screens
 * send every setting on each save, so this is what the save carried, not proof that each one changed.
 * A save that records no list (or records the whole settings object) names none.
 */
export function historyEntry(event: Pick<Doc<"events">, "type" | "data">): HistoryEntry {
  const data = event.data ?? {};
  const list = typeof data.changed === "string" ? data.changed : typeof data.fields === "string" ? data.fields : "";
  const changed = list.split(",").map((key) => key.trim()).filter(Boolean);
  return {
    revision: typeof data.revision === "number" ? data.revision : null,
    changed: [...new Set(changed)],
    proposal: typeof data.proposal === "string" ? data.proposal : null,
  };
}

/** Keeps one save's settings before and after. A save that changed nothing keeps nothing. */
export async function keepVersion(ctx: MutationCtx, input: { companyId: Id<"companies">; agent: PlaybookAgent; memberId?: Id<"members">; before: unknown; after: unknown }): Promise<void> {
  if (settingChanges(input.before, input.after).length === 0) return;
  await ctx.db.insert("playbookVersions", { companyId: input.companyId, agent: input.agent, memberId: input.memberId, before: input.before ?? {}, after: input.after ?? {}, at: Date.now() });
}

/** Bookkeeping a person never sets, left out of what a save changed. */
const IGNORED = new Set(["revision", "updatedAt", "proposedAnswers"]);

type Leaf = unknown;
function leaves(value: unknown, prefix = "", out = new Map<string, Leaf>()): Map<string, Leaf> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      if (IGNORED.has(key) || inner === undefined) continue;
      leaves(inner, prefix ? `${prefix}.${key}` : key, out);
    }
  } else if (prefix) out.set(prefix, value);
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The settings one save changed, as dotted keys, in a stable order. Objects are compared field by field. */
export function settingChanges(before: unknown, after: unknown): string[] {
  const a = leaves(before);
  const b = leaves(after);
  return [...new Set([...a.keys(), ...b.keys()])].filter((key) => !same(a.get(key), b.get(key))).sort();
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A stored code word ("move_out", "split_evenly") as words; ordinary text is left alone. */
const enumWords = (text: string) => (/^[a-z][a-z0-9]*(_[a-z0-9]+)+$/.test(text) ? text.replace(/_/g, " ") : text);

const clock = (minute: number) => {
  const h = Math.floor(minute / 60) % 24;
  const m = minute % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

/** One stored value in words an owner reads. Never shows an id, and never a long text in full. */
export function valueWords(key: string, value: unknown): string {
  const last = key.split(".").pop() ?? key;
  if (value === undefined || value === null || value === "") return "Not set";
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (Array.isArray(value)) {
    if (value.length === 0) return "None";
    if (/Ids?$/.test(last)) return `${value.length} chosen`;
    if (last === "sendDays" && value.every((item) => typeof item === "number")) return value.map((day) => DAYS[day as number] ?? String(day)).join(", ");
    if (value.every((item) => typeof item === "number" || typeof item === "string")) {
      const text = value.map((item) => (typeof item === "string" ? enumWords(item) : item)).join(", ");
      return text.length > 80 ? `${value.length} items` : text;
    }
    return value.length === 1 ? "1 item" : `${value.length} items`;
  }
  if (typeof value === "number") {
    if (/Cents$/.test(last)) return `$${(value / 100).toFixed(2)}`;
    if (/Minute$/.test(last)) return clock(value);
    return String(value);
  }
  if (typeof value === "string") {
    if (/Id$/.test(last)) return "Chosen";
    const flat = enumWords(value.replace(/\s+/g, " ").trim());
    return flat.length > 60 ? `“${flat.slice(0, 57)}…”` : `“${flat}”`;
  }
  return "Changed";
}

export type SettingChange = { key: string; label: string; before: string; after: string };

/** What a kept version changed, each setting before and after in words, at most `limit` of them. */
export function versionChanges(agent: PlaybookAgent, version: Pick<Doc<"playbookVersions">, "before" | "after">, limit = 12): { changes: SettingChange[]; more: number } {
  const a = leaves(version.before);
  const b = leaves(version.after);
  const keys = settingChanges(version.before, version.after);
  return {
    changes: keys.slice(0, limit).map((key) => ({ key, label: settingLabel(agent, key), before: valueWords(key, a.get(key)), after: valueWords(key, b.get(key)) })),
    more: Math.max(0, keys.length - limit),
  };
}

/** The words each Playbook uses for its settings. A key not listed is put into words from its name. */
export const SETTING_LABELS: Record<PlaybookAgent, Record<string, string>> = {
  sales: {
    "voice.tone": "Tone",
    "voice.signature": "Signature",
    "eligibility.kinds": "Kinds of work Sales handles",
    "eligibility.textInquiries": "Answers text inquiries",
    "eligibility.commercialNeedsWalkthrough": "Commercial work needs a walkthrough",
    answers: "Approved answers",
    "followUp.quoteHours": "Reminders after a quote (hours)",
    "followUp.missingInfoHours": "Reminders when details are missing (hours)",
    "followUp.bookingHours": "Reminders after an accepted quote (hours)",
    "discounts.maxPercent": "Largest discount without asking (%)",
    "discounts.reasons": "Discount reasons",
    "booking.agreementRequired": "Agreement required to book",
    "booking.holdMinutes": "Time a slot is held (minutes)",
    "booking.minimumNoticeHours": "Minimum notice (hours)",
    "quotes.validDays": "Quote valid for (days)",
    "quotes.paymentTerms": "Payment terms",
    "quotes.cancellationTerms": "Cancellation terms",
    "quotes.reviewAboveCents": "Quotes above this need review",
    "escalation.keywords": "Words that always come to you",
    firstBatchDecidedAt: "First review batch decided",
  },
  retention: {
    feedbackAfterFirstService: "Ask for feedback after a first service",
    feedbackLater: "Ask for feedback after later visits",
    feedbackEveryDays: "Fewest days between feedback requests",
    linkDays: "Customer link open for (days)",
    guarantee: "Service guarantee",
    reviewUrl: "Public review page",
    renewalLeadDays: "Renewal notice (days ahead)",
    selfService: "What customers may ask for from their link",
    recoveryDueHours: "Recovery due within (hours)",
    quietDays: "Quiet days between messages",
    readCareInbox: "Reads the Care inbox",
  },
  quality: {
    linkDays: "Request link open for (days)",
    cleanerAnswerHours: "Time the crew has to answer (hours)",
    combineMinutes: "Wait after completion before asking (minutes)",
    maxRequestsPerVisit: "Most requests per person per visit",
    readPhonePlatform: "Reads calls and texts from the phone platform",
    reader: "AI reader suggests findings",
    preserveDays: "Keep preserved evidence (days)",
    patternMinimum: "Cases before a pattern is proposed",
  },
  care: {
    requestTypes: "Requests Care handles",
    "policy.changeNoticeHours": "Change notice (hours)",
    "policy.lateChangeFeeCents": "Late-change fee",
    "policy.source": "Where the policy comes from",
    tone: "Tone",
    signature: "Email signature",
    escalationMemberIds: "Who hears about urgent requests",
    respondWithinMinutes: "First answer within (minutes)",
    updateEveryHours: "Update a waiting client every (hours)",
    readInbox: "Reads the Care inbox",
  },
  dispatch: {
    "settings.offerWindowMinutes": "Time a cleaner has to answer an offer (minutes)",
    "settings.travelBufferMinutes": "Travel buffer (minutes)",
    "settings.lookAheadDays": "Days ahead Dispatch plans",
    "policy.broadcastEnabled": "Offer to several cleaners at once",
    "policy.broadcastSize": "Most cleaners asked at once",
    "policy.backupOfferWindowMinutes": "Time to answer a backup offer (minutes)",
    "policy.reminderLeadMinutes": "Reminder before a visit (minutes)",
    "policy.contactAfterMinutes": "Contact after no check-in (minutes)",
    "policy.alertAfterMinutes": "Alert you after no check-in (minutes)",
    "policy.noShowAfterMinutes": "No-show after (minutes)",
    "policy.jobAccessGraceHours": "Visit details open after the visit (hours)",
    "policy.beforePhotosRequired": "Before photos required",
    "policy.afterPhotosRequired": "After photos required",
    "policy.crewPayMode": "How crew pay is split",
    "policy.leadPremiumPercent": "Lead cleaner premium (%)",
    "policy.sendBeforePhotoLink": "Send the before-photo link",
  },
  marketing: {
    goals: "Goals",
    serviceKinds: "Kinds of work to promote",
    focusServiceKeys: "Services to focus on",
    postalCodes: "ZIP codes",
    cities: "Cities",
    channels: "Channels",
    monthlyBudgetCents: "Monthly budget",
    voice: "Voice",
    avoid: "Words and topics to avoid",
    maxDollarOffCents: "Largest dollar discount",
    maxPercentOff: "Largest percent discount (%)",
    speedToLeadMinutes: "First reply within (minutes)",
    targetCostPerBookedCents: "Target cost per booked job",
    targetCostPerQualifiedCents: "Target cost per qualified lead",
    website: "Website",
    prefilled: "Taken from your records",
  },
  recruiter: {
    "automations.application_links": "Send application links to new applicants",
    "automations.inquiry_replies": "Reply to people asking about work",
    "automations.reminders": "Remind applicants who haven't finished",
    "automations.interview_reminders": "Remind applicants of booked interviews",
    "automations.routine_answers": "Answer routine questions",
    invitationMode: "How applicants are invited",
    followUpHours: "Reminders to applicants (hours)",
    maxFollowUps: "Most reminders",
    sendFromMinute: "Sending starts",
    sendUntilMinute: "Sending ends",
    sendDays: "Sending days",
    fromName: "Sender name",
    replyTo: "Reply address",
    verifiedRelays: "Verified forwarding addresses",
    linkTtlDays: "Application link works for (days)",
    offerTtlDays: "Offer open for (days)",
    retentionDays: "Applicant records kept (days)",
    interviewMinutes: "Interview length (minutes)",
    interviewReminderHours: "Interview reminder (hours before)",
    decideWithinHours: "Time to decide a proposal (hours)",
    onboardingRequirements: "Onboarding requirements",
    recruitingRules: "Recruiting rules",
    communicationPolicy: "Communication policy",
    escalationRules: "Escalation rules",
    hiringFaq: "Hiring answers",
    templates: "Message templates",
  },
};

/** A setting's name in words: the Playbook's own label, else its key made readable. */
export function settingLabel(agent: PlaybookAgent, key: string): string {
  const own = SETTING_LABELS[agent][key];
  if (own) return own;
  const parts = key.split(".").map((part) => part.replace(/[_-]+/g, " ").replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase());
  const text = parts.join(": ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
