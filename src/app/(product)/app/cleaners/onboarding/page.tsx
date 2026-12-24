import type { Metadata } from "next";

import { OnboardingHome } from "@/components/app/cleaners/onboarding-home";

export const metadata: Metadata = { title: "Onboarding · Cleaners" };

export default function Page() {
  return <OnboardingHome />;
}
