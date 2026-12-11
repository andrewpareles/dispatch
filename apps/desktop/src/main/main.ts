import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  shell,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
} from "electron";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FileUIPart } from "ai";
import { hasSpec, isPriority, type AgentKind, type AppState, type CreateThreadInput, type Message, type Project, type SortableKind, type StateDelta, type Thread, type Worktree } from "../shared/types";
import { findAgentThreads, isAgentKind, readAgentThread } from "./chats";
import { exec, startReaper, stopChildren } from "./children";
import { defaultChatMode, interrupt, isModel, liveReply, nameTask, onReplyEnded, pickProject, pickSwarm, registerAiIpc, replyFailed, replyingThreads, replyStarts, replyTo, specSent } from "./ai";
import { registerReviews, replyEnded, userWrote } from "./reviewers";
import { cloudState, registerCloud, remoteTasks } from "./cloud";
import { registerAccount } from "./account";
import { flushAnalytics, messageKind, newInstall, registerAnalytics, track } from "./analytics";
import { registerAppearance, windowBackground } from "./appearance";
import { handleShortcuts } from "./shortcuts";
import { registerBrowserIpc } from "./browser";
import { registerEditorIpc } from "./editors";
import { ciConfigs } from "./ci";
import { archivedFrom, archiveFolder, createWorktree, deleteWorktree, hasCommit, listWorktrees, moveWorktree, projectRoot, renameBranch, worktreesOf } from "./git";
import { createProjectRepo, forgetPullRequests, gitHubAccount, pullRequest, repoName, repoPullRequests, signInToGitHub, signOutOfGitHub } from "./github";
import { fileContents, findFiles, listFiles, saveFile } from "./files";
import { instructionsIn } from "./instructions";
import { branchName, userMessage } from "./messages";
import { changedLines, SpecFiles } from "./specFiles";
import { origin } from "./origin";
import { itemIds } from "../shared/spec";
import { arrange, sameList, serialized } from "./layout";
import { pendingRequests } from "./requests";
import { recurringFrom, RecurringTasks } from "./recurring";
import { RepoReviewers, swarmManagers } from "./repoReviewers";
import { registerPluginsIpc } from "./plugins";
import { isSkillId, Skills } from "./skills";
import { PendingReviews } from "./reviews";
import { branchCommits, isCommit, reviewDiff } from "./review";
import { defaultBranchOf, projectStatus } from "./status";
import { Store, type Layout, type StoredProject } from "./store";
import { suggestProjects } from "./suggestions";
import { onTasksChange, run, runningSubagents, stopAllTasks, stopTasksOf } from "./tasks";
import { firstRun, registerSetup, setUpBefore } from "./setup";
import { readTests } from "./tests";
import { closeTerminal, closeTerminals, registerTerminalIpc, smokeShell } from "./terminal";
import { keepUpdated } from "./updates";
import { registerWidgetScheme, serveWidgets } from "./widget";
import { WIDGET_SCHEME } from "../shared/widget";

// `--smoke-test` loads the window without showing it, checks that the UI rendered,
// saves a screenshot and quits (exit code 1 on failure). `--hidden` only keeps the
// window hidden, for driving the app from automated checks.
// First, before anything's started: what stops whatever the app starts if it's killed outright.
startReaper();
const smokeTest = process.argv.includes("--smoke-test");
const hidden = smokeTest || process.argv.includes("--hidden");
// The scheme agents' visuals are served from, which has to be known before the app's ready.
registerWidgetScheme();

let store: Store;

/**
 * The app's data: its folder in the platform's app-data directory (~/Library/Application Support/dispatch on macOS), or the
 * one given (for tests); Chromium's own storage (localStorage, the browser pane's cookies) in it too, so there's one folder,
 * and a test run never touches the real one.
 */
const DATA_DIR = process.env.DISPATCH_DATA_DIR || path.join(app.getPath("appData"), "dispatch");
if (!process.env.DISPATCH_DATA_DIR) {
  // From when the app was Efficient Worktrees: its data, then Chromium's storage, moved here once, never over what's here.
  const was = path.join(app.getPath("appData"), "efficient-worktrees");
  if (!existsSync(DATA_DIR) && existsSync(was)) renameSync(was, DATA_DIR);
  const chromium = path.join(app.getPath("appData"), "Efficient Worktrees");
  if (!existsSync(path.join(DATA_DIR, "chromium")) && existsSync(chromium)) {
    mkdirSync(DATA_DIR, { recursive: true });
    renameSync(chromium, path.join(DATA_DIR, "chromium"));
  }
}
app.setPath("userData", path.join(DATA_DIR, "chromium"));

async function dataDir(): Promise<string> {
  return DATA_DIR;
}

/**
 * Its folder's worktrees as git lists them, plus any a chat still points at after git forgot them (or the folder went); and
 * whether each is archived: marked so (or its task is), or its folder moved into .archived beside where it was, whose path
 * it's under, where it goes back to. Unless another's there now: that one isn't archived, whatever was marked there.
 */
async function projectWorktrees(project: StoredProject, threads: Thread[], layout: Layout): Promise<{ git: boolean; worktrees: Worktree[]; archived(w: Worktree): boolean }> {
  const { git, worktrees } = project.path ? await worktreesOf(project.path) : { git: false, worktrees: [] as Worktree[] };
  const away = new Set<string>();
  const taken = new Set<string>();
  for (const w of worktrees) {
    const from = archivedFrom(w.path);
    if (!from) continue;
    if (worktrees.some((other) => other.path === from)) taken.add(from);
    else w.path = from;
    away.add(w.path);
  }
  for (const t of threads) {
    if (t.projectId === project.id && t.worktreePath !== null && !worktrees.some((w) => w.path === t.worktreePath)) {
      worktrees.push({ path: t.worktreePath, label: t.worktreeLabel, branch: null, isMain: false });
    }
  }
  const marked = archivedWorktrees(layout);
  return { git, worktrees, archived: (w) => away.has(w.path) || (marked.has(w.path) && !taken.has(w.path)) };
}

/** Whether the sidebar has a worktree: not the repository's own checkout, unless chats are in it (with no commit to branch from, they go there). */
function listed(project: StoredProject, threads: Thread[]): (w: Worktree) => boolean {
  return (w) => !w.isMain || threads.some((t) => t.projectId === project.id && t.worktreePath === w.path);
}

/** Whether a worktree is Dispatch's own: in a folder it makes worktrees in (`Worktree.own`). */
async function ownWorktrees(): Promise<(worktreePath: string) => boolean> {
  const roots = (await store.ownWorktreeFolders()).flatMap((folder) => {
    const resolved = path.resolve(folder);
    try {
      return [resolved, realpathSync(resolved)];
    } catch {
      return [resolved];
    }
  });
  return (worktreePath) => roots.some((root) => worktreePath.startsWith(root + path.sep));
}

/** Archived worktrees: those archived, and a task's branches with it. */
function archivedWorktrees(layout: Layout): Set<string> {
  const archived = new Set(layout.archivedWorktrees);
  for (const [branch, task] of Object.entries(layout.branches)) if (archived.has(task)) archived.add(branch);
  return archived;
}

/** Marks each branch a task started as that task's, while the task's among `worktrees`. */
function markBranches(worktrees: Worktree[], layout: Layout): void {
  for (const w of worktrees) {
    const task = layout.branches[w.path];
    if (task && worktrees.some((t) => t.path === task)) w.task = task;
  }
}

