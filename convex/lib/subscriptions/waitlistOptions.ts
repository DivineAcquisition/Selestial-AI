/**
 * The waitlist's answer lists, with no imports, so the public form can use them without pulling in the billing catalog
 * (which holds Expand's internal price). schema.ts validates with them; waitlist.ts words them.
 */
export const WAITLIST_PLANS = ["expand", "enterprise"] as const;
export type WaitlistPlan = (typeof WAITLIST_PLANS)[number];

/** Why someone joined (the Owner's brief, section 09). */
export const WAITLIST_REASONS = ["new_locations", "commercial_accounts", "service_quality", "larger_workforce", "multiple_businesses", "advanced_automation", "other"] as const;
export type WaitlistReason = (typeof WAITLIST_REASONS)[number];

export const TEAM_SIZES = ["1_4", "5_14", "15_29", "30_74", "75_plus"] as const;
export const LOCATION_COUNTS = ["1", "2_3", "4_10", "11_plus"] as const;
export const REVENUE_BANDS = ["under_25k", "25k_100k", "100k_250k", "250k_1m", "over_1m"] as const;
/** "selestial": a signed-in customer, who already runs on Selestial. */
export const PLATFORMS = ["none", "selestial", "jobber", "housecall_pro", "zenmaid", "launch27", "bookingkoala", "gohighlevel", "spreadsheets", "other"] as const;

/** Staff's reading of an entry, kept apart from the invitation and the conversion. */
export const QUALIFICATION_STATES = ["new", "contacted", "qualified", "not_a_fit"] as const;
export const INVITATION_STATES = ["none", "invited", "accepted", "withdrawn"] as const;
