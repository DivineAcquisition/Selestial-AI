"use client";

/** A change to the whole set, said out loud first when it would take approvals away. The server asks the same question. */
import { useState } from "react";

import { Modal } from "@/components/app/modal";
import { Button } from "@/components/ui/button";

import { approvedIn, type Changing, type Ops } from "./shared";

export function useWideChange(changing: Changing) {
  const [waiting, setWaiting] = useState<{ ops: Ops; done?: () => void } | null>(null);
  const count = approvedIn(changing.set);
  const go = (ops: Ops, done?: () => void) => void changing.change(ops, true).then((ok) => (ok ? done?.() : undefined));
  return {
    send: (ops: Ops, done?: () => void) => (count ? setWaiting({ ops, done }) : go(ops, done)),
    element: (
      <Modal open={waiting !== null} onClose={() => setWaiting(null)} title="This changes approved ads" description={`${count === 1 ? "One ad here is" : `${count} ads here are`} approved as ${count === 1 ? "it is" : "they are"} now. If this changes ${count === 1 ? "it" : "them"}, you approve ${count === 1 ? "it" : "them"} again.`}>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" className="max-sm:h-11 max-sm:w-full" onClick={() => setWaiting(null)}>
            Leave it as it is
          </Button>
          <Button
            variant="primary"
            className="max-sm:h-11 max-sm:w-full"
            onClick={() => {
              const next = waiting!;
              setWaiting(null);
              go(next.ops, next.done);
            }}
          >
            Change it
          </Button>
        </div>
      </Modal>
    ),
  };
}