/** The project's worktrees in the sidebar (a task's branches marked its), but archived ones. */
async function shownWorktrees(project: StoredProject): Promise<Worktree[]> {
  const [threads, layout] = await Promise.all([store.threads(), store.layout()]);
  const { worktrees, archived } = await projectWorktrees(project, threads, layout);
  const shown = worktrees.filter((w) => listed(project, threads)(w) && !archived(w));
  markBranches(shown, layout);
  return shown;
}

/**
 * Projects and their worktrees in sidebar order: the order the user dragged them into, with
 * anything new on top, and that position saved so it stays put afterwards. Chats oldest first.
 */
function loadState(): Promise<AppState> {
  return serialized(async () => {
    const [allProjects, allThreads, layout] = await Promise.all([store.projects(), store.threads(), store.layout()]);
    // Removed projects stay on file, chats and all, in case they're added again.
    const stored = allProjects.filter((p) => !p.removedAt);
    const shown = new Set(stored.map((p) => p.id));
    const threads = allThreads.filter((t) => t.projectId === null || shown.has(t.projectId));
    let changed = false;
    const keep = (saved: string[] | undefined, order: string[]) => {
      if (!sameList(saved, order)) changed = true;
      return order;
    };

    // New projects go under the others, in the order they were added (as projects.json has them).
    const ordered = arrange(stored, (p) => p.id, layout.projects, true);
    layout.projects = keep(layout.projects, ordered.order);
    const own = await ownWorktrees();

    const projects = await Promise.all(
      ordered.items.map(async (project): Promise<Project> => {
        const [{ git, worktrees: all, archived: isArchived }, defaultBranch] = await Promise.all([
          projectWorktrees(project, threads, layout),
          project.path ? defaultBranchOf(project.path) : null,
        ]);
        const worktrees = all.filter(listed(project, threads));
        markBranches(worktrees, layout);
        for (const w of worktrees) if (!w.isMain && own(w.path)) w.own = true;
        worktrees.sort((a, b) => a.label.localeCompare(b.label));
        const arranged = arrange(worktrees, (w) => w.path, layout.worktrees[project.id]);
        layout.worktrees[project.id] = keep(layout.worktrees[project.id], arranged.order);
        // Archived ones keep their place in the order, for when they're back.
        return {
          ...project,
          path: project.path ?? null,
          git,
          defaultBranch,
          worktrees: arranged.items.filter((w) => !isArchived(w)),
          archived: arranged.items.filter(isArchived),
        };
      }),
    );

    if (changed) await store.saveLayout(layout);
    return {
      projects,
      threads: threads.sort((a, b) => a.createdAt - b.createdAt),
      agentTabs: layout.agentTabs,
      replying: replyingThreads(),
      replyingSince: replyStarts(),
      subagents: runningSubagents(),
      requests: pendingRequests(),
      cloud: cloudState(),
      remoteTasks: remoteTasks(),
      recurring: (await recurring.list()).filter((r) => shown.has(r.projectId)),
      repoReviewers: (await repoReviewers.list()).filter((r) => shown.has(r.projectId)),
    };
  });
}

/** A new chat (a task: in a project with a folder, in a new worktree), saved; a spec's first reply asked for. Its id. */
async function createThread(input: CreateThreadInput): Promise<string> {
  const files = attachedFiles(input?.files);
  // With a file, the message can be just that, and the chat is named after it.
  const text = messageText(input?.text, files);
  const name = text || path.parse(files[0]?.filename ?? "").name;
  // Outside a project, or in one without a folder, the chat has none.
  const project = input?.projectId === null ? null : (await store.projects()).find((p) => p.id === input?.projectId && !p.removedAt);
  if (project === undefined) throw new Error("Project not found.");
  if (project?.path && !existsSync(project.path)) throw new Error(`${project.path} isn’t there any more.`);

  // Added to the Kanban's Unassigned: its worktree is made, and its agent starts, when it's started (thread:start).
  const unassigned = input.start === false && input.worktreePath === null;
  let worktree: Worktree | null = null;
  if (project?.path && input.worktreePath === null && !unassigned) {
    const branch = named(input.worktreeName) || named(input.title) || name;
    worktree = await newWorktree(project.path, branch);
  } else if (input.worktreePath !== null) {
    worktree = (project?.path ? (await worktreesOf(project.path)).worktrees : []).find((w) => w.path === input.worktreePath) ?? null;
    if (!worktree) throw new Error("Worktree not found.");
  }

  const now = Date.now();
  const thread: Thread = {
    id: randomUUID(),
    projectId: project?.id ?? null,
    worktreePath: worktree?.path ?? null,
    worktreeLabel: worktree?.label ?? "",
    title: (named(input.title) || name.split("\n")[0].trim()).slice(0, 80),
    createdAt: now,
    updatedAt: now,
    model: isModel(input.model) ? input.model : undefined,
    mode: input.spec ? "spec" : "legacy",
    ...(unassigned ? { unassigned: true as const } : {}),
    // Shared with the team, or not: a project's task's (one in no project never is).
    ...(project && (input.visibility === "shared" || input.visibility === "private") ? { visibility: input.visibility } : {}),
    ...(isPriority(input.priority) ? { priority: input.priority } : {}),
    ...(await origin()),
    // Its first message: item 1.
    messages: [userMessage(text, files, now, [])],
  };
  await store.saveThread(thread);
  // A new task with no name given: its first line's till the model's named it, if it isn't renamed meanwhile.
  if (input.worktreePath === null && !named(input.title) && text) void nameByModel(thread.id, thread.title, text);
  // A new swarm: its repo's reviewers, each a reviewer agent of its.
  if (worktree && input.worktreePath === null) await repoReviewers.forNewSwarm(thread);
  // A chat (not a spec) works from a spec file, which its first message starts.
  if (thread.mode === "legacy") await useSpecFile(thread.id);
  track("chat_created", { mode: input.spec ? "spec" : "chat", new_worktree: input.worktreePath === null && !!worktree && !worktree.isMain, with_files: files.length > 0 });
  // A spec's first reply is asked for here; a chat's, by the window that made it. An unassigned one waits to be started.
  if (input.spec && !unassigned) replyTo(thread.id);
  return thread.id;
}

/** A task named by the model (ai.ts nameTask), in place of `was`, its first line: unless it's been renamed since. */
async function nameByModel(threadId: string, was: string, text: string): Promise<void> {
  const name = await nameTask(text);
  if (!name || name === was) return;
  let renamed = false;
  await updateThread(threadId, (thread) => {
    if (thread.title !== was) return;
    thread.title = name;
    renamed = true;
  }).catch(() => {});
  if (renamed) stateChanged();
}

/**
 * The swarm a backlog task goes into as it's started: of its project's tasks going on (each its swarm manager, its worktree's
 * first chat with no role: not an agent's branch's, nor archived), the one it belongs to (ai.ts pickSwarm); none, if none fits.
 */
async function swarmFor(thread: Thread): Promise<Thread | null> {
  const managers = await swarmManagers(store, thread.projectId);
  const said = [thread.title, ...thread.messages.filter((m) => m.role === "user").map((m) => m.text.replace(/^\[text \d+\] /, ""))].join("\n");
  const swarms = await Promise.all(managers.map(async (m) => ({ id: m.id, about: `${m.title}. ${(await specFiles?.read(m.id)) ?? ""}` })));
  const id = await pickSwarm(said, swarms);
  return managers.find((m) => m.id === id) ?? null;
}

/** What a window sent as a name: trimmed, or empty. */
const named = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** A message's text; with a file, it can be just that. */
function messageText(value: unknown, files: FileUIPart[]): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text && files.length === 0) throw new Error("Message is empty.");
  return text;
}

