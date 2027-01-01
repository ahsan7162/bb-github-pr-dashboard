// bb-github-pr-dashboard — backend entry.
//
// `prs_list` runs one GitHub GraphQL query for one tab's PRs (open, review
// requested, assigned, merged or closed) and every tab's count; `pr_detail` fetches one PR's threads, conversation and
// checks. A background service polls open PRs and stores an alert when CI
// starts failing or someone comments; the page shows them as toasts and a badge,
// and each check's alerts go out as one system notification through bb's
// push-notifications plugin. Auth comes from the optional `token` setting, else
// from the GitHub CLI already logged in on the machine (`gh auth token`), so
// every user of a published copy sees their own PRs.
import { execFile } from "node:child_process";
import {
  defineRpcContract,
  experimental_PluginRpcRefusal,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  agentTarget,
  linkCandidates,
  mergeAlerts,
  seePr,
  canDeleteBranch,
  canSubmitReview,
  ALERTS_NEW,
  ALERTS_SEEN,
  diffWatch,
  filesHeadOid,
  foundPrs,
  listForAgent,
  parsePrsArgs,
  prForAgent,
  nextCheckMinutes,
  pushText,
  stepLog,
  toDetail,
  toFiles,
  toJob,
  workflowJobs,
  toList,
  toWatched,
  withDetails,
  type Alert,
  type Job,
  type RawBranch,
  type RawDetail,
  type RawJob,
  type RawPr,
  type RawSearch,
  type RestFile,
  type RawWatchPr,
  type SearchNodes,
  type WatchState,
} from "./prs";
import {
  CLOSE_PR_MUTATION,
  COMMENT_MUTATION,
  DRAFT_PR_MUTATION,
  DELETE_ISSUE_COMMENT_MUTATION,
  DELETE_REVIEW_COMMENT_MUTATION,
  READY_PR_MUTATION,
  MERGE_PR_MUTATION,
  REOPEN_PR_MUTATION,
  BRANCH_QUERY,
  DELETE_BRANCH_MUTATION,
  DISABLE_AUTO_MERGE_MUTATION,
  ENABLE_AUTO_MERGE_MUTATION,
  UPDATE_BRANCH_MUTATION,
  VIEWED_QUERY,
  viewedMutation,
  updatePrMutation,
  REVIEW_DISCARD_MUTATION,
  reviewAddThreadMutation,
  reviewStartMutation,
  REVIEW_SUBMIT_NEW_MUTATION,
  REVIEW_SUBMIT_PENDING_MUTATION,
  DETAILS_BATCH,
  detailsQuery,
  HISTORY_QUERY,
  LIST_TABS,
  listQuery,
  historyQuery,
  PR_DETAIL_QUERY,
  REPLY_MUTATION,
  resolveThreadMutation,
  WATCH_QUERY,
} from "./queries";

const stackSchema = z.object({ number: z.number(), title: z.string(), url: z.string() }).nullable();
const prSchema = z.object({
  id: z.string(),
  number: z.number(),
  title: z.string(),
  url: z.string(),
  repo: z.string(),
  author: z.string(),
  baseRefName: z.string(),
  onDefaultBranch: z.boolean(),
  stackedOn: stackSchema,
  isDraft: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  mergedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  ci: z.enum(["passing", "failing", "pending", "none"]),
  failingChecks: z.array(
    z.object({ name: z.string(), workflow: z.string().nullable(), url: z.string().nullable() }),
  ),
  unresolvedThreads: z.number(),
  reviewDecision: z.string().nullable(),
  conflicts: z.boolean(),
  blockers: z.array(z.string()),
  myReview: z.object({ state: z.string(), stale: z.boolean() }).nullable(),
  additions: z.number(),
  deletions: z.number(),
});
const listSchema = z.object({ total: z.number(), items: z.array(prSchema) });

const commentSchema = z.object({
  id: z.string(),
  canDelete: z.boolean(),
  author: z.string(),
  avatarUrl: z.string().nullable(),
  body: z.string(),
  createdAt: z.string(),
  url: z.string(),
});
const detailSchema = z.object({
  id: z.string(),
  viewer: z.string(),
  number: z.number(),
  title: z.string(),
  url: z.string(),
  repo: z.string(),
  author: z.string(),
  authorAvatarUrl: z.string().nullable(),
  state: z.string(),
  isDraft: z.boolean(),
  headRefName: z.string(),
  headOid: z.string(),
  mergeMethod: z.enum(["MERGE", "SQUASH", "REBASE"]),
  mergeMethods: z.array(z.enum(["MERGE", "SQUASH", "REBASE"])),
  baseRefName: z.string(),
  onDefaultBranch: z.boolean(),
  stackedOn: stackSchema,
  changedFiles: z.number(),
  additions: z.number(),
  deletions: z.number(),
  pendingReviewId: z.string().nullable(),
  reviewDecision: z.string().nullable(),
  conflicts: z.boolean(),
  behind: z.boolean(),
  blocked: z.boolean(),
  canUpdateBranch: z.boolean(),
  autoMerge: z.boolean(),
  canEnableAutoMerge: z.boolean(),
  canDisableAutoMerge: z.boolean(),
  canDeleteBranch: z.boolean(),
  timeline: z.array(commentSchema.extend({ reviewState: z.string().nullable() })),
  commits: z.array(
    z.object({
      oid: z.string(),
      shortOid: z.string(),
      headline: z.string(),
      author: z.string(),
      avatarUrl: z.string().nullable(),
      committedDate: z.string(),
      ci: z.enum(["failing", "pending", "passing", "skipped"]).nullable(),
    }),
  ),
  commitCount: z.number(),
  reviewers: z.array(z.object({ name: z.string(), avatarUrl: z.string().nullable(), team: z.boolean(), state: z.string() })),
  labels: z.array(z.object({ name: z.string(), color: z.string().nullable() })),
  body: z.string(),
  canEdit: z.boolean(),
  myReviewOid: z.string().nullable(),
  threads: z.array(
    z.object({
      id: z.string(),
      path: z.string(),
      side: z.enum(["LEFT", "RIGHT"]),
      startLine: z.number().nullable(),
      isPending: z.boolean(),
      line: z.number().nullable(),
      isResolved: z.boolean(),
      isOutdated: z.boolean(),
      resolvedBy: z.string().nullable(),
      canToggleResolved: z.boolean(),
      diffHunk: z.string().nullable(),
      reviewUrl: z.string().nullable(),
      comments: z.array(commentSchema),
      awaitingReply: z.boolean(),
    }),
  ),
  checksLeftOut: z.number(),
  checks: z.array(
    z.object({
      name: z.string(),
      workflow: z.string().nullable(),
      file: z.string().nullable(),
      runLive: z.boolean(),
      isRequired: z.boolean(),
      status: z.enum(["failing", "pending", "passing", "skipped"]),
      conclusion: z.string().nullable(),
      startedAt: z.string().nullable(),
      completedAt: z.string().nullable(),
      url: z.string().nullable(),
      title: z.string().nullable(),
      summary: z.string().nullable(),
      annotations: z.array(
        z.object({
          path: z.string(),
          line: z.number().nullable(),
          level: z.string().nullable(),
          message: z.string(),
        }),
      ),
    }),
  ),
});

