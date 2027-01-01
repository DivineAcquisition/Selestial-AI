import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const data: Record<string, unknown> = {};
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/settings/email-branding", useRouter: () => ({ push: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { EmailBranding } = await import("./email-branding");
const html = (role: "owner" | "manager" | "office") =>
  renderToStaticMarkup(
    <CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role }}>
      <EmailBranding />
    </CompanyProvider>,
  );

const view = {
  canEdit: true,
  revision: 0,
  saved: null,
  savedAt: null,
  savedBy: null,
  brands: { customer: { name: "Alpha Cleaning", accent: "#0B5D3B", address: "1 Market St" }, people: { name: "Alpha Cleaning", accent: "#0B5D3B", address: "1 Market St" } },
  from: { customer: '"Alpha Cleaning · Team" <alpha@mail.selestial.test>', people: null },
  signature: null,
  test: { ok: true },
  samples: [{ id: "booking", label: "Booking confirmation", to: "customer", subject: "Your booking", text: "Hi Jordan,\n\nhttps://example.com/b", reason: "You're getting this because you booked with Alpha Cleaning.", action: "Manage booking", attribution: "powered", unsubscribeUrl: null }],
};

describe("Settings › Email branding", () => {
  it("shows the Owner every choice, the real sender, a preview and the test", () => {
    data["emailBranding:get"] = view;
    const page = html("owner");
    for (const words of ["Company logo", "Another logo", "Name only", "Accent color", "Button color", "Classic", "Banner", "Letter", "Back to the standard look", "Send a test to myself", "Alpha Cleaning · Team", "Save changes"]) expect(page, words).toContain(words);
    expect(page).toContain('href="/app/settings/messaging#email"');
    expect(page).toContain("Manage booking");
    // The email is drawn in a frame that runs nothing.
    expect(page).toMatch(/<iframe[^>]*sandbox="allow-same-origin"/);
  });

  it("lets a Manager look and change nothing, and doesn't load it for anyone else", () => {
    data["emailBranding:get"] = { ...view, canEdit: false };
    const page = html("manager");
    expect(page).toContain("<fieldset disabled");
    for (const words of ["Save changes", "Send a test to myself", "Back to the standard look"]) expect(page, words).not.toContain(words);
    expect(html("office")).toContain("The Owner sets how your company&#x27;s email looks.");
  });

  it("offers Business email instead of a test while it is off", () => {
    data["emailBranding:get"] = { ...view, test: { ok: false, off: true, words: "Off." } };
    const page = html("owner");
    expect(page).toContain("Set up business email to send yourself a test.");
    expect(page).not.toContain("Send a test to myself");
  });
});
