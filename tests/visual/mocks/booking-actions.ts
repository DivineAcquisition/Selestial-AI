/** Stands in for the public booking page's server actions (src/app/b/actions.ts): nothing is started or signed here. */
const refused = async () => ({ ok: false as const, why: "This is a test picture." });
export const signBookingAgreement = refused;
export const startBooking = refused;
