import { ArchiveRestore, Package, Trash2, Undo2, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { AppState } from "../shared/types";
import { ChatSettings, ProviderSettings } from "./settings/AiSettings";
import { AppearanceSettings } from "./settings/AppearanceSettings";
import { BrowserSettings } from "./settings/BrowserSettings";
import { EditorSettings } from "./settings/EditorSettings";
import { ProjectSettings } from "./settings/ProjectSettings";
import { SkillsSettings } from "./settings/SkillsSettings";
import { NewProjectsSettings } from "./settings/NewProjectsSettings";
import { WorktreesSettings } from "./settings/WorktreesSettings";
import { Tip, TipIf } from "./Tip";

/** Settings' sections, in its sidebar's order. */
const SECTIONS = [
  { id: "providers", label: "Providers" },
  { id: "configurations", label: "Configurations" },
  { id: "skills", label: "Skills" },
  { id: "new-projects", label: "New projects" },
  { id: "worktree-folder", label: "Worktrees" },
  { id: "archived", label: "Closed chats" },
  { id: "worktrees", label: "Archived worktrees" },
] as const;

/** A section, or a project's ("project:<id>"), listed after them. */
export type SettingsSection = (typeof SECTIONS)[number]["id"] | `project:${string}`;

interface Section {
  id: SettingsSection;
  label: string;
  project?: boolean;
  content: ReactNode;
}

interface SettingsModalProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** The section shown; it stays put between openings. */
  section: SettingsSection;
  onSectionChange(section: SettingsSection): void;
  state: AppState;
  onUnarchive(threadId: string): void;
  onDelete(threadId: string): void;
  /** Puts an archived worktree back in the sidebar. */
  onRestoreWorktree(projectId: string, worktreePath: string): void;
  /** Deletes an archived worktree, once the user's sure. */
  onDeleteWorktree(projectId: string, worktreePath: string): void;
  onRenameProject(projectId: string, name: string): void;
  /** Resolves to why the folder can't be the project's, if it can't. */
  onSetProjectFolder(projectId: string, path?: string | null): Promise<string | undefined>;
}