const alertSchema = z.object({
  id: z.string(),
  kind: z.enum(["ci", "comment", "test"]),
  repo: z.string(),
  number: z.number(),
  url: z.string(),
  headline: z.string(),
  detail: z.string(),
  at: z.string(),
  seen: z.boolean(),
  count: z.number().optional(),
});
const alertsSchema = z.object({
  alerts: z.array(alertSchema),
  unread: z.number(),
  /** Why checks are failing, while they are; null when alerts work. */
  paused: z.string().nullable(),
});

const prRef = z
  .object({
    repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, "Expected owner/name"),
    number: z.number().int().positive(),
  })
  .strict();
// GitHub GraphQL node ids are short base64-ish strings.
const loginSchema = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,38})$/, "Expected a GitHub login");
const nodeId = z.string().regex(/^[A-Za-z0-9_=-]{1,100}$/, "Expected a GitHub node id");
const jobRef = prRef.pick({ repo: true }).extend({ jobId: z.string().regex(/^\d{1,20}$/, "Expected a job id") }).strict();
const commentBody = z.string().trim().min(1, "Write something first").max(65_000, "GitHub comments are limited to about 65,000 characters");

export const rpcContract = defineRpcContract({
  /** Read-only: whether bb's My Jira plugin runs here (Jira keys then open in it), and its Jira site. */
  jira_link: {
    input: z.object({}).strict(),
    output: z.object({ plugin: z.boolean(), siteUrl: z.string().nullable() }),
  },
  /** Read-only, local: the gh accounts this plugin can use, and the one it uses. No GitHub request beyond gh's own check. */
  accounts: {
    input: z.object({}).strict(),
    output: z.object({
      accounts: z.array(z.object({ login: z.string(), ghActive: z.boolean() })),
      selected: z.string().nullable(),
      usingToken: z.boolean(),
    }),
  },
  /** Which gh account this plugin reads and writes as; gh's own active account is left alone. */
  account_select: {
    input: z.object({ login: loginSchema }).strict(),
    output: z.object({ selected: z.string() }),
  },
  prs_list: {
    input: z.object({ tab: z.enum(["open", "review", "reviewed", "assigned", "merged", "closed"]) }).strict(),
    output: z.object({
      list: listSchema,
      counts: z.object({
        open: z.number(),
        review: z.number(),
        reviewed: z.number(),
        assigned: z.number(),
        merged: z.number(),
        closed: z.number(),
      }),
      /** Ids of the open PRs that ask for your review by name, not through a team. */
      askedYou: z.array(z.string()),
      fetchedAt: z.string(),
    }),
  },
  prs_history: {
    input: z.object({ state: z.enum(["merged", "closed"]) }).strict(),
    output: listSchema,
  },
  pr_detail: { input: prRef, output: detailSchema },
  pr_files: {
    input: prRef,
    output: z.object({
      headOid: z.string().nullable(),
      files: z.array(
        z.object({
          path: z.string(),
          previousPath: z.string().nullable(),
          status: z.string(),
          additions: z.number(),
          deletions: z.number(),
          patch: z.string().nullable(),
          viewed: z.enum(["VIEWED", "DISMISSED", "UNVIEWED"]).nullable(),
        }),
      ),
    }),
  },
  /** Your own Viewed tick, the same one GitHub's page shows. */
  pr_file_viewed: {
    input: z.object({ prId: nodeId, path: z.string().min(1).max(4096), viewed: z.boolean() }).strict(),
    output: z.object({ ok: z.literal(true) }),
  },
  pr_reply: {
    input: z.object({ threadId: nodeId, body: commentBody }).strict(),
    output: z.object({ url: z.string(), pending: z.boolean() }),
  },
  pr_resolve_thread: {
    input: z.object({ threadId: nodeId, resolved: z.boolean() }).strict(),
    output: z.object({ resolved: z.boolean() }),
  },
  pr_delete_comment: {
    input: z.object({ id: nodeId, kind: z.enum(["issue", "review"]) }).strict(),
    output: z.object({ ok: z.literal(true) }),
  },
  pr_comment: {
    input: z.object({ subjectId: nodeId, body: commentBody }).strict(),
    output: z.object({ url: z.string() }),
  },
  pr_line_comment: {
    input: z
      .object({
        prId: nodeId,
        reviewId: nodeId.nullable(),
        /** The commit the diff showed; only used when this starts a review. */
        headOid: z.string().regex(/^[0-9a-f]{40}$/, "Expected a commit id").nullable(),
        path: z.string().min(1).max(1000).regex(/^[^\u0000-\u001f\u007f]+$/, "Invalid file path"),
        line: z.number().int().positive(),
        side: z.enum(["LEFT", "RIGHT"]),
        // A multi-line comment: both ends together, the start above the end.
        startLine: z.number().int().positive().optional(),
        startSide: z.enum(["LEFT", "RIGHT"]).optional(),
        body: commentBody,
        mode: z.enum(["review", "single"]),
      })
      .strict()
      .refine((v) => (v.startLine === undefined) === (v.startSide === undefined), "Send both startLine and startSide, or neither")
      .refine((v) => v.startLine === undefined || v.startSide !== v.side || v.startLine < v.line, "A range must start above where it ends"),
    output: z.object({ pending: z.boolean() }),
  },
  pr_discard_review: {
    input: z.object({ reviewId: nodeId }).strict(),
    output: z.object({ discarded: z.boolean() }),
  },
  pr_submit_review: {
    input: z
      .object({
        prId: nodeId,
        reviewId: nodeId.nullable(),
        event: z.enum(["COMMENT", "APPROVE", "REQUEST_CHANGES"]),
        body: z.string().trim().max(65_000),
      })
      .strict(),
    output: z.object({ url: z.string(), state: z.string() }),
  },
  pr_edit: {
    input: z
      .object({
        prId: nodeId,
        title: z.string().trim().min(1, "A title is required").max(256, "GitHub titles are limited to 256 characters").optional(),
        body: z.string().max(65_000, "GitHub descriptions are limited to about 65,000 characters").optional(),
      })
      .strict()
      .refine((v) => (v.title === undefined) !== (v.body === undefined), "Edit either the title or the description"),
    output: z.object({ title: z.string() }),
  },
  pr_set_state: {
    input: z.object({ prId: nodeId, action: z.enum(["close", "reopen", "ready", "draft"]) }).strict(),
    output: z.object({ state: z.string() }),
  },
  /** Restarts the failed jobs of these GitHub Actions runs; `refused` is GitHub's reason when it would not restart one. */
  pr_rerun: {
    input: prRef.pick({ repo: true }).extend({ runIds: z.array(z.string().regex(/^\d{1,20}$/, "Expected a run id")).min(1).max(50) }).strict(),
    output: z.object({ started: z.number(), refused: z.string().nullable() }),
  },
  /** Read-only: the jobs in these workflow files at a commit, and what each waits for. A file GitHub does not show is left out. */
  pr_workflows: {
    input: prRef
      .pick({ repo: true })
      .extend({ oid: z.string().regex(/^[0-9a-f]{40}$/, "Expected a commit id"), files: z.array(z.string().max(300).regex(/^\.github\/workflows\/[^/\n]+\.ya?ml$/, "Expected a workflow file")).min(1).max(50) })
      .strict(),
    output: z.record(z.string(), z.array(z.object({ id: z.string(), name: z.string().nullable(), needs: z.array(z.string()) }))),
  },
  /** Read-only: the steps of one GitHub Actions job. */
  pr_check_job: {
    input: jobRef,
    output: z.object({
      attempt: z.number(),
      done: z.boolean(),
      startedAt: z.string().nullable(),
      completedAt: z.string().nullable(),
      steps: z.array(
        z.object({
          number: z.number(),
          name: z.string(),
          status: z.enum(["failing", "pending", "passing", "skipped", "waiting"]),
          startedAt: z.string().nullable(),
          completedAt: z.string().nullable(),
        }),
      ),
    }),
  },
  /** Read-only: one step's part of a finished job's log; `cut` counts the lines left off its start. */
  pr_check_log: {
    input: jobRef.extend({ step: z.number().int().positive() }).strict(),
    output: z.object({
      lines: z.array(z.object({ kind: z.enum(["text", "head", "command", "warning", "error"]), text: z.string() })),
      cut: z.number(),
    }),
  },
  pr_merge: {
    input: z
      .object({ prId: nodeId, headOid: z.string().regex(/^[0-9a-f]{40}$/, "Expected a commit id"), method: z.enum(["MERGE", "SQUASH", "REBASE"]) })
      .strict(),
    output: z.object({ state: z.string() }),
  },
  /** Tells GitHub to merge by itself once its rules are met; refused if someone pushed since the page loaded. */
  pr_auto_merge: {
    input: z
      .object({ prId: nodeId, headOid: z.string().regex(/^[0-9a-f]{40}$/, "Expected a commit id"), method: z.enum(["MERGE", "SQUASH", "REBASE"]) })
      .strict(),
    output: z.object({ ok: z.literal(true) }),
  },
  pr_auto_merge_cancel: { input: z.object({ prId: nodeId }).strict(), output: z.object({ ok: z.literal(true) }) },
  /** Deletes a merged PR's branch, after checking again that nobody still needs it. */
  pr_delete_branch: { input: z.object({ prId: nodeId }).strict(), output: z.object({ ok: z.literal(true) }) },
  /** Merges the base branch into the PR's; refused if someone pushed since the page loaded. */
  pr_update_branch: {
    input: z.object({ prId: nodeId, headOid: z.string().regex(/^[0-9a-f]{40}$/, "Expected a commit id") }).strict(),
    output: z.object({ ok: z.literal(true) }),
  },
  /** Read-only: which bb thread works on this PR's branch, else which project a new thread should start in. */
  pr_agent_target: {
    input: z
      .object({
        repo: prRef.shape.repo,
        number: prRef.shape.number,
        headRefName: z.string().min(1).max(255),
      })
      .strict(),
    output: z.object({
      thread: z.object({ id: z.string(), title: z.string() }).nullable(),
      projectId: z.string().nullable(),
      threads: z.array(z.object({ id: z.string(), title: z.string(), project: z.string(), updatedAt: z.number() })),
    }),
  },
  alerts_list: { input: z.null(), output: alertsSchema },
  alerts_mark_seen: { input: z.null(), output: alertsSchema },
  /** Opening a PR counts as looking at its alert, however you got there. */
  alerts_see_pr: { input: prRef, output: z.object({ ok: z.literal(true) }) },
  alerts_test: {
    input: z.null(),
    output: alertsSchema.extend({ push: z.object({ sent: z.boolean(), message: z.string() }) }),
  },
});

