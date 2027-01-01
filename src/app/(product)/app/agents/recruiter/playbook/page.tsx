import { forward, type PageQuery } from "@/lib/app/forward";

/** The Playbook is Recruiter's Playbook now (Recruiter's four tabs, November 23, 2026). Old links land there. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/agents/recruiter/hiring-setup", searchParams);
}
