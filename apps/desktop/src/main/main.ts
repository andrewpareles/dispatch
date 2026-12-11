import { app, BrowserWindow, dialog, Menu, shell, type MenuItemConstructorOptions } from "electron";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FileUIPart } from "ai";
import { hasSpec, type AppState, type CreateThreadInput, type Project, type Thread, type Worktree } from "../shared/types";
import { findAgentThreads, readAgentThread } from "./chats";
import { exec, startReaper, stopChildren } from "./children";
import { defaultChatMode, interrupt, isModel, liveReply, nameTask, onReplyEnded, pickProject, pickSwarm, registerAiIpc, replyFailed, replyingThreads, replyStarts, replyTo, specSent } from "./ai";
import { registerReviews, replyEnded, userWrote } from "./reviewers";
import { cloudState, registerCloud, remoteTasks } from "./cloud";
import { registerAccount } from "./account";
import { flushAnalytics, messageKind, newInstall, registerAnalytics, track } from "./analytics";
import { appearance, windowBackground } from "./appearance";
import { handleShortcuts } from "./shortcuts";
import { browserHandlers } from "./browser";
import { editorHandlers } from "./editors";
import { ciConfigs } from "./ci";
import { archivedFrom, archiveFolder, createWorktree, deleteWorktree, hasCommit, listWorktrees, moveWorktree, projectRoot, renameBranch, worktreesOf } from "./git";
import { createProjectRepo, forgetPullRequests, gitHubAccount, pullRequest, repoName, repoPullRequests, signInToGitHub, signOutOfGitHub } from "./github";
import { fileContents, findFiles, listFiles, saveFile } from "./files";
import { appWindow, emit, serve, stateAnswer, type Handlers } from "./ipc";
import { branchName, userMessage } from "./messages";
import { changedLines, SpecFiles } from "./specFiles";
import { origin } from "./origin";
import { itemIds } from "../shared/spec";
import { arrange, serialized } from "./layout";
import { pendingRequests } from "./requests";
import { recurringFrom, RecurringTasks } from "./recurring";
import { RepoReviewers, swarmManagers } from "./repoReviewers";
import { pluginHandlers } from "./plugins";
import { Skills } from "./skills";
import { PendingReviews } from "./reviews";
import { branchCommits, isCommit, reviewDiff } from "./review";
import { defaultBranchOf, projectStatus } from "./status";
import { Store, type Layout, type StoredProject } from "./store";
import { suggestProjects } from "./suggestions";
import { onTasksChange, run, runningSubagents, stopAllTasks, stopTasksOf } from "./tasks";
import { firstRun, registerSetup, setUpBefore } from "./setup";
import { closeTerminal, closeTerminals, smokeShell, terminalHandlers } from "./terminal";
import { keepUpdated, updateHandlers } from "./updates";
import { registerWidgetScheme, serveWidgets } from "./widget";
import { WIDGET_SCHEME } from "../shared/widget";

// Before anything's started: what stops whatever the app starts if it's killed outright.
startReaper();
// --smoke-test: load hidden, check the UI rendered and things run, save a screenshot, quit. --hidden: for the checks.
const smokeTest = process.argv.includes("--smoke-test");
const hidden = smokeTest || process.argv.includes("--hidden");
registerWidgetScheme();

let store: Store;
let specFiles: SpecFiles;
let recurring: RecurringTasks;
let repoReviewers: RepoReviewers;

// The app's data, with Chromium's own storage in it; the checks give their own (DISPATCH_DATA_DIR).
const DATA_DIR = process.env.DISPATCH_DATA_DIR || path.join(app.getPath("appData"), "dispatch");
if (!process.env.DISPATCH_DATA_DIR) {
  // From when the app was Efficient Worktrees: moved here once, never over what's here.
  const was = path.join(app.getPath("appData"), "efficient-worktrees");
  if (!existsSync(DATA_DIR) && existsSync(was)) renameSync(was, DATA_DIR);
  const chromium = path.join(app.getPath("appData"), "Efficient Worktrees");
  if (!existsSync(path.join(DATA_DIR, "chromium")) && existsSync(chromium)) {
    mkdirSync(DATA_DIR, { recursive: true });
    renameSync(chromium, path.join(DATA_DIR, "chromium"));
  }
}
app.setPath("userData", path.join(DATA_DIR, "chromium"));

/**
 * A project's worktrees in the sidebar: git's (not the repo's own checkout, unless chats are in it), and any a chat still
 * points at after git forgot them. Archived: marked so (or its task is), or its folder moved into .archived beside where it
 * was (the path it goes back to), unless another's there now.
 */
async function projectWorktrees(project: StoredProject, threads: Thread[], layout: Layout) {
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
  const chats = threads.filter((t) => t.projectId === project.id);
  for (const t of chats) {
    if (t.worktreePath !== null && !worktrees.some((w) => w.path === t.worktreePath)) worktrees.push({ path: t.worktreePath, label: t.worktreeLabel, branch: null, isMain: false });
  }
  const marked = new Set(layout.archivedWorktrees);
  for (const [branch, task] of Object.entries(layout.branches)) if (marked.has(task)) marked.add(branch);
  return {
    git,
    worktrees: worktrees.filter((w) => !w.isMain || chats.some((t) => t.worktreePath === w.path)),
    archived: (w: Worktree) => away.has(w.path) || (marked.has(w.path) && !taken.has(w.path)),
  };
}

/** Marks each branch a task started as that task's, while the task's among them. */
function markBranches(worktrees: Worktree[], layout: Layout): Worktree[] {
  for (const w of worktrees) {
    const task = layout.branches[w.path];
    if (task && worktrees.some((t) => t.path === task)) w.task = task;
  }
  return worktrees;
}