/** Files sent with a message, as the app attaches them: data URLs. */
function attachedFiles(value: unknown): FileUIPart[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("Couldn’t attach that.");
  return value.map((file: Partial<FileUIPart> | null): FileUIPart => {
    if (typeof file?.mediaType !== "string" || typeof file.url !== "string" || !file.url.startsWith("data:")) {
      throw new Error("Couldn’t attach that file.");
    }
    return { type: "file", mediaType: file.mediaType, filename: typeof file.filename === "string" ? file.filename : undefined, url: file.url };
  });
}

/** A project's name: one line, not empty. */
function projectName(value: unknown): string {
  const name = typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  if (!name) throw new Error("Name is empty.");
  return name;
}

/** Changes a saved project, serialized with the other writes to the list. */
function updateProject(id: unknown, change: (project: StoredProject) => void): Promise<void> {
  return serialized(async () => {
    const projects = await store.projects();
    const project = projects.find((p) => p.id === id && !p.removedAt);
    if (!project) throw new Error("Project not found.");
    change(project);
    await store.saveProjects(projects);
  });
}

/**
 * A new worktree for a chat in the repository at `repo`, its branch named after `name`; with no commit to branch from (a
 * plain folder has none), the folder itself.
 */
async function newWorktree(repo: string, name: string): Promise<Worktree> {
  const worktree = (await hasCommit(repo))
    ? await createWorktree(repo, branchName(name), await store.worktreesFolder())
    : ((await worktreesOf(repo)).worktrees.find((w) => w.isMain) ?? null);
  if (!worktree) throw new Error("Worktree not found.");
  return worktree;
}

async function requireThread(id: unknown): Promise<Thread> {
  const thread = await store.thread(String(id));
  if (!thread) throw new Error("Chat not found.");
  return thread;
}

/** Changes a saved chat, serialized with every other write to it (replies too), so none is lost. */
function updateThread(id: unknown, change: (thread: Thread) => void): Promise<void> {
  return serialized(async () => {
    const thread = await requireThread(id);
    change(thread);
    await store.saveThread(thread);
  });
}

/** A chat deleted or archived: its reply stopped, and what it had working in the background. */
function stopChat(threadId: string): void {
  interrupt(threadId);
  stopTasksOf(threadId);
  specFiles?.stop(threadId);
}

/**
 * Spec file mode's files (specFiles.ts): a chat's spec saved in the user's editor goes to the agent as a message of theirs,
 * between the reply's steps if one's going, else in a reply of its own.
 */
let specFiles: SpecFiles | null = null;
let recurring: RecurringTasks;
let repoReviewers: RepoReviewers;

async function specEdited(threadId: string, change: { before: string; after: string }): Promise<void> {
  const lines = changedLines(change.before, change.after);
  // A reviewer's are its instructions: its next review has them, nothing's said meanwhile.
  if (lines && (await store.thread(threadId))?.role !== "reviewer") await say(threadId, `I changed the spec:\n\n${lines}`);
}

/** Says `text` in the chat as a message of the user's (a spec's change, a review's round), and has it replied to. */
async function say(threadId: string, text: string): Promise<void> {
  let sent: Message | null = null;
  await updateThread(threadId, (thread) => {
    const now = Date.now();
    sent = userMessage(text, [], now, thread.messages);
    thread.messages.push(sent);
    thread.updatedAt = now;
  }).catch(() => {});
  if (!sent) return;
  stateChanged();
  specSent(threadId, sent);
}

/** A chat in chat mode with a spec (a task's own, a reviewer's: not an agent's): its spec file made if need be, and followed. */
async function useSpecFile(threadId: string): Promise<void> {
  const thread = await store.thread(threadId);
  if (thread && hasSpec(thread) && specFiles) await specFiles.ensure(thread);
}

/** Tells every window the state changed without it asking, so it fetches it again. */
function stateChanged(): void {
  // A reply that just ended may have opened or merged a pull request.
  forgetPullRequests();
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send("state:changed");
}

/** The state as a window that has the threads `known` needs it (a `StateDelta`); as it is for one that didn't say. */
function forWindow(result: AppState | { state: AppState }, known: unknown): unknown {
  if (!known || typeof known !== "object") return result;
  const has = known as Record<string, unknown>;
  const delta = (state: AppState): StateDelta => {
    const versions: Record<string, number> = {};
    const threads = state.threads.map((t) => {
      const version = store.versionOf(t);
      versions[t.id] = version;
      return version > 0 && has[t.id] === version ? t.id : t;
    });
    return { ...state, threads, versions };
  };
  return "state" in result ? { ...result, state: delta(result.state) } : delta(result);
}

/**
 * Handles a call that answers with the state, or with `{ state, … }`: for a window that says what
 * threads it has (in its last argument, after `arity` others), only those that changed.
 */
function handleState(channel: string, arity: number, handler: (event: IpcMainInvokeEvent, ...args: any[]) => Promise<AppState | { state: AppState }>): void {
  ipcMain.handle(channel, async (event, ...args: unknown[]) => forWindow(await handler(event, ...args.slice(0, arity)), args[arity]));
}

