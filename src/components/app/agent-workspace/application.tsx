"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "../../../../convex/_generated/api";
import { useCompany } from "../company";
import type { ThreadView } from "../agent-chat/run";
import { ApplicationPreview } from "../recruiter-setup/application-preview";
import { ShareLink } from "../recruiter-setup/brief-preview";
import { RolePreview } from "../recruiter-setup/role-preview";
import { useSaving, Problem, type Setup } from "../recruiter-setup/shared";
import { useRun, FormError } from "../form";

export function ChooseApplication({ onStart }: { onStart: (prompt: string) => void }) {
  const { companyId } = useCompany();
  const data = useQuery(api.recruiterSetup.workspace, { companyId });
  const open = useMutation(api.recruiterSetup.open);
  const { run, error, busy } = useRun();
  if (!data) return <Skeleton className="h-20" />;
  if (!data.access.ok) return <p>{data.access.message}</p>;
  const setup = data.setup;
  const role = setup?.role;
  return (
    <div className="grid gap-3">
      <p className="text-sm">
        {role
          ? "Continue " + role.title + " or start a separate application. Your existing form will stay in Application forms."
          : "Describe the role, location and questions you want to include."}
      </p>
      <FormError message={error} />
      <Button
        loading={busy}
        onClick={() =>
          void run(async () => {
            if (role && setup) await open({ companyId, freshFrom: role.needId, expectedRevision: setup.revision });
            onStart("Create a short application for ");
          })
        }
      >
        Start a private draft
      </Button>
      {role && (
        <Button variant="outline" disabled={busy} onClick={() => onStart("Continue the application for " + role.title + ". ")}>
          Continue selected role
        </Button>
      )}
    </div>
  );
}

function Publication({ setup }: { setup: Setup }) {
  const { companyId, role } = useCompany();
  const publish = useMutation(api.recruiterSetup.publish);
  const { busy, problem, run } = useSaving();
  const [reviewed, setReviewed] = useState<number | null>(null);
  const app = setup.application;
  if (!app) return null;
  if (setup.role?.status === "open" && app.publishedVersion && !app.hasUnpublished) return <ShareLink setup={setup} />;
  if (role !== "owner") return <p className="text-xs">Only the owner can publish this application.</p>;
  if (!setup.readiness.canPublish)
    return (
      <p className="text-sm">
        {setup.readiness.blockers[0] ?? "Review the role before publishing."}{" "}
        <Link className="underline" href="/app/agents/recruiter/setup">
          Review setup
        </Link>
      </p>
    );
  return (
    <div className="grid gap-2">
      <Problem problem={problem} />
      {reviewed !== null && reviewed !== setup.revision && (
        <p role="alert" className="text-sm">
          The draft changed. Review it again before publishing.
        </p>
      )}
      {reviewed === setup.revision ? (
        <div className="grid gap-2 text-sm">
          <p>
            Open {setup.role?.title} to anyone with the link? Existing applicants keep their version. Publishing sends no invitation. Your automation settings
            still apply.
          </p>
          <div className="flex gap-2">
            <Button loading={busy} onClick={() => void run(() => publish({ companyId, expectedRevision: reviewed }))}>
              Confirm publication
            </Button>
            <Button disabled={busy} variant="ghost" onClick={() => setReviewed(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="primary" onClick={() => setReviewed(setup.revision)}>
          Publish application
        </Button>
      )}
    </div>
  );
}

export default function Application({ reference, ask }: { reference: NonNullable<ThreadView["recruiting"]>; ask: (text: string) => void }) {
  const { companyId, role } = useCompany();
  const data = useQuery(api.recruiterSetup.workspace, { companyId });
  const [editingRole, setEditingRole] = useState(false);
  const open = useMutation(api.recruiterSetup.open);
  const { run, busy, error } = useRun();
  if (!data) return <Skeleton className="h-32" />;
  if (!data.access.ok) return <p>{data.access.message}</p>;
  const setup = data.setup;
  if (!setup || setup.role?.needId !== reference.needId || (reference.formId && reference.formId !== setup.application?.formId)) {
    return (
      <div className="grid gap-3 text-sm">
        <p>A different role is selected. Reopen this role to continue editing.</p>
        <FormError message={error} />
        <Button loading={busy} onClick={() => void run(() => open({ companyId, needId: reference.needId, expectedRevision: setup?.revision ?? 0 }))}>
          Reopen role
        </Button>
        {reference.formId && (
          <Link className="underline" href={"/app/agents/recruiter/forms/" + reference.formId}>
            Open form
          </Link>
        )}
      </div>
    );
  }
  const app = setup.application;
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-semibold text-strong">
          {app?.publishedVersion ? "Published version " + app.publishedVersion + (app.hasUnpublished ? " · Unpublished edits" : "") : "Private draft"}
        </span>
        <Button size="xs" variant="outline" onClick={() => setEditingRole(!editingRole)}>
          {editingRole ? "View application" : "Edit role"}
        </Button>
      </div>
      {setup.changes[0] && (
        <p className="text-xs text-muted-foreground" role="status">
          {setup.changes[0].summary.join(" · ")}
        </p>
      )}
      <div hidden={!editingRole}>
        <RolePreview setup={setup} owner={role === "owner"} ask={ask} />
      </div>
      <div hidden={editingRole}>
        <ApplicationPreview setup={setup} ask={ask} goTab={() => setEditingRole(true)} />
      </div>
      {!editingRole && (
        <div className="sticky -bottom-4 -mx-4 border-t border-border bg-card p-3">
          <Publication setup={setup} />
        </div>
      )}
    </div>
  );
}
