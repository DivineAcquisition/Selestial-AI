/**
 * Google Ads API: accounts the authorized user can reach (directly or through a manager account), results by
 * campaign, Local Services leads, and paused campaign creation from an approved draft. Nothing here enables a
 * campaign or changes a budget by itself; those calls are made only by steps that check a recorded approval.
 *
 * The API version is a deployment setting (GOOGLE_ADS_API_VERSION), defaulting to the newest stable version.
 * Request shapes follow that version (https://developers.google.com/google-ads/api/docs/release-notes):
 * campaigns declare EU political advertising, and local_services_lead contact details carry no email (v25).
 * NOT VERIFIED against the live API in this build: no developer token was available.
 */
import { GoogleError, googleCall, type Fetch } from "./http";

/** v26 (October 2026, sunsets November 2027). v20 and v21 are sunset and answer 404. */
export const DEFAULT_ADS_VERSION = "v26";
export const adsVersion = () => process.env.GOOGLE_ADS_API_VERSION?.trim() || DEFAULT_ADS_VERSION;
const base = () => `https://googleads.googleapis.com/${adsVersion()}`;

/** login-customer-id names the manager account the call goes through. Anything that is not a customer id is left out. */
function headers(developerToken: string, loginCustomerId?: string | null): Record<string, string> {
  const login = loginCustomerId?.replace(/-/g, "").trim();
  return { ...(developerToken ? { "developer-token": developerToken } : {}), ...(login && /^\d{10}$/.test(login) ? { "login-customer-id": login } : {}) };
}

