/**
 * Care's Playbook defaults, apart from the rest of its settings so a screen can read them without loading Care's
 * schema (which reaches the server's event handling). lib/clientCare/settings.ts re-exports them.
 */
export const CARE_DEFAULTS = { respondWithinMinutes: 30, updateEveryHours: 24, tone: "warm" as const };
