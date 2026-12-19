import { redact } from "./telemetry";
import { portalToken } from "./portalLink";

jest.mock("./env", () => ({ CONFIG: { appEnv: "development" } }));

const TOKEN = "abcDEF0123456789_-.ghiJKLmnop";

describe("portal links", () => {
  it("finds the token in every link a cleaner may have", () => {
    expect(portalToken(`https://sandbox.selestial.io/c/portal/${TOKEN}`)).toBe(TOKEN);
    expect(portalToken(`https://sandbox.selestial.io/c/portal/${TOKEN}/onboarding`)).toBe(TOKEN);
    expect(portalToken(`https://sandbox.selestial.io/work/connect#t=${TOKEN}`)).toBe(TOKEN);
    expect(portalToken(`selestial-dev://connect?t=${TOKEN}`)).toBe(TOKEN);
    expect(portalToken(` ${TOKEN} `)).toBe(TOKEN);
  });

  it("refuses anything that isn't a token", () => {
    expect(portalToken("hello")).toBeNull();
    expect(portalToken("https://example.com/c/portal/short")).toBeNull();
    expect(portalToken("<script>alert(1)</script>")).toBeNull();
    expect(portalToken(null)).toBeNull();
  });

  it("never lets a token, push address, session token, email or phone into a log line", () => {
    const line = redact(`open https://sandbox.selestial.io/c/portal/${TOKEN} #t=${TOKEN} ExponentPushToken[abcdefghij0123] eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLXZhbHVl avery@example.com +1 212 555 0142`);
    expect(line).not.toContain(TOKEN);
    expect(line).not.toContain("abcdefghij0123");
    expect(line).not.toContain("eyJhbGci");
    expect(line).not.toContain("avery@example.com");
    expect(line).not.toContain("555 0142");
  });
});
