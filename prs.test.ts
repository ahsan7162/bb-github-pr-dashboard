// Run: node --test prs.test.ts   (Node 22.18+ strips the types itself)
import assert from "node:assert/strict";
import { test } from "node:test";
import { FOCUS, leadBlocker, prSteps, saidByStops, nextMoves, storyOf, gist, commitsSinceReview, detailSteps, canMerge, detailBlockersOf, jiraHref, jiraPrefixes, jiraSite, linkJira, findingsPrompt, fixSubjects, subjectKey, projectFor, linkCandidates, isSetAside, mergeAlerts, nextCheckMinutes, parsePrsArgs, prForAgent, agentTarget, canSubmitReview, checkOf, canDeleteBranch, failedRunIds, jobIdOf, took, toJob, stepLog, checkMap, workflowJobs, filesHeadOid, fixPrompt, repoOfRemote, matchesSearch, commentRange, commentTarget, fullPatch, prFromUrl, rangeFromSelection, diffWatch, latestChecks, parsePatch, pushText, reviewEvents, seePr, snoozeUntil, stackOf, threadStatus, toDetail, toFiles, toList, toPr, toWatched, withDetails, type AgentThread, type Alert, type CheckDetail, type RawDetail, type RawPr, type RawWatchPr, type Thread, type Watched } from "./prs.ts";
import { detailsQuery, LIST_TABS, listQuery } from "./queries.ts";

test("every tab's request also asks which PRs name you; only open tabs load details", () => {
  for (const tab of LIST_TABS) assert.match(listQuery(tab), /askedYou: search\(query: "[^"]* user-review-requested:@me"/);
  assert.deepEqual(LIST_TABS.filter((tab) => detailsQuery(tab) === null), ["merged", "closed"]);
});

const base: RawPr = {
  id: "PR_1",
  number: 7,
  title: "Fix it",
  url: "https://github.com/o/r/pull/7",
  isDraft: false,
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-02T00:00:00Z",
  mergedAt: null,
  closedAt: null,
  repository: { nameWithOwner: "o/r" },
};

function rollup(state: string, nodes: object[] = []) {
  return { nodes: [{ commit: { statusCheckRollup: { state, contexts: { nodes } } } }] };
}

test("an approved PR with green CI has no blockers", () => {
  const pr = toPr({ ...base, reviewDecision: "APPROVED", mergeable: "MERGEABLE", commits: rollup("SUCCESS") });
  assert.equal(pr.ci, "passing");
  assert.deepEqual(pr.blockers, []);
});

test("every reason an open PR is stuck is listed, in order", () => {
  const pr = toPr({
    ...base,
    isDraft: true,
    mergeable: "CONFLICTING",
    reviewDecision: "CHANGES_REQUESTED",
    reviewThreads: { nodes: [{ isResolved: false }, { isResolved: true }, { isResolved: false }] },
    commits: rollup("FAILURE", [
      { __typename: "CheckRun", name: "build", conclusion: "FAILURE", detailsUrl: "https://ci/1" },
      { __typename: "CheckRun", name: "lint", conclusion: "SUCCESS", detailsUrl: null },
      { __typename: "StatusContext", context: "jenkins", state: "ERROR", targetUrl: null },
    ]),
  });
  assert.deepEqual(pr.failingChecks, [
    { name: "build", workflow: null, url: "https://ci/1" },
    { name: "jenkins", workflow: null, url: null },
  ]);
  assert.equal(pr.unresolvedThreads, 2);
  assert.deepEqual(pr.blockers, [
    "Draft",
    "Merge conflicts",
    "CI failing (2 checks)",
    "Changes requested",
    "2 unresolved comments",
  ]);
});

test("UNKNOWN mergeable, missing checks and pending CI", () => {
  assert.deepEqual(toPr({ ...base, mergeable: "UNKNOWN" }).blockers, []);
  assert.equal(toPr(base).ci, "none");
  const pending = toPr({ ...base, reviewDecision: "REVIEW_REQUIRED", commits: rollup("PENDING") });
  assert.deepEqual(pending.blockers, ["CI running", "Awaiting review"]);
});

test("merged PRs have no blockers and empty search nodes are dropped", () => {
  const list = toList({ issueCount: 2, nodes: [{ ...base, mergedAt: "2026-10-03T00:00:00Z", isDraft: true }, {}, null] });
  assert.equal(list.total, 2);
  assert.equal(list.items.length, 1);
  assert.deepEqual(list.items[0]!.blockers, []);
});

test("separately loaded fields join their PR in list order; a PR without them is dropped, not shown as ready", () => {
  const nodes = ["A", "B", "C"].map((id) => ({ ...base, id }));
  const list = toList(withDetails({ issueCount: 3, nodes: [...nodes, {}, null] }, [{ id: "C", mergeable: "CONFLICTING" }, null, { id: "A", reviewDecision: "REVIEW_REQUIRED" }]));
  assert.equal(list.total, 3);
  assert.deepEqual(list.items.map((p) => [p.id, p.blockers]), [["A", ["Awaiting review"]], ["C", ["Merge conflicts"]]]);
});

test("the files' commit comes from the first file that still exists; a deleted one links to the base", () => {
  const file = (status: string, ref: string) => ({ filename: "a b.ts", status, additions: 1, deletions: 0, contents_url: `https://api.github.com/repos/o/r/contents/a%20b.ts?ref=${ref}` });
  const [head, old] = ["a".repeat(40), "b".repeat(40)];
  assert.equal(filesHeadOid([file("removed", old), file("modified", head)]), head);
  assert.equal(filesHeadOid([file("removed", old)]), null);
  assert.equal(filesHeadOid([]), null);
});

test("failed checks wait twice as long each time, up to an hour, and never less than your setting", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 50].map((n) => nextCheckMinutes(5, n)), [5, 10, 20, 40, 60, 60]);
  assert.equal(nextCheckMinutes(60, 3), 60);
});

test("only this repo's GitHub Actions jobs have steps to read", () => {
  assert.equal(jobIdOf("o/r", "https://github.com/O/r/actions/runs/12/job/34?pr=5"), "34");
  for (const url of ["https://github.com/other/r/actions/runs/12/job/34", "https://github.com/o/r/actions/runs/12", "https://ci.example.com/job/34", null]) assert.equal(jobIdOf("o/r", url), null);
});

test("how long a check took", () => {
  const at = (s: number) => new Date(Date.UTC(2026, 0, 1) + s * 1000).toISOString();
  assert.deepEqual([35, 252, 3780].map((s) => took(at(0), at(s))), ["35s", "4m 12s", "1h 3m"]);
  assert.equal(took(at(1), at(0)), "0s"); // GitHub ends a skipped job before it starts
  assert.equal(took(at(0), null), null);
});

test("a job's log is cut into its steps, at each step's opening line", () => {
  const step = (number: number, name: string, second: number, conclusion: string | null = "success", status = "completed") =>
    ({ number, name, status, conclusion, started_at: conclusion === "skipped" ? null : `2026-01-01T10:00:0${second}Z`, completed_at: null });
  const job = toJob({ status: "completed", started_at: null, completed_at: null, steps: [
    step(1, "Set up job", 0), step(2, "Checkout", 1), step(3, "Lint", 2, "skipped"), step(4, "Test", 2, "failure"), step(7, "Post Checkout", 3), step(8, "Complete job", 3),
  ] });
  assert.deepEqual(job.steps.map((s) => s.status), ["passing", "passing", "skipped", "failing", "passing", "passing"]);
  const t = (second: string, text: string) => `2026-01-01T10:00:0${second}00000Z ${text}`;
  const log = "\uFEFF" + [
    t("0.10", "Current runner version"), t("1.20", "end of set up"), t("1.30", "##[group]Run actions/checkout@v4"), t("1.31", "##[endgroup]"),
    // The checkout still prints in the second the tests start.
    t("2.05", "HEAD is now at 1a2b"), t("2.40", "##[group]Run npm test"), t("2.41", "[command]npm test"), t("2.50", "\x1b[31m1 failed\x1b[0m"), "  a line without a time",
    t("2.60", "10%\r100%"), t("3.10", "##[error]Process completed with exit code 1."), t("3.20", "Post job cleanup."), t("3.90", "Cleaning up orphan processes"),
  ].join("\n") + "\n";
  const text = (n: number) => stepLog(log, job.steps, n).map((l) => l.text);
  assert.deepEqual(text(1), ["Current runner version", "end of set up"]);
  assert.deepEqual(text(2), ["Run actions/checkout@v4", "HEAD is now at 1a2b"]);
  assert.deepEqual(stepLog(log, job.steps, 4), [
    { kind: "head", text: "Run npm test" }, { kind: "command", text: "npm test" }, { kind: "text", text: "1 failed" }, { kind: "text", text: "  a line without a time" },
    { kind: "text", text: "100%" }, { kind: "error", text: "Process completed with exit code 1." },
  ]);
  assert.deepEqual(text(7), ["Post job cleanup."]);
  assert.deepEqual(text(8), ["Cleaning up orphan processes"]);
  assert.deepEqual([text(3), text(99)], [[], []]);
  assert.deepEqual(toJob({ status: "in_progress", started_at: null, completed_at: null, steps: [step(1, "a", 0), step(2, "b", 1, null, "in_progress"), step(3, "c", 1, null, "queued")] }).steps.map((s) => s.status), ["passing", "pending", "waiting"]);
});

