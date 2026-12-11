import type { Api, AppState, KnownThreads, StateDelta, Thread } from "../shared/types";

const raw = window.api;

/**
 * The threads the page has, as the main process last sent each, with its version. Calls that
 * answer with the state say so, and get back only the threads that changed (a `StateDelta`): the
 * others are these same objects again, so nothing that shows them draws again either.
 */
const known = new Map<string, { version: number; thread: Thread }>();
/** Calls on their way: threads no answer has are forgotten only once none is, as one may still answer with them. */
let pending = 0;
const has = (): KnownThreads => {
  pending++;
  return Object.fromEntries([...known].map(([id, k]) => [id, k.version]));
};

/** The state the main process answered with, whole again. */
function whole(delta: StateDelta): AppState {
  pending--;
  const { versions, ...state } = delta;
  const threads = delta.threads.map((t) => {
    if (typeof t === "string") return known.get(t)!.thread;
    known.set(t.id, { version: versions[t.id], thread: t });
    return t;
  });
  if (pending === 0 && known.size > threads.length) {
    const shown = new Set(threads.map((t) => t.id));
    for (const id of known.keys()) if (!shown.has(id)) known.delete(id);
  }
  return { ...state, threads };
}
const answer = <T>(call: Promise<T>) => call.then((state) => whole(state as unknown as StateDelta), (err: unknown) => {
  pending--;
  throw err;
});
const answerWith = <T extends { state: AppState }>(call: Promise<T>) => call.then((r) => ({ ...r, state: whole(r.state as unknown as StateDelta) }), (err: unknown) => {
  pending--;
  throw err;
});

export const api: Api = {
  ...raw,
  getState: () => answer(raw.getState(has())),
  addProject: (path) => answerWith(raw.addProject(path, has())),
  removeProject: (projectId) => answer(raw.removeProject(projectId, has())),
  createProject: (name, how) => answerWith(raw.createProject(name, how, has())),
  renameProject: (projectId, name) => answer(raw.renameProject(projectId, name, has())),
  setProjectFolder: (projectId, path) => answerWith(raw.setProjectFolder(projectId, path, has())),
  deleteWorktree: (projectId, worktreePath) => answerWith(raw.deleteWorktree(projectId, worktreePath, has())),
  createThread: (input) => answerWith(raw.createThread(input, has())),
  startThread: (threadId) => answer(raw.startThread(threadId, has())),
  setThreadVisibility: (threadId, visibility) => answer(raw.setThreadVisibility(threadId, visibility, has())),
  createAgent: (task) => answerWith(raw.createAgent(task, has())),
  sendMessage: (threadId, text, files) => answer(raw.sendMessage(threadId, text, files, has())),
  renameThread: (threadId, title) => answer(raw.renameThread(threadId, title, has())),
  setPriority: (threadId, priority) => answer(raw.setPriority(threadId, priority, has())),
  addRecurring: (recurring) => answer(raw.addRecurring(recurring, has())),
  deleteRecurring: (id) => answer(raw.deleteRecurring(id, has())),
  saveReviewer: (threadId, runs) => answer(raw.saveReviewer(threadId, runs, has())),
  addRepoReviewer: (reviewer) => answer(raw.addRepoReviewer(reviewer, has())),
  deleteRepoReviewer: (id) => answer(raw.deleteRepoReviewer(id, has())),
  archiveThread: (threadId, archived) => answer(raw.archiveThread(threadId, archived, has())),
  setThreadModel: (threadId, model) => answer(raw.setThreadModel(threadId, model, has())),
  setThreadMode: (threadId, mode) => answer(raw.setThreadMode(threadId, mode, has())),
  deleteThread: (threadId) => answer(raw.deleteThread(threadId, has())),
  renameWorktree: (projectId, worktreePath, name) => answer(raw.renameWorktree(projectId, worktreePath, name, has())),
  archiveWorktree: (projectId, worktreePath, archived) => answer(raw.archiveWorktree(projectId, worktreePath, archived, has())),
  setAgentTab: (agent, id, open) => answer(raw.setAgentTab(agent, id, open, has())),
  reorder: (kind, parent, ids) => answer(raw.reorder(kind, parent, ids, has())),
  sendSpec: (threadId, text, files) => answer(raw.sendSpec(threadId, text, files, has())),
};

/** ipcRenderer.invoke reports errors as "Error invoking remote method 'x': Error: <message>". */
export function errorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, "");
}
