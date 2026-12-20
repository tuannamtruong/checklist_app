// The app's whole vocabulary for a local day.
//
// No clock here either. `now` is a parameter, exactly as it is everywhere else
// in this layer, which is what lets a test assert the day boundary rather than
// wait for one. `core/timely.ts` and `core/calendar.ts` ask their questions of
// `day` in these words rather than growing a second notion of what day it is.

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * The local day a timestamp falls in, as `YYYY-MM-DD`.
 *
 * Local rather than UTC because the day this names is the user's: a row filed
 * at 23:30 is filed for that evening's date, not for the next one. Two devices
 * in different zones can disagree for a few hours, and nothing comes of it —
 * the comparison is a read, so neither device writes the other's answer down.
 */
export function dayKey(now: number): string {
  const at = new Date(now);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}
