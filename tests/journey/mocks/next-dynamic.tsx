/** Stands in for "next/dynamic": the same part, loaded when it is first drawn. */
import { lazy, Suspense } from "react";

export default function dynamic(load: () => Promise<React.ComponentType | { default: React.ComponentType }>, options?: { loading?: () => React.ReactNode }) {
  const Part = lazy(async () => {
    const found = await load();
    return "default" in found ? found : { default: found };
  });
  return function Dynamic(props: object) {
    return (
      <Suspense fallback={options?.loading?.() ?? null}>
        <Part {...props} />
      </Suspense>
    );
  };
}
