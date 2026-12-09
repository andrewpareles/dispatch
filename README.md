See the [website](https://void-dispatch.com) and [blog](https://andrewpareles.com/blog/coding-agent-paradigms-in-2027) for details.

This repo is an experiment; as of this commit I haven't looked at the code.


<details>
  
# Dispatch

A desktop app with a board for each project. Say what you want and it becomes tasks: each a spec, an item a line, that a
coding agent works through in its own git worktree, with checks it must pass. The board shows where each task is and what it
needs from you.

[Download for Mac](https://github.com/andrewpareles/dispatch/releases/latest/download/Dispatch-arm64.dmg) (Apple silicon) ·
[Intel](https://github.com/andrewpareles/dispatch/releases/latest/download/Dispatch-x64.dmg) · [void-dispatch.com](https://void-dispatch.com)

Its worktrees are made by copy-on-write cloning your checkout instead of writing out every file: the new worktree comes with
your `node_modules`, `.env` and build caches, in a fraction of the time and disk of `git worktree add` (on a 100k-file repo,
4.4 s and 95 MB instead of 12.2 s and 1.9 GB).

| Path | What it is |
|---|---|
| [`packages/cow-worktree`](packages/cow-worktree) | The core, in Python: `create_worktree()`, the `cow-worktree` CLI, a Claude Code hook adapter, tests and benchmarks. Its [README](packages/cow-worktree/README.md) explains how it works and its caveats. |
| [`apps/site`](apps/site) | void-dispatch.com (Next.js): the app's screenshots and its download. |
| [`apps/join`](apps/join) | join.void-dispatch.com: the page an org's invite link opens, where you sign in and join the org, in the browser (static, on Vercel). |
| [`apps/privacy`](apps/privacy) | privacy.void-dispatch.com: what Dispatch keeps on its servers (static, on Vercel). |
| [`apps/website`](apps/website) | Demo site (Vite, React, TypeScript) that replays measured benchmark runs as a race against `git worktree add`. |
| [`apps/desktop`](apps/desktop) | Electron app (React renderer): a sidebar of projects, each a git repository and its board (below). Every chat is a task's, working in a worktree of its own made with `cow-worktree`; there are no chats outside the board. Dispatch only manages agents: Claude Code, Codex and Antigravity, run as their own programs on the subscriptions you're signed in to (no API key), each with its own tools, and Dispatch's served to it as an MCP server on localhost. Commands and file changes ask first, unless Settings says not to. Projects, tasks and chats are JSON in the OS app-data folder (`~/Library/Application Support/dispatch` on macOS), checked against their types as they're read; specs, reviewers, skills and merge rules are Markdown files beside them, in `projects/<project id>/`. |

## The board

Each project opens on its board: every task of it, a row each (its status, importance, name and person), grouped by where
it is (Needs you, Working, Reviewing, Ready, In PR, Backlog, Done). A row opens its task; its ⋯ (or a right click), like
the task's own ⋯, has Delete… and nothing else. A task is done once its pull request merges. A started task's strip has
its worktree's open button (below).

- **The box at the bottom** (⌘L, or just start typing on the board): what's typed becomes one task, its spec the whole message (Enter adds it and starts it,
  ⌘Enter adds it to the backlog), with a title and importance; or, when it's about a task already there, it's
  added to that task's spec. A model decides (the default model); with none, the app's own rules.
- **Swarms.** A task has a swarm manager once it's started (none before): the agent that sees the task through, in the
  task's own git worktree. It starts the agents it needs with `start_agent`, and `wait_for_agents` brings their reports
  (and branches) back to it; it adds the reviewers it needs with `add_reviewer` (below), the project's own being there
  from the start. Every agent works in a worktree of its own, on a branch from the manager's last commit (from
  the project's checkout, before the task's started); the manager merges an agent's branch into its own to have its work.
  A task opens over the board with its tabs, always there: one for its swarm manager, one for each of its agents, numbered
  (Agent 1, Agent 2, whoever started it), and + (⌘T) for a new agent the user writes to.
  A new agent's tab is there at once, its box ready to type in: its worktree is made behind it, and its first turn waits
  for it. Typing anywhere in a task goes to the shown tab's box (not while a field, a dialog or a menu has the keys).
  Every box has its model beside its send button: a plain select of every model of every agent signed in, as each agent
  lists them (Claude Code's own list through the Agent SDK, older models too; Codex's `model/list`; Antigravity's
  session), the way Conductor's picker is per chat. It's the chat's from its next turn; another agent's model can't go on
  with the session, so that turn starts a new one and is given the chat so far. Before a task's started, its box picks
  the model its manager starts on; Settings has the one new tasks start on. An agent's × (on hover) deletes it, once confirmed: its chat, its worktree and its branch. The manager's tab
  has spec.md at its very top, as it is now: a small note on tan paper, written in where it is, saved once it's left (a
  click elsewhere, or Escape). Below it, the chat, every message as it was written, the first too. What's written to the
  manager is added to spec.md as well, as a follow-up, below a `--` line and `followups:` (its reviewers check the changes
  against the spec, not the chat), and an edit of
  spec.md, in its note or in the editor, goes to the manager, shown as a line (spec.md · You edited it). Before the task's
  started, writing to the manager there starts it: its spec, then what was written, as two messages. The strip's open button and Changes
  are the shown tab's worktree's.