export const customerId = (value: string) => {
  const id = value.replace(/^customers\//, "").replace(/-/g, "");
  if (!/^\d{10}$/.test(id)) throw new GoogleError("invalid", "That is not a Google Ads account id.");
  return id;
};

export const formatCustomerId = (id: string) => `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6)}`;

const quoted = (value: string) => value.replace(/['\\]/g, "");

export async function accessibleCustomers(token: string, developerToken: string, fetcher?: Fetch): Promise<string[]> {
  const body = await googleCall<{ resourceNames?: string[] }>(`${base()}/customers:listAccessibleCustomers`, token, { headers: headers(developerToken), fetcher });
  return (body.resourceNames ?? []).map((name) => name.replace("customers/", ""));
}

export async function search<T = Record<string, unknown>>(token: string, developerToken: string, account: string, query: string, loginCustomerId?: string | null, fetcher?: Fetch): Promise<T[]> {
  const out: T[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const body = await googleCall<{ results?: T[]; nextPageToken?: string }>(`${base()}/customers/${customerId(account)}/googleAds:search`, token, { method: "POST", body: { query, ...(pageToken ? { pageToken } : {}) }, headers: headers(developerToken, loginCustomerId), fetcher });
    out.push(...(body.results ?? []));
    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
  }
  return out;
}

/** One account's name and whether it is a manager account. Throws if the account cannot be reached as asked. */
export async function customerInfo(token: string, developerToken: string, account: string, loginCustomerId?: string | null, fetcher?: Fetch): Promise<{ id: string; name: string; manager: boolean }> {
  const rows = await search<{ customer?: { id?: string; descriptiveName?: string; manager?: boolean } }>(token, developerToken, account, "SELECT customer.id, customer.descriptive_name, customer.manager FROM customer LIMIT 1", loginCustomerId, fetcher);
  const row = rows[0]?.customer;
  if (!row) throw new GoogleError("not_found", "Google Ads did not return this account.");
  return { id: customerId(String(row.id ?? account)), name: row.descriptiveName ?? "", manager: row.manager === true };
}

/** The enabled advertiser accounts (not managers) under a manager account, at any level. Google shows test accounts as canceled, so those are kept whatever their status. */
export async function managedClients(token: string, developerToken: string, managerId: string, fetcher?: Fetch): Promise<{ id: string; name: string }[]> {
  const rows = await search<{ customerClient?: { id?: string; descriptiveName?: string; manager?: boolean; status?: string; level?: string | number; testAccount?: boolean } }>(
    token,
    developerToken,
    managerId,
    "SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager, customer_client.status, customer_client.level, customer_client.test_account FROM customer_client WHERE customer_client.level >= 1 AND customer_client.manager = FALSE",
    managerId,
    fetcher,
  );
  return rows.filter((row) => row.customerClient?.id && row.customerClient.manager !== true && (row.customerClient.status === "ENABLED" || row.customerClient.testAccount === true)).map((row) => ({ id: String(row.customerClient!.id), name: row.customerClient!.descriptiveName ?? "" }));
}

export type CampaignResult = { campaign: string; status: string; impressions: number; clicks: number; costMicros: number; conversions: number };

export async function performance(token: string, developerToken: string, account: string, loginCustomerId?: string | null, fetcher?: Fetch): Promise<CampaignResult[]> {
  const rows = await search<{ campaign?: { name?: string; status?: string }; metrics?: { impressions?: string; clicks?: string; costMicros?: string; conversions?: number } }>(
    token,
    developerToken,
    account,
    "SELECT campaign.name, campaign.status, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign WHERE segments.date DURING LAST_30_DAYS",
    loginCustomerId,
    fetcher,
  );
  return rows.map((row) => ({ campaign: row.campaign?.name ?? "", status: row.campaign?.status ?? "", impressions: Number(row.metrics?.impressions ?? 0), clicks: Number(row.metrics?.clicks ?? 0), costMicros: Number(row.metrics?.costMicros ?? 0), conversions: Number(row.metrics?.conversions ?? 0) }));
}

/** No email: Google removed local_services_lead contact_details.email in v25. */
export type LsaLead = { id: string; type: string; status: string; createdAt: string; name?: string; phone?: string };

/** Local Services leads created after a time ("YYYY-MM-DD HH:MM:SS", the account's time zone), oldest first. */
export async function localServicesLeads(token: string, developerToken: string, account: string, since: string, loginCustomerId?: string | null, fetcher?: Fetch): Promise<LsaLead[]> {
  const rows = await search<{ localServicesLead?: { id?: string; leadType?: string; leadStatus?: string; creationDateTime?: string; contactDetails?: { consumerName?: string; phoneNumber?: string } } }>(
    token,
    developerToken,
    account,
    `SELECT local_services_lead.id, local_services_lead.lead_type, local_services_lead.lead_status, local_services_lead.creation_date_time, local_services_lead.contact_details FROM local_services_lead WHERE local_services_lead.creation_date_time > '${quoted(since)}' ORDER BY local_services_lead.creation_date_time ASC`,
    loginCustomerId,
    fetcher,
  );
  return rows.filter((row) => row.localServicesLead?.id).map((row) => ({ id: String(row.localServicesLead!.id), type: row.localServicesLead!.leadType ?? "", status: row.localServicesLead!.leadStatus ?? "", createdAt: row.localServicesLead!.creationDateTime ?? "", name: row.localServicesLead!.contactDetails?.consumerName, phone: row.localServicesLead!.contactDetails?.phoneNumber }));
}

/** Where the next Local Services poll starts: the newest lead seen, a little earlier so nothing slips between polls; a week back the first time. */
export function lsaSince(cursor: string | undefined, now: number, overlapMinutes = 60): string {
  const format = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
  const at = cursor ? Date.parse(`${cursor.trim().replace(" ", "T")}Z`) : NaN;
  if (!Number.isFinite(at)) return format(now - 7 * 86_400_000);
  return format(at - overlapMinutes * 60_000);
}

/** Finds a campaign Selestial created, by its exact name (which carries the draft id). */
export async function campaignByName(token: string, developerToken: string, account: string, name: string, loginCustomerId?: string | null, fetcher?: Fetch): Promise<{ resourceName: string; status: string } | null> {
  const rows = await search<{ campaign?: { resourceName?: string; status?: string } }>(token, developerToken, account, `SELECT campaign.resource_name, campaign.status FROM campaign WHERE campaign.name = '${quoted(name)}' AND campaign.status != 'REMOVED'`, loginCustomerId, fetcher);
  const row = rows[0]?.campaign;
  return row?.resourceName ? { resourceName: row.resourceName, status: row.status ?? "" } : null;
}

export type GeoMatch = { term: string; resourceName: string; name: string; targetType: string };

/**
 * Google's location for each ZIP code or city name (GeoTargetConstantService.SuggestGeoTargetConstants). A term
 * Google does not recognize as an enabled location is left out, so the caller can say which ones did not match.
 */
export async function suggestGeoTargets(token: string, developerToken: string, names: string[], countryCode = "US", fetcher?: Fetch): Promise<GeoMatch[]> {
  const out: GeoMatch[] = [];
  for (let i = 0; i < names.length; i += 25) {
    const batch = names.slice(i, i + 25);
    const body = await googleCall<{ geoTargetConstantSuggestions?: { searchTerm?: string; geoTargetConstant?: { resourceName?: string; name?: string; targetType?: string; status?: string } }[] }>(`${base()}/geoTargetConstants:suggest`, token, {
      method: "POST",
      headers: headers(developerToken),
      body: { locale: "en", countryCode, locationNames: { names: batch } },
      fetcher,
    });
    for (const term of batch) {
      const zip = /^\d{5}$/.test(term);
      const candidates = (body.geoTargetConstantSuggestions ?? []).filter((s) => (s.searchTerm ?? "").trim().toLowerCase() === term.trim().toLowerCase() && s.geoTargetConstant?.resourceName && (s.geoTargetConstant.status ?? "ENABLED") === "ENABLED");
      const best = candidates.find((s) => (zip ? s.geoTargetConstant!.targetType === "Postal Code" : s.geoTargetConstant!.targetType === "City")) ?? (zip ? undefined : candidates[0]);
      if (best) out.push({ term, resourceName: best.geoTargetConstant!.resourceName!, name: best.geoTargetConstant!.name ?? term, targetType: best.geoTargetConstant!.targetType ?? "" });
    }
  }
  return out;
}

/**
 * One exact Google place for each ZIP code or city, or the reason there isn't one. Used for campaigns Marketing makes:
 * a term is never swapped for a county, a region, or a town of the same name in another state. "Towson, MD" says which
 * state; "Towson" alone is accepted only when Google knows one city of that name.
 */
export async function exactGeoTargets(token: string, developerToken: string, names: string[], countryCode = "US", fetcher?: Fetch): Promise<{ found: GeoMatch[]; missing: { term: string; why: string }[] }> {
  const found: GeoMatch[] = [];
  const missing: { term: string; why: string }[] = [];
  const flat = (value: string) => value.trim().toLowerCase();
  const asked = names.map((term) => {
    const [, name, state] = /^(.*?)(?:,\s*([A-Za-z]{2}))?$/.exec(term.trim())!;
    return { term, name: name.trim(), state: state?.toUpperCase() ?? null };
  });
  for (let i = 0; i < asked.length; i += 25) {
    const batch = asked.slice(i, i + 25);
    const body = await googleCall<{ geoTargetConstantSuggestions?: { searchTerm?: string; geoTargetConstant?: { resourceName?: string; name?: string; canonicalName?: string; targetType?: string; status?: string } }[] }>(`${base()}/geoTargetConstants:suggest`, token, {
      method: "POST",
      headers: headers(developerToken),
      body: { locale: "en", countryCode, locationNames: { names: batch.map((a) => a.name) } },
      fetcher,
    });
    for (const { term, name, state } of batch) {
      const zip = /^\d{5}$/.test(name);
      const same = (body.geoTargetConstantSuggestions ?? [])
        .map((s) => s.geoTargetConstant)
        .filter((g) => g?.resourceName && (g.status ?? "ENABLED") === "ENABLED" && flat(g.name ?? "") === flat(name) && (zip ? g.targetType === "Postal Code" : g.targetType === "City"));
      const inState = state ? same.filter((g) => flat((g!.canonicalName ?? "").split(",").at(-2) ?? "") === flat(STATE_NAMES[state] ?? state)) : same;
      if (inState.length === 1) found.push({ term, resourceName: inState[0]!.resourceName!, name: inState[0]!.canonicalName ?? inState[0]!.name ?? term, targetType: inState[0]!.targetType ?? "" });
      else missing.push({ term, why: inState.length > 1 ? `Google knows more than one ${name}. Add its state, like "${name}, MD".` : `Google Ads has no exact ${zip ? "ZIP code" : "city"} called ${term}.` });
    }
  }
  return { found, missing };
}

export const STATE_NAMES: Record<string, string> = { AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming" };

export type CampaignPlan = { name: string; dailyBudgetMicros: number; keywords: string[]; matchType: "PHRASE" | "EXACT"; headlines: string[]; descriptions: string[]; finalUrl: string; geoTargets: string[];
  /** Campaign-level negative keywords, phrase match. */
  negativeKeywords?: string[];
  /** YYYY-MM-DD in the ad account's time zone: the first and last day it may run. */
  startOn?: string;
  endOn?: string;
  /** A campaign total budget instead of a daily average. Google requires the end date with it. */
  totalBudgetMicros?: number;
};

/**
 * Everything one search campaign needs, as one atomic GoogleAdsService.Mutate: a budget, the campaign (PAUSED),
 * an ad group, its keywords, one responsive search ad and the locations. Temporary ids link them; Google makes
 * all of them or none, so a retry that finds the campaign by name finds all of it. Pure, for tests.
 */
export function campaignOperations(account: string, plan: CampaignPlan): Record<string, unknown>[] {
  const id = customerId(account);
  const budget = `customers/${id}/campaignBudgets/-1`;
  const campaign = `customers/${id}/campaigns/-2`;
  const adGroup = `customers/${id}/adGroups/-3`;
  return [
    { campaignBudgetOperation: { create: { resourceName: budget, name: `${plan.name} budget`, ...(plan.totalBudgetMicros ? { period: "CUSTOM_PERIOD", totalAmountMicros: String(plan.totalBudgetMicros) } : { amountMicros: String(plan.dailyBudgetMicros) }), deliveryMethod: "STANDARD", explicitlyShared: false } } },
    {
      campaignOperation: {
        create: {
          resourceName: campaign,
          name: plan.name,
          status: "PAUSED",
          advertisingChannelType: "SEARCH",
          campaignBudget: budget,
          // Maximize clicks within the approved daily budget: no per-click bid for anyone to set or forget.
          targetSpend: {},
          networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false, targetPartnerSearchNetwork: false },
          geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE" },
          containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
          // Whole days on the account's clock (Campaign.start_date_time and end_date_time, v26).
          ...(plan.startOn ? { startDateTime: `${plan.startOn} 00:00:00` } : {}),
          ...(plan.endOn ? { endDateTime: `${plan.endOn} 23:59:59` } : {}),
        },
      },
    },
    { adGroupOperation: { create: { resourceName: adGroup, name: `${plan.name} ads`, campaign, status: "ENABLED", type: "SEARCH_STANDARD" } } },
    ...plan.keywords.map((text) => ({ adGroupCriterionOperation: { create: { adGroup, status: "ENABLED", keyword: { text, matchType: plan.matchType } } } })),
    { adGroupAdOperation: { create: { adGroup, status: "ENABLED", ad: { finalUrls: [plan.finalUrl], responsiveSearchAd: { headlines: plan.headlines.map((text) => ({ text })), descriptions: plan.descriptions.map((text) => ({ text })) } } } } },
    ...plan.geoTargets.map((geoTargetConstant) => ({ campaignCriterionOperation: { create: { campaign, location: { geoTargetConstant } } } })),
    ...(plan.negativeKeywords ?? []).map((text) => ({ campaignCriterionOperation: { create: { campaign, negative: true, keyword: { text, matchType: "PHRASE" } } } })),
  ];
}

/** A PAUSED search campaign with its ad group, keywords, ad and locations. It does not run until a separate, approved activation. */
export async function createPausedCampaign(token: string, developerToken: string, account: string, plan: CampaignPlan, loginCustomerId?: string | null, fetcher?: Fetch): Promise<string> {
  const body = await googleCall<{ mutateOperationResponses?: { campaignResult?: { resourceName?: string } }[] }>(`${base()}/customers/${customerId(account)}/googleAds:mutate`, token, {
    method: "POST",
    headers: headers(developerToken, loginCustomerId),
    body: { mutateOperations: campaignOperations(account, plan) },
    fetcher,
  });
  const name = body.mutateOperationResponses?.find((r) => r.campaignResult?.resourceName)?.campaignResult?.resourceName;
  if (!name) throw new GoogleError("invalid", "Google Ads did not create the campaign.");
  return name;
}

/** What a campaign lacks before it may run: an ad group, an ad, keywords, locations. Empty means ready. */
export async function campaignGaps(token: string, developerToken: string, account: string, resourceName: string, loginCustomerId?: string | null, fetcher?: Fetch): Promise<string[]> {
  const where = `campaign.resource_name = '${quoted(resourceName)}'`;
  const count = async (query: string) => (await search(token, developerToken, account, query, loginCustomerId, fetcher)).length;
  const gaps: string[] = [];
  if (!(await count(`SELECT ad_group.id FROM ad_group WHERE ${where} AND ad_group.status = 'ENABLED'`))) gaps.push("an ad group");
  if (!(await count(`SELECT ad_group_ad.ad.id FROM ad_group_ad WHERE ${where} AND ad_group_ad.status = 'ENABLED'`))) gaps.push("an ad");
  if (!(await count(`SELECT ad_group_criterion.criterion_id FROM ad_group_criterion WHERE ${where} AND ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.negative = FALSE AND ad_group_criterion.status = 'ENABLED'`))) gaps.push("keywords");
  if (!(await count(`SELECT campaign_criterion.criterion_id FROM campaign_criterion WHERE ${where} AND campaign_criterion.type IN ('LOCATION', 'PROXIMITY') AND campaign_criterion.negative = FALSE`))) gaps.push("locations");
  return gaps;
}

export async function setCampaignStatus(token: string, developerToken: string, account: string, resourceName: string, status: "ENABLED" | "PAUSED", loginCustomerId?: string | null, fetcher?: Fetch): Promise<void> {
  await googleCall(`${base()}/customers/${customerId(account)}/campaigns:mutate`, token, { method: "POST", headers: headers(developerToken, loginCustomerId), body: { operations: [{ update: { resourceName, status }, updateMask: "status" }] }, fetcher });
}

/** A conversion action in an account, if it is there: its type says whether click imports can be sent to it. */
export async function conversionAction(token: string, developerToken: string, account: string, actionId: string, loginCustomerId?: string | null, fetcher?: Fetch): Promise<{ id: string; type: string; status: string } | null> {
  if (!/^\d+$/.test(actionId)) return null;
  const rows = await search<{ conversionAction?: { id?: string; type?: string; status?: string } }>(token, developerToken, account, `SELECT conversion_action.id, conversion_action.type, conversion_action.status FROM conversion_action WHERE conversion_action.id = ${actionId}`, loginCustomerId, fetcher);
  const row = rows[0]?.conversionAction;
  return row?.id ? { id: String(row.id), type: row.type ?? "", status: row.status ?? "" } : null;
}

/** A campaign's status, daily budget and its budget's resource name, or null when it isn't in the account. */
export async function campaignBudget(token: string, developerToken: string, account: string, resourceName: string, loginCustomerId?: string | null, fetcher?: Fetch): Promise<{ status: string; budget: string; amountMicros: number } | null> {
  const rows = await search<{ campaign?: { status?: string }; campaignBudget?: { resourceName?: string; amountMicros?: string } }>(
    token,
    developerToken,
    account,
    `SELECT campaign.status, campaign_budget.resource_name, campaign_budget.amount_micros FROM campaign WHERE campaign.resource_name = '${quoted(resourceName)}'`,
    loginCustomerId,
    fetcher,
  );
  const row = rows[0];
  if (!row?.campaignBudget?.resourceName) return null;
  return { status: row.campaign?.status ?? "UNKNOWN", budget: row.campaignBudget.resourceName, amountMicros: Number(row.campaignBudget.amountMicros ?? 0) };
}

/** Sets a campaign budget's daily amount. Setting the same amount twice changes nothing, so a retry is harmless. */
export async function setBudgetAmount(token: string, developerToken: string, account: string, budgetResource: string, amountMicros: number, loginCustomerId?: string | null, fetcher?: Fetch): Promise<void> {
  if (!/^customers\/\d+\/campaignBudgets\/\d+$/.test(budgetResource)) throw new GoogleError("invalid", "That is not a campaign budget.");
  await googleCall(`${base()}/customers/${customerId(account)}/campaignBudgets:mutate`, token, { method: "POST", headers: headers(developerToken, loginCustomerId), body: { operations: [{ update: { resourceName: budgetResource, amountMicros: String(amountMicros) }, updateMask: "amount_micros" }] }, fetcher });
}

/** Removes a campaign Selestial made that never ran, after another took its place. Removing it twice changes nothing. */
export async function removeCampaign(token: string, developerToken: string, account: string, resourceName: string, loginCustomerId?: string | null, fetcher?: Fetch): Promise<void> {
  if (!/^customers\/\d+\/campaigns\/\d+$/.test(resourceName)) throw new GoogleError("invalid", "That is not a campaign.");
  await googleCall(`${base()}/customers/${customerId(account)}/campaigns:mutate`, token, { method: "POST", headers: headers(developerToken, loginCustomerId), body: { operations: [{ remove: resourceName }] }, fetcher });
}

export type LiveCampaign = {
  status: string;
  primaryStatus: string;
  reasons: string[];
  dailyMicros: number | null;
  totalMicros: number | null;
  shared: boolean;
  startOn: string | null;
  endOn: string | null;
  searchPartners: boolean;
  display: boolean;
  presenceOnly: boolean;
  geoTargets: string[];
  negatives: string[];
  excludedPlaces: number;
  keywords: { text: string; match: string }[];
  ads: { finalUrls: string[]; headlines: string[]; descriptions: string[]; status: string; approval: string; review: string }[];
};

/** One campaign read back in full: its settings, budget, places, keywords, negatives and ads as Google Ads has them now. */
export async function readCampaign(token: string, developerToken: string, account: string, resourceName: string, loginCustomerId?: string | null, fetcher?: Fetch): Promise<LiveCampaign | null> {
  const where = `campaign.resource_name = '${quoted(resourceName)}'`;
  const ask = <T>(query: string) => search<T>(token, developerToken, account, query, loginCustomerId, fetcher);
  const [head, criteria, keywords, ads] = await Promise.all([
    ask<{ campaign?: { status?: string; primaryStatus?: string; primaryStatusReasons?: string[]; startDateTime?: string; endDateTime?: string; networkSettings?: { targetSearchNetwork?: boolean; targetContentNetwork?: boolean }; geoTargetTypeSetting?: { positiveGeoTargetType?: string } }; campaignBudget?: { amountMicros?: string; totalAmountMicros?: string; explicitlyShared?: boolean } }>(`SELECT campaign.status, campaign.primary_status, campaign.primary_status_reasons, campaign.start_date_time, campaign.end_date_time, campaign.network_settings.target_search_network, campaign.network_settings.target_content_network, campaign.geo_target_type_setting.positive_geo_target_type, campaign_budget.amount_micros, campaign_budget.total_amount_micros, campaign_budget.explicitly_shared FROM campaign WHERE ${where}`),
    ask<{ campaignCriterion?: { type?: string; negative?: boolean; keyword?: { text?: string }; location?: { geoTargetConstant?: string } } }>(`SELECT campaign_criterion.type, campaign_criterion.negative, campaign_criterion.keyword.text, campaign_criterion.location.geo_target_constant FROM campaign_criterion WHERE ${where} AND campaign_criterion.type IN ('LOCATION', 'KEYWORD')`),
    ask<{ adGroupCriterion?: { keyword?: { text?: string; matchType?: string } } }>(`SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type FROM ad_group_criterion WHERE ${where} AND ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.negative = FALSE AND ad_group_criterion.status = 'ENABLED'`),
    ask<{ adGroupAd?: { status?: string; policySummary?: { approvalStatus?: string; reviewStatus?: string }; ad?: { finalUrls?: string[]; responsiveSearchAd?: { headlines?: { text?: string }[]; descriptions?: { text?: string }[] } } } }>(`SELECT ad_group_ad.status, ad_group_ad.policy_summary.approval_status, ad_group_ad.policy_summary.review_status, ad_group_ad.ad.final_urls, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions FROM ad_group_ad WHERE ${where} AND ad_group_ad.status != 'REMOVED'`),
  ]);
  const row = head[0];
  if (!row?.campaign) return null;
  const places = criteria.filter((c) => c.campaignCriterion?.type === "LOCATION");
  const micros = (value?: string) => (value && Number(value) > 0 ? Number(value) : null);
  const texts = (values?: { text?: string }[]) => (values ?? []).map((v) => v.text ?? "").filter(Boolean);
  return {
    status: row.campaign.status ?? "UNKNOWN",
    primaryStatus: row.campaign.primaryStatus ?? "UNKNOWN",
    reasons: row.campaign.primaryStatusReasons ?? [],
    dailyMicros: micros(row.campaignBudget?.amountMicros),
    totalMicros: micros(row.campaignBudget?.totalAmountMicros),
    shared: row.campaignBudget?.explicitlyShared === true,
    startOn: row.campaign.startDateTime?.slice(0, 10) ?? null,
    // With no end date Google answers a day in 2037.
    endOn: row.campaign.endDateTime && row.campaign.endDateTime < "2037" ? row.campaign.endDateTime.slice(0, 10) : null,
    searchPartners: row.campaign.networkSettings?.targetSearchNetwork === true,
    display: row.campaign.networkSettings?.targetContentNetwork === true,
    presenceOnly: row.campaign.geoTargetTypeSetting?.positiveGeoTargetType === "PRESENCE",
    geoTargets: places.filter((c) => !c.campaignCriterion!.negative).map((c) => c.campaignCriterion!.location?.geoTargetConstant ?? "").filter(Boolean),
    excludedPlaces: places.filter((c) => c.campaignCriterion!.negative).length,
    negatives: criteria.filter((c) => c.campaignCriterion?.type === "KEYWORD" && c.campaignCriterion.negative).map((c) => c.campaignCriterion!.keyword?.text ?? "").filter(Boolean),
    keywords: keywords.map((k) => ({ text: k.adGroupCriterion?.keyword?.text ?? "", match: k.adGroupCriterion?.keyword?.matchType ?? "" })),
    ads: ads.map((a) => ({ finalUrls: a.adGroupAd?.ad?.finalUrls ?? [], headlines: texts(a.adGroupAd?.ad?.responsiveSearchAd?.headlines), descriptions: texts(a.adGroupAd?.ad?.responsiveSearchAd?.descriptions), status: a.adGroupAd?.status ?? "UNKNOWN", approval: a.adGroupAd?.policySummary?.approvalStatus ?? "UNKNOWN", review: a.adGroupAd?.policySummary?.reviewStatus ?? "UNKNOWN" })),
  };
}

/** What an ad account says about itself. Billing is read from its billing setups; when Google doesn't say, it is unknown. */
export async function accountFacts(token: string, developerToken: string, account: string, loginCustomerId?: string | null, fetcher?: Fetch): Promise<{ name: string; currency: string | null; timezone: string | null; status: string; manager: boolean; test: boolean; billing: "ready" | "missing" | "unknown" }> {
  const rows = await search<{ customer?: { descriptiveName?: string; currencyCode?: string; timeZone?: string; status?: string; manager?: boolean; testAccount?: boolean } }>(token, developerToken, account, "SELECT customer.descriptive_name, customer.currency_code, customer.time_zone, customer.status, customer.manager, customer.test_account FROM customer LIMIT 1", loginCustomerId, fetcher);
  const row = rows[0]?.customer;
  if (!row) throw new GoogleError("not_found", "Google Ads did not return this account.");
  // An account paid by card may list no setup, so an empty answer proves nothing.
  const setups = await search<{ billingSetup?: { status?: string } }>(token, developerToken, account, "SELECT billing_setup.status FROM billing_setup", loginCustomerId, fetcher).catch(() => null);
  const billing = setups?.some((s) => s.billingSetup?.status === "APPROVED") ? "ready" : setups?.length && setups.every((s) => s.billingSetup?.status === "CANCELLED") ? "missing" : "unknown";
  return { name: row.descriptiveName ?? "", currency: row.currencyCode ?? null, timezone: row.timeZone ?? null, status: row.status ?? "UNKNOWN", manager: row.manager === true, test: row.testAccount === true, billing };
}
