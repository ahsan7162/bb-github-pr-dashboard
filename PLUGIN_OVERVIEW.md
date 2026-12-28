A **My PRs** page in the bb navigation rail for every pull request (PR) you are part of, with a detail view for each.

## The list

- **Open**, **Review requested**, **Reviewed**, **Assigned**, **Merged** and **Closed** tabs with counts, grouped by repository.
- Each open PR leads with what blocks it: draft, stacked on another PR, merge conflicts, failing CI with the jobs named, CI running, changes requested, unresolved comments, or waiting on a review. Four stops (checks, review, comments, merge) show how far it has come.
- Totals for ready to merge, CI failing, changes requested and unresolved comments; click one to see only those PRs.
- **Reviewed** turns amber when the author pushes after your review, so you know to look again.
- Search by title, #number, repo or author; hide or fold repos. On Merged and Closed, search reaches up to 1,000 PRs.
- **Done** hides an open PR until something new happens; **Snooze** hides it for a while. Both have Undo and stay on your computer.
- A github.com PR link clicked anywhere in bb opens here.

## A pull request

- The header says what blocks it, beside the same four stops; click one to open its tab.
- **Overview**: what the PR needs from you and from others, in plain words with links, then the description and everything that happened: commits, comments and reviews, with a box for yours.
- **Checks** as a map: each workflow's jobs in the order they wait for each other, live while they run, with the ones in trouble first. Open a job to see its errors, its steps with their times, and the log of any step, opened at its first error. Failed GitHub Actions jobs can be re-run.
- **Files**: syntax-highlighted diffs, inline or side by side, with threads under their lines. Comment on a line or a range, then Comment, Approve or Request changes. **Viewed** ticks stay in step with GitHub, and unsent comments survive a reload.
- **Commits** with CI, marking those since your review.
- **Comments**: unresolved first, with who each waits on. Reply, resolve, or delete your own.
- **Fix with agent** picks comments and failed jobs and sends them as one prompt to the bb thread on the PR's branch, or to a new thread.
- Merge once every required check is green and no review blocks it, with the method you pick, or let GitHub merge it when it is ready. Update a branch that is behind, and delete it after merging.
- Mark a draft ready, close or reopen a PR, and edit its title or description.
- Jira keys open in bb's My Jira plugin when it runs, else on your Jira site.
- Move by keyboard throughout; ? shows every key.

## Alerts

- Every 5 minutes (adjustable), the plugin checks your open PRs and alerts you when CI starts failing or someone else comments or reviews.
- Alerts show as a toast, a count on **My PRs** and a list, plus a notification through bb's Push notifications plugin. Each PR has one waiting alert at a time.
- The bell on My PRs picks what alerts you, how, and which bots to ignore.

## For agents

`bb prs` gives your agents a read-only view as JSON: what blocks each PR, failing checks and unresolved comments. It uses your GitHub login.

## How it works

Requests go to GitHub, from the bb server, only for what you open and for alert checks. Nothing is written to GitHub except what you send. Notifications pass each alert's headline and PR title to Push notifications, which can forward them to phones.

## Requirements

- The [GitHub CLI](https://cli.github.com) login on the machine running bb (`gh auth login`); with several accounts, pick one on My PRs.
- Or a token: `repo` scope (classic), or Pull requests read and write, Checks read, Actions read for steps and logs (write to re-run jobs), Contents read for the lines between jobs (write to merge or delete a branch), fine-grained; authorized for SAML SSO organizations.
- Notifications need the Push notifications plugin; desktop and web banners appear while a bb window is open.
- github.com only; GitHub Enterprise Server is not supported yet.
