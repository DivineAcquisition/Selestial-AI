/**
 * Guided changes: the shared pieces every agent and business feature uses to prepare, adjust and review work
 * (docs/ux-simplification/README.md, "Interaction model").
 *
 *   WorkflowSequence   a prepared workflow read top to bottom, each editable step opening focused controls
 *   MessagePreview     a message exactly as it would go out, for a sample customer; never sent
 *   SourceTag          where a value came from (company settings, an approved service, a suggestion, customized)
 *   RestoreShared      the way back from an override to the shared value
 *   ChangeReview       what a change does, who hears about it, what it costs if known, what still needs approval
 *   DraftState         saved, not saved, saving, changed elsewhere, or blocked by a problem
 *   WorkStatus         a persisted job's real state: queued, running, waiting, completed, failed, partly completed
 *   DetailedControls   advanced configuration, labeled and out of the daily view
 *
 * Pure helpers they rely on live in src/lib/app (checklist.ts, follow-up.ts) so they can be tested without a DOM.
 */
export { DetailedControls } from "./detailed-controls";
export { ChangeReview, type ReviewFacts } from "./review";
export { RestoreShared, SourceTag } from "./source";
export { DraftState, WorkStatus, type DraftStateKind, type WorkStatusKind } from "./status";
export { MessagePreview, WorkflowSequence, type WorkflowStep, type WorkflowStepKind } from "./workflow";
