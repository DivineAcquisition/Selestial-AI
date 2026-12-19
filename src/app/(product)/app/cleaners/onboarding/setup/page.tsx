import type { Metadata } from "next";

import { OnboardingHome } from "@/components/app/cleaners/onboarding-home";

export const metadata: Metadata = { title: "Onboarding setup · Cleaners" };

/** The earlier address of the setup editor: it opens Onboarding on Setup, with any ?step= it carried. */
export default function Page() {
  return <OnboardingHome initial="setup" />;
}
