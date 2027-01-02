/**
 * The words Retention sends a customer, in one place, so the Playbook can preview exactly what the
 * server sends. Pure: no database, safe to import in the browser.
 */
import { greetingName } from "../greeting";

export const firstName = greetingName;

/** After a later visit. It says which service, so someone with several knows what is asked about. */
export function laterFeedbackMessage(input: { customerName: string; companyName: string; service: string }): string {
  return `Hi ${firstName(input.customerName)}, how did your recent ${input.service.toLowerCase()} with ${input.companyName} go? It takes a minute, and if anything was not right you can tell us there: {link}`;
}

/** The one feedback request after a first service. `{link}` is the customer's private feedback page. */
export function firstFeedbackMessage(input: { customerName: string; companyName: string }): string {
  return `Hi ${firstName(input.customerName)}, thank you for choosing ${input.companyName}. How did your first service go? It takes a minute, and if anything was not right you can tell us there: {link}`;
}
