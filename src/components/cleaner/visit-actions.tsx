"use client";

/**
 * The two ways a cleaner acts on a visit, behind one shape: a task link (the token is the authorization) and My
 * Work (their own sign-in). The visit page is written once against `VisitActions`; the server holds both to the
 * same checks (convex/lib/field/visit.ts).
 */
import { useMutation } from "convex/react";
import { createContext, useContext, useMemo, type ReactNode } from "react";

import type { AreaOutcome } from "@/lib/app/areas";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

export type Position = { lat?: number; lng?: number; accuracyM?: number };
export type PhotoKind = "before" | "after" | "item" | "issue";
export type ItemState = "pending" | "done" | "skipped";
export type IssueCategory = "no_access" | "extra_work" | "condition_differs" | "supplies" | "damage_safety" | "running_late" | "unable_to_finish" | "other";
export type Urgency = "routine" | "soon" | "urgent";

export type VisitActions = {
  /** A key for drafts kept on this phone. Never a secret. */
  draftKey: string;
  /** Where "Running late" lives, and the visit page itself. */
  delayHref: string;
  visitHref: string;
  checkIn: (position: Position) => Promise<unknown>;
  checkOut: (position: Position) => Promise<unknown>;
  backOnSite: (position: Position) => Promise<unknown>;
  setBreak: (on: boolean) => Promise<unknown>;
  /** "I'm still coming", the day before. */
  confirmAttendance: () => Promise<unknown>;
  /** "On my way", with how long they will be when they say. */
  onMyWay: (input: { etaMinutes?: number }) => Promise<unknown>;
  reportDelay: (input: { etaMinutes: number; reason?: string }) => Promise<{ etaWords: string }>;
  cannotAttend: (reason: string) => Promise<unknown>;
  setItem: (input: { itemId: Id<"checklistItems">; state: ItemState; skipReason?: string; expected?: ItemState; /** The answer the screen showed, so an older screen never replaces a newer one. */ revision?: number }) => Promise<unknown>;
  /** The crew lead's word on one area. The server decides who may give it. */
  confirmArea: (input: { areaKey: string; status: AreaOutcome; note?: string; revision?: number }) => Promise<unknown>;
  uploadUrl: (kind: PhotoKind) => Promise<string>;
  attach: (input: { storageId: Id<"_storage">; kind: PhotoKind; clientKey: string; itemId?: Id<"checklistItems">; areaKey?: string }) => Promise<unknown>;
  remove: (evidenceId: Id<"evidence">) => Promise<unknown>;
  reportIssue: (input: { category: IssueCategory; text: string; urgency?: Urgency; canContinue?: boolean }) => Promise<{ owner: string; meanwhile: string; urgency: Urgency }>;
  submit: (input: { incomplete: boolean; note?: string }) => Promise<unknown>;
  requestCorrection: (input: { entryId?: Id<"timeEntries">; kind: "work" | "break"; startedAt?: number; endedAt?: number; reason: string }) => Promise<unknown>;
  /** Something the crew should know next time. Waits for an Owner or Manager in Company knowledge. */
  suggest: (text: string) => Promise<unknown>;
};

const Context = createContext<VisitActions | null>(null);

export function VisitActionsProvider({ actions, children }: { actions: VisitActions; children: ReactNode }) {
  return <Context.Provider value={actions}>{children}</Context.Provider>;
}

export function useVisitActions(): VisitActions {
  const found = useContext(Context);
  if (!found) throw new Error("useVisitActions outside a VisitActionsProvider");
  return found;
}

