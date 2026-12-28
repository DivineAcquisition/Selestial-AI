/** The Owner sees the same wording in setup and on the phone they control. */
export function connectionTestText(company: string) {
  const name = company.trim().replace(/\s+/g, " ") || "Your company";
  return `${name} · Quo connection test. Reply to this message to verify that your team can receive replies in Selestial. No customers were texted.`;
}
