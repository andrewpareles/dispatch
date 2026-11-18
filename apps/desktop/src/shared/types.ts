import type { FileUIPart, UIMessage, UIMessageChunk } from "ai";

export interface Worktree {
  path: string;
  /** Branch name, or the folder name for a detached HEAD. */
  label: string;
  /** null for a detached HEAD (or a worktree git no longer knows). */
  branch: string | null;
  /** The repository's own checkout, which the app doesn't show: it shows only the worktrees. */
  isMain: boolean;
}

/**
 * - unmerged: the branch has commits no other branch has
 * - pr-open: a pull request for the branch is open
 * - merged: its commits are in another branch, or its pull request was merged
 * - none: the default branch, a detached HEAD, or a branch with no commits of its own
 */
export type MergeState = "none" | "unmerged" | "pr-open" | "merged";

export interface WorktreeStatus {
  /** Uncommitted lines (staged, unstaged and untracked) added and removed. */
  added: number;
  removed: number;
  merge: MergeState;
  pr?: { number: number; url: string };
}

/** A name for a group of chats, with a folder or none: a project's chats work in its folder's worktrees, or in no folder. */
export interface Project {
  id: string;
  name: string;
  /** Its folder: a repository's own checkout. null: none, and its chats have no folder. */
  path: string | null;
  /** Its folder's other worktrees: the repository's own checkout isn't one of them. */
  worktrees: Worktree[];
  /** Worktrees archived out of the sidebar; they're still on disk. */
  archived: Worktree[];
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  /** Its text, without a reply's tool calls or the files sent with it. */
  text: string;
  /** In order, as the AI SDK has them: a reply's text and tool calls, or the files sent and the text. Just `text` when missing. */
  parts?: UIMessage["parts"];
  /** In another agent's chat: its summary of the chat before, which this record goes on from. Not shown. */
  summary?: boolean;
  createdAt: number;
}

/** A tool call waiting for the user to allow it. */
export interface Approval {
  /** The tool call's ID. */
  id: string;
  threadId: string;
  tool: string;
  /** What it will do, e.g. the command. */
  summary: string;
}

