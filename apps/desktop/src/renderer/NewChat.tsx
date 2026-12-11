import type { FileUIPart } from "ai";
import { CircleDashed, CornerDownRight, GitBranch, Maximize2, Minimize2, Play, Plus, Repeat, Search, User, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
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
/** How long the box takes to open out (styles.css: its title and choices growing in as long). */
const OPEN_MS = 200;

/** What the box makes of what's typed: a task run now, or kept in Backlog; a PR reviewer; a recurring task. */
export type Kind = "run" | "backlog" | "reviewer" | "recurring";
const KIND: Record<Kind, { label: string; icon: ReactNode }> = {
  run: { label: "Run mode", icon: <Play size={14} /> },
  backlog: { label: "Backlog", icon: <CircleDashed size={14} /> },
  reviewer: { label: "PR reviewer", icon: <Search size={14} /> },
  recurring: { label: "Recurring", icon: <Repeat size={14} /> },
};
const isKind = (value: string): value is Kind => Object.hasOwn(KIND, value);
const EVERY: Record<Every, string> = { hour: "Every hour", day: "Every day", week: "Every week" };
const isEvery = (value: string): value is Every => Object.hasOwn(EVERY, value);
const PRIORITY_OPTIONS = [
  { value: "none", label: "No priority", icon: <PriorityIcon priority={undefined} /> },
  ...PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABEL[p], icon: <PriorityIcon priority={p} /> })),
];

/** What the box sends: what it makes, its name (blank, the model names it), priority and who sees it. */
export type NewTask = { title: string; priority: Priority | undefined; visibility: Visibility } & ({ kind: "run" | "backlog" | "reviewer" } | { kind: "recurring"; every: Every });

interface NewChatProps {
  state: AppState;
  /** Where it's typed: a project's board (or a worktree picked under it), or one of no project. */
  target: Target;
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
  /** Makes it, as the box says. */
  onSubmit(target: Target, text: string, task: NewTask): Promise<void>;
  onOpenSettings(): void;
  /** Floats over the input box: the task's next step, in a task. */
  suggestion?: ReactNode;
}

/**
 * The box at the bottom of every board, the same on each, that makes a task: one line at first (↩ runs it, ⌘↩ adds it to
 * Backlog); opened out, by the arrows at its bottom left or while what's typed is more than a line (⇧↩ adds one), a title
 * (generated if left blank), the description, a priority, who's making it and what it makes. While Just me's on (only the
 * board's ⋯ turns it on), it says so, its × turning it off.
 */
