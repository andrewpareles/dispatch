import type { FileUIPart } from "ai";
import { CircleDashed, CornerDownRight, GitBranch, Maximize2, Minimize2, Play, Plus, Repeat, Search, User, Users } from "lucide-react";
import { useState, type ReactNode } from "react";
import { PRIORITIES, type AgentThread, type AppState, type Every, type Priority, type Visibility } from "../shared/types";
import { AgentIcon } from "./AgentIcon";
import { api, errorMessage } from "./api";
import { useFileDrop } from "./attachments";
import { agentKey } from "./ChatTabs";
import { Composer } from "./Composer";
import { isIncognito, setIncognito, useIncognito } from "./incognito";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { ModelPicker } from "./ModelPicker";
import { draftKey, draftOf, moveDraft, setDraft } from "./newChatDrafts";
import { PermissionPicker } from "./PermissionPicker";
import { Picker } from "./Picker";
import { useAgentThreads, useSetDefaultModel, useUpdateState } from "./queries";
import type { Target } from "./target";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";

const NEW_WORKTREE = "__new_worktree__";

/** What a new task's box makes of what's typed: a task started now, or on the board for later; a PR reviewer; a recurring task. */
type Kind = "run" | "backlog" | "reviewer" | "recurring";
const KINDS: { value: Kind; label: string; icon: ReactNode }[] = [
  { value: "run", label: "Run mode", icon: <Play size={14} /> },
  { value: "backlog", label: "Backlog", icon: <CircleDashed size={14} /> },
  { value: "reviewer", label: "PR reviewer", icon: <Search size={14} /> },
  { value: "recurring", label: "Recurring", icon: <Repeat size={14} /> },
];
/** Who sees it: the team, or (Just me, as the board's ⋯ › Just me) only you. */
const SEEN = [
  { value: "shared", label: "Shared", icon: <Users size={14} /> },
  { value: "private", label: "Just me", icon: <User size={14} /> },
];
const PRIORITY_OPTIONS = [
  { value: "none", label: "No priority", icon: <PriorityIcon priority={undefined} /> },
  ...PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABEL[p], icon: <PriorityIcon priority={p} /> })),
];
const EVERY: { value: Every; label: string }[] = [
  { value: "hour", label: "Every hour" },
  { value: "day", label: "Every day" },
  { value: "week", label: "Every week" },
];

/** A task to make, as the box sends it to the app: started now, or added to the board's Backlog. */
export interface NewTask {
  start: boolean;
  title: string;
  priority: Priority | undefined;
  visibility: Visibility | undefined;
}

interface NewChatProps {
  state: AppState;
  target: Target | null;
  /** A message to start with, sent right away if `autoSubmit`. */
  initialText?: string;
  autoSubmit?: boolean;
  /** Files to send with the message, e.g. another agent's chat to go on with. */
  files?: FileUIPart[];
  /** Files dropped anywhere on the page. */
  onAddFiles(files: FileUIPart[]): void;
  onRemoveFile(file: FileUIPart): void;
  /** Goes on with another agent's chat suggested here: it's attached. */
  onContinue(thread: AgentThread): void;
  onTargetChange(target: Target): void;
  /** Makes the task (or, in a task's worktree, a chat there). */
  onSubmit(target: Target, text: string, task: NewTask): Promise<void>;
  onOpenSettings(): void;
  /** A PR reviewer or a recurring task made: the project's settings, which list them. */
  onOpenProjectSettings(projectId: string): void;
  /** Floats over the input box: the task's next step, in a task. */
  suggestion?: ReactNode;
}

/**
 * The box at the bottom of a project's board that makes a task. One line at first, which makes a task run now (↩), or kept in
 * Backlog (⌘↩); ⇧↩ (a second line) or the arrows at its bottom left open it out to a title (its first line's, unless one's
 * typed), a description, what it makes (Run mode at first; Backlog, a PR reviewer or a recurring task), a priority, who sees it
 * (Shared, or Just me) and who's making it.
 */
