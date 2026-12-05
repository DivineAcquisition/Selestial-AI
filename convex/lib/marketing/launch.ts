/**
 * The launch package: everything a person needs to set an approved campaign up in Meta Ads Manager or Google Ads
 * themselves, field by field, with the tracking links built, a checklist, a step-by-step guide and files to
 * download. Pure: built from one approved version, so what is launched is exactly what was approved.
 *
 * Selestial never creates, edits, turns on or pays for anything in an ad account. The package says so, and the
 * last step is always the person telling Selestial the ids of what they made.
 *
 * Field names follow Meta Ads Manager and Google Ads as of December 2026. The Google Ads Editor file follows
 * Editor's documented column names and has not been tried in Editor from this work: the guide says to check it.
 */
import { CHANNEL_WORDS, META_CTA_WORDS, OFFER_WORDS, platformOf, SERVICE_KIND_WORDS, type Channel, type Stages } from "./spec";

export type PackageField = { label: string; value: string; copy: boolean; note?: string };
export type PackageSection = { title: string; fields: PackageField[] };
export type ChecklistItem = { id: string; label: string; detail?: string };
export type LaunchPackage = {
  platform: "meta" | "google" | "organic";
  channel: Channel;
  channelWords: string;
  title: string;
  version: number;
  trackingCode: string;
  url: string | null;
  sections: PackageSection[];
  checklist: ChecklistItem[];
  guide: string[];
  /** What to give Selestial after launching, so results can be read and matched. */
  capture: { campaign: string; adSets: string | null; ads: string | null };
  files: { name: string; type: string; content: string }[];
};

export type PackageInput = {
  campaign: { name: string; trackingCode: string; channel: Channel };
  version: { number: number; stages: Stages; approvedAt: number | null; approvedBy: string | null };
  company: { name: string; timezone: string };
  services: { key: string; name: string }[];
  assets: { id: string; label: string; kind: string; generated: boolean }[];
};

const money = (cents: number | undefined) => (cents === undefined ? "Not planned" : `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`);
const joined = (values: readonly string[], empty = "None") => (values.length ? values.join(", ") : empty);

/** A destination with the tracking parameters added, keeping anything already in its address. Null for a bad address. */
export function taggedUrl(url: string, utm: { source: string; medium: string; campaign: string; content?: string }): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  parsed.searchParams.set("utm_source", utm.source || "unknown");
  parsed.searchParams.set("utm_medium", utm.medium || "unknown");
  parsed.searchParams.set("utm_campaign", utm.campaign);
  if (utm.content) parsed.searchParams.set("utm_content", utm.content);
  return parsed.toString();
}

/** One CSV cell, quoted when it has to be. A leading formula character is neutralized so a spreadsheet never runs it. */
export function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
const csvRow = (cells: (string | number)[]) => cells.map(csvCell).join(",");

function sharedChecklist(stages: Stages): ChecklistItem[] {
  return [
    { id: "offer_honest", label: "The offer and terms match what Sales will honor", detail: stages.offer.terms || undefined },
    { id: "capacity", label: "You have crews free for the work this could bring", detail: "Marketing's capacity card on the Overview shows the next two weeks." },
    { id: "sales_ready", label: "Sales knows these leads are coming", detail: stages.tracking.salesNote || undefined },
  ];
}

