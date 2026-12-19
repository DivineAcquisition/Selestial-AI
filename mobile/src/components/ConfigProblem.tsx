import { Screen, Notice, T } from "./ui";

/** A build pointed at the wrong or a missing backend stops here, before anyone signs in. */
export function ConfigProblem({ problems }: { problems: string[] }) {
  return (
    <Screen>
      <T variant="display" accessibilityRole="header">
        This build can&apos;t start
      </T>
      <T muted>Its settings don&apos;t describe one development backend. Fix the values in mobile/.env.local and restart Expo.</T>
      {problems.map((problem) => (
        <Notice key={problem} tone="danger" title={problem} />
      ))}
    </Screen>
  );
}
