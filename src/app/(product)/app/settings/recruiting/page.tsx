import { forward, type PageQuery } from "@/lib/app/forward";

/**
 * Recruiting's rules have one editor: Recruiter's Playbook, in the Recruiter workspace. Old links land there,
 * keeping their query, so a Gmail connection that began before the move still finishes (?mailbox=…).
 */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/agents/recruiter/hiring-setup", searchParams);
}
