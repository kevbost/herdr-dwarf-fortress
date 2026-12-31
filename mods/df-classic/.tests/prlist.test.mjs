import test from "node:test";
import assert from "node:assert/strict";
import { searches, rollupBuckets, openNote, ago, parsePanel, parseWindow, optionWindow, formatWindow, mergedTitle, reach, DEFAULT_WINDOW } from "../prlist.js";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const ago_ = (ms) => new Date(NOW - ms).toISOString();
const MIN = 60 * 1000;

const openNode = (extra = {}) => ({
  number: 7, title: "Add thing", url: "https://github.com/o/r/pull/7", isDraft: false, mergeable: "MERGEABLE",
  reviewDecision: "APPROVED", updatedAt: ago_(MIN), repository: { nameWithOwner: "o/r" },
  commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] }, ...extra,
});
const mergedNode = (mergedAgo, extra = {}) => ({
  number: 9, title: "Merged thing", url: "https://github.com/o/r/pull/9", mergedAt: ago_(mergedAgo),
  repository: { nameWithOwner: "o/r" }, ...extra,
});
const answer = (open, merged) => JSON.stringify({ data: { open: { nodes: open }, merged: { nodes: merged } } });

const DAY = 24 * 60 * MIN;

test("parseWindow: weeks, days and hours in any order, spaces optional; anything else is null", () => {
  const HOUR = 60 * MIN;
  assert.equal(parseWindow("1w"), 7 * DAY);
  assert.equal(parseWindow("1w 5d"), 12 * DAY);
  assert.equal(parseWindow("1w5d"), 12 * DAY);
  assert.equal(parseWindow("5d 1w"), 12 * DAY);
  assert.equal(parseWindow(" 2D "), 2 * DAY);
  assert.equal(parseWindow("36h"), 36 * HOUR);
  assert.equal(parseWindow("1w 2d 3h"), 9 * DAY + 3 * HOUR);
  assert.equal(parseWindow(DEFAULT_WINDOW), 7 * DAY);
  for (const bad of [undefined, null, "", " ", "w", "1", "5x", "1w x", "1.5d", "-2d", "366d", "53w", "1d, 2d"]) assert.equal(parseWindow(bad), null, String(bad));
  assert.equal(parseWindow("365d"), 365 * DAY);
});

test("parseWindow: zero is a window, no merged PRs, however it is written", () => {
  for (const zero of ["0", " 0 ", "0d", "0w", "0h", "0w 0d 0h", "00d"]) assert.equal(parseWindow(zero), 0, zero);
  assert.equal(parseWindow("0w 2d"), 2 * DAY);
  assert.equal(formatWindow(0), "0d");
  assert.deepEqual(parsePanel(answer([], [mergedNode(MIN)]), NOW, 0).merged, []);
});

test("optionWindow: the layout option's days in ms; anything unknown is a week", () => {
  assert.equal(optionWindow("1"), DAY);
  assert.equal(optionWindow("3"), 3 * DAY);
  assert.equal(optionWindow("7"), 7 * DAY);
  assert.equal(optionWindow("14"), 14 * DAY);
  for (const bad of [undefined, null, "", "abc", "0", "-2", "1.5"]) assert.equal(optionWindow(bad), 7 * DAY, String(bad));
});

test("formatWindow and mergedTitle: the window as it is typed", () => {
  assert.equal(formatWindow(7 * DAY), "1w");
  assert.equal(formatWindow(12 * DAY), "1w 5d");
  assert.equal(formatWindow(36 * 60 * MIN), "1d 12h");
  assert.equal(formatWindow(3 * 60 * MIN), "3h");
  assert.equal(mergedTitle(12 * DAY), "Merged, last 1w 5d");
  assert.equal(mergedTitle(DAY), "Merged, last 1d");
});

test("searches: theirs, open; theirs, merged since the day the window starts", () => {
  const week = searches(NOW, 7 * DAY);
  assert.match(week.open, /author:@me is:pr is:open/);
  assert.match(week.merged, /is:merged merged:>=2026-12-21 /);
  assert.match(searches(NOW, DAY).merged, /merged:>=2026-12-27 /);
});

test("rollupBuckets: no checks pass, failures fail, running waits, an unknown state is not known", () => {
  assert.deepEqual(rollupBuckets(null), []);
  assert.deepEqual(rollupBuckets("SUCCESS"), ["pass"]);
  assert.deepEqual(rollupBuckets("FAILURE"), ["fail"]);
  assert.deepEqual(rollupBuckets("ERROR"), ["fail"]);
  assert.deepEqual(rollupBuckets("PENDING"), ["pending"]);
  assert.equal(rollupBuckets("SOMETHING_NEW"), null);
});

test("ago: minutes under an hour, then whole hours, never negative", () => {
  assert.equal(ago(NOW - 30 * 1000, NOW), "0m");
  assert.equal(ago(NOW - 5 * MIN, NOW), "5m");
  assert.equal(ago(NOW - 59 * MIN, NOW), "59m");
  assert.equal(ago(NOW - 60 * MIN, NOW), "1h");
  assert.equal(ago(NOW - 23.9 * 60 * MIN, NOW), "23h");
  assert.equal(ago(NOW - DAY, NOW), "1d");
  assert.equal(ago(NOW - 6.5 * DAY, NOW), "6d");
  assert.equal(ago(NOW + MIN, NOW), "0m");
});

