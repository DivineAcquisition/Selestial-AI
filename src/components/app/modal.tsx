"use client";

import { useState } from "react";

import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@/components/ui/dialog";

/**
 * A form in a dialog. The content is mounted only while open, so each opening starts clean. `returnFocus`
 * is where the keyboard goes when it closes, for a dialog opened from something that is gone by then,
 * such as a menu item. Otherwise it goes back to whatever had focus when it opened.
 */
export function Modal({ open, onClose, title, description, returnFocus, fade = true, children }: { open: boolean; onClose: () => void; title: string; description?: string; returnFocus?: React.RefObject<HTMLElement | null>; /** Off where the content ends in its own bar of buttons, which the fade would cover. */ fade?: boolean; children: React.ReactNode }) {
  // What had focus as it opened, read before the content mounts: a field that takes focus on opening
  // (autoFocus) would otherwise be taken for it, and focus would be left on the page after closing.
  const [opened, setOpened] = useState<{ open: boolean; from: HTMLElement | null }>({ open, from: null });
  if (opened.open !== open) setOpened({ open, from: open && typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : opened.from });
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogPopup className="bg-card" finalFocus={() => returnFocus?.current ?? (opened.from?.isConnected ? opened.from : true)}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <DialogPanel scrollFade={fade}>{open ? children : null}</DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
