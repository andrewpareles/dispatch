import { ChevronRight, Ellipsis, GitBranch, Plus, Settings, SquarePen } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import type { AppState } from "../shared/types";
import type { View } from "./App";

interface SidebarProps {
  state: AppState;
  view: View;
  /** The chat whose name is being edited inline, if any. */
  renamingId: string | null;
  onNewChat(): void;
  onNewWorktree(projectId: string): void;
  onNewChatIn(projectId: string, worktreePath: string): void;
  onOpenThread(threadId: string): void;
  onRenameStart(threadId: string): void;
  onRename(threadId: string, title: string): void;
  onRenameCancel(): void;
  onThreadMenu(threadId: string): void;
  onOpenSettings(): void;
}

const worktreeKey = (projectId: string, worktreePath: string) => `${projectId}\n${worktreePath}`;

export function Sidebar(props: SidebarProps) {
  const { state, view, renamingId, onNewChat, onNewWorktree, onNewChatIn, onOpenThread } = props;
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const draft = view.kind === "new" ? view.target : null;
  const openThread = view.kind === "thread" ? state.threads.find((t) => t.id === view.threadId) : undefined;

  // Expand whatever holds the current selection (the draft or the open thread).
  const selectedProject = draft?.projectId ?? openThread?.projectId;
  const selectedWorktree = draft ? draft.worktreePath : openThread?.worktreePath;
  useEffect(() => {
    if (!selectedProject) return;
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.delete(selectedProject);
      if (selectedWorktree) next.delete(worktreeKey(selectedProject, selectedWorktree));
      return next.size === prev.size ? prev : next;
    });
  }, [selectedProject, selectedWorktree]);

  const toggle = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  // Double-click renames the chat the first click landed on. Opening a chat can remove a
  // draft row above it, shifting a different chat under the pointer before the second click.
  const firstClick = useRef<string | null>(null);
  const clickChat = (threadId: string, event: MouseEvent) => {
    if (event.detail >= 2 && firstClick.current) {
      props.onRenameStart(firstClick.current);
      firstClick.current = null;
    } else {
      firstClick.current = threadId;
      onOpenThread(threadId);
    }
  };

  return (
    <nav
      className="sidebar"
      onClickCapture={(e) => {
        if (!(e.target as Element).closest("[data-chat]")) firstClick.current = null;
      }}
    >
      <div className="titlebar" />
      <div className="sidebar-top">
        <Row
          icon={<SquarePen size={15} />}
          label="New chat"
          selected={view.kind === "new" && !draft}
          onClick={onNewChat}
        />
      </div>
      <div className="tree">
        {state.projects.map((project) => {
          const projectOpen = !collapsed.has(project.id);
          return (
            <div key={project.id} className="project">
              <Row
                chevron={projectOpen}
                label={project.name}
                strong
                onClick={() => toggle(project.id)}
                action={{ label: "New worktree", onClick: () => onNewWorktree(project.id) }}
              />
              {projectOpen && (
                <>
                  {draft?.projectId === project.id && draft.worktreePath === null && (
                    <Row depth={1} chevron={null} icon={<GitBranch size={14} />} label="New worktree" selected />
                  )}
                  {project.worktrees.map((worktree) => {
                    const key = worktreeKey(project.id, worktree.path);
                    const open = !collapsed.has(key);
                    const chats = state.threads.filter(
                      (t) => t.projectId === project.id && t.worktreePath === worktree.path && !t.archivedAt,
                    );
                    return (
                      <div key={worktree.path}>
                        <Row
                          depth={1}
                          chevron={open}
                          icon={<GitBranch size={14} />}
                          label={worktree.label}
                          onClick={() => toggle(key)}
                          action={{ label: "New chat", onClick: () => onNewChatIn(project.id, worktree.path) }}
                        />
                        {open && draft?.projectId === project.id && draft.worktreePath === worktree.path && (
                          <Row depth={2} label="New chat" selected />
                        )}
                        {open &&
                          chats.map((t) => (
                            <Row
                              key={t.id}
                              depth={2}
                              chat
                              label={t.title}
                              selected={view.kind === "thread" && view.threadId === t.id}
                              onClick={(e) => clickChat(t.id, e.nativeEvent)}
                              onContextMenu={() => props.onThreadMenu(t.id)}
                              editing={renamingId === t.id}
                              onEdit={(title) => props.onRename(t.id, title)}
                              onEditCancel={props.onRenameCancel}
                              action={{ label: "More", icon: <Ellipsis size={14} />, onClick: () => props.onThreadMenu(t.id) }}
                            />
                          ))}
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          );
        })}
      </div>
      <div className="sidebar-bottom">
        <Row icon={<Settings size={15} />} label="Settings" onClick={props.onOpenSettings} />
      </div>
    </nav>
  );
}

interface RowProps {
  depth?: number;
  /** Marks a chat row (see the double-click handling in Sidebar). */
  chat?: boolean;
  /** true/false: expanded/collapsed. null: no chevron, but keep its space. */
  chevron?: boolean | null;
  icon?: ReactNode;
  label: string;
  strong?: boolean;
  selected?: boolean;
  onClick?(event: ReactMouseEvent): void;
  onContextMenu?(): void;
  /** Show an input in place of the label; `onEdit` gets the new name, if it changed. */
  editing?: boolean;
  onEdit?(label: string): void;
  onEditCancel?(): void;
  /** The button that appears on hover ("+" unless an icon is given). */
  action?: { label: string; icon?: ReactNode; onClick(): void };
}

function Row(props: RowProps) {
  const { depth = 0, chevron, icon, label, strong, selected, action, editing } = props;
  return (
    <div
      className={`row depth-${depth}${selected ? " selected" : ""}`}
      data-chat={props.chat || undefined}
      onContextMenu={
        props.onContextMenu &&
        ((e) => {
          e.preventDefault();
          props.onContextMenu?.();
        })
      }
    >
      {editing ? (
        <div className="row-main">
          <RenameInput
            value={label}
            onDone={(next) => (next === null ? props.onEditCancel?.() : props.onEdit?.(next))}
          />
        </div>
      ) : (
        <button
          type="button"
          className="row-main"
          onClick={props.onClick}
          aria-expanded={typeof chevron === "boolean" ? chevron : undefined}
          aria-current={selected ? "true" : undefined}
        >
          {chevron !== undefined && (
            <span className="chevron">
              {chevron !== null && <ChevronRight size={12} className={chevron ? "open" : ""} />}
            </span>
          )}
          {icon}
          <span className={`label${strong ? " strong" : ""}`}>{label}</span>
        </button>
      )}
      {action && !editing && (
        <button type="button" className="row-action" title={action.label} aria-label={action.label} onClick={action.onClick}>
          {action.icon ?? <Plus size={14} />}
        </button>
      )}
    </div>
  );
}

/** Enter or clicking away saves; Escape cancels. Reports null when nothing changed. */
function RenameInput({ value, onDone }: { value: string; onDone(next: string | null): void }) {
  const finished = useRef(false);
  const finish = (raw: string | null) => {
    if (finished.current) return;
    finished.current = true;
    const next = raw?.replace(/\s+/g, " ").trim();
    onDone(next && next !== value ? next : null);
  };
  return (
    <input
      className="row-input"
      aria-label="Chat name"
      defaultValue={value}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(e.currentTarget.value);
        else if (e.key === "Escape") finish(null);
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}
