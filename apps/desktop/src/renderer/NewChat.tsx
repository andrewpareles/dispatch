import type { FileUIPart } from "ai";
import { CircleDashed, CornerDownRight, GitBranch, Maximize2, Minimize2, Play, Plus, Repeat, Search, User, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PRIORITIES, type AgentThread, type AppState, type Every, type Priority, type Visibility } from "../shared/types";
import { AgentIcon } from "./AgentIcon";
import { errorMessage } from "./api";
import { useFileDrop } from "./attachments";
import { agentKey } from "./ChatTabs";
import { Composer } from "./Composer";
import { setIncognito, useIncognito } from "./incognito";
import { ModelPicker } from "./ModelPicker";
import { draftKey, draftOf, moveDraft, setDraft } from "./newChatDrafts";
import { PermissionPicker } from "./PermissionPicker";
import { Picker } from "./Picker";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { useAgentThreads, useSetDefaultModel } from "./queries";
import type { Target } from "./target";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";

const NEW_WORKTREE = "__new_worktree__";
/** How long the box opened out takes to fold back (styles.css, .composer-box.closing). */
const FOLD_MS = 200;

type Kind = "run" | "backlog" | "reviewer" | "recurring";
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
export type NewTask = { title: string; priority?: Priority; visibility: Visibility } & ({ kind: "run" | "backlog" | "reviewer" } | { kind: "recurring"; every: Every });

export const firstLine = (text: string) => text.replace(/\n[\s\S]*/, "").trim().slice(0, 80);

interface NewChatProps {
  state: AppState;
  /** Where it's typed: a project's board (or a worktree picked under it), or one of no project. */
  target: Target;
  /** A message sent as the box opens (so not a draft kept for the place); null, none. */
  send: string | null;
  files: FileUIPart[];
  onAddFiles: (files: FileUIPart[]) => void;
  onRemoveFile: (file: FileUIPart) => void;
  onContinue: (thread: AgentThread) => void;
  onTargetChange: (target: Target) => void;
  onSubmit: (target: Target, text: string, task: NewTask) => Promise<void>;
  onOpenSettings: () => void;
  suggestion: ReactNode;
}

/**
 * The box at the bottom of every board, the same on each, that makes a task: one line at first (↩ runs it, ⌘↩ adds it to
 * Backlog); ⇧↩ (a second line) or the arrows at its bottom left open it out to a title (left blank, the model names it), a
 * description, what it makes, a priority and who's making it. While Just me's on (only the board's ⋯ turns it on), it says
 * so, its × turning it off.
 */
