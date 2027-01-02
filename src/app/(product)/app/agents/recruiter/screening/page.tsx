import { forward, type PageQuery } from "@/lib/app/forward";

/** Screening decisions are a view of Applicants now (Recruiter's four tabs, November 23, 2026). Old links land there. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/agents/recruiter/applicants?view=decisions", searchParams);
}