async function registerIpc(): Promise<void> {
  repoReviewers = new RepoReviewers(store, (id, change) => updateThread(id, change));
  // A project's recurring tasks (recurring.ts): each made now, then again and again.
  recurring = new RecurringTasks(path.join(store.dir, "recurring.json"), async (r) => {
    const spec = (await defaultChatMode()) === "spec";
    const threadId = await createThread({ projectId: r.projectId, worktreePath: null, text: r.text, title: r.title, priority: r.priority, visibility: r.visibility, spec });
    if (!spec) replyTo(threadId);
    stateChanged();
  });
  await registerAiIpc(store, stateChanged);
  specFiles = new SpecFiles(store.dir, (threadId, change) => void specEdited(threadId, change));
  // A task's reviewers review once its other chats finish (reviews.ts).
  registerReviews({ store, updateThread: (id, change) => updateThread(id, change), say, replying: replyingThreads, failed: replyFailed });
  onReplyEnded((threadId) => void replyEnded(threadId).then(stateChanged, (err: unknown) => console.error("A review failed:", err)));
  // An agent made a reviewer, or back (its tab's menu): a reviewer works from its instructions, its chat's spec file.
  handleState("thread:set-reviewer", 2, async (_event, threadId: unknown, on: unknown) => {
    await updateThread(threadId, (thread) => {
      if (on === true) Object.assign(thread, { role: "reviewer", mode: "legacy" });
      else {
        thread.role = "agent";
        delete thread.review;
        delete thread.cloudBot;
        delete thread.repoReviewer;
      }
    });
    if (on === true && typeof threadId === "string") await useSpecFile(threadId);
    return loadState();
  });
  // A reviewer that reviews every pull request in the cloud too: its bot there, or none.
  // A swarm's reviewer saved to its project's repo (one of every swarm's there), or moved from running here to every pull
  // request, or back.
  handleState("reviewer:save", 2, async (_event, threadId: unknown, runs: unknown) => {
    const thread = await requireThread(threadId);
    if (thread.role !== "reviewer" || !thread.projectId || (runs !== "local" && runs !== "pr")) throw new Error("Only a reviewer can be saved to its repo.");
    if (thread.repoReviewer && (await repoReviewers.list()).some((r) => r.id === thread.repoReviewer)) await repoReviewers.setRuns(thread.repoReviewer, runs);
    else {
      const instructions = (await specFiles?.read(thread.id))?.trim() ?? "";
      if (!instructions) throw new Error("Say what it checks first: its instructions are empty.");
      await repoReviewers.add({ projectId: thread.projectId, name: instructions.split("\n")[0].slice(0, 60), instructions, runs }, thread);
    }
    return loadState();
  });
  handleState("repo-reviewer:add", 1, async (_event, input: unknown) => {
    const fields: Record<string, unknown> = typeof input === "object" && input !== null ? Object.fromEntries(Object.entries(input)) : {};
    const { projectId, name, instructions, runs } = fields;
    if (typeof projectId !== "string" || typeof instructions !== "string" || !instructions.trim() || (runs !== "local" && runs !== "pr")) throw new Error("A reviewer needs a project and what it checks.");
    await repoReviewers.add({ projectId, name: named(name) || instructions.trim().split("\n")[0].slice(0, 60), instructions: instructions.trim(), runs });
    return loadState();
  });
  handleState("repo-reviewer:delete", 1, async (_event, id: unknown) => {
    await repoReviewers.remove(String(id));
    return loadState();
  });
  // Chats' spec files made before, followed again (one's made for a chat as it's opened, or written to).
  for (const thread of await store.threads()) if (thread.mode === "legacy" && !thread.archivedAt) specFiles.followIfMade(thread.id);
  ipcMain.handle("spec-file:read", async (_event, threadId: unknown) => {
    const thread = await requireThread(threadId);
    if (!specFiles) throw new Error("Not ready yet.");
    return { path: await specFiles.ensure(thread), text: await specFiles.read(thread.id) };
  });
  ipcMain.handle("spec-file:write", async (_event, threadId: unknown, text: unknown) => {
    const thread = await requireThread(threadId);
    if (!specFiles) throw new Error("Not ready yet.");
    if (thread.mode !== "legacy") throw new Error("Only a chat in chat mode has a spec file.");
    await specFiles.ensure(thread);
    await specFiles.write(thread.id, String(text));
  });
  registerPluginsIpc(store.dir);
  onTasksChange(stateChanged);
  registerTerminalIpc();
  await registerBrowserIpc(store.dir);
  registerEditorIpc();
  // What's shared with the account's teams: its shared tasks sent as they change, others' followed (cloud.ts).
  registerCloud({
    store,
    dir: store.dir,
    changed: () => {
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send("state:changed");
    },
    windows: () => BrowserWindow.getAllWindows(),
    replying: replyingThreads,
    requests: pendingRequests,
    subagents: runningSubagents,
    status: async (projectId) => {
      const project = (await store.projects()).find((p) => p.id === projectId && !p.removedAt);
      return project?.path ? projectStatus(project.path, await shownWorktrees(project)) : {};
    },
    liveReply,
    updateThread,
  });

  handleState("state:get", 0, () => loadState());

  ipcMain.handle("project:suggest", async () =>
    suggestProjects((await store.projects()).flatMap((p) => (p.path && !p.removedAt ? [p.path] : []))),
  );

  /** `dir`, or a folder the user picks; null if they cancel. */
  async function folderFor(sender: Electron.WebContents, dir: unknown): Promise<string | null> {
    if (typeof dir === "string" && dir) return dir;
    const win = BrowserWindow.fromWebContents(sender);
    const options = { properties: ["openDirectory" as const] };
    const choice = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return choice.canceled || choice.filePaths.length === 0 ? null : choice.filePaths[0];
  }

  handleState("project:add", 1, async (event, dir?: unknown) => {
    const folder = await folderFor(event.sender, dir);
    if (!folder) return { state: await loadState(), projectId: null };

    // A repository's own checkout, or a plain folder, whose chats work in it.
    const root = await projectRoot(folder);
    const projects = await store.projects();
    let project = projects.find((p) => p.path === root);
    if (!project) {
      project = { id: randomUUID(), name: path.basename(root), path: root };
      await store.saveProjects([...projects, project]);
      track("project_added", { how: "existing_folder" });
    } else if (project.removedAt) {
      delete project.removedAt;
      await store.saveProjects(projects);
      track("project_added", { how: "existing_folder" });
    }
    return { state: await loadState(), projectId: project.id };
  });

  // A new project: a folder of its name where new projects go (Settings), with a first commit; and, unless it's local, a
  // private repository of that name on the user's GitHub as its origin.
  handleState("project:create", 2, async (_event, value: unknown, how: unknown) => {
    const name = projectName(value);
    const folder = path.join((await store.projectsFolder()).path, repoName(name));
    const { pushError } = await createProjectRepo(name, folder, how !== "local");
    const project: StoredProject = { id: randomUUID(), name, path: folder };
    await serialized(async () => store.saveProjects([...(await store.projects()), project]));
    track("project_added", { how: "new_project" });
    const error = pushError === null ? undefined : `It’s made, and on GitHub, but pushing its first commit there didn’t work: ${pushError}`;
    return { state: await loadState(), projectId: project.id, error };
  });

  handleState("project:rename", 2, async (_event, projectId: unknown, value: unknown) => {
    const name = projectName(value);
    await updateProject(projectId, (project) => {
      project.name = name;
    });
    return loadState();
  });

  handleState("project:folder", 2, async (event, projectId: unknown, dir?: unknown) => {
    if (dir === null) {
      await updateProject(projectId, (project) => {
        delete project.path;
      });
      return { state: await loadState() };
    }
    const folder = await folderFor(event.sender, dir);
    if (!folder) return { state: await loadState() };
    const root = await projectRoot(folder);
    const other = (await store.projects()).find((p) => p.path === root && p.id !== projectId && !p.removedAt);
    if (other) return { state: await loadState(), error: `That folder is already ${other.name}’s.` };
    await updateProject(projectId, (project) => {
      project.path = root;
    });
    return { state: await loadState() };
  });

  handleState("project:remove", 1, async (_event, projectId: unknown) => {
    const projects = await store.projects();
    const project = projects.find((p) => p.id === projectId);
    if (!project) throw new Error("Project not found.");
    project.removedAt = Date.now();
    await store.saveProjects(projects);
    return loadState();
  });

  // Where new projects' folders go: a folder the user picks, or (null) the default one again.
  ipcMain.handle("projects-folder:get", () => store.projectsFolder());
  ipcMain.handle("projects-folder:set", async (event, dir?: unknown) => {
    if (dir === null) return store.saveProjectsFolder(null);
    const folder = await folderFor(event.sender, dir);
    if (!folder) return store.projectsFolder();
    if (!path.isAbsolute(folder)) throw new Error("That isn’t a folder.");
    return store.saveProjectsFolder(folder);
  });

  // The GitHub account new projects' repositories are made with, which the app asks the user to sign in with first; and
  // signing in, one at a time, its code sent to the page that asked as it comes.
  ipcMain.handle("github:account", () => gitHubAccount());
  let signingIn: AbortController | null = null;
  ipcMain.handle("github:sign-in", async (event) => {
    signingIn?.abort();
    const controller = (signingIn = new AbortController());
    try {
      await signInToGitHub((code, url) => event.sender.send("github:code", code, url), controller.signal);
    } finally {
      if (signingIn === controller) signingIn = null;
    }
    return gitHubAccount();
  });
  ipcMain.handle("github:cancel-sign-in", () => signingIn?.abort());
  ipcMain.handle("github:sign-out", async () => {
    await signOutOfGitHub();
    return gitHubAccount();
  });

  // Where new worktrees go: a folder the user picks, or (null) the default one again.
  ipcMain.handle("worktrees-folder:get", () => store.worktreesFolder());
  ipcMain.handle("worktrees-folder:set", async (event, dir?: unknown) => {
    if (dir === null) return store.saveWorktreesFolder(null);
    const folder = await folderFor(event.sender, dir);
    if (!folder) return store.worktreesFolder();
    if (!path.isAbsolute(folder)) throw new Error("That isn’t a folder.");
    return store.saveWorktreesFolder(folder);
  });

  /** A worktree that can be deleted (not the main one), with its chats; an archived one's, as git lists it, its folder in .archived. */
  async function deletable(projectId: unknown, worktreePath: unknown) {
    const project = (await store.projects()).find((p) => p.id === projectId);
    if (!project) throw new Error("Project not found.");
    if (typeof worktreePath !== "string") throw new Error("Worktree not found.");
    const listed = project.path ? (await worktreesOf(project.path)).worktrees : [];
    const worktree = listed.find((w) => w.path === worktreePath) ?? listed.find((w) => w.path === archiveFolder(worktreePath));
    if (worktree?.isMain) throw new Error("The main worktree can't be deleted.");
    const chats = (await store.threads()).filter((t) => t.projectId === project.id && t.worktreePath === worktreePath);
    if (!worktree && chats.length === 0) throw new Error("Worktree not found.");
    return { project, worktree, chats, path: worktreePath, label: worktree?.label ?? chats[0].worktreeLabel };
  }

  ipcMain.handle("worktree:deletion", async (_event, projectId: unknown, worktreePath: unknown) => {
    const { worktree, chats, label } = await deletable(projectId, worktreePath);
    const has: string[] = [];
    if (worktree?.branch) has.push(`the ${worktree.branch} branch`);
    if (chats.length > 0) has.push(`its ${chats.length} ${chats.length === 1 ? "chat" : "chats"}`);
    const detail =
      has.length > 0
        ? `This worktree has ${has.join(", and ")}. Are you sure you want to delete them? This is irreversible.`
        : "Are you sure you want to delete this worktree? This is irreversible.";
    return { label, detail };
  });

  handleState("worktree:delete", 2, async (_event, projectId: unknown, worktreePath: unknown) => {
    const { project, worktree, chats, path: where } = await deletable(projectId, worktreePath);
    closeTerminal(where);
    const failure = worktree && project.path ? await deleteWorktree(project.path, worktree).then(() => null, (err: Error) => err) : null;
    // The chats go with the folder; if it's still there, they stay.
    const remaining = project.path ? await listWorktrees(project.path).catch(() => null) : [];
    const deleted = remaining !== null && !remaining.some((w) => w.path === (worktree?.path ?? where));
    if (deleted) {
      for (const t of chats) stopChat(t.id);
      await Promise.all(chats.map((t) => store.deleteThread(t.id)));
      // A task's branches are tasks of their own once it's gone (archived still, if it was); a branch is no longer its task's.
      await serialized(async () => {
        const layout = await store.layout();
        // One whose folder was in .archived was marked archived at the path it went back to.
        const home = worktree ? archivedFrom(worktree.path) : null;
        const archived = !!home || layout.archivedWorktrees.includes(where);
        for (const [branch, task] of Object.entries(layout.branches)) {
          if (task === where && archived && !layout.archivedWorktrees.includes(branch)) layout.archivedWorktrees.push(branch);
          if (branch === where || task === where) delete layout.branches[branch];
        }
        layout.archivedWorktrees = layout.archivedWorktrees.filter((p) => p !== where && p !== home);
        await store.saveLayout(layout);
      });
    }
    if (failure) throw failure; // for the app to show, once the chats are settled
    return { state: await loadState(), deleted };
  });

  handleState("thread:create", 1, async (_event, input: CreateThreadInput) => {
    const threadId = await createThread(input);
    return { state: await loadState(), threadId };
  });

  // A task's priority, from its row (none: null).
  handleState("thread:priority", 2, async (_event, threadId: unknown, priority: unknown) => {
    await updateThread(threadId, (thread) => {
      if (isPriority(priority)) thread.priority = priority;
      else delete thread.priority;
    });
    return loadState();
  });

  handleState("recurring:add", 1, async (_event, input: unknown) => {
    await recurring.add(recurringFrom(input));
    return loadState();
  });
  handleState("recurring:delete", 1, async (_event, id: unknown) => {
    await recurring.remove(String(id));
    return loadState();
  });

  // A backlog task, started (its row's Start, or a message sent to it): into the swarm it belongs to, as a subtask; else its
  // worktree's made, named after it. Either way its agent starts on it.
  // The project a task typed on every project's board is for: the model's pick, by each one's name and tasks; null, none.
  ipcMain.handle("project:pick", async (_event, text: unknown) => {
    const [projects, threads] = await Promise.all([store.projects(), store.threads()]);
    const about = (projectId: string) => threads.filter((t) => t.projectId === projectId && !t.role).slice(-20).map((t) => t.title);
    return pickProject(String(text), projects.filter((p) => !p.removedAt).map((p) => ({ id: p.id, about: [p.name, ...about(p.id)].join(". ") })));
  });

  handleState("thread:start", 1, async (_event, threadId: string) => {
    const thread = await requireThread(threadId);
    if (!thread.unassigned) return loadState();
    const project = thread.projectId === null ? null : (await store.projects()).find((p) => p.id === thread.projectId && !p.removedAt);
    if (project === undefined) throw new Error("Project not found.");
    if (project?.path && !existsSync(project.path)) throw new Error(`${project.path} isn’t there any more.`);
    // Into the swarm it belongs to, a subtask (an agent of that task's, in its worktree); else a swarm of its own.
    const swarm = project?.path ? await swarmFor(thread) : null;
    const worktree = swarm ? null : project?.path ? await newWorktree(project.path, thread.title) : null;
    await updateThread(threadId, (t) => {
      if (swarm) Object.assign(t, { worktreePath: swarm.worktreePath, worktreeLabel: swarm.worktreeLabel, role: "subtask", mode: "legacy" });
      else Object.assign(t, { worktreePath: worktree?.path ?? null, worktreeLabel: worktree?.label ?? "" });
      t.updatedAt = Date.now();
      delete t.unassigned;
    });
    if (!swarm && worktree) await repoReviewers.forNewSwarm(await requireThread(threadId));
    replyTo(threadId);
    return loadState();
  });

  // The eye: the task shared with the team, or kept on this Mac.
  handleState("thread:visibility", 2, async (_event, threadId: string, visibility: unknown) => {
    if (visibility !== "shared" && visibility !== "private") throw new Error("Shared or private?");
    await updateThread(threadId, (thread) => {
      thread.visibility = visibility;
    });
    return loadState();
  });

  // A task's + (a new Agent tab): a plain chat in the task's worktree, its swarm manager's model, there at once (nothing's
  // made for it), to write to.
  handleState("agent:create", 1, async (_event, task: unknown) => {
    const inTask = (await store.threads()).filter((t) => t.worktreePath === task && !t.archivedAt);
    const manager = inTask.find((t) => !t.role);
    if (typeof task !== "string" || !manager) throw new Error("Task not found.");
    const now = Date.now();
    const thread: Thread = {
      id: randomUUID(),
      projectId: manager.projectId,
      worktreePath: task,
      worktreeLabel: manager.worktreeLabel,
      title: `Agent ${inTask.filter((t) => t.role === "agent").length + 1}`,
      createdAt: now,
      updatedAt: now,
      model: manager.model,
      mode: "legacy",
      role: "agent",
      ...(await origin()),
      messages: [],
    };
    await store.saveThread(thread);
    return { state: await loadState(), threadId: thread.id };
  });

  handleState("thread:send", 3, async (_event, threadId: string, value: unknown, attached: unknown) => {
    const files = attachedFiles(attached);
    const text = messageText(value, files);
    let fileMode = false;
    await updateThread(threadId, (thread) => {
      const now = Date.now();
      // Numbered (the page numbers it as it shows it).
      thread.messages.push(userMessage(text, files, now, thread.messages));
      thread.updatedAt = now;
      fileMode = thread.mode === "legacy" && hasSpec(thread);
    });
    // A chat's message goes into its spec file too.
    if (fileMode && text.trim()) await specFiles?.append(threadId, text);
    // The user wrote in a task: its reviews have their rounds again.
    await userWrote(threadId).catch(() => {});
    track("message_sent", { mode: "chat", kind: "message", with_files: files.length > 0 });
    return loadState();
  });

  // What the user sends in spec mode: a new item, numbered, or an action on one or a reply to it, as typed; or in a chat while its
  // reply goes, numbered as a chat's are. The agent gets it as soon as it can: between the reply's steps, or in a reply of its own.
  handleState("spec:send", 3, async (_event, threadId: string, value: unknown, attached: unknown) => {
    const files = attachedFiles(attached);
    const typed = messageText(value, files);
    let sent: Message | null = null;
    let items: number[] = [];
    let mode: Thread["mode"];
    await updateThread(threadId, (thread) => {
      const now = Date.now();
      items = itemIds(thread.messages);
      mode = thread.mode;
      sent = userMessage(typed, files, now, thread.messages);
      thread.messages.push(sent);
      thread.updatedAt = now;
    });
    if (sent && mode === "legacy" && typed.trim()) await specFiles?.append(threadId, typed);
    if (sent) {
      specSent(threadId, sent);
      // A chat's, while its reply goes, is a message, whatever it says.
      const spec = (mode ?? (await defaultChatMode())) === "spec";
      track("message_sent", { mode: spec ? "spec" : "chat", kind: spec ? messageKind((sent as Message).text, items) : "message", with_files: files.length > 0 });
    }
    return loadState();
  });

  handleState("thread:rename", 2, async (_event, threadId: string, value: unknown) => {
    const title = typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    if (!title) throw new Error("Name is empty.");
    await updateThread(threadId, (thread) => {
      thread.title = title;
    });
    return loadState();
  });

  handleState("thread:archive", 2, async (_event, threadId: string, archived: unknown) => {
    await updateThread(threadId, (thread) => {
      if (archived) thread.archivedAt = Date.now();
      else delete thread.archivedAt;
    });
    if (archived) stopChat(threadId);
    return loadState();
  });

  // A chat's mode, its own from now on. Those that went by the app's (from before chats had their own) keep showing as they did,
  // now theirs; the app's, new chats start in, the page sets apart (setChatMode), once this is done.
  handleState("thread:mode", 2, async (_event, threadId: string, mode: unknown) => {
    if (mode !== "legacy" && mode !== "spec") throw new Error("Unknown mode.");
    const was = await defaultChatMode();
    // Its own first: the others can take a while, and if it's picked again meanwhile, this mustn't be saved over that.
    await updateThread(threadId, (thread) => {
      thread.mode = mode;
    });
    if (mode === "legacy") await useSpecFile(threadId);
    else specFiles?.stop(threadId);
    // The app's mode, which new chats start in, can become this one (the page makes Spec it): the chats with none of their
    // own (from before chats had their own) keep how they show, but for one given its own meanwhile.
    if (mode !== was) {
      for (const thread of await store.threads()) {
        if (thread.mode) continue;
        await updateThread(thread.id, (t) => {
          t.mode ??= was;
        });
      }
    }
    return loadState();
  });

  handleState("thread:model", 2, async (_event, threadId: string, model: unknown) => {
    if (!isModel(model)) throw new Error("Unknown model.");
    await updateThread(threadId, (thread) => {
      thread.model = model;
    });
    return loadState();
  });

  handleState("thread:delete", 1, async (_event, threadId: string) => {
    const thread = await requireThread(threadId);
    stopChat(thread.id);
    await store.deleteThread(thread.id);
    return loadState();
  });

  ipcMain.handle("shell:open", async (_event, url: unknown) => {
    if (typeof url === "string" && /^https?:\/\//i.test(url)) await shell.openExternal(url);
  });

  ipcMain.handle("status:get", async (_event, projectId: string) => {
    const project = (await store.projects()).find((p) => p.id === projectId);
    if (!project?.path) return {};
    return projectStatus(project.path, await shownWorktrees(project));
  });

  ipcMain.handle("agents:threads", async (_event, projectId: string) => {
    const project = (await store.projects()).find((p) => p.id === projectId);
    if (!project?.path) return [];
    return findAgentThreads((await shownWorktrees(project)).map((w) => w.path));
  });

  ipcMain.handle("agents:read", (_event, agent: unknown, id: unknown) => {
    if (typeof agent !== "string" || typeof id !== "string") throw new Error("No such chat.");
    return readAgentThread(agent as AgentKind, id);
  });

  /** The branch a worktree's work started from: its task's branch for a task's branch, else its repository's default one. */
  const baseBranchOf = async (worktreePath: string): Promise<string | null> => {
    for (const project of await store.projects()) {
      if (!project.path || project.removedAt) continue;
      const worktrees = await shownWorktrees(project);
      const worktree = worktrees.find((w) => w.path === worktreePath);
      if (!worktree) continue;
      const task = worktree.task ? worktrees.find((w) => w.path === worktree.task) : undefined;
      return task ? task.branch : defaultBranchOf(project.path);
    }
    return null;
  };
  ipcMain.handle("diff:get", async (_event, worktreePath: unknown, scope: unknown = "uncommitted") => {
    if (typeof worktreePath !== "string" || !path.isAbsolute(worktreePath)) throw new Error("No such folder.");
    if (typeof scope !== "string" || !(scope === "all" || scope === "uncommitted" || isCommit(scope))) throw new Error("No such changes.");
    return reviewDiff(worktreePath, scope, scope === "all" ? await baseBranchOf(worktreePath) : null);
  });
  ipcMain.handle("diff:commits", async (_event, worktreePath: unknown) => {
    if (typeof worktreePath !== "string" || !path.isAbsolute(worktreePath)) throw new Error("No such folder.");
    return branchCommits(worktreePath, await baseBranchOf(worktreePath));
  });

  ipcMain.handle("ci:list", (_event, worktreePath: unknown) => {
    if (typeof worktreePath !== "string" || !path.isAbsolute(worktreePath)) throw new Error("No such folder.");
    return ciConfigs(worktreePath);
  });

  ipcMain.handle("instructions:get", (_event, worktreePath: unknown) => {
    if (typeof worktreePath !== "string" || !path.isAbsolute(worktreePath)) throw new Error("No such folder.");
    return instructionsIn(worktreePath);
  });
  ipcMain.handle("tests:get", (_event, worktreePath: unknown) => {
    if (typeof worktreePath !== "string" || !path.isAbsolute(worktreePath)) throw new Error("No such folder.");
    return readTests(worktreePath);
  });

  // Files that replies mention: which are files, a file's text for its tab, and showing one in Finder.
  ipcMain.handle("files:find", (_event, worktreePath: unknown, paths: unknown) => {
    if (typeof worktreePath !== "string" || !path.isAbsolute(worktreePath) || !Array.isArray(paths)) return {};
    return findFiles(worktreePath, paths.filter((p): p is string => typeof p === "string" && p.length > 0 && p.length < 1024));
  });
  ipcMain.handle("files:read", (_event, file: unknown) => {
    if (typeof file !== "string" || !path.isAbsolute(file)) throw new Error("No such file.");
    return fileContents(file);
  });
  ipcMain.handle("files:reveal", (_event, file: unknown) => {
    if (typeof file === "string" && path.isAbsolute(file)) shell.showItemInFolder(file);
  });
  // The Files tab: a worktree's files, and saving one edited there.
  ipcMain.handle("files:list", (_event, worktreePath: unknown) => {
    if (typeof worktreePath !== "string" || !path.isAbsolute(worktreePath)) throw new Error("No such folder.");
    return listFiles(worktreePath);
  });
  ipcMain.handle("files:save", (_event, file: unknown, text: unknown) => {
    if (typeof file !== "string" || !path.isAbsolute(file) || typeof text !== "string") throw new Error("No such file.");
    return saveFile(file, text);
  });

  /** A project's folder, where its repository's pull requests are looked up by number. */
  const projectFolder = async (projectId: unknown) =>
    typeof projectId === "string" ? ((await store.projects()).find((p) => p.id === projectId && !p.removedAt)?.path ?? null) : null;

  ipcMain.handle("pr:list", async (_event, projectId: unknown) => {
    const folder = await projectFolder(projectId);
    return folder ? (await repoPullRequests(folder)).slice(0, 30) : [];
  });

  ipcMain.handle("pr:get", async (_event, ref: unknown, projectId: unknown) => {
    if (typeof ref !== "string") throw new Error("That isn’t a pull request.");
    return pullRequest(ref, await projectFolder(projectId));
  });

  const reviews = new PendingReviews(path.join(store.dir, "pending-reviews.json"));

  // The app's skills: built in, unless the user changed one in Settings.
  const skills = new Skills(path.join(store.dir, "skills"));
  ipcMain.handle("skills:list", () => skills.list());
  ipcMain.handle("skills:save", (_event, id: unknown, content: unknown) => {
    if (!isSkillId(id) || typeof content !== "string") throw new Error("No such skill.");
    return skills.save(id, content);
  });
  ipcMain.handle("skills:reset", (_event, id: unknown) => {
    if (!isSkillId(id)) throw new Error("No such skill.");
    return skills.reset(id);
  });
  ipcMain.handle("review:pending", (_event, url: unknown) => reviews.list(String(url)));
  ipcMain.handle("review:add", (_event, url: unknown, comment: unknown) => reviews.add(String(url), comment));
  ipcMain.handle("review:remove", (_event, url: unknown, id: unknown) => reviews.remove(String(url), String(id)));
  ipcMain.handle("review:submit", (_event, url: unknown) => reviews.submit(String(url)));

  handleState("layout:reorder", 3, async (_event, kind: SortableKind, parent: string | null, ids: unknown) => {
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) throw new Error("Invalid order.");
    await serialized(async () => {
      const layout = await store.layout();
      if (kind === "project") layout.projects = ids;
      else if (kind === "worktree" && parent) layout.worktrees[parent] = ids;
      else throw new Error("Invalid list.");
      await store.saveLayout(layout);
    });
    return loadState();
  });

  handleState("worktree:rename", 3, async (_event, projectId: unknown, worktreePath: unknown, value: unknown) => {
    const project = (await store.projects()).find((p) => p.id === projectId && !p.removedAt);
    const worktree = project?.path ? (await listWorktrees(project.path)).find((w) => w.path === worktreePath) : undefined;
    if (!worktree?.branch || worktree.isMain) throw new Error("That worktree has no branch to rename.");
    // A branch's name has no spaces: words are joined with "-", as a new worktree's are.
    const name = typeof value === "string" ? value.trim().replace(/\s+/g, "-") : "";
    if (!name || name.startsWith("-")) throw new Error("That isn’t a branch name.");
    if (name === worktree.branch) return loadState();
    await renameBranch(worktree.path, worktree.branch, name);
    // Its chats keep its name, for when it's gone.
    await serialized(async () => {
      for (const thread of await store.threads()) {
        if (thread.worktreePath === worktree.path) await store.saveThread({ ...thread, worktreeLabel: name });
      }
    });
    return loadState();
  });

  // Archiving a worktree moves its folder out of the way, into .archived beside it, and restoring it moves it back; a task's
  // branches go, and come back, with it. One whose folder isn't there to move (gone, or archived before archiving moved them)
  // is only marked. All of it at once, as one change to the state: what's asked for meanwhile waits for it.
  handleState("worktree:archive", 3, async (_event, projectId: unknown, worktreePath: unknown, archived: unknown) => {
    if (typeof worktreePath !== "string" || typeof archived !== "boolean") throw new Error("No such worktree.");
    await serialized(async () => {
      const project = (await store.projects()).find((p) => p.id === projectId);
      if (!project) throw new Error("No such worktree.");
      // The main worktree is the repository itself; another app's worktree is that app's to put away.
      if (project.path && path.resolve(worktreePath) === path.resolve(project.path)) throw new Error("The default working tree stays.");
      if (archived && !(await ownWorktrees())(worktreePath)) throw new Error("Only worktrees Dispatch made can be archived.");
      const repo = project.path;
      const layout = await store.layout();
      const branchesOf = (task: string) => Object.keys(layout.branches).filter((branch) => layout.branches[branch] === task);
      // Where each one's folder is, as git lists it: at its path, or in .archived beside it.
      const folders = repo ? (await worktreesOf(repo)).worktrees.map((w) => w.path) : [];
      const folderOf = (w: string) => [w, archiveFolder(w)].find((folder) => folders.includes(folder));
      const away = (w: string) => !!archivedFrom(folderOf(w) ?? "");
      // The worktree asked for is moved, or it's not archived (or restored) at all; its branches, as best they can be.
      const orBranch = (asked: boolean) => (err: unknown) => {
        if (asked) throw err;
      };
      let moving: string[];
      if (archived) {
        moving = [worktreePath, ...branchesOf(worktreePath)];
        // Nothing left going in them: their chats' replies and what those started, and their terminals.
        for (const t of await store.threads()) if (t.projectId === project.id && moving.includes(t.worktreePath ?? "")) stopChat(t.id);
        for (const w of moving) {
          closeTerminal(w);
          const folder = folderOf(w);
          // A branch that can't be moved is archived where it is.
          if (repo && folder && !archivedFrom(folder)) await moveWorktree(repo, folder, archiveFolder(folder)).catch(orBranch(w === worktreePath));
        }
      } else {
        // A branch shows under its task: with that archived, it's the task that comes back.
        const task = layout.branches[worktreePath];
        const back = task && (layout.archivedWorktrees.includes(task) || away(task)) ? task : worktreePath;
        moving = [back, ...branchesOf(back)];
        for (const w of moving) {
          const folder = folderOf(w);
          const home = folder && archivedFrom(folder);
          // A branch that can't be moved back stays archived.
          if (repo && home) await moveWorktree(repo, folder, home).catch(orBranch(w === back));
        }
      }
      const others = layout.archivedWorktrees.filter((p) => !moving.includes(p));
      layout.archivedWorktrees = archived ? [...others, worktreePath] : others;
      await store.saveLayout(layout);
    });
    return loadState();
  });

  handleState("layout:agentTab", 3, async (_event, agent: unknown, id: unknown, open: unknown) => {
    if (!isAgentKind(agent) || typeof id !== "string" || !/^[\w.:-]+$/.test(id) || typeof open !== "boolean") throw new Error("No such chat.");
    await serialized(async () => {
      const layout = await store.layout();
      layout.agentTabs[`${agent}:${id}`] = open;
      await store.saveLayout(layout);
    });
    return loadState();
  });
}

