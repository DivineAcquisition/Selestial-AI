"use client";

import { useRef, useState } from "react";

import { problemWords } from "./shell";

/** Runs one action, shows why if it is refused, and never runs two at once, however fast a button is pressed. */
export function useAct() {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const running = useRef(false);
  const act = async (name: string, run: () => Promise<unknown>): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setBusy(name);
    setProblem(null);
    try {
      await run();
      return true;
    } catch (error) {
      setProblem(problemWords(error));
      return false;
    } finally {
      running.current = false;
      setBusy(null);
    }
  };
  return { busy, problem, act, setProblem };
}
