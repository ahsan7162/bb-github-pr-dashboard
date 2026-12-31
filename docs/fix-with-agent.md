# Fix with agent

[All guides](README.md) · [A pull request](pull-request.md)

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
  pull request's project (see [the ⋯ menu](pull-request.md#the--menu)), so you choose where it runs.
