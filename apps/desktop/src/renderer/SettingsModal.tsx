import { ArchiveRestore, Package, Trash2, Undo2, X } from "lucide-react";
import { Dialog, Tabs } from "radix-ui";
import { useState } from "react";
import type { AppState, Provider } from "../shared/types";
import { ApiKeySettings, ChatSettings } from "./settings/AiSettings";
import { AppearanceSettings } from "./settings/AppearanceSettings";
import { BrowserSettings } from "./settings/BrowserSettings";
import { ProjectSettings } from "./settings/ProjectSettings";
import { SkillsSettings } from "./settings/SkillsSettings";
import { Tip, TipIf } from "./Tip";

/** Settings' sections, in its sidebar's order. */
const SECTIONS = [
  { id: "keys", label: "API keys" },
  { id: "chat", label: "Chat" },
  { id: "skills", label: "Skills" },
  { id: "appearance", label: "Appearance" },
  { id: "browser", label: "Browser" },
  { id: "archived", label: "Closed chats" },
  { id: "worktrees", label: "Archived worktrees" },
] as const;

/** A section, or a project's ("project:<id>"), listed after them. */
export type SettingsSection = (typeof SECTIONS)[number]["id"] | `project:${string}`;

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
  onRenameProject,
  onSetProjectFolder,
}: SettingsModalProps) {
  // API keys typed but not saved: until each is saved or cancelled, Settings can't close.
  const [drafts, setDrafts] = useState<Partial<Record<Provider, string>>>({});
  const unsaved = Object.values(drafts).some((draft) => draft?.trim());
  const archived = state.threads
    .filter((t) => t.archivedAt)
    .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
  const archivedWorktrees = state.projects.flatMap((project) => project.archived.map((worktree) => ({ project, worktree })));
  const where = (projectId: string | null, worktreeLabel: string) =>
    [state.projects.find((p) => p.id === projectId)?.name, worktreeLabel].filter(Boolean).join(" › ");
  // A project that's gone shows the first section instead.
  const shown = section.startsWith("project:") && !state.projects.some((p) => `project:${p.id}` === section) ? "keys" : section;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (next) return onOpenChange(true);
        // Escape, clicking outside and ✕ all end up here; with a key unsaved, it's shown instead.
        if (unsaved) return onSectionChange("keys");
        setDrafts({});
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
          <Tabs.Root
            className="settings-body"
            orientation="vertical"
            value={shown}
            onValueChange={(value) => onSectionChange(value as SettingsSection)}
          >
            <Tabs.List className="settings-nav" aria-label="Sections">
              {SECTIONS.map((s) => (
                <Tabs.Trigger key={s.id} value={s.id} className="settings-nav-item">
                  <span className="label">{s.label}</span>
                </Tabs.Trigger>
              ))}
              {state.projects.length > 0 && <span className="settings-nav-label">Projects</span>}
              {state.projects.map((p) => (
                <Tabs.Trigger key={p.id} value={`project:${p.id}`} className="settings-nav-item">
                  <Package size={14} />
                  <span className="label">{p.name}</span>
                </Tabs.Trigger>
              ))}
            </Tabs.List>
            {state.projects.map((p) => (
              <Tabs.Content key={p.id} value={`project:${p.id}`} className="settings-page">
                <ProjectSettings
                  project={p}
                  onRename={(name) => onRenameProject(p.id, name)}
                  onSetFolder={(path) => onSetProjectFolder(p.id, path)}
                />
              </Tabs.Content>
            ))}
            <Tabs.Content value="keys" className="settings-page">
              <ApiKeySettings drafts={drafts} onDraftChange={(provider, draft) => setDrafts((current) => ({ ...current, [provider]: draft }))} />
            </Tabs.Content>
            <Tabs.Content value="chat" className="settings-page">
              <ChatSettings />
            </Tabs.Content>
            <Tabs.Content value="skills" className="settings-page">
              <SkillsSettings />
            </Tabs.Content>
            <Tabs.Content value="appearance" className="settings-page">
              <AppearanceSettings />
            </Tabs.Content>
            <Tabs.Content value="browser" className="settings-page">
              <BrowserSettings />
            </Tabs.Content>
            <Tabs.Content value="archived" className="settings-page">
              {archived.length === 0 ? (
                <p className="empty">No closed chats</p>
              ) : (
                <ul className="archived">
                  {archived.map((t) => (
                    <li key={t.id}>
                      <span className="label">{t.title}</span>
                      <span className="where">{where(t.projectId, t.worktreeLabel)}</span>
                      <Tip label="Reopen">
                        <button type="button" className="icon-button" aria-label={`Reopen ${t.title}`} onClick={() => onUnarchive(t.id)}>
                          <Undo2 size={15} />
                        </button>
                      </Tip>
                      <Tip label="Delete">
                        <button type="button" className="icon-button" aria-label={`Delete ${t.title}`} onClick={() => onDelete(t.id)}>
                          <Trash2 size={15} />
                        </button>
                      </Tip>
                    </li>
                  ))}
                </ul>
              )}
            </Tabs.Content>
            <Tabs.Content value="worktrees" className="settings-page">
              {archivedWorktrees.length === 0 ? (
                <p className="empty">No archived worktrees</p>
              ) : (
                <ul className="archived">
                  {archivedWorktrees.map(({ project, worktree }) => (
                    <li key={worktree.path}>
                      <span className="label">{worktree.label}</span>
                      <span className="where">{project.name}</span>
                      <Tip label="Restore">
                        <button
                          type="button"
                          className="icon-button"
                          aria-label={`Restore ${worktree.label}`}
                          onClick={() => onRestoreWorktree(project.id, worktree.path)}
                        >
                          <ArchiveRestore size={15} />
                        </button>
                      </Tip>
                    </li>
                  ))}
                </ul>
              )}
            </Tabs.Content>
          </Tabs.Root>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
