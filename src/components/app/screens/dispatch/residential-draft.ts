/** The Residential playbook's form, without React: the saved rules as fields a person types in, and back. */
import type { FunctionArgs, FunctionReturnType } from "convex/server";

import type { api } from "../../../../../convex/_generated/api";

type Rules = Pick<FunctionReturnType<typeof api.dispatchPlaybook.view>["rules"], "settings" | "policy">;
type Sent = Pick<FunctionArgs<typeof api.dispatchPlaybook.preview>, "settings" | "policy">;
type Photos = "off" | "ask" | "require";
type TextKey = "reconfirm" | "reminder" | "departure" | "checkInNudge";
type WeightKey = "proximity" | "rating" | "workload" | "reliability";

/** Numbers are kept as typed, so half a number never becomes zero. */
export type Draft = {
  offerWindow: string;
  backupWindow: string;
  travelBuffer: string;
  driveTime: boolean;
  reconfirmOn: boolean;
  reconfirmHours: string;
  reminderOn: boolean;
  reminderLead: string;
  departureOn: boolean;
  departureLead: string;
  flagOn: boolean;
  flagLead: string;
  contactAfter: string;
  alertAfter: string;
  noShowAfter: string;
  beforePhotos: Photos;
  beforeCount: string;
  afterPhotos: Photos;
  afterCount: string;
  photosEach: boolean;
  ranking: "familiar" | "weighted";
  weights: Record<WeightKey, string>;
  texts: Record<TextKey, string>;
};

const photos = (count: number | undefined, ask: boolean | undefined): Photos => ((count ?? 0) > 0 ? "require" : ask ? "ask" : "off");

export function draftOf({ settings, policy }: Rules): Draft {
  const text = (value: number | undefined, otherwise: number) => String(value || otherwise);
  return {
    offerWindow: String(settings.offerWindowMinutes),
    backupWindow: text(policy.backupOfferWindowMinutes, 10),
    travelBuffer: String(settings.travelBufferMinutes),
    driveTime: policy.driveTime === true,
    reconfirmOn: (policy.reconfirmLeadMinutes ?? 0) > 0,
    reconfirmHours: String((policy.reconfirmLeadMinutes || 1440) / 60),
    reminderOn: policy.reminderEnabled !== false,
    reminderLead: text(policy.reminderLeadMinutes, 120),
    departureOn: (policy.departureLeadMinutes ?? 0) > 0,
    departureLead: text(policy.departureLeadMinutes, 30),
    flagOn: (policy.departureFlagMinutes ?? 0) > 0,
    flagLead: text(policy.departureFlagMinutes, 15),
    contactAfter: String(policy.contactAfterMinutes ?? 10),
    alertAfter: String(policy.alertAfterMinutes ?? 15),
    noShowAfter: String(policy.noShowAfterMinutes ?? 30),
    beforePhotos: photos(policy.beforePhotosRequired, policy.sendBeforePhotoLink),
    beforeCount: text(policy.beforePhotosRequired, 1),
    afterPhotos: photos(policy.afterPhotosRequired, policy.sendAfterPhotoLink),
    afterCount: text(policy.afterPhotosRequired, 1),
    photosEach: policy.photosPerCleaner === true,
    ranking: policy.ranking ?? "familiar",
    weights: { proximity: String(policy.weights?.proximity ?? 30), rating: String(policy.weights?.rating ?? 25), workload: String(policy.weights?.workload ?? 25), reliability: String(policy.weights?.reliability ?? 20) },
    texts: { reconfirm: policy.texts?.reconfirm ?? "", reminder: policy.texts?.reminder ?? "", departure: policy.texts?.departure ?? "", checkInNudge: policy.texts?.checkInNudge ?? "" },
  };
}

/** An empty or unfinished number is sent as one the server refuses in words, never quietly as zero. */
const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : -1);

export function rulesOf(draft: Draft): Sent {
  const { weights, texts } = draft;
  return {
    settings: { offerWindowMinutes: whole(draft.offerWindow), travelBufferMinutes: whole(draft.travelBuffer) },
    policy: {
      backupOfferWindowMinutes: whole(draft.backupWindow),
      reconfirmLeadMinutes: draft.reconfirmOn ? Math.round(Number(draft.reconfirmHours) * 60) || -1 : 0,
      reminderEnabled: draft.reminderOn,
      ...(draft.reminderOn ? { reminderLeadMinutes: whole(draft.reminderLead) } : {}),
      departureLeadMinutes: draft.departureOn ? whole(draft.departureLead) || -1 : 0,
      departureFlagMinutes: draft.flagOn ? whole(draft.flagLead) || -1 : 0,
      contactAfterMinutes: whole(draft.contactAfter),
      alertAfterMinutes: whole(draft.alertAfter),
      noShowAfterMinutes: whole(draft.noShowAfter),
      skipElapsed: true,
      beforePhotosRequired: draft.beforePhotos === "require" ? whole(draft.beforeCount) || -1 : 0,
      afterPhotosRequired: draft.afterPhotos === "require" ? whole(draft.afterCount) || -1 : 0,
      sendBeforePhotoLink: draft.beforePhotos !== "off",
      sendAfterPhotoLink: draft.afterPhotos !== "off",
      photosPerCleaner: draft.photosEach,
      ranking: draft.ranking,
      weights: { proximity: whole(weights.proximity), rating: whole(weights.rating), workload: whole(weights.workload), reliability: whole(weights.reliability) },
      driveTime: draft.driveTime,
      texts: { reconfirm: texts.reconfirm.trim(), reminder: texts.reminder.trim(), departure: texts.departure.trim(), checkInNudge: texts.checkInNudge.trim() },
    },
  };
}

export const sameRules = (a: Sent, b: Sent) => JSON.stringify(a) === JSON.stringify(b);
