import { ArchiveRestore, ArrowLeft, Package, Trash2, Undo2 } from "lucide-react";
import { Dialog, VisuallyHidden } from "radix-ui";
import { lazy, Suspense, useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { AppState } from "../shared/types";
import { AccountSettings } from "./settings/AccountSettings";
import { ShareSettings } from "./settings/ShareSettings";
import { ChatSettings, ProviderSettings } from "./settings/AiSettings";
import { AppearanceSettings } from "./settings/AppearanceSettings";
import { BrowserSettings } from "./settings/BrowserSettings";
import { PrivacySettings } from "./settings/PrivacySettings";
import { UpdateSettings } from "./settings/UpdateSettings";
import { ProjectSettings } from "./settings/ProjectSettings";
import { SkillsSettings } from "./settings/SkillsSettings";
import { ProjectsSettings } from "./settings/ProjectsSettings";
import { Tip, TipIf } from "./Tip";

const PluginsPage = lazy(() => import("./plugins/PluginsPage").then((m) => ({ default: m.PluginsPage })));

/** Settings' sections, in its sidebar's order. */
const SECTIONS = [
  { id: "account", label: "Account" },
  { id: "share", label: "Team" },
  { id: "providers", label: "Providers" },
  { id: "plugins", label: "Plugins" },
  { id: "configurations", label: "Configurations" },
  { id: "skills", label: "Skills" },
  { id: "archived", label: "Closed chats" },
  { id: "worktrees", label: "Archived worktrees" },
  { id: "projects", label: "New projects" },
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
  onOpenChange: (open: boolean) => void;
  /** The section shown; it stays put between openings. */
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  state: AppState;
  onUnarchive: (threadId: string) => void;
  onDelete: (threadId: string) => void;
  /** Puts an archived worktree back in the sidebar. */
  onRestoreWorktree: (projectId: string, worktreePath: string) => void;
  /** Deletes an archived worktree, once the user's sure. */
  onDeleteWorktree: (projectId: string, worktreePath: string) => void;
  onRenameProject: (projectId: string, name: string) => void;
  /** Resolves to why the folder can't be the project's, if it can't. */
  onSetProjectFolder: (projectId: string, path?: string | null) => Promise<string | undefined>;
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
  // While a provider's being connected, what Escape does instead of closing Settings: a step back out of that.
  const stepBack = useRef<(() => void) | null>(null);
  const onEscapeChange = useCallback((escape: (() => void) | null) => void (stepBack.current = escape), []);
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
    { id: "account", label: "Account", content: <AccountSettings /> },
    { id: "share", label: "Team", content: <ShareSettings cloud={state.cloud} /> },
    { id: "providers", label: "Providers", content: <ProviderSettings onUnsavedChange={setUnsaved} onEscapeChange={onEscapeChange} /> },
    {
      id: "plugins",
      label: "Plugins",
      content: (
        <Suspense fallback={null}>
          <PluginsPage inSettings />
        </Suspense>
      ),
    },
    {
      id: "configurations",
      label: "Configurations",
      content: (
        <>
          <ChatSettings />
          <AppearanceSettings />
          <BrowserSettings />
          <PrivacySettings />
          <UpdateSettings />
        </>
      ),
    },
    { id: "skills", label: "Skills", content: <SkillsSettings /> },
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
    // Then New projects, over each project's own.
    { id: "projects", label: "New projects", content: <ProjectsSettings /> },
    ...state.projects.map(
      (p): Section => ({
        id: `project:${p.id}`,
        label: p.name,
        project: true,
        content: <ProjectSettings project={p} onRename={(name) => onRenameProject(p.id, name)} onSetFolder={(path) => onSetProjectFolder(p.id, path)} />,
      }),
    ),
  ];

  // Its column as wide as the sidebar it's over (to a whole pixel, so what's beside it is on one), so the window's left side
  // stays put.
  const sidebar = open ? document.querySelector<HTMLElement>(".sidebar")?.getBoundingClientRect().width : undefined;
  const navWidth = sidebar ? Math.round(sidebar) : undefined;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (next) return onOpenChange(true);
        // Back ends up here, and Escape with no step back to take; with a sign-in unsaved, it's shown instead.
        if (unsaved) return onSectionChange("providers");
        onOpenChange(false);
      }}
    >
      <Dialog.Portal>
        <Dialog.Content
          className="page settings"
          aria-describedby={undefined}
          style={navWidth ? ({ "--page-nav-width": `${navWidth}px` } as CSSProperties) : undefined}
          onEscapeKeyDown={(e) => {
            if (!stepBack.current) return;
            e.preventDefault();
            stepBack.current();
          }}
        >
          <VisuallyHidden.Root asChild>
            <Dialog.Title>Settings</Dialog.Title>
          </VisuallyHidden.Root>
          <SettingsPage
            sections={sections}
            shown={shown}
            onShownChange={onSectionChange}
            back={
              <TipIf label={unsaved ? "Save or cancel your changes first" : undefined}>
                <Dialog.Close asChild>
                  <button type="button" className="page-back" aria-disabled={unsaved || undefined}>
                    <ArrowLeft size={14} />
                    <span className="label">Back</span>
                  </button>
                </Dialog.Close>
              </TipIf>
            }
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * How far down the page the line that picks the section in view is: a divider's height (ui.css's .divider), so one scrolled
 * to, its name at the page's top, is across it, and the one under it isn't.
 */
