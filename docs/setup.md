# Setup and privacy

[All guides](README.md)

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