export function NewChat({ state, target, initialText, autoSubmit, files, onAddFiles, onRemoveFile, onContinue, onTargetChange, onSubmit, onOpenSettings, suggestion }: NewChatProps) {
  const setDefaultModel = useSetDefaultModel();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { dropProps, dragging } = useFileDrop(onAddFiles, setError);
  const project = state.projects.find((p) => p.id === target.projectId);
  const justMe = useIncognito(project?.id) ? project : undefined;
  // Opened by its arrows (folded by them too, unless what's typed is more than a line).
  const [arrowsOpen, setArrowsOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<Priority | undefined>(undefined);
  const [kind, setKind] = useState<Kind>("run");
  const [every, setEvery] = useState<Every>("day");

  // What's typed, for the place the page is for: kept for it until it's sent (newChatDrafts.ts), so it's there again when
  // the page shows for it, after a restart too. Not a message the page sends as it opens: that one wasn't typed.
  const key = autoSubmit ? null : draftKey(target);
  const [text, setText] = useState(() => initialText ?? (key ? draftOf(key) : ""));
  const [typedFor, setTypedFor] = useState(key);
  if (key !== typedFor) {
    setTypedFor(key);
    setText(key ? draftOf(key) : "");
    setError(null);
    setTitle("");
    setPriority(undefined);
    setKind("run");
    setArrowsOpen(false);
  }
  // Opened out, everything shown (its title, description and every choice): by its arrows, or while what's typed is more
  // than a line.
  const multiline = text.includes("\n");
  const open = arrowsOpen || multiline;
  // Opening out, its description eases from the height it had; else it's as tall as its text at once.
  const area = useRef<HTMLDivElement>(null);
  const was = useRef({ open, height: 0 });
  useLayoutEffect(() => {
    const textarea = area.current?.querySelector("textarea");
    if (!textarea) return;
    const height = textarea.getBoundingClientRect().height;
    const from = `${was.current.height}px`;
    if (open && !was.current.open) textarea.animate([{ height: from, minHeight: from }, { height: `${height}px`, minHeight: `${height}px` }], { duration: OPEN_MS, easing: "ease" });
    was.current = { open, height };
  });
  // Picked in the box opened out; else Run mode.
  const making: Kind = open ? kind : "run";
  // Just me, while it's on: right by Send one line; opened out, left of what it makes.
  const justMePill = justMe && <JustMe onOff={() => setIncognito(justMe.id, false)} />;
  const type = (typed: string) => {
    setText(typed);
    if (key) setDraft(key, typed);
  };

  /** Makes it as `how` says (⌘↩: Backlog), then the box is as it was. */
  const send = (how: Kind) => async (typed: string) => {
    setBusy(true);
    setError(null);
    const task = { title: title.trim(), priority, visibility: justMe ? "private" : "shared" } as const;
    try {
      await onSubmit(target, typed, how === "recurring" ? { ...task, kind: how, every } : { ...task, kind: how });
      // Just me is for the one task: sent, it's off again.
      if (justMe) setIncognito(justMe.id, false);
      setTitle("");
      setPriority(undefined);
      setKind("run");
      setArrowsOpen(false);
    } catch (err) {
      setError(errorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="new-chat" {...dropProps}>
      <div className="new-chat-box" ref={area}>
        <Composer
          placeholder={making === "reviewer" ? "What it checks on each pull request" : "Describe a task"}
          busy={busy}
          error={error}
          onClearError={() => setError(null)}
          text={text}
          onTextChange={type}
          autoSubmit={autoSubmit}
          files={files}
          onRemoveFile={onRemoveFile}
          dropping={dragging}
          suggestion={suggestion}
          head={open && <input className="composer-title" aria-label="Title" value={title} placeholder="Title, generated if blank" onChange={(e) => setTitle(e.target.value)} />}
          props={
            open && (
              <>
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
                <span className="pill static" aria-label="Made by you">
                  <Avatar name={state.cloud.me?.name ?? "You"} />
                  <span className="pill-label">You</span>
                </span>
                {/* What it makes, right by Send (How often, a recurring task's, before it; Just me, while it's on, before them). */}
                <span className="composer-makes">
                  {justMePill}
                  {making === "recurring" && (
                    <Picker label="How often" picked="shade" value={every} options={Object.entries(EVERY).map(([value, label]) => ({ value, label }))} onChange={(value) => isEvery(value) && setEvery(value)} />
                  )}
                  <Picker
                    label="Makes"
                    picked="shade"
                    icon={KIND[making].icon}
                    value={making}
                    // Its keys by each: ↩ makes what's picked; ⌘↩ adds it to Backlog, whatever's picked.
                    options={Object.entries(KIND).map(([value, k]) => ({ value, ...k, keys: value === making ? "↩" : value === "backlog" ? "⌘↩" : undefined }))}
                    onChange={(value) => isKind(value) && setKind(value)}
                  />
                </span>
              </>
            )
          }
          beside={!open && justMePill}
          // Picking one here makes it the default, as in Settings.
          trailing={
            <>
              <ModelPicker onChange={setDefaultModel} onOpenSettings={onOpenSettings} />
              <PermissionPicker />
            </>
          }
          onSubmit={send(making)}
          // ⌘↩ adds it to Backlog, whatever's picked in the box.
          onSubmitAlt={send("backlog")}
        >
          <Tip label={open ? "Fewer details" : "Title, priority and more  ⇧↩"}>
            <button type="button" className="icon-button composer-more" aria-label={open ? "Fewer details" : "More details"} aria-expanded={open} disabled={multiline} onClick={() => setArrowsOpen(!open)}>
              {open ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          </Tip>
          {/* Its project's worktrees, each task's with the branches it started under it; a new one by default. */}
          <Picker
            label="Worktree"
            icon={<GitBranch size={14} />}
            value={target.worktreePath ?? NEW_WORKTREE}
            options={[
              ...(project?.worktrees ?? [])
                .filter((w) => !w.task)
                .flatMap((w) => [
                  { value: w.path, label: w.label, icon: <GitBranch size={14} /> },
                  ...(project?.worktrees ?? []).filter((b) => b.task === w.path).map((b) => ({ value: b.path, label: b.label, icon: <CornerDownRight size={14} /> })),
                ]),
              { value: NEW_WORKTREE, label: "New worktree", icon: <Plus size={14} /> },
            ]}
            onChange={(value) => {
              const moved = { projectId: target.projectId, worktreePath: value === NEW_WORKTREE ? null : value };
              if (key) moveDraft(key, draftKey(moved));
              onTargetChange(moved);
            }}
          />
        </Composer>
      </div>
      <div className="new-chat-under">
        <AgentChats target={target} onContinue={onContinue} />
      </div>
    </div>
  );
}

/** Just me, on (only the board's ⋯ turns it on): the next task kept from the team; its × shares it again. */
function JustMe({ onOff }: { onOff(): void }) {
  return (
    <span className="pill static just-me">
      <User size={14} />
      <span className="pill-label">Just me</span>
      <Tip label="Share it with your team">
        <button type="button" className="pill-remove" aria-label="Share it with your team" onClick={onOff}>
          <X size={12} />
        </button>
      </Tip>
    </span>
  );
}

/** The worktree's chats from other agents (Claude Code, Codex…), newest first, each to go on with in the new chat, attached. */
function AgentChats({ target, onContinue }: { target: Target; onContinue(thread: AgentThread): void }) {
  const found = useAgentThreads(target.worktreePath ? target.projectId : null);
  const chats = found.filter((t) => t.worktreePath === target.worktreePath);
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
