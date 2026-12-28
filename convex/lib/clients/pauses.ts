/**
 * A recurring plan holds one pause. A second one used to replace it, so a client who had said "away in May" and then
 * "away next week too" had crews booked in May again. A pause that meets the one already set makes it longer; any other
 * is refused with the dates, so nothing a client was told is forgotten.
 *
 * `until` is the day service starts again (the first day after the pause). Without one, the pause runs until resumed.
 */
export type Pause = { from: string; until?: string };

/** The pause that still holds or is coming: one that is over holds nothing. */
export function standingPause(pause: Pause | null, today: string): Pause | null {
  return pause && (!pause.until || pause.until > today) ? pause : null;
}

export function joinPause(set: Pause | null, asked: Pause, today: string): { pause: Pause } | { refused: string } {
  const current = standingPause(set, today);
  if (!current) return { pause: asked };
  const dates = current.until ? `from ${current.from} until ${current.until}` : `from ${current.from} until it is resumed`;
  if (asked.from >= current.from && (!current.until || (asked.until && asked.until <= current.until))) {
    return { refused: `This plan is already paused ${dates}, so these dates are covered. To start service sooner, resume it when visits should start again.` };
  }
  if ((current.until && asked.from > current.until) || (asked.until && asked.until < current.from)) {
    return { refused: `This plan is already paused ${dates}, and it holds one pause at a time. Skip the visits on the other dates one by one instead.` };
  }
  const from = asked.from < current.from ? asked.from : current.from;
  if (!asked.until || !current.until) return { pause: { from } };
  return { pause: { from, until: asked.until > current.until ? asked.until : current.until } };
}
