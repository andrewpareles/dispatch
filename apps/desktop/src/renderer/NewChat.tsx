import type { FileUIPart } from "ai";
import { CircleDashed, CornerDownRight, Folder, GitBranch, Maximize2, Minimize2, Play, Plus, Repeat, Search, User, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PRIORITIES, type AgentThread, type AppState, type Every, type Priority, type Project, type Visibility } from "../shared/types";
import { AgentIcon } from "./AgentIcon";
import { errorMessage } from "./api";
import { useFileDrop } from "./attachments";
import { agentKey } from "./ChatTabs";
import { Composer } from "./Composer";
import { setIncognito, useIncognito } from "./incognito";
import { ModelPicker } from "./ModelPicker";
import { draftKey, draftOf, moveDraft, setDraft } from "./newChatDrafts";
import { askNewProject, useNewProjectMenu } from "./newProject";
import { PermissionPicker } from "./PermissionPicker";
import { Picker } from "./Picker";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { useAgentThreads, useSetDefaultModel } from "./queries";
import { PillMenu, type MenuEntry } from "./RightClickMenu";
import type { Target } from "./target";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";

const NEW_WORKTREE = "__new_worktree__";
/** How long the box takes to open out (styles.css: its title and choices growing in as long). */
const OPEN_MS = 200;

type Kind = "run" | "backlog" | "reviewer" | "recurring";
const KIND: Record<Kind, { label: string; icon: ReactNode }> = {
  run: { label: "Run mode", icon: <Play size={14} /> },
  backlog: { label: "Backlog", icon: <CircleDashed size={14} /> },
  reviewer: { label: "PR reviewer", icon: <Search size={14} /> },
  recurring: { label: "Recurring", icon: <Repeat size={14} /> },
};
const isKind = (value: string): value is Kind => Object.hasOwn(KIND, value);
export const EVERY: Record<Every, string> = { hour: "Every hour", day: "Every day", week: "Every week" };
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
  /** On every project's board, its project picker, right of the worktree's: the target's project, or no project. */
  projectPicker?: boolean;
  onSubmit: (target: Target, text: string, task: NewTask) => Promise<void>;
  onOpenSettings: () => void;
  suggestion: ReactNode;
}

/**
 * The box at the bottom of every board, the same on each, that makes a task: one line at first (↩ runs it, ⌘↩ adds it to
 * Backlog); opened out, by the arrows at its bottom left or while what's typed is more than a line (⇧↩ adds one), a title
 * (generated if left blank), the description, a priority, who's making it and what it makes. While Just me's on (only the
 * board's ⋯ turns it on), it says so, its × turning it off.
 */
