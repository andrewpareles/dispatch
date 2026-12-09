import { shell } from "electron";
import { readFile, rm, writeFile } from "node:fs/promises";
import type { TaskPatch } from "../../shared/ipc";
import { diff } from "../git";
import { handle } from "../ipc";
import { Openers } from "../openers";
import { quiet } from "../quiet";
import { Board, type App } from "./index";

/** A Markdown file's first heading, and the blank lines after it. */
const HEADING = /^\s*#[^\n]*\n*/;

/** What only a task's person may do to an org's task (change it, or write to its agents): on any other Mac, it's refused. */
function guards(board: Board, app: App): { ours: (taskId: string) => Promise<void>; oursByChat: (chatId: string) => Promise<void> } {
  const ours = async (taskId: string) => {
    if (!(await board.runsHere(await board.tasks.find(taskId)))) throw new Error("It's another person's task: only they can change it, or write to its agents.");
  };
  const oursByChat = async (chatId: string) => {
    const chat = await app.chats.get(chatId);
    if (chat) await ours(chat.taskId);
  };
  return { ours, oursByChat };
}

/** The board's calls for its tasks, their swarms and their chats. */
function registerTasks(board: Board, app: App): void {
  const { tasks, specs } = board;
  const { ours, oursByChat } = guards(board, app);
  handle("board", (projectId) => board.view(projectId));
  handle("route", (projectId, asked) => board.route(projectId, asked));
  handle("createTask", async (projectId, input) => (await board.create(projectId, input)).id);
  handle("updateTask", async (id, patch: TaskPatch) => {
    await ours(id);
    await tasks.update(id, (t) => Object.assign(t, patch));
  });
  handle("startTask", async (id, text) => {
    await ours(id);
    await board.start(id, text);
  });
  handle("deleteTask", async (id) => {
    await ours(id);
    await board.remove(id);
  });
  handle("spec", async (id) => specs.read(await tasks.find(id)));
  handle("changes", async (chatId) => {
    await board.swarm.ready(chatId);
    const chat = await app.chats.get(chatId);
    return chat ? diff(chat.cwd) : "";
  });
  handle("newAgent", async (taskId) => {
    await ours(taskId);
    return board.newAgent(taskId);
  });
  handle("deleteAgent", async (chatId) => {
    await oursByChat(chatId);
    await board.swarm.remove(chatId);
  });
  handle("pickModel", async (at, model) => {
    await (at.kind === "chat" ? oursByChat(at.chatId) : ours(at.taskId));
    await board.pickModel(at, model);
  });
  handle("saveSpec", async (taskId, text) => {
    await ours(taskId);
    await specs.edit(taskId, text);
  });
  handle("titles", async (chatIds) => Object.fromEntries(await Promise.all(chatIds.map(async (id) => [id, (await app.chats.get(id))?.title ?? ""] as const))));
  handle("send", async (chatId, text) => {
    await oursByChat(chatId);
    await board.send(chatId, text);
  });
  handle("systemPrompt", async (chatId) => {
    const chat = await app.chats.get(chatId);
    return chat ? (await app.chats.hooks.turn(chat)).instructions : "";
  });
}

/** The board's calls for its files (specs, reviewers' instructions, skills, settings) and where they open. */
function registerFiles(board: Board, app: App): void {
  const { tasks, files } = board;
  const { oursByChat } = guards(board, app);
  // A reviewer's instructions, as its note has them: without the heading that names it (its tab does), kept as it is.
  handle("brief", async (chatId) => {
    const chat = await app.chats.get(chatId);
    return chat?.brief ? { path: chat.brief, text: (await readFile(chat.brief, "utf8").catch(() => "")).replace(HEADING, "").trim() } : null;
  });
  handle("saveBrief", async (chatId, text) => {
    await oursByChat(chatId);
    const chat = await app.chats.get(chatId);
    if (!chat?.brief) return;
    const heading = HEADING.exec(await readFile(chat.brief, "utf8").catch(() => ""))?.[0].trim() ?? `# ${chat.title}`;
    await writeFile(chat.brief, `${heading}\n\n${text.trim()}\n`);
  });
  handle("saveSettings", (projectId, patch) => tasks.saveSettings(projectId, patch));
  handle("newDoc", (projectId, kind) => files.newDoc(projectId, kind));
  handle("renameDoc", async (projectId, doc) => files.rename(await board.where({ kind: "doc", projectId, path: doc.path }), doc.title));
  handle("deleteDoc", async (projectId, file) => {
    const doomed = await board.where({ kind: "doc", projectId, path: file });
    await (quiet ? rm(doomed) : shell.trashItem(doomed));
  });
  const openers = new Openers(app.store.app);
  handle("openers", () => openers.list());
  handle("open", async (target, appId) => openers.open(await board.where(target), appId));
}

/** The projects' boards, as the window asks for them and changes them. */
export function registerBoard(app: App): void {
  const board = new Board(app);
  registerTasks(board, app);
  registerFiles(board, app);
}
