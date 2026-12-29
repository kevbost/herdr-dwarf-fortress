// When a dwarf is asleep: an agent that has been idle for an hour. It is the
// agent's own state and its `since` (Herdr's), so it holds for any program, not
// only the ones that report a prompt cache. Pure.

/** How long an agent is idle before it falls asleep, ms. */
export const SLEEP_AFTER_MS = 60 * 60 * 1000;

/** Whether an agent { status, since } has been idle for an hour at `now` (ms). A `since` that is not known never sleeps. */
export const isAsleep = (agent, now) => agent.status === "idle" && typeof agent.since === "number" && now - agent.since >= SLEEP_AFTER_MS;