export function NewChat({ state, target, send, files, onAddFiles, onRemoveFile, onContinue, onTargetChange, projectPicker = false, onSubmit, onOpenSettings, suggestion }: NewChatProps) {
  const setDefaultModel = useSetDefaultModel();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { dropProps, dragging } = useFileDrop(onAddFiles, setError);
  const project = state.projects.find((p) => p.id === target.projectId);
  // Just me, only where a task's shared at all (a project on GitHub).
  const justMe = useIncognito(project?.repo ? project.id : undefined) ? project : undefined;
  // Opened by its arrows (folded by them too, unless what's typed is more than a line).
  const [arrowsOpen, setArrowsOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<Priority | undefined>(undefined);
  const [kind, setKind] = useState<Kind>("run");
  const [every, setEvery] = useState<Every>("day");

  // What's typed, for the board's place (its project and worktree): kept for it till it's sent, there again when it shows
  // again (not a message the page sends as it opens: that one wasn't typed).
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
    setArrowsOpen(false);
  }
  // Opened out, everything shown (its title, description and every choice): by its arrows, or while what's typed is more
  // than a line.
  const multiline = text.includes("\n");
  const open = arrowsOpen || multiline;
  // Opened by the user (its arrows, or a second line typed): its title and choices grow in from nothing and its description
  // eases from the height it had. Anything else (another board's draft shown, coming back to one) is as it'll be at once. On
  // .new-chat-box: react-dropzone's ref on .new-chat would win over this one.
  const area = useRef<HTMLDivElement>(null);
  const was = useRef({ open, height: 0 });
  const opening = useRef(false);
  useLayoutEffect(() => {
    const box = area.current;
    const textarea = box?.querySelector("textarea");
    if (!box || !textarea) return;
    const height = textarea.getBoundingClientRect().height;
    if (open && !was.current.open && opening.current) {
      const ease = { duration: OPEN_MS, easing: "ease" };
      const from = `${was.current.height}px`;
      textarea.animate([{ height: from, minHeight: from }, { height: `${height}px`, minHeight: `${height}px` }], ease);
      for (const grown of box.querySelectorAll<HTMLElement>(".composer-head, .composer-props")) grown.animate([{ height: "0px", opacity: 0 }, { height: `${grown.offsetHeight}px`, opacity: 1 }], ease);
    }
    was.current = { open, height };
    opening.current = false;
  });
  const making: Kind = open ? kind : "run";
  // Just me, while it's on: right by Send one line; opened out, left of what it makes.
  const justMePill = justMe && <JustMe onOff={() => setIncognito(justMe.id, false)} />;
  /** Another place picked for it (a worktree, or a project on every project's board): what's typed goes with it. */
  const move = (moved: Target) => {
    if (key) moveDraft(key, draftKey(moved));
    onTargetChange(moved);
  };
  const type = (typed: string) => {
    if (!open && typed.includes("\n")) opening.current = true;
    setText(typed);
    if (key) setDraft(key, typed);
  };

  /** Makes it as `how` says, then the box is as it was. Just me is for the one task: sent, it's off again. */
  const submit = (how: Kind) => async (typed: string) => {
    setBusy(true);
    setError(null);
    type("");
    const task = { title: title.trim(), visibility: justMe ? "private" : "shared", ...(priority && { priority }) } as const;
    try {
      await onSubmit(target, typed, how === "recurring" ? { ...task, kind: how, every } : { ...task, kind: how });
      if (justMe) setIncognito(justMe.id, false);
      setTitle("");
      setPriority(undefined);
      setKind("run");
      setArrowsOpen(false);
    } catch (err) {
      type(typed);
      setError(errorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const worktrees = project?.worktrees ?? [];
  return (
    <div className="new-chat" {...dropProps}>
      <div
        className="new-chat-box"
        ref={area}
        onKeyDownCapture={(e) => {
          if (open || e.key !== "Enter" || !e.shiftKey || text || !(e.target instanceof HTMLTextAreaElement)) return;
          // Folded with nothing typed: ⇧↩ opens it out, putting no blank line in. Opened out, it's a new line, as anywhere.
          e.preventDefault();
          opening.current = true;
          setArrowsOpen(true);
        }}
      >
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
          head={open && <input className="composer-title" aria-label="Title" value={title} placeholder="Task name, generated if blank" onChange={(e) => setTitle(e.target.value)} />}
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
                    options={Object.entries(KIND).map(([value, k]) => ({ value, ...k, ...(value === making ? { keys: "↩" } : value === "backlog" ? { keys: "⌘↩" } : {}) }))}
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
          onSubmit={submit(making)}
          onSubmitAlt={submit("backlog")}
        >
          <Tip label={open ? "Collapse" : <>Expand<span className="tip-keys">⇧↩</span></>}>
            <button
              type="button"
              className="icon-button composer-more"
              aria-label={open ? "Collapse" : "Expand"}
              aria-expanded={open}
              disabled={multiline}
              // The cursor stays in the description.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                opening.current = !open;
                setArrowsOpen(!open);
                area.current?.querySelector("textarea")?.focus();
              }}
            >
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
            onChange={(value) => move({ projectId: target.projectId, worktreePath: value === NEW_WORKTREE ? null : value })}
          />
          {projectPicker && <ProjectPicker projects={state.projects} target={target} onPick={move} />}
        </Composer>
      </div>
      <div className="new-chat-under">
        <AgentChats target={target} onContinue={onContinue} />
      </div>
    </div>
  );
}

/**
 * On every project's board, where what's sent goes: a project, No project, or New project, whose menu (the sidebar's +'s)
 * opens beside it; what's chosen there the sidebar does, as from its own.
 */
function ProjectPicker({ projects, target, onPick }: { projects: Project[]; target: Target; onPick: (target: Target) => void }) {
  const newProject = useNewProjectMenu(askNewProject);
  const picked = projects.find((p) => p.id === target.projectId) ?? null;
  const pick = (projectId: string | null) => () => onPick({ projectId, worktreePath: null });
  return (
    <PillMenu
      label="Project"
      icon={picked ? <Folder size={14} /> : <X size={14} />}
      text={picked?.name ?? "No project"}
      onOpenChange={newProject.onOpenChange}
      entries={[
        ...projects.map((p): MenuEntry => ({ label: p.name, icon: <Folder size={14} />, checked: p === picked, run: pick(p.id) })),
        { label: "No project", icon: <X size={14} />, checked: picked === null, run: pick(null) },
        { label: "New project", icon: <Plus size={14} />, submenu: newProject.entries },
      ]}
    />
  );
}

function JustMe({ onOff }: { onOff: () => void }) {
  return (
    <span className="pill static just-me">
      <User size={14} />
      <span className="pill-label">Just me</span>
      <button type="button" className="pill-remove" aria-label="Turn off Just me" onClick={onOff}>
        <X size={12} />
      </button>
    </span>
  );
}

function AgentChats({ target, onContinue }: { target: Target; onContinue: (thread: AgentThread) => void }) {
  const chats = useAgentThreads(target.worktreePath ? target.projectId : null).filter((t) => t.worktreePath === target.worktreePath);
  if (chats.length === 0) return null;
  return (
    <div className="new-chat-agents">
      <p className="section-label new-chat-agents-head">Or, continue these in Void</p>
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
