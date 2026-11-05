import { ChevronRight, GitBranch, Plus, SquarePen } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { AppState } from "../shared/types";
import type { View } from "./App";

interface SidebarProps {
  state: AppState;
  view: View;
  onNewChat(): void;
  onNewWorktree(projectId: string): void;
  onNewChatIn(projectId: string, worktreePath: string): void;
  onOpenThread(threadId: string): void;
}

const worktreeKey = (projectId: string, worktreePath: string) => `${projectId}\n${worktreePath}`;

export function Sidebar({ state, view, onNewChat, onNewWorktree, onNewChatIn, onOpenThread }: SidebarProps) {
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

  return (
    <nav className="sidebar">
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
                      (t) => t.projectId === project.id && t.worktreePath === worktree.path,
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
                              label={t.title}
                              selected={view.kind === "thread" && view.threadId === t.id}
                              onClick={() => onOpenThread(t.id)}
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
    </nav>
  );
}

interface RowProps {
  depth?: number;
  /** true/false: expanded/collapsed. null: no chevron, but keep its space. */
  chevron?: boolean | null;
  icon?: ReactNode;
  label: string;
  strong?: boolean;
  selected?: boolean;
  onClick?(): void;
  /** The "+" that appears on hover. */
  action?: { label: string; onClick(): void };
}

function Row({ depth = 0, chevron, icon, label, strong, selected, onClick, action }: RowProps) {
  return (
    <div className={`row depth-${depth}${selected ? " selected" : ""}`}>
      <button
        type="button"
        className="row-main"
        onClick={onClick}
        aria-expanded={typeof chevron === "boolean" ? chevron : undefined}
        aria-current={selected ? "true" : undefined}
      >
        {chevron !== undefined && (
          <span className="chevron">{chevron !== null && <ChevronRight size={12} className={chevron ? "open" : ""} />}</span>
        )}
        {icon}
        <span className={`label${strong ? " strong" : ""}`}>{label}</span>
      </button>
      {action && (
        <button type="button" className="row-action" title={action.label} aria-label={action.label} onClick={action.onClick}>
          <Plus size={14} />
        </button>
      )}
    </div>
  );
}
