# GitHub PR Dashboard: design system

The source of truth for how the plugin looks and moves. Values live in `tokens.css`; every
colour, radius, type step and duration in the UI comes from there or from bb's theme.

## Theses (validated 2026-10-30)

**Visual.** Keeping bb's palette, fonts and components, the plugin gets its own shape language: a
calm neutral ground where colour only ever means PR state, carried by a 3px status spine on every
PR and comment thread; bb's sans throughout with no new display face, PR titles a clear step up
(24px semibold on a PR, 15px in the list), monospace only for paths, branches and line numbers;
roomy spacing on a 4px base (16px inside rows, 24px between groups, 32px between sections) with
hairline dividers instead of boxes inside boxes; flat components one border deep, one radius scale
(8px controls, 16px panels, full for pills and avatars), no shadows at rest; and a PR page where
Overview, Checks, Files, Commits and Comments are tabs, with a sticky file list beside the diff in
Files, so any file or comment is one click away.

*Amended 2026-10-30 at the user's request: the first build put checks, files, comments and the
conversation in one navigator column, which felt like everything in one place. Sections are tabs
again; only Files keeps a side column.*

*Amended 2026-12-24 at the user's request: calm read as plain. The page is now playful and roomier.
State is a ring instead of a stripe, every open PR shows its way to a merge as four stops, the Open
tab's totals are tiles that filter, and a PR's header is a card tinted by its state. One rule stays:
colour only ever means PR state. Where the text below and this note differ, this note wins.*

**Interaction.** Quick and lightly springy: 120ms plain ease-out for hover, 180ms for things that
arrive and 220ms for files that expand, both on a damped spring ease
(cubic-bezier(0.34, 1.3, 0.64, 1), about 3% overshoot); a hovered row
lights up under the pointer and its ring turns; jumping to a file or comment scrolls smoothly and widens the
target's spine, or outlines its card, for 220ms; j and k move between files, n and p between unresolved comments, only when focus is not
in a text field or the diff's own controls, and never taking Esc; no scroll-triggered reveals, no
parallax, no looping animation except real loading and running checks, nothing animating layout; reduced motion makes
every change instant.

