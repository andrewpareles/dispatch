# Dispatch's design

One set of pieces for the whole desktop app. Every screen is built from the tokens and components below; a screen that
needs something they don't have adds it here first, then uses it. The tokens are in `apps/desktop/src/renderer/tokens.css`,
the components in `apps/desktop/src/renderer/ui.css` (and, where they share markup, `apps/desktop/src/renderer/ui/`).

## Principles

- **Quiet.** Text and alignment carry the layout, not boxes. A border or a fill marks something you can act on, something
  floating over the page (a menu, a dialog), or a block of content (code, a tool call). Nothing else gets one.
- **One way to do each thing.** A pane's actions are in its bar, at the right. Nothing to show is said the same way in
  every pane. A choice from a list looks like a menu's choices, wherever the list is.
- **On the grid.** Sizes and spaces are multiples of 4 (2 for a nudge). Icons sit on the middle of their words' lowercase
  letters, and everything sits on whole pixels.
- **Few words.** No labels that repeat what's visible, no descriptions nobody needs. Tooltips name icon buttons.
- **A name as dark as what it names.** A heading over rows (a section's, a group's, a table's head) is never lighter than
  what's in them: rows in `--text`, their name in `--text`.
- **No focus rings.**
- **Nothing under a fade.** A scrolling area fades out at an edge with more past it (over its first 24 scrolled); what's
  scrolled to (a section chosen, a row reached by the keyboard) stops clear of it, 24 from the edge (its
  `scroll-padding-block`), never under it. Checks measure it.
- **Nothing waits to show.** What's made (a chat, a task, an agent, a project) shows at once, as it will be: its row, its
  tab, its page with its title, which is quiet (`.page-loading`) until it's there; a task started moves on the Kanban at
  once. Never a spinner in the sidebar, a busy input box, or a screen that waits.

## Tokens

### Color

Each color is a role, light and dark. Use the role, never a value. Agents' visuals get the same names (`Widget.tsx`), so
they're kept.

The grays are cool and neutral, and the accent is the text's own color (black on light, white on dark), so the only
colors on a screen are the ones that mean something: green and red for added and removed, orange for waiting, blue for
new, and GitHub's for pull requests.

| Role | For |
| --- | --- |
| `--bg` | The page: the chat, panes, dialogs |
| `--sidebar` | The sidebar |
| `--input` | What floats over the page (menus, popovers) and fields |
| `--bubble` | Fills in the page: the user's messages, counts, a request's buttons' strip |
| `--hover` | A control or row pointed at |
| `--selected` | The row or tab shown; a menu's highlighted item; a pressed toggle; a button pointed at in a row that is |
| `--border` | Every line and outline |
| `--text` | Text |
| `--muted` | Secondary text: details, descriptions, inactive tabs, icons in rows, empty states |
| `--faint` | Hints: placeholders, keys, timestamps, section labels |
| `--accent`, `--on-accent` | The one primary action on a screen; links; what's checked or on; the outline of a field being typed in |
| `--danger`, `--on-danger` | Deleting; errors |
| `--added`, `--removed` | Lines added and removed; tests passed and failed |
| `--busy` | Waiting on the user, or a reply going |

Pull requests (`--pr-*`, `--banner-*`), files' icons (`--seti-*`) and code (`--tok-*`) keep their own colors: GitHub's,
VS Code's and GitHub's. PR Reviewers (`--bot-red`, `--bot-orange`, `--bot-yellow`, `--bot-green`, `--bot-teal`, `--bot-blue`,
`--bot-purple`, `--bot-pink`) have the color their makers pick, one bot to a color in a project: on their robot, their
badges and the tag their comments start with.

### Type

The system font, `--ui-font`; code in `--font-mono`. Seven sizes, each with its line for text that wraps. One line of text
in a row is centered by the row on the page's 1.45, which, with words beside icons lifted 1px, puts its lowercase letters
on the icons' middle.

| Size | Px / line | For |
| --- | --- | --- |
| `--text-xs` | 11 / 16 | Section labels, counts |
| `--text-sm` | 12 / 16 | Secondary lines: paths, details, tooltips, keys, code in the UI |
| `--text-md` | 13 / 20 | Everything else: rows, menus, buttons, fields, settings |
| `--text-lg` | 14 / 22 | Reading: messages and the input box |
| `--text-xl` | 15 / 22 | Titles: a dialog's, Settings', a pull request's; a message's second heading |
| `--text-2xl` | 18 / 26 | A message's first heading; the Welcome screen's words |
| `--text-display` | 56 / 60 | The Welcome screen's title, tracked in (`--tracking-display`) |

Weights: 400; `--weight-medium` (500) for a section label, a bar's title, a primary or danger button; `--weight-bold`
(600) for titles and headings; `--weight-light` (340) for the Welcome screen's title.

### Corners

| Radius | Px | For |
| --- | --- | --- |
| `--radius-xs` | 4 | Inside something rounded: a menu's items, a tab's ×, a button in a row, inline code |
| `--radius-sm` | 6 | Controls and rows: buttons, fields, pills, list items, tooltips |
| `--radius-md` | 8 | Blocks and what floats: menus, tool calls, code, notes |
| `--radius-lg` | 12 | Dialogs, the input box, the user's messages |
| `--radius-full` | round | Counts, dots, a pull request's state |

### Heights

| Height | Px | For |
| --- | --- | --- |
| `--bar` | 32 (and its 1px line) | The bars across the top of the chat and each pane |
| `--tab-bar` | 28 (and its 1px line) | Tabs inside a pane: a pull request's, Changes' history, open files |
| `--control-lg` | 32 | A dialog's buttons, Send, the New tab's choices, Settings' list items |
| `--control-md` | 28 | Buttons, fields, pills, icon buttons, list items, menu items |
| `--control-sm` | 24 | Small buttons and icon buttons: in a row, in a note, a pane's actions beside a list |

Icons are lucide's, their lines 1.75 wide (`LucideProvider`, in `main.tsx`): 16 in bars and icon buttons, 14 in rows,
menus and buttons with words, 12 for a × or a chevron. A setting's row is 36.

### Space

Content in a pane is inset `--inset` (16); a row's words are `--inset-row` (8) in from its edge, so a list's words line
up with a bar's title. Between buttons with words, 8; icon buttons, 2 to 4; groups of rows, 12; rows in a list, 2.

### Elevation

`--shadow-sm` for something dragged, `--shadow-md` for menus and error popups, `--shadow-lg` for dialogs. Anything raised has
a 1px `--border` too. A tooltip has none: it sits 6 from what it's on, and a shadow would fall on it and darken it.

## Components

### Button — `.button`

28 tall, `--radius-sm`, 12 in, its icon (14) 6 before its words.

- `.button`: outlined in `--border`; `--hover` when pointed at. The default.
- `.button.primary`: `--accent`. One on a screen, for what it's for.
- `.button.danger`: `--danger`. Only to confirm deleting.
- `.button.ghost`: no outline, words in `--muted` until pointed at. Actions in a bar, or over a list.
- `.small` (24 tall, 8 in) beside a list or in an error popup; `.large` (32, 14 in) in a dialog or alone under a chat.

Disabled: 40%. One whose tooltip says why (Tests' Refresh before there's a chat) is `aria-disabled` instead, so it can
still be pointed at.

### Icon button — `.icon-button`

28 square (`.small`: 24), `--radius-sm`, its icon in `--muted`; `--hover` behind it when pointed at, its icon's color as
it was (pointing at a thing, or its tooltip showing, never darkens it: not a row's ⋯, nor a tab's or a chip's ×);
`--selected` while pressed (`.on`, its icon then `--text`) or its menu's open. Always named by a tooltip (`Tip`).

### Field — `.input`

28 tall, `--radius-sm`, outlined in `--border` on `--input`, 8 in, `--text-md`; its placeholder `--faint`; its outline
`--accent` while it's typed in. Growing to more lines, its padding keeps one line 28 tall. `.large` (32 tall, 10 in) beside
a large button. A list's search that closes the list (`.command-search`: a provider's, in Settings) has its × inside it
at its right (a small icon button, 12, "Cancel" its tooltip), as far in from its end as from its top and bottom (2), what's
typed stopping short of it; no Cancel button besides.

### Labeled field — `.field`

A field asked for in a dialog, where its name needs saying: its name (500) over it, a word on what it's for under that
(`.field-about`, `--text-sm` in `--muted`), the field (`.input`) last, 4 apart; "(optional)" after the name in `--faint`
(`.field-optional`) where it can be left empty. A key is typed into a password field.

### Code — `.code`

A command or a value shown as it is, to be read before it's run: `--font-mono` `--text-sm` on `--bubble`, `--radius-sm`, 6 by
8 in, wrapped anywhere, its words selectable.

### Logo — `.logo`

A picture in an icon's place, as a plugin's own logo is in its row: 16 square, `--radius-xs`, 8 before its words; where
there's none, lucide's `Blocks` (14, `--muted`) in its square, so every row's words start in one place. A curated plugin's
logo is bundled (Simple Icons', `plugins/logos.ts`): its mark 14 in its square, in its brand's color, or in `--text` where
that's near black (`.logo-mono`; it would vanish on dark).

### Option — `.option`

A choice with a checkbox before its words (bringing other apps' servers over): its name, and under it a detail
(`.option-detail`, `--text-sm` in `--muted`, wrapped), 4 by 8 in, the checkbox on the name's middle; `--hover` when
pointed at, and clicking anywhere on it toggles it.

### Pill — `.pill`

A picker's button where there's no room for a field (the model, the effort, a worktree): 28 tall, `--radius-sm`, its
icon and words in `--muted`; `--hover` when pointed at or open.

### Bar — `.bar`

32 tall over its 1px `--border`. A page's top bar is its title bar, and only that: its title (`.bar-title`, 500) and a
detail (`.bar-detail`, `--muted`) at the left, nothing to click, and it moves the window. What's clicked goes in a bar
under it, the same: Back and the page's tabs at the left, its actions (`.bar-actions`: icon buttons and ghost buttons, 4
apart) at the right; over a chat, the column beside it has its tabs in that row too, under the title bar, which spans
both. A page with nothing to click has its title bar alone (the Kanban, Plugins). Where nothing's in a bar, it moves the
window.

### Back — `.bar-back`

A page opened from another in the main area (a task from its project's Kanban) has Back at the very left of the bar
under its title bar: an icon button (`ArrowLeft`, 16), its tooltip naming where it goes ("Back to dispatch"; a chat in no project's, "Back to No project"). The bar's
tabs come after it.

### Place — `.task-place`, `.composer-eye`

Whether a task is shared with the org, each task's own, set as it's made: the org's icon (`Users`, as the org switcher's)
while it's shared and `Laptop` while it stays on this Mac, its tooltip saying which. A new one's in the Kanban's input box, left of Send, an icon button that
switches what it'll be. Then it only shows, before the task's title on the Kanban (14, `--muted`): it isn't switched after
it's made, nor anywhere else (not in a task's own input boxes, its Spec Manager's or its agents').

### Tabs — `.tab`, `.tab-bar`

Words (and an icon) in `--muted`, `--text` when pointed at or shown; the one shown underlined 2px. A bar's tabs are its
height; a pane's own, in a `.tab-bar`, are 28 over its line. Each tab (and its ×) shows the pointing hand; the bar behind
them, the arrow. A tab that closes has its × (18 square) at its right, 6 past its words, always; its gray shows when it's
pointed at itself. A count after a tab's words is a `.count`. A header tab's words are as wide as they are rounded up to a
whole pixel, so whatever follows the tabs (Past chats, its menu) sits on whole pixels, whatever the tabs say.

### List item — `.list-item`

Every list's rows are these, as the sidebar's (`.row`) and a menu's are: 28 tall (`.compact` 24, `.large` 32),
`--radius-sm`, its words 8 in, an icon (14, `--muted`) 8 before them, a detail after them (`.list-detail`, `--text-sm`
in `--muted`), when at its right end (`.list-time`, `--text-sm` in `--faint`), buttons at its right (`.icon-button.small`). `--hover` when pointed at, unless it's disabled (it has
nothing to open); `--selected` when it's the one shown. Rows in a list are 2 apart. The sidebar's rows touch instead: each
6 taller (34), its background 3 in from its top and bottom, so they seem 6 apart with no space between them that's no row's.

### Hover buttons — `.row-buttons`, `.row-button`

A row's ⋯ (and the other small buttons at its end: a changed file's Edit file, a plugin's Retry): 24 square, shown on
hover (and while its menu is open), their space kept while hidden. The last one is as far in from the row's end as from
the top and bottom of the row's background: (its height − 24) / 2, so 2 in a sidebar row's (28) or a changed file's
header or a Kanban task's row, and 4 in a plugin's (32).

### Avatar — `Avatar`, `.avatar`

A person, where it says who (a Kanban task's maker): their initials, one or two (`--text-xs` 600, in `--bg`), on a circle
18 across in one of the PR Reviewers' colors, picked by their name, so the same name always has the same one; their name
its tooltip.

### Task row — `.task-row`

A task on its project's Kanban, a table's row: a list item 28 tall (as PR Reviewers' rows), every row's columns the same, 12 apart, nothing at its
left (no state's mark, nor room for one): its group says where it is. Its rows touch, as the sidebar's do: each 2 taller
(30), its background 1 in from its top and bottom, so they seem 2 apart while a click anywhere between them is on one (a
group's heading is such a row too; groups are 10 apart, a space that's neither's; the PR Reviewers' rows touch too). First, the rest of the row, where it is (Place:
`Users`, Shared with your org; `Laptop`, Only on this Mac; a chat in no project always is) and its title, cut short, 20 in (under its group's caret: its place under the heading's icon,
its title under its name; Task, over them, as far in); while
it waits on you (a request, what its reply waits on, or its spec's orange dots: it's in Needs you), why at the title
column's right end, in a few words as its notification
says it (`--text-sm` in `--busy`: Allow a command, Allow a file change, Answer a question, Enter {key}, its agent's own few
words, or a spec's Read a note, Look at a picture), a long title cut short before it; its uncommitted line counts (80, at its
right); its pull request (96, 12 more in from the line counts than the columns' 12: what it needs next, `PrActionIcon`; its number, `--text-sm` in `--muted`; its PR
reviewers' badges); who made it (18: their Avatar alone, their name its tooltip); when it last changed (64, at its right, `--text-sm` in `--faint`, "1h ago"); then Start
(`CircleArrowUp`, a small icon button; an unassigned one's) and its ⋯ (52, at its right). Clicking it opens the task; right-clicking it, or its ⋯ (shown on
hover, as far in from its end as from its top and bottom), gives its menu: Merge
branches (while its agents' branches have work it hasn't), Open in, Copy worktree name, then Rename (its name typed in
place), then Archive, Delete…; a chat's with no worktree: Rename, Delete…. Nothing is read or unread: there's no such state.

### Page loading — `.page-loading`

A page whose content is on its way, quietly: in its middle, `LoaderCircle` (14, spinning) in `--faint`, shown only once it's
taken 0.4s (most don't), fading in over 0.3s; no words, and nothing else on the page or its tab says it's loading.

### Bot badge — `.bot-badge`

A PR reviewer's verdict on a task's pull request, after its number on the task's row: its robot (Lucide's `Bot`, react-icons' LuBot,
12, in its `--bot-*` color) and how its latest run went (10): a check in `--added`, an × in `--removed`, `LoaderCircle`
spinning while it runs, else in `--muted`; on `--bubble`, `--radius-full`, 18 tall, 4 apart; its tooltip the bot's
name and what it found in a line.

### Color swatch — `.bot-swatch`

A color to pick (a PR reviewer's): round, 20 across, 8 apart; the one picked ringed (2 of the page's color, then 2 of
`--text`); one another bot has, faded to 25% and disabled, its tooltip saying whose.

### Caret — `Caret`

What folds has a caret (`ui/Caret.tsx`): a chevron 12 wide in `--faint`, pointing right while it's folded and down while
it's open, after its name (the Kanban's Done). In a chat, what opens (a run of tool calls, the system prompt) has the
same chevron before its words, turning down as it opens. A spec's item has its chevron at its very right, pointing
down, turning up as it opens; opening shows all its words and its followups (no line of their own), its height growing to
theirs in 0.15s, and closing shrinks it back the same way. Mark as done closes it as it's pressed, its followups with it
(though the agent had marked it done already), as does its turning done.

### Section label — `.section-label`

Over a group of rows, naming it: `--text-xs` 500 in `--text`, as dark as they are, 8 in.

### Divider — `.divider`

A page's part's name, over it (Settings' sections, the Plugins page's): a row 36 tall, its words at the left,
`--text-sm` 500 in `--text` (as dark as the rows it names), then 12 after them a line, 1px `--border`, through the row's
middle on to the right. `.divider.middle`, a word between two ways to do something (the Welcome screen's "or"): its word in
`--muted`, in the middle, and from either side to 12 short of it a line. `.divider.bare`, its words alone, no line (the
Kanban's groups, PR Reviewers).

### Count — `.count`

A number after words (a tab's, a menu choice's tag): 18 tall, `--radius-full`, `--text-xs` in `--muted` on `--bubble`.

### Link — `.link`

Words in `--accent`, underlined in `--faint` 3px under them, the line in their color when pointed at: a reply's links,
the files it names, a search's results. On a button, one that acts in place, without a button's box: the Welcome
screen's Forgot password?, Sign up and Log in. A chat a reply links (`.chat-link`: `[its title](dispatch://chat/<id>)`, as
a task's agent links its subagents): the sidebar's icon for it (`Bot`, 12) 4 before its words; clicking opens the chat,
as its row does.

### Menu — `.menu`

Radix's menus, selects and context menus, and cmdk's lists: on `--input`, outlined, `--radius-md`, `--shadow-md`, 4 in.
Its items (`.menu-item`) are list items with `--radius-xs` corners, `--selected` when highlighted, a key that picks one at
the right in `--faint`. Groups are split by `.menu-separator`, and named, if they need it, by a `.menu-label` (a section
label). An item can lead to more in the menu's own place (its entries change, it stays open), as Existing GitHub Repo does.

### Tooltip — `.tooltip`

`--text-sm` on `--tooltip`, 4 by 8 in, `--radius-sm`, no shadow (Elevation); a shortcut after its words at 60%.

### Dialog — `.alert`, `.modal`

Radix's. Centered on whole pixels, on `--bg`, outlined, `--radius-lg`, `--shadow-lg`, over a dimmed page. An alert is
400 wide, 20 in: its title (`--text-xl`, 600), what it's asking (`--muted`), then its buttons at the right, 32 tall,
Cancel first. One that asks for something has it between (`.alert-body`): a command to read (Code), labeled fields, 16
under its words and 12 apart.

### Page — `.page`

The whole window, in place of the app (Settings), nothing dimmed: Radix's Dialog, so Escape closes it as Back does, once
there's no step back to take in it first (a provider being connected: from its form to the list, then out of it). At
the left, where the sidebar is, as wide and on `--sidebar`, a column of what's in it as list items: Back (its arrow, 14,
in `--muted`) at the top, 12 over the rest. Beside it, what's chosen. Both start under the title bar's
height, and only that moves the window.

### Braille cube — `VoidBraille`, `.void-braille`

The brand's Braille cube (`brand/void-logo/ascii`): the Void cube in Braille dots, tumbling (held as the icon a moment,
then turning once and settling back, 3.2s a loop), drawn as round dots, each cell as bright as its gray, in the color
around it, as far as its dots reach; still, as the icon, for reduced motion. Large, on the opening screen (Loading,
below): six cells tall, its dots 3 apart, 72 by 78 (`assets/void-braille.json`). Small (`<VoidBraille small />`), where an
agent's at work: two and a half, its dots 1.5 apart, 15 by 18 (`assets/void-braille-small.json`). Both made by
`make-spinner.mjs` there (`--size 2.5`, the small one). Lucide's `LoaderCircle` spins everywhere else.

### Working — `Working`

Under a spec while its agent works. The plan it keeps for this reply, if it has one: its steps in a box, as a checklist's
are, not opened or closed. Under it a line: the Braille cube, small, under the plan's icons; what the agent's doing, in
`--muted` (the tool it's running as its line says it, "Editing cart.ts"; "Waiting on you" while a request holds it; else
"Thinking"); and how long the reply's been going, in `--faint` ("11m 14s"). Under that, under its words, "N subagents
running" in `--faint` (`--text-sm`): its own and a task's branches' agents. With no reply going and subagents still at
it, that line alone, by the cube.

### Empty — `EmptyState`, `.empty`

Nothing to show in a pane: `<EmptyState>` (`ui/EmptyState.tsx`): one line in `--muted` in the pane's middle, and under
it, 12 down, the one button that would fill it, if there is one. Nothing in a list inside a page (Settings' closed chats):
`.empty`, the line alone where the list would be, `--leading-md` tall, so what's under it stays on whole pixels.

### Error popup — `ErrorPopups`, `showError`, `useErrorPopup` (`ui/ErrorPopups.tsx`)

What went wrong, wherever it did: a small popup at the window's top right, 16 in from its right and 8 under its two bars
(clear of their buttons and of the input box's Send), over everything (a dialog too); never a box in the page, nor a dialog. A menu's card (`--input`, a `--border` line, `--radius-md`,
`--shadow-md`), 320 wide: ⚠ (`CircleAlert`, 14, `--danger`), then what failed (`--text-md` 500, "Couldn’t …"), and why
under it (`--text-sm` in `--muted`; past 8 lines it scrolls; it can be selected); Retry (a small button, 8 under them)
where trying again can help; × (a small icon button) at its top right. It slides in from the right (0.15s); swiped right,
it goes. It stays till it's closed, retried, or what failed is gone (its view closed, the error cleared); closed, it's back
only when it fails again (what's polled stops polling while it fails); the same error again doesn't stack; past three, the oldest go; the newest on top, 8 apart. `showError(title, error)` for something
just done that failed; `useErrorPopup(error, title, retry)` for one that stands (a load, a send).

### Block — `.block`

Content set apart in the page (a tool call, a todo list, a pull request's comment): outlined, `--radius-md`; a head 28
tall with its icon (14) and words in `--muted`.

## Layouts

- **The window**: the sidebar at the left; the chat, with its bar; the panes beside and under it, each with its bar. The
  bars line up across the window.
- **The sidebar's projects**: under Plugins, 8 down (more than fit scroll): a row per project, touching as the sidebar's
  rows do, and nothing under it (its tasks are on its Kanban): no icon nor dot, an icon's place kept, so the names line up
  with the rows' above; then its name. Clicked, it opens its Kanban; it's chosen while anything in the project shows, its Kanban or a task's
  page; dragged, it moves among the others. Its menu, right-clicked or from its ⋯: Rename; View in Settings; Remove…. While
  there are chats in no project (from before every chat was a project's), No project is a row under the projects, as a
  project's, which opens their Kanban.
- **A pane**: its bar, then its content inset 16, or a list inset 6 so its words line up with the bar's title.
- **Nothing in a pane**: `EmptyState`, in its middle.
- **The Kanban**: a project's home in the main area, which its row in the sidebar opens: its bar, "Project" and the
  project's name its title (No project's: "No project", each of its chats a task, no PR Reviewers), and nothing else (no tabs; the column beside it doesn't show). Under it, scrolled, a column at most 800 wide in
  the middle: its tasks, a table (Task row) from the top, 16 under the bar (never centered: nothing moves as tasks come and
  go), its filters over it (below), under its head (its columns' names in their columns: Task,
  Changes, PR, By, Updated; `--text-xs` 500 in `--text`, as dark as the rows under it, 24 tall, kept at the top as it scrolls), in groups 10 apart (12 between their backgrounds; a click there is on neither), each its name over them: a row as its tasks' are (28 tall, inset as theirs, nothing over it its own), a button that folds or opens it,
  its caret, icon (14, its color) and name 8 apart (a bare divider's words), `--hover` behind all of it when pointed at;
  no count, no line): Needs you (`CircleAlert`, `--busy`), Working
  (`LoaderCircle`, turning, `--busy`: the spec items' spinner), Ready (`CircleCheck`, `--added`), In PR (`GitPullRequest`, `--pr-open`), Unassigned
  (`CircleDashed`, `--faint`), Done (`GitMerge`, `--pr-merged`; folded at first). Folding or opening, its rows slide shut or open (0.15s, once; still, without motion); folded, they're kept, out of sight and reach. Its filters, while it has tasks, a row over the table (24 tall, 8 over its
  head; not in the bar, which is its title alone), at its right, the last as far in as a row's ⋯ (2): where
  (a project's: `Users` and `Laptop`, small icon buttons, on while they filter, their tooltips as Place's) and, 12 after,
  who (an Avatar each, a button 24 square, their name its tooltip; on, a ring round it, the others dimmed): on, only the
  tasks they name show, as many as are on; none on, all do. Each Kanban keeps its own while the app's open. With none
  showing, "No tasks". Under the column,
  kept at the bottom, the input box, as wide, its pickers under it (Worktree, in a repository; the model;
  permissions; no Project's: the project is the Kanban's): Enter starts a task, ⌘Enter adds it to Unassigned. A new chat
  has no page of its own: a worktree picked under the box keeps the Kanban, the box then for a chat in it. ⌘W on a task's page
  goes back to its Kanban, closing nothing (its chats stay its task's); on a Kanban, it does nothing.
- **PR Reviewers**: at the bottom of the Kanban's column, apart from its tasks (32 under them at least), "PR Reviewers" (a
  bare divider) with + (a small icon button, "New PR Reviewer") at its right; then a list item per bot, its robot (14, its
  color) and its name, which opens its page. Until you've linked GitHub (which they go by; Settings' Account too), Connect
  GitHub, a small primary button, left of its + (while it waits, Waiting for GitHub…, a ghost one, which clicked stops
  waiting).
- **A PR reviewer**: its page, in the Kanban's place, as the Plugins page is laid out: its title bar (its robot, its name),
  and under it a bar with Back (and Delete…, a ghost button, at the right); then settings' rows: Name (a field), Color (the swatches), System prompt (a
  field in `--font-mono` `--text-sm`, 160 tall at least, its name on its first line); Save (primary) at the right, 12
  down. Then Runs, a divider, and a list item per run, newest first: how it went (as a badge's state, 14), its pull
  request's number and title, what it found in a line (`.list-detail`), and when (`--faint`); clicked, it opens under
  its line to what it said (Markdown) and On GitHub, a link. None yet: a line, `.empty`.
- **A task**: what a task's row opens, in the Kanban's place, the sidebar as it was. Its title bar: its title (its Spec
  Manager's). Under it, its tab bar: Back, then its tabs: its chat's, one, Spec Manager whichever its mode, its spec or
  its conversation (right-clicked: Chat mode, or Spec mode, which switches it, its name the same), then Agent 1, Agent 2… (its agents, oldest
  first, in its worktree or on branches of their own, each with its ×, which deletes it, its branch too, after asking),
  then PR Reviewers (once its project has PR reviewers), then Tests, then + at the very right (a menu: New worktree, an agent on a
  branch of its own, its tab there at once, as any tab, its page quiet (`.page-loading`) until its worktree's made; or
  Work here, an agent in the task's worktree). The column
  beside it as a chat's, but the task's own, its agents' tabs sharing it: closed, with no tabs, until it's opened (its
  toggle, or a file, link or command shown in it), then as it was left there, whatever other tasks do. PR Reviewers: a
  list item per bot, its latest run on the task's pull request: its robot (14, its color), its name, how it went (as a
  badge's state, 14), what it found in a line (`.list-detail`) and when (`--faint`); clicked, it opens under its line to
  what it said, as a bot's run does; one yet to run says so, disabled. Before there's a pull request, a line in its
  middle. A bot failed the pull request's latest commit: PR Reviewers' feedback floats over the input box (in
  `--banner-review`), sending the Spec Manager what each failing bot said.
- **The Tests tab**: over its suites, the counts at the left and Refresh (ghost, small) at the right. Before there's a
  chat, Refresh is disabled: "Start a chat to refresh".
- **The New tab**: its choices as large list items, 240 wide, in the pane's middle, in pairs 12 apart.
- **Plugins**: a row at the sidebar's top, under the org switcher, which opens the page in the main area (the sidebar only navigates). The
  page: its bar, "Plugins" its title; under it, scrolled, a column at most 640 wide in the middle (16 in at least): a search
  field, then its parts, each its name in a divider: Added, In your other apps, and All plugins: the curated ones, about
  30 makers' own servers on the web, picked by hand (`main/plugins/curated.ts`), each its logo; searched, those that match,
  then the registry's (none twice; more as it's scrolled to its end). Each plugin a large list item: its logo, its name, a detail (an added one's state: its tools'
  count, "Sign in needed", why it failed, in `--danger`; a listed one's description; another app's, which app and its
  address or command), and at its right its one action as a small button (Connect, Install, Add, Sign in, Enter key,
  Retry), a spinner while it's at it, and an added one's ⋯ (Remove…). An added one, connected, opens (its caret after its
  name) to its tools, compact list items under its name, each with a picker at its right: Ask or Allow. Adding asks first,
  in an alert, for what's needed (keys, as labeled fields) and, for a package, shows the command it will run (Code), its
  button Install.
- **Connecting plugins, in the first run** (`ConnectStep`): in the column the flow gives it, its title ("Your tools") and
  words as the Welcome screen's other steps have theirs (the display face; `--text-2xl` in `--muted`, 16 under); then, 32
  down and 24 apart, each part under a section label, 4 apart: In your other apps, the servers set up there, each an option
  (checked), the apps it's in and its command or address as its detail; and Popular, the curated ones' first six, as the
  Plugins page lists them; Continue (primary, large) last, 32 down, at the left.
- **Settings**: a page; its sections down its column as list items, Account first, New projects last over each project's own. Beside
  them, every section, one under the other, 24 apart (32 under the last), in a column at most 640 wide in the middle, each as
  tall as what's in it: its name in a divider, then its rows, undivided; each setting a row 36 tall: its name (104 wide;
  150 where the names are longer, as in Providers and New projects), then its control. A section chosen is scrolled to
  24 down, just under the page's top fade. Its sections' list follows the page: the one across the line a divider's
  height down (so one scrolled to is) is chosen, or at the page's end, the last. A skill is its name at first, a chevron (12, `--faint`) before it that turns down as it opens to its words and
  its box; no lines between skills. Account: Email (Sign out at its right), then GitHub: the GitHub account linked to the
  Dispatch account (`@login`), which PR reviewers go by, or Connect (GitHub's sign-in in the browser; while it waits,
  Waiting for GitHub… and Cancel); then Repos, void-dispatch's access, with Configure, GitHub's page for the repositories
  it can review, in the browser. Providers: each connected one's name, how it's signed in and Disconnect; then Connect a
  provider, which opens the list to pick one from (its search's ×, as Escape, goes back; with none connected, the list's
  always there), then the one picked's ways of signing in (its back button, as Escape, goes back to the list, what was
  typed dropped; Connect, alone, at the right). Configurations ends with Version: the app's, and Check for updates, which looks now
  (Checking…, then Up to date, or the one found: Downloading 0.2.20… or 0.2.20 is ready), Update in its place once one's
  found, as the sidebar's update button does.
- **The org switcher**: once there's an account, at the sidebar's top, a row with the org picked's name
  (`Users` its icon) and `ChevronsUpDown` (12, `--faint`) at its right; it opens a menu of the account's orgs (the one
  picked checked, at the item's right) and, after a separator, Share with friends…, which opens Settings there. The org
  picked is whose shared tasks the Kanban shows, and where tasks shared from then on go.
- **Settings › Share with friends**: its rows as every setting's: Org (its name; Leave, for an org not the account's
  own), Invite link (the link, Copy, and for its owner New link, which asks first), then a row per member (Owner or
  Member, their name and GitHub login; Remove, for the owner, which asks first). Dispatch's servers out of reach (no
  orgs read): a line, `.empty`, Sharing isn’t available right now.
- **Someone else's task**: what its row on the Kanban opens, only to read: its title bar (its title, and who made it as
  its detail), then a bar with Back, Spec Manager and its agents' tabs (no ×,
  no +, no Tests), its spec's items without their buttons, or an agent's chat; no input box and no column beside it.
- **The sidebar's top and bottom**: at its top, the org switcher and Plugins (`Blocks`); at
  its bottom, New project (`FolderPlus`) and Settings, the update button, while there's one, over them. New project opens a menu (as right-clicking or double-clicking under the projects
  does): Existing GitHub Repo, New GitHub Repo, Local (no repository on GitHub). Existing
  GitHub Repo lists, in the menu's place, the repositories suggested (the input box's project picker's, `Folder` their icons),
  then Choose folder… (`FolderPlus`, the system's folder picker), which it opens at once when none are suggested. New GitHub Repo and Local then name it, in a row under the projects and No project; named, its row
  is there at once, as a project's, and its Kanban, quiet until it's made.
- **An update, ready**: a small round button over the sidebar's bottom rows (New project, Settings), at their right (centered on the rows' ⋯, in a
  row's height), in `--text` with the page's color for its icon, named by its tooltip.
- **Loading**: as the window opens, if what it first shows takes more than 300ms to read, the window, empty, and in its
  middle the Braille cube (in `--muted`), fading in over 0.3s. Shown 600ms at least, it fades out (0.2s) to what's drawn under it.
- **The Welcome screen**: getting started, until a Dispatch account's signed in and it's been gone through on this
  computer; always dark. The cube in dots with the V through it (the brand's Halftone, dark, through, in `--faint` to
  `--text`) bleeds off the window's right and fades out toward the words, none of it under them or within 40 of them: a
  column 400 wide, 120 from the left (360 wide, 40 in, in a window under 860), centered down the window. A step at a
  time, each its title, 16 under it its words in `--muted`, 32 under them what it asks, its fields and buttons all
  large, 8 apart. The account step opens on logging in: its title ("Welcome to Dispatch"), its words, then Continue with
  Google (primary, Google's G before its words), "or" in a divider, the email field, then the password field and
  Continue (primary) side by side, all as wide as the column; Forgot password?, a link, in the middle 8 under them; and
  16 under the form, in its middle, Don't have an account? Sign up (`--text-md` in `--muted`, Sign up a link). Signing
  up is the same, its words saying so, its button Create account, without Forgot password?, and Already have an account?
  Log in under it. A step that's a field and its button (a code emailed, a new password) has them side by side; one
  that's only buttons, its primary one first. What else a step can do (Send it again, Back) is ghost buttons 12 under
  it, the first one's words in line with the fields; Back, and Cancel while Google's open in the browser, go back to
  where they came from. An error is an error popup. GitHub's code, as Sign in has it, 32 under its
  title; its waiting line (`--text-md`) 16 under its buttons. Step 3, AI connections, is the Plugins page's step
  (Connecting plugins, in the first run) as it draws itself; taller than the window, it scrolls in the column, 40 from
  the window's top and bottom. From one screen to the next, the one before fades out (0.15s), then the next fades in
  (0.2s), never both at once (a view transition; at once for reduced motion). Only its top, the title bar's strip, moves
  the window.
- **Sign in**: until there's a GitHub account, the whole window, which moves it as a bar does: in its middle, one under
  the other 12 apart, a title (`--text-xl`, 600), a line in `--muted` (400 wide at most), and a large primary button.
  Signing in, the code to enter on GitHub (`--font-mono`, `--text-2xl`) takes the line's place, with a line in `--muted`
  after its button, a spinner before it, and Cancel (ghost) last.
- **A name being made into something** (a new project, which can take a few seconds): its row keeps the name, a spinner
  (14, `--muted`) at its right, until the row it makes takes its place.

## Website articles

The website's blog uses the site's existing dark background, text and muted color roles. Its shared reading tokens live
in `apps/site/app/globals.css`: a 720px reading column with 24px side insets, 16px body text on a 28px line, 32/40px
article titles, 24/32px section headings, 20/28px subheadings, and 14/20px captions and dates. Spacing follows the 4px
grid. Images retain their source aspect ratios, fit the column, and use the site's 8px corner token. Diagrams retain
their white background for legibility. Navigation is text, and article listings use lines rather than cards.

## Checking a change

Its sizes, corners and type are tokens; it uses the components above; its words sit on whole pixels; what's scrolled to
is clear of its area's fades; it looks right light and dark. After a build, `node apps/desktop/scripts/tour.js <folder>` captures every screen, light and dark, to look over.
