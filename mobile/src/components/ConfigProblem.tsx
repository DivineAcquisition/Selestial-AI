import { Notice, PageHeader, Screen } from "./ui";

/** A build pointed at the wrong or a missing backend stops here, before anyone signs in. */
export function ConfigProblem({ problems }: { problems: string[] }) {
  return (
    <Screen>
      <PageHeader title="This build can't start" lead="Its settings don't describe one development backend. Fix the values in mobile/.env.local and restart Expo." />
      {problems.map((problem) => (
        <Notice key={problem} tone="danger" title={problem} />
      ))}
    </Screen>
  );
}
