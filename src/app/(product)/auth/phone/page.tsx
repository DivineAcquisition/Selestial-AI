import type { Metadata } from "next";

import { AuthPage } from "@/components/auth/page";
import { PhoneScreen } from "@/components/auth/phone";

export const metadata: Metadata = { title: "Confirm your phone" };

export default function Page() {
  return (
    <AuthPage>
      <PhoneScreen />
    </AuthPage>
  );
}
