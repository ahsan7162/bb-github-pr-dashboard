// GitHub GraphQL text, used by the server only: kept out of prs.ts so none of it ships in the page bundle.

const CHECK_RUN = `name status conclusion detailsUrl startedAt
  checkSuite { app { name } workflowRun { workflow { name } } }`;

const BASE = `
  id number title url isDraft createdAt updatedAt mergedAt closedAt additions deletions
  author { login } baseRefName
  repository { nameWithOwner defaultBranchRef { name } }`;

// The PR whose head branch is this PR's base: the PR below it in a stack.
const STACK = "baseRef { associatedPullRequests(first: 1, states: OPEN) { nodes { number title url } } }";

// shortcut: only the first 100 review threads and check contexts per PR are
// read; paginate them if a PR ever needs more for an exact count.
const OPEN_DETAILS = `
  reviewDecision mergeable ${STACK}
  reviewThreads(first: 100) { nodes { isResolved comments(first: 1) { nodes { state } } } }
  commits(last: 1) { nodes { commit { statusCheckRollup {
    state
    contexts(first: 100) { nodes {
      __typename
      ... on CheckRun { ${CHECK_RUN} }
      ... on StatusContext { context state description targetUrl createdAt }
    } }
  } } } }`;

const MINE = "is:pr author:@me archived:false sort:updated-desc";
const OPEN_PRS = "is:pr is:open archived:false sort:updated-desc";

export type ListTab = "open" | "review" | "reviewed" | "assigned" | "merged" | "closed";

// `details` are the slow fields of open PRs, loaded after the list by detailsQuery.
const TABS: Record<ListTab, { q: string; first: number; details?: string }> = {
  open: { q: `${MINE} is:open`, first: 50, details: OPEN_DETAILS },
  review: { q: `${OPEN_PRS} review-requested:@me`, first: 50, details: OPEN_DETAILS },
  // Reviewed by you and not asked again (a re-request lands in review); the head commit tells if your review went stale.
  reviewed: {
    q: `${OPEN_PRS} reviewed-by:@me -author:@me -review-requested:@me`,
    first: 50,
    details: `${OPEN_DETAILS} headRefOid viewerLatestReview { state commit { oid } }`,
  },
  assigned: { q: `${OPEN_PRS} assignee:@me`, first: 50, details: OPEN_DETAILS },
  merged: { q: `${MINE} is:merged`, first: 30 },
  closed: { q: `${MINE} is:closed is:unmerged`, first: 30 },
};
export const LIST_TABS = Object.keys(TABS) as ListTab[];

/** One tab's PRs, only the count of every other tab (for the tab badges), and the PRs that ask you by name, not a team, in one request. */
export function listQuery(tab: ListTab): string {
  const searches = LIST_TABS.map((t) =>
    t === tab
      ? `${t}: search(query: "${TABS[t].q}", type: ISSUE, first: ${TABS[t].first}) { issueCount nodes { ... on PullRequest { ${BASE} } } }`
      : `${t}: search(query: "${TABS[t].q}", type: ISSUE, first: 1) { issueCount }`,
  );
  const askedYou = `askedYou: search(query: "${OPEN_PRS} user-review-requested:@me", type: ISSUE, first: 50) { nodes { ... on PullRequest { id url } } }`;
  return `query {\n  ${[...searches, askedYou].join("\n  ")}\n}`;
}

/** PRs per detailsQuery: all 50 in one query runs past GitHub's limit of about 10s and comes back as a 502. */
export const DETAILS_BATCH = 10;

/** The slow fields (checks, threads, review state) of one tab's PRs by id; null for tabs that show none. */
export function detailsQuery(tab: ListTab): string | null {
  const { details } = TABS[tab];
  return details ? `query($ids: [ID!]!) { nodes(ids: $ids) { ... on PullRequest { id ${details} } } }` : null;
}

/** Every merged or closed PR of yours, newest first, 100 a page, for the Repos filter and search on those tabs. */
export const HISTORY_QUERY = `query($q: String!, $after: String) {
  search(query: $q, type: ISSUE, first: 100, after: $after) {
    issueCount pageInfo { hasNextPage endCursor } nodes { ... on PullRequest { ${BASE} } }
  }
}`;
export const historyQuery = (state: "merged" | "closed") => TABS[state].q;

const COMMENT = "id viewerCanDelete author { login avatarUrl(size: 64) } body createdAt url";

// shortcut: first 100 threads, 50 comments per thread, last 100 comments and
// 50 reviews; paginate if a PR ever outgrows that.
const BRANCH = "state isCrossRepository headRefName headRefOid baseRefName headRef { id target { oid } associatedPullRequests(states: OPEN) { totalCount } }";