/** Electron's default menus, with Settings… (⌘,) where the platform keeps it, and Close Window on ⇧⌘W: ⌘W closes a chat's tab. */
function setMenu(): void {
  const settings: MenuItemConstructorOptions = {
    id: "settings",
    label: "Settings…",
    accelerator: "CmdOrCtrl+,",
    click: () => (BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0])?.webContents.send("settings:open"),
  };
  const separator = { type: "separator" } as const;
  const closeWindow: MenuItemConstructorOptions = { role: "close", accelerator: "CmdOrCtrl+Shift+W" };
  const template: MenuItemConstructorOptions[] =
    process.platform === "darwin"
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" },
              separator,
              settings,
              separator,
              { role: "services" },
              separator,
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              separator,
              { role: "quit" },
            ],
          },
          { label: "File", submenu: [closeWindow] },
          { role: "editMenu" },
          { role: "viewMenu" },
          { role: "windowMenu" },
        ]
      : [
          { label: "File", submenu: [settings, separator, { role: "quit" }] },
          { role: "editMenu" },
          { role: "viewMenu" },
          { label: "Window", submenu: [{ role: "minimize" }, closeWindow] },
        ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 760,
    minHeight: 480,
    title: "Dispatch",
    show: false,
    // A click while another app's in front acts at once, as it would in front (a double-click is one), rather than only
    // bringing the window to the front.
    acceptFirstMouse: true,
    backgroundColor: windowBackground(),
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 16 } }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "..", "preload", "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: !hidden,
    },
  });

  // Links in replies open in the user's browser; the app's window never navigates away. (The
  // browser panel's page is a separate web contents, which navigates freely.)
  const openOutside = (url: string) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  };
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event) => {
    event.preventDefault();
    openOutside(event.url);
  });
  // An agent's visual (a frame of the page) goes nowhere but its own page: its links open as the app's do (see widget.ts).
  win.webContents.on("will-frame-navigate", (event) => {
    if (!event.isMainFrame && !event.url.startsWith(`${WIDGET_SCHEME}:`)) event.preventDefault();
  });
  handleShortcuts(win, win.webContents, false);

  win.loadFile(path.join(__dirname, "..", "renderer", "index.html"));

  if (smokeTest) {
    win.webContents.once("did-finish-load", () => void runSmokeTest(win));
  } else if (!hidden) {
    // Once the page has drawn what it first shows, read first (see the renderer's main.tsx); should it not say so, a while
    // after it's ready.
    const show = () => !win.isDestroyed() && !win.isVisible() && win.show();
    win.webContents.ipc.once("window:drawn", show);
    win.once("ready-to-show", () => setTimeout(show, 6000));
  }
  return win;
}