function metaPackage(input: PackageInput): LaunchPackage {
  const { campaign, version } = input;
  const s = version.stages;
  const leadForm = campaign.channel === "meta_lead_form";
  const url = s.channel.destinationUrl ? taggedUrl(s.channel.destinationUrl, { source: s.tracking.source, medium: s.tracking.medium, campaign: campaign.trackingCode, content: "ad1" }) : null;
  const where = [s.audience.postalCodes.length ? `ZIP codes: ${s.audience.postalCodes.join(", ")}` : "", s.audience.cities.length ? `Cities: ${s.audience.cities.join("; ")}${s.audience.radiusMiles ? ` (+${s.audience.radiusMiles} mi)` : ""}` : ""].filter(Boolean).join("\n");
  const assetLabels = input.assets.filter((a) => s.creative.assetIds.includes(a.id));
  const sections: PackageSection[] = [
    {
      title: "Campaign",
      fields: [
        { label: "Campaign name", value: `${campaign.name} · ${campaign.trackingCode}`, copy: true, note: "Keep the code in the name, so results match." },
        { label: "Buying type", value: "Auction", copy: false },
        { label: "Campaign objective", value: "Leads", copy: false, note: leadForm ? "Conversion location: Instant forms." : "Conversion location: Website. If your booking page has no Meta pixel yet, choose Traffic instead." },
        { label: "Special ad categories", value: "None", copy: false, note: "Cleaning services aren't a special ad category." },
        { label: "Daily budget", value: money(s.channel.dailyBudgetCents), copy: true, note: "You set and change the budget in Ads Manager. Selestial never does." },
      ],
    },
    {
      title: "Ad set",
      fields: [
        { label: "Locations", value: where || "Not set", copy: true },
        { label: "Who it is for (your reference)", value: s.audience.who, copy: false, note: "Leave Advantage+ audience on. Don't target by age, gender or other personal traits." },
        { label: "Placements", value: "Advantage+ placements", copy: false },
        { label: "Schedule", value: [s.channel.startOn ? `Start ${s.channel.startOn}` : "Start when you publish", s.channel.endOn ? `end ${s.channel.endOn}` : "no end date"].join(", "), copy: false },
      ],
    },
    {
      title: "Ad",
      fields: [
        { label: "Images or video", value: assetLabels.length ? assetLabels.map((a) => `${a.label}${a.generated ? " (generated)" : ""}`).join("\n") : "None chosen", copy: false, note: "Download them from Creative Studio. Generated media must never be shown as a real result." },
        ...s.creative.primaryTexts.map((text, i) => ({ label: `Primary text ${i + 1}`, value: text, copy: true })),
        ...s.creative.headlines.map((text, i) => ({ label: `Headline ${i + 1}`, value: text, copy: true })),
        ...s.creative.descriptions.map((text, i) => ({ label: `Description ${i + 1}`, value: text, copy: true })),
        { label: "Call to action", value: s.creative.cta ? META_CTA_WORDS[s.creative.cta] : "Not chosen", copy: false },
        ...(leadForm ? [] : [{ label: "Website URL", value: url ?? "Add an https landing page", copy: Boolean(url), note: "The tracking parameters are already in it." }]),
      ],
    },
  ];
  if (leadForm && s.creative.leadForm) {
    const form = s.creative.leadForm;
    sections.push({
      title: "Instant form",
      fields: [
        { label: "Form name", value: `${campaign.name} · ${campaign.trackingCode}`, copy: true },
        { label: "Form type", value: "Higher intent", copy: false, note: "Adds a review step, which cuts down on accidental and junk leads." },
        { label: "Intro", value: form.intro, copy: true },
        ...form.questions.map((q, i) => ({ label: `Custom question ${i + 1}`, value: q, copy: true })),
        { label: "Contact information", value: "Full name, Email, Phone number, ZIP code", copy: false },
        { label: "Privacy policy link", value: form.privacyUrl, copy: true },
        { label: "Completion message", value: form.thankYou, copy: true },
      ],
    });
  }
  const checklist: ChecklistItem[] = [
    ...sharedChecklist(s),
    { id: "name_code", label: `The campaign name includes ${campaign.trackingCode}` },
    leadForm ? { id: "privacy", label: "The privacy policy link opens your real policy" } : { id: "url_params", label: "The website URL still has its utm_ parameters after you paste it" },
    { id: "payment", label: "Payment method and budget set in Ads Manager by you" },
    { id: "review", label: "Meta approved the ad (it may take a day)" },
    { id: "ids", label: "You gave Selestial the campaign id below" },
  ];
  const guide = [
    "Open Meta Ads Manager (adsmanager.facebook.com) for the ad account you use for this business.",
    `Click Create. Choose the Leads objective. Name the campaign "${campaign.name} · ${campaign.trackingCode}".`,
    `Set the daily budget to ${money(s.channel.dailyBudgetCents)} yourself. Selestial never sets or changes a budget.`,
    `In the ad set, set the conversion location to ${leadForm ? "Instant forms" : "Website"} and the locations listed in this package.`,
    "Leave Advantage+ audience and Advantage+ placements on. Don't target by personal traits.",
    "In the ad, upload the images or video from Creative Studio and paste each text from this package.",
    leadForm ? "Create the instant form with the intro, questions, privacy link and completion message from this package." : "Paste the website URL exactly as given: it carries the tracking code.",
    "Review and publish it in Ads Manager when you are ready. That is your decision and your action.",
    "Come back here, choose Mark as launched, and paste the campaign id (and the ad set and ad ids if you have them).",
    leadForm ? "Download the form's leads from Ads Manager (or Meta Business Suite) and import the file under Results, so Sales follows up." : "Bookings from the page are matched to this campaign by its code automatically.",
  ];
  const manifest = manifestOf(input, url);
  return {
    platform: "meta",
    channel: campaign.channel,
    channelWords: CHANNEL_WORDS[campaign.channel],
    title: `${campaign.name}: Meta launch package`,
    version: version.number,
    trackingCode: campaign.trackingCode,
    url,
    sections,
    checklist,
    guide,
    capture: { campaign: "Meta campaign id (Ads Manager, Campaigns tab, the ID column)", adSets: "Ad set ids (optional)", ads: "Ad ids (optional)" },
    files: [
      { name: `${campaign.trackingCode}-manifest.json`, type: "application/json", content: JSON.stringify(manifest, null, 2) },
      { name: `${campaign.trackingCode}-guide.txt`, type: "text/plain", content: guideText(input, sections, checklist, guide) },
    ],
  };
}