async function shownWorktrees(project: StoredProject): Promise<Worktree[]> {
  const [threads, layout] = await Promise.all([store.threads(), store.layout()]);
  const { worktrees, archived } = await projectWorktrees(project, threads, layout);
  return markBranches(worktrees.filter((w) => !archived(w)), layout);
}

/** Dispatch's own worktrees: in a folder it makes worktrees in (`Worktree.own`). */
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

/** Projects and worktrees in the order the user dragged them into, anything new placed and that order saved; chats oldest first. */
function loadState(): Promise<AppState> {
  return serialized(async () => {
    const [allProjects, allThreads, layout] = await Promise.all([store.projects(), store.threads(), store.layout()]);
    // Removed projects stay on file, chats and all, in case they're added again.
    const stored = allProjects.filter((p) => !p.removedAt);
    const shown = new Set(stored.map((p) => p.id));
    const threads = allThreads.filter((t) => t.projectId === null || shown.has(t.projectId));
    const before = JSON.stringify([layout.projects, layout.worktrees]);
    // New projects go under the others, in the order they were added.
    const ordered = arrange(stored, (p) => p.id, layout.projects, true);
    layout.projects = ordered.order;
    const own = await ownWorktrees();
    const projects = await Promise.all(
      ordered.items.map(async (project): Promise<Project> => {
        const [{ git, worktrees, archived }, defaultBranch] = await Promise.all([projectWorktrees(project, threads, layout), project.path ? defaultBranchOf(project.path) : null]);
        markBranches(worktrees, layout);
        for (const w of worktrees) if (!w.isMain && own(w.path)) w.own = true;
        worktrees.sort((a, b) => a.label.localeCompare(b.label));
        const arranged = arrange(worktrees, (w) => w.path, layout.worktrees[project.id]);
        layout.worktrees[project.id] = arranged.order;
        // Archived ones keep their place in the order, for when they're back.
        return { ...project, path: project.path ?? null, git, defaultBranch, worktrees: arranged.items.filter((w) => !archived(w)), archived: arranged.items.filter(archived) };
      }),
    );
    if (JSON.stringify([layout.projects, layout.worktrees]) !== before) await store.saveLayout(layout);
    return stateAnswer({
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
    });
  });
}

/** What's done, then the state. */
async function stated(done: Promise<unknown>): Promise<AppState> {
  await done;
  return loadState();
}

async function projectOf(id: string | null): Promise<StoredProject | undefined> {
  return (await store.projects()).find((p) => p.id === id && !p.removedAt);
}

/** A project to make a chat in (null: none), its folder still there. */
async function liveProject(id: string | null): Promise<StoredProject | null> {
  const project = id === null ? null : await projectOf(id);
  if (project === undefined) throw new Error("Project not found.");
  if (project?.path && !existsSync(project.path)) throw new Error(`${project.path} isn’t there any more.`);
  return project;
}

/** A new chat (in a project with a folder, a task in a new worktree), saved; a spec's first reply asked for. Its id. */
async function createThread(input: CreateThreadInput): Promise<string> {
  const files = attachedFiles(input.files);
  const text = messageText(input.text, files);
  // With a file, the message can be just that, and the chat is named after it.
  const name = text || path.parse(files[0]?.filename ?? "").name;
  const project = await liveProject(input.projectId);
  // A backlog task: its worktree's made, and its agent starts, when it's started (startThread).
  const unassigned = input.start === false && input.worktreePath === null;
  let worktree: Worktree | null = null;
  if (project?.path && input.worktreePath === null && !unassigned) worktree = await newWorktree(project.path, input.worktreeName?.trim() || input.title?.trim() || name);
  else if (input.worktreePath !== null) {
    worktree = (project?.path ? (await worktreesOf(project.path)).worktrees : []).find((w) => w.path === input.worktreePath) ?? null;
    if (!worktree) throw new Error("Worktree not found.");
  }
  const now = Date.now();
  const thread: Thread = {
    id: randomUUID(),
    projectId: project?.id ?? null,
    worktreePath: worktree?.path ?? null,
    worktreeLabel: worktree?.label ?? "",
    title: (input.title?.trim() || (name.split("\n")[0] ?? "").trim()).slice(0, 80),
    createdAt: now,
    updatedAt: now,
    ...(isModel(input.model) ? { model: input.model } : {}),
    mode: input.spec ? "spec" : "legacy",
    ...(unassigned ? { unassigned: true as const } : {}),
    // Shared with the team, or not: a project's task's (one in no project never is).
    ...(project && input.visibility ? { visibility: input.visibility } : {}),
    ...(input.priority ? { priority: input.priority } : {}),
    ...(await origin()),
    messages: [userMessage(text, files, now, [])],
  };
  await store.saveThread(thread);
  // A new task with no name given: its first line's till the model names it, unless it's renamed meanwhile.
  if (input.worktreePath === null && !input.title?.trim() && text) void nameByModel(thread.id, thread.title, text);
  if (worktree && input.worktreePath === null) await repoReviewers.forNewSwarm(thread);
  if (thread.mode === "legacy") await followSpecFile(thread.id);
  track("chat_created", { mode: input.spec ? "spec" : "chat", new_worktree: input.worktreePath === null && !!worktree && !worktree.isMain, with_files: files.length > 0 });
  // A chat's first reply is asked for by the window that made it.
  if (input.spec && !unassigned) replyTo(thread.id);
  return thread.id;
}