export const PR_DETAIL_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) { pullRequest(number: $number) {
    id number title url isDraft createdAt body changedFiles additions deletions viewerCanUpdate
    author { login avatarUrl(size: 64) } ${BRANCH} reviewDecision mergeable mergeStateStatus viewerCanUpdateBranch
    viewerCanEnableAutoMerge viewerCanDisableAutoMerge autoMergeRequest { mergeMethod }
    repository { nameWithOwner viewerPermission defaultBranchRef { name } viewerDefaultMergeMethod squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed } ${STACK}
    reviewThreads(first: 100) { nodes {
      id isResolved isOutdated viewerCanResolve viewerCanUnresolve path line originalLine startLine diffSide resolvedBy { login }
      comments(first: 50) { nodes { ${COMMENT} diffHunk state pullRequestReview { url } } }
    } }
    pendingReview: reviews(states: PENDING, first: 1) { nodes { id } }
    viewerLatestReview { commit { oid } }
    labels(first: 20) { nodes { name color } }
    latestReviews(first: 30) { nodes { author { login avatarUrl(size: 64) } state } }
    reviewRequests(first: 20) { nodes { requestedReviewer {
      __typename ... on User { login avatarUrl(size: 64) } ... on Bot { login avatarUrl(size: 64) }
      ... on Team { name avatarUrl(size: 64) } ... on Mannequin { login avatarUrl(size: 64) }
    } } }
    history: commits(last: 100) { totalCount nodes { commit {
      oid abbreviatedOid messageHeadline committedDate statusCheckRollup { state }
      author { name avatarUrl(size: 64) user { login } }
    } } }
    comments(last: 100) { nodes { ${COMMENT} } }
    reviews(last: 50) { nodes { author { login avatarUrl(size: 64) } state body submittedAt url } }
    commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { totalCount nodes {
      __typename
      ... on CheckRun { ${CHECK_RUN} checkSuite { status workflowRun { file { path } } } completedAt isRequired(pullRequestNumber: $number) title summary
        annotations(first: 20) { nodes { message path annotationLevel location { start { line } } } } }
      ... on StatusContext { context state description targetUrl createdAt isRequired(pullRequestNumber: $number) }
    } } } } } }
  } }
}`;

const WHO = "author { __typename login } createdAt url";

// Open PRs only, with the latest few comments from every source so an
// ignored bot posting last cannot hide a person's comment.
export const WATCH_QUERY = `query {
  viewer { login }
  open: search(query: "${MINE} is:open", type: ISSUE, first: 50) {
    nodes { ... on PullRequest {
      id number title url author { login } repository { nameWithOwner }
      comments(last: 5) { nodes { ${WHO} } }
      reviews(last: 5) { nodes { author { __typename login } submittedAt url } }
      reviewThreads(first: 100) { nodes { comments(last: 5) { nodes { ${WHO} } } } }
      commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 100) { nodes {
        __typename
        ... on CheckRun { ${CHECK_RUN} }
        ... on StatusContext { context state description targetUrl createdAt }
      } } } } } }
    } }
  }
}`;

// ---- Writes: only ever sent from an explicit click ----

export const REPLY_MUTATION = `mutation($threadId: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $threadId, body: $body }) {
    comment { url state }
  }
}`;

export const resolveThreadMutation = (resolve: boolean) => `mutation($threadId: ID!) {
  ${resolve ? "resolveReviewThread" : "unresolveReviewThread"}(input: { threadId: $threadId }) { thread { isResolved } }
}`;

export const COMMENT_MUTATION = `mutation($subjectId: ID!, $body: String!) {
  addComment(input: { subjectId: $subjectId, body: $body }) { commentEdge { node { url } } }
}`;

// A range adds startLine/startSide; they are left out entirely for one line.
const thread = (range: boolean) =>
  "path: $path, line: $line, side: $side, body: $body" + (range ? ", startLine: $startLine, startSide: $startSide" : "");
const threadVars = (range: boolean) =>
  "$path: String!, $line: Int!, $side: DiffSide!, $body: String!" + (range ? ", $startLine: Int!, $startSide: DiffSide!" : "");

/** A new pending review holding its first line comment (or, with $event, posted at once), on the commit the diff showed. */
export const reviewStartMutation = (range: boolean) => `mutation($prId: ID!, ${threadVars(range)}, $event: PullRequestReviewEvent, $headOid: GitObjectID) {
  addPullRequestReview(input: { pullRequestId: $prId, event: $event, commitOID: $headOid, threads: [{ ${thread(range)} }] }) {
    pullRequestReview { id state }
  }
}`;

export const reviewAddThreadMutation = (range: boolean) => `mutation($reviewId: ID!, ${threadVars(range)}) {
  addPullRequestReviewThread(input: { pullRequestReviewId: $reviewId, ${thread(range)} }) { thread { id } }
}`;

export const REVIEW_DISCARD_MUTATION = `mutation($reviewId: ID!) {
  deletePullRequestReview(input: { pullRequestReviewId: $reviewId }) { pullRequestReview { id } }
}`;

export const REVIEW_SUBMIT_PENDING_MUTATION = `mutation($reviewId: ID!, $event: PullRequestReviewEvent!, $body: String) {
  submitPullRequestReview(input: { pullRequestReviewId: $reviewId, event: $event, body: $body }) {
    pullRequestReview { url state }
  }
}`;

export const REVIEW_SUBMIT_NEW_MUTATION = `mutation($prId: ID!, $event: PullRequestReviewEvent!, $body: String) {
  addPullRequestReview(input: { pullRequestId: $prId, event: $event, body: $body }) {
    pullRequestReview { url state }
  }
}`;

export const CLOSE_PR_MUTATION = `mutation($prId: ID!) {
  closePullRequest(input: { pullRequestId: $prId }) { pullRequest { state } }
}`;

export const REOPEN_PR_MUTATION = `mutation($prId: ID!) {
  reopenPullRequest(input: { pullRequestId: $prId }) { pullRequest { state } }
}`;

export const READY_PR_MUTATION = `mutation($prId: ID!) {
  markPullRequestReadyForReview(input: { pullRequestId: $prId }) { pullRequest { state } }
}`;

// expectedHeadOid: GitHub refuses if someone pushed after the checks you saw.
export const MERGE_PR_MUTATION = `mutation($prId: ID!, $headOid: GitObjectID!, $method: PullRequestMergeMethod!) {
  mergePullRequest(input: { pullRequestId: $prId, expectedHeadOid: $headOid, mergeMethod: $method }) { pullRequest { state } }
}`;

export const ENABLE_AUTO_MERGE_MUTATION = `mutation($prId: ID!, $headOid: GitObjectID!, $method: PullRequestMergeMethod!) {
  enablePullRequestAutoMerge(input: { pullRequestId: $prId, expectedHeadOid: $headOid, mergeMethod: $method }) { pullRequest { state } }
}`;

export const DISABLE_AUTO_MERGE_MUTATION = `mutation($prId: ID!) {
  disablePullRequestAutoMerge(input: { pullRequestId: $prId }) { pullRequest { state } }
}`;

// Always a merge commit, never a rebase: that would rewrite the author's history.
export const UPDATE_BRANCH_MUTATION = `mutation($prId: ID!, $headOid: GitObjectID!) {
  updatePullRequestBranch(input: { pullRequestId: $prId, expectedHeadOid: $headOid, updateMethod: MERGE }) { pullRequest { state } }
}`;

// REST has the patches but not your Viewed ticks.
export const VIEWED_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { files(first: 100) { nodes { path viewerViewedState } } } }
}`;

