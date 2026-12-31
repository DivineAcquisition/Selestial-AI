import { forward, type PageQuery } from "@/lib/app/forward";

/** Roles are part of Recruiter's Playbook now (Recruiter's four tabs, November 23, 2026). Old links land there. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/agents/recruiter/hiring-setup#roles", searchParams);
}