test("containers start and stop at their own lines, not in the step before", () => {
  const step = (number: number, name: string, second: number) => ({ number, name, status: "completed", conclusion: "success", started_at: `2026-01-01T10:00:0${second}Z`, completed_at: null });
  const job = toJob({ status: "completed", started_at: null, completed_at: null, steps: [step(1, "Set up runner", 0), step(2, "Initialize containers", 1), step(3, "Test", 2), step(4, "Stop containers", 3)] });
  const log = ["0.1Z A job started hook has been configured", "1.1Z still the hook", "1.2Z ##[group]Run '/k8s/index.js'", "2.1Z ##[group]Run npm test", "3.1Z still the tests", "3.2Z Stop and remove container: x"].map((l) => `2026-01-01T10:00:0${l}`).join("\n");
  assert.deepEqual([1, 2, 3, 4].map((n) => stepLog(log, job.steps, n).at(-1)!.text), ["still the hook", "Run '/k8s/index.js'", "still the tests", "Stop and remove container: x"]);
});

test("a workflow file's jobs and what each waits for", () => {
  const yaml = `name: CI
on:
  push:
    jobs: no
jobs:
  # a comment
  detect:
    runs-on: ubuntu-latest
    steps:
      - name: not the job's name
        run: |
          needs: nothing
  "test":
    name: 'Test \${{ matrix.os }}' # quoted
    needs: detect
  lint:
    needs: [detect,
      "test"]
  ship:
    needs:
    - lint
    - 'test'
    name: Ship it
env:
  not_a_job: 1
`;
  const want = [
    { id: "detect", name: null, needs: [] },
    { id: "test", name: "Test ${{ matrix.os }}", needs: ["detect"] },
    { id: "lint", name: null, needs: ["detect", "test"] },
    { id: "ship", name: "Ship it", needs: ["lint", "test"] },
  ];
  assert.deepEqual(workflowJobs(yaml), want);
  assert.deepEqual(workflowJobs(yaml.replaceAll("\n", "\r\n")), want);
  assert.deepEqual(workflowJobs("not a workflow"), []);
});

test("checks as a map: jobs after what they waited for, copies in one node, single checks together", () => {
  const check = (name: string, file: string | null, status: CheckDetail["status"] = "passing", runLive = false): CheckDetail =>
    ({ name, workflow: file, file, runLive, isRequired: false, status, conclusion: null, startedAt: null, completedAt: null, url: null, title: null, summary: null, annotations: [] });
  const job = (id: string, needs: string[] = [], name: string | null = null) => ({ id, name, needs });
  const ci = [job("detect"), job("test", ["detect"], "Test v${{ matrix.os }}"), job("lint", ["detect"]), job("ship", ["detect", "test", "lint"]), job("docs"), job("call", ["ship"])];
  const own = [check("Test vmac", "ci"), check("Test vlinux (x)", "ci", "failing"), check("detect", "ci"), check("lint", "ci"), check("ship (eu, us", "ci"), check("docs", "ci"), check("call / inner / deep", "ci")];
  const lanes = checkMap([check("snyk", null), check("scan", "other"), check("a", "ok"), check("b", "ok"), ...own], { ci });
  assert.deepEqual(lanes.map((l) => [l.key, l.title, l.linked.length, l.loose.length, l.cols, l.rows]), [["ci", "ci", 5, 1, 4, 2], ["ok", "ok", 0, 2, 0, 0], ["alone", null, 0, 2, 0, 0]]);
  const at = Object.fromEntries(lanes[0]!.linked.map((n) => [n.key, [n.name, n.status, n.checks.length, n.col, n.row, n.needs.join()]]));
  assert.deepEqual(at, {
    detect: ["detect", "passing", 1, 0, 0.5, ""],
    test: ["Test", "failing", 2, 1, 0, "detect"],
    lint: ["lint", "passing", 1, 1, 1, "detect"],
    ship: ["ship (eu, us", "passing", 1, 2, 0.5, "test,lint"], // detect is already behind both
    call: ["call / inner / deep", "passing", 1, 3, 0.5, "ship"],
  });
  // A job still to come shows while the run goes on, but not when a check fits no job: it could be that one.
  const live = (extra: CheckDetail[]) => checkMap([check("detect", "ci", "pending", true), ...extra], { ci: ci.slice(0, 2) })[0]!;
  assert.deepEqual(live([]).linked.map((n) => [n.key, n.status]), [["detect", "pending"], ["test", "waiting"]]);
  assert.deepEqual(live([check("renamed", "ci")]).loose.map((n) => n.name), ["detect", "renamed"]);
  assert.deepEqual(checkMap([check("detect", "ci", "pending", true), check("docs", "ci")], { ci }, 1)[0]!.linked, []); // cut at 100 checks: the rest may have run
  // A line that skips a column gets a free place there, and the hover path runs through it.
  const skip = checkMap(["build", "test", "lint", "ship"].map((n) => check(n, "x")), { x: [job("build"), job("test", ["build"]), job("lint"), job("ship", ["test", "lint"])] })[0]!;
  assert.deepEqual(skip.linked.filter((n) => n.col === 1).map((n) => [n.name, !!n.passes, n.row, n.needs.join()]), [["test", false, 0, "build"], ["lint", true, 1, "lint"]]);
  assert.equal(skip.linked.find((n) => n.key === "ship")!.needs.length, 2);
  // A file that names itself in circles still ends.
  assert.equal(checkMap([check("a", "x"), check("b", "x")], { x: [job("a", ["b"]), job("b", ["a"])] }).length, 1);
});

test("a check names its pipeline: the Actions workflow, else the CI app", () => {
  const run = checkOf({
    __typename: "CheckRun",
    name: "test / unit",
    status: "COMPLETED",
    conclusion: "CANCELLED",
    detailsUrl: "https://ci/9",
    checkSuite: { app: { name: "GitHub Actions" }, workflowRun: { workflow: { name: "CI" } } },
    annotations: { nodes: [{ message: "boom", path: "a.go", annotationLevel: "FAILURE", location: { start: { line: 3 } } }] },
  });
  assert.equal(run.workflow, "CI");
  assert.equal(run.status, "failing");
  assert.deepEqual(run.annotations, [{ path: "a.go", line: 3, level: "FAILURE", message: "boom" }]);
  const jenkins = checkOf({ __typename: "CheckRun", name: "build", status: "IN_PROGRESS", conclusion: null,
    checkSuite: { app: { name: "Jenkins" }, workflowRun: null } });
  assert.equal(jenkins.workflow, "Jenkins");
  assert.equal(jenkins.status, "pending");
  assert.equal(checkOf({ __typename: "CheckRun", name: "x", status: "COMPLETED", conclusion: "SKIPPED" }).status, "skipped");
});

