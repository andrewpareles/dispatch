import { ArchiveRestore, Trash2, X } from "lucide-react";
import { Dialog } from "radix-ui";
import type { AppState } from "../shared/types";
import { AiSettings } from "./settings/AiSettings";
import { Tip } from "./Tip";

interface SettingsModalProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  state: AppState;
  onUnarchive(threadId: string): void;
  onDelete(threadId: string): void;
}

export function SettingsModal({ open, onOpenChange, state, onUnarchive, onDelete }: SettingsModalProps) {
  const archived = state.threads
    .filter((t) => t.archivedAt)
    .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
  const where = (projectId: string, worktreeLabel: string) =>
    [state.projects.find((p) => p.id === projectId)?.name, worktreeLabel].filter(Boolean).join(" › ");

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="modal" aria-describedby={undefined}>
          <header className="modal-header">
            <Dialog.Title className="modal-title">Settings</Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="icon-button" aria-label="Close">
                <X size={16} />
              </button>
            </Dialog.Close>
          </header>
          <AiSettings />
          <section className="modal-section">
            <h3>Archived chats</h3>
            {archived.length === 0 ? (
              <p className="empty">No archived chats</p>
            ) : (
              <ul className="archived">
                {archived.map((t) => (
                  <li key={t.id}>
                    <span className="label">{t.title}</span>
                    <span className="where">{where(t.projectId, t.worktreeLabel)}</span>
                    <Tip label="Unarchive">
                      <button type="button" className="icon-button" aria-label={`Unarchive ${t.title}`} onClick={() => onUnarchive(t.id)}>
                        <ArchiveRestore size={15} />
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
          </section>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
