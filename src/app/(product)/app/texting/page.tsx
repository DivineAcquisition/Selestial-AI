import type { Metadata } from "next";

import { IssueCards } from "@/components/app/issues/issue-cards";
import { TextingWorkspace } from "@/components/app/texting/workspace";
import { NeedHelp } from "@/components/app/help/need-help";
import { HelpSuggestion } from "@/components/app/help/suggestion";

export const metadata: Metadata = { title: "Set up business texting" };

export default function Page() {
  return (
    <>
      <IssueCards place="texting" className="mb-5" />
      <HelpSuggestion place="texting" className="mb-5" />
      <TextingWorkspace />
      <NeedHelp area="phone_texting" words="Registration stuck or a number not working?" className="mt-6" />
    </>
  );
}