const me = { login: "me" };
const c = (login: string, at: string) => ({ author: { login }, body: `${login} says`, createdAt: at, url: `u/${at}` });
const rawDetail: RawDetail = {
  number: 1, title: "T", url: "https://github.com/o/r/pull/1", isDraft: false, state: "OPEN",
  createdAt: "2026-10-01T00:00:00Z", body: "Description", author: me, headRefName: "feat", baseRefName: "main",
  reviewDecision: "CHANGES_REQUESTED", mergeable: "MERGEABLE", repository: { nameWithOwner: "o/r" },
  reviewThreads: { nodes: [
    { isResolved: true, isOutdated: false, viewerCanUnresolve: true, path: "a.go", line: 1, originalLine: 1, resolvedBy: me,
      comments: { nodes: [c("rev", "2026-10-02T00:00:00Z"), c("me", "2026-10-03T00:00:00Z")] } },
    { isResolved: false, isOutdated: true, path: "b.go", line: null, originalLine: 7, resolvedBy: null,
      comments: { nodes: [c("rev", "2026-10-02T00:00:00Z"), c("me", "2026-10-03T00:00:00Z")] } },
    { isResolved: false, isOutdated: false, viewerCanUnresolve: true, path: "c.go", line: 4, originalLine: 4, resolvedBy: null,
      comments: { nodes: [{ ...c("rev", "2026-10-02T00:00:00Z"), diffHunk: "@@ x\n-a\n+b" }] } },
  ] },
  comments: { nodes: [c("bot", "2026-10-05T00:00:00Z")] },
  reviews: { nodes: [
    { author: { login: "rev" }, state: "COMMENTED", body: "", submittedAt: "2026-10-02T00:00:00Z", url: "r1" },
    { author: { login: "rev" }, state: "CHANGES_REQUESTED", body: "", submittedAt: "2026-10-04T00:00:00Z", url: "r2" },
  ] },
  commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [
    { __typename: "StatusContext", context: "ok", state: "SUCCESS" },
    { __typename: "StatusContext", context: "bad", state: "FAILURE", description: "tests failed" },
  ] } } } }] },
};

test("detail: unresolved threads first, who has the last word, and the timeline", () => {
  const d = toDetail(rawDetail);
  assert.deepEqual(d.threads.map((t) => [t.path, t.isResolved, t.awaitingReply]), [
    ["b.go", false, false], // I replied last
    ["c.go", false, true], // reviewer is waiting on me
    ["a.go", true, false],
  ]);
  assert.equal(d.threads[0]!.line, 7); // outdated: falls back to the original line
  assert.equal(d.threads[1]!.diffHunk, "@@ x\n-a\n+b");
  // The permission that matters follows the state: resolve while open, unresolve once resolved.
  assert.deepEqual(d.threads.map((t) => t.canToggleResolved), [false, false, true]);
  // Description, the CHANGES_REQUESTED review, then the comment; the bare COMMENTED review is dropped.
  assert.deepEqual(d.timeline.map((t) => [t.author, t.reviewState]), [
    ["me", null],
    ["rev", "CHANGES_REQUESTED"],
    ["bot", null],
  ]);
  assert.deepEqual(d.checks.map((k) => [k.name, k.status, k.title]), [
    ["bad", "failing", "tests failed"],
    ["ok", "passing", null],
  ]);
});

test("detail: the PR page builds its own blockers, so its Refresh updates them", () => {
  assert.deepEqual(detailBlockersOf(toDetail(rawDetail)), ["CI failing (1 check)", "Changes requested", "2 unresolved comments"]);
  assert.deepEqual(detailBlockersOf(toDetail({ ...rawDetail, state: "MERGED" })), []);
});

test("a run cancelled by a newer, passing run of the same job is not a failure", () => {
  const suite = { app: { name: "GitHub Actions" }, workflowRun: { workflow: { name: "CI" } } };
  const contexts = [
    { __typename: "CheckRun", name: "test / unit", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-10-02T00:00:00Z", checkSuite: suite },
    { __typename: "CheckRun", name: "test / unit", status: "COMPLETED", conclusion: "CANCELLED", startedAt: "2026-10-01T00:00:00Z", checkSuite: suite },
    { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "FAILURE", startedAt: "2026-10-01T00:00:00Z", checkSuite: suite },
  ];
  assert.deepEqual(latestChecks(contexts).map((c) => [c.name, c.status]), [
    ["test / unit", "passing"],
    ["lint", "failing"],
  ]);
  const pr = toPr({ ...base, commits: rollup("FAILURE", contexts.slice(0, 2)) });
  assert.equal(pr.ci, "passing");
  assert.deepEqual(pr.failingChecks, []);
});

// ---- watcher ----

const who = (login: string, at: string, type = "User") => ({ author: { __typename: type, login }, createdAt: at, url: `c/${login}/${at}` });
const run = (name: string, conclusion: string, startedAt: string) => ({
  __typename: "CheckRun", name, status: "COMPLETED", conclusion, startedAt,
  checkSuite: { app: { name: "GitHub Actions" }, workflowRun: { workflow: { name: "CI" } } },
});
const rawWatch = (over: Partial<RawWatchPr> = {}): RawWatchPr => ({
  id: "PR_9", number: 9, title: "Add retries", url: "https://github.com/o/r/pull/9", author: { login: "me" },
  repository: { nameWithOwner: "o/r" }, comments: { nodes: [] }, reviews: { nodes: [] }, reviewThreads: { nodes: [] },
  commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [] } } } }] }, ...over,
});

test("watch: newest comment by someone else, skipping me, bots and ignored people", () => {
  const w = toWatched(rawWatch({
    comments: { nodes: [who("sam", "2026-10-02T00:00:00Z"), who("me", "2026-10-05T00:00:00Z")] },
    reviews: { nodes: [{ author: { __typename: "User", login: "priya" }, submittedAt: "2026-10-03T00:00:00Z", url: "r" }] },
    reviewThreads: { nodes: [{ comments: { nodes: [who("ci-helper", "2026-10-06T00:00:00Z"), who("dependabot", "2026-10-07T00:00:00Z", "Bot")] } }] },
  }), new Set(["ci-helper"]));
  assert.deepEqual(w.lastComment, { author: "priya", at: "2026-10-03T00:00:00Z", url: "r" });
});

test("watch: failing jobs use the latest run, so a superseded failure is ignored", () => {
  const w = toWatched(rawWatch({ commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [
    run("unit", "CANCELLED", "2026-10-01T00:00:00Z"), run("unit", "SUCCESS", "2026-10-02T00:00:00Z"), run("lint", "FAILURE", "2026-10-02T00:00:00Z"),
  ] } } } }] } }), new Set());
  assert.deepEqual(w.failing, ["CI › lint"]);
});

const pr = (over: Partial<Watched> = {}): Watched => ({ id: "PR_9", repo: "o/r", number: 9, title: "Add retries", url: "u", failing: [], lastComment: null, ...over });
const on = { ci: true, comments: true };
const T = "2026-10-10T00:00:00Z";

test("watch: the first poll only records a baseline", () => {
  const { alerts, next } = diffWatch(null, [pr({ failing: ["CI › unit"], lastComment: { author: "sam", at: T, url: "c" } })], T, on);
  assert.deepEqual(alerts, []);
  assert.deepEqual(next, { PR_9: { failing: ["CI › unit"], lastCommentAt: T } });
});

test("watch: alerts once when a job starts failing, and again only for a new job", () => {
  const first = diffWatch({ PR_9: { failing: [], lastCommentAt: null } }, [pr({ failing: ["CI › unit"] })], T, on);
  assert.deepEqual(first.alerts.map((a) => [a.kind, a.headline, a.detail]), [["ci", "CI failing · o/r#9", "CI › unit — Add retries"]]);
  assert.deepEqual(diffWatch(first.next, [pr({ failing: ["CI › unit"] })], T, on).alerts, []);
  const more = diffWatch(first.next, [pr({ failing: ["CI › unit", "CI › lint"] })], T, on);
  assert.deepEqual(more.alerts.map((a) => a.detail), ["CI › lint — Add retries"]);
});

test("watch: a newer comment alerts; an old one, a disabled kind or a brand-new PR's history does not", () => {
  const prev = { PR_9: { failing: [], lastCommentAt: "2026-10-01T00:00:00Z" } };
  const c = { author: "sam", at: "2026-10-02T00:00:00Z", url: "c" };
  assert.deepEqual(diffWatch(prev, [pr({ lastComment: c })], T, on).alerts.map((a) => a.headline), ["sam commented · o/r#9"]);
  assert.deepEqual(diffWatch(prev, [pr({ lastComment: { ...c, at: "2026-10-01T00:00:00Z" } })], T, on).alerts, []);
  assert.deepEqual(diffWatch(prev, [pr({ lastComment: c, failing: ["CI › unit"] })], T, { ci: false, comments: false }).alerts, []);
  // A PR not in the previous snapshot: CI counts, its existing comments do not.
  const fresh = diffWatch({}, [pr({ lastComment: c, failing: ["CI › unit"] })], T, on);
  assert.deepEqual(fresh.alerts.map((a) => a.kind), ["ci"]);
});

