/**
 * Telling Meta what became of a lead, in the company's own dataset (docs/marketing/04-meta-ads.md, "Conversion feedback").
 *
 * This is a cleaning company's data going to that company's dataset with that company's access. It shares nothing with
 * Selestial's own advertising (convex/lib/meta/capi.ts, META_PIXEL_ID and the rest): this file never reads those settings,
 * and with no dataset of its own a company sends nothing.
 *
 * Checked against Meta's documentation on December 27, 2026 (Graph v27.0): Conversions API › Conversion Leads ›
 * Payload specification, Customer information parameters, and the permissions reference (`ads_read` covers sending server
 * events). A lead's stages are `action_source: system_generated`, `event_source: crm`, with Meta's own lead id. NOT VERIFIED
 * against a live dataset in this build.
 */
import { graphPages, MetaError, type Fetch, type MetaApp } from "./meta";
import { graphWrite } from "./metaWrite";
import type { ConversionStage } from "./schema";

const ID = /^\d{5,25}$/;

/**
 * The stage names Meta sees. They say what happened and no more: a request or a walkthrough is never called a purchase, and
 * only money that arrived is "Paid".
 */
export const STAGE_EVENTS: Record<ConversionStage, string> = { qualified: "Qualified lead", scheduled: "Cleaning scheduled", paid: "Paid" };
export const STAGE_WORDS: Record<ConversionStage, { label: string; when: string }> = {
  qualified: { label: "Qualified", when: "when the lead reaches a quote" },
  scheduled: { label: "Scheduled", when: "when a cleaning is confirmed on the calendar" },
  paid: { label: "Paid", when: "when their first payment arrives, with its amount" },
};
/** Meta drops an event more than seven days old, and refuses the whole request with it. */
export const MAX_EVENT_AGE = 7 * 24 * 60 * 60 * 1000 - 15 * 60 * 1000;
export const TEST_EVENT = "Selestial connection test";

export type DatasetAsset = { id: string; name: string; detail?: string; usable: boolean };

/** The datasets the person's own ad accounts use. */
export async function datasetsFor(app: MetaApp, token: string, fetcher?: Fetch): Promise<DatasetAsset[]> {
  const { rows: accounts } = await graphPages<{ account_id?: string; name?: string }>(app, "/me/adaccounts", { fields: "account_id,name", limit: "50" }, token, { maxPages: 1, fetcher });
  const out = new Map<string, DatasetAsset>();
  for (const account of accounts.slice(0, 20)) {
    if (!account.account_id || !ID.test(account.account_id)) continue;
    try {
      const { rows } = await graphPages<{ id?: string; name?: string }>(app, `/act_${account.account_id}/adspixels`, { fields: "id,name", limit: "50" }, token, { maxPages: 1, fetcher });
      for (const row of rows) if (row.id && ID.test(row.id) && !out.has(row.id)) out.set(row.id, { id: row.id, name: (row.name ?? "").slice(0, 120) || `Dataset ${row.id}`, detail: (account.name ?? "").slice(0, 120), usable: true });
    } catch (error) {
      // One ad account that can't be read doesn't hide the others.
      if (!(error instanceof MetaError) || error.kind !== "forbidden") throw error;
    }
  }
  return [...out.values()].slice(0, 100);
}

export type StageEvent = { eventId: string; stage: ConversionStage; leadId: string; occurredAt: number; valueCents?: number; currency?: string };

/** One event as Meta takes it: the lead's id, the stage and, for a payment, its amount. No name, contact detail, note or answer. */
export function eventBody(event: StageEvent) {
  return {
    event_name: STAGE_EVENTS[event.stage],
    event_time: Math.floor(event.occurredAt / 1000),
    event_id: event.eventId,
    action_source: "system_generated",
    user_data: { lead_id: event.leadId },
    custom_data: { event_source: "crm", lead_event_source: "Selestial", ...(event.stage === "paid" && event.valueCents !== undefined && event.currency ? { value: event.valueCents / 100, currency: event.currency } : {}) },
  };
}

/** Meta wants the lead id as a whole number. The longest are past what a JavaScript number holds, so the digits are written as they are. */
export const eventJson = (event: StageEvent): string => JSON.stringify([eventBody(event)]).replace(/"lead_id":"(\d+)"/, '"lead_id":$1');

/** Sends one event. Accepted means Meta received it, not that it matched a person or changed an ad. */
export async function sendStage(app: MetaApp, token: string, datasetId: string, event: StageEvent, fetcher?: Fetch): Promise<void> {
  if (!ID.test(datasetId)) throw new MetaError("invalid", "That is not a dataset.");
  const answer = await graphWrite<{ events_received?: number }>(app, "POST", `/${datasetId}/events`, { data: eventJson(event) }, token, { fetcher });
  if (answer.events_received !== 1) throw new MetaError("invalid", "Meta didn't take the event.");
}

/** One event marked as a test. It shows under Test events in Meta Events Manager and carries nobody's details. */
export async function sendTest(app: MetaApp, token: string, datasetId: string, testCode: string, now: number, fetcher?: Fetch): Promise<void> {
  if (!ID.test(datasetId)) throw new MetaError("invalid", "That is not a dataset.");
  if (!/^TEST[A-Z0-9]{2,20}$/i.test(testCode)) throw new MetaError("invalid", "That isn't a test code from Events Manager.");
  const body = { event_name: TEST_EVENT, event_time: Math.floor(now / 1000), event_id: `selestial_test_${now}`, action_source: "system_generated", user_data: { external_id: "selestial-connection-test" }, custom_data: { event_source: "crm", lead_event_source: "Selestial" } };
  const answer = await graphWrite<{ events_received?: number }>(app, "POST", `/${datasetId}/events`, { data: JSON.stringify([body]), test_event_code: testCode }, token, { fetcher });
  if (answer.events_received !== 1) throw new MetaError("invalid", "Meta didn't take the test event.");
}
