/** US states, DC and territories by USPS code, so a typed "Texas" or "tx" is stored as "TX". */
const STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia",
  FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine",
  MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada",
  NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon",
  PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia",
  WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming", PR: "Puerto Rico", GU: "Guam", VI: "U.S. Virgin Islands", AS: "American Samoa", MP: "Northern Mariana Islands",
};

const BY_NAME = new Map(Object.entries(STATES).map(([code, name]) => [name.toLowerCase().replace(/[^a-z]/g, ""), code]));

/** The USPS code for a state typed as a code or a name; anything else is returned trimmed, unchanged. */
export function stateCode(value: string): string {
  const trimmed = value.trim();
  const upper = trimmed.toUpperCase().replace(/\./g, "");
  if (STATES[upper]) return upper;
  return BY_NAME.get(trimmed.toLowerCase().replace(/[^a-z]/g, "")) ?? trimmed;
}

/** A US ZIP typed with a space or no dash before the +4 ("78701 1234", "787011234") gets its dash. */
export function zipSpelling(value: string): string {
  const compact = value.trim().toUpperCase();
  const plus = /^(\d{5})[\s-]?(\d{4})$/.exec(compact);
  return plus ? `${plus[1]}-${plus[2]}` : compact.replace(/\s+/g, " ");
}

/** The state's name for its code, or null when it isn't one. */
export const stateName = (code: string): string | null => STATES[code.trim().toUpperCase()] ?? null;
export const STATE_CODES: readonly string[] = Object.keys(STATES);