/** A task named by the model (ai.ts nameTask) in place of `was`, its first line: unless it's been renamed since. */
async function nameByModel(threadId: string, was: string, text: string): Promise<void> {
  const name = await nameTask(text);
  if (!name || name === was) return;
  const renamed = await updateThread(threadId, (thread) => {
    if (thread.title !== was) return false;
    thread.title = name;
    return true;
  }).catch(() => false);
  if (renamed) stateChanged();
}

/** Of the project's swarms going on (each its manager), the one a backlog task belongs to (ai.ts pickSwarm); none if none fits. */
async function swarmFor(thread: Thread): Promise<Thread | null> {
  const managers = await swarmManagers(store, thread.projectId);
  const said = [thread.title, ...thread.messages.filter((m) => m.role === "user").map((m) => m.text.replace(/^\[text \d+\] /, ""))].join("\n");
  const id = await pickSwarm(said, await Promise.all(managers.map(async (m) => ({ id: m.id, about: `${m.title}. ${await specFiles.read(m.id)}` }))));
  return managers.find((m) => m.id === id) ?? null;
}

function messageText(value: string, files: FileUIPart[]): string {
  const text = value.trim();
  if (!text && files.length === 0) throw new Error("Message is empty.");
  return text;
}

/** Files sent with a message: data URLs only. */
function attachedFiles(files: FileUIPart[] = []): FileUIPart[] {
  if (files.some((file) => !file.url.startsWith("data:"))) throw new Error("Couldn’t attach that file.");
  return files.map(({ mediaType, filename, url }) => ({ type: "file", mediaType, url, ...(filename === undefined ? {} : { filename }) }));
}

/** A name: one line, not empty. */
function oneLine(value: string): string {
  const name = value.replace(/\s+/g, " ").trim().slice(0, 200);
  if (!name) throw new Error("Name is empty.");
  return name;
}

async function updateProject(id: string, change: (project: StoredProject) => void): Promise<AppState> {
  await serialized(async () => {
    const projects = await store.projects();
    const project = projects.find((p) => p.id === id && !p.removedAt);
    if (!project) throw new Error("Project not found.");
    change(project);
    await store.saveProjects(projects);
  });
  return loadState();
}

/** A new worktree in `repo`, its branch named after `name`; with no commit to branch from (a plain folder), the folder itself. */
async function newWorktree(repo: string, name: string): Promise<Worktree> {
  const worktree = (await hasCommit(repo)) ? await createWorktree(repo, branchName(name), await store.worktreesFolder()) : (await worktreesOf(repo)).worktrees.find((w) => w.isMain);
  if (!worktree) throw new Error("Worktree not found.");
  return worktree;
}

async function requireThread(id: string): Promise<Thread> {
  const thread = await store.thread(id);
  if (!thread) throw new Error("Chat not found.");
  return thread;
}

/** Changes a saved chat, serialized with every other write to it (replies too), so none is lost: what `change` returns. */
function updateThread<T>(id: string, change: (thread: Thread) => T): Promise<T> {
  return serialized(async () => {
    const thread = await requireThread(id);
    const result = change(thread);
    await store.saveThread(thread);
    return result;
  });
}

const changeThread = (id: string, change: (thread: Thread) => void) => stated(updateThread(id, change));

function changeLayout(change: (layout: Layout) => void): Promise<AppState> {
  return stated(
    serialized(async () => {
      const layout = await store.layout();
      change(layout);
      await store.saveLayout(layout);
    }),
  );
}

/** A chat deleted or archived: its reply and what it had working in the background, stopped. */
function stopChat(threadId: string): void {
  interrupt(threadId);
  stopTasksOf(threadId);
  specFiles.stop(threadId);
}

/** Says `text` in the chat as the user (a spec's change, a review's round), and has it replied to. */
async function say(threadId: string, text: string): Promise<void> {
  const sent = await updateThread(threadId, (thread) => {
    const now = Date.now();
    const message = userMessage(text, [], now, thread.messages);
    thread.messages.push(message);
    thread.updatedAt = now;
    return message;
  }).catch(() => null);
  if (!sent) return;
  stateChanged();
  specSent(threadId, sent);
}

/** A chat in chat mode with a spec (a task's own, a reviewer's; not an agent's): its spec file made if need be, and followed. */
async function followSpecFile(threadId: string): Promise<void> {
  const thread = await store.thread(threadId);
  if (thread && hasSpec(thread)) await specFiles.ensure(thread);
}

function stateChanged(): void {
  // A reply that just ended may have opened or merged a pull request.
  forgetPullRequests();
  emit("state:changed");
}

/** `dir`, or a folder the user picks; null if they cancel. */
async function folderFor(dir?: string): Promise<string | null> {
  if (dir) return dir;
  const win = appWindow();
  const options = { properties: ["openDirectory" as const] };
  const choice = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  return choice.canceled ? null : (choice.filePaths[0] ?? null);
}

/** Where new worktrees or projects go: a folder the user picks, or (null) the default one again. */
async function chooseFolder<F>(dir: string | null | undefined, current: () => Promise<F>, save: (folder: string | null) => Promise<F>): Promise<F> {
  if (dir === null) return save(null);
  const folder = await folderFor(dir);
  if (!folder) return current();
  if (!path.isAbsolute(folder)) throw new Error("That isn’t a folder.");
  return save(folder);
}

