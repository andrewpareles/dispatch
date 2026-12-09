import type { Answer, Board, Chat, Importance, Live, Project, Settings, Task } from "./model";

/** A reviewer as a model (or the app's rules) drafts it: its file's heading, and its instructions. */
export interface Draft {
  name: string;
  instructions: string;
}

export interface NewTask {
  title?: string;
  spec: string;
  start?: boolean;
  importance?: Importance;
  reviewers?: Draft[];
}

export type TaskPatch = Partial<Pick<Task, "title" | "importance" | "person" | "done">>;

/** What the router made of a message: a task added (and started), or more for a task's spec. */
export interface Routed {
  taskId: string;
  title: string;
  action: "added" | "started" | "updated";
  error: string | null;
}

export interface AgentInfo {
  id: string;
  name: string;
  /** How it's signed in, or how to sign it in. */
  how: string;
  models: { id: string; label: string }[];
}

export interface AppSettings {
  /** The model new swarms start with ("claude-code:opus"); null for the first signed-in agent's default. */
  model: string | null;
  /** Commands and edits run without asking. */
  autoApprove: boolean;
  theme: "system" | "light" | "dark";
  /** The app files open in, an `Opener`'s id: the one picked last; null for VS Code. */
  editor: string | null;
  /** The account shown: an org's id; null for Personal. */
  account: string | null;
}

// ---- Accounts: one sign-in; Personal, on this Mac; and the orgs it's in, shared in Dispatch's cloud

/** Someone signed in: their account's id, their email, and their name as their orgs see it. */
export interface Person {
  id: string;
  email: string;
  name: string;
}

/** An org of the person signed in: whether they own it, and its invite link. */
export interface Org {
  id: string;
  name: string;
  owner: boolean;
  link: string;
}

export interface Member {
  id: string;
  name: string;
  owner: boolean;
}

/** A way to sign in besides a code by email, once the cloud has it set up. */
export type Provider = "github" | "google";

/** Who's signed in (null: no one) and their orgs; the account shown (an org's id; null: Personal); and the ways to sign in. */
export interface Account {
  person: Person | null;
  orgs: Org[];
  current: string | null;
  providers: Provider[];
}

/** An app a file or folder opens in (an editor, or Finder), with its own icon as a data URL. */
export interface Opener {
  id: string;
  name: string;
  icon: string;
}

/** A file or folder to open. */
/** Whose model is picked: a chat's, from its next turn; or a task's manager's, before it's started. */
export type ModelOf = { kind: "chat"; chatId: string } | { kind: "task"; taskId: string };

export type Target =
  | { kind: "spec"; taskId: string }
  | { kind: "worktree"; chatId: string }
  | { kind: "doc"; projectId: string; path: string }
  | { kind: "merge-rules"; projectId: string };

/** Every call the window makes to the main process, by name. */
export interface Calls {
  projects(): Project[];
  addProject(path: string | null): Project | null;
  renameProject(id: string, name: string): void;
  removeProject(id: string): void;
  /** Picks where a shared project's repository is on this Mac. */
  locateProject(id: string): void;
  board(projectId: string): Board;
  route(projectId: string, asked: { text: string; start: boolean }): Routed;
  createTask(projectId: string, input: NewTask): string;
  updateTask(taskId: string, patch: TaskPatch): void;
  /** Starts its swarm manager on its spec, and what the user wrote to start it, if anything. */
  startTask(taskId: string, text: string): void;
  deleteTask(taskId: string): void;
  spec(taskId: string): string;
  /** What a chat's worktree changed against its base branch, as a diff. */
  changes(chatId: string): string;
  /** A new agent of the task's swarm for the user to write to, at once (its worktree is made behind it): its chat. */
  newAgent(taskId: string): string;
  /** Deletes an agent: its chat, its worktree and its branch. */
  deleteAgent(chatId: string): void;
  /** The user's edit of a task's spec, written in the app: spec.md saved, and its manager told, as of an edit in the editor. */
  saveSpec(taskId: string, text: string): void;
  /** A reviewer's instructions: its file and what it says; null for a chat that isn't a reviewer. */
  brief(chatId: string): { path: string; text: string } | null;
  /** The user's edit of a reviewer's instructions, written in the app: its file saved (its next review reads it). */
  saveBrief(chatId: string, text: string): void;
  /** Picks a model, any signed-in agent's: a chat's, or the one a task's manager will start with. */
  pickModel(at: ModelOf, model: string): void;
  /** Chats' titles, by their IDs: agents' names. */
  titles(chatIds: string[]): Record<string, string>;
  saveSettings(projectId: string, patch: Partial<Settings>): void;
  /** A new reviewer or skill, from a template: its file. */
  newDoc(projectId: string, kind: "reviewer" | "skill"): string;
  /** A Markdown file's title changed, and its file renamed to match: its path now. */
  renameDoc(projectId: string, doc: { path: string; title: string }): string;
  /** A Markdown file of the project's, moved to the Trash. */
  deleteDoc(projectId: string, path: string): void;
  /** The apps files open in, and the one they open in now. */
  openers(): { apps: Opener[]; chosen: string };
  /** Opens a file or folder in an app; null for the one they open in now. */
  open(target: Target, appId: string | null): void;
  chat(chatId: string): Chat | null;
  send(chatId: string, text: string): void;
  stop(chatId: string): void;
  answer(requestId: string, answer: Answer): void;
  live(): Live;
  stopAi(id: string): void;
  agents(): AgentInfo[];
  appSettings(): AppSettings;
  saveAppSettings(patch: Partial<AppSettings>): void;
  systemPrompt(chatId: string): string;
  /** The account, or null if this build has no cloud to sign in to. */
  account(): Account | null;
  /** Emails a code to sign in with; a new email gets an account. */
  sendCode(email: string): void;
  signIn(email: string, code: string): void;
  /** Opens the browser to sign in with GitHub or Google; the window's told once it comes back. */
  signInWith(provider: Provider): void;
  signOut(): void;
  /** Shows Personal (null) or an org. */
  pickAccount(orgId: string | null): void;
  /** A new org to share with friends, the person signed in its owner, shown: its id. */
  createOrg(): string;
  renameOrg(orgId: string, name: string): void;
  /** A new invite link for an org; the old one stops working. */
  resetInvite(orgId: string): void;
  members(orgId: string): Member[];
}

/** Every message the main process sends the window, by name. */
export interface Events {
  board(projectId: string): void;
  chat(chatId: string): void;
  live(live: Live): void;
  openSettings(): void;
  /** A notification about a chat was clicked: its task, on its tab. */
  openChat(chatId: string): void;
  /** Who's signed in, their orgs, or the account shown, changed. */
  account(): void;
}

/** What the preload script gives the window. */
export interface Bridge {
  platform: string;
  invoke(name: string, ...args: unknown[]): Promise<unknown>;
  on(name: string, listener: (...args: unknown[]) => void): () => void;
}