/** The browser panel's page, for its toolbar. */
export interface BrowserState {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

/** Light, dark, or following the system. */
export type Theme = "system" | "light" | "dark";

/** The panes beside the chat. */
export type PanelKind = "terminal" | "browser" | "changes";

/** What a keyboard shortcut asks the app to do. */
export type AppCommand =
  | "new-chat"
  | "next-chat"
  | "previous-chat"
  | "toggle-changes"
  | "toggle-terminal"
  | "toggle-browser"
  | "close-pane"
  | "close-tab";

export interface Thread {
  id: string;
  /** null: not in a project. */
  projectId: string | null;
  /** null: no folder, outside a project or in one without a folder. Such a chat can't read files or run commands. */
  worktreePath: string | null;
  /** Kept so the thread still shows under a sensible name if its worktree is deleted; empty without a folder. */
  worktreeLabel: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** Set while closed: not a tab, but in its worktree's chat history and in settings. */
  archivedAt?: number;
  /** When the user last had it open; a reply that came after is unread. */
  readAt?: number;
  /** The model its replies come from: the default when unset, or when that model's key is gone. */
  model?: string;
  messages: Message[];
}

export interface AppState {
  /** In sidebar order, as are each project's worktrees. */
  projects: Project[];
  /** Oldest first. */
  threads: Thread[];
  /**
   * Other agents' chats, by "agent:id", opened (true) or closed (false) as tabs. The rest are
   * tabs while they're among their worktree's few most recent.
   */
  agentTabs: Record<string, boolean>;
  /** Chats with a reply in progress. */
  replying: string[];
  /** Tool calls waiting for the user to allow them. */
  approvals: Approval[];
}

/** A coding agent whose chats the app finds on disk: Claude Code, Codex, OpenCode, Cursor, or Copilot in VS Code. */
export type AgentKind = "claude" | "codex" | "opencode" | "cursor" | "copilot";

/** A chat another coding agent had in a worktree, found in its files; the app only reads it. */
export interface AgentThread {
  /** The agent's own id for it. */
  id: string;
  agent: AgentKind;
  /** The worktree it ran in, or the one its folder is in. */
  worktreePath: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

/** What can be reordered by dragging; each kind only within its parent. */
export type SortableKind = "project" | "worktree";

/** A repo the user has used with another coding agent, offered as a project. */
export interface Suggestion {
  /** The repo's main worktree. */
  path: string;
  label: string;
}

export interface CreateThreadInput {
  /** null: not in a project, and no folder. */
  projectId: string | null;
  /** In a project with a folder, `null` creates a new worktree for the thread; otherwise always `null`. */
  worktreePath: string | null;
  text: string;
  /** What a new worktree's branch is named after; the message if not given. */
  worktreeName?: string;
  /** The model for its replies; the default if not given. */
  model?: string;
  /** Files sent with the message, as data URLs; with one, the text can be empty. */
  files?: FileUIPart[];
}

export type Provider = "anthropic" | "openai";

export interface ModelOption {
  /** The provider's model ID, e.g. "claude-fable-5-1". */
  id: string;
  provider: Provider;
  label: string;
}

/** What the page may know about the AI settings: never the keys themselves. */
export interface AiSettings {
  /** The last 4 characters of each saved key; providers without a key are missing. */
  keys: Partial<Record<Provider, string>>;
  /** Models of the providers that have a key; the first is the default. */
  models: ModelOption[];
  /** The model replies come from, or null when there's no key. */
  model: string | null;
  /** Commands and file changes run without asking first. */
  autoApprove: boolean;
}

/** What the preload script exposes to the page as `window.api`. */
export interface Api {
  platform: string;
  getState(): Promise<AppState>;
  suggestProjects(): Promise<Suggestion[]>;
  /**
   * Adds the repo at `path`, or asks for a folder when there's none. `error` says why the folder
   * can't be a project, e.g. it isn't a git repository.
   */
  addProject(path?: string): Promise<{ state: AppState; projectId: string | null; error?: string }>;
  /** Takes the project out of the app; nothing on disk changes, and adding it again brings its chats back. */
  removeProject(projectId: string): Promise<AppState>;
  /** A new project with no folder, on top of the sidebar. */
  createProject(name: string): Promise<{ state: AppState; projectId: string }>;
  renameProject(projectId: string, name: string): Promise<AppState>;
  /**
   * Sets the project's folder to the repository `path` is in, asking for a folder when there's
   * no path; null takes the folder away. `error` says why a folder can't be its folder.
   */
  setProjectFolder(projectId: string, path?: string | null): Promise<{ state: AppState; error?: string }>;
  /**
   * Deletes the worktree's folder and branch, then its chats once the folder is gone (`deleted`);
   * the app asks first. Rejects with why, if git couldn't.
   */
  deleteWorktree(projectId: string, worktreePath: string): Promise<{ state: AppState; deleted: boolean }>;
  /** What deleting the worktree would delete, to ask about first. */
  worktreeDeletion(projectId: string, worktreePath: string): Promise<{ label: string; detail: string }>;
  createThread(input: CreateThreadInput): Promise<{ state: AppState; threadId: string }>;
  /** With files (as data URLs), the text can be empty. */
  sendMessage(threadId: string, text: string, files?: FileUIPart[]): Promise<AppState>;
  renameThread(threadId: string, title: string): Promise<AppState>;
  archiveThread(threadId: string, archived: boolean): Promise<AppState>;
  /** Marks the chat as seen now, so its replies so far aren't unread. */
  markRead(threadId: string): Promise<AppState>;
  /** The model the chat's replies come from from now on. */
  setThreadModel(threadId: string, model: string): Promise<AppState>;
  /** Called when the state changed without the page asking, e.g. a reply started or ended. Returns an unsubscribe function. */
  onStateChanged(listener: () => void): () => void;
  /** Deletes the chat for good; the app asks first. */
  deleteThread(threadId: string): Promise<AppState>;
  /** Git state of each of a project's worktrees, keyed by worktree path. */
  getStatus(projectId: string): Promise<Record<string, WorktreeStatus>>;
  /** The worktree's uncommitted changes, untracked files included, as a unified diff. */
  getDiff(worktreePath: string): Promise<string>;
  /** Other coding agents' chats in a project's worktrees, newest first. */
  getAgentThreads(projectId: string): Promise<AgentThread[]>;
  /** An agent chat's messages, with its tool calls as the chat view shows them. */
  readAgentThread(agent: AgentKind, id: string): Promise<Message[]>;
  /** Renames the worktree's branch (spaces become "-"); rejects with git's reason if it can't. */
  renameWorktree(projectId: string, worktreePath: string, name: string): Promise<AppState>;
  /** Takes a worktree out of the sidebar, or puts it back; its folder, branch and chats stay. */
  archiveWorktree(projectId: string, worktreePath: string, archived: boolean): Promise<AppState>;
  /** Opens an agent chat as a tab in its worktree, or closes its tab (see `AppState.agentTabs`). */
  setAgentTab(agent: AgentKind, id: string, open: boolean): Promise<AppState>;
  /** Saves a new order for one list: all projects (parent null), or a project's worktrees (parent: project id). */
  reorder(kind: SortableKind, parent: string | null, ids: string[]): Promise<AppState>;
  getAiSettings(): Promise<AiSettings>;
  /** The key is encrypted and kept in the main process. */
  saveApiKey(provider: Provider, key: string): Promise<AiSettings>;
  clearApiKey(provider: Provider): Promise<AiSettings>;
  setModel(modelId: string): Promise<AiSettings>;
  /** Starts a reply to the thread as saved; it streams through `onReplyChunk`. */
  reply(threadId: string): Promise<void>;
  stopReply(threadId: string): Promise<void>;
  /** `chunk` is null once the reply has ended and been saved. Returns an unsubscribe function. */
  onReplyChunk(listener: (threadId: string, chunk: UIMessageChunk | null) => void): () => void;
  /** Replies in progress follow it too: turning it on allows the tool calls that are waiting. */
  setAutoApprove(on: boolean): Promise<AiSettings>;
  /** Allows or denies a tool call that's waiting (see `AppState.approvals`). */
  answerApproval(id: string, allowed: boolean): Promise<void>;