// The published output of push-notifications' `notifications.send`.
const pushSent = z.object({ ok: z.literal(true), channels: z.array(z.enum(["web", "desktop", "mobile"])) });

const MAX_ALERTS = 50;

/** The part of bb's GitHub PR Status `pullRequests` answer read here: each environment's PR, when it has one. */
const prStatusSchema = z.record(
  z.string(),
  z.object({ outcome: z.string(), pullRequest: z.object({ url: z.string() }).optional() }),
);

/** Resolves after `ms`, or at once when the service is told to stop. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(); // told to stop during the check before it: no event comes any more
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

/** What one step shows of its log, from the end, and the longest log worth reading for it. */
const LOG_LINES = 1_000;
const LOG_BYTES = 25_000_000;

const GH_MISSING =
  "GitHub CLI (gh) was not found. Install it from https://cli.github.com and run `gh auth login`, or set a GitHub token in this plugin's settings.";
const GH_LOGGED_OUT =
  "GitHub CLI is not logged in. Run `gh auth login` (or `gh auth refresh -h github.com`), or set a GitHub token in this plugin's settings.";

function gh(args: string[]): Promise<{ stdout: string; error: NodeJS.ErrnoException | null }> {
  return new Promise((resolve) => {
    execFile(
      "gh",
      args,
      {
        timeout: 15_000,
        // bb.app launched from the Dock may not have Homebrew on PATH.
        env: { ...process.env, PATH: `${process.env.PATH ?? ""}:/opt/homebrew/bin:/usr/local/bin` },
      },
      (error, stdout) => resolve({ stdout: String(stdout), error: error as NodeJS.ErrnoException | null }),
    );
  });
}