**Allowed patterns:** the state ring and the four stops (they carry the product's one truth: why a PR
is stuck), the 3px status spine on inline threads and new commits, a state-coloured tint that fades
out inside a card, monospace for paths, branches and line numbers, hairline dividers, GitHub's violet for
merged (the one colour outside bb's theme), the spinner and shimmering skeleton during real loading.

The one truth the design serves: a personal queue, inside bb, that says what is blocking each PR
and taps you when that changes. The blocker is the headline of every PR, wherever it appears.

## Colour

bb's theme variables, unchanged, mapped to meaning. Nothing else carries colour.

| Meaning | Text | Spine and fills |
|---|---|---|
| Failing, conflicts, changes requested, unresolved, closed without merging | `text-destructive` | `bg-destructive`, fill `/10` |
| Waiting: CI running, awaiting review, waiting on you | `text-warning-text` | `bg-warning`, fill `/15` |
| Ready, passing, resolved | `text-success` | `bg-success`, fill `/10` |
| Merged | `text-[var(--prd-merged)]` | `bg-[var(--prd-merged)]`, fill `/10` |
| Neutral: draft, you replied, outdated | `text-muted-foreground` | `bg-muted-foreground/40`, fill `bg-muted` |

Ground and ink: `bg-background`, `bg-card` (avoid; panels are bordered, not filled),
`bg-muted` (selected nav item, code chips), `border-border` (every divider),
`text-foreground`, `text-muted-foreground`.

`--prd-merged` is GitHub's violet pulled 30% toward bb's foreground, so small text passes 4.5:1 in
both themes. Contrast measured on bb's background:

| Pair | Dark | Light |
|---|---|---|
| foreground | 18.1:1 | 15.6:1 |
| muted-foreground | 7.8:1 | 6.9:1 |
| destructive | 7.2:1 | 5.2:1 |
| warning-text | 12.8:1 | 4.8:1 |
| success | 12.1:1 | 4.7:1 |
| `--prd-merged` | 7.5:1 | 6.1:1 |
| raw violet-500 (replaced) | 4.6:1 | 4.0:1 |
| state words on their own tint, raw (replaced) | 9.4:1 | 3.6:1 |
| the same with `INK` | 8.0:1 or more | 5.3:1 or more |

A state colour on a tint of itself needs `INK` (in `parts.tsx`), which pulls it 35% toward the foreground.

## Type

bb's sans and mono; no other family.

| Step | Use | Classes |
|---|---|---|
| Number | a tile's count | `text-3xl font-semibold` (30px) |
| Title | PR title on its page | `text-[length:var(--prd-text-title)] font-semibold leading-snug` |
| Verdict | what blocks a PR, in its header | `text-lg font-semibold` (18px) |
| Row | PR title in a list | `text-[length:var(--prd-text-row)] font-semibold leading-snug` |
| Body | comments, descriptions, check names | `text-sm` (14px) |
| Meta | times, counts, hints, section labels | `text-xs` (12px); stop names in a row 11px |
| Code | file paths, branch names, line numbers | `font-mono text-xs` |

Weights: 600 for titles, 500 for labels and navigator headings, 400 for everything else.
Sentence case everywhere; no uppercase eyebrows. Mono stops there: repo names and `#123` stay in
bb's sans with `tabular-nums`.

## Spacing

Tailwind's 4px scale. Only these steps: `1` (4px), `2` (8px), `3` (12px), `4` (16px),
`5` (20px, inside cards), `6` (24px), `8` (32px).

- Inside a row or panel: 16px (`px-4 py-4`, `p-4`); wide rows `px-6`.
- Between items of one group: 8px. Between groups: 24px. Between sections: 32px.
- One container level: rows inside a group are split by `divide-y divide-border`, never boxed
  one by one. A comment thread is a card in the Comments tab and a tinted band under its diff line.

## Shape and elevation

| Token | Value | Use |
|---|---|---|
| `--prd-radius-control` | 8px | buttons we draw, nav items, inputs, kbd, code chips |
| `--prd-radius-panel` | 16px | groups, tiles, cards, diff panels |
| `rounded-full` | full | pills, avatars, the spine |
| `--prd-spine` / `--prd-spine-wide` | 3px / 5px | status spine at rest / hovered or jumped to |

No shadows at rest or on hover; elevation is a 1px lift. bb's own overlays keep theirs.
bb's `Button` keeps bb's radius: it is bb's component.

## Motion

| Token | Value | Use |
|---|---|---|
| `--prd-hover` | 120ms + `--prd-ease-out` | colour, background, 1px lift, spine widen on hover |
| `--prd-arrive` | 180ms + `--prd-spring` | a section's content appearing: fade + rise 4px |
| `--prd-expand` | 220ms + `--prd-spring` | a file's diff expanding, a jump target's spine |
| `prd-rise` | 380ms, 40ms apart, at most 8 steps | rows, tiles, stops and cards when a page or tab opens |
| `prd-pop` | 420ms to 480ms | a tile's number when it changes, the header's ring |
| `prd-fill` | 420ms to 600ms | lines between stops, the checks and lines-changed bars |
| `prd-draw` | 420ms, `clip-path` | a line between two jobs, from the one that ran first |
| `prd-flow` | 600ms, `stroke-dashoffset` | a line into a job that runs now |
| `prd-spark` | once | sparks off the ring when you merge from the page |
| glide | 340ms, `useGlide` | rows and groups that move when one is filtered out, hidden or folded; with `resizes`, also when one grows on its own (a workflow whose steps or log arrive) |
| `--prd-ease-out` | cubic-bezier(0.25, 1, 0.5, 1) | hover |
| `--prd-spring` | cubic-bezier(0.34, 1.3, 0.64, 1) | arrive, expand; peaks 3% past target |

Transform and opacity only, but for the tab highlight, which also changes width, and the lines between jobs (`clip-path`, `stroke-dashoffset`: painted, never laid out). Under `prefers-reduced-motion` every duration is 0ms and
jumps scroll instantly. The keyframes keep their own lengths, so every use carries `motion-reduce:animate-none`. Loops only for real loading (refresh spinner, skeleton)
and for a running check (a ring, one turn a second; dashes along the line into it) while its page reloads itself. They stop under
reduced motion too (`motion-safe:`).

## Components and their states

| Component | Default | Hover | Focus | Active | Disabled |
|---|---|---|---|---|---|
| Nav item | muted text | `bg-muted/60`, foreground | ring-2 ring | current: `bg-muted`, foreground | n/a (never disabled) |
| PR row | `Orb`, title, lead blocker, `Track` | state-coloured glow under the pointer, ring turns | inset ring-2 | pressed: `bg-muted/60` | n/a |
| `Orb` | ring of four quarters, one per stop, with the state icon | follows its row | follows its row | sparks once after a merge | n/a |
| `Track` (row) / `Route` (PR page) | four stops: checks, review, comments, merge; the line is green as far as nothing is in the way | Route: ring tilts and grows | ring-2 ring | Route: opens the stop's tab | Merge is not a button |
| Tile | number, label, faint icon | grows 2%, icon turns | ring-2 ring | on: ring-2 in its colour, others fade | 0 matches |
| Segmented | muted label; the icons of Open, Merged and Closed keep their state's colour | foreground, icon tilts | ring-2 ring | selected: the highlight slides to it | n/a |
| Spine | 3px, state colour | n/a | n/a | 5px for 220ms after a jump | n/a |
| Move (Overview) | who has to do what, in plain words: an icon in its colour, or the person's picture | with a target: tint, arrow slides | inset ring-2 | opens the check, comment, files or PR | without a target it is text |
| Story step (Overview) | picture with a badge for its kind, then a bubble as wide as its text (full width with a table: bb sizes a table from its box, and the two would flicker); a review's bubble has its verdict's tint | line comments: tint | inset ring-2 | an open line comment opens in Comments | n/a |
| Workflow (Checks tab) | a panel with the workflow's name; failing or running: its tint. Jobs stand in columns by what they waited for; without a file to read there are no lines, never guessed ones | n/a | n/a | n/a | n/a |
| Job (on the map) | 64px high, so lines are worked out and never measured: state icon, name, time, then its first error, its copies ("1 of 12 failing") or its matrix values | grows 2%, glow under the pointer, icon grows; its path stays lit and the rest fades to 35% | ring-2 ring, and the same path | open: ring-2 in its colour, and what it has to say under the map | still to come: dashed outline, "Waits for …", not a button |
| Line between jobs | the colour of the job it leaves; dashed grey when that has not run. It gets a free row in a column it passes, never runs behind a job | off the path: 15% | n/a | into a running job: dashes flow | n/a |
| Step (in a job) | state icon with a line to the next step, name, a bar for when it ran in the job, time | tint | inset ring-2 | opens its log, scrolled to the first error; a failing step's log is open already | skipped, or the job still runs: text, not a button |
| `Fold` | text over 420px (description) or 260px (comments, what a check reported) fades out | n/a | tabbing into it opens it | Show more, Show less; the height is not animated | n/a |
| Comment thread (Comments tab) | card with a tint of its state | n/a | n/a | outlined for 220ms after a jump | n/a |
| Pill | tone fill + tone text | not interactive | not interactive | not interactive | not interactive |
| bb Button | bb's own five states | | | | |

## Navigation

- **PR page:** actions, then a card (ring, state, `repo#n`, title, branches, the lead blocker as the
  headline beside the four stops), then the tabs Overview, Checks, Files, Commits and Comments at every width, each its own view.
- **Files tab:** from the `@4xl` container width, a sticky 15rem file list beside the diff (name
  first, directory muted, open-comment count, +lines), shown when the PR changes two or more files.
  Narrower, the diff takes the full width.
- **Jumps:** a file from the file list, Show in diff from Comments, j/k between files and n/p between
  unresolved comments (both open the Files tab). Each scrolls smoothly to the target once the diff
  has laid out, and widens a comment's spine for 220ms. A failing or running check from the Overview
  opens the Checks tab with that check open. A job you click on the map keeps its place on screen, also when
  the open one above it closes, and what it says scrolls up only when it opens below the lower quarter.
- **Overview tab:** Your move and Waiting on others (open PRs only) sit in a 20rem column from the
  `@5xl` container width, and above the description when narrower. Then the story, oldest first:
  commits in a row are one step, and line comments join the review they were sent with.
- **Tiles:** on the Open tab a tile shows only its PRs, and a second click shows all again. The
  choice is kept while you open a PR and come back, not across restarts.
- **List:** search (`/` focuses it), Repos with Select all and Deselect all, a fold per repo
  group (kept per tab) and Collapse all / Expand all. j and k move focus between rows, Enter opens
  one; coming back from a PR restores the scroll position and focuses that row.
- **Between PRs:** Previous and Next in the PR header (and `[` `]`) walk the list as last shown,
  with its filters and folds.
- **Kept as is:** section names (Overview, Checks, Files, Commits, Comments, All PRs), the route
  `prs/<owner>/<repo>/<number>`, the saved diff layout key, and landing on failing checks first,
  then unresolved comments, else the conversation.

## Never

Scroll-triggered reveals, parallax, glass, blurred blobs, uppercase eyebrows, middle-dot runs, a
second display face, shadows on hover, a glow or gradient in a colour that is not the PR's state,
animating height, top, left, margin or padding, a loop that reports no live state.
