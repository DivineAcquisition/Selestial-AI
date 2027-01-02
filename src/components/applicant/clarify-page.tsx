"use client";

/** The questions an applicant left open, asked again on their own link. Opening it changes nothing, and it shows nothing else they sent. */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { Action, Loading, Notice, Problem, problemWords } from "@/components/cleaner/shell";

import { api } from "../../../convex/_generated/api";
import type { Field } from "../../../convex/lib/recruiter/form";
import { ApplyFrame } from "./form/application-form";
import { FieldInput, type Answers } from "./form/fields";

export function ClarifyPage({ token }: { token: string }) {
  const data = useQuery(api.applicantPages.clarify, { token });
  const send = useMutation(api.applicantPages.answerClarify);
  const [answers, setAnswers] = useState<Answers>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  if (data === undefined) return <Loading what="your question" />;
  const frame = { accentColor: data.look.accentColor, logoUrl: data.look.logoUrl, companyName: data.company, title: `${data.role} application` };
  if (sent || data.state === "answered") {
    return (
      <ApplyFrame look={frame}>
        <Notice tone="good" title="Thanks, we have your answer" testId="state-answered">{data.company} will be in touch about what happens next. If you need to change it, reply to the email that brought you here.</Notice>
      </ApplyFrame>
    );
  }
  if (data.state === "closed") {
    return (
      <ApplyFrame look={frame}>
        <Notice tone="neutral" title="There's no open question here" testId="state-closed">Reply to the email that brought you here if you have something to tell {data.company}.</Notice>
      </ApplyFrame>
    );
  }
  const given = Object.keys(answers).length;
  const submit = () => {
    setBusy(true);
    setProblem(null);
    send({ token, answers })
      .then(() => setSent(true))
      .catch((error: unknown) => setProblem(problemWords(error)))
      .finally(() => setBusy(false));
  };
  return (
    <ApplyFrame look={frame}>
      <div className="grid gap-6">
        <p className="text-sm text-muted-foreground">{data.firstName ? `Hi ${data.firstName}. ` : ""}{data.company} needs {data.fields.length === 1 ? "one more answer" : "a few more answers"} for the {data.role} role. Everything else you sent is already there.</p>
        {data.fields.map((field) => <FieldInput key={field.key} field={field as Field} large value={answers[field.key]} onChange={(value) => setAnswers((current) => { const next = { ...current }; if (value === undefined) delete next[field.key]; else next[field.key] = value; return next; })} />)}
        <Problem message={problem} />
        <Action busy={busy} disabled={given === 0} onPress={submit} testId="send-answers">Send</Action>
        <p className="text-xs text-muted-foreground">You can leave one blank. To correct something else, reply to the email that brought you here.</p>
      </div>
    </ApplyFrame>
  );
}
