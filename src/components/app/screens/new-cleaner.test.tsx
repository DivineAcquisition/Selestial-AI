/**
 * Platform review P2-046: Operations' "Add a cleaner" form added the worker with `cleaners.create`, which skips the
 * company's onboarding checklist and the duplicate check, so a new cleaner could be offered work with no agreement.
 * The form adds them the documented way, `workforce.add` (lib/cleaners/enroll.ts applies the checklist).
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const wired: string[] = [];
vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => {
    wired.push(getFunctionName(ref));
    return async () => undefined;
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/operations", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams("") }));

const { NewCleanerForm } = await import("./forms");

describe("Operations › Add a cleaner", () => {
  it("adds the worker through workforce.add, which applies the onboarding checklist, never cleaners.create", () => {
    wired.length = 0;
    const page = renderToStaticMarkup(
      <CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role: "owner" }}>
        <NewCleanerForm onDone={() => undefined} />
      </CompanyProvider>,
    );
    expect(page).toContain("Name");
    expect(wired).toContain("workforce:add");
    expect(wired).not.toContain("cleaners:create");
  });
});
