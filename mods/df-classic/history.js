// What the announcement line says, kept for the announcements list: an agent
// became blocked, started working, finished out of sight (Herdr's `done`), or
// fell asleep (idle for an hour, sleep.js). shownLine says which of them the announcement line shows now. Pure.
// Kept in memory only, newest last, at most HISTORY_MAX lines: a restart or a
// save of the mod starts it empty, as the game's list starts with a new world.

import { ANNOUNCED, SLEPT, announced, who, where } from "./announce.js";
import { isAsleep } from "./sleep.js";

export const HISTORY_MAX = 200;

/**
 * Holder shared by the status line (which writes) and the announcements list
 * (which reads), so neither needs the other's instance.
 */
export const chronicle = { history: [], statuses: null, sleepers: null };

/**
 * history: [{ at, color, text, address, status }], newest last. statuses:
 * Map(address -> status) from the previous call (null at the first call). sleepers:
 * Set(address) of who was asleep then (null at the first call). list: the
 * agents. now: ms.
 * Returns the history with one line added for each agent that just became
 * blocked, working or done (a finish in a shown pane without the focus counts; the text it was announced with), the oldest beyond
 * HISTORY_MAX dropped, and the statuses and sleepers to remember. One more line
 * for each agent that just fell asleep. At the first look an agent that is
 * working has not started anything, so it is not written down; one first seen
 * asleep did not just fall asleep, so it is not either.
 */
export function remember({ history, statuses, sleepers, list, now }) {
  const first = statuses === null;
  const next = [...history];
  for (const agent of list) {
    const before = statuses?.get(agent.address);
    const status = announced(before, agent);
    const said = ANNOUNCED[status];
    if (!said || before === agent.status) continue;
    if (first && status === "working") continue;
    next.push({ at: now, color: said.color, text: said.text(who(agent), where(agent)), address: agent.address, status });
  }
  const asleep = new Set(list.filter((agent) => isAsleep(agent, now)).map((agent) => agent.address));
  // Only an agent seen before and not asleep then can fall asleep now: one first seen asleep (the list is empty
  // for a moment after the app starts, then fills) was asleep long before this look.
  for (const agent of list) {
    if (asleep.has(agent.address) && statuses?.has(agent.address) && !sleepers?.has(agent.address)) next.push({ at: now, color: SLEPT.color, text: SLEPT.text(who(agent), where(agent)), address: agent.address, status: "asleep" });
  }
  return {
    history: next.slice(-HISTORY_MAX),
    statuses: new Map(list.map((agent) => [agent.address, agent.status])),
    sleepers: asleep,
  };
}

/**
 * The line the announcement line shows: the newest one that is still true.
 * A blocked or working line is true while its agent is still in that state; a
 * finished line is true until its agent works or needs you again; a sleep line
 * while the agent is still asleep at `now` (without it, never). No timers: a
 * newer line always replaces an older one, and a line that stops being true
 * gives way to the newest older one that still is, or to nothing.
 */
export function shownLine({ history, list, now }) {
  const holds = (line) => {
    const agent = list.find((a) => a.address === line.address);
    if (line.status === "asleep") return Boolean(agent) && isAsleep(agent, now);
    return line.status === "done" ? agent?.status !== "working" && agent?.status !== "blocked" : agent?.status === line.status;
  };
  return history.findLast(holds) ?? null;
}

/** A line's time of day as HH:MM:SS, local. */
export const clock = (ms) => new Date(ms).toTimeString().slice(0, 8);
