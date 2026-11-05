import { ChevronDown, Folder, FolderPlus, GitBranch } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { AppState } from "../shared/types";
import { errorMessage } from "./api";
import { Composer } from "./Composer";
import { projectTarget, type Target } from "./target";

const ADD_PROJECT = "__add_project__";
const NEW_WORKTREE = "__new_worktree__";

interface NewChatProps {
  state: AppState;
  target: Target | null;
  onTargetChange(target: Target): void;
  onAddProject(): Promise<void>;
  onSubmit(target: Target, text: string): Promise<void>;
}

export function NewChat({ state, target, onTargetChange, onAddProject, onSubmit }: NewChatProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const project = state.projects.find((p) => p.id === target?.projectId);

  async function attempt(action: () => Promise<void>) {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
      throw err;
    }
  }
  const addProject = () => void attempt(onAddProject).catch(() => {});

  return (
    <div className="new-chat">
      <div className="new-chat-inner">
        <Composer
          placeholder="Describe a task"
          busy={busy}
          canSubmit={target !== null}
          onSubmit={async (text) => {
            if (!target) return;
            setBusy(true);
            try {
              await attempt(() => onSubmit(target, text));
            } finally {
              setBusy(false);
            }
          }}
        >
          {project ? (
            <Picker
              label="Project"
              icon={<Folder size={14} />}
              value={project.id}
              options={[
                ...state.projects.map((p) => ({ value: p.id, label: p.name })),
                { value: ADD_PROJECT, label: "Add project…" },
              ]}
              onChange={(value) => (value === ADD_PROJECT ? addProject() : onTargetChange(projectTarget(state, value)))}
            />
          ) : (
            <button type="button" className="pill" onClick={addProject}>
              <FolderPlus size={14} />
              Add project
            </button>
          )}
          {project && (
            <Picker
              label="Worktree"
              icon={<GitBranch size={14} />}
              value={target?.worktreePath ?? NEW_WORKTREE}
              options={[
                ...project.worktrees.map((w) => ({ value: w.path, label: w.label })),
                { value: NEW_WORKTREE, label: "New worktree" },
              ]}
              onChange={(value) =>
                onTargetChange({ projectId: project.id, worktreePath: value === NEW_WORKTREE ? null : value })
              }
            />
          )}
        </Composer>
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}

interface PickerProps {
  label: string;
  icon: ReactNode;
  value: string;
  options: { value: string; label: string }[];
  onChange(value: string): void;
}

/** A pill showing the current choice; a transparent native <select> on top opens the menu. */
function Picker({ label, icon, value, options, onChange }: PickerProps) {
  return (
    <span className="pill">
      {icon}
      <span className="pill-label">{options.find((o) => o.value === value)?.label}</span>
      <ChevronDown size={12} />
      <select className="pill-select" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </span>
  );
}