/** The token of one gh account, or of gh's active account when `user` is empty. gh's active account is never changed. */
async function ghToken(user: string): Promise<string> {
  const { stdout, error } = await gh(["auth", "token", "--hostname", "github.com", ...(user ? ["--user", user] : [])]);
  const token = stdout.trim();
  if (error === null && token !== "") return token;
  throw new experimental_PluginRpcRefusal({
    code: "forbidden",
    message:
      error?.code === "ENOENT"
        ? GH_MISSING
        : user
          ? `GitHub CLI has no login for ${user} any more. Pick another account on My PRs, or run \`gh auth login\`.`
          : GH_LOGGED_OUT,
  });
}

/** github.com accounts logged in to gh, and which one gh itself uses. */
async function ghAccounts(): Promise<{ login: string; active: boolean }[]> {
  // gh exits non-zero when any account's token is invalid, but still prints the JSON.
  const { stdout } = await gh(["auth", "status", "--hostname", "github.com", "--json", "hosts"]);
  try {
    const hosts = JSON.parse(stdout) as { hosts?: Record<string, { login?: string; active?: boolean }[]> };
    return (hosts.hosts?.["github.com"] ?? [])
      .filter((a): a is { login: string; active?: boolean } => typeof a.login === "string")
      .map((a) => ({ login: a.login, active: a.active === true }));
  } catch {
    return [];
  }
}