export const viewedMutation = (viewed: boolean) => `mutation($prId: ID!, $path: String!) {
  ${viewed ? "markFileAsViewed" : "unmarkFileAsViewed"}(input: { pullRequestId: $prId, path: $path }) { clientMutationId }
}`;

/** The branch as it is now, to check again right before deleting it. */
export const BRANCH_QUERY = `query($prId: ID!) {
  node(id: $prId) { ... on PullRequest { ${BRANCH} repository { nameWithOwner viewerPermission defaultBranchRef { name } } } }
}`;

export const DELETE_BRANCH_MUTATION = `mutation($refId: ID!) { deleteRef(input: { refId: $refId }) { clientMutationId } }`;

export const DRAFT_PR_MUTATION = `mutation($prId: ID!) {
  convertPullRequestToDraft(input: { pullRequestId: $prId }) { pullRequest { state } }
}`;

// Only the field being edited is sent, so saving one never overwrites the other.
export const updatePrMutation = (field: "title" | "body") => `mutation($prId: ID!, $${field}: String!) {
  updatePullRequest(input: { pullRequestId: $prId, ${field}: $${field} }) { pullRequest { title } }
}`;

// Issue comments (Overview) and review comments (threads) are deleted by different mutations.
export const DELETE_ISSUE_COMMENT_MUTATION = `mutation($id: ID!) {
  deleteIssueComment(input: { id: $id }) { clientMutationId }
}`;

export const DELETE_REVIEW_COMMENT_MUTATION = `mutation($id: ID!) {
  deletePullRequestReviewComment(input: { id: $id }) { clientMutationId }
}`;