/** A worktree that can be deleted (not the main one), with its chats; an archived one as git lists it, in .archived. */
async function deletable(projectId: string, worktreePath: string) {
  const project = (await store.projects()).find((p) => p.id === projectId);
  if (!project) throw new Error("Project not found.");
  const listed = project.path ? (await worktreesOf(project.path)).worktrees : [];
  const worktree = listed.find((w) => w.path === worktreePath) ?? listed.find((w) => w.path === archiveFolder(worktreePath));
  if (worktree?.isMain) throw new Error("The main worktree can't be deleted.");
  const chats = (await store.threads()).filter((t) => t.projectId === project.id && t.worktreePath === worktreePath);
  const label = worktree?.label ?? chats[0]?.worktreeLabel;
  if (label === undefined) throw new Error("Worktree not found.");
  return { project, worktree, chats, label };
}

/** The branch a worktree's work started from: its task's, for a task's branch; else its repository's default one. */
async function baseBranchOf(worktreePath: string): Promise<string | null> {
  for (const project of await store.projects()) {
    if (!project.path || project.removedAt) continue;
    const worktrees = await shownWorktrees(project);
    const worktree = worktrees.find((w) => w.path === worktreePath);
    if (!worktree) continue;
    const task = worktree.task ? worktrees.find((w) => w.path === worktree.task) : undefined;
    return task ? task.branch : defaultBranchOf(project.path);
  }
  return null;
}

/** Moves the worktree (and a task's branches) into .archived beside it, or back, as one change to the layout. */
async function archive(projectId: string, worktreePath: string, archived: boolean): Promise<void> {
  const project = (await store.projects()).find((p) => p.id === projectId);
  if (!project) throw new Error("No such worktree.");
  const repo = project.path;
  // The main worktree is the repository itself; another app's worktree is that app's to put away.
  if (repo && path.resolve(worktreePath) === path.resolve(repo)) throw new Error("The default working tree stays.");
  if (archived && !(await ownWorktrees())(worktreePath)) throw new Error("Only worktrees Dispatch made can be archived.");
  const layout = await store.layout();
  const branchesOf = (task: string) => Object.keys(layout.branches).filter((branch) => layout.branches[branch] === task);
  const folders = repo ? (await worktreesOf(repo)).worktrees.map((w) => w.path) : [];
  const folderOf = (w: string) => [w, archiveFolder(w)].find((folder) => folders.includes(folder));
  // The one asked for must move, or nothing's archived; its branches as best they can (one that can't stays where it is).
  const move = async (w: string, to: (folder: string) => string | null, asked: boolean) => {
    const folder = folderOf(w);
    const dest = folder && to(folder);
    if (!repo || !folder || !dest) return;
    try {
      await moveWorktree(repo, folder, dest);
    } catch (err) {
      if (asked) throw err;
    }
  };
  let moving: string[];
  if (archived) {
    moving = [worktreePath, ...branchesOf(worktreePath)];
    for (const t of await store.threads()) if (t.projectId === project.id && moving.includes(t.worktreePath ?? "")) stopChat(t.id);
    for (const w of moving) {
      closeTerminal(w);
      await move(w, (folder) => (archivedFrom(folder) ? null : archiveFolder(folder)), w === worktreePath);
    }
  } else {
    // A branch shows under its task: with that archived, it's the task that comes back.
    const task = layout.branches[worktreePath];
    const back = task && (layout.archivedWorktrees.includes(task) || !!archivedFrom(folderOf(task) ?? "")) ? task : worktreePath;
    moving = [back, ...branchesOf(back)];
    for (const w of moving) await move(w, archivedFrom, w === back);
  }
  const others = layout.archivedWorktrees.filter((p) => !moving.includes(p));
  layout.archivedWorktrees = archived ? [...others, worktreePath] : others;
  await store.saveLayout(layout);
}