const LINE = 36;

/**
 * Every section, one under the other in a page that scrolls, each its name in a divider over its rows, beside a column of
 * them, Back at its top, with the one in view chosen. Choosing one there scrolls to it, as does showing one (as Settings
 * opens, or for a project's Settings…), and it stays chosen until the page is scrolled from there.
 */
function SettingsPage({
  sections,
  shown,
  onShownChange,
  back,
}: {
  sections: Section[];
  shown: SettingsSection;
  onShownChange: (section: SettingsSection) => void;
  back: ReactNode;
}) {
  const page = useRef<HTMLDivElement>(null);
  // The section in view, as last scrolled to; another one shown is scrolled to.
  const inView = useRef<SettingsSection | null>(null);
  // The one last scrolled to here, and how far down the page that left it: while it's still there, it stays chosen (the
  // last few can't reach the page's top, where the one in view would be another).
  const scrolledTo = useRef<{ id: SettingsSection; top: number; at: number } | null>(null);
  // And it's kept there as the sections change height (those over it still loading, as a project's Settings… opens at its
  // own), until something's done in the page, where then nothing moves but what's done.
  const keeping = useRef(false);
  const sectionAt = (view: HTMLElement, id: SettingsSection) => view.querySelector<HTMLElement>(`[data-section="${CSS.escape(id)}"]`);
  const topOf = (view: HTMLElement, el: HTMLElement) => el.getBoundingClientRect().top - view.getBoundingClientRect().top;
  // Its top just under the page's top fade, as far as the page goes: the page's scroll padding (styles.css), so none of it's
  // faded.
  const scrollTo = (id: SettingsSection) => {
    const view = page.current;
    const target = view && sectionAt(view, id);
    if (!view || !target) return;
    inView.current = id;
    view.scrollTop += topOf(view, target) - (parseFloat(getComputedStyle(view).scrollPaddingTop) || 0);
    // Where it is in the view, and down the page (which only changes as what's over it does).
    scrolledTo.current = { id, top: topOf(view, target), at: topOf(view, target) + view.scrollTop };
    keeping.current = true;
  };
  useLayoutEffect(() => {
    if (shown !== inView.current) scrollTo(shown);
  }, [shown]);
  const ids = sections.map((s) => s.id).join("\n");
  useLayoutEffect(() => {
    const view = page.current;
    if (!view) return;
    const keep = new ResizeObserver(() => keeping.current && scrolledTo.current && scrollTo(scrolledTo.current.id));
    for (const el of view.querySelectorAll("[data-section]")) keep.observe(el);
    return () => keep.disconnect();
  }, [ids]);
  // The section across the line a divider's height down the page: the last whose top is above it, not on it; or once it's
  // scrolled to its end, the last.
  const onScroll = () => {
    const view = page.current;
    if (!view) return;
    const pinned = scrolledTo.current && sectionAt(view, scrolledTo.current.id);
    // Moved down the page with nothing done in it: what's over it grew as it loaded (and the browser, keeping its place,
    // scrolled): put back, still chosen. The page scrolled any other way, the one in view's chosen, as below.
    if (pinned && keeping.current && Math.abs(topOf(view, pinned) + view.scrollTop - scrolledTo.current!.at) >= 1) {
      scrollTo(scrolledTo.current!.id);
      return;
    }
    if (pinned && Math.abs(topOf(view, pinned) - scrolledTo.current!.top) < 1) return;
    scrolledTo.current = null;
    const end = view.scrollTop >= view.scrollHeight - view.clientHeight - 1;
    const line = view.getBoundingClientRect().top + (end ? view.clientHeight : LINE);
    let current = sections[0].id;
    for (const el of view.querySelectorAll<HTMLElement>("[data-section]")) if (el.getBoundingClientRect().top < line) current = el.dataset.section as SettingsSection;
    if (current === inView.current) return;
    inView.current = current;
    onShownChange(current);
  };

  return (
    <>
      <nav className="page-nav settings-nav" aria-label="Sections">
        <div className="titlebar" />
        {back}
        {sections.map((s) => (
          <button
            key={s.id}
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
        ))}
      </nav>
      <div className="page-main">
        <div className="titlebar" />
        <div
          className="settings-page"
          ref={page}
          onScroll={onScroll}
          onPointerDown={() => (keeping.current = false)}
          onKeyDown={() => (keeping.current = false)}
          onWheel={() => (keeping.current = false)}
        >
          {sections.map((s) => (
            <section key={s.id} className="settings-section" data-section={s.id} data-state={s.id === shown ? "active" : "inactive"} aria-label={s.label}>
              <h2 className="divider">{s.label}</h2>
              {s.content}
            </section>
          ))}
        </div>
      </div>
    </>
  );
}
