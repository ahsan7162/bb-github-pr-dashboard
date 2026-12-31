# GitHub PR Dashboard for bb

See why each of your pull requests is stuck, and get it unstuck, without leaving [bb](https://getbb.app).

https://github.com/user-attachments/assets/fffbf9cf-a736-4072-aa56-5df9be84210c

## Get started

```sh
bb plugin install git:https://github.com/ahsan7162/bb-github-pr-dashboard.git@^0.3.0
```

1. Sign in to GitHub on the machine that runs bb: `gh auth login`. A token works, too: see [Setup](docs/setup.md#requirements).
2. Open **My PRs** in bb's navigation.
3. Pick a pull request. What blocks it is at the top.

It is also in the [bb marketplace](https://getbb.app/marketplace/bb-github-pr-dashboard).

## What you get

- **Every pull request you are part of, in one tab:** yours, the ones waiting for your review, reviewed, assigned, merged and
  closed. [The list](docs/list.md)
- **Why each one is not merged yet:** failing checks with the jobs named, changes requested, open comments, conflicts, or
  another pull request it is stacked on.
- **Checks as a map:** what ran, what it waited for and what failed, with the log open at the first error.
- **Review without leaving bb:** read the diff, comment on a line, reply, approve or request changes.
  [A pull request](docs/pull-request.md)
- **Fix with agent:** pick comments and failed jobs, and send them to an agent as one prompt.
  [Fix with agent](docs/fix-with-agent.md)
- **Merge** once the checks are green, or let GitHub merge it when it is ready.
- **Alerts** when CI starts failing or someone comments. [Alerts](docs/alerts.md)

<img alt="The My PRs list: a ring and four stops show how far each pull request is" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/1-list.webp" />

| | |
| --- | --- |
| [<img alt="The Overview tab: Your move and Waiting on others" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/2-overview.webp" />](docs/pull-request.md#overview) | [<img alt="The Checks tab: a map of the jobs, with the failed ones in red" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.9/3-checks.webp" />](docs/pull-request.md#checks) |
| [<img alt="The Files tab with a review comment under its line" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/4-files.webp" />](docs/pull-request.md#files) | [<img alt="The Comments tab: open comments and who each waits on" src="https://github.com/ahsan7162/bb-github-pr-dashboard/releases/download/v0.3.8/5-comments.webp" />](docs/pull-request.md#comments) |

## Guides

| Guide | What it covers |
| --- | --- |
| [The list](docs/list.md) | The tabs, search, Done and Snooze, and the keys |
| [A pull request](docs/pull-request.md) | Overview, Checks, Files, Commits and Comments, reviewing, merging, the ⋯ menu, Jira |
| [Fix with agent](docs/fix-with-agent.md) | Pick comments and failed jobs, and send them to an agent as one prompt |
| [Alerts](docs/alerts.md) | What alerts you, how, and the settings |
| [Setup and privacy](docs/setup.md) | The GitHub login or token, its permissions, and what is sent to GitHub |

## Good to know

- It works with github.com only, not with GitHub Enterprise Server.
- It writes to GitHub only when you click. [What it sends](docs/setup.md#what-it-sends)
- Agents can read the same data with `bb prs`, and can't change anything with it.

## Development

```sh
npm install
npm test
bb plugin install .
```

How the code is laid out, and how to release, is in [Development](docs/development.md).

## License

MIT. See [LICENSE](LICENSE).