test("openNote: one word per state; a draft or a running check says so when nothing else does", () => {
  assert.equal(openNote({ mergeable: "CONFLICTING" }, "red", "SUCCESS"), "conflict");
  assert.equal(openNote({ base: "main" }, "magenta", "SUCCESS"), "behind main");
  assert.equal(openNote({}, "red", "FAILURE"), "CI failed");
  assert.equal(openNote({}, "green", "SUCCESS"), "ready");
  assert.equal(openNote({}, "orange", "SUCCESS"), "needs review");
  assert.equal(openNote({ isDraft: true }, "white", "SUCCESS"), "draft");
  assert.equal(openNote({ isDraft: false }, "white", "PENDING"), "CI running");
  assert.equal(openNote({ isDraft: false }, "white", null), "");
});

test("parsePanel: open rows get the same state words as the Agents list, repo without its owner", () => {
  const { open } = parsePanel(answer([openNode(), openNode({ number: 8, reviewDecision: "REVIEW_REQUIRED" }), openNode({ number: 6, mergeable: "CONFLICTING" })], []), NOW, DAY);
  assert.deepEqual(open.map((row) => [row.number, row.state, row.note]), [[7, "green", "ready"], [8, "orange", "needs review"], [6, "red", "conflict"]]);
  assert.equal(open[0].repo, "r");
  assert.equal(open[0].url, "https://github.com/o/r/pull/7");
  assert.equal(open[0].kind, "open");
});

test("parsePanel: an open PR with no commits or no checks reads as having no checks", () => {
  const { open } = parsePanel(answer([openNode({ commits: { nodes: [] } }), openNode({ number: 3, commits: undefined })], []), NOW, DAY);
  assert.deepEqual(open.map((row) => row.state), ["green", "green"]);
});

test("reach: a window of whole days reaches the end of its last day, another the end of its last hour, zero nothing", () => {
  assert.equal(reach(DAY), 2 * DAY);
  assert.equal(reach(6 * DAY), 7 * DAY);
  assert.equal(reach(7 * DAY), 8 * DAY);
  assert.equal(reach(36 * 60 * MIN), 37 * 60 * MIN);
  assert.equal(reach(5 * 60 * MIN), 6 * 60 * MIN);
  assert.equal(reach(0), 0);
});

test("parsePanel: a row's age label never reads more than the window, and 6d shows what 7d shows as 6d", () => {
  const HOUR = 60 * MIN;
  const nodes = [mergedNode(6 * DAY + 5 * HOUR, { number: 1 }), mergedNode(7 * DAY + HOUR, { number: 2 })];
  assert.deepEqual(parsePanel(answer([], nodes), NOW, 6 * DAY).merged.map((row) => row.note), ["merged 6d"]);
  assert.deepEqual(parsePanel(answer([], nodes), NOW, 7 * DAY).merged.map((row) => row.note), ["merged 6d", "merged 7d"]);
  assert.deepEqual(parsePanel(answer([], nodes), NOW, 5 * DAY).merged, []);
  for (let days = 1; days <= 14; days++) {
    for (let hours = 0; hours < days * 24 + 30; hours++) {
      const rows = parsePanel(answer([], [mergedNode(hours * HOUR + 30 * MIN)]), NOW, days * DAY).merged;
      const label = Math.floor((hours * HOUR + 30 * MIN) / DAY);
      assert.equal(rows.length === 1, label <= days && hours < (days + 1) * 24, `${days}d window, ${hours}h old`);
    }
  }
});

test("parsePanel: merged rows are the ones inside the window, with no color and how long ago", () => {
  const HOUR = 60 * MIN;
  const nodes = [
    mergedNode(5 * MIN, { number: 1 }),
    mergedNode(3 * HOUR, { number: 2 }),
    mergedNode(23 * HOUR, { number: 3 }),
    mergedNode(25 * HOUR, { number: 4 }),
    mergedNode(6 * 24 * HOUR, { number: 5 }),
    mergedNode(8 * 24 * HOUR, { number: 6 }),
  ];
  const day = parsePanel(answer([], nodes), NOW, DAY).merged;
  assert.deepEqual(day.map((row) => [row.number, row.state, row.note]), [
    [1, "white", "merged 5m"], [2, "white", "merged 3h"], [3, "white", "merged 23h"], [4, "white", "merged 1d"],
  ]);
  assert.equal(day[0].kind, "merged");
  assert.deepEqual(parsePanel(answer([], nodes), NOW, 7 * DAY).merged.map((row) => row.number), [1, 2, 3, 4, 5]);
  assert.deepEqual(parsePanel(answer([], nodes), NOW, 3 * DAY).merged.map((row) => row.number), [1, 2, 3, 4]);
  assert.deepEqual(parsePanel(answer([], nodes), NOW, 5 * 60 * MIN).merged.map((row) => row.number), [1, 2]);
});

test("parsePanel: newest first (updated for open, merged for merged)", () => {
  const { open, merged } = parsePanel(answer(
    [openNode({ number: 1, updatedAt: ago(3 * MIN) }), openNode({ number: 2, updatedAt: ago_(MIN) })],
    [mergedNode(9 * MIN, { number: 3 }), mergedNode(4 * MIN, { number: 4 })],
  ), NOW, DAY);
  assert.deepEqual(open.map((row) => row.number), [2, 1]);
  assert.deepEqual(merged.map((row) => row.number), [4, 3]);
});

test("parsePanel: nodes that are not pull requests are skipped; bad input is null", () => {
  const { open, merged } = parsePanel(answer([{}, null, openNode()], [{}, mergedNode(MIN)]), NOW, DAY);
  assert.equal(open.length, 1);
  assert.equal(merged.length, 1);
  for (const text of ["", "not json", "{}", "null", '{"data":{"open":{"nodes":[]}}}', '{"data":null,"errors":[{}]}']) assert.equal(parsePanel(text, NOW), null, text);
});
