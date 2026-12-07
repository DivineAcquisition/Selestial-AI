import type { Metadata } from "next";

import { PartnersLanding } from "@/components/partners/landing";
import { AUTH, withNext } from "@/lib/auth/routes";
import { hostMap, hrefFor } from "@/lib/hosts";
import { partnerHref } from "@/lib/partners/content";

const TITLE = "Selestial Partners · Earn cash referring cleaning companies";
const DESCRIPTION = "Help cleaning companies discover Selestial and earn a cash commission when they become paying customers. Free to join; no Selestial subscription needed.";

export function generateMetadata(): Metadata {
  const url = partnerHref("/");
  return { title: { absolute: TITLE }, description: DESCRIPTION, alternates: { canonical: url }, openGraph: { type: "website", siteName: "Selestial", title: TITLE, description: DESCRIPTION, url } };
}

export const revalidate = 300;

export default function PartnersPage() {
  const map = hostMap(process.env);
  return (
    <PartnersLanding
      joinHref={partnerHref("/join")}
      signInHref={hrefFor(withNext(AUTH.login, "/partners/dashboard"), map)}
      termsHref={partnerHref("/terms")}
      privacyHref={partnerHref("/privacy")}
      helpHref={partnerHref("/help")}
    />
  );
}
