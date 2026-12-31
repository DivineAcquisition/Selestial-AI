import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const state: { signUp: Record<string, unknown>; signIn: Record<string, unknown>; signedIn: boolean; search: string } = { signUp: {}, signIn: {}, signedIn: false, search: "" };

vi.mock("@clerk/nextjs", () => ({
  useSignIn: () => ({ signIn: { status: "needs_identifier", ...state.signIn }, fetchStatus: "idle" }),
  useSignUp: () => ({ signUp: { missingFields: [], ...state.signUp } }),
  useAuth: () => ({ isLoaded: true, isSignedIn: state.signedIn }),
  useClerk: () => ({ session: null }),
  HandleSSOCallback: () => null,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams(state.search), usePathname: () => "/login" }));

const { companySignInEnabled } = await import("@/lib/auth/social");
const { LoginScreen } = await import("./login");
const { SignupScreen } = await import("./signup");
const { ContinueScreen, googleRequest, SsoCallbackScreen } = await import("./google");

const reset = () => Object.assign(state, { signUp: {}, signIn: {}, signedIn: false, search: "" });

describe("signing in and creating an account with Google", () => {
  it("offers Google on the sign-in page only when it is turned on", () => {
    reset();
    expect(renderToStaticMarkup(<LoginScreen google />)).toContain("Continue with Google");
    expect(renderToStaticMarkup(<LoginScreen />)).not.toContain("Continue with Google");
  });

  it("asks for the date of birth and the agreement before Google is opened from the sign-up page", () => {
    reset();
    // The first question only offers the choice: that button is not the one that goes to Google (tests/visual/auth.mjs
    // presses it and finds the real one held until both are answered).
    const page = renderToStaticMarkup(<SignupScreen policy={null} google />);
    expect(page).toContain("Continue with Google");
    expect(page).toContain('data-testid="google-choice"');
    expect(page).not.toContain('data-testid="google"');
    expect(renderToStaticMarkup(<SignupScreen policy={null} />)).not.toContain("Continue with Google");
  });

  it("sends the checked destination both ways, and the agreement only when creating an account", () => {
    expect(googleRequest("signin", "/invite/abc.def")).toEqual({ strategy: "oauth_google", redirectUrl: "/auth/callback?next=%2Finvite%2Fabc.def", redirectCallbackUrl: "/auth/sso-callback?next=%2Finvite%2Fabc.def" });
    expect(googleRequest("signup", null)).toEqual({ strategy: "oauth_google", redirectUrl: "/auth/callback", redirectCallbackUrl: "/auth/sso-callback", legalAccepted: true });
    expect(googleRequest("signup", null, "1985-04-02")).toMatchObject({ legalAccepted: true, unsafeMetadata: { dateOfBirth: "1985-04-02" } });
    expect(googleRequest("signin", null, "1985-04-02")).not.toHaveProperty("unsafeMetadata");
    expect(googleRequest("signin", "https://evil.example")).toMatchObject({ redirectUrl: "/auth/callback", redirectCallbackUrl: "/auth/sso-callback" });
  });

  it("finishes a first Google sign-in by asking for the agreement, and a name only when Google gave none", () => {
    reset();
    state.signUp = { id: "su_1", status: "missing_requirements", missingFields: ["legal_accepted"], emailAddress: "maria@example.test", firstName: "Maria", lastName: "Lopez" };
    const page = renderToStaticMarkup(<ContinueScreen />);
    expect(page).toContain("One last step");
    expect(page).toContain("maria@example.test");
    expect(page).toContain("Terms of Service");
    expect(page).not.toContain("Full name");
    state.signUp = { ...state.signUp, missingFields: ["legal_accepted", "first_name", "last_name"], firstName: null, lastName: null };
    expect(renderToStaticMarkup(<ContinueScreen />)).toContain("Full name");
  });

  it("says a last name is needed when Google shared only one name, and waits for it", () => {
    reset();
    state.signUp = { id: "su_1", status: "missing_requirements", requiredFields: ["phone_number"], missingFields: ["last_name", "phone_number"], emailAddress: "maria@example.test", firstName: "Maria", lastName: null };
    const page = renderToStaticMarkup(<ContinueScreen />);
    expect(page).toContain('value="Maria"');
    expect(page).toContain("Add your last name too.");
    expect(page).toMatch(/<button type="submit" disabled/);
  });

  it("creates nothing when the service asks for something this page can't", () => {
    reset();
    state.signUp = { id: "su_1", status: "missing_requirements", missingFields: ["legal_accepted", "username"], emailAddress: "maria@example.test" };
    expect(renderToStaticMarkup(<ContinueScreen />)).toContain("Sign-up isn’t available right now");
    state.signUp = { status: "complete", missingFields: [] };
    expect(renderToStaticMarkup(<ContinueScreen />)).toContain("There is nothing to finish here");
  });

  it("asks for the agreement first when a phone number is needed too, and leaves the number to its own screen", () => {
    reset();
    state.signUp = { id: "su_1", status: "missing_requirements", requiredFields: ["phone_number"], missingFields: ["legal_accepted", "phone_number"], emailAddress: "maria@example.test" };
    const page = renderToStaticMarkup(<ContinueScreen />);
    expect(page).toContain("Terms of Service");
    expect(page).toContain("Continue");
    expect(page).not.toContain("Create account</button>");
  });

  it("shows Google's return while the session is confirmed", () => {
    reset();
    expect(renderToStaticMarkup(<SsoCallbackScreen />)).toContain("Finishing with Google");
  });
});

describe("a company's own sign-in", () => {
  it("is offered on the sign-in page only once some company has one", () => {
    reset();
    expect(renderToStaticMarkup(<LoginScreen sso />)).toContain("Use single sign-on");
    expect(renderToStaticMarkup(<LoginScreen google />)).not.toContain("Use single sign-on");
    expect(companySignInEnabled({ enterprise_sso: { enabled: true } })).toBe(true);
    for (const settings of [null, {}, { enterprise_sso: { enabled: false } }]) expect(companySignInEnabled(settings)).toBe(false);
  });

  it("comes back to its own words, and says so when it didn't finish", () => {
    reset();
    state.search = "via=sso";
    expect(renderToStaticMarkup(<SsoCallbackScreen />)).toContain("Finishing with your company");
    state.search = "reason=sso";
    expect(renderToStaticMarkup(<LoginScreen sso />)).toContain("company’s sign-in didn’t finish");
  });
});