test("push: one alert keeps its own text; several from one check become one summary", () => {
  const { alerts } = diffWatch({}, [pr({ failing: ["CI › unit"] }), pr({ id: "PR_10", number: 10, failing: ["CI › lint"] })], T, on);
  assert.deepEqual(pushText(alerts.slice(0, 1)), { title: "CI failing · o/r#9", body: "CI › unit — Add retries" });
  assert.deepEqual(pushText(alerts), { title: "2 new PR alerts", body: "CI failing · o/r#9\nCI failing · o/r#10" });
});

// ---- stacks, thread status, files ----

test("stacks: a PR based on another PR's branch is stacked; the default branch never is", () => {
  const parent = { number: 2284, title: "Usecase", url: "u" };
  const repo = { nameWithOwner: "o/r", defaultBranchRef: { name: "master" } };
  assert.deepEqual(stackOf({ baseRefName: "feat/usecase", repository: repo, baseRef: { associatedPullRequests: { nodes: [parent] } } }),
    { onDefaultBranch: false, stackedOn: parent });
  // GitHub links master to an unrelated PR (seen live as #393); it must not count as a parent.
  assert.deepEqual(stackOf({ baseRefName: "master", repository: repo, baseRef: { associatedPullRequests: { nodes: [{ ...parent, number: 393 }] } } }),
    { onDefaultBranch: true, stackedOn: null });
  // Parent merged and its branch deleted: still not on the default branch, but no parent PR.
  assert.deepEqual(stackOf({ baseRefName: "feat/usecase", repository: repo, baseRef: null }), { onDefaultBranch: false, stackedOn: null });
  const stacked = toPr({ ...base, baseRefName: "feat/usecase", repository: repo, baseRef: { associatedPullRequests: { nodes: [parent] } } });
  assert.deepEqual(stacked.blockers, ["Stacked on #2284"]);
});

test("thread status depends on who is looking", () => {
  const t = (awaitingReply: boolean, isResolved = false) => ({ ...toDetail(rawDetail).threads[0]!, awaitingReply, isResolved });
  assert.equal(threadStatus(t(true), "me", "me"), "waiting-on-you");
  assert.equal(threadStatus(t(false), "me", "me"), "you-replied");
  assert.equal(threadStatus(t(true), "rev", "me"), "waiting-on-author");
  assert.equal(threadStatus(t(false), "rev", "me"), "author-replied");
  assert.equal(threadStatus(t(true, true), "rev", "me"), "resolved");
  assert.equal(toDetail(rawDetail, "rev").viewer, "rev");
});

test("files: your Viewed tick, or none when GitHub did not send it", () => {
  const f = (filename: string) => ({ filename, status: "modified", additions: 1, deletions: 0 });
  assert.deepEqual(
    toFiles([f("a"), f("b"), f("c")], [{ path: "b", viewerViewedState: "DISMISSED" }, { path: "a", viewerViewedState: "VIEWED" }]).map((x) => x.viewed),
    ["VIEWED", "DISMISSED", null],
  );
});

test("files: renames keep the old path; binary and huge patches have no diff", () => {
  assert.deepEqual(toFiles([
    { filename: "src/new.ts", previous_filename: "src/old.ts", status: "renamed", additions: 1, deletions: 1, patch: "@@ -1 +1 @@\n-a\n+b" },
    { filename: "logo.png", status: "added", additions: 0, deletions: 0 },
    { filename: "big.json", status: "modified", additions: 9, deletions: 9, patch: "x".repeat(200_001) },
  ]).map((f) => [f.path, f.previousPath, f.patch === null ? null : "patch"]), [
    ["src/new.ts", "src/old.ts", "patch"],
    ["logo.png", null, null],
    ["big.json", null, null],
  ]);
});

test("alerts: a PR GitHub leaves out of one check is remembered; one that closed is not", () => {
  const seen = { PR_9: { failing: ["CI › unit"], lastCommentAt: "2026-10-01T00:00:00Z" } };
  const back = pr({ failing: ["CI › unit"], lastComment: { author: "sam", at: "2026-10-02T00:00:00Z", url: "c" } });
  const gap = diffWatch(seen, [], T, on, true).next;
  // The old failure stays quiet; the comment made in the gap is announced.
  assert.deepEqual(diffWatch(gap, [back], T, on).alerts.map((a) => a.kind), ["comment"]);
  assert.deepEqual(diffWatch(seen, [], T, on).next, {});
});

test("alerts: opening a PR clears only its own, so its next one notifies again", () => {
  const a = (id: string, number: number, seen = false): Alert => ({
    id, kind: "ci", repo: "o/r", number, url: "", headline: id, detail: "", at: id, seen,
  });
  const stored = seePr([a("1", 1), a("2", 2)], { repo: "o/r", number: 1 })!;
  assert.deepEqual(stored.map((x) => x.seen), [true, false]);
  const next = mergeAlerts(stored, [a("3", 1), a("4", 2)]);
  assert.deepEqual(next.notify.map((x) => x.number), [1]);
  assert.equal(seePr(stored, { repo: "o/r", number: 1 }), null);
});

test("done hides until new activity; a snooze until its time, whatever happens", () => {
  const at = Date.parse("2026-12-24T10:00:00Z");
  const done = { updatedAt: "2026-12-24T09:00:00Z", until: null };
  assert.equal(isSetAside({ updatedAt: "2026-12-24T09:00:00Z" }, done, at), true);
  assert.equal(isSetAside({ updatedAt: "2026-12-24T09:00:01Z" }, done, at), false);
  assert.equal(isSetAside({ updatedAt: "2026-12-24T09:00:00Z" }, undefined, at), false);
  const snoozed = { ...done, until: "2026-12-24T11:00:00Z" };
  assert.equal(isSetAside({ updatedAt: "2026-12-24T10:30:00Z" }, snoozed, at), true);
  assert.equal(isSetAside({ updatedAt: "2026-12-24T09:00:00Z" }, snoozed, at + 3_600_000), false);
  const local = (d: Date) => [d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()];
  assert.deepEqual(local(snoozeUntil("tomorrow", new Date(2026, 11, 31, 22, 15))), [1, 1, 9, 0]);
  assert.deepEqual(local(snoozeUntil("monday", new Date(2026, 11, 24, 8))), [12, 28, 9, 0]); // a Thursday
  assert.deepEqual(local(snoozeUntil("monday", new Date(2026, 11, 28, 8))), [1, 4, 9, 0]); // a Monday
  assert.deepEqual(local(snoozeUntil("monday", new Date(2026, 11, 27, 8))), [12, 28, 9, 0]); // a Sunday
});

test("alerts: one waiting per PR, and no second notice until you looked", () => {
  const a = (id: string, number: number, at: string, over: Partial<Alert> = {}): Alert => ({
    id, kind: "comment", repo: "o/r", number, url: "", headline: id, detail: "Title", at, seen: false, ...over,
  });
  const first = mergeAlerts([], [a("c1", 1, "1"), a("ci1", 1, "1", { kind: "ci" }), a("c2", 2, "1")]);
  assert.deepEqual(first.notify.map((x) => [x.headline, x.count]), [["ci1", 2], ["c2", 1]]);
  const second = mergeAlerts(first.alerts, [a("c3", 1, "2")]);
  assert.deepEqual(second.notify, []);
  assert.deepEqual(second.alerts.map((x) => [x.headline, x.at, x.count]), [["ci1", "2", 3], ["c2", "1", 1]]);
  assert.match(pushText(second.alerts.slice(0, 1)).body, /and 2 more updates$/);
  const looked = second.alerts.map((x) => ({ ...x, seen: true }));
  const third = mergeAlerts(looked, [a("c4", 1, "3")]);
  assert.deepEqual(third.notify.map((x) => [x.headline, x.count]), [["c4", 1]]);
  assert.equal(third.alerts.length, 3);
  assert.deepEqual(mergeAlerts(third.alerts, [a("c4", 1, "3")]), { alerts: third.alerts, notify: [] });
});

// ---- reviewing ----

test("patch: line numbers across hunks, deletions, no-newline markers and a trailing newline", () => {
  const rows = parsePatch([
    "@@ -1,3 +1,3 @@",
    " keep",
    "-old a",
    "-old b",
    "+new a",
    "\\ No newline at end of file",
    "@@ -10 +10,2 @@ fn()",
    " ctx",
    "+added",
    "",
  ].join("\n"));
  assert.deepEqual(rows.map((r) => [r.kind, r.oldLine, r.newLine]), [
    ["hunk", null, null],
    ["ctx", 1, 1],
    ["del", 2, null],
    ["del", 3, null],
    ["add", null, 2],
    ["hunk", null, null],
    ["ctx", 10, 10],
    ["add", null, 11],
  ]);
  assert.deepEqual(rows.map(commentTarget), [
    null, { side: "RIGHT", line: 1 }, { side: "LEFT", line: 2 }, { side: "LEFT", line: 3 }, { side: "RIGHT", line: 2 },
    null, { side: "RIGHT", line: 10 }, { side: "RIGHT", line: 11 },
  ]);
});

