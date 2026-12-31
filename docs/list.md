# The list

A **My PRs** page in the bb rail with every pull request you are part of. [All guides](README.md).

<img alt="The My PRs list: a ring and four stops show how far each pull request is" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/1-list.webp" />

## The tabs

**Open**, **Review requested** (you or your teams), **Reviewed**, **Assigned**, **Merged** and **Closed**, grouped by repository, newest first.

- **Know when a review needs redoing.** **Reviewed** keeps the open pull requests you
  reviewed with your verdict, and turns amber when the author pushes after your
  review or it was dismissed.
- **Why each one is not merged yet.** Every open pull request leads with its
  blockers: draft, stacked on another pull request, merge conflicts, failing CI
  with the failing jobs named, CI running, changes requested, unresolved comments,
  or waiting on a review. Four stops (checks, review, comments, merge) show how far it
  has come and where it is stuck.

<img alt="Merged pull requests in violet and closed ones in red" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/6-status.webp" />

## Working through it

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

## Links to pull requests

Click a github.com pull request link anywhere in bb (an
agent's message, the PR link beside the composer or in the Info tab) and it opens
in My PRs, or on GitHub if My PRs cannot load it. Cmd/Ctrl-click and "Open on
GitHub" links still go to GitHub.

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
