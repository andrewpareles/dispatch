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
- **No focus rings.**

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
| `--busy`, `--unread` | Waiting on the user, or a reply going; something new |

Pull requests (`--pr-*`, `--banner-*`), files' icons (`--seti-*`) and code (`--tok-*`) keep their own colors: GitHub's,
VS Code's and GitHub's.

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

`--shadow-sm` for something dragged, `--shadow-md` for menus and tooltips, `--shadow-lg` for dialogs. Anything raised has
a 1px `--border` too.

## Components

### Button — `.button`

28 tall, `--radius-sm`, 12 in, its icon (14) 6 before its words.

- `.button`: outlined in `--border`; `--hover` when pointed at. The default.
- `.button.primary`: `--accent`. One on a screen, for what it's for.
- `.button.danger`: `--danger`. Only to confirm deleting.
- `.button.ghost`: no outline, words in `--muted` until pointed at. Actions in a bar, or over a list.
- `.small` (24 tall, 8 in) beside a list or in a note; `.large` (32, 14 in) in a dialog or alone under a chat.

Disabled: 40%. One whose tooltip says why (Tests' Refresh before there's a chat) is `aria-disabled` instead, so it can
still be pointed at.

### Icon button — `.icon-button`

28 square (`.small`: 24), `--radius-sm`, its icon in `--muted`; `--hover` and `--text` when pointed at; `--selected` while
pressed (`.on`) or its menu's open. Always named by a tooltip (`Tip`).

### Field — `.input`

28 tall, `--radius-sm`, outlined in `--border` on `--input`, 8 in, `--text-md`; its placeholder `--faint`; its outline
`--accent` while it's typed in. Growing to more lines, its padding keeps one line 28 tall. `.large` (32 tall, 10 in) beside
a large button.

### Labeled field — `.field`

A field asked for in a dialog, where its name needs saying: its name (500) over it, a word on what it's for under that
(`.field-about`, `--text-sm` in `--muted`), the field (`.input`) last, 4 apart; "(optional)" after the name in `--faint`
(`.field-optional`) where it can be left empty. A key is typed into a password field.

### Code — `.code`

A command or a value shown as it is, to be read before it's run: `--font-mono` `--text-sm` on `--bubble`, `--radius-sm`, 6 by
8 in, wrapped anywhere, its words selectable.

### Logo — `.logo`

A picture in an icon's place, as a plugin's own logo is in its row: 16 square, `--radius-xs`, 8 before its words; where
there's none, lucide's `Blocks` (14, `--muted`) in its square, so every row's words start in one place.

### Option — `.option`

A choice with a checkbox before its words (bringing other apps' servers over): its name, and under it a detail
(`.option-detail`, `--text-sm` in `--muted`, wrapped), 4 by 8 in, the checkbox on the name's middle; `--hover` when
pointed at, and clicking anywhere on it toggles it.

### Pill — `.pill`

A picker's button where there's no room for a field (the model, the effort, a worktree): 28 tall, `--radius-sm`, its
icon and words in `--muted`; `--hover` when pointed at or open.

### Bar — `.bar`

Across the top of the chat and each pane: 32 tall over its 1px `--border`. Its tabs, or its title (`.bar-title`, 500)
and a detail (`.bar-detail`, `--muted`), at the left; its actions (`.bar-actions`: icon buttons and ghost buttons, 4
apart) at the right. Where nothing's in it, it moves the window.

### Tabs — `.tab`, `.tab-bar`

Words (and an icon) in `--muted`, `--text` when pointed at or shown; the one shown underlined 2px. A bar's tabs are its
height; a pane's own, in a `.tab-bar`, are 28 over its line. Each tab (and its ×) shows the pointing hand; the bar behind
them, the arrow. A tab that closes has its × (18 square) at its right, 6 past its words, always; its gray shows when it's
pointed at itself. A count after a tab's words is a `.count`.

### List item — `.list-item`

Every list's rows are these, as the sidebar's (`.row`) and a menu's are: 28 tall (`.compact` 24, `.large` 32),
`--radius-sm`, its words 8 in, an icon (14, `--muted`) 8 before them, a detail after them (`.list-detail`, `--text-sm`
in `--muted`), buttons at its right (`.icon-button.small`). `--hover` when pointed at; `--selected` when it's the one
shown. Rows in a list are 2 apart.

### Caret — `Caret`

A project in the sidebar has a caret right after its name (`ui/Caret.tsx`): a chevron 12 wide in `--faint`, pointing right
while it's collapsed and down while it's open. In a chat, what opens (a run of tool calls, the system prompt) has the
same chevron before its words, turning down as it opens. A spec's item has its chevron at its very right, pointing
down, turning up as it opens; opening shows all its words and its followups (no line of their own), its height growing to
theirs in 0.15s, and closing shrinks it back the same way.

### Section label — `.section-label`

Over a group of rows, naming it: `--text-xs` 500 in `--faint`, 8 in.

### Divider — `.divider`

A page's part's name, over it (Settings' sections, the Plugins page's): a row 36 tall, its words at the left,
`--text-sm` 500 in `--muted`, then 12 after them a line, 1px `--border`, through the row's middle on to the right.
`.divider.middle`, a word between two ways to do something (the Welcome screen's "or"): its word in the middle, and from
either side to 12 short of it a line.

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
label).

### Tooltip — `.tooltip`

`--text-sm` on `--tooltip`, 4 by 8 in, `--radius-sm`, `--shadow-md`; a shortcut after its words at 60%.

### Dialog — `.alert`, `.modal`

Radix's. Centered on whole pixels, on `--bg`, outlined, `--radius-lg`, `--shadow-lg`, over a dimmed page. An alert is
400 wide, 20 in: its title (`--text-xl`, 600), what it's asking (`--muted`), then its buttons at the right, 32 tall,
Cancel first. One that asks for something has it between (`.alert-body`): a command to read (Code), labeled fields, 16
under its words and 12 apart.

### Page — `.page`

The whole window, in place of the app (Settings), nothing dimmed: Radix's Dialog, so Escape closes it as Back does. At
the left, where the sidebar is, as wide and on `--sidebar`, a column of what's in it as list items: Back (its arrow, 14,
in `--muted`) at the top where New chat is, 12 over the rest. Beside it, what's chosen. Both start under the title bar's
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
`.empty`, the line alone where the list would be.

