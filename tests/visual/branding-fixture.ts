/** Settings › Email branding, with made-up records in the shape convex/emailBranding.ts answers (`get`, `logo`). */
const brand = { logoUrl: null, accent: "#0B5D3B", address: "1420 Harbor Ave, Chicago, IL 60601", email: "office@harborclean.example", privacyUrl: null };
const LINK = "https://example.com/sample";
/** Drawn by ./email-branding.mjs: a made-up company has no file of its own. */
const LOGO = "/made-up-logo.png";

const view = {
  canEdit: true,
  revision: 0,
  saved: null as Record<string, unknown> | null,
  savedAt: null,
  savedBy: null,
  brands: { customer: { ...brand, name: "Harbor Clean Co." }, people: { ...brand, name: "Harbor Clean Co." } },
  from: { customer: '"Harbor Clean Co. · Team" <harbor-clean-team-k7m2@mail.selestial.test>', people: '"Harbor Clean Co. · Hiring Team" <harbor-clean-hiring-p4x9@mail.selestial.test>' },
  signature: "Maria Lopez\nHarbor Clean Co.",
  test: { ok: true },
  samples: [
    { id: "booking", label: "Booking confirmation", to: "customer", subject: "Your booking with Harbor Clean Co. is confirmed", text: `Hi Jordan,\n\nYour cleaning is confirmed for Tuesday, March 2 at 9:00 AM. The total is $160.00.\n\n${LINK}/booking\n\nReply to this email if you need to change anything.`, reason: "You're getting this because you booked with Harbor Clean Co..", action: "Manage booking", attribution: "powered", unsubscribeUrl: null },
    { id: "application", label: "To an applicant", to: "people", subject: "Next step for the House Cleaner role at Harbor Clean Co.", text: `Hi Sam,\n\nThanks for applying to Harbor Clean Co. The next step is a few short questions, about 10 minutes:\n${LINK}/apply\n\nReply to this email if you have a question.`, reason: "You're getting this because you applied to Harbor Clean Co..", action: null, attribution: "via", unsubscribeUrl: null },
  ],
};

/** `shows`: set (a saved banner with an uploaded logo), off (business email isn't on), or nothing chosen yet. */
export function brandingAnswers(shows: string | null, role: string): Record<string, unknown> {
  const canEdit = role === "owner";
  const saved = { logoSource: "custom", logo: "storage_logo", accent: "#1F3A93", button: "#7A1F5C", header: "dark", layout: "banner", logoAlign: "center" };
  return {
    "emailBranding:logo": { url: `${window.location.origin}${LOGO}`, gate: "ready", words: null },
    "emailBranding:get": { ...view, canEdit, ...(shows === "set" ? { revision: 3, saved } : {}), ...(shows === "off" ? { test: { ok: false, off: true, words: "Selestial business email isn't turned on for this company." }, signature: null } : {}) },
  };
}