- **Markdown is files.** What's written in Markdown is a file in the project's folder, and every one shows the same way:
  its title (its first heading), edited where it is, which renames its file to match; its open button, as Codex and Claude
  Code have it (the icon of the app it opens in, VS Code at first, opens it there; the arrow beside it lists the other
  editors installed, Cursor, Zed, Windsurf, Antigravity, and Finder, and the app picked is where everything opens from then
  on); its ⋯ on hover, to delete it (to the Trash); and, where it's shown whole, its contents below. Its contents are edited
  in the editor, except a task's spec, which is also written in where it's shown. Add makes a new file from a template,
  and only that:
  - `tasks/<task id>/spec.md`: a task's spec, what was typed when it was made and everything added to it since, shown as
    a note at the top of its manager's tab. Saving it, there or in the editor, tells the task's manager.
  - `reviewers/*.md` (the project's, made for every task as it starts) and `tasks/<task id>/reviewers/*.md` (one task's,
    added by its manager with `add_reviewer`): reviewers' instructions. A reviewer is an agent of the swarm that only reads
    (it can't change files or run commands; `run_tests` runs the tests), named as agents are (Reviewer 1, Reviewer 2), with
    a chat and a tab of its own: like an agent's, but for its icon, a magnifier that shows its last verdict (✓ or ×), and
    its tip, what it checks. Its instructions are a sentence that starts "Check that …" (the manager's must), at its top,
    on the same tan as the spec, written in where they are. Whenever the manager and its
    agents have all finished a turn that changed something, every reviewer is given the work's changes and reviews all of
    it in the task's worktree, against the spec and its instructions (both in what it's told each turn), and gives its
    verdict with `finish_review`; what fails goes back to the manager as a `[review]` message, until they pass, it calls
    `stop_reviews`, or it runs out of rounds (Needs you).
  - `skills/*.md`: how to work, starting with the manager's own (`how-the-swarm-manager-works.md`). Every agent is told
    every skill, whole: the manager, its agents and its reviewers.
  - `merge-rules.md`: what may merge by itself, in the user's words.
- **Project settings** (the project's ⋯ › Settings…): a tab for each kind of thing, each with a line on what it holds,
  then its rows in a box, each changed where it is: Tests (on, name, command; found in the repo or added), which the
  manager runs with `run_tests` as it works; Reviewers and Skills, as above; and Pull requests: whether the manager opens
  one once a task's reviewers pass, and when it's merged (by hand, when the tests pass, or when merge-rules.md allows).
  The app's Settings are the same rows: the agents signed in, the model for new tasks (the board's box has it too, beside
  its send button), whether to ask before commands and file edits, the look.
- **Pull requests** are the swarm manager's to make and merge, when the user asks in its chat or the project's settings
  say so: `create_pr` runs the tests first, commits, pushes and opens it with `gh`; `merge_pr` merges it as the project
  says. A task with an open pull request links to it.
- **AIs running.** Every AI working (swarm managers, agents, reviewers, the router, the merge-rules check) shows in a box of its own
  in the bottom right, with its last line; over a task, just their count. A stopgap, to see them all.

There's no chat outside a task. Running the tests and making or merging the pull request have no buttons: the swarm
manager is asked in its chat. Reviews have none either: they run by themselves after each of its turns that changes
something.

The code is held to a strict lint (`pnpm --filter @dispatch/desktop lint`): typescript-eslint's strict type-checked rules,
exhaustive switches over unions, React's hook rules, and [eslint-plugin-llm-core](https://github.com/pertrai1/eslint-plugin-llm-core)'s
rules for what coding agents get wrong (files under 250 lines, functions under 50, two parameters at most, named
constants, no type escape hatches). TypeScript is 6 here, not 7: the linter needs the compiler's JavaScript API.

## Setup

You need Node 20.19+, pnpm 9 and Python 3.9+. The copy-on-write path needs macOS with APFS;
elsewhere the tool falls back to a normal checkout.

```bash
pnpm install
```

## Commands

Run these from the repo root:

```bash
pnpm dev        # website dev server
pnpm desktop    # build and open the Electron app
pnpm test       # the Python core's tests
pnpm e2e        # build the desktop app and run its end-to-end tests (apps/desktop/e2e)
pnpm build      # build the websites (apps/site, apps/website) and the desktop app
pnpm site       # void-dispatch.com's dev server
pnpm typecheck
```

The end-to-end test (`board`) drives the app hidden with `--mock-ai`, against a scratch repo and data in the temp dir, with
a fake `gh`, so nothing reaches an agent or GitHub. Set `DISPATCH_DATA_DIR` to point the app at a scratch data folder
instead of your real one. With `--mock-ai` (e.g. `electron . --hidden --mock-ai` in `apps/desktop`) the mock agent stands in
for the real ones and works as they do: each line of a message is a step, `/write <file> <text>`, `/bash <command>` (asking
first), or `/tool <name> <json>`, which calls one of Dispatch's tools over MCP.

## Releases

Bump `version` in `apps/desktop/package.json` and push to `main`: the Release workflow builds the Mac app, a `.dmg` for Apple
silicon and one for Intel, and publishes them as a GitHub release, which the download links above always point at. It's
signed and notarized as Void was, when the repository has Void's secrets: `CERTIFICATE_OSX_P12_DATA` (the Developer ID
certificate, base64) and `CERTIFICATE_OSX_P12_PASSWORD`, and `CERTIFICATE_OSX_ID`, `CERTIFICATE_OSX_APP_PASSWORD` and
`CERTIFICATE_OSX_TEAM_ID` (the Apple ID, app-specific password and team that notarize); without them it's signed ad hoc, and macOS opens it once it's
allowed in System Settings › Privacy & Security. `pnpm --filter @dispatch/desktop dist` builds the same locally, into
`apps/desktop/release`.

## Updating the website's numbers

The race on the website replays `apps/website/src/data/medium.json` and `large.json`. Both are
written by the benchmark script. Regenerate them on a quiet machine, which takes about 15 minutes:

```bash
cd packages/cow-worktree
python3 bench/make_repo.py /tmp/cow-bench/medium
python3 bench/bench.py /tmp/cow-bench/medium --runs 3 --json ../../apps/website/src/data/medium.json
python3 bench/make_repo.py /tmp/cow-bench/large --tracked 100000 --ignored 150000
python3 bench/bench.py /tmp/cow-bench/large --runs 2 --json ../../apps/website/src/data/large.json
rm -rf /tmp/cow-bench
```

## Layout notes

- This is a pnpm workspace (`pnpm-workspace.yaml`) covering `apps/*` and `packages/*`.
- `packages/cow-worktree/package.json` exists only so `pnpm test` runs the Python tests.
- `.claude/launch.json` lets Claude Code start the website for previews.

</details>