export function SettingsModal({
  open,
  onOpenChange,
  section,
  onSectionChange,
  state,
  onUnarchive,
  onDelete,
  onRestoreWorktree,
  onDeleteWorktree,
  onRenameProject,
  onSetProjectFolder,
}: SettingsModalProps) {
  // A provider's sign-in typed but not connected: until it's connected or cancelled, Settings can't close.
  const [unsaved, setUnsaved] = useState(false);
  const archived = state.threads
    .filter((t) => t.archivedAt)
    .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
  const archivedWorktrees = state.projects.flatMap((project) => project.archived.map((worktree) => ({ project, worktree })));
  // Which project each is in, only when they're in more than one.
  const chatsProjects = new Set(archived.map((t) => t.projectId)).size > 1;
  const worktreesProjects = new Set(archivedWorktrees.map(({ project }) => project.id)).size > 1;
  const where = (projectId: string | null, worktreeLabel: string) =>
    [chatsProjects ? state.projects.find((p) => p.id === projectId)?.name : null, worktreeLabel].filter(Boolean).join(" › ");
  // A project that's gone shows the first section instead.
  const shown = section.startsWith("project:") && !state.projects.some((p) => `project:${p.id}` === section) ? "providers" : section;

  const sections: Section[] = [
    { id: "providers", label: "Providers", content: <ProviderSettings onUnsavedChange={setUnsaved} /> },
    {
      id: "configurations",
      label: "Configurations",
      content: (
        <>
          <ChatSettings />
          <AppearanceSettings />
          <BrowserSettings />
          <EditorSettings />
        </>
      ),
    },
    { id: "skills", label: "Skills", content: <SkillsSettings /> },
    { id: "new-projects", label: "New projects", content: <NewProjectsSettings /> },
    { id: "worktree-folder", label: "Worktrees", content: <WorktreesSettings /> },
    {
      id: "archived",
      label: "Closed chats",
      content:
        archived.length === 0 ? (
          <p className="empty">No closed chats</p>
        ) : (
          <ul className="archived">
            {archived.map((t) => (
              <li key={t.id}>
                <span className="label">{t.title}</span>
                <span className="where">{where(t.projectId, t.worktreeLabel)}</span>
                <Tip label="Reopen">
                  <button type="button" className="icon-button small" aria-label={`Reopen ${t.title}`} onClick={() => onUnarchive(t.id)}>
                    <Undo2 size={14} />
                  </button>
                </Tip>
                <Tip label="Delete">
                  <button type="button" className="icon-button small" aria-label={`Delete ${t.title}`} onClick={() => onDelete(t.id)}>
                    <Trash2 size={14} />
                  </button>
                </Tip>
              </li>
            ))}
          </ul>
        ),
    },
    {
      id: "worktrees",
      label: "Archived worktrees",
      content:
        archivedWorktrees.length === 0 ? (
          <p className="empty">No archived worktrees</p>
        ) : (
          <ul className="archived">
            {archivedWorktrees.map(({ project, worktree }) => (
              <li key={`${project.id}:${worktree.path}`}>
                <span className="label">{worktree.label}</span>
                {worktreesProjects && <span className="where">{project.name}</span>}
                <Tip label="Restore">
                  <button type="button" className="icon-button small" aria-label={`Restore ${worktree.label}`} onClick={() => onRestoreWorktree(project.id, worktree.path)}>
                    <ArchiveRestore size={14} />
                  </button>
                </Tip>
                <Tip label="Delete">
                  <button type="button" className="icon-button small" aria-label={`Delete ${worktree.label}`} onClick={() => onDeleteWorktree(project.id, worktree.path)}>
                    <Trash2 size={14} />
                  </button>
                </Tip>
              </li>
            ))}
          </ul>
        ),
    },
    ...state.projects.map(
      (p): Section => ({
        id: `project:${p.id}`,
        label: p.name,
        project: true,
        content: <ProjectSettings project={p} onRename={(name) => onRenameProject(p.id, name)} onSetFolder={(path) => onSetProjectFolder(p.id, path)} />,
      }),
    ),
  ];

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (next) return onOpenChange(true);
        // Escape, clicking outside and ✕ all end up here; with a sign-in unsaved, it's shown instead.
        if (unsaved) return onSectionChange("providers");
        onOpenChange(false);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="modal settings" aria-describedby={undefined}>
          <header className="modal-header">
            <Dialog.Title className="modal-title">Settings</Dialog.Title>
            <TipIf label={unsaved ? "Save or cancel your changes first" : undefined}>
              <Dialog.Close asChild>
                <button type="button" className="icon-button" aria-label="Close" aria-disabled={unsaved || undefined}>
                  <X size={16} />
                </button>
              </Dialog.Close>
            </TipIf>
          </header>
          <SettingsPage sections={sections} shown={shown} onShownChange={onSectionChange} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * Every section, one under the other in a page that scrolls, each at least half as tall as the page and a line between
 * them, beside a sidebar of them with the one in view chosen. Choosing one there scrolls to it, as does showing one (as
 * Settings opens, or for a project's Settings…), and it stays chosen until the page is scrolled from there.
 */
function SettingsPage({ sections, shown, onShownChange }: { sections: Section[]; shown: SettingsSection; onShownChange(section: SettingsSection): void }) {
  const page = useRef<HTMLDivElement>(null);
  // The section in view, as last scrolled to; another one shown is scrolled to.
  const inView = useRef<SettingsSection | null>(null);
  // The one last scrolled to here, and how far down the page that left it: while it's still there, it stays chosen (the
  // last few can't reach the page's top, where the one in view would be another).
  const scrolledTo = useRef<{ id: SettingsSection; top: number } | null>(null);
  const sectionAt = (view: HTMLElement, id: SettingsSection) => view.querySelector<HTMLElement>(`[data-section="${CSS.escape(id)}"]`);
  const topOf = (view: HTMLElement, el: HTMLElement) => el.getBoundingClientRect().top - view.getBoundingClientRect().top;
  const scrollTo = (id: SettingsSection) => {
    const view = page.current;
    const target = view && sectionAt(view, id);
    if (!view || !target) return;
    inView.current = id;
    view.scrollTop += topOf(view, target);
    scrolledTo.current = { id, top: topOf(view, target) };
  };
  useLayoutEffect(() => {
    if (shown !== inView.current) scrollTo(shown);
  }, [shown]);
  // The section across the page's middle (the last whose top is above it, not on it), or once it's scrolled to its end, the last.
  const onScroll = () => {
    const view = page.current;
    if (!view) return;
    const pinned = scrolledTo.current && sectionAt(view, scrolledTo.current.id);
    if (pinned && Math.abs(topOf(view, pinned) - scrolledTo.current!.top) < 1) return;
    scrolledTo.current = null;
    const end = view.scrollTop >= view.scrollHeight - view.clientHeight - 1;
    const line = view.getBoundingClientRect().top + (end ? view.clientHeight : view.clientHeight / 2);
    let current = sections[0].id;
    for (const el of view.querySelectorAll<HTMLElement>("[data-section]")) if (el.getBoundingClientRect().top < line) current = el.dataset.section as SettingsSection;
    if (current === inView.current) return;
    inView.current = current;
    onShownChange(current);
  };

  return (
    <div className="settings-body">
      <nav className="settings-nav" aria-label="Sections">
        {sections.map((s, i) => (
          <Fragment key={s.id}>
            {s.project && !sections[i - 1]?.project && <span className="settings-nav-label">Projects</span>}
            <button
              type="button"
              className="settings-nav-item"
              data-state={s.id === shown ? "active" : "inactive"}
              aria-current={s.id === shown || undefined}
              onClick={() => {
                scrollTo(s.id);
                onShownChange(s.id);
              }}
            >
              {s.project && <Package size={14} />}
              <span className="label">{s.label}</span>
            </button>
          </Fragment>
        ))}
      </nav>
      <div className="settings-page" ref={page} onScroll={onScroll}>
        {sections.map((s) => (
          <section key={s.id} className="settings-section" data-section={s.id} data-state={s.id === shown ? "active" : "inactive"} aria-label={s.label}>
            {s.content}
          </section>
        ))}
      </div>
    </div>
  );
}
