import type { Metadata } from "next";

import { ConnectAssistant } from "@/components/auth/connect-assistant";
import { AuthPage } from "@/components/auth/page";

/** The approval form is posted to the sign-in service, which refuses it without knowing which site it came from. */
export const metadata: Metadata = { title: "Connect an assistant", referrer: "strict-origin-when-cross-origin" };

export default function Page() {
  return (
    <AuthPage>
      <ConnectAssistant />
    </AuthPage>
  );
}
