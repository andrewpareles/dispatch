import { ArchiveRestore, Trash2, X } from "lucide-react";
import { useEffect, useRef } from "react";
import type { AppState } from "../shared/types";
import { AiSettings } from "./settings/AiSettings";

interface SettingsModalProps {
  state: AppState;
  onClose(): void;
  onUnarchive(threadId: string): void;
  onDelete(threadId: string): void;
}

export function SettingsModal({ state, onClose, onUnarchive, onDelete }: SettingsModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const close = () => dialog.current?.close(); // fires "close", which calls onClose

  const archived = state.threads
    .filter((t) => t.archivedAt)
    .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
  const where = (projectId: string, worktreeLabel: string) =>
    [state.projects.find((p) => p.id === projectId)?.name, worktreeLabel].filter(Boolean).join(" › ");

  return (
    <dialog
      ref={dialog}
      className="modal"
      aria-labelledby="settings-title"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <header className="modal-header">
        <h2 id="settings-title">Settings</h2>
        <button type="button" className="icon-button" aria-label="Close" onClick={close}>
          <X size={16} />
        </button>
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
                <button type="button" className="icon-button" title="Unarchive" aria-label={`Unarchive ${t.title}`} onClick={() => onUnarchive(t.id)}>
                  <ArchiveRestore size={15} />
                </button>
                <button type="button" className="icon-button" title="Delete" aria-label={`Delete ${t.title}`} onClick={() => onDelete(t.id)}>
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </dialog>
  );
}