export function NewChat({ state, target, initialText, autoSubmit, files, onAddFiles, onRemoveFile, onContinue, onTargetChange, onSubmit, onOpenSettings, onOpenProjectSettings, suggestion }: NewChatProps) {
  const setDefaultModel = useSetDefaultModel();
  const update = useUpdateState();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { dropProps, dragging } = useFileDrop(onAddFiles, setError);
  const project = state.projects.find((p) => p.id === target?.projectId);
  // A new task, on a board (a project's, or No project's), not a chat in a task's worktree: the same box either way.
  const newTask = target?.worktreePath === null;
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<Priority | undefined>(undefined);
  const [kind, setKind] = useState<Kind>("run");
  const [every, setEvery] = useState<Every>("day");

  // What's typed, for the place the page is for: kept for it until it's sent (newChatDrafts.ts), so it's there again when
  // the page shows for it, after a restart too. Not a message the page sends as it opens: that one wasn't typed.
  const key = target && !autoSubmit ? draftKey(target) : null;
  const [text, setText] = useState(() => initialText ?? (key ? draftOf(key) : ""));
  const [typedFor, setTypedFor] = useState(key);
  if (key !== typedFor) {
    setTypedFor(key);
    setText(key ? draftOf(key) : "");
    setError(null);
    setTitle("");
    setPriority(undefined);
    setKind("run");
    setOpen(false);
  }
  // What it can make here: a PR reviewer only in a repository, signed in to a team; a recurring task in a project (its settings
  // list them). Picked in the box opened out; else Run mode.
  const kinds = KINDS.filter((k) => (k.value !== "reviewer" || (!!project?.git && state.cloud.available)) && (k.value !== "recurring" || !!project));
  const opened = newTask && open;
  const making = (opened && kinds.find((k) => k.value === kind)) || KINDS[0];
  const type = (typed: string) => {
    // A second line (⇧↩) opens the box out.
    if (newTask && typed.includes("\n") && !text.includes("\n")) setOpen(true);
    setText(typed);
    if (key) setDraft(key, typed);
  };

  /** Makes it as `how` says; the box's title and priority back as they were. */
  const send = (how: Kind) => async (typed: string) => {
    if (!target) return;
    setBusy(true);
    setError(null);
    const named = title.trim();
    // A new task is shared, unless the board's in Just me, which is for the one task: sent, it's off again.
    const visibility: Visibility | undefined = project && newTask ? (isIncognito(project.id) ? "private" : "shared") : undefined;
    // A PR reviewer or a recurring task, the project's.
    const bot = newTask && (how === "reviewer" || how === "recurring") ? project : undefined;
    try {
      if (!bot) await onSubmit(target, typed, { start: !(newTask && how === "backlog"), title: named, priority, visibility });
      else {
        if (how === "reviewer") await update(() => api.addRepoReviewer({ projectId: bot.id, name: named, instructions: typed, runs: "pr" }));
        else await update(() => api.addRecurring({ projectId: bot.id, title: named, text: typed, priority, visibility: visibility ?? "shared", every }));
        onOpenProjectSettings(bot.id);
      }
      if (project && visibility === "private") setIncognito(project.id, false);
      setTitle("");
      setPriority(undefined);
      setKind("run");
      setOpen(false);
    } catch (err) {
      setError(errorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const me = state.cloud.me?.name ?? "You";
  const justMe = useIncognito(project?.id);
  return (
    <div className="new-chat" {...dropProps}>
      <div className="new-chat-box">
        <Composer
          placeholder={making.value === "reviewer" && newTask ? "What it checks on each pull request" : "Describe a task"}
          busy={busy}
          error={error}
          onClearError={() => setError(null)}
          canSubmit={target !== null}
          text={text}
          onTextChange={type}
          autoSubmit={autoSubmit}
          files={files}
          onRemoveFile={onRemoveFile}
          dropping={dragging}
          suggestion={suggestion}
          head={
            opened && (
              <input
                className="composer-title"
                aria-label="Title"
                value={title}
                placeholder={text.split("\n")[0].trim().slice(0, 80) || "Title"}
                onChange={(e) => setTitle(e.target.value)}
              />
            )
          }
          props={
            opened && (
              <>
                <Picker
                  label="Makes"
                  picked="shade"
                  icon={making.icon}
                  value={making.value}
                  // Its keys by each: ↩ makes what's picked; ⌘↩ adds it to Backlog, whatever's picked.
                  options={kinds.map((k) => (k.value === making.value ? { ...k, keys: "↩" } : k.value === "backlog" ? { ...k, keys: "⌘↩" } : k))}
                  onChange={(value) => setKind(KINDS.find((k) => k.value === value)?.value ?? "run")}
                />
                {making.value === "recurring" && (
                  <Picker label="How often" picked="shade" value={every} options={EVERY} onChange={(value) => setEvery(EVERY.find((e) => e.value === value)?.value ?? "day")} />
                )}
                <Picker
                  label="Priority"
                  picked="shade"
                  icon={<PriorityIcon priority={priority} />}
                  // None picked, it says Priority.
                  value={priority ?? ""}
                  placeholder="Priority"
                  options={PRIORITY_OPTIONS}
                  onChange={(value) => setPriority(PRIORITIES.find((p) => p === value))}
                />
                {project ? (
                  <Picker
                    label="Who sees it"
                    picked="shade"
                    icon={justMe ? <User size={14} /> : <Users size={14} />}
                    value={justMe ? "private" : "shared"}
                    options={SEEN}
                    onChange={(value) => setIncognito(project.id, value === "private")}
                  />
                ) : (
                  // In no project, nothing's shared: only to read.
                  <span className="pill static" aria-label="Who sees it">
                    <User size={14} />
                    <span className="pill-label">Just me</span>
                  </span>
                )}
                <span className="pill static" aria-label="Made by you">
                  <Avatar name={me} />
                  <span className="pill-label">You</span>
                </span>
              </>
            )
          }
          // Picking one here makes it the default, as in Settings.
          trailing={
            <>
              <ModelPicker onChange={setDefaultModel} onOpenSettings={onOpenSettings} />
              <PermissionPicker />
            </>
          }
          onSubmit={send(making.value)}
          // ⌘↩ adds a new task to Backlog, whatever's picked in the box.
          onSubmitAlt={newTask ? send("backlog") : undefined}
        >
          {newTask && (
            <Tip label={open ? "Fewer details" : "Title, priority and more  ⇧↩"}>
              <button type="button" className="icon-button composer-more" aria-label={open ? "Fewer details" : "More details"} aria-expanded={open} onClick={() => setOpen(!open)}>
                {open ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            </Tip>
          )}
          {/* Only a project whose folder is a repository has worktrees; a plain folder's chats work in it. */}
          {project?.path && project.git && (
            <Picker
              label="Worktree"
              icon={<GitBranch size={14} />}
              value={target?.worktreePath ?? NEW_WORKTREE}
              options={[
                // Each task, with the branches it started under it.
                ...project.worktrees
                  .filter((w) => !w.task)
                  .flatMap((w) => [
                    { value: w.path, label: w.label, icon: <GitBranch size={14} /> },
                    ...project.worktrees.filter((b) => b.task === w.path).map((b) => ({ value: b.path, label: b.label, icon: <CornerDownRight size={14} /> })),
                  ]),
                { value: NEW_WORKTREE, label: "New worktree", icon: <Plus size={14} /> },
              ]}
              onChange={(value) => {
                if (key) moveDraft(key, draftKey({ projectId: project.id, worktreePath: value === NEW_WORKTREE ? null : value }));
                onTargetChange({ projectId: project.id, worktreePath: value === NEW_WORKTREE ? null : value });
              }}
            />
          )}
        </Composer>
      </div>
      <div className="new-chat-under">
        <AgentChats target={target} onContinue={onContinue} />
      </div>
    </div>
  );
}

/** The worktree's chats from other agents (Claude Code, Codex…), newest first, each to go on with in the new chat, attached. */
function AgentChats({ target, onContinue }: { target: Target | null; onContinue(thread: AgentThread): void }) {
  const found = useAgentThreads(target?.worktreePath ? target.projectId : null);
  const chats = found.filter((t) => t.worktreePath === target?.worktreePath);
  if (chats.length === 0) return null;
  return (
    <div className="new-chat-agents">
      <p className="section-label new-chat-agents-head">Or, continue these in Dispatch</p>
      <div className="new-chat-agents-list">
        {chats.map((thread) => (
          <button key={agentKey(thread)} type="button" className="list-item new-chat-agent" onClick={() => onContinue(thread)}>
            <AgentIcon agent={thread.agent} />
            <span className="label">{thread.title}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
