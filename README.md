
# GitHub PR Dashboard for bb

See why each pull request is stuck, and get it unstuck, without leaving [bb](https://getbb.app).



https://github.com/user-attachments/assets/fffbf9cf-a736-4072-aa56-5df9be84210c


```
bb plugin install git:https://github.com/ahsan7162/bb-github-pr-dashboard.git@^0.3.0
```

Or install **GitHub PR Dashboard** from bb's plugin store. It uses your GitHub CLI
login (`gh auth login`) or a token; see [Requirements](#requirements).

## What you get

- **Every pull request you are part of, in one tab.** A **My PRs** page in the bb
  rail with **Open**, **Review requested** (you or your teams), **Reviewed**,
  **Assigned**, **Merged** and **Closed**, grouped by repository, newest first.
- **Know when a review needs redoing.** **Reviewed** keeps the open pull requests you
  reviewed with your verdict, and turns amber when the author pushes after your
  review or it was dismissed.
- **Why each one is not merged yet.** Every open pull request leads with its
  blockers: draft, stacked on another pull request, merge conflicts, failing CI
  with the failing jobs named, CI running, changes requested, unresolved comments,
  or waiting on a review. Four stops (checks, review, comments, merge) show how far it
  has come and where it is stuck.
- **Fix it from bb.** Read the failing checks, walk the changed files with review
  threads under their lines, reply, comment on a line or a range, submit a review,
  mark it ready for review, and close or reopen it. Or pick review comments and failed
  jobs with **Fix with agent** and send them to an agent as one prompt.
- **Find anything in a long queue.** Search, hide repositories, fold groups, and
  reach your whole Merged and Closed history.
- **Move by keyboard.** From the list to a pull request, between its files and
  comments, and on to the next pull request.
- **Hear about changes.** Alerts when CI starts failing or someone comments.
- **PR links open here.** Click a github.com pull request link anywhere in bb (an
  agent's message, the PR link beside the composer or in the Info tab) and it opens
  in My PRs, or on GitHub if My PRs cannot load it. Cmd/Ctrl-click and "Open on
  GitHub" links still go to GitHub.

<img alt="The My PRs list: a ring and four stops show how far each pull request is" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/1-list.webp" />



## The list

- Each row shows the title, what blocks it most, the failing jobs, lines added and removed,
  and when it was last updated. The ring beside it has a quarter for each of the four
  stops. A pull request with nothing blocking it says so.
- **Search** by title, #number, repository or author. It matches every word you type.
- **Repos** filters each tab to the repositories you pick, with Select all and
  Deselect all. Hidden repositories are remembered across restarts.
- **Done** hides an open pull request until something new happens on it; **Snooze** hides it for an hour, until
  tomorrow or until Monday. Both can be undone, stay on this computer and change nothing on GitHub, so the tab
  counts still include them.
- **Fold** a repository's group from its heading, or **Collapse all** and **Expand
  all**. Folds are remembered per tab.
- On **Merged** and **Closed**, search and Repos cover your whole history (up to the
  1,000 results GitHub search returns), not only the latest 30.
- The Open tab adds totals (ready to merge, CI failing, changes requested, unresolved
  comments) and a "New since you last looked" list of alerts. Click a total to see only
  those pull requests, and again to see them all.
- Coming back from a pull request returns you to where you were in the list.

<img alt="Merged pull requests in violet and closed ones in red" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/6-status.webp" />



## A pull request

The header shows its state, its branches (click one to copy its name), lines added
and removed, its reviewers with each one's verdict (or that a review is still
requested), its labels, where it sits in a stack, and what blocks it as the headline, beside
the same four stops. Click **Checks**, **Review** or **Comments** there to open that tab. A pencil
beside the title edits it, when GitHub lets you. **Previous** and **Next** step through the list as you left it.

<img alt="The Overview tab: Your move, Waiting on others, the description and the activity" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/2-overview.webp" />


- **Overview** (first): **Your move** lists what the pull request needs from you in plain
  words (fix a check, answer someone, review it) and **Waiting on others** what it needs
  from everyone else; click a line to go there. Then the description, with a pencil to
  edit it, and its story in order: commits, comments and reviews with their line
  comments. Filter it by kind, and add your own comment at the end.
- **Checks**: a map of every check, one panel per workflow with those in trouble first. Jobs stand
  left to right as they wait for each other, the line flows into the one that runs now, and jobs still
  to come are outlined with what they wait for. The copies a matrix makes of a job are one box. Point at
  a job to light up what it waited for and what waits for it.
  Click a job for its errors, its steps with how long each took, and the log of any step, opened at its
  first error. The first failing job is open already, at the step that failed. Other tools' checks
  show what they reported and a link. GitHub gives the first 100 checks; the tab says how many more there are.
- **Files**: a file list beside the diff, bb's syntax-highlighted diff viewer inline
  or side by side, and every review thread as a band under its line.
- **Commits**: every commit, newest first, with its CI result and a link to it on
  GitHub. If you reviewed before, the commits pushed since your latest review are
  marked, so a re-review knows where to start.
- **Comments**: unresolved threads first, each with its diff, every reply, who it
  waits on, and **Show in diff** to jump to its line.
- On your own pull request, mark a draft **Ready for review** or **Convert to draft**; **close** an open pull
  request (with a confirm step) or **reopen** a closed one.
- **Merge when ready** tells GitHub to merge a blocked pull request once its rules are met (with a confirm step), in
  repos that allow auto-merge; you can cancel it.
- **Delete branch** on a merged pull request removes its branch (with a confirm step), unless the branch changed since,
  has a new pull request, or another open one is based on it.
- **Update branch** merges the base branch into the pull request's (with a confirm step), when GitHub allows it.
- **Viewed** on each file is the same tick as on GitHub's page. It closes the file, and says when the file changed since.
- Unsent comments and replies are kept on this computer until you send or cancel them; a review summary, until you
  submit it or empty the box.
- **Re-run failed jobs** on the Checks tab restarts the failed GitHub Actions jobs.
- Once every required check is green (every check when none is required), no review is missing or asks for
  changes and GitHub does not report it blocked, **Merge** an open pull request (with a confirm step), using the repo's default merge method, or another
  it allows (your last choice is kept per repo). The merge is refused if new commits landed after the checks you saw.

<img alt="The Checks tab: a map of the jobs, with the failed ones in red" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.9/3-checks.webp" />

<img alt="The Files tab with a review comment under its line" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/4-files.webp" />

<img alt="The Commits tab with each commit's CI result" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/7-commits.webp" />



### Fix with agent

Every unresolved review thread (in Comments and under its line in Files) and every
failed job you open in Checks has a **Fix with agent** button. A click picks that finding (the
button shows a tick; click again to unpick it). While anything is picked, a bar under
every tab reads "3 to fix" with **Send to agent** and **Clear**. Picks stay while you
switch tabs, and clear when you send them or move to another pull request.

**Send to agent** writes one prompt with the pull request's link, repository and branch,
then each picked finding in the pull request's order: for a review comment, the file,
line or range and the comment with every reply and who wrote each; for a failed job, its
name, its error annotations and its log link. The agent is asked to work through them in
order, say why if a comment is wrong instead of changing the code, and finish with a
short summary. A thread in your pending review can't be picked, so its button sends it
at once.

- If a bb thread is working on the pull request's branch in its repository, the prompt
  goes to that thread (queued if it is busy) and a toast links to it. The newest such
  thread wins. bb's GitHub PR Status confirms the environment's pull request when it
  knows it; otherwise the project's git remote has to match the repository.
- Otherwise bb's New thread screen opens with the prompt filled in, in the
  pull request's project (see below), so you choose where it runs.


### The ⋯ menu

- **Link to thread**: pick any bb thread (the PR's branch thread and its project's threads come first) and send it
  the pull request's link, title and branches as context.
- **Ask a question** and **Explain this PR** open New thread with the pull request filled in.
- **Fix findings in a thread** sends every unresolved review thread and failed job at once, the way Send to agent
  sends the ones you picked.
- **Open on GitHub**, **Copy link**, **Copy PR number**, and **Close pull request** (with a confirm step).

New threads start in the pull request's project: the one whose git remote is the repository, else one named like it
(`Billing API` for `acme/billing-api`), but never a guess between two.

<img alt="The menu of a pull request" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/8-menu.webp" />



### Jira

Jira issue keys in the title and Markdown (only for projects the pull request names in its title, branch or a Jira
link, so `UTF-8` never becomes one) and Jira issue links open in bb's **My Jira** plugin when it is installed and
running, or on your Jira site otherwise.

### Reviewing

Press **+** on a line, or select line numbers (Shift-click or drag for a range), to
comment. Post a single comment, or start a review that only you can see until you
finish it as **Comment**, **Approve** or **Request changes**, or discard it. Reply to
any thread where it is, **Resolve** or **Unresolve** it when GitHub lets you, and delete your own comments and replies (after a confirm
step) from the trash button beside them. Nothing is written to GitHub until you click.

<img alt="The Comments tab: open comments and who each waits on" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/5-comments.webp" />



## Keyboard

| Key | Where | What it does |
|---|---|---|
| `j` `k` | List | Next and previous pull request |
| `Enter` | List | Open the focused pull request |
| `/` | List | Search |
| `j` `k` | Pull request | Next and previous file |
| `n` `p` | Pull request | Next and previous unresolved comment |
| `[` `]` | Pull request | Previous and next pull request in the list |
| `?` | Both | Show or hide the keys for this page |

The keys never fire while you type, in a dialog, or inside the diff viewer's own
controls.

## Alerts

Every 5 minutes, the plugin checks your open pull requests and alerts you when a CI
job starts failing, or when someone else comments or reviews. Each alert shows as a
bb toast, adds a count to the My PRs icon, and waits in the "New since you last
looked" list. Each check also sends one desktop notification through bb's built-in
Push notifications plugin (several alerts become one summary), to the channels turned
on there: desktop, web and registered phones. Clicking it opens bb; the toast's
**Open** goes to the pull request. If Push notifications is disabled, the toast and
badge still work and the plugin log says why nothing was sent. GitHub bot accounts
are skipped. A pull request has one waiting alert at a time: later news joins it quietly, and you
are told again only after you have looked at My PRs or opened that pull request. The bell on My PRs opens the settings, where **Send test notification**
checks delivery:

```
bb plugin config bb-github-pr-dashboard set notifyCi false
bb plugin config bb-github-pr-dashboard set notifyComments false
bb plugin config bb-github-pr-dashboard set showToasts false    # no bb toasts
bb plugin config bb-github-pr-dashboard set showDesktop false   # no desktop notifications
bb plugin config bb-github-pr-dashboard set showBadge false     # no count on My PRs
bb plugin config bb-github-pr-dashboard set ignoreAuthors "some-review-bot, ci-helper"
bb plugin config bb-github-pr-dashboard set checkEveryMinutes 10
bb plugin rpc call bb-github-pr-dashboard alerts_test   # send a test alert and notification
```

The first check for an account only records a baseline. Hiding a repository in the
list does not mute its alerts.

## Requirements

- A GitHub account on github.com (GitHub Enterprise Server is not supported yet).
- By default, the [GitHub CLI](https://cli.github.com) login on the machine running bb
  (`gh auth login`), so each user sees their own pull requests. If gh has more than
  one github.com account, a picker on My PRs chooses which one the plugin uses; gh's
  own active account is left alone.
- Or a personal access token:

  ```
  bb plugin config bb-github-pr-dashboard set token <token>
  ```

  A classic token needs `repo`. A fine-grained one needs Pull requests read and
  write, Checks read, Actions read for the steps and logs of a check (write to re-run failed
  jobs), Contents read for the lines between jobs (write to merge or delete a branch). Write
  access is only used when you click.
  For organizations that enforce SAML SSO, authorize the token for them, or their
  pull requests are left out.
- Alerts run while the bb server runs. Desktop notifications need bb's Push
  notifications plugin enabled; its desktop and web banners appear while a bb window
  is open (any page, not only My PRs), and registered phones get them regardless.

## What it sends

Requests go to GitHub only for what you open, all from the bb server: one GraphQL
request for the tab you open (with every tab's count) and one per 10 open pull requests
on it, one for a pull request (again every 30 seconds while its checks run), two when
you open its Files tab, one for the workflow files behind its checks when you open its Checks tab, one for the
steps of each GitHub Actions job shown there (the first failing one opens by itself; a running one is read again
with the page) and two for the first log read in a job, the Merged or Closed history only when you
search or filter it, and one per alert check. **Send to agent** asks bb, not GitHub, which thread is on the
branch (bb's GitHub PR Status may check with GitHub). Alerts and their state stay in this
plugin's storage on your bb server. Desktop notifications hand each alert's headline
(repository, number, who) and pull request title to bb's Push notifications plugin,
which forwards them to registered phones through its push relay (Expo by default);
turn `showDesktop` off to keep them on the server. The page loads 169 KB of script and 204 KB of CSS
(52 KB and 14 KB gzipped); an install takes about 11 MB on disk.

## Develop

```
npm install
npm test
bb plugin install .
bb plugin dev          # rebuild and reload on save
echo '{"tab":"open"}' > tab.json   # open, review, assigned, merged or closed
bb plugin rpc call bb-github-pr-dashboard prs_list --input-file tab.json
echo '{"repo":"owner/name","number":1}' > in.json
bb plugin rpc call bb-github-pr-dashboard pr_detail --input-file in.json
```

- `bb prs list [tab]` and `bb prs show owner/repo#12` print the same data as JSON for agents. Read-only, with your
  GitHub login: any bb agent thread can run them.
- `server.ts`: `accounts` and `account_select` (which gh login to use), the `prs_list`, `prs_history`, `pr_detail` and `pr_files` RPCs; `pr_workflows` (which job waits for which, read from the workflow files), `pr_check_job` (a job's steps) and `pr_check_log` (one step's lines, the last 1,000); the
  writes `pr_reply`, `pr_comment`, `pr_line_comment`, `pr_submit_review`,
  `pr_discard_review`, `pr_delete_comment`, `pr_edit` (title and description) and `pr_set_state` (close,
  reopen, ready, draft), each sent only on an explicit click;
  `pr_agent_target`, which finds the bb thread on a pull request's branch, its project and the threads to link;
  `jira_link`, which asks My Jira whether it runs; the `watch` background service, which sends desktop notifications through
  push-notifications' `notifications.send`; and the `alerts_*` RPCs. Gets a token
  from the `token` setting, else from `gh auth token`.
- `queries.ts`: the GraphQL text (server only). `prs.ts`: the pure mapping to rows,
  blockers, checks, their map, steps and logs, threads and the timeline. `prs.test.ts`: its tests and the alert
  diff's.
- `app.tsx`: the list page (`app.slots.navPanel`); `prs/<owner>/<repo>/<number>`
  opens a pull request (`detail.tsx`). `parts.tsx` holds shared pieces, `alerts.tsx`
  the alert listener, badge, strip and settings section.
- `MASTER.md`: the design system; `tokens.css` holds its values as CSS variables.
- `PLUGIN_OVERVIEW.md`: the store listing text; keep it in step with
  `bb.description` in `package.json`.

## Release

Bump `version` in `package.json`, run `npm test` and `bb plugin build`, commit, then
tag `vX.Y.Z` and push the tag. Never move a published tag; bb refuses a tag that
points at a different commit. A new 0.x minor (0.3 to 0.4) also needs the install
range above and the store entry's range raised, since `^0.3.0` does not reach 0.4.

Keep media out of git: bb runs a full `git clone` of this repository on every
install, so every branch and tag ships. Add README media by dragging it into the
README in GitHub's web editor, which stores it as an attachment outside git, or by
attaching it to the release and linking it.
`npm test` fails if a media file or anything over 1 MB is reachable from any branch
or tag.