test("review rules: no approving your own PR; changes need a reason; comment needs text or line comments", () => {
  assert.deepEqual(reviewEvents("me", "me"), ["COMMENT"]);
  assert.deepEqual(reviewEvents("me", "sam"), ["COMMENT", "APPROVE", "REQUEST_CHANGES"]);
  assert.equal(canSubmitReview("APPROVE", "", 0), true);
  assert.equal(canSubmitReview("REQUEST_CHANGES", "  ", 3), false);
  assert.equal(canSubmitReview("REQUEST_CHANGES", "Fix the cap", 0), true);
  assert.equal(canSubmitReview("COMMENT", "", 0), false);
  assert.equal(canSubmitReview("COMMENT", "", 2), true);
});

test("detail: your pending review and its draft threads are recognised", () => {
  const raw = structuredClone(rawDetail);
  raw.pendingReview = { nodes: [{ id: "PRR_pending" }] };
  raw.reviewThreads.nodes[2]!.diffSide = "LEFT";
  (raw.reviewThreads.nodes[2]!.comments.nodes[0] as { state?: string }).state = "PENDING";
  const d = toDetail(raw, "me");
  assert.equal(d.pendingReviewId, "PRR_pending");
  const draft = d.threads.find((t) => t.path === "c.go")!;
  assert.deepEqual([draft.isPending, draft.side], [true, "LEFT"]);
  assert.equal(d.threads.filter((t) => t.isPending).length, 1);
});


test("multi-line range: ordered, anchored on the last row, kept inside one hunk", () => {
  const rows = parsePatch(["@@ -1,3 +1,3 @@", " keep", "-old", "+new", "@@ -10 +10 @@", " later"].join("\n"));
  // rows: 0 hunk, 1 ctx(1/1), 2 del(old 2), 3 add(new 2), 4 hunk, 5 ctx(10/10)
  assert.deepEqual(commentRange(rows, 3, 1), { side: "RIGHT", line: 2, start: { side: "RIGHT", line: 1 } });
  assert.deepEqual(commentRange(rows, 2, 3), { side: "RIGHT", line: 2, start: { side: "LEFT", line: 2 } });
  assert.deepEqual(commentRange(rows, 1, 1), { side: "RIGHT", line: 1, start: null });
  assert.equal(commentRange(rows, 3, 5), null); // crosses a hunk header
  assert.equal(commentRange(rows, 0, 1), null); // a hunk header is not a line
});

test("detail: a multi-line thread keeps its first line", () => {
  const raw = structuredClone(rawDetail);
  raw.reviewThreads.nodes[1]!.startLine = 4;
  assert.equal(toDetail(raw).threads.find((t) => t.path === "b.go")!.startLine, 4);
});

test("viewer selection maps to a GitHub range, in either order, inside one hunk", () => {
  const rows = parsePatch(["@@ -1,3 +1,3 @@", " keep", "-old", "+new", "@@ -10 +10 @@", " later"].join("\n"));
  assert.deepEqual(rangeFromSelection(rows, { start: 2, side: "additions", end: 2 }), { side: "RIGHT", line: 2, start: null });
  assert.deepEqual(rangeFromSelection(rows, { start: 2, side: "deletions", end: 2, endSide: "additions" }),
    { side: "RIGHT", line: 2, start: { side: "LEFT", line: 2 } });
  // Dragged upward: still ordered top to bottom.
  assert.deepEqual(rangeFromSelection(rows, { start: 2, side: "additions", end: 1 }), { side: "RIGHT", line: 2, start: { side: "RIGHT", line: 1 } });
  // A context line picked on the old side still anchors where GitHub expects.
  assert.deepEqual(rangeFromSelection(rows, { start: 1, side: "deletions", end: 1 }), { side: "RIGHT", line: 1, start: null });
  assert.equal(rangeFromSelection(rows, { start: 1, side: "additions", end: 10 }), null); // crosses a hunk
  assert.equal(rangeFromSelection(rows, { start: 99, side: "additions", end: 99 }), null); // not in the patch
});

test("full patch: git headers for modified, added, removed and renamed files", () => {
  const hunk = "@@ -1 +1 @@\n-a\n+b";
  assert.equal(fullPatch({ path: "s/x.ts", previousPath: null, status: "modified", patch: hunk }),
    "diff --git a/s/x.ts b/s/x.ts\n--- a/s/x.ts\n+++ b/s/x.ts\n" + hunk);
  assert.match(fullPatch({ path: "n.ts", previousPath: null, status: "added", patch: hunk }), /^diff --git a\/n.ts b\/n.ts\n--- \/dev\/null\n\+\+\+ b\/n.ts\n/);
  assert.match(fullPatch({ path: "o.ts", previousPath: null, status: "removed", patch: hunk }), /\n--- a\/o.ts\n\+\+\+ \/dev\/null\n/);
  assert.match(fullPatch({ path: "new.ts", previousPath: "old.ts", status: "renamed", patch: hunk }), /^diff --git a\/old.ts b\/new.ts\n--- a\/old.ts\n\+\+\+ b\/new.ts\n/);
});

test("search matches every word across title, number, repo, author and blockers", () => {
  const pr = { ...toPr({ ...base, author: { login: "priya-n" } } as RawPr), blockers: ["CI failing (1 check)"] };
  assert.equal(matchesSearch(pr, ""), true);
  assert.equal(matchesSearch(pr, "  "), true);
  assert.equal(matchesSearch(pr, "fix"), true);
  assert.equal(matchesSearch(pr, "#7"), true);
  assert.equal(matchesSearch(pr, "o/r PRIYA"), true);
  assert.equal(matchesSearch(pr, "failing fix"), true);
  assert.equal(matchesSearch(pr, "fix #8"), false);
  assert.equal(matchesSearch(pr, "sam"), false);
});

test("only a plain github.com PR link opens in My PRs", () => {
  assert.deepEqual(prFromUrl("https://github.com/acme/my.repo_1/pull/42"), { repo: "acme/my.repo_1", number: 42 });
  assert.deepEqual(prFromUrl("https://github.com/o/r/pull/42/?w=1"), { repo: "o/r", number: 42 });
  for (const href of [
    "https://github.com/o/r/pull/42#issuecomment-1",
    "https://github.com/o/r/pull/42/files",
    "https://github.com/o/r/issues/42",
    "https://github.example.com/o/r/pull/42",
    "http://github.com/o/r/pull/42",
    "https://github.com/o/r/pull/0",
    "https://github.com/o%2Fx/r/pull/42",
    "/plugins/bb-github-pr-dashboard/prs/o/r/42",
    "not a url",
  ]) {
    assert.equal(prFromUrl(href), null, href);
  }
});

const fixPr = { url: "https://github.com/o/r/pull/7", repo: "o/r", headRefName: "feat/x" };