/** Deletes the worktree; its chats go with the folder, and a task's branches become tasks of their own (archived, if it was). */
async function deleteTask(projectId: string, where: string): Promise<boolean> {
  const { project, worktree, chats } = await deletable(projectId, where);
  closeTerminal(where);
  const failure = worktree && project.path ? await deleteWorktree(project.path, worktree).then(() => null, (err: unknown) => (err instanceof Error ? err : new Error("Couldn’t delete the worktree."))) : null;
  const remaining = project.path ? await listWorktrees(project.path).catch(() => null) : [];
  const deleted = remaining !== null && !remaining.some((w) => w.path === (worktree?.path ?? where));
  if (deleted) {
    for (const t of chats) stopChat(t.id);
    await Promise.all(chats.map((t) => store.deleteThread(t.id)));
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
  // Thrown once the chats are settled, for the app to show.
  if (failure) throw failure;
  return deleted;
}

let signingIn: AbortController | null = null;

/** Every call the page makes, by name (shared/types.ts Api). */
async function handlers(analytics: Awaited<ReturnType<typeof registerAnalytics>>): Promise<Handlers> {
  repoReviewers = new RepoReviewers(store, updateThread);
  recurring = new RecurringTasks(path.join(store.dir, "recurring.json"), async (r) => {
    const spec = (await defaultChatMode()) === "spec";
    const threadId = await createThread({ projectId: r.projectId, worktreePath: null, text: r.text, title: r.title, visibility: r.visibility, spec, ...(r.priority ? { priority: r.priority } : {}) });
    if (!spec) replyTo(threadId);
    stateChanged();
  });
  const ai = await registerAiIpc(store, stateChanged);
  specFiles = new SpecFiles(store.dir, (threadId, change) => {
    const lines = changedLines(change.before, change.after);
    // A reviewer's spec is its instructions: its next review has them, nothing's said meanwhile.
    if (lines) void store.thread(threadId).then((thread) => (thread?.role === "reviewer" ? undefined : say(threadId, `I changed the spec:\n\n${lines}`)));
  });
  registerReviews({ store, updateThread, say, replying: replyingThreads, failed: replyFailed });
  onReplyEnded((threadId) => void replyEnded(threadId).then(stateChanged, (err: unknown) => console.error("A review failed:", err)));
  for (const thread of await store.threads()) if (thread.mode === "legacy" && !thread.archivedAt) specFiles.followIfMade(thread.id);
  onTasksChange(stateChanged);
  const cloud = registerCloud({
    store,
    dir: store.dir,
    changed: () => emit("state:changed"),
    replying: replyingThreads,
    requests: pendingRequests,
    subagents: runningSubagents,
    status: async (projectId) => {
      const project = await projectOf(projectId);
      return project?.path ? projectStatus(project.path, await shownWorktrees(project)) : {};
    },
    liveReply,
    updateThread,
  });
  const reviews = new PendingReviews(path.join(store.dir, "pending-reviews.json"));
  const skills = new Skills(path.join(store.dir, "skills"));

  return {
    ...ai,
    ...cloud,
    ...pluginHandlers(store.dir),
    ...terminalHandlers,
    ...(await browserHandlers(store.dir)),
    ...editorHandlers,
    ...updateHandlers,
    ...analytics,
    ...(await appearance(store.dir)),
    // After the theme's applied: the first run's Welcome screen asks for the dark one until it's done.
    ...(await registerSetup(store.dir)),

    getState: loadState,
    suggestProjects: async () => suggestProjects((await store.projects()).flatMap((p) => (p.path && !p.removedAt ? [p.path] : []))),
    addProject: async (dir) => {
      const folder = await folderFor(dir);
      if (!folder) return { state: await loadState(), projectId: null };
      const root = await projectRoot(folder);
      const projects = await store.projects();
      let project = projects.find((p) => p.path === root);
      if (!project || project.removedAt) {
        if (project) delete project.removedAt;
        else projects.push((project = { id: randomUUID(), name: path.basename(root), path: root }));
        await store.saveProjects(projects);
        track("project_added", { how: "existing_folder" });
      }
      return { state: await loadState(), projectId: project.id };
    },
    // A folder of its name where new projects go, with a first commit; unless it's local, a private repository on GitHub.
    createProject: async (value, how) => {
      const name = oneLine(value);
      const folder = path.join((await store.projectsFolder()).path, repoName(name));
      const { pushError } = await createProjectRepo(name, folder, how !== "local");
      const project: StoredProject = { id: randomUUID(), name, path: folder };
      await serialized(async () => store.saveProjects([...(await store.projects()), project]));
      track("project_added", { how: "new_project" });
      const state = await loadState();
      return pushError === null ? { state, projectId: project.id } : { state, projectId: project.id, error: `It’s made, and on GitHub, but pushing its first commit there didn’t work: ${pushError}` };
    },
    renameProject: (projectId, value) => {
      const name = oneLine(value);
      return updateProject(projectId, (project) => void (project.name = name));
    },
    setProjectFolder: async (projectId, dir) => {
      if (dir === null) return { state: await updateProject(projectId, (project) => delete project.path) };
      const folder = await folderFor(dir);
      if (!folder) return { state: await loadState() };
      const root = await projectRoot(folder);
      const other = (await store.projects()).find((p) => p.path === root && p.id !== projectId && !p.removedAt);
      if (other) return { state: await loadState(), error: `That folder is already ${other.name}’s.` };
      return { state: await updateProject(projectId, (project) => void (project.path = root)) };
    },
    removeProject: async (projectId) => {
      const projects = await store.projects();
      const project = projects.find((p) => p.id === projectId);
      if (!project) throw new Error("Project not found.");
      project.removedAt = Date.now();
      return stated(store.saveProjects(projects));
    },
    getProjectsFolder: () => store.projectsFolder(),
    setProjectsFolder: (dir) => chooseFolder(dir, () => store.projectsFolder(), (folder) => store.saveProjectsFolder(folder)),
    getWorktreesFolder: () => store.worktreesFolder(),
    setWorktreesFolder: (dir) => chooseFolder(dir, () => store.worktreesFolder(), (folder) => store.saveWorktreesFolder(folder)),

    gitHubAccount,
    signInToGitHub: async () => {
      signingIn?.abort();
      const controller = (signingIn = new AbortController());
      try {
        await signInToGitHub((code, url) => emit("github:code", code, url), controller.signal);
      } finally {
        if (signingIn === controller) signingIn = null;
      }
      return gitHubAccount();
    },
    cancelGitHubSignIn: () => signingIn?.abort(),
    signOutOfGitHub: async () => {
      await signOutOfGitHub();
      return gitHubAccount();
    },

    worktreeDeletion: async (projectId, worktreePath) => {
      const { worktree, chats, label } = await deletable(projectId, worktreePath);
      const has = [...(worktree?.branch ? [`the ${worktree.branch} branch`] : []), ...(chats.length ? [`its ${chats.length} ${chats.length === 1 ? "chat" : "chats"}`] : [])];
      return { label, detail: has.length ? `This worktree has ${has.join(", and ")}. Are you sure you want to delete them? This is irreversible.` : "Are you sure you want to delete this worktree? This is irreversible." };
    },
    deleteWorktree: async (projectId, where) => {
      const deleted = await deleteTask(projectId, where);
      return { state: await loadState(), deleted };
    },
    archiveWorktree: (projectId, worktreePath, archived) => stated(serialized(() => archive(projectId, worktreePath, archived))),
    renameWorktree: async (projectId, worktreePath, value) => {
      const project = await projectOf(projectId);
      const worktree = project?.path ? (await listWorktrees(project.path)).find((w) => w.path === worktreePath) : undefined;
      if (!worktree?.branch || worktree.isMain) throw new Error("That worktree has no branch to rename.");
      // As a new worktree's branch is named: words joined with "-".
      const name = value.trim().replace(/\s+/g, "-");
      if (!name || name.startsWith("-")) throw new Error("That isn’t a branch name.");
      if (name === worktree.branch) return loadState();
      await renameBranch(worktree.path, worktree.branch, name);
      // Its chats keep its name, for when it's gone.
      return stated(
        serialized(async () => {
          for (const thread of await store.threads()) if (thread.worktreePath === worktree.path) await store.saveThread({ ...thread, worktreeLabel: name });
        }),
      );
    },

    createThread: async (input) => {
      const threadId = await createThread(input);
      return { state: await loadState(), threadId };
    },
    // A backlog task, started (Start, or a message sent to it): a subtask in the swarm it belongs to, else in its own worktree.
    // The project a task typed on every project's board is for: the model's pick, by each one's name and tasks; null, none.
    pickProject: async (text) => {
      const [projects, threads] = await Promise.all([store.projects(), store.threads()]);
      const about = (projectId: string) => threads.filter((t) => t.projectId === projectId && !t.role).slice(-20).map((t) => t.title);
      return pickProject(text, projects.filter((p) => !p.removedAt).map((p) => ({ id: p.id, about: [p.name, ...about(p.id)].join(". ") })));
    },
    startThread: async (threadId) => {
      const thread = await requireThread(threadId);
      if (!thread.unassigned) return loadState();
      const project = await liveProject(thread.projectId);
      const swarm = project?.path ? await swarmFor(thread) : null;
      const worktree = !swarm && project?.path ? await newWorktree(project.path, thread.title) : null;
      await updateThread(threadId, (t) => {
        if (swarm) Object.assign(t, { worktreePath: swarm.worktreePath, worktreeLabel: swarm.worktreeLabel, role: "subtask", mode: "legacy" });
        else Object.assign(t, { worktreePath: worktree?.path ?? null, worktreeLabel: worktree?.label ?? "" });
        t.updatedAt = Date.now();
        delete t.unassigned;
      });
      if (worktree) await repoReviewers.forNewSwarm(await requireThread(threadId));
      replyTo(threadId);
      return loadState();
    },
    // A task's +: a plain chat in its worktree with its manager's model, there at once.
    createAgent: async (task) => {
      const inTask = (await store.threads()).filter((t) => t.worktreePath === task && !t.archivedAt);
      const manager = inTask.find((t) => !t.role);
      if (!manager) throw new Error("Task not found.");
      const now = Date.now();
      const thread: Thread = {
        id: randomUUID(),
        projectId: manager.projectId,
        worktreePath: task,
        worktreeLabel: manager.worktreeLabel,
        title: `Agent ${inTask.filter((t) => t.role === "agent").length + 1}`,
        createdAt: now,
        updatedAt: now,
        ...(manager.model === undefined ? {} : { model: manager.model }),
        mode: "legacy",
        role: "agent",
        ...(await origin()),
        messages: [],
      };
      await store.saveThread(thread);
      return { state: await loadState(), threadId: thread.id };
    },
    sendMessage: async (threadId, value, attached) => {
      const files = attachedFiles(attached);
      const text = messageText(value, files);
      const fileMode = await updateThread(threadId, (thread) => {
        thread.updatedAt = Date.now();
        thread.messages.push(userMessage(text, files, thread.updatedAt, thread.messages));
        return thread.mode === "legacy" && hasSpec(thread);
      });
      // A chat's message goes into its spec file too.
      if (fileMode && text) await specFiles.append(threadId, text);
      // The user wrote in a task: its reviews have their rounds again.
      await userWrote(threadId).catch(() => {});
      track("message_sent", { mode: "chat", kind: "message", with_files: files.length > 0 });
      return loadState();
    },
    // Spec mode: an item, or an action on one or a reply to it, as typed; or a chat's message while its reply goes. The agent
    // gets it between the reply's steps, or in a reply of its own.
    sendSpec: async (threadId, value, attached) => {
      const files = attachedFiles(attached);
      const typed = messageText(value, files);
      const { message, items, mode } = await updateThread(threadId, (thread) => {
        thread.updatedAt = Date.now();
        const sent = { message: userMessage(typed, files, thread.updatedAt, thread.messages), items: itemIds(thread.messages), mode: thread.mode };
        thread.messages.push(sent.message);
        return sent;
      });
      if (mode === "legacy" && typed) await specFiles.append(threadId, typed);
      specSent(threadId, message);
      const spec = (mode ?? (await defaultChatMode())) === "spec";
      track("message_sent", { mode: spec ? "spec" : "chat", kind: spec ? messageKind(message.text, items) : "message", with_files: files.length > 0 });
      return loadState();
    },
    setPriority: (threadId, priority) => changeThread(threadId, (thread) => (priority ? void (thread.priority = priority) : delete thread.priority)),
    setThreadVisibility: (threadId, visibility) => changeThread(threadId, (thread) => void (thread.visibility = visibility)),
    renameThread: (threadId, value) => {
      const title = oneLine(value);
      return changeThread(threadId, (thread) => void (thread.title = title));
    },
    setThreadModel: (threadId, model) => {
      if (!isModel(model)) throw new Error("Unknown model.");
      return changeThread(threadId, (thread) => void (thread.model = model));
    },
    archiveThread: async (threadId, archived) => {
      await updateThread(threadId, (thread) => (archived ? void (thread.archivedAt = Date.now()) : delete thread.archivedAt));
      if (archived) stopChat(threadId);
      return loadState();
    },
    // The chat's own mode from now on. Those that went by the app's (from before chats had their own) keep showing as they did.
    setThreadMode: async (threadId, mode) => {
      const was = await defaultChatMode();
      // Its own first: if it's picked again meanwhile, this mustn't be saved over that.
      await updateThread(threadId, (thread) => void (thread.mode = mode));
      if (mode === "legacy") await followSpecFile(threadId);
      else specFiles.stop(threadId);
      if (mode !== was) for (const thread of await store.threads()) if (!thread.mode) await updateThread(thread.id, (t) => void (t.mode ??= was));
      return loadState();
    },
    deleteThread: async (threadId) => {
      stopChat((await requireThread(threadId)).id);
      return stated(store.deleteThread(threadId));
    },
    addRecurring: (input) => stated(recurring.add(recurringFrom(input))),
    deleteRecurring: (id) => stated(recurring.remove(id)),

    // An agent made a reviewer (it works from its instructions, its chat's spec file), or an agent again.
    setReviewer: async (threadId, on) => {
      await updateThread(threadId, (thread) => {
        if (on) Object.assign(thread, { role: "reviewer", mode: "legacy" });
        else {
          thread.role = "agent";
          delete thread.review;
          delete thread.cloudBot;
          delete thread.repoReviewer;
        }
      });
      if (on) await followSpecFile(threadId);
      return loadState();
    },
    // A swarm's reviewer saved to its project's repo (one of every swarm's there), or moved between here and every pull request.
    saveReviewer: async (threadId, runs) => {
      const thread = await requireThread(threadId);
      if (thread.role !== "reviewer" || !thread.projectId) throw new Error("Only a reviewer can be saved to its repo.");
      const saved = thread.repoReviewer && (await repoReviewers.list()).find((r) => r.id === thread.repoReviewer);
      if (saved) return stated(repoReviewers.setRuns(saved.id, runs));
      const instructions = (await specFiles.read(thread.id)).trim();
      if (!instructions) throw new Error("Say what it checks first: its instructions are empty.");
      return stated(repoReviewers.add({ projectId: thread.projectId, name: (instructions.split("\n")[0] ?? "").slice(0, 60), instructions, runs }, thread));
    },
    addRepoReviewer: ({ projectId, name, instructions, runs }) => {
      const words = instructions.trim();
      if (!words) throw new Error("A reviewer needs a project and what it checks.");
      return stated(repoReviewers.add({ projectId, name: name.trim() || (words.split("\n")[0] ?? "").slice(0, 60), instructions: words, runs }));
    },
    deleteRepoReviewer: (id) => stated(repoReviewers.remove(id)),
    specFile: async (threadId) => {
      const thread = await requireThread(threadId);
      return { path: await specFiles.ensure(thread), text: await specFiles.read(thread.id) };
    },
    saveSpecFile: async (threadId, text) => {
      const thread = await requireThread(threadId);
      if (thread.mode !== "legacy") throw new Error("Only a chat in chat mode has a spec file.");
      await specFiles.ensure(thread);
      await specFiles.write(thread.id, text);
    },

    openExternal: async (url) => {
      if (/^https?:\/\//i.test(url)) await shell.openExternal(url);
    },
    getStatus: async (projectId) => {
      const project = (await store.projects()).find((p) => p.id === projectId);
      return project?.path ? projectStatus(project.path, await shownWorktrees(project)) : {};
    },
    getAgentThreads: async (projectId) => {
      const project = (await store.projects()).find((p) => p.id === projectId);
      return project?.path ? findAgentThreads((await shownWorktrees(project)).map((w) => w.path)) : [];
    },
    readAgentThread,
    getDiff: async (worktreePath, scope = "uncommitted") => {
      if (!(scope === "all" || scope === "uncommitted" || isCommit(scope))) throw new Error("No such changes.");
      return reviewDiff(worktreePath, scope, scope === "all" ? await baseBranchOf(worktreePath) : null);
    },
    branchCommits: async (worktreePath) => branchCommits(worktreePath, await baseBranchOf(worktreePath)),
    ciConfigs,
    findFiles: (worktreePath, paths) => findFiles(worktreePath, paths.filter((p) => p.length > 0 && p.length < 1024)),
    fileContents,
    listFiles,
    saveFile,
    listPullRequests: async (projectId) => {
      const folder = (await projectOf(projectId))?.path;
      return folder ? (await repoPullRequests(folder)).slice(0, 30) : [];
    },
    getPullRequest: async (ref, projectId) => pullRequest(ref, (await projectOf(projectId))?.path ?? null),
    skills: () => skills.list(),
    saveSkill: (id, content) => skills.save(id, content),
    resetSkill: (id) => skills.reset(id),
    pendingComments: (url) => reviews.list(url),
    addPendingComment: (url, comment) => reviews.add(url, comment),
    removePendingComment: (url, id) => reviews.remove(url, id),
    submitReview: (url) => reviews.submit(url),
    reorder: (kind, parent, ids) =>
      changeLayout((layout) => {
        if (kind === "project") layout.projects = ids;
        else if (parent) layout.worktrees[parent] = ids;
        else throw new Error("Invalid list.");
      }),
    setAgentTab: (agent, id, open) => {
      if (!/^[\w.:-]+$/.test(id)) throw new Error("No such chat.");
      return changeLayout((layout) => void (layout.agentTabs[`${agent}:${id}`] = open));
    },
    // The page has drawn what it first shows (main.tsx): the window shows.
    windowDrawn: () => {
      const win = appWindow();
      if (win && !hidden && !win.isVisible()) win.show();
    },
  };
}

/** Electron's default menus, with Settings… (⌘,) where the platform keeps it, and Close Window on ⇧⌘W (⌘W closes a tab). */
function setMenu(): void {
  const settings: MenuItemConstructorOptions = { id: "settings", label: "Settings…", accelerator: "CmdOrCtrl+,", click: () => emit("settings:open") };
  const separator = { type: "separator" } as const;
  const closeWindow: MenuItemConstructorOptions = { role: "close", accelerator: "CmdOrCtrl+Shift+W" };
  const template: MenuItemConstructorOptions[] =
    process.platform === "darwin"
      ? [
          {
            label: app.name,
            submenu: [{ role: "about" }, separator, settings, separator, { role: "services" }, separator, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, separator, { role: "quit" }],
          },
          { label: "File", submenu: [closeWindow] },
          { role: "editMenu" },
          { role: "viewMenu" },
          { role: "windowMenu" },
        ]
      : [{ label: "File", submenu: [settings, separator, { role: "quit" }] }, { role: "editMenu" }, { role: "viewMenu" }, { label: "Window", submenu: [{ role: "minimize" }, closeWindow] }];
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
    // A click while another app's in front acts at once, rather than only bringing the window forward.
    acceptFirstMouse: true,
    backgroundColor: windowBackground(),
    ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 16 } } : {}),
    webPreferences: { preload: path.join(__dirname, "..", "preload", "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: !hidden },
  });
  // Links open in the user's browser; the window never navigates away (the browser pane's pages are views of their own).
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
  // An agent's visual (a frame) goes nowhere but its own page (widget.ts).
  win.webContents.on("will-frame-navigate", (event) => {
    if (!event.isMainFrame && !event.url.startsWith(`${WIDGET_SCHEME}:`)) event.preventDefault();
  });
  handleShortcuts(win.webContents, false);
  void win.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
  if (smokeTest) win.webContents.once("did-finish-load", () => void runSmokeTest(win));
  // Shown once the page says it's drawn (windowDrawn); should it not, a while after it's ready.
  else if (!hidden) win.once("ready-to-show", () => setTimeout(() => !win.isDestroyed() && !win.isVisible() && win.show(), 6000));
  return win;
}

