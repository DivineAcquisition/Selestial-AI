"use client";

/**
 * A list with its open record, for a page that opens its rows itself: ./inspector.tsx with its own measure of the room, its own
 * question about words half written, and a link to copy. `wide` is for a record with columns of its own, such as a case.
 */
import type { ReactNode } from "react";

import { CopyRecordLink } from "@/components/app/agentic/record-split";

import { RecordSplitView, useRoom } from "./inspector";
import { useUnsaved } from "./unsaved";

export function RecordBeside({ openId, label, back, list, record, onClose, wide }: { openId: string | null; /** What one is, such as "Cleaner". */ label: string; /** The list's name, for the way back where the record takes the screen. */ back: string; list: ReactNode; record: ReactNode; onClose: () => void; wide?: boolean }) {
  const { room, marker } = useRoom();
  const unsaved = useUnsaved({ list: true });
  return (
    <RecordSplitView openId={openId} label={label} back={back} onClose={() => unsaved.guard(onClose)} list={list} room={room} marker={marker} unsaved={unsaved} wide={wide} extra={<CopyRecordLink />} flush>
      <div className="@container/record min-w-0">{record}</div>
    </RecordSplitView>
  );
}
