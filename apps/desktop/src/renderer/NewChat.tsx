import { ChevronDown, Folder, FolderPlus, GitBranch } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { AppState, Suggestion } from "../shared/types";
import { errorMessage } from "./api";
import { Composer } from "./Composer";
import { projectTarget, type Target } from "./target";

const CHOOSE_FOLDER = "__choose_folder__";
const SUGGESTED = "suggested:";
const NEW_WORKTREE = "__new_worktree__";

interface NewChatProps {
  state: AppState;
  suggestions: Suggestion[];
  target: Target | null;
  onTargetChange(target: Target): void;
  /** Adds the repo at `path`, or asks for a folder. */
  onAddProject(path?: string): Promise<void>;
  onSubmit(target: Target, text: string): Promise<void>;
}

export function NewChat({ state, suggestions, target, onTargetChange, onAddProject, onSubmit }: NewChatProps) {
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
  const addProject = (path?: string) => void attempt(() => onAddProject(path)).catch(() => {});

  const pickProject = (value: string) => {
    if (value === CHOOSE_FOLDER) addProject();
    else if (value.startsWith(SUGGESTED)) addProject(value.slice(SUGGESTED.length));
    else onTargetChange(projectTarget(state, value));
  };
  const addOptions = (
    <>
      <option value={CHOOSE_FOLDER}>Choose folder…</option>
      {suggestions.length > 0 && (
        <optgroup label="Suggested">
          {suggestions.map((s) => (
            <option key={s.path} value={SUGGESTED + s.path}>
              {s.label}
            </option>
          ))}
        </optgroup>
      )}
    </>
  );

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
            <Picker label="Project" icon={<Folder size={14} />} display={project.name} value={project.id} onChange={pickProject}>
              {state.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              {addOptions}
            </Picker>
          ) : suggestions.length > 0 ? (
            <Picker label="Project" icon={<FolderPlus size={14} />} display="Add project" value="" onChange={pickProject}>
              <option value="" disabled hidden>
                Add project
              </option>
              {addOptions}
            </Picker>
          ) : (
            <button type="button" className="pill" onClick={() => addProject()}>
              <FolderPlus size={14} />
              Add project
            </button>
          )}
          {project && (
            <Picker
              label="Worktree"
              icon={<GitBranch size={14} />}
              display={project.worktrees.find((w) => w.path === target?.worktreePath)?.label ?? "New worktree"}
              value={target?.worktreePath ?? NEW_WORKTREE}
              onChange={(value) =>
                onTargetChange({ projectId: project.id, worktreePath: value === NEW_WORKTREE ? null : value })
              }
            >
              {project.worktrees.map((w) => (
                <option key={w.path} value={w.path}>
                  {w.label}
                </option>
              ))}
              <option value={NEW_WORKTREE}>New worktree</option>
            </Picker>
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
  display: string;
  value: string;
  onChange(value: string): void;
  children: ReactNode;
}

/** A pill showing the current choice; a transparent native <select> on top opens the menu. */
function Picker({ label, icon, display, value, onChange, children }: PickerProps) {
  return (
    <span className="pill">
      {icon}
      <span className="pill-label">{display}</span>
      <ChevronDown size={12} />
      <select className="pill-select" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
    </span>
  );
}
