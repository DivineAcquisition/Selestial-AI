/**
 * The mobile number asked on sign-up. The sign-in service keeps it on the account and texts the code that confirms it;
 * the account isn't made until it is confirmed. Whether it is asked at all is the service's own setting (Phone number:
 * required and verified at sign-up), so the screens follow what the service says is still missing.
 */
type SignUpState = { requiredFields?: readonly string[]; missingFields?: readonly string[]; unverifiedFields?: readonly string[] };

/** The number in the form the service takes (+15125550123), or null when it can't be one. US numbers need no country code. */
export function phoneToSend(typed: string): string | null {
  const text = typed.trim();
  // A letter means an extension or a mistake: a code can't be texted to an extension.
  if (/[^\d\s().+-]/.test(text)) return null;
  const digits = text.replace(/\D/g, "");
  if (text.startsWith("+") && !digits.startsWith("1")) return /^[2-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(national) ? `+1${national}` : null;
}

/** "+15125550123" as people write it. Other countries' numbers are left as they are. */
export function phoneToShow(phone: string): string {
  const match = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone);
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : phone;
}

/** Whether this sign-up has to have a phone number. */
export function asksPhone(signUp: SignUpState | null | undefined): boolean {
  return (signUp?.requiredFields ?? []).includes("phone_number");
}

/** True when a confirmed phone number is the only thing between this sign-up and an account. */
export function onlyPhoneLeft(signUp: SignUpState | null | undefined): boolean {
  const left = [...(signUp?.missingFields ?? []), ...(signUp?.unverifiedFields ?? [])].filter((field) => field !== "protect_check");
  return left.length > 0 && left.every((field) => field === "phone_number");
}

/** The part of the service's public settings that says what sign-up asks for. */
export type AttributeSettings = { attributes?: Record<string, { enabled?: unknown; required?: unknown } | undefined> } | null | undefined;

/** Whether new accounts need a phone number, for drawing how many questions there are. */
export function phoneRequired(settings: AttributeSettings): boolean {
  const phone = settings?.attributes?.phone_number;
  return phone?.enabled === true && phone.required === true;
}