function googlePackage(input: PackageInput): LaunchPackage {
  const { campaign, version } = input;
  const s = version.stages;
  const url = s.channel.destinationUrl ? taggedUrl(s.channel.destinationUrl, { source: s.tracking.source, medium: s.tracking.medium, campaign: campaign.trackingCode, content: "rsa1" }) : null;
  const match = s.creative.keywordMatch ?? "phrase";
  const keyword = (k: string) => (match === "exact" ? `[${k}]` : `"${k}"`);
  const adGroup = `${SERVICE_KIND_WORDS[s.goal.serviceKind ?? "residential_one_time"]}`;
  const name = `${campaign.name} · ${campaign.trackingCode}`;
  const where = [s.audience.postalCodes.length ? `ZIP codes: ${s.audience.postalCodes.join(", ")}` : "", s.audience.cities.length ? `Cities: ${s.audience.cities.join("; ")}` : ""].filter(Boolean).join("\n");
  const sections: PackageSection[] = [
    {
      title: "Campaign",
      fields: [
        { label: "Campaign name", value: name, copy: true, note: "Keep the code in the name, so results match." },
        { label: "Campaign type", value: "Search", copy: false },
        { label: "Networks", value: "Google Search only", copy: false, note: "Turn off Search partners and the Display Network." },
        { label: "Locations", value: where || "Not set", copy: true, note: "Location options: Presence, people in or regularly in your locations." },
        { label: "Languages", value: "English", copy: false },
        { label: "Daily budget", value: money(s.channel.dailyBudgetCents), copy: true, note: "You set and change the budget in Google Ads. Selestial never does." },
        { label: "Bidding", value: "Maximize clicks, with a maximum cost per click", copy: false, note: "Switch to Maximize conversions once the account has about 30 conversions a month." },
        { label: "Start and end", value: [s.channel.startOn ? `Start ${s.channel.startOn}` : "Start when you enable it", s.channel.endOn ? `end ${s.channel.endOn}` : "no end date"].join(", "), copy: false },
      ],
    },
    {
      title: "Ad group and keywords",
      fields: [
        { label: "Ad group name", value: adGroup, copy: true },
        { label: `Keywords (${match} match)`, value: s.creative.keywords.map(keyword).join("\n"), copy: true },
        { label: "Negative keywords", value: s.creative.negativeKeywords.length ? s.creative.negativeKeywords.join("\n") : "None", copy: s.creative.negativeKeywords.length > 0, note: "Add jobs, careers and free as negatives if you don't want job seekers." },
      ],
    },
    {
      title: "Responsive search ad",
      fields: [
        { label: "Final URL", value: url ?? "Add an https landing page", copy: Boolean(url), note: "Auto-tagging adds gclid on its own; the utm_ parameters are already in the address." },
        ...s.creative.headlines.map((text, i) => ({ label: `Headline ${i + 1}`, value: text, copy: true, note: `${text.length}/30` })),
        ...s.creative.descriptions.map((text, i) => ({ label: `Description ${i + 1}`, value: text, copy: true, note: `${text.length}/90` })),
        ...(s.creative.callouts.length ? [{ label: "Callouts", value: s.creative.callouts.join("\n"), copy: true }] : []),
      ],
    },
  ];
  const checklist: ChecklistItem[] = [
    ...sharedChecklist(s),
    { id: "name_code", label: `The campaign name includes ${campaign.trackingCode}` },
    { id: "search_only", label: "Search partners and Display are off" },
    { id: "auto_tagging", label: "Auto-tagging is on (Admin, Account settings)" },
    { id: "payment", label: "Billing and budget set in Google Ads by you" },
    { id: "ids", label: "You gave Selestial the campaign id below" },
  ];
  const guide = [
    "Open Google Ads (ads.google.com) for this business's account.",
    `Create a new Search campaign named "${name}". Choose to create it without a goal's guidance if asked.`,
    "Turn off Search partners and the Display Network. Add the locations from this package with the Presence option.",
    `Set the daily budget to ${money(s.channel.dailyBudgetCents)} yourself. Selestial never sets or changes a budget.`,
    `Create the ad group "${adGroup}" and paste the keywords as given (${match} match), then the negative keywords.`,
    "Create a responsive search ad: paste the final URL, every headline and every description from this package.",
    "Check that auto-tagging is on, so each click carries its click id to your booking page.",
    "Enable the campaign in Google Ads when you are ready. That is your decision and your action.",
    "Come back here, choose Mark as launched and paste the campaign id (Campaigns table, the Campaign ID column; add it with Columns if hidden).",
    "Or: download the Google Ads Editor file, check its columns in Editor, and post it from Editor yourself.",
  ];
  const editor = [
    csvRow(["Campaign", "Campaign Type", "Networks", "Budget", "Budget type", "Bid Strategy Type", "Campaign Status", "Ad Group", "Keyword", "Criterion Type", "Final URL", ...Array.from({ length: 15 }, (_, i) => `Headline ${i + 1}`), ...Array.from({ length: 4 }, (_, i) => `Description ${i + 1}`)]),
    csvRow([name, "Search", "Google search", ((s.channel.dailyBudgetCents ?? 0) / 100).toFixed(2), "Daily", "Maximize clicks", "Paused", "", "", "", "", ...Array(19).fill("")]),
    ...s.creative.keywords.map((k) => csvRow([name, "", "", "", "", "", "", adGroup, k, match === "exact" ? "Exact" : "Phrase", "", ...Array(19).fill("")])),
    ...s.creative.negativeKeywords.map((k) => csvRow([name, "", "", "", "", "", "", adGroup, k, "Negative Phrase", "", ...Array(19).fill("")])),
    csvRow([name, "", "", "", "", "", "", adGroup, "", "", url ?? "", ...Array.from({ length: 15 }, (_, i) => s.creative.headlines[i] ?? ""), ...Array.from({ length: 4 }, (_, i) => s.creative.descriptions[i] ?? "")]),
  ].join("\r\n");
  const manifest = manifestOf(input, url);
  return {
    platform: "google",
    channel: campaign.channel,
    channelWords: CHANNEL_WORDS[campaign.channel],
    title: `${campaign.name}: Google Search launch package`,
    version: version.number,
    trackingCode: campaign.trackingCode,
    url,
    sections,
    checklist,
    guide,
    capture: { campaign: "Google Ads campaign id (Campaigns table, Campaign ID column)", adSets: "Ad group ids (optional)", ads: "Ad ids (optional)" },
    files: [
      { name: `${campaign.trackingCode}-manifest.json`, type: "application/json", content: JSON.stringify(manifest, null, 2) },
      { name: `${campaign.trackingCode}-google-ads-editor.csv`, type: "text/csv", content: editor },
      { name: `${campaign.trackingCode}-guide.txt`, type: "text/plain", content: guideText(input, sections, checklist, guide) },
    ],
  };
}

