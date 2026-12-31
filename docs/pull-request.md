# A pull request

[All guides](README.md) · [Fix with agent](fix-with-agent.md) · [Keyboard](list.md#keyboard)

The header shows its state, its branches (click one to copy its name), lines added
and removed, its reviewers with each one's verdict (or that a review is still
requested), its labels, where it sits in a stack, and what blocks it as the headline, beside
the same four stops. Click **Checks**, **Review** or **Comments** there to open that tab. A pencil
beside the title edits it, when GitHub lets you. **Previous** and **Next** step through the list as you left it.

<img alt="The Overview tab: Your move, Waiting on others, the description and the activity" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/2-overview.webp" />

## Overview

**Your move** lists what the pull request needs from you in plain
words (fix a check, answer someone, review it) and **Waiting on others** what it needs
from everyone else; click a line to go there. Then the description, with a pencil to
edit it, and its story in order: commits, comments and reviews with their line
comments. Filter it by kind, and add your own comment at the end.

## Checks

A map of every check, one panel per workflow with those in trouble first. Jobs stand
left to right as they wait for each other, the line flows into the one that runs now, and jobs still
to come are outlined with what they wait for. The copies a matrix makes of a job are one box. Point at
a job to light up what it waited for and what waits for it.
Click a job for its errors, its steps with how long each took, and the log of any step, opened at its
first error. The first failing job is open already, at the step that failed. Other tools' checks
show what they reported and a link. GitHub gives the first 100 checks; the tab says how many more there are.

**Re-run failed jobs** on the Checks tab restarts the failed GitHub Actions jobs.

<img alt="The Checks tab: a map of the jobs, with the failed ones in red" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.9/3-checks.webp" />

<img alt="A failed job, open at the step that failed and its log" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.9/9-job.webp" />

## Files

A file list beside the diff, bb's syntax-highlighted diff viewer inline
or side by side, and every review thread as a band under its line.

**Viewed** on each file is the same tick as on GitHub's page. It closes the file, and says when the file changed since.

<img alt="The Files tab with a review comment under its line" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/4-files.webp" />

## Commits

Every commit, newest first, with its CI result and a link to it on
GitHub. If you reviewed before, the commits pushed since your latest review are
marked, so a re-review knows where to start.

<img alt="The Commits tab with each commit's CI result" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/7-commits.webp" />

## Comments

Unresolved threads first, each with its diff, every reply, who it
waits on, and **Show in diff** to jump to its line.

<img alt="The Comments tab: open comments and who each waits on" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/5-comments.webp" />

## Reviewing

Press **+** on a line, or select line numbers (Shift-click or drag for a range), to
comment. Post a single comment, or start a review that only you can see until you
finish it as **Comment**, **Approve** or **Request changes**, or discard it. Reply to
any thread where it is, **Resolve** or **Unresolve** it when GitHub lets you, and delete your own comments and replies (after a confirm
step) from the trash button beside them. Nothing is written to GitHub until you click.

Unsent comments and replies are kept on this computer until you send or cancel them; a review summary, until you
submit it or empty the box.

## Merging, drafts and branches

- Once every required check is green (every check when none is required), no review is missing or asks for
  changes and GitHub does not report it blocked, **Merge** an open pull request (with a confirm step), using the repo's default merge method, or another
  it allows (your last choice is kept per repo). The merge is refused if new commits landed after the checks you saw.
- **Merge when ready** tells GitHub to merge a blocked pull request once its rules are met (with a confirm step), in
  repos that allow auto-merge; you can cancel it.
- **Delete branch** on a merged pull request removes its branch (with a confirm step), unless the branch changed since,
  has a new pull request, or another open one is based on it.
- **Update branch** merges the base branch into the pull request's (with a confirm step), when GitHub allows it.
- On your own pull request, mark a draft **Ready for review** or **Convert to draft**; **close** an open pull
  request (with a confirm step) or **reopen** a closed one.

## The ⋯ menu

- **Link to thread**: pick any bb thread (the PR's branch thread and its project's threads come first) and send it
  the pull request's link, title and branches as context.
- **Ask a question** and **Explain this PR** open New thread with the pull request filled in.
- **Fix findings in a thread** sends every unresolved review thread and failed job at once, the way Send to agent
  sends the ones you picked.
- **Open on GitHub**, **Copy link**, **Copy PR number**, and **Close pull request** (with a confirm step).

New threads start in the pull request's project: the one whose git remote is the repository, else one named like it
(`Billing API` for `acme/billing-api`), but never a guess between two.

<img alt="The menu of a pull request" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/8-menu.webp" />

## Jira

Jira issue keys in the title and Markdown (only for projects the pull request names in its title, branch or a Jira
link, so `UTF-8` never becomes one) and Jira issue links open in bb's **My Jira** plugin when it is installed and
running, or on your Jira site otherwise.
