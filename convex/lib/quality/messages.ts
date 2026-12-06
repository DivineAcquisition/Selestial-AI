/**
 * The words Quality sends a cleaner, in one place, so the Playbook can preview exactly what the server
 * sends. Pure: no database, safe to import in the browser.
 */
import type { RequestPurpose } from "./schema";

export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/** The request for a cleaner's account, or for missing photos and answers. `{link}` is their private page. */
export function cleanerRequestMessage(input: { cleanerName: string; companyName: string; where: string; when: string; due: string; purpose: RequestPurpose; count: number }): string {
  const { cleanerName, companyName, where, when, due, purpose, count } = input;
  if (purpose === "statement" || purpose === "supplement") return `Hi ${firstName(cleanerName)}, ${companyName} is reviewing the visit in ${where} on ${when} and would like your account of it. Nothing has been decided. Please answer by ${due}: {link}`;
  return `Hi ${firstName(cleanerName)}, ${companyName} needs ${count === 1 ? "one more thing" : `${count} more things`} from the visit in ${where} on ${when}. It takes a minute: {link}`;
}

/** The one reminder, when Quality may send it. */
export function cleanerReminderMessage(input: { cleanerName: string; companyName: string; when: string }): string {
  return `Hi ${firstName(input.cleanerName)}, a reminder from ${input.companyName} about the visit on ${input.when}: {link}`;
}
