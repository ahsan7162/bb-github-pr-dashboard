# Alerts

[All guides](README.md)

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
checks delivery.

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
