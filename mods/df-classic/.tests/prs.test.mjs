import test from "node:test";
import assert from "node:assert/strict";
import { parsePrs, prLabel, prDue, workDirs, pickDir, parseChecks, prState, behindRequest, parseBehind, PR_REFRESH_MS } from "../prs.js";

test("parsePrs: branch to number from gh's list", () => {
  const prs = parsePrs('[{"number":12,"headRefName":"KORE-26"},{"number":7,"headRefName":"fix-x"}]');
  assert.equal(prs.get("KORE-26").number, 12);
  assert.equal(prs.get("fix-x").number, 7);
});

test("parsePrs: the first of two PRs from one branch wins", () => {
  assert.equal(parsePrs('[{"number":5,"headRefName":"a"},{"number":3,"headRefName":"a"}]').get("a").number, 5);
});

test("parsePrs: a PR from a fork is left out, so its branch name does not land on yours", () => {
  const prs = parsePrs('[{"number":4,"headRefName":"main","isCrossRepository":true},{"number":5,"headRefName":"feat","isCrossRepository":false},{"number":6,"headRefName":"old"}]');
  assert.equal(prs.has("main"), false);
  assert.equal(prs.get("feat").number, 5);
  assert.equal(prs.get("old").number, 6);
});

test("parsePrs: anything but a list of PRs is empty", () => {
  for (const text of ["", "not json", "{}", "null", '[{"number":"1","headRefName":"a"}]', '[{"number":1}]', "[null]"]) assert.equal(parsePrs(text).size, 0, text);
});

test("prLabel: # and the number, or null", () => {
  const prs = new Map([["a", { number: 9 }]]);
  assert.equal(prLabel(prs, "a"), "#9");
  assert.equal(prLabel(prs, "b"), null);
  assert.equal(prLabel(prs, null), null);
  assert.equal(prLabel(undefined, "a"), null);
});

test("prDue: never asked or old enough", () => {
  assert.equal(prDue(undefined, 0), true);
  assert.equal(prDue(0, PR_REFRESH_MS - 1), false);
  assert.equal(prDue(0, PR_REFRESH_MS), true);
});

test("workDirs: the hook's label first, then the pane's folder", () => {
  assert.deepEqual(workDirs({ cwd: "/repo" }, { "df.cwd": "/repo/.claude/worktrees/A" }), ["/repo/.claude/worktrees/A", "/repo"]);
  assert.deepEqual(workDirs({ cwd: "/repo" }, { "df.cwd": "/repo" }), ["/repo"]);
  assert.deepEqual(workDirs({ cwd: "/repo" }, {}), ["/repo"]);
  assert.deepEqual(workDirs({ cwd: "/repo" }, undefined), ["/repo"]);
  assert.deepEqual(workDirs({ cwd: "/repo" }, { "df.cwd": "" }), ["/repo"]);
  assert.deepEqual(workDirs({ cwd: null }, undefined), []);
});

test("pickDir: the label while it is a repo, else the pane's folder", () => {
  const repos = new Map([["/repo", "/repo/.git"], ["/repo/wt/A", "/repo/.git"], ["/other", "/other/.git"]]);
  assert.equal(pickDir({ cwd: "/repo" }, { "df.cwd": "/repo/wt/A" }, repos), "/repo/wt/A");
  assert.equal(pickDir({ cwd: "/repo" }, { "df.cwd": "/other" }, repos), "/other");
  assert.equal(pickDir({ cwd: "/plain" }, { "df.cwd": "/repo/wt/A" }, repos), "/repo/wt/A");
  assert.equal(pickDir({ cwd: "/repo" }, { "df.cwd": "/plain" }, repos), "/repo");
  assert.equal(pickDir({ cwd: "/repo" }, {}, repos), "/repo");
  assert.equal(pickDir({ cwd: "/repo" }, undefined, repos), "/repo");
  assert.equal(pickDir({ cwd: "/repo" }, { "df.cwd": "/repo/wt/A" }, new Map()), "/repo");
  assert.equal(pickDir({ cwd: null }, { "df.cwd": "/repo" }, repos), "/repo");
  assert.equal(pickDir({ cwd: null }, undefined, repos), null);
});

test("parsePrs: keeps what the color needs", () => {
  const pr = parsePrs('[{"number":1,"headRefName":"a","isDraft":true,"mergeable":"CONFLICTING","reviewDecision":"APPROVED"},{"number":2,"headRefName":"b"}]');
  assert.deepEqual(pr.get("a"), { number: 1, isDraft: true, mergeable: "CONFLICTING", reviewDecision: "APPROVED", base: null, head: "a", owner: null, name: null });
  assert.deepEqual(pr.get("b"), { number: 2, isDraft: false, mergeable: null, reviewDecision: null, base: null, head: "b", owner: null, name: null });
});

test("parseChecks: the buckets, or null when it is not a list", () => {
  assert.deepEqual(parseChecks('[{"name":"x","bucket":"pass"},{"name":"y","bucket":"fail"}]'), ["pass", "fail"]);
  assert.deepEqual(parseChecks("[]"), []);
  for (const text of ["", "no required checks reported", "{}", "null"]) assert.equal(parseChecks(text), null, text);
});

const READY = { number: 1, isDraft: false, mergeable: "MERGEABLE", reviewDecision: "APPROVED" };