### Note — `.note`, `.error-note`

Something to know where it happened: `--radius-md`, 6 by 10 in. An error (`ErrorNote`) is in `--danger` on a wash of it,
Retry at its right as a small button.

### Block — `.block`

Content set apart in the page (a tool call, a todo list, a pull request's comment): outlined, `--radius-md`; a head 28
tall with its icon (14) and words in `--muted`.

## Layouts

- **The window**: the sidebar at the left; the chat, with its bar; the panes beside and under it, each with its bar. The
  bars line up across the window.
- **A pane**: its bar, then its content inset 16, or a list inset 6 so its words line up with the bar's title.
- **Nothing in a pane**: `EmptyState`, in its middle.
- **The Tests tab**: over its suites, the counts at the left and Refresh (ghost, small) at the right. Before there's a
  chat, Refresh is disabled: "Start a chat to refresh".
- **The New tab**: its choices as large list items, 240 wide, in the pane's middle, in pairs 12 apart.
- **Plugins**: a row in the sidebar under New chat, which opens the page in the main area (the sidebar only navigates). The
  page: its bar, "Plugins" its title; under it, scrolled, a column at most 640 wide in the middle (16 in at least): a search
  field, then its parts, each its name in a divider: Added, In your other apps, and All plugins (the registry's, more as
  it's scrolled to its end). Each plugin a large list item: its logo, its name, a detail (an added one's state: its tools'
  count, "Sign in needed", why it failed, in `--danger`; a listed one's description; another app's, which app and its
  address or command), and at its right its one action as a small button (Connect, Install, Add, Sign in, Enter key,
  Retry), a spinner while it's at it, and an added one's ⋯ (Remove…). An added one, connected, opens (its caret after its
  name) to its tools, compact list items under its name, each with a picker at its right: Ask or Allow. Adding asks first,
  in an alert, for what's needed (keys, as labeled fields) and, for a package, shows the command it will run (Code), its
  button Install.
- **Connecting plugins, in the first run** (`ConnectStep`): in the column the flow gives it, its title ("Your tools") and
  words as the Welcome screen's other steps have theirs (the display face; `--text-2xl` in `--muted`, 16 under); then, 32
  down and 24 apart, each part under a section label, 4 apart: In your other apps, the servers set up there, each an option
  (checked), the apps it's in and its command or address as its detail; and Popular, the registry's first six, as the
  Plugins page lists them; Continue (primary, large) last, 32 down, at the left.
- **Settings**: a page; its sections down its column as list items, Account first, New projects last over each project's own. Beside
  them, every section, one under the other with nothing between, in a column at most 640 wide in the middle, each as
  tall as what's in it: its name in a divider, then its rows, undivided; each setting a row 36 tall: its name (104 wide;
  150 where the names are longer, as in Providers and New projects), then its control. Its sections' list follows the
  page: the one across the line a divider's height down (so one scrolled to is) is chosen, or at the page's end, the
  last. A skill is its name at first, a chevron (12, `--faint`) before it that turns down as it opens to its words and
  its box; no lines between skills.
- **An update, ready**: a small round button beside the sidebar's Settings row, not in it, in `--text` with the page's
  color for its icon, named by its tooltip.
- **Loading**: as the window opens, if what it first shows takes more than 300ms to read, the window as the app will be,
  empty: the sidebar's column (none before the Welcome screen), and in the middle of the rest the Braille cube (in
  `--muted`), fading in over 0.3s. Shown 600ms at least, it fades out (0.2s) to what's drawn under it.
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
  where they came from. An error is the error note, 12 under the rest. GitHub's code, as Sign in has it, 32 under its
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

Its sizes, corners and type are tokens; it uses the components above; its words sit on whole pixels; it looks right light
and dark. After a build, `node apps/desktop/scripts/tour.js <folder>` captures every screen, light and dark, to look over.