  /** Starts the worktree's shell if needed; resolves to what it shows so far, up to output chunk `seq`. */
  terminalOpen(cwd: string): Promise<{ screen: string; seq: number }>;
  terminalInput(cwd: string, data: string): void;
  terminalResize(cwd: string, cols: number, rows: number): void;
  /** Types a command into the worktree's terminal and presses Return. */
  terminalRun(cwd: string, command: string): Promise<void>;
  /** Output from any worktree's shell, numbered per shell. Returns an unsubscribe function. */
  onTerminalData(listener: (cwd: string, data: string, seq: number) => void): () => void;
  onTerminalExit(listener: (cwd: string) => void): () => void;

  /** Where the browser panel shows the page, in window coordinates; null hides it. */
  browserBounds(rect: { x: number; y: number; width: number; height: number } | null): void;
  browserState(): Promise<BrowserState>;
  browserNavigate(url: string): Promise<void>;
  browserBack(): void;
  browserForward(): void;
  browserReload(): void;
  onBrowserState(listener: (state: BrowserState) => void): () => void;
  /** A chat's agent is using a panel, so it should be open beside that chat. Returns an unsubscribe function. */
  onShowPanel(listener: (panel: PanelKind, threadId: string) => void): () => void;
  getTheme(): Promise<Theme>;
  /** Switches the whole app right away, and remembers it. */
  setTheme(theme: Theme): Promise<Theme>;
  /** A keyboard shortcut was pressed; `inBrowser` if the browser pane's page had focus. Returns an unsubscribe function. */
  onCommand(listener: (command: AppCommand, inBrowser: boolean) => void): () => void;
  /** Settings… was chosen from the menu (⌘,). Returns an unsubscribe function. */
  onOpenSettings(listener: () => void): () => void;
}