test("prState: green only when ready, approved, mergeable and every required check passed", () => {
  assert.equal(prState(READY, ["pass"]), "green");
  assert.equal(prState(READY, ["pass", "skipping"]), "green");
  assert.equal(prState(READY, []), "green");
  assert.equal(prState({ ...READY, isDraft: true }, ["pass"]), "white");
  assert.equal(prState({ ...READY, reviewDecision: null }, ["pass"]), "white");
  assert.equal(prState({ ...READY, reviewDecision: "CHANGES_REQUESTED" }, ["pass"]), "white");
  assert.equal(prState({ ...READY, mergeable: "UNKNOWN" }, ["pass"]), "white");
  assert.equal(prState(READY, ["pass", "pending"]), "white");
});

test("prState: red for a conflict, ahead of a failed check, drafts and unapproved included", () => {
  assert.equal(prState({ ...READY, mergeable: "CONFLICTING" }, ["pass"]), "red");
  assert.equal(prState({ ...READY, mergeable: "CONFLICTING" }, ["fail"]), "red");
  assert.equal(prState({ ...READY, mergeable: "CONFLICTING", isDraft: true, reviewDecision: null }, null), "red");
});

test("prState: red for a failed required check, drafts and unapproved included", () => {
  assert.equal(prState(READY, ["pass", "fail"]), "red");
  assert.equal(prState(READY, ["cancel"]), "red");
  assert.equal(prState({ ...READY, isDraft: true, reviewDecision: null }, ["fail"]), "red");
});

test("prState: unknown checks or no PR never read green", () => {
  assert.equal(prState(READY, null), "white");
  assert.equal(prState(READY, undefined), "white");
  assert.equal(prState(undefined, ["pass"]), "white");
  assert.equal(prState({ ...READY, mergeable: "CONFLICTING" }, null), "red");
});

test("prState: orange when only a review is missing", () => {
  const needs = { ...READY, reviewDecision: "REVIEW_REQUIRED" };
  assert.equal(prState(needs, ["pass"]), "orange");
  assert.equal(prState(needs, []), "orange");
  assert.equal(prState({ ...needs, isDraft: true }, ["pass"]), "white");
  assert.equal(prState(needs, ["pass", "pending"]), "white");
  assert.equal(prState(needs, null), "white");
  assert.equal(prState({ ...needs, mergeable: "UNKNOWN" }, ["pass"]), "white");
  assert.equal(prState(needs, ["fail"]), "red");
  assert.equal(prState({ ...needs, mergeable: "CONFLICTING" }, ["pass"]), "red");
});

test("parsePrs: the repo and base branch come from the PR's address and base ref", () => {
  const pr = parsePrs('[{"number":3,"headRefName":"a","baseRefName":"main","url":"https://github.com/octo/widgets/pull/3"}]').get("a");
  assert.deepEqual([pr.owner, pr.name, pr.base, pr.head], ["octo", "widgets", "main", "a"]);
  assert.deepEqual([parsePrs('[{"number":3,"headRefName":"a","url":"nope"}]').get("a").owner], [null]);
});

test("prState: magenta when main moved and the PR is otherwise ready or a draft", () => {
  assert.equal(prState({ ...READY, behind: 1 }, ["pass"]), "magenta");
  assert.equal(prState({ ...READY, behind: 4 }, []), "magenta");
  assert.equal(prState({ ...READY, isDraft: true, behind: 1 }, ["pass"]), "magenta");
  assert.equal(prState({ ...READY, isDraft: true, reviewDecision: null, behind: 1 }, ["pending"]), "magenta");
});

test("prState: behind changes nothing else, and red outranks it", () => {
  assert.equal(prState({ ...READY, behind: 0 }, ["pass"]), "green");
  assert.equal(prState({ ...READY, behind: null }, ["pass"]), "green");
  assert.equal(prState({ ...READY, reviewDecision: "REVIEW_REQUIRED", behind: 2 }, ["pass"]), "orange");
  assert.equal(prState({ ...READY, reviewDecision: null, behind: 2 }, ["pass"]), "white");
  assert.equal(prState({ ...READY, behind: 2 }, ["pass", "pending"]), "white");
  assert.equal(prState({ ...READY, behind: 2 }, ["fail"]), "red");
  assert.equal(prState({ ...READY, mergeable: "CONFLICTING", behind: 2 }, ["pass"]), "red");
});

test("behindRequest: values travel as variables, never in the query text", () => {
  const args = behindRequest([{ owner: "o", name: "n", base: "main", head: 'x"){evil' }, { owner: "o2", name: "n2", base: "dev", head: "h2" }]);
  assert.deepEqual(args.slice(0, 3), ["api", "graphql", "-f"]);
  const query = args[3];
  assert.ok(query.startsWith("query=query($o0:String!,$n0:String!,$b0:String!,$h0:String!,$o1:"));
  assert.ok(!query.includes("evil"));
  assert.ok(query.includes("p1:repository(owner:$o1,name:$n1){ref(qualifiedName:$b1){compare(headRef:$h1){behindBy}}}"));
  assert.ok(args.includes("b0=refs/heads/main") && args.includes("b1=refs/heads/dev") && args.includes('h0=x"){evil'));
});

test("parseBehind: a count per target, null where GitHub gave none or nothing sensible", () => {
  const text = JSON.stringify({ data: { p0: { ref: { compare: { behindBy: 3 } } }, p1: { ref: { compare: null } }, p2: null, p3: { ref: { compare: { behindBy: -1 } } } }, errors: [{}] });
  assert.deepEqual(parseBehind(text, 4), [3, null, null, null]);
  for (const bad of ["", "nope", "{}", "null", '{"data":null}']) assert.equal(parseBehind(bad, 2), null, bad);
});
