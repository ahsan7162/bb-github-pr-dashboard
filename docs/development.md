# Development

[All guides](README.md)

```sh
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
range in the README and the store entry's range raised, since `^0.3.0` does not reach 0.4.

Keep media out of git: bb runs a full `git clone` of this repository on every
install, so every branch and tag ships. Add README media by dragging it into the
README in GitHub's web editor, which stores it as an attachment outside git, or by
attaching it to the release and linking it.

The one exception is the bb store, which reads its pictures from the repository. They
are the `.webp` files in `screenshots/`, listed under `bbMarketplace` in
`package.json`, and the store shows new ones after the next release. Replace them only
when the design changes: the old copies stay in the history, and so in every install.

`npm test` fails if any other media file, or anything over 1 MB, is reachable from any
branch or tag.