/**
 * For the smoke test: what the app runs, on this system, works: the terminal's shell starts, a command runs (as the agent's
 * and tasks' are), and a worktree's made of a repository (with the copy-on-write tool, or git if there's no Python).
 */
async function smokeRuns(): Promise<void> {
  const scratch = mkdtempSync(path.join(tmpdir(), "dispatch-smoke-"));
  try {
    await smokeShell(scratch);
    const { exitCode, output } = await run("echo dispatch-smoke", scratch, 30_000, new AbortController().signal);
    if (exitCode !== 0 || !output.includes("dispatch-smoke")) throw new Error(`a command didn't run (${exitCode}): ${output.trim()}`);
    const repo = path.join(scratch, "repo");
    mkdirSync(repo);
    writeFileSync(path.join(repo, "README.md"), "# smoke\n");
    const identity = ["-c", "user.name=Dispatch", "-c", "user.email=smoke@example.com"];
    for (const args of [["init", "-q", "-b", "main"], ["add", "."], [...identity, "commit", "-q", "-m", "smoke"]]) await exec("git", args, { cwd: repo });
    const made = await createWorktree(repo, "smoke", { path: path.join(scratch, "worktrees"), custom: false });
    if (!existsSync(path.join(made.path, "README.md"))) throw new Error(`the new worktree (${made.path}) has no README.md`);
  } finally {
    try {
      rmSync(scratch, { recursive: true, force: true });
    } catch {
      // git's read-only object files, on Windows: left in the temp folder
    }
  }
}