function lsaPackage(input: PackageInput): LaunchPackage {
  const { campaign, version } = input;
  const s = version.stages;
  const sections: PackageSection[] = [
    {
      title: "Local Services Ads profile",
      fields: [
        { label: "Business category", value: "House cleaning services", copy: false },
        { label: "Job types to turn on", value: SERVICE_KIND_WORDS[s.goal.serviceKind ?? "residential_one_time"], copy: false, note: "Turn off job types you don't do, so you aren't charged for those leads." },
        { label: "Service area", value: joined([...s.audience.postalCodes, ...s.audience.cities], "Not set"), copy: true },
        { label: "Weekly budget", value: s.channel.dailyBudgetCents ? money(s.channel.dailyBudgetCents * 7) : "Not planned", copy: true, note: "You set it in the Local Services Ads center. Selestial never does." },
        { label: "Business hours", value: "Match the hours in your Selestial business settings", copy: false },
      ],
    },
  ];
  const guide = [
    "Open the Local Services Ads center (ads.google.com/local-services-ads) and sign in with the account for this business.",
    "Choose House cleaning services, your service area and the job types in this package. Turn off the rest.",
    "Complete Google's own screening and verification. Google decides what is required; Selestial can't do it for you.",
    "Set your weekly budget and hours yourself, then turn the ads on when Google approves your profile.",
    "Come back here and choose Mark as launched. Enter results under Results each week, or connect Google Ads so new leads reach Sales.",
  ];
  return {
    platform: "google",
    channel: campaign.channel,
    channelWords: CHANNEL_WORDS[campaign.channel],
    title: `${campaign.name}: Local Services Ads setup guide`,
    version: version.number,
    trackingCode: campaign.trackingCode,
    url: null,
    sections,
    checklist: [...sharedChecklist(s), { id: "screening", label: "Google's screening and verification are complete" }, { id: "job_types", label: "Only job types you do are on" }],
    guide,
    capture: { campaign: "Your Local Services account id (optional)", adSets: null, ads: null },
    files: [{ name: `${campaign.trackingCode}-guide.txt`, type: "text/plain", content: guideText(input, sections, [], guide) }],
  };
}

