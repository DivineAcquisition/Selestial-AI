/**
 * How Care writes, in code. Every fact in a message comes from the record it was given; the tone is the
 * company's (Care's Playbook). Care says it is the company's assistant the first time it writes to a client about a
 * request, continues a text conversation already under way without greeting again, and never signs as a person
 * (lib/messaging/smsVoice.ts).
 */
import type { Doc } from "../../_generated/dataModel";
import { greetingName, knownFirstName } from "../greeting";
import { introduction, signedAs } from "../messaging/smsVoice";

export type Voice = {
  tone: "warm" | "direct" | "formal";
  /** The name messages are sent as: the company's configured sender, or its own name. */
  sender: string;
  /** The name the Owner gave the assistant, if they did. */
  assistant?: string | null;
  clientName: string;
  /** Nothing was sent to them about this yet, and no other conversation with them is under way. */
  first: boolean;
  /** Care or the client wrote in the last day. */
  active?: boolean;
  /** Absent in a Test run's examples, which are texts. */
  channel?: "sms" | "email";
};

/** How a message starts. Nothing, in a text conversation already under way. */
export function greet(voice: Voice): string {
  const hello = voice.tone === "formal" ? `Hello ${greetingName(voice.clientName)},` : voice.tone === "direct" && knownFirstName(voice.clientName) ? `${knownFirstName(voice.clientName)},` : `Hi ${greetingName(voice.clientName)},`;
  if (voice.first) return `${hello} ${introduction(voice.sender, voice.assistant)}`;
  if (voice.channel === "email") return hello;
  // A text shows no sender name, so one after a quiet spell says again which business it is from.
  return voice.active ? "" : `${hello} it's ${signedAs(voice.sender, voice.assistant)}.`;
}

export function thanks(voice: Voice): string {
  return voice.tone === "formal" ? "Thank you." : voice.tone === "direct" ? "" : "Thanks!";
}

export function compose(voice: Voice, ...lines: (string | null | undefined | false)[]): string {
  return [greet(voice), ...lines.filter((line): line is string => typeof line === "string" && line.trim().length > 0)].join(" ").replace(/\s+/g, " ").trim();
}

export function placeName(property: Pick<Doc<"properties">, "label" | "address"> | null): string {
  return property ? property.label?.trim() || property.address.line1 : "your home";
}

export function numbered(options: { label: string }[]): string {
  return options.map((option, index) => `${index + 1}) ${option.label}`).join(" ");
}

/** "Tue, Mar 2 at 10:00 AM or Wed, Mar 3 at 1:00 PM": two real times, said the way a person would. */
export function either(options: { label: string }[]): string {
  return options.map((option) => option.label).join(" or ");
}
