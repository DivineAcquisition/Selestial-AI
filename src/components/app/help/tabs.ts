/**
 * Help & Support's tabs, in a plain module: the server page reads `?tab=` with `asTab`, and the client workspace
 * uses the same list. It must not be marked "use client" — a server component can't call a client module's function.
 */
export type HelpTab = "answers" | "report" | "guides" | "requests" | "updates" | "health";
export const HELP_TABS: readonly HelpTab[] = ["answers", "report", "guides", "requests", "updates", "health"];

/** The tab named in the address, or Answers when it names none we know. */
export function asTab(value: string | undefined): HelpTab {
  return (HELP_TABS as readonly string[]).includes(value ?? "") ? (value as HelpTab) : "answers";
}