function organicPackage(input: PackageInput): LaunchPackage {
  const { campaign, version } = input;
  const s = version.stages;
  const url = s.channel.destinationUrl ? taggedUrl(s.channel.destinationUrl, { source: s.tracking.source, medium: s.tracking.medium, campaign: campaign.trackingCode }) : null;
  const sections: PackageSection[] = [
    {
      title: "Post",
      fields: [
        ...s.creative.primaryTexts.map((text, i) => ({ label: s.creative.primaryTexts.length > 1 ? `Post text ${i + 1}` : "Post text", value: text, copy: true })),
        { label: "Link", value: url ?? "No link", copy: Boolean(url), note: "Its tracking code matches bookings from this post." },
        { label: "Images or video", value: joined(input.assets.filter((a) => s.creative.assetIds.includes(a.id)).map((a) => a.label)), copy: false },
      ],
    },
  ];
  const guide = ["Open the account you post from.", "Paste the text and link, and add the images or video from Creative Studio.", "Post it yourself when you are ready. Selestial never posts.", "Come back here and choose Mark as launched, with the post's link."];
  return {
    platform: "organic",
    channel: campaign.channel,
    channelWords: CHANNEL_WORDS[campaign.channel],
    title: `${campaign.name}: post package`,
    version: version.number,
    trackingCode: campaign.trackingCode,
    url,
    sections,
    checklist: sharedChecklist(s),
    guide,
    capture: { campaign: "The post's link", adSets: null, ads: null },
    files: [{ name: `${campaign.trackingCode}-guide.txt`, type: "text/plain", content: guideText(input, sections, [], guide) }],
  };
}