/** The smoke test's checks of what the app runs here: the terminal's shell, a command, and a worktree made of a repository. */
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
      // git's read-only object files, on Windows: left in the temp folder.
    }
  }
}

async function runSmokeTest(win: BrowserWindow): Promise<void> {
  try {
    const rendered: unknown = await win.webContents.executeJavaScript(`new Promise((resolve) => {
      const start = Date.now();
      (function check() {
        if (document.querySelector(".sidebar, .welcome") && typeof window.api?.getState === "function") resolve(true);
        else if (Date.now() - start > 5000) resolve(false);
        else setTimeout(check, 50);
      })();
    })`);
    if (rendered !== true) throw new Error("neither the sidebar nor the Welcome screen rendered");
    await smokeRuns();
    const image = await win.webContents.capturePage();
    if (image.isEmpty()) throw new Error("captured an empty page");
    const out = path.join(tmpdir(), "dispatch-smoke.png");
    writeFileSync(out, image.toPNG());
    console.log(`smoke test passed; screenshot: ${out}`);
    app.exit(0);
  } catch (err) {
    console.error(`smoke test failed: ${err instanceof Error ? err.message : String(err)}`);
    app.exit(1);
  }
}

// Opening the app again on Windows or Linux brings this one forward (the Mac does that itself); not for the checks.
if (process.platform !== "darwin" && !hidden) {
  if (!app.requestSingleInstanceLock()) app.exit(0);
  app.on("second-instance", () => {
    const win = appWindow();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
}
// So Windows shows its notifications as the app's.
if (process.platform === "win32") app.setAppUserModelId("com.void.dispatch");

void app.whenReady().then(async () => {
  // Run from source, the Dock would show Electron's icon.
  if (!app.isPackaged) app.dock?.setIcon(path.join(__dirname, "..", "..", "build", "icon.png"));
  store = new Store(DATA_DIR);
  // First, so app_opened is the run's first event, and the account's if one's signed in.
  const analytics = await registerAnalytics(store.dir);
  await registerAccount(store.dir, await setUpBefore(store.dir));
  track("app_opened", { first_open: newInstall() && (await firstRun(store.dir)) });
  serveWidgets();
  serve(await handlers(analytics), (thread) => store.versionOf(thread));
  setMenu();
  createWindow();
  recurring.start();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
  void keepUpdated();
});

// What the app started ends with it (children.ts): its terminals' shells first, waited for (node-pty's last calls must come
// while it can take them), and usage data still to send; killed outright, the reaper stops the rest.
let quitting: Promise<void> | null = null;
let quitNow = false;
app.on("before-quit", (event) => {
  if (quitNow) return;
  event.preventDefault();
  if (quitting) return;
  stopAllTasks();
  quitting = Promise.all([closeTerminals(), flushAnalytics()])
    .then(() => {})
    .finally(() => {
      quitNow = true;
      // On a later turn: within the quit being put off, quitting again would be undone with it.
      setImmediate(() => app.quit());
    });
});
app.on("will-quit", stopChildren);
process.on("exit", stopChildren);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => app.quit());
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
