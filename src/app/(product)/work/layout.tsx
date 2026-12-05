import { WorkGate } from "@/components/cleaner/my-work";

/** My Work needs the sign-in and the backend; without them (a build, a misconfigured deploy) it says so and reads nothing. */
export default function WorkLayout({ children }: { children: React.ReactNode }) {
  return <WorkGate>{children}</WorkGate>;
}
