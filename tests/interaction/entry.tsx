/**
 * The interaction harness's page: real screens and dialogs, mounted in a real browser over fixtures, with
 * "convex/react" and "next/*" replaced by the stand-ins in ./mocks (see run.mjs). `?screen=` picks one.
 */
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { CompanyProvider } from "@/components/app/company";
import { Modal } from "@/components/app/modal";
import { useReasonPrompt } from "@/components/app/reason-prompt";
import { PlaybookScreen as DispatchPlaybookScreen } from "@/components/app/screens/dispatch/playbook";
import { RetentionPlaybookScreen } from "@/components/app/screens/retention/playbook";
import { SalesPlaybookScreen } from "@/components/app/screens/sales-agent/playbook";
import { Button } from "@/components/ui/button";

/** A button that asks for a reason the way the real screens do, and shows what came back. */
function ReasonDemo() {
  const { ask, element } = useReasonPrompt();
  const [result, setResult] = useState("Nothing yet");
  return (
    <div className="grid gap-3">
      <Button
        onClick={async () => {
          const reason = await ask({ title: "Why is this visit skipped?", description: "The cleaner and the customer keep the rest of the plan.", hint: "Kept with the visit.", confirmLabel: "Skip the visit" });
          setResult(reason === null ? "Went back" : `Reason: ${reason}`);
        }}
      >
        Skip a visit
      </Button>
      <output data-testid="result">{result}</output>
      {element}
    </div>
  );
}

/** The booking preview's dialog: opened from a button, closed with Escape or its close button. */
function ModalDemo() {
  const [open, setOpen] = useState(false);
  return (
    <div className="grid gap-3">
      <Button variant="outline" onClick={() => setOpen(true)}>
        See what the customer sees
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="What the customer sees" description="Access notes and office notes are not shown to the customer.">
        <p>Standard clean, Tuesday at 9:00.</p>
        <a href="#terms">Read the terms</a>
      </Modal>
    </div>
  );
}

const SCREENS: Record<string, () => React.ReactNode> = {
  sales: () => <SalesPlaybookScreen />,
  retention: () => <RetentionPlaybookScreen />,
  dispatch: () => <DispatchPlaybookScreen />,
  reason: () => <ReasonDemo />,
  modal: () => <ModalDemo />,
};

const screen = new URLSearchParams(window.location.search).get("screen") ?? "sales";
const role = (new URLSearchParams(window.location.search).get("role") ?? "owner") as "owner" | "manager" | "office";
const render = SCREENS[screen];
const host = document.getElementById("root");
if (!host || !render) throw new Error(`No screen called ${screen}`);
createRoot(host).render(<CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role }}>{render()}</CompanyProvider>);
