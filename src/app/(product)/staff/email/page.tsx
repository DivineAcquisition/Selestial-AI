import type { Metadata } from "next";

import { EmailAdminPage } from "@/components/staff/email-admin";

export const metadata: Metadata = { title: "Business email" };

export default function Page() {
  return <EmailAdminPage />;
}
