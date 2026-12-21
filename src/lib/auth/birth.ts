/**
 * The date of birth asked on sign-up. Kept as an ISO date ("YYYY-MM-DD") on the new account's sign-up record, which the
 * sign-in service copies to the user. Account holders must be adults: Selestial is for people running a business.
 */
export const MIN_AGE = 18;

/** Age in whole years on `today`, or null when the text isn't a real calendar date. */
export function ageOn(value: string, today: Date = new Date()): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const born = new Date(Date.UTC(year, month - 1, day));
  if (born.getUTCFullYear() !== year || born.getUTCMonth() !== month - 1 || born.getUTCDate() !== day) return null;
  let age = today.getUTCFullYear() - year;
  if (today.getUTCMonth() < month - 1 || (today.getUTCMonth() === month - 1 && today.getUTCDate() < day)) age -= 1;
  return age;
}

/** What is wrong with the date of birth, in words for the form, or null when it can be sent. */
export function birthDateProblem(value: string, today: Date = new Date()): string | null {
  if (value.trim() === "") return "Enter your date of birth.";
  const age = ageOn(value, today);
  if (age === null || age < 0 || age > 120) return "Enter a real date of birth.";
  if (age < MIN_AGE) return `You need to be ${MIN_AGE} or older to create an account.`;
  return null;
}

/** Today as the date input's latest allowed value. */
export function todayIso(today: Date = new Date()): string {
  return today.toISOString().slice(0, 10);
}
