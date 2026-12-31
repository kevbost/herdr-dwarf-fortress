// The PRs panel's list, from one `gh api graphql` answer. Pure: no herdr imports, so Node can test it.
// Open PRs the person wrote, and PRs of theirs merged within a window (a week unless the person types another). Checks on the
// merge commit are not read: they are the base branch's, not the PR's, and the PR page does not show them.

import { prState } from "./prs.js";

export const DEFAULT_WINDOW = "1w";
const MAX_WINDOW_DAYS = 365;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UNIT_MS = { w: 7 * DAY_MS, d: DAY_MS, h: HOUR_MS };

/**
 * The window a person types ("1w 5d", "2d", "36h", "1w2d3h": weeks, days, hours, in any order, spaces
 * optional) in ms, or null when it is not that or is over a year. Zero ("0", "0d") is a window: no merged PRs.
 */
export function parseWindow(text) {
  const clean = String(text ?? "").trim().toLowerCase();
  if (clean === "0") return 0;
  if (!/^(\d+\s*[wdh]\s*)+$/.test(clean)) return null;
  let total = 0;
  for (const [, count, unit] of clean.matchAll(/(\d+)\s*([wdh])/g)) total += Number(count) * UNIT_MS[unit];
  return total <= MAX_WINDOW_DAYS * DAY_MS ? total : null;
}

/**
 * How far back a window reaches, in ms. The age on a row is rounded down ("6d" for 6 days 5 hours), so a
 * window includes everything whose row would read the window or less: a window of whole days reaches the
 * end of its last day, any other the end of its last hour. Zero reaches nothing.
 */
export function reach(windowMs) {
  if (windowMs <= 0) return 0;
  return windowMs + (windowMs % DAY_MS === 0 ? DAY_MS : HOUR_MS);
}

/** The layout option's days ("1", "3", "7") as a window in ms; an unknown value is a week. */
export function optionWindow(days) {
  const count = Number(days);
  return (Number.isInteger(count) && count > 0 ? count : 7) * DAY_MS;
}

/** A window in ms as it is typed: "1w 5d", "36h" is "1d 12h", none is "0d". */
export function formatWindow(windowMs) {
  const parts = [];
  let left = windowMs;
  for (const unit of ["w", "d", "h"]) {
    const count = Math.floor(left / UNIT_MS[unit]);
    left -= count * UNIT_MS[unit];
    if (count > 0) parts.push(`${count}${unit}`);
  }
  return parts.length ? parts.join(" ") : "0d";
}

/** The merged section's title. */
export const mergedTitle = (windowMs) => `Merged, last ${formatWindow(windowMs)}`;

export const QUERY = `query($open:String!,$merged:String!){
  open: search(query:$open,type:ISSUE,first:50){nodes{... on PullRequest{number title url isDraft isCrossRepository baseRefName headRefName mergeable reviewDecision updatedAt repository{nameWithOwner} commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}}
  merged: search(query:$merged,type:ISSUE,first:50){nodes{... on PullRequest{number title url mergedAt repository{nameWithOwner}}}}
}`;

/** The two search strings for `now` (ms): theirs, open, and theirs, merged since the day the window reaches back to (the search takes a date; parsePanel cuts it to the moment). */
export const searches = (now, windowMs) => ({
  open: "author:@me is:pr is:open archived:false sort:updated-desc",
  merged: `author:@me is:pr is:merged merged:>=${new Date(now - reach(windowMs)).toISOString().slice(0, 10)} sort:updated-desc`,
});

const BUCKETS = { SUCCESS: ["pass"], FAILURE: ["fail"], ERROR: ["fail"], PENDING: ["pending"], EXPECTED: ["pending"] };

/** A check rollup state as prs.js buckets: none (no checks at all) passes, an unknown state is null (not known). */
export const rollupBuckets = (state) => (state ? BUCKETS[state] ?? null : []);

const repoName = (node) => (node?.repository?.nameWithOwner ?? "").split("/").pop();

/** What an open PR says beside its number. */
export function openNote(pr, state, ci) {
  if (state === "magenta") return `behind ${pr.base ?? "base"}`;
  if (state === "red") return pr.mergeable === "CONFLICTING" ? "conflict" : "CI failed";
  if (state === "green") return "ready";
  if (state === "orange") return "needs review";
  if (pr.isDraft) return "draft";
  return ci === "PENDING" || ci === "EXPECTED" ? "CI running" : "";
}

/** How long ago, short: "5m", "3h", "2d". */
export function ago(at, now) {
  const minutes = Math.max(0, Math.floor((now - at) / MINUTE_MS));
  if (minutes < 60) return `${minutes}m`;
  return minutes < 24 * 60 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / (24 * 60))}d`;
}

/** The open PRs in the panel's answer that behindRequest can ask about: { url, owner, name, base, head }. A PR from a fork is left out: its branch is not in the base repo. */
export function behindTargets(text) {
  let nodes;
  try { nodes = JSON.parse(text)?.data?.open?.nodes; } catch { return []; }
  if (!Array.isArray(nodes)) return [];
  return nodes.flatMap((node) => {
    const [owner, name] = (node?.repository?.nameWithOwner ?? "").split("/");
    if (!Number.isInteger(node?.number) || node.isCrossRepository !== false || !node.url || !owner || !name || !node.baseRefName || !node.headRefName) return [];
    return [{ url: node.url, owner, name, base: node.baseRefName, head: node.headRefName }];
  });
}

/**
 * `gh api graphql` output -> { open, merged }, each a list of rows
 * { kind, repo, number, title, url, state, note, at }, newest first; null when the text is not that answer.
 * state is a prState word (open rows), or "white" for a merged row, whose note says how long ago.
 * `behinds` is url -> commits the base branch has that the PR lacks (see behindRequest); a PR with none listed reads as not behind.
 */
export function parsePanel(text, now, windowMs, behinds = new Map()) {
  let data;
  try { data = JSON.parse(text)?.data; } catch { return null; }
  if (!data || !Array.isArray(data.open?.nodes) || !Array.isArray(data.merged?.nodes)) return null;
  const real = (node) => Number.isInteger(node?.number);
  const open = data.open.nodes.filter(real).map((node) => {
    const ci = node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state ?? null;
    const pr = { isDraft: node.isDraft, mergeable: node.mergeable, reviewDecision: node.reviewDecision, base: node.baseRefName, behind: behinds.get(node.url) ?? null };
    const state = prState(pr, rollupBuckets(ci));
    return { kind: "open", repo: repoName(node), number: node.number, title: node.title ?? "", url: node.url ?? "", state, note: openNote(pr, state, ci), at: Date.parse(node.updatedAt) || 0 };
  });
  const merged = data.merged.nodes.filter(real).flatMap((node) => {
    const at = Date.parse(node.mergedAt) || 0;
    if (now - at >= reach(windowMs)) return [];
    return [{ kind: "merged", repo: repoName(node), number: node.number, title: node.title ?? "", url: node.url ?? "", state: "white", note: `merged ${ago(at, now)}`, at }];
  });
  const newest = (a, b) => b.at - a.at;
  return { open: open.sort(newest), merged: merged.sort(newest) };
}
