"use client";

import { useEffect, useState } from "react";

/** A value once it has stopped changing for `wait` milliseconds, so typing isn't a search per letter. */
export function useDebounced<Value>(value: Value, wait: number): Value {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), wait);
    return () => window.clearTimeout(timer);
  }, [value, wait]);
  return settled;
}
