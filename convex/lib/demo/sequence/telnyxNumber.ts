/**
 * What Telnyx says about the number for appointment texts, read and never changed: it is the account's, on its own
 * profile, that profile reports to this deployment, and its registration is finished. Anything pending, rejected or
 * unreadable is a "no" with the reason in words. No secret and no full number is ever part of an answer.
 */
import { ASSIGNED, CAMPAIGN_READY, getAssignment, getCampaign, getMessagingProfile, getNumberFacts, getTollFreeStatus } from "../../messaging/telnyxAccount";
import type { SmsCheck } from "./settings";

export async function checkNumber(fetcher: typeof fetch, input: { from: string; profileId: string; webhookUrl: string | null }): Promise<SmsCheck[]> {
  const items: SmsCheck[] = [];
  const add = (id: string, ok: boolean, good: string, bad: string) => items.push({ id, ok, words: (ok ? good : bad).slice(0, 300) });

  const number = await getNumberFacts(fetcher, input.from);
  if (!number.ok) {
    add("account", false, "", `The number couldn’t be read. ${number.problem}`);
    return items;
  }
  if (!number.value) {
    add("account", false, "", "This number isn’t in Selestial’s Telnyx account");
    return items;
  }
  const facts = number.value;
  add("account", facts.status === "active", "The number is in Selestial’s account and active", `The number isn’t active yet (${facts.status ?? "no status"})`);
  add("profile_match", facts.profileId === input.profileId, "It’s on the messaging profile set for these texts", facts.profileId ? "It’s on a different messaging profile, so replies would go elsewhere" : "It isn’t on a messaging profile");

  const profile = await getMessagingProfile(fetcher, input.profileId);
  if (!profile.ok) add("profile", false, "", `The messaging profile couldn’t be read. ${profile.problem}`);
  else {
    add("profile", profile.value.enabled, "The messaging profile is on", "The messaging profile is off");
    add("callbacks", input.webhookUrl !== null && profile.value.webhookUrl === input.webhookUrl, "Replies and delivery reports come to this deployment", "The profile’s webhook address isn’t this deployment’s /webhooks/telnyx, so replies and STOP wouldn’t arrive");
  }

  if (facts.tollFree) {
    const state = await getTollFreeStatus(fetcher, input.from);
    add("registration", state.ok && state.value === "Verified", "Toll-free verification is done", state.ok ? `Toll-free verification: ${state.value ?? "never filed"}` : `Toll-free verification couldn’t be read. ${state.problem}`);
    return items;
  }
  const assignment = await getAssignment(fetcher, input.from);
  add("assignment", assignment.ok && assignment.value.assignmentStatus === ASSIGNED, "The number is assigned to a 10DLC campaign", assignment.ok ? `Its campaign assignment is ${assignment.value.assignmentStatus ?? "unknown"}${assignment.value.failure ? `: ${assignment.value.failure}` : ""}` : "The number isn’t assigned to a 10DLC campaign");
  if (!facts.campaignId) add("registration", false, "", "No 10DLC campaign is shown for this number");
  else {
    const campaign = await getCampaign(fetcher, facts.campaignId);
    add("registration", campaign.ok && CAMPAIGN_READY.has(campaign.value.campaignStatus ?? ""), "Its 10DLC campaign is approved by the carriers", campaign.ok ? `Its 10DLC campaign is ${campaign.value.campaignStatus ?? "unknown"}${campaign.value.failure ? `: ${campaign.value.failure}` : ""}` : `Its 10DLC campaign couldn’t be read. ${campaign.problem}`);
  }
  return items;
}