interface GraphqlResponse<T> {
  data?: T | null;
  errors?: { message: string }[];
}

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    token: {
      type: "string",
      label: "GitHub token (optional)",
      description:
        "Leave empty to use the GitHub CLI login on this machine. Otherwise a token with `repo` scope (classic), or Pull requests read and write, Checks read, Actions read for a check's steps and logs (write to re-run jobs), Contents read for the lines between jobs (write to merge or delete a branch) (fine-grained); authorize it for SSO orgs. Write access is only used when you click.",
      secret: true,
    },
    notifyCi: {
      type: "boolean",
      label: "Notify when CI starts failing",
      description: "Once per job that turns red on one of your open PRs.",
      default: true,
    },
    notifyComments: {
      type: "boolean",
      label: "Notify on new comments and reviews",
      description: "From anyone but you; GitHub bot accounts are skipped.",
      default: true,
    },
    showToasts: {
      type: "boolean",
      label: "Show alerts as bb toasts",
      default: true,
    },
    showDesktop: {
      type: "boolean",
      label: "Send desktop notifications",
      description: "One system notification per check, sent through bb's Push notifications plugin to the channels on there (desktop, web, mobile).",
      default: true,
    },
    showBadge: {
      type: "boolean",
      label: "Show the unread count on My PRs",
      default: true,
    },
    ignoreAuthors: {
      type: "string",
      label: "Never notify for comments from",
      description: "Comma-separated GitHub logins, for review bots that use normal accounts.",
      default: "",
    },
    checkEveryMinutes: {
      type: "number",
      label: "Check every (minutes)",
      experimental_schema: z.number().int().min(1).max(60),
      default: 5,
    },
  });

  async function auth(): Promise<{ token: string; fromSetting: boolean }> {
    const configured = (await settings.get()).token;
    const fromSetting = typeof configured === "string" && configured.trim() !== "";
    return { token: fromSetting ? configured.trim() : await ghToken((await bb.storage.kv.get<string>("account")) ?? ""), fromSetting };
  }

  /** Every GitHub call, REST or GraphQL, goes through here so auth and errors stay in one place. */
  async function github(path: string, init: { method?: string; body?: string } = {}): Promise<Response> {
    const { token, fromSetting } = await auth();
    const res = await fetch(`https://api.github.com${path}`, {
      ...init,
      headers: {
        authorization: `bearer ${token}`,
        accept: "application/vnd.github+json",
        "content-type": "application/json",
        "user-agent": "bb-github-pr-dashboard",
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 401) {
      throw new experimental_PluginRpcRefusal({
        code: "forbidden",
        message: fromSetting
          ? "GitHub rejected the token in this plugin's settings. Update or clear it."
          : GH_LOGGED_OUT,
      });
    }
    if (!res.ok) {
      const reason = await res.json().then((b: { message?: unknown } | null) => b?.message, () => null);
      throw new Error(typeof reason === "string" ? `GitHub: ${reason} (${res.status})` : `GitHub API returned ${res.status}`);
    }
    return res;
  }

  async function graphql<T>(
    query: string,
    variables?: Record<string, unknown>,
    { mutation = false }: { mutation?: boolean } = {},
  ): Promise<T> {
    const res = await github("/graphql", { method: "POST", body: JSON.stringify({ query, variables }) });
    const body = (await res.json()) as GraphqlResponse<T>;
    // A failed write often still returns data ({ addComment: null }), so any error fails a mutation.
    const message = body.errors?.[0]?.message ?? "GitHub returned no data";
    // An expected refusal (locked thread, no permission) is not a plugin failure.
    if (mutation && body.errors?.length) throw new experimental_PluginRpcRefusal({ code: "invalid", message });
    if (body.data == null) throw new Error(message);
    // Partial errors on reads (e.g. an SSO org the token cannot see) still return data.
    if (body.errors?.length) bb.log.warn(`GitHub partial result: ${body.errors[0]!.message}`);
    return body.data;
  }

  let paused: string | null = null;
  function setPaused(next: string | null) {
    if (next === paused) return;
    paused = next;
    bb.realtime.publish(ALERTS_NEW, { alerts: [] }); // open pages re-read alerts_list
  }

  async function readAlerts(): Promise<Alert[]> {
    return (await bb.storage.kv.get<Alert[]>("alerts")) ?? [];
  }
  const summary = (alerts: Alert[]) => ({ alerts, unread: alerts.filter((a) => !a.seen).length, paused });

  // kv is the source of truth: a closed window catches up from it on next open.
  /** Stores new alerts and returns the ones worth a toast and a notification. */
  async function addAlerts(incoming: Alert[]): Promise<Alert[]> {
    if (incoming.length === 0) return [];
    const { alerts, notify } = mergeAlerts(await readAlerts(), incoming);
    await bb.storage.kv.set("alerts", alerts.slice(0, MAX_ALERTS));
    bb.realtime.publish(ALERTS_NEW, { alerts: notify }); // even when empty: open pages re-read alerts_list
    return notify;
  }

  /** One system notification for a batch. Never throws: the watcher must outlive a missing or disabled push-notifications. */
  async function pushAlerts(alerts: Alert[]): Promise<{ sent: boolean; message: string }> {
    if (alerts.length === 0) return { sent: false, message: "Nothing new to send." };
    if (!(await settings.get()).showDesktop) {
      return { sent: false, message: "Desktop notifications are off in this plugin's settings." };
    }
    let message: string;
    try {
      const { channels } = await bb.sdk.plugins.callRpc({
        pluginId: "push-notifications",
        method: "notifications.send",
        input: pushText(alerts),
        outputSchema: pushSent,
        signal: AbortSignal.timeout(15_000),
      });
      if (channels.length > 0) return { sent: true, message: `Sent to ${channels.join(", ")}.` };
      message = "Push notifications reached no channel. Turn on desktop, web or mobile in its settings.";
    } catch (cause) {
      message = `Push notifications did not send it (${cause instanceof Error ? cause.message : String(cause)}). Check that the Push notifications plugin is enabled.`;
    }
    bb.log.warn(`Desktop notification not sent: ${message}`);
    return { sent: false, message };
  }

  async function pollOnce() {
    const s = await settings.get();
    if (!s.notifyCi && !s.notifyComments) {
      await bb.storage.kv.delete("watch"); // turning back on starts from a fresh baseline
      return;
    }
    const ignore = new Set(s.ignoreAuthors.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
    const data = await graphql<{ viewer: { login: string }; open: { nodes: SearchNodes<RawWatchPr> } }>(WATCH_QUERY);
    const prs = foundPrs(data.open.nodes).map((n) => toWatched(n, ignore));
    // Keyed by account: switching gh accounts must not look like new failures.
    const saved = await bb.storage.kv.get<{ login: string; state: Record<string, WatchState> }>("watch");
    const prev = saved?.login === data.viewer.login ? saved.state : null;
    const partial = prs.length < data.open.nodes.length;
    const { alerts, next } = diffWatch(prev, prs, new Date().toISOString(), { ci: s.notifyCi, comments: s.notifyComments }, partial);
    await bb.storage.kv.set("watch", { login: data.viewer.login, state: next });
    if (prev === null) bb.log.info(`Watching ${prs.length} open PRs for ${data.viewer.login} (new baseline)`);
    if (alerts.length > 0) bb.log.info(`${alerts.length} new PR alert(s)`);
    await pushAlerts(await addAlerts(alerts));
  }

  bb.background.service("watch", {
    async start(signal) {
      let failures = 0;
      while (!signal.aborted) {
        try {
          await pollOnce();
          failures = 0;
          setPaused(null);
        } catch (cause) {
          // Logged, not thrown: a logged-out gh must not disable the plugin.
          const message = cause instanceof Error ? cause.message : String(cause);
          bb.log.warn(`PR watch skipped: ${message}`);
          // A sign-in problem needs you, so it shows at once and never slows the checks; anything else may be a blip.
          const signIn = cause instanceof experimental_PluginRpcRefusal;
          failures = signIn ? 0 : failures + 1;
          if (signIn || failures > 1) setPaused(message);
        }
        await sleep(nextCheckMinutes((await settings.get()).checkEveryMinutes, failures) * 60_000, signal);
      }
    },
  });

  /** One tab's PRs, with every tab's count. */
  async function loadTab(tab: (typeof LIST_TABS)[number]) {
    const data = await graphql<
      Record<(typeof LIST_TABS)[number], RawSearch> & { askedYou: { nodes: SearchNodes<{ id: string; url: string }> } }
    >(listQuery(tab));
    const count = (t: (typeof LIST_TABS)[number]) => data[t].issueCount;
    let search = data[tab];
    const query = detailsQuery(tab);
    if (query) {
      const ids = foundPrs(search.nodes).flatMap((n) => (n.id ? [n.id] : []));
      const batches = Array.from({ length: Math.ceil(ids.length / DETAILS_BATCH) }, (_, i) =>
        graphql<{ nodes: (Partial<RawPr> | null)[] }>(query, { ids: ids.slice(i * DETAILS_BATCH, (i + 1) * DETAILS_BATCH) }),
      );
      search = withDetails(search, (await Promise.all(batches)).flatMap((b) => b.nodes));
    }
    return {
      list: toList(search),
      counts: {
        open: count("open"),
        review: count("review"),
        reviewed: count("reviewed"),
        assigned: count("assigned"),
        merged: count("merged"),
        closed: count("closed"),
      },
      askedYou: foundPrs(data.askedYou.nodes).map((n) => n.id),
      fetchedAt: new Date().toISOString(),
    };
  }

  async function loadPr(repo: string, number: number) {
    const [owner, name] = repo.split("/");
    const data = await graphql<{ viewer: { login: string }; repository: { pullRequest: RawDetail | null } | null }>(
      PR_DETAIL_QUERY,
      { owner, name, number },
    );
    const pr = data.repository?.pullRequest;
    if (!pr) {
      throw new experimental_PluginRpcRefusal({ code: "not_found", message: `${repo}#${number} not found` });
    }
    return toDetail(pr, data.viewer.login);
  }

  async function loadWorkflows(repo: string, oid: string, files: string[]) {
    const [owner, name] = repo.split("/");
    const { repository } = await graphql<{ repository: Record<string, { text?: string | null } | null> | null }>(
      `query($owner: String!, $name: String!, ${files.map((_, i) => `$f${i}: String!`).join(", ")}) { repository(owner: $owner, name: $name) {
        ${files.map((_, i) => `f${i}: object(expression: $f${i}) { ... on Blob { text } }`).join(" ")}
      } }`,
      { owner, name, ...Object.fromEntries(files.map((file, i) => [`f${i}`, `${oid}:${file}`])) },
    );
    return Object.fromEntries(files.flatMap((file, i) => {
      const text = repository?.[`f${i}`]?.text;
      return text ? [[file, workflowJobs(text)]] : [];
    }));
  }

  // The last log read, as its steps are usually opened one after another. A finished job's log never changes.
  let lastLog: { jobId: string; loaded: Promise<[Job, string]> } | null = null;

  const loadJob = async (repo: string, jobId: string) => toJob((await (await github(`/repos/${repo}/actions/jobs/${jobId}`)).json()) as RawJob);

  async function loadLog(repo: string, jobId: string): Promise<string> {
    const res = await github(`/repos/${repo}/actions/jobs/${jobId}/logs`).catch((cause: unknown) => {
      // GitHub deletes logs after the time its repo sets.
      if (/\((404|410)\)$/.test(String(cause))) throw new experimental_PluginRpcRefusal({ code: "not_found", message: "GitHub has no log for this job any more." });
      throw cause;
    });
    const size = Number(res.headers.get("content-length"));
    if (size > LOG_BYTES) {
      await res.body?.cancel();
      throw new experimental_PluginRpcRefusal({ code: "invalid", message: `This job's log is too long to show here (${Math.round(size / 1e6)} MB).` });
    }
    return res.text();
  }

  // Read-only: any agent thread can run it with your GitHub login, so nothing here may write.
  bb.cli.register({
    name: "prs",
    summary: "Read your GitHub pull requests as JSON: what blocks each one, failing checks and unresolved comments. Read-only.",
    commands: [
      { name: "list", summary: "PRs on one tab (default: open) and what blocks each", usage: `bb prs list [${LIST_TABS.join("|")}]` },
      { name: "show", summary: "One PR's blockers, failing checks with their errors, and unresolved comments", usage: "bb prs show <owner/repo#number | GitHub PR URL>" },
    ],
    async run(argv) {
      const command = parsePrsArgs(argv, LIST_TABS);
      if (!command) {
        return { exitCode: 2, stderr: `Usage:\n  bb prs list [${LIST_TABS.join("|")}]\n  bb prs show <owner/repo#number | GitHub PR URL>\n` };
      }
      try {
        const out = "tab" in command ? listForAgent((await loadTab(command.tab)).list) : prForAgent(await loadPr(command.repo, command.number));
        return { exitCode: 0, stdout: `${JSON.stringify(out, null, 2)}\n` };
      } catch (cause) {
        return { exitCode: 1, stderr: `${cause instanceof Error ? cause.message : String(cause)}\n` };
      }
    },
  });

  bb.rpc.register(rpcContract, {
    prs_list: ({ tab }) => loadTab(tab),
    prs_history: async ({ state }) => {
      const items: ReturnType<typeof toList>["items"] = [];
      let total = 0;
      let after: string | null = null;
      // GitHub search stops at 1,000 results (10 pages of 100); older history is left out.
      for (let page = 0; page < 10; page++) {
        const data: { search: RawSearch } = await graphql<{ search: RawSearch }>(HISTORY_QUERY, { q: historyQuery(state), after });
        const list = toList(data.search);
        total = list.total;
        items.push(...list.items);
        after = data.search.pageInfo?.hasNextPage ? data.search.pageInfo.endCursor : null;
        if (!after) break;
      }
      return { total, items };
    },
    pr_detail: ({ repo, number }) => loadPr(repo, number),
    pr_files: async ({ repo, number }) => {
      // shortcut: first 100 files (one REST page); paginate if PRs this large need it.
      const [owner, name] = repo.split("/");
      type Ticks = { repository: { pullRequest: { files: { nodes: Parameters<typeof toFiles>[1] } | null } | null } | null };
      const [res, ticks] = await Promise.all([
        github(`/repos/${repo}/pulls/${number}/files?per_page=100`),
        // The diff matters more than the ticks: without them it just shows no checkboxes.
        graphql<Ticks>(VIEWED_QUERY, { owner, name, number }).catch(() => null),
      ]);
      const files = (await res.json()) as RestFile[];
      return { headOid: filesHeadOid(files), files: toFiles(files, ticks?.repository?.pullRequest?.files?.nodes) };
    },
    pr_file_viewed: async ({ prId, path, viewed }) => {
      await graphql(viewedMutation(viewed), { prId, path }, { mutation: true });
      return { ok: true as const };
    },
    pr_reply: async ({ threadId, body }) => {
      const data = await graphql<{ addPullRequestReviewThreadReply: { comment: { url: string; state: string } | null } | null }>(
        REPLY_MUTATION,
        { threadId, body },
        { mutation: true },
      );
      const comment = data.addPullRequestReviewThreadReply?.comment;
      if (!comment) throw new Error("GitHub did not post the reply");
      // With an unsubmitted review open, the reply joins it and stays hidden until submitted.
      return { url: comment.url, pending: comment.state === "PENDING" };
    },
    jira_link: async () => {
      try {
        const status = await bb.sdk.plugins.callRpc({
          pluginId: "my-jira",
          method: "auth_status",
          input: null,
          outputSchema: z.object({ site: z.object({ url: z.string() }).nullable() }).passthrough(),
        });
        return { plugin: true, siteUrl: status.site?.url ?? null };
      } catch {
        return { plugin: false, siteUrl: null }; // not installed or not running: links go to the Jira site
      }
    },
    accounts: async () => {
      const [accounts, chosen, { token }] = await Promise.all([
        ghAccounts(),
        bb.storage.kv.get<string>("account"),
        settings.get(),
      ]);
      const usingToken = typeof token === "string" && token.trim() !== "";
      const selected = accounts.find((a) => a.login === chosen)?.login ?? accounts.find((a) => a.active)?.login ?? null;
      return { accounts: accounts.map((a) => ({ login: a.login, ghActive: a.active })), selected, usingToken };
    },
    account_select: async ({ login }) => {
      const accounts = await ghAccounts();
      if (!accounts.some((a) => a.login === login)) {
        throw new experimental_PluginRpcRefusal({ code: "invalid", message: `GitHub CLI is not logged in as ${login}.` });
      }
      // gh's active account is the default: remembering it would stop following later gh switches.
      if (accounts.find((a) => a.active)?.login === login) await bb.storage.kv.delete("account");
      else await bb.storage.kv.set("account", login);
      return { selected: login };
    },
    pr_resolve_thread: async ({ threadId, resolved }) => {
      type Result = { thread: { isResolved: boolean } | null } | null;
      const data = await graphql<Record<string, Result>>(resolveThreadMutation(resolved), { threadId }, { mutation: true });
      const thread = Object.values(data)[0]?.thread;
      if (!thread) throw new Error("GitHub did not update the thread");
      return { resolved: thread.isResolved };
    },
    pr_delete_comment: async ({ id, kind }) => {
      await graphql(kind === "issue" ? DELETE_ISSUE_COMMENT_MUTATION : DELETE_REVIEW_COMMENT_MUTATION, { id }, { mutation: true });
      return { ok: true as const };
    },
    pr_comment: async ({ subjectId, body }) => {
      const data = await graphql<{ addComment: { commentEdge: { node: { url: string } } | null } | null }>(
        COMMENT_MUTATION,
        { subjectId, body },
        { mutation: true },
      );
      const url = data.addComment?.commentEdge?.node.url;
      if (!url) throw new Error("GitHub did not post the comment");
      return { url };
    },
    pr_line_comment: async ({ prId, reviewId, headOid, path, line, side, startLine, startSide, body, mode }) => {
      const range = startLine !== undefined && startSide !== undefined;
      const thread = { path, line, side, body, ...(range ? { startLine, startSide } : {}) };
      if (mode === "single" && reviewId) {
        // GitHub allows one pending review per PR; a single comment would need a second.
        throw new experimental_PluginRpcRefusal({ code: "conflict", message: "Finish your pending review first, or add this as a review comment." });
      }
      if (reviewId) {
        await graphql(reviewAddThreadMutation(range), { reviewId, ...thread }, { mutation: true });
        return { pending: true };
      }
      const data = await graphql<{ addPullRequestReview: { pullRequestReview: { state: string } | null } | null }>(
        reviewStartMutation(range),
        { prId, ...thread, headOid: headOid ?? undefined, event: mode === "single" ? "COMMENT" : null },
        { mutation: true },
      );
      const review = data.addPullRequestReview?.pullRequestReview;
      if (!review) throw new Error("GitHub did not save the comment");
      return { pending: review.state === "PENDING" };
    },
    pr_submit_review: async ({ prId, reviewId, event, body }) => {
      if (!canSubmitReview(event, body, reviewId ? 1 : 0)) {
        throw new experimental_PluginRpcRefusal({
          code: "invalid",
          message: event === "REQUEST_CHANGES" ? "Say what needs to change." : "Write a comment or add line comments first.",
        });
      }
      const data = await graphql<Record<string, { pullRequestReview: { url: string; state: string } | null } | null>>(
        reviewId ? REVIEW_SUBMIT_PENDING_MUTATION : REVIEW_SUBMIT_NEW_MUTATION,
        reviewId ? { reviewId, event, body: body || null } : { prId, event, body: body || null },
        { mutation: true },
      );
      const review = Object.values(data)[0]?.pullRequestReview;
      if (!review) throw new Error("GitHub did not submit the review");
      return { url: review.url, state: review.state };
    },
    pr_discard_review: async ({ reviewId }) => {
      const data = await graphql<{ deletePullRequestReview: { pullRequestReview: { id: string } | null } | null }>(
        REVIEW_DISCARD_MUTATION,
        { reviewId },
        { mutation: true },
      );
      if (!data.deletePullRequestReview?.pullRequestReview) throw new Error("GitHub did not discard the review");
      return { discarded: true };
    },
    pr_edit: async ({ prId, title, body }) => {
      const data = await graphql<{ updatePullRequest: { pullRequest: { title: string } | null } | null }>(
        updatePrMutation(title !== undefined ? "title" : "body"),
        title !== undefined ? { prId, title } : { prId, body },
        { mutation: true },
      );
      const pr = data.updatePullRequest?.pullRequest;
      if (!pr) throw new Error("GitHub did not update the pull request");
      return { title: pr.title };
    },
    pr_set_state: async ({ prId, action }) => {
      const data = await graphql<Record<string, { pullRequest: { state: string } | null } | null>>(
        { close: CLOSE_PR_MUTATION, reopen: REOPEN_PR_MUTATION, ready: READY_PR_MUTATION, draft: DRAFT_PR_MUTATION }[action],
        { prId },
        { mutation: true },
      );
      const pr = Object.values(data)[0]?.pullRequest;
      if (!pr) throw new Error(`GitHub did not change the pull request (${action})`);
      return { state: pr.state };
    },
    pr_rerun: async ({ repo, runIds }) => {
      const results = await Promise.allSettled(
        runIds.map((id) => github(`/repos/${repo}/actions/runs/${id}/rerun-failed-jobs`, { method: "POST" })),
      );
      const failed = results.find((r) => r.status === "rejected");
      return {
        started: results.filter((r) => r.status === "fulfilled").length,
        refused: failed ? (failed.reason instanceof Error ? failed.reason.message : String(failed.reason)) : null,
      };
    },
    pr_workflows: ({ repo, oid, files }) => loadWorkflows(repo, oid, files),
    pr_check_job: ({ repo, jobId }) => loadJob(repo, jobId),
    pr_check_log: async ({ repo, jobId, step }) => {
      if (lastLog?.jobId !== jobId) {
        const loaded = Promise.all([loadJob(repo, jobId), loadLog(repo, jobId)]);
        lastLog = { jobId, loaded };
        // A failed try is not kept, so opening the step again asks again.
        loaded.catch(() => (lastLog = lastLog?.loaded === loaded ? null : lastLog));
      }
      const [job, log] = await lastLog.loaded;
      const lines = stepLog(log, job.steps, step);
      const cut = Math.max(0, lines.length - LOG_LINES);
      return { lines: lines.slice(cut).map((l) => ({ ...l, text: l.text.slice(0, 2_000) })), cut };
    },
    pr_merge: async ({ prId, headOid, method }) => {
      const data = await graphql<{ mergePullRequest: { pullRequest: { state: string } | null } | null }>(
        MERGE_PR_MUTATION,
        { prId, headOid, method },
        { mutation: true },
      );
      const pr = data.mergePullRequest?.pullRequest;
      if (!pr) throw new Error("GitHub did not merge the pull request");
      return { state: pr.state };
    },
    pr_auto_merge: async ({ prId, headOid, method }) => {
      await graphql(ENABLE_AUTO_MERGE_MUTATION, { prId, headOid, method }, { mutation: true });
      return { ok: true as const };
    },
    pr_auto_merge_cancel: async ({ prId }) => {
      await graphql(DISABLE_AUTO_MERGE_MUTATION, { prId }, { mutation: true });
      return { ok: true as const };
    },
    pr_delete_branch: async ({ prId }) => {
      const { node } = await graphql<{ node: RawBranch | null }>(BRANCH_QUERY, { prId });
      if (!node?.headRef || !canDeleteBranch(node)) throw new Error("the branch changed, is in use again or is already gone");
      const based = await github(`/repos/${node.repository.nameWithOwner}/pulls?state=open&per_page=1&base=${encodeURIComponent(node.headRefName)}`);
      const [other] = (await based.json()) as { number: number }[];
      if (other) throw new Error(`#${other.number} is still based on it`);
      await graphql(DELETE_BRANCH_MUTATION, { refId: node.headRef.id }, { mutation: true });
      return { ok: true as const };
    },
    pr_update_branch: async ({ prId, headOid }) => {
      await graphql(UPDATE_BRANCH_MUTATION, { prId, headOid }, { mutation: true });
      return { ok: true as const };
    },
    pr_agent_target: async ({ repo, number, headRefName }) => {
      const projects = await bb.sdk.projects.list();
      const threads: Awaited<ReturnType<typeof bb.sdk.threads.list>> = [];
      // shortcut: the first 1,000 open threads; page further if someone keeps more.
      const PAGE = 100;
      for (let offset = 0; offset < 1000; offset += PAGE) {
        const page = await bb.sdk.threads.list({ limit: PAGE, offset });
        threads.push(...page);
        if (page.length < PAGE) break;
      }
      const onBranch = threads.filter((t) => t.environmentId !== null && t.environmentBranchName === headRefName);
      const prUrlByEnvironment: Record<string, string> = {};
      if (onBranch.length > 0) {
        try {
          const rows = await bb.sdk.plugins.callRpc({
            pluginId: "bb--github-pr-status",
            method: "pullRequests",
            input: { keys: [...new Set(onBranch.map((t) => t.environmentId!))] },
            outputSchema: prStatusSchema,
          });
          for (const [environmentId, row] of Object.entries(rows)) {
            if (row.pullRequest) prUrlByEnvironment[environmentId] = row.pullRequest.url;
          }
        } catch (cause) {
          // Disabled or failing: the project's git remote decides instead.
          bb.log.warn(`GitHub PR Status lookup skipped: ${cause instanceof Error ? cause.message : String(cause)}`);
        }
      }
      const target = agentTarget({ url: `https://github.com/${repo}/pull/${number}`, repo, headRefName }, onBranch, projects, prUrlByEnvironment);
      return { ...target, threads: linkCandidates(threads, projects, target) };
    },
    alerts_list: async () => summary(await readAlerts()),
    alerts_mark_seen: async () => {
      const alerts = (await readAlerts()).map((a) => ({ ...a, seen: true }));
      await bb.storage.kv.set("alerts", alerts);
      bb.realtime.publish(ALERTS_SEEN, {});
      return summary(alerts);
    },
    alerts_see_pr: async (pr) => {
      const alerts = seePr(await readAlerts(), pr);
      if (alerts) {
        await bb.storage.kv.set("alerts", alerts);
        bb.realtime.publish(ALERTS_SEEN, {});
      }
      return { ok: true as const };
    },
    alerts_test: async () => {
      const at = new Date().toISOString();
      const push = await pushAlerts(await addAlerts([{
        id: `test:${at}`, kind: "test", repo: "", number: 0, url: "", seen: false, at,
        headline: "Test alert from GitHub PR Dashboard",
        detail: "This is how CI failures and new comments on your PRs will reach you.",
      }]));
      return { ...summary(await readAlerts()), push };
    },
  });
}