export function NewChat({ state, target, send, files, onAddFiles, onRemoveFile, onContinue, onTargetChange, onSubmit, onOpenSettings, suggestion }: NewChatProps) {
  const setDefaultModel = useSetDefaultModel();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { dropProps, dragging } = useFileDrop(onAddFiles, setError);
  const project = state.projects.find((p) => p.id === target.projectId);
  const justMe = useIncognito(project?.id) ? project : undefined;
  const [open, setOpen] = useState(false);
  // Folding back: opened out still, till it's shrunk away.
  const [closing, setClosing] = useState(false);
  const fold = () => {
    setOpen(false);
    setClosing(true);
    window.setTimeout(() => setClosing(false), FOLD_MS);
  };
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<Priority | undefined>(undefined);
  const [kind, setKind] = useState<Kind>("run");
  const [every, setEvery] = useState<Every>("day");

  const key = send === null ? draftKey(target) : null;
  const [text, setText] = useState(() => send ?? (key ? draftOf(key) : ""));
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
  const opened = open || closing;
  // Its description grows and shrinks with its text eased (a line typed, ⇧↩'s), not at once: from the height it had. On
  // .new-chat-box: react-dropzone's ref on .new-chat would win over this one.
  const area = useRef<HTMLDivElement>(null);
  const height = useRef(0);
  useLayoutEffect(() => {
    const textarea = area.current?.querySelector("textarea");
    const to = textarea?.getBoundingClientRect().height ?? 0;
    if (textarea && height.current && height.current !== to) textarea.animate([{ height: `${height.current}px` }, { height: `${to}px` }], { duration: FOLD_MS, easing: "ease" });
    height.current = to;
  });
  const making: Kind = opened ? kind : "run";
  const type = (typed: string) => {
    if (typed.includes("\n") && !text.includes("\n")) setOpen(true);
    setText(typed);
    if (key) setDraft(key, typed);
  };

  /** Makes it as `how` says, then the box is as it was. Just me is for the one task: sent, it's off again. */
  const submit = (how: Kind) => async (typed: string) => {
    setBusy(true);
    setError(null);
    const task = { title: title.trim(), visibility: justMe ? "private" : "shared", ...(priority && { priority }) } as const;
    try {
      await onSubmit(target, typed, how === "recurring" ? { ...task, kind: how, every } : { ...task, kind: how });
      if (justMe) setIncognito(justMe.id, false);
      setTitle("");
      setPriority(undefined);
      setKind("run");
      fold();
    } catch (err) {
      setError(errorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const worktrees = project?.worktrees ?? [];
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
          autoSubmit={send !== null}
          files={files}
          onRemoveFile={onRemoveFile}
          dropping={dragging}
          suggestion={suggestion}
          closing={closing && !open}
          head={opened && <input className="composer-title" aria-label="Title" value={title} placeholder="Title, or AI will name it" onChange={(e) => setTitle(e.target.value)} />}
          props={
            opened && (
              <>
                <Picker
                  label="Makes"
                  picked="shade"
                  icon={KIND[making].icon}
                  value={making}
                  // Its keys by each: ↩ makes what's picked; ⌘↩ adds it to Backlog, whatever's picked.
                  options={Object.entries(KIND).map(([value, k]) => ({ value, ...k, ...(value === making ? { keys: "↩" } : value === "backlog" ? { keys: "⌘↩" } : {}) }))}
                  onChange={(value) => isKind(value) && setKind(value)}
                />
                {making === "recurring" && (
                  <Picker label="How often" picked="shade" value={every} options={Object.entries(EVERY).map(([value, label]) => ({ value, label }))} onChange={(value) => isEvery(value) && setEvery(value)} />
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
                <span className="pill static" aria-label="Made by you">
                  <Avatar name={state.cloud.me?.name ?? "You"} />
                  <span className="pill-label">You</span>
                </span>
              </>
            )
          }
          beside={justMe && <JustMe onOff={() => setIncognito(justMe.id, false)} />}
          // Picking one here makes it the default, as in Settings.
          trailing={
            <>
              <ModelPicker onChange={setDefaultModel} onOpenSettings={onOpenSettings} />
              <PermissionPicker />
            </>
          }
          onSubmit={submit(making)}
          onSubmitAlt={submit("backlog")}
        >
          <Tip label={open ? "Fewer details" : "Title, priority and more  ⇧↩"}>
            <button type="button" className="icon-button composer-more" aria-label={open ? "Fewer details" : "More details"} aria-expanded={open} onClick={() => (open ? fold() : setOpen(true))}>
              {open ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          </Tip>
          <Picker
            label="Worktree"
            icon={<GitBranch size={14} />}
            value={target.worktreePath ?? NEW_WORKTREE}
            options={[
              ...worktrees
                .filter((w) => !w.task)
                .flatMap((w) => [
                  { value: w.path, label: w.label, icon: <GitBranch size={14} /> },
                  ...worktrees.filter((b) => b.task === w.path).map((b) => ({ value: b.path, label: b.label, icon: <CornerDownRight size={14} /> })),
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

function JustMe({ onOff }: { onOff: () => void }) {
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

function AgentChats({ target, onContinue }: { target: Target; onContinue: (thread: AgentThread) => void }) {
  const chats = useAgentThreads(target.worktreePath ? target.projectId : null).filter((t) => t.worktreePath === target.worktreePath);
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