async function runSmokeTest(win: BrowserWindow): Promise<void> {
  try {
    const rendered = await win.webContents.executeJavaScript(`new Promise((resolve) => {
      const start = Date.now();
      (function check() {
        if (document.querySelector(".sidebar, .welcome") && typeof window.api?.getState === "function") resolve(true);
        else if (Date.now() - start > 5000) resolve(false);
        else setTimeout(check, 50);
      })();
    })`);
    if (!rendered) throw new Error("neither the sidebar nor the Welcome screen rendered");
    await smokeRuns();
    const image = await win.webContents.capturePage();
    if (image.isEmpty()) throw new Error("captured an empty page");
    const out = path.join(tmpdir(), "dispatch-smoke.png");
    writeFileSync(out, image.toPNG());
    console.log(`smoke test passed; screenshot: ${out}`);
    app.exit(0);
  } catch (err) {
    console.error(`smoke test failed: ${err instanceof Error ? err.message : err}`);
    app.exit(1);
  }
}

// On Windows and Linux, opening the app again starts another: this one's window comes forward instead (the Mac does that
// itself). Not for the smoke test or the checks that drive the app, which run beside it on data of their own.
if (process.platform !== "darwin" && !hidden) {
  if (!app.requestSingleInstanceLock()) app.exit(0);
  app.on("second-instance", () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
}
// So Windows shows its notifications as the app's
if (process.platform === "win32") app.setAppUserModelId("com.void.dispatch");

app.whenReady().then(async () => {
  // Run from source, Electron's icon would show in the Dock: the app's own, the Void cube.
  if (!app.isPackaged) app.dock?.setIcon(path.join(__dirname, "..", "..", "build", "icon.png"));
  store = new Store(await dataDir());
  // First, so app_opened is the first event of the run, and the account's if one's signed in.
  await registerAnalytics(store.dir);
  await registerAccount(store.dir, await setUpBefore(store.dir));
  track("app_opened", { first_open: newInstall() && (await firstRun(store.dir)) });
  serveWidgets();
  await registerIpc();
  await registerAppearance(store.dir);
  // After the theme's applied: the first run's Welcome screen asks for the dark one until it's done.
  await registerSetup(store.dir);
  setMenu();
  createWindow();
  recurring.start();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
  void keepUpdated();
});

// Whatever the app's started ends with it (see children.ts): as it quits (its terminals' shells first, waited for, so
// node-pty's last calls come while it can take them; and the usage data still to send, sent); as it's told to (Ctrl-C, kill,
// its terminal's hangup), by quitting; and, killed outright or crashing, by the reaper.
let terminalsClosed: Promise<void> | null = null;
let quitNow = false;
app.on("before-quit", (event) => {
  if (quitNow) return;
  event.preventDefault();
  if (terminalsClosed) return;
  stopAllTasks();
  terminalsClosed = Promise.all([closeTerminals(), flushAnalytics()]).then(() => {}).finally(() => {
    quitNow = true;
    // On a later turn: with no shells to wait for, this comes within the quit being put off (Cmd-Q's, a signal's), whose
    // end would undo this one's, leaving the app running with its windows closed.
    setImmediate(() => app.quit());
  });
});
app.on("will-quit", stopChildren);
process.on("exit", stopChildren);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => app.quit());

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
