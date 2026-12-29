// Open pull requests by branch, from `gh pr list --json ...` and `gh pr checks --required`.
// Pure: the agents role runs gh and asks here what the answer means.

/** How long one folder's answer is kept before gh is asked again, ms. */
export const PR_REFRESH_MS = 2 * 60 * 1000;

/** The branch -> { number, isDraft, mergeable, reviewDecision } map in gh's JSON text; empty for anything that is not that list. A PR from a fork is left out: its branch name belongs to the fork, so `main` there is not yours. */
export function parsePrs(text) {
  const found = new Map();
  let list;
  try { list = JSON.parse(text); } catch { return found; }
  if (!Array.isArray(list)) return found;
  for (const pr of list) {
    if (typeof pr?.headRefName !== "string" || !Number.isInteger(pr.number) || pr.isCrossRepository === true || found.has(pr.headRefName)) continue;
    found.set(pr.headRefName, { number: pr.number, isDraft: pr.isDraft === true, mergeable: pr.mergeable ?? null, reviewDecision: pr.reviewDecision ?? null });
  }
  return found;
}

/** The label a row shows for a branch's open PR, or null. */
export const prLabel = (prs, branch) => (prs?.has(branch) ? `#${prs.get(branch).number}` : null);

/** The buckets (pass, fail, pending, skipping, cancel) in `gh pr checks --required --json bucket`, or null when the text is not that list. */
export function parseChecks(text) {
  let list;
  try { list = JSON.parse(text); } catch { return null; }
  return Array.isArray(list) ? list.map((check) => check?.bucket ?? null) : null;
}

const FAILED = new Set(["fail", "cancel"]);
const PASSED = new Set(["pass", "skipping"]);

/**
 * How a PR reads: "magenta" when the branch conflicts (outranks everything); "red" when a required
 * check failed; "green" when it is
 * not a draft, is approved, can merge and every required check passed (none required counts as
 * passed); "orange" when it is all that but still needs a review (`REVIEW_REQUIRED`); else "white",
 * which includes anything not known. Checks that are not required never
 * count: `buckets` is only the required ones, or null when they could not be read.
 */
export function prState(pr, buckets) {
  if (!pr) return "white";
  if (pr.mergeable === "CONFLICTING") return "magenta";
  if (buckets?.some((bucket) => FAILED.has(bucket))) return "red";
  const checked = Array.isArray(buckets) && buckets.every((bucket) => PASSED.has(bucket));
  if (pr.isDraft || pr.mergeable !== "MERGEABLE" || !checked) return "white";
  return pr.reviewDecision === "APPROVED" ? "green" : pr.reviewDecision === "REVIEW_REQUIRED" ? "orange" : "white";
}

/** Whether a folder asked at `asked` (ms, or undefined: never) is due again at `now`. */
export const prDue = (asked, now) => asked === undefined || now - asked >= PR_REFRESH_MS;

/** The folders to ask git about for an agent: the one its Claude hook labelled the terminal with (df.cwd) and the pane's own. */
export const workDirs = (pane, labels) => [...new Set([labels?.["df.cwd"], pane.cwd].filter(Boolean))];

/**
 * The folder an agent works in. The hook's label (df.cwd) is for a worktree Claude entered itself,
 * so it counts only while it is a worktree of the same repo as the pane's own folder
 * (`repos`: folder -> its git common dir, for the ones that are repos). Claude's shell can wander
 * into another repo or a plain folder; then the pane's folder stands.
 */
export function pickDir(pane, labels, repos) {
  const label = labels?.["df.cwd"] || null;
  const own = pane.cwd || null;
  if (!own) return label;
  return label && repos.get(label) && repos.get(label) === repos.get(own) ? label : own;
}