function manifestOf(input: PackageInput, url: string | null) {
  const s = input.version.stages;
  return {
    schema: "selestial.marketing.launch/1",
    note: "Prepared by Selestial for a person to launch. Selestial created nothing in any ad account.",
    company: input.company.name,
    campaign: { name: input.campaign.name, trackingCode: input.campaign.trackingCode, channel: input.campaign.channel, version: input.version.number, approvedAt: input.version.approvedAt ? new Date(input.version.approvedAt).toISOString() : null, approvedBy: input.version.approvedBy },
    destination: url,
    utm: { source: s.tracking.source, medium: s.tracking.medium, campaign: input.campaign.trackingCode },
    goal: s.goal,
    services: input.services.filter((x) => s.goal.serviceKeys.includes(x.key)).map((x) => x.name),
    audience: s.audience,
    offer: { ...s.offer, kindWords: s.offer.kind ? OFFER_WORDS[s.offer.kind] : null },
    budget: { dailyCents: s.channel.dailyBudgetCents ?? null, startOn: s.channel.startOn ?? null, endOn: s.channel.endOn ?? null },
    creative: { ...s.creative, assets: input.assets.filter((a) => s.creative.assetIds.includes(a.id)).map((a) => ({ id: a.id, label: a.label, kind: a.kind, generated: a.generated })) },
    salesHandoff: { note: s.tracking.salesNote, speedToLeadMinutes: s.tracking.speedToLeadMinutes ?? null },
  };
}

function guideText(input: PackageInput, sections: PackageSection[], checklist: ChecklistItem[], guide: string[]): string {
  const lines = [
    `${input.campaign.name} (${input.campaign.trackingCode}), version ${input.version.number}`,
    `${CHANNEL_WORDS[input.campaign.channel]} · prepared by Selestial for ${input.company.name}`,
    "Selestial prepared this. You launch it yourself; Selestial created nothing in any ad account and spends nothing.",
    "",
    "STEPS",
    ...guide.map((step, i) => `${i + 1}. ${step}`),
    "",
    ...sections.flatMap((section) => [section.title.toUpperCase(), ...section.fields.map((f) => `${f.label}: ${f.value}${f.note ? `\n  (${f.note})` : ""}`), ""]),
    ...(checklist.length ? ["CHECKLIST", ...checklist.map((item) => `[ ] ${item.label}${item.detail ? ` — ${item.detail}` : ""}`)] : []),
  ];
  return lines.join("\n");
}

export function launchPackage(input: PackageInput): LaunchPackage {
  switch (input.campaign.channel) {
    case "meta_lead_form":
    case "meta_to_booking":
      return metaPackage(input);
    case "google_search":
      return googlePackage(input);
    case "google_lsa":
      return lsaPackage(input);
    case "organic":
      return organicPackage(input);
  }
}

export { platformOf };