/** The task link's actions. */
export function useLinkActions(token: string): VisitActions {
  const checkIn = useMutation(api.links.checkInJob);
  const checkOut = useMutation(api.links.checkOutJob);
  const backOnSite = useMutation(api.links.backOnSiteJob);
  const setBreak = useMutation(api.links.setBreak);
  const confirmAttendance = useMutation(api.links.confirmAttendanceJob);
  const onMyWay = useMutation(api.links.onMyWayJob);
  const reportDelay = useMutation(api.links.reportDelayJob);
  const cannotAttend = useMutation(api.links.cannotAttendJob);
  const setItem = useMutation(api.links.setChecklistItem);
  const confirmArea = useMutation(api.links.confirmArea);
  const uploadUrl = useMutation(api.links.photoUploadUrl);
  const attach = useMutation(api.links.attachPhoto);
  const remove = useMutation(api.links.removePhoto);
  const reportIssue = useMutation(api.links.reportIssueJob);
  const submit = useMutation(api.links.submitJob);
  const requestCorrection = useMutation(api.links.requestTimeCorrection);
  const suggest = useMutation(api.links.suggestInstructionJob);
  return useMemo(
    () => ({
      draftKey: token.split(".")[0] ?? "link",
      delayHref: `/c/job/${token}/delay`,
      visitHref: `/c/job/${token}`,
      checkIn: (position) => checkIn({ token, ...position }),
      checkOut: (position) => checkOut({ token, ...position }),
      backOnSite: (position) => backOnSite({ token, ...position }),
      setBreak: (on) => setBreak({ token, on }),
      confirmAttendance: () => confirmAttendance({ token }),
      onMyWay: (input) => onMyWay({ token, ...input }),
      reportDelay: (input) => reportDelay({ token, ...input }),
      cannotAttend: (reason) => cannotAttend({ token, reason }),
      setItem: (input) => setItem({ token, ...input }),
      confirmArea: (input) => confirmArea({ token, ...input }),
      uploadUrl: (kind) => uploadUrl({ token, kind }),
      attach: (input) => attach({ token, ...input }),
      remove: (evidenceId) => remove({ token, evidenceId }),
      reportIssue: (input) => reportIssue({ token, ...input }),
      submit: (input) => submit({ token, ...input }),
      requestCorrection: (input) => requestCorrection({ token, ...input }),
      suggest: (text) => suggest({ token, text }),
    }),
    [token, checkIn, checkOut, backOnSite, setBreak, confirmAttendance, onMyWay, reportDelay, cannotAttend, setItem, confirmArea, uploadUrl, attach, remove, reportIssue, submit, requestCorrection, suggest],
  );
}

/** My Work's actions for one of the signed-in cleaner's own assignments. */
export function useMyWorkActions(companyId: Id<"companies">, assignmentId: Id<"assignments">): VisitActions {
  const checkIn = useMutation(api.myWork.checkInVisit);
  const checkOut = useMutation(api.myWork.checkOutVisit);
  const backOnSite = useMutation(api.myWork.backOnSiteVisit);
  const setBreak = useMutation(api.myWork.setBreak);
  const confirmAttendance = useMutation(api.myWork.confirmAttendanceVisit);
  const onMyWay = useMutation(api.myWork.onMyWayVisit);
  const reportDelay = useMutation(api.myWork.reportDelayVisit);
  const cannotAttend = useMutation(api.myWork.cannotAttendVisit);
  const setItem = useMutation(api.myWork.setChecklistItemVisit);
  const confirmArea = useMutation(api.myWork.confirmAreaVisit);
  const uploadUrl = useMutation(api.myWork.photoUploadUrlVisit);
  const attach = useMutation(api.myWork.attachPhotoVisit);
  const remove = useMutation(api.myWork.removePhotoVisit);
  const reportIssue = useMutation(api.myWork.reportIssueVisit);
  const submit = useMutation(api.myWork.submitVisit);
  const requestCorrection = useMutation(api.myWork.requestTimeCorrection);
  const suggest = useMutation(api.myWork.suggestInstructionVisit);
  return useMemo(() => {
    const base = { companyId, assignmentId };
    return {
      draftKey: `work.${assignmentId}`,
      delayHref: `/work/${companyId}/visit/${assignmentId}/delay`,
      visitHref: `/work/${companyId}/visit/${assignmentId}`,
      checkIn: (position) => checkIn({ ...base, ...position }),
      checkOut: (position) => checkOut({ ...base, ...position }),
      backOnSite: (position) => backOnSite({ ...base, ...position }),
      setBreak: (on) => setBreak({ ...base, on }),
      confirmAttendance: () => confirmAttendance(base),
      onMyWay: (input) => onMyWay({ ...base, ...input }),
      reportDelay: (input) => reportDelay({ ...base, ...input }),
      cannotAttend: (reason) => cannotAttend({ ...base, reason }),
      setItem: (input) => setItem({ ...base, ...input }),
      confirmArea: (input) => confirmArea({ ...base, ...input }),
      uploadUrl: (kind) => uploadUrl({ ...base, kind }),
      attach: (input) => attach({ ...base, ...input }),
      remove: (evidenceId) => remove({ ...base, evidenceId }),
      reportIssue: (input) => reportIssue({ ...base, ...input }),
      submit: (input) => submit({ ...base, ...input }),
      requestCorrection: (input) => requestCorrection({ ...base, ...input }),
      suggest: (text) => suggest({ ...base, text }),
    } satisfies VisitActions;
  }, [companyId, assignmentId, checkIn, checkOut, backOnSite, setBreak, confirmAttendance, onMyWay, reportDelay, cannotAttend, setItem, confirmArea, uploadUrl, attach, remove, reportIssue, submit, requestCorrection, suggest]);
}
