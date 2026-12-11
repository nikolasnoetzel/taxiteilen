import { useEffect, useState } from "react";

/**
 * Minimum display time for a waiting state, so a fast result doesn't flash by.
 *
 * The clock starts the first render `started` is true (the waiting state is on
 * screen) and is reset when `started` turns false. Returns true once `done` is
 * true AND at least `minMs` have passed since that start. A `done` that comes
 * later than that shows at once — no extra wait on top. Only the presentation
 * waits: the caller's data (and `done`) stays as fresh as it is.
 */
export function useMinDelay(done: boolean, started: boolean, minMs: number): boolean {
  const [startedAt, setStartedAt] = useState<number | null>(null);
  // The `due` time the timer has released (the timer, not a clock read, is the
  // source of truth, so a timer that fires a hair early still releases).
  const [releasedDue, setReleasedDue] = useState<number | null>(null);

  useEffect(() => {
    setStartedAt((at) => (started ? at ?? Date.now() : null));
  }, [started]);

  const due = startedAt === null ? null : startedAt + minMs;
  useEffect(() => {
    if (due === null) return;
    const timer = window.setTimeout(() => setReleasedDue(due), Math.max(0, due - Date.now()));
    return () => window.clearTimeout(timer);
  }, [due]);

  // startedAt is set in an effect: the first render with started=true still
  // holds (startedAt null), so a result that is already there never flashes.
  const elapsed = due !== null && (releasedDue === due || Date.now() >= due);
  return started && done && elapsed;
}
