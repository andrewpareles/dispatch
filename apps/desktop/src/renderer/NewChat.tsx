import { Check, ChevronDown, Folder, FolderPlus, GitBranch } from "lucide-react";
import { Select } from "radix-ui";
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
  /** A message to start with, sent right away if `autoSubmit`. */
  initialText?: string;
  autoSubmit?: boolean;
  onTargetChange(target: Target): void;
  /** Adds the repo at `path`, or asks for a folder. */
  onAddProject(path?: string): Promise<void>;
  onSubmit(target: Target, text: string): Promise<void>;
}

export function NewChat({
  state,
  suggestions,
  target,
  initialText,
  autoSubmit,
  onTargetChange,
  onAddProject,
  onSubmit,
}: NewChatProps) {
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
  const addOptions = [{ value: CHOOSE_FOLDER, label: "Choose folder…" }];
  const suggested = [
    { label: "Suggested", options: suggestions.map((s) => ({ value: SUGGESTED + s.path, label: s.label })) },
  ];

  return (
    <div className="new-chat">
      <div className="new-chat-inner">
        <Composer
          placeholder="Describe a task"
          busy={busy}
          canSubmit={target !== null}
          initialText={initialText}
          autoSubmit={autoSubmit}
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
              options={[...state.projects.map((p) => ({ value: p.id, label: p.name })), ...addOptions]}
              groups={suggested}
              onChange={pickProject}
            />
          ) : suggestions.length > 0 ? (
            <Picker
              label="Project"
              icon={<FolderPlus size={14} />}
              value=""
              placeholder="Add project"
              options={addOptions}
              groups={suggested}
              onChange={pickProject}
            />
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

interface Option {
  value: string;
  label: string;
}

interface PickerProps {
  label: string;
  icon: ReactNode;
  value: string;
  placeholder?: string;
  options: Option[];
  groups?: { label: string; options: Option[] }[];
  onChange(value: string): void;
}

function Picker({ label, icon, value, placeholder, options, groups = [], onChange }: PickerProps) {
  return (
    <Select.Root value={value} onValueChange={onChange}>
      <Select.Trigger className="pill" aria-label={label}>
        {icon}
        <span className="pill-label">
          <Select.Value placeholder={placeholder} />
        </span>
        <Select.Icon>
          <ChevronDown size={12} />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content className="menu select-menu" position="popper" side="bottom" align="start" sideOffset={6}>
          <Select.Viewport>
            {options.map((o) => (
              <PickerItem key={o.value} {...o} />
            ))}
            {groups
              .filter((g) => g.options.length > 0)
              .map((g) => (
                <Select.Group key={g.label}>
                  <Select.Separator className="menu-separator" />
                  <Select.Label className="menu-label">{g.label}</Select.Label>
                  {g.options.map((o) => (
                    <PickerItem key={o.value} {...o} />
                  ))}
                </Select.Group>
              ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

function PickerItem({ value, label }: Option) {
  return (
    <Select.Item value={value} className="menu-item">
      <Select.ItemText>{label}</Select.ItemText>
      <Select.ItemIndicator className="menu-check">
        <Check size={12} />
      </Select.ItemIndicator>
    </Select.Item>
  );
}
