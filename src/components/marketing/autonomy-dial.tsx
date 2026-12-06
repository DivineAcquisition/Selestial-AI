"use client";

import { useState } from "react";

import { Lock } from "@/components/icons";
import { AgentMark, AgentName } from "@/components/marketing/agent-mark";
import { panelLabel } from "@/components/marketing/agentic";
import { Badge } from "@/components/ui/badge";
import { CONTROL, EXAMPLE_LABEL, LEVEL_WORDS, type LevelId } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

const DIAL = CONTROL.dial;
const LEVELS = Object.keys(LEVEL_WORDS) as LevelId[];
const rank = (level: LevelId) => LEVELS.indexOf(level);

/**
 * Pick an action and a permission, and read what the agent would do. The four levels and their words are the
 * app's; an action's ceiling is the permission catalog's, so a level the product would refuse can't be chosen.
 * It changes nothing: it shows the setting.
 */
export function AutonomyDial() {
  const [action, setAction] = useState(0);
  const [level, setLevel] = useState<LevelId>("propose");
  const chosen = DIAL.actions[action];
  const effective = rank(level) > rank(chosen.ceiling) ? chosen.ceiling : level;

  return (
    <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <h3 className={panelLabel}>{DIAL.title}</h3>
        <Badge variant="outline" size="sm">
          {EXAMPLE_LABEL}
        </Badge>
      </div>

      <fieldset className="mt-4">
        <legend className="text-xs font-medium text-muted-foreground">{DIAL.actionLabel}</legend>
        <div className="mt-2 grid gap-1.5">
          {DIAL.actions.map((item, index) => (
            <label
              key={item.key}
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors has-focus-visible:outline-2 has-focus-visible:outline-[#6838ef]",
                index === action ? "border-[#6838ef]/50 bg-[#eee8ff] text-strong" : "border-border bg-background text-muted-foreground hover:text-strong",
              )}
            >
              <input type="radio" name="dial-action" className="sr-only" checked={index === action} onChange={() => setAction(index)} />
              <AgentMark id={item.agent} size="sm" />
              <span className="min-w-0 font-medium">{item.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="mt-5">
        <legend className="text-xs font-medium text-muted-foreground">{DIAL.levelLabel}</legend>
        <div className="mt-2 grid grid-cols-2 gap-1 rounded-lg border border-border bg-muted p-1 sm:grid-cols-4">
          {LEVELS.map((id) => {
            const blocked = rank(id) > rank(chosen.ceiling);
            return (
              <label
                key={id}
                className={cn(
                  "flex min-h-10 items-center justify-center gap-1 rounded-md px-2 py-2 text-center text-xs font-medium transition-colors has-focus-visible:outline-2 has-focus-visible:outline-[#6838ef]",
                  blocked ? "cursor-not-allowed text-muted-foreground/60" : "cursor-pointer",
                  !blocked && id === effective ? "bg-card text-strong shadow-sm" : !blocked && "text-muted-foreground hover:text-strong",
                )}
              >
                <input type="radio" name="dial-level" className="sr-only" checked={id === effective} disabled={blocked} onChange={() => setLevel(id)} />
                {blocked ? <Lock className="size-3" aria-hidden /> : null}
                {LEVEL_WORDS[id].label}
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="mt-4 min-h-[6.5rem] rounded-lg border border-border bg-background p-3.5" aria-live="polite">
        <AgentName id={chosen.agent} className="text-xs" />
        <p className="mt-1 text-sm font-medium text-strong">{chosen.label}</p>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{LEVEL_WORDS[effective].body}</p>
        {chosen.ceiling !== "execute" ? <p className="mt-1 text-xs font-medium text-warning-foreground">{DIAL.ceilingNote(LEVEL_WORDS[chosen.ceiling].label)}</p> : null}
      </div>
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{DIAL.note}</p>
    </div>
  );
}