test("fix prompt for a review thread: where, who, every reply, and a fence the bot's code block cannot close", () => {
  const thread: Thread = {
    id: "T1", path: "deploy/service.yaml", side: "LEFT", startLine: 98, line: 100, isPending: false,
    isResolved: false, isOutdated: false, resolvedBy: null, canToggleResolved: false, diffHunk: null, awaitingReply: true,
    comments: [
      { author: "review-helper[bot]", avatarUrl: null, body: "Use a list:\n```yaml\na: [1]\n```", createdAt: "", url: "https://github.com/o/r/pull/7#c1" },
      { author: "me", avatarUrl: null, body: "Why?", createdAt: "", url: "https://github.com/o/r/pull/7#c2" },
    ],
  };
  const prompt = fixPrompt(fixPr, { kind: "thread", thread });
  assert.match(prompt, /^Pull request https:\/\/github\.com\/o\/r\/pull\/7 \(o\/r, branch `feat\/x`\)\./);
  assert.match(prompt, /In `deploy\/service\.yaml` at lines 98–100 \(a line of the old version\) — review comment from @review-helper\[bot\] \(https:\/\/github\.com\/o\/r\/pull\/7#c1\):\n````\nUse a list:\n```yaml\na: \[1\]\n```\n````/);
  assert.match(prompt, /Reply from @me:\n```\nWhy\?\n```/);
});

test("fix prompt for a failed job: its pipeline, errors and logs", () => {
  const prompt = fixPrompt(fixPr, {
    kind: "check",
    check: {
      name: "test", workflow: "CI", status: "failing", conclusion: "TIMED_OUT", url: "https://ci/1", title: null, summary: "ignored",
      annotations: [{ path: "a.ts", line: 3, level: "FAILURE", message: "boom" }],
    },
  });
  assert.match(prompt, /The CI job "CI \/ test" failed \(timed out\)\./);
  assert.match(prompt, /Errors from the run:\n```\na\.ts:3 FAILURE: boom\n```/);
  assert.match(prompt, /Logs: https:\/\/ci\/1/);
  assert.doesNotMatch(prompt, /ignored/);
});

test("repo of a git remote, https or ssh, any case", () => {
  assert.equal(repoOfRemote("https://github.com/Acme/Payments-Live.git"), "acme/payments-live");
  assert.equal(repoOfRemote("git@github.com:o/r.js.git"), "o/r.js");
  assert.equal(repoOfRemote("https://gitlab.com/o/r.git"), null);
  assert.equal(repoOfRemote(null), null);
});

test("the PR's thread is on its branch in its repo; bb's PR status for the environment overrides the remote", () => {
  const t = (id: string, projectId: string, over: Partial<AgentThread> = {}): AgentThread => ({
    id, projectId, environmentId: `env_${id}`, environmentBranchName: "feat/x", archivedAt: null, updatedAt: 1, title: id, titleFallback: null, ...over,
  });
  const projects = [
    { id: "p_r", gitRemoteUrl: "git@github.com:o/r.git" },
    { id: "p_other", gitRemoteUrl: "https://github.com/o/other.git" },
    { id: "p_folder", gitRemoteUrl: null },
  ];
  // Same branch name in another repo, and an archived thread: neither is the PR's.
  assert.deepEqual(agentTarget(fixPr, [t("a", "p_other"), t("b", "p_r", { archivedAt: 5 })], projects, {}), { thread: null, projectId: "p_r" });
  // By remote, the newest wins.
  assert.equal(agentTarget(fixPr, [t("old", "p_r"), t("new", "p_r", { updatedAt: 9 })], projects, {}).thread?.id, "new");
  // PR status confirms a thread whose project has no remote, and rejects one whose branch has another PR.
  const target = agentTarget(
    fixPr,
    [t("folder", "p_folder"), t("stale", "p_r", { updatedAt: 9 })],
    projects,
    { env_folder: "https://github.com/O/R/pull/7", env_stale: "https://github.com/o/r/pull/6" },
  );
  assert.deepEqual(target.thread, { id: "folder", title: "folder" });
});

test("a review goes stale when the author pushes after it or it is dismissed", () => {
  const reviewed = (state: string, reviewedOid: string, headRefOid = "abc") =>
    toPr({ ...base, headRefOid, viewerLatestReview: { state, commit: { oid: reviewedOid } } }).myReview;
  assert.deepEqual(reviewed("APPROVED", "abc"), { state: "APPROVED", stale: false });
  assert.deepEqual(reviewed("APPROVED", "old"), { state: "APPROVED", stale: true });
  assert.deepEqual(reviewed("CHANGES_REQUESTED", "old"), { state: "CHANGES_REQUESTED", stale: true });
  assert.deepEqual(reviewed("DISMISSED", "abc"), { state: "DISMISSED", stale: true });
  assert.equal(toPr(base).myReview, null);
});

test("commits come newest first, with CI and the commit you last reviewed", () => {
  const commit = (oid: string, state: string | null, user: string | null) => ({
    commit: {
      oid, abbreviatedOid: oid.slice(0, 7), messageHeadline: `fix ${oid}`, committedDate: "2026-01-01T00:00:00Z",
      statusCheckRollup: state ? { state } : null,
      author: { name: "Dev Name", avatarUrl: null, user: user ? { login: user } : null },
    },
  });
  const d = toDetail({
    ...rawDetail,
    viewerLatestReview: { commit: { oid: "aaaaaaa1" } },
    history: { totalCount: 120, nodes: [commit("aaaaaaa1", "SUCCESS", "dev"), commit("bbbbbbb2", "FAILURE", null)] },
  });
  assert.deepEqual(d.commits.map((c) => [c.shortOid, c.ci, c.author]), [["bbbbbbb", "failing", "Dev Name"], ["aaaaaaa", "passing", "dev"]]);
  assert.equal(d.commitCount, 120);
  assert.equal(d.myReviewOid, "aaaaaaa1");
  assert.deepEqual(toDetail(rawDetail).commits, []);
});

test("only comments GitHub lets you delete carry a delete id", () => {
  const d = toDetail({
    ...rawDetail,
    id: "PR_1",
    comments: { nodes: [{ ...c("me", "2026-10-05T00:00:00Z"), id: "IC_1", viewerCanDelete: true }, c("bot", "2026-10-06T00:00:00Z")] },
  });
  const [description, ...rest] = d.timeline;
  assert.deepEqual([description!.id, description!.canDelete], ["", false]);
  assert.deepEqual(rest.map((e) => [e.id, e.canDelete, e.reviewState]), [
    ["", false, "CHANGES_REQUESTED"],
    ["IC_1", true, null],
    ["", false, null],
  ]);
});

test("reviewers: asked-for first, then other reviewers, never the author; labels keep only hex colours", () => {
  const d = toDetail({
    ...rawDetail,
    reviewRequests: { nodes: [
      { requestedReviewer: { __typename: "User", login: "ana", avatarUrl: null } },
      { requestedReviewer: { __typename: "Team", name: "platform", avatarUrl: null } },
    ] },
    latestReviews: { nodes: [
      { author: { login: "ana" }, state: "APPROVED" },
      { author: { login: "bo" }, state: "CHANGES_REQUESTED" },
      { author: me, state: "COMMENTED" },
    ] },
    labels: { nodes: [{ name: "bug", color: "d73a4a" }, { name: "odd", color: "red;x" }] },
  });
  assert.deepEqual(d.reviewers.map((r) => [r.name, r.team, r.state]), [
    ["ana", false, "REQUESTED"],
    ["platform", true, "REQUESTED"],
    ["bo", false, "CHANGES_REQUESTED"],
  ]);
  assert.deepEqual(d.labels, [{ name: "bug", color: "d73a4a" }, { name: "odd", color: null }]);
});

test("jira: prefixes come from bracketed keys, branches and Jira URLs only", () => {
  assert.deepEqual([...jiraPrefixes("[ABC-12] Fix UTF-8 parsing", "feature/ABC-12/parse", "uses SHA-256")], ["ABC"]);
  assert.equal(jiraSite("see https://acme.atlassian.net/browse/ABC-1 now"), "https://acme.atlassian.net");
  assert.equal(jiraHref("ABC-1", { plugin: true, siteUrl: null }), "/plugins/my-jira/tickets/ABC-1");
  assert.equal(jiraHref("ABC-1", { plugin: false, siteUrl: "https://acme.atlassian.net/" }), "https://acme.atlassian.net/browse/ABC-1");
  assert.equal(jiraHref("ABC-1", { plugin: false, siteUrl: null }), null);
});

test("jira: keys linked in prose, not in code or existing links; URLs go to My Jira when it runs", () => {
  const href = (k: string) => `/plugins/my-jira/tickets/${k}`;
  const md = "Fixes ABC-7 and UTF-8.\n`ABC-8` stays\n```\nABC-9\n```\n[ABC-10](https://acme.atlassian.net/browse/ABC-10) and https://acme.atlassian.net/browse/ABC-11 plus https://x.io/ABC-12";
  assert.equal(
    linkJira(md, new Set(["ABC"]), href, true),
    "Fixes [ABC-7](/plugins/my-jira/tickets/ABC-7) and UTF-8.\n`ABC-8` stays\n```\nABC-9\n```\n[ABC-10](/plugins/my-jira/tickets/ABC-10) and [ABC-11](/plugins/my-jira/tickets/ABC-11) plus https://x.io/ABC-12",
  );
  // A link whose own text has brackets, as Jira bots post it, stays one link.
  assert.equal(linkJira("[ABC-7 [AuthZ][BE] roles](https://acme.atlassian.net/browse/ABC-7) for ABC-8", new Set(["ABC"]), href, true),
    "[ABC-7 [AuthZ][BE] roles](/plugins/my-jira/tickets/ABC-7) for [ABC-8](/plugins/my-jira/tickets/ABC-8)");
  // Without My Jira, Jira URLs are left alone and bare keys go to the site.
  assert.equal(linkJira("ABC-7 https://acme.atlassian.net/browse/ABC-1", new Set(["ABC"]), (k) => `https://acme.atlassian.net/browse/${k}`, false),
    "[ABC-7](https://acme.atlassian.net/browse/ABC-7) https://acme.atlassian.net/browse/ABC-1");
});

test("projectFor: git remote first, then a project named like the repo, never a guess between two", () => {
  const p = (id: string, name: string, gitRemoteUrl: string | null = null) => ({ id, name, gitRemoteUrl });
  assert.equal(projectFor("acme/billing-api", [p("a", "billing-api"), p("b", "x", "git@github.com:acme/billing-api.git")]), "b");
  assert.equal(projectFor("acme/billing-api", [p("a", "Billing API"), p("c", "other")]), "a");
  assert.equal(projectFor("acme/billing-api", [p("a", "billing-api-v2")]), "a");
  assert.equal(projectFor("acme/billing-api", [p("a", "billing-api-v2"), p("b", "new-billing-api")]), null);
});

test("link candidates: the branch thread, then the project's, then the rest", () => {
  const t = (id: string, projectId: string, updatedAt: number, archivedAt: number | null = null) => ({
    id, projectId, updatedAt, archivedAt, environmentId: null, environmentBranchName: null, title: id, titleFallback: null,
  });
  const out = linkCandidates([t("x", "p2", 9), t("y", "p1", 1), t("z", "p1", 5), t("old", "p1", 7, 3)], [{ id: "p1", name: "repo" }], { thread: { id: "y" }, projectId: "p1" });
  assert.deepEqual(out.map((r) => [r.id, r.project]), [["y", "repo"], ["z", "repo"], ["x", ""]]);
});

test("findings prompt: every unresolved thread and failed job, numbered", () => {
  const d = toDetail(rawDetail);
  d.threads.forEach((t, i) => (t.id ||= `th${i}`)); // the fixture's threads have no node ids
  const text = findingsPrompt(d, fixSubjects(d));
  assert.match(text, /### 1\. Review comment/);
  assert.match(text, /### 3\. Failed CI job/);
  assert.match(text, /Fix what is blocking it on branch `feat`/);
});

test("fix subjects: resolved threads drop out, same-named checks in two workflows keep distinct keys", () => {
  const d = toDetail(rawDetail);
  const thread = { ...d.threads.find((t) => !t.isResolved && !t.isPending)!, id: "live" };
  const failing = d.checks.find((c) => c.status === "failing")!;
  const keys = fixSubjects({
    threads: [thread, { ...thread, id: "gone", isResolved: true }],
    checks: [failing, { ...failing, workflow: "other" }],
  }).map(subjectKey);
  assert.equal(keys.length, 3);
  assert.equal(new Set(keys).size, 3);
  assert.ok(!keys.includes("t:gone"));
});

test("bb prs: arguments, and only what others can see of a PR", () => {
  assert.deepEqual(parsePrsArgs(["list"], LIST_TABS), { tab: "open" });
  assert.deepEqual(parsePrsArgs(["list", "review"], LIST_TABS), { tab: "review" });
  const pr = { repo: "o/r.x", number: 12 };
  assert.deepEqual(parsePrsArgs(["show", "o/r.x#12"], LIST_TABS), pr);
  assert.deepEqual(parsePrsArgs(["show", "https://github.com/o/r.x/pull/12"], LIST_TABS), pr);
  for (const bad of [[], ["list", "all"], ["show"], ["show", "o/r"], ["show", "o/r#0"], ["show", "o/r#1", "x"], ["merge", "o/r#1"]]) {
    assert.equal(parsePrsArgs(bad, LIST_TABS), null, bad.join(" "));
  }
  const d = toDetail(rawDetail);
  const open = d.threads.filter((t) => !t.isResolved);
  const out = prForAgent({ ...d, threads: [...open, { ...open[0]!, isPending: true }] });
  assert.equal(out.unresolvedComments.length, open.length);
  assert.deepEqual(out.failingChecks.map((c) => c.name), ["bad"]);
});

test("a merged branch can be deleted only while nobody needs it", () => {
  const b = {
    state: "MERGED", isCrossRepository: false, headRefName: "feat", headRefOid: "a", baseRefName: "main",
    headRef: { id: "R", target: { oid: "a" }, associatedPullRequests: { totalCount: 0 } },
    repository: { nameWithOwner: "o/r", viewerPermission: "WRITE", defaultBranchRef: { name: "main" } },
  };
  assert.equal(canDeleteBranch(b), true);
  for (const change of [
    { state: "OPEN" }, { state: "CLOSED" }, { isCrossRepository: true }, { headRef: null }, { headRefName: "main" },
    { headRefName: "release", baseRefName: "release" },
    { headRef: { ...b.headRef, target: { oid: "newer" } } },
    { headRef: { ...b.headRef, associatedPullRequests: { totalCount: 1 } } },
    { repository: { ...b.repository, viewerPermission: "READ" } },
  ]) assert.equal(canDeleteBranch({ ...b, ...change }), false, JSON.stringify(change));
});

test("only this repo's failed Actions runs can be restarted, each once", () => {
  const c = (url: string | null, status: "failing" | "passing" = "failing") => ({ url, status });
  const run = "https://github.com/o/r/actions/runs/";
  assert.deepEqual(
    failedRunIds("O/r", [c(`${run}12/job/1`), c(`${run}12/job/2`), c(`${run}34`), c(`${run}56/job/1`, "passing"), c("https://ci.example/o/r/actions/runs/9"), c("https://github.com/x/y/actions/runs/7"), c(null)]),
    ["12", "34"],
  );
});

test("only required checks decide a merge; with none required, every check does", () => {
  const raw = structuredClone(rawDetail);
  raw.reviewDecision = "APPROVED";
  raw.headRefOid = "a".repeat(40);
  const [ok, bad] = raw.commits.nodes[0]!.commit.statusCheckRollup!.contexts.nodes;
  assert.equal(canMerge(toDetail(raw)), false);
  ok!.isRequired = true;
  assert.equal(canMerge(toDetail(raw)), true);
  assert.ok(!detailBlockersOf(toDetail(raw)).some((b) => b.startsWith("CI")));
  bad!.isRequired = true;
  assert.equal(canMerge(toDetail(raw)), false);
  assert.ok(detailBlockersOf(toDetail(raw)).includes("CI failing (1 check)"));
});

test("merge only when open, not a draft, conflict-free, every check green and no review in the way", () => {
  const green = structuredClone(rawDetail);
  green.reviewDecision = "APPROVED";
  green.headRefOid = "a".repeat(40);
  green.repository.viewerDefaultMergeMethod = "SQUASH";
  green.commits.nodes[0]!.commit.statusCheckRollup!.contexts.nodes[1]!.state = "SUCCESS";
  const d = toDetail(green);
  assert.equal(d.mergeMethod, "SQUASH");
  assert.deepEqual(toDetail({ ...green, repository: { ...green.repository, squashMergeAllowed: true, mergeCommitAllowed: false, rebaseMergeAllowed: true } }).mergeMethods, ["SQUASH", "REBASE"]);
  assert.equal(canMerge(d), true);
  assert.equal(canMerge(toDetail({ ...green, headRefOid: undefined })), false);
  assert.equal(canMerge({ ...toDetail(rawDetail), headOid: d.headOid }), false); // a failing check
  assert.equal(canMerge({ ...d, checks: [] }), false); // no CI: nothing is green
  assert.equal(canMerge({ ...d, isDraft: true }), false);
  assert.equal(canMerge({ ...d, conflicts: true }), false);
  assert.equal(canMerge({ ...d, state: "CLOSED" }), false);
  assert.equal(canMerge({ ...d, reviewDecision: null }), true);
  const behind = toDetail({ ...green, baseRefName: "main", mergeStateStatus: "BEHIND" });
  assert.equal(canMerge(behind), false);
  assert.equal(behind.autoMerge, false);
  const blocked = toDetail({ ...green, mergeStateStatus: "BLOCKED" });
  assert.equal(canMerge(blocked), false);
  assert.equal(detailBlockersOf({ ...blocked, threads: [] }).join(), "Blocked by repo rules");
  assert.equal(toDetail({ ...green, autoMergeRequest: { mergeMethod: "SQUASH" } }).autoMerge, true);
  assert.ok(detailBlockersOf(behind).includes("Behind main"));
  assert.equal(canMerge({ ...d, reviewDecision: "REVIEW_REQUIRED" }), false);
  assert.equal(canMerge({ ...d, reviewDecision: "CHANGES_REQUESTED" }), false);
  assert.equal(toDetail(rawDetail).mergeMethod, "MERGE");
});

test("a row never drops a blocker its stops do not say", () => {
  const all = ["Draft", "Stacked on #3", "Merge conflicts", "CI failing (2 checks)", "CI running", "Changes requested", "1 unresolved comment", "Awaiting review", "Behind main", "Blocked by repo rules"];
  assert.deepEqual(all.filter((b) => !saidByStops(b)), ["Draft", "Stacked on #3", "Merge conflicts", "Behind main", "Blocked by repo rules"]);
});

const stepsText = (steps: ReturnType<typeof prSteps>) => steps.map((s) => `${s.key} ${s.tone} ${s.text}`);

test("the way to a merge: each stop says where it stands", () => {
  const ready = toPr({ ...base, reviewDecision: "APPROVED", mergeable: "MERGEABLE", commits: rollup("SUCCESS") });
  assert.deepEqual(stepsText(prSteps(ready)), ["checks good Passed", "review good Approved", "comments good All clear", "merge good Ready"]);
  const stuck = toPr({ ...base, reviewDecision: "CHANGES_REQUESTED", mergeable: "CONFLICTING", commits: rollup("FAILURE"), reviewThreads: { nodes: [{ isResolved: false }, { isResolved: false }] } });
  assert.deepEqual(stepsText(prSteps(stuck)), ["checks bad Failing", "review bad Needs work", "comments bad 2 open", "merge bad Conflicts"]);
  const merge = (blockers: string[]) => stepsText(prSteps({ ...ready, blockers }))[3];
  assert.equal(merge(["Draft", "Awaiting review"]), "merge neutral Draft");
  assert.equal(merge(["Stacked on #12"]), "merge neutral After #12");
  assert.equal(merge(["Behind main"]), "merge warn Behind main");
  assert.equal(merge(["Blocked by repo rules"]), "merge warn Repo rules");
  assert.equal(merge(["Awaiting review"]), "merge neutral Not yet");
  assert.equal(prSteps({ ...ready, ci: "none", reviewDecision: null }).map((s) => s.text).join(), "None,Optional,All clear,Ready");
});

test("on a PR page only the required checks count, and the step says so", () => {
  const raw = structuredClone(rawDetail);
  const [ok, bad] = raw.commits.nodes[0]!.commit.statusCheckRollup!.contexts.nodes;
  assert.equal(detailSteps(toDetail(raw))[0]!.text, "1 failing");
  ok!.isRequired = true;
  assert.equal(detailSteps(toDetail(raw))[0]!.text, "Required passed");
  bad!.isRequired = true;
  assert.equal(detailSteps(toDetail(raw))[0]!.text, "1 required failing");
});

test("the headline is what is broken, then a draft, then what it waits for", () => {
  assert.equal(leadBlocker(["Draft", "CI running", "2 unresolved comments", "Awaiting review"]), "2 unresolved comments");
  assert.equal(leadBlocker(["Draft", "Awaiting review"]), "Draft");
  assert.equal(leadBlocker(["Stacked on #3", "Awaiting review"]), "Awaiting review");
  assert.equal(leadBlocker([]), undefined);
});

test("a tile shows exactly the PRs it counts", () => {
  const ready = toPr({ ...base, reviewDecision: "APPROVED", mergeable: "MERGEABLE", commits: rollup("SUCCESS") });
  const failing = toPr({ ...base, reviewDecision: "CHANGES_REQUESTED", commits: rollup("FAILURE") });
  const names = (p: typeof ready) => Object.entries(FOCUS).filter(([, test]) => test(p)).map(([k]) => k);
  assert.deepEqual(names(ready), ["ready"]);
  assert.deepEqual(names(failing), ["failing", "changes"]);
});

test("whose move it is: yours first in plain words, everyone else's by name", () => {
  const note = (author: string, body = "Why **this**?") => ({ id: "", canDelete: false, author, avatarUrl: null, body, createdAt: "2026-01-01T00:00:00Z", url: `u/${author}/${body}` });
  const thread = (id: string, authors: string[], o: Partial<Thread> = {}): Thread => ({
    id, path: "src/a.ts", side: "RIGHT", startLine: null, isPending: false, line: 4, isResolved: false, isOutdated: false, resolvedBy: null, canToggleResolved: true, diffHunk: null,
    comments: authors.map((a) => note(a)), awaitingReply: authors.at(-1) !== "ann", ...o,
  });
  const check = (name: string, status: "failing" | "pending" | "passing") => ({ name, workflow: "CI", isRequired: true, status, conclusion: null, url: null, title: null, summary: null, annotations: [] });
  const d = {
    ...toDetail(rawDetail), state: "OPEN", isDraft: false, author: "ann", viewer: "ann", conflicts: false, behind: false, blocked: true, pendingReviewId: null, stackedOn: null, baseRefName: "main",
    checks: [check("unit", "failing"), check("lint", "pending")],
    threads: [thread("1", ["bo"]), thread("2", ["bo", "ann"]), thread("3", ["bo"], { isResolved: true }), thread("4", ["ann"], { isPending: true })],
    reviewers: [{ name: "bo", avatarUrl: null, team: false, state: "CHANGES_REQUESTED" }, { name: "cy", avatarUrl: null, team: false, state: "REQUESTED" }],
    commits: ["c", "b", "a"].map((oid) => ({ oid, shortOid: oid, headline: oid, author: "ann", avatarUrl: null, committedDate: "2026-01-01T00:00:00Z", ci: null })), myReviewOid: "a",
  };
  const said = (viewer: string, o = {}) => { const m = nextMoves({ ...d, viewer, ...o }); return [m.yours.map((x) => x.text), m.others.map((x) => x.text)]; };
  assert.deepEqual(said("ann"), [["Fix unit", "Answer bo"], ["bo to read your answer", "bo to review it again", "cy to review it", "1 check to finish"]]);
  assert.deepEqual(said("bo"), [["Read ann's answer", "Look at 2 new commits"], ["ann to fix unit", "ann to answer you", "cy to review it", "1 check to finish"]]);
  assert.deepEqual(said("cy", { myReviewOid: null })[0], ["Review it"]);
  const answer = nextMoves(d).yours[1];
  assert.deepEqual([answer.where, answer.detail, answer.go], ["a.ts:4", "Why this?", { thread: "1" }]);
  assert.deepEqual(said("ann", { state: "MERGED" }), [[], []]);
  assert.equal(commitsSinceReview({ ...d, myReviewOid: "gone" }), 3);
  assert.equal(gist("<!-- bot -->\n\n## See [the docs](x) for `A_B`\nmore"), "See the docs for A_B");
});

test("a PR's story: commits in a row are one step, line comments join the review they were sent with", () => {
  const at = (h: number) => `2026-01-01T0${h}:00:00Z`;
  const say = (author: string, h: number, o = {}) => ({ id: "", canDelete: false, author, avatarUrl: null, body: "b", createdAt: at(h), url: `${author}${h}`, reviewState: null, ...o });
  const commit = (oid: string, h: number, author = "ann") => ({ oid, shortOid: oid, headline: oid, author, avatarUrl: null, committedDate: at(h), ci: null });
  const thread = (h: number, o = {}) => ({ ...toDetail(rawDetail).threads[0], isPending: false, reviewUrl: "bo5", comments: [say("bo", h)], ...o });
  const story = storyOf({
    url: "pr", timeline: [say("ann", 0, { url: "pr" }), say("bo", 5, { reviewState: "CHANGES_REQUESTED" }), say("ann", 6)],
    // Written before a commit landed, sent after it: still that review's.
    threads: [thread(1), thread(4), thread(4, { isPending: true }), thread(8, { reviewUrl: "bare" }), thread(8, { reviewUrl: "bare" })], commits: [commit("c", 7), commit("b", 3), commit("a", 2)],
  });
  assert.deepEqual(
    story.map((s) => `${s.author} ${s.kind} ${s.at.slice(12, 13)} ${s.kind === "commits" ? s.commits.map((c) => c.oid).join("") : s.kind === "review" ? `${s.entry?.reviewState ?? "lines"} ${s.threads.length}` : ""}`.trim()),
    ["ann commits 3 ab", "bo review 5 CHANGES_REQUESTED 2", "ann comment 6", "ann commits 7 c", "bo review 8 lines 2"],
  );
});
