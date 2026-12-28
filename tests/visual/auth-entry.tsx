/**
 * The sign-in screens for tests/visual/auth.mjs. `?screen=` picks the screen; `window.__auth` is what the stand-in
 * sign-in service answers (./mocks/clerk-auth.tsx). Made-up people only.
 */
import { createRoot } from "react-dom/client";

import { Onboarding } from "@/components/app/gate";
import { FoundingPartnerInviteScreen } from "@/components/auth/founding-partner-invite";
import { ConnectAssistant } from "@/components/auth/connect-assistant";
import { ContinueScreen, SsoCallbackScreen } from "@/components/auth/google";
import { InviteScreen } from "@/components/auth/invite";
import { LoginScreen } from "@/components/auth/login";
import { CallbackScreen, ErrorScreen } from "@/components/auth/misc";
import { PhoneScreen } from "@/components/auth/phone";
import { ForgotScreen, PasswordUpdatedScreen, ResetScreen } from "@/components/auth/recovery";
import { CheckEmailScreen, SignupScreen, VerifyScreen } from "@/components/auth/signup";
import type { PasswordPolicy } from "@/lib/auth/password";

import { refused } from "./mocks/clerk-auth";

type W = Window & { __auth?: unknown; __answers?: Record<string, unknown>; __afterCall?: Record<string, () => unknown> };
const w = window as W;
const screen = new URLSearchParams(window.location.search).get("screen") ?? "login";
const email = "rae@harborclean.example";
const policy: PasswordPolicy = { minLength: 10, maxLength: 0, requireUppercase: false, requireLowercase: false, requireNumbers: true, requireSpecialChar: false, refusesBreached: true };
const never = () => new Promise<never>(() => undefined);

const waiting = { id: "su_1", status: "missing_requirements", emailAddress: email };
/** A sign-up whose email is confirmed and whose phone is not, answering the way the sign-in service does. 000000 is the wrong code. */
const phoneLeft = { ...waiting, hasPassword: !screen.startsWith("phone-google"), requiredFields: ["email_address", "phone_number"], missingFields: ["phone_number"], unverifiedFields: [] as string[] };
const phoneSignUp: Record<string, unknown> = {
  ...phoneLeft,
  ...(screen === "phone-reloaded" ? { phoneNumber: "+15125550123", missingFields: [], unverifiedFields: ["phone_number"] } : {}),
  update: async ({ phoneNumber }: { phoneNumber: string }) => {
    if (screen === "phone-taken") return refused("form_identifier_exists", "no")();
    Object.assign(phoneSignUp, { phoneNumber, missingFields: [], unverifiedFields: ["phone_number"] });
    return { error: null };
  },
  verifications: {
    sendPhoneCode: async () => ({ error: null }),
    verifyPhoneCode: async (given: { code: string }) => {
      if (given.code === "000000") return refused("form_code_incorrect", "no")();
      // As the service does it: the sign-up object the screen holds is the one that becomes complete.
      Object.assign((window as W & { __signUp?: object }).__signUp ?? {}, { status: "complete" });
      return { error: null };
    },
  },
  finalize: async () => {
    document.title = "finalized";
    return never();
  },
};
const code = { id: "si_1", status: "needs_first_factor", identifier: email };
w.__auth = {
  signedIn: ["verified", "callback", "reset-done", "invite-signed-in", "invite-wrong", "company", "company-invited"].includes(screen) || screen.startsWith("assistant"),
  signIn:
    screen === "login-error"
      ? { password: refused("form_password_incorrect", "no") }
      : screen === "login-checking"
        ? { password: never }
        : screen === "login-second"
          ? { status: "needs_second_factor", supportedSecondFactors: [{ strategy: "email_code" }] }
          : screen === "reset-code" || screen === "reset-password"
            ? code
            : {},
  signUp: screen.startsWith("phone") ? phoneSignUp : screen.startsWith("check-email")
    ? screen === "check-email-lost"
      ? { status: "abandoned" }
      : { ...waiting, verifications: { sendEmailCode: async () => ({ error: null }), verifyEmailCode: refused("form_code_incorrect", "no") } }
    : screen === "google-continue"
      ? { ...waiting, missingFields: ["legal_accepted", "first_name", "last_name"] }
      : screen === "signup-exists"
        ? { password: refused("form_identifier_exists", "no") }
        : {},
};
if (screen.startsWith("reset-") && screen !== "reset-start") window.sessionStorage.setItem("selestial.reset", JSON.stringify({ email, at: 0 }));
if (screen === "reset-done") window.sessionStorage.setItem("selestial.reset.done", JSON.stringify({ othersSignedOut: true }));

const pending = { state: "pending", companyName: "Harbor Clean Co.", role: "office", emailHint: "j•••@harborclean.example", expiresAt: Date.UTC(2027, 0, 8) };
const assistant = { name: "Claude", where: "on the web, desktop and phone" };
const mayDo = [{ scope: "objectives:read", words: "See your objectives", writes: false }, { scope: "objectives:draft", words: "Save a draft objective", writes: true }];
w.__answers = {
  "mcpAccess:connectChoices":
    screen === "assistant-unknown"
      ? { assistant: null, choices: [], companies: [] }
      : { assistant, choices: mayDo, companies: [{ companyId: "company_1", name: "Harbor Clean Co.", why: null }, ...(screen === "assistant-two" ? [{ companyId: "company_2", name: "Northside", why: "Only the Owner can connect an assistant here." }] : [])] },
  "invitations:preview": screen === "invite-ended" ? { state: "expired", companyName: "Harbor Clean Co." } : pending,
  "foundingPartners:preview": { state: "invited", firstName: "Rae", companyName: "Harbor Clean Co.", months: 6, monthlyCredits: 2000, emailHint: "r•••@harborclean.example" },
  "members:invitations": screen === "company-invited" ? [{ companyId: "company_1", companyName: "Bright Homes Cleaning", role: "manager" }] : [],
};
w.__afterCall = { "invitations:accept": () => ({ status: "wrong_account", emailHint: "j•••@harborclean.example" }) };

const SCREENS: Record<string, () => React.ReactNode> = {
  login: () => <LoginScreen google />,
  signup: () => <SignupScreen policy={policy} google phone />,
  "check-email": () => <CheckEmailScreen />,
  phone: () => <PhoneScreen />,
  verified: () => <VerifyScreen />,
  "link-expired": () => <VerifyScreen />,
  "google-return": () => <SsoCallbackScreen />,
  "google-continue": () => <ContinueScreen />,
  forgot: () => <ForgotScreen />,
  reset: () => <ResetScreen policy={policy} />,
  "reset-done": () => <PasswordUpdatedScreen />,
  callback: () => <CallbackScreen />,
  error: () => <ErrorScreen />,
  invite: () => <InviteScreen token="abc" />,
  "partner-invite": () => <FoundingPartnerInviteScreen token="abc" />,
  assistant: () => <ConnectAssistant />,
  company: () => <Onboarding />,
};
// "login-error" is the sign-in page in a certain state: the longest name that starts it draws it.
const name = Object.keys(SCREENS).filter((key) => screen === key || screen.startsWith(`${key}-`)).sort((a, b) => b.length - a.length)[0];
const Screen = SCREENS[name];
createRoot(document.getElementById("root")!).render(<Screen />);
