import type { FileUIPart } from "ai";
import { CornerDownRight, GitBranch, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { AgentThread, AppState, Visibility } from "../shared/types";
import { AgentIcon } from "./AgentIcon";
import { errorMessage } from "./api";
import { useFileDrop } from "./attachments";
import { agentKey } from "./ChatTabs";
import { Composer } from "./Composer";
import { EyeToggle, lastVisibility, rememberVisibility } from "./Eye";
import { ModelPicker } from "./ModelPicker";
import { draftKey, draftOf, moveDraft, setDraft } from "./newChatDrafts";
import { PermissionPicker } from "./PermissionPicker";
import { Picker } from "./Picker";
import { useAgentThreads, useSetDefaultModel } from "./queries";
import type { Target } from "./target";

const NEW_WORKTREE = "__new_worktree__";

interface NewChatProps {
  state: AppState;
  target: Target | null;
  /** A message to start with, sent right away if `autoSubmit`. */
  initialText?: string;
  autoSubmit?: boolean;
  /** Files to send with the message, e.g. another agent's chat to go on with. */
  files?: FileUIPart[];
  /** Files dropped anywhere on the page. */
  onAddFiles(files: FileUIPart[]): void;
  onRemoveFile(file: FileUIPart): void;
  /** Goes on with another agent's chat suggested here: it's attached. */
  onContinue(thread: AgentThread): void;
  onTargetChange(target: Target): void;
  /** Sends it, shared or kept on this Mac as the eye says (in a project). */
  onSubmit(target: Target, text: string, visibility?: Visibility): Promise<void>;
  /** ⌘Enter, on the Kanban: the task goes to Unassigned instead of starting. */
  onSubmitAlt?(target: Target, text: string, visibility?: Visibility): Promise<void>;
  onOpenSettings(): void;
  /** Floats over the input box: the task's next step, in a task. */
  suggestion?: ReactNode;
}

export function NewChat({
  state,
  target,
  initialText,
  autoSubmit,
  files,
  onAddFiles,
  onRemoveFile,
  onContinue,
  onTargetChange,
  onSubmit,
  onSubmitAlt,
  onOpenSettings,
  suggestion,
}: NewChatProps) {
  const setDefaultModel = useSetDefaultModel();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { dropProps, dragging } = useFileDrop(onAddFiles, setError);
  const project = state.projects.find((p) => p.id === target?.projectId);
  // The eye, in a project: as its last task was, at first shared; picked again, remembered for the next.
  const [visibility, setVisibility] = useState<Visibility>(() => (project ? lastVisibility(project.id) : "shared"));
  const [eyeFor, setEyeFor] = useState(project?.id);
  if (project?.id !== eyeFor) {
    setEyeFor(project?.id);
    setVisibility(project ? lastVisibility(project.id) : "shared");
  }
  const pickVisibility = (picked: Visibility) => {
    setVisibility(picked);
    if (project) rememberVisibility(project.id, picked);
  };

  // What's typed, for the place the page is for: kept for it until it's sent (newChatDrafts.ts), so it's there again when
  // the page shows for it, after a restart too. Not a message the page sends as it opens: that one wasn't typed.
  const key = target && !autoSubmit ? draftKey(target) : null;
  const [text, setText] = useState(() => initialText ?? (key ? draftOf(key) : ""));
  // The place it's for. The page shown for another: what's typed there, and no error from here (one picked on the page has
  // what was typed here already).
  const [typedFor, setTypedFor] = useState(key);
  if (key !== typedFor) {
    setTypedFor(key);
    setText(key ? draftOf(key) : "");
    setError(null);
  }
  const type = (typed: string) => {
    setText(typed);
    if (key) setDraft(key, typed);
  };
  /** Takes the page to a place picked on it, with what's typed. */
  const moveTo = (place: Target) => {
    if (key) moveDraft(key, draftKey(place));
    onTargetChange(place);
  };

  async function attempt(action: () => Promise<void>) {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
      throw err;
    }
  }
  // A new task (in a project, on its Kanban) has the eye; a chat in a task's worktree goes as its task does.
  const newTask = !!project && target?.worktreePath === null;
  /** Sends what's typed one way or the other, the box waiting while it goes. */
  const send = (how: NonNullable<NewChatProps["onSubmitAlt"]>) => async (text: string) => {
    if (!target) return;
    setBusy(true);
    try {
      await attempt(() => how(target, text, newTask ? visibility : undefined));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="new-chat" {...dropProps}>
      <div className="new-chat-box">
        <Composer
          placeholder="Describe a task"
          busy={busy}
          error={error}
          onClearError={() => setError(null)}
          canSubmit={target !== null}
          text={text}
          onTextChange={type}
          autoSubmit={autoSubmit}
          files={files}
          onRemoveFile={onRemoveFile}
          dropping={dragging}
          suggestion={suggestion}
          beside={newTask && <EyeToggle visibility={visibility} onChange={pickVisibility} />}
          // Picking one here makes it the default, as in Settings.
          trailing={
            <>
              <ModelPicker onChange={setDefaultModel} onOpenSettings={onOpenSettings} />
              <PermissionPicker />
            </>
          }
          onSubmit={send(onSubmit)}
          // A new task, on the Kanban: ⌘Enter adds it to Unassigned.
          onSubmitAlt={onSubmitAlt && newTask ? send(onSubmitAlt) : undefined}
        >
          {/* Only a project whose folder is a repository has worktrees; a plain folder's chats work in it. */}
          {project?.path && project.git && (
            <Picker
              label="Worktree"
              icon={<GitBranch size={14} />}
              value={target?.worktreePath ?? NEW_WORKTREE}
              options={[
                // Each task, with the branches it started under it.
                ...project.worktrees
                  .filter((w) => !w.task)
                  .flatMap((w) => [
                    { value: w.path, label: w.label, icon: <GitBranch size={14} /> },
                    ...project.worktrees.filter((b) => b.task === w.path).map((b) => ({ value: b.path, label: b.label, icon: <CornerDownRight size={14} /> })),
                  ]),
                { value: NEW_WORKTREE, label: "New worktree", icon: <Plus size={14} /> },
              ]}
              onChange={(value) => moveTo({ projectId: project.id, worktreePath: value === NEW_WORKTREE ? null : value })}
            />
          )}
        </Composer>
      </div>
      <div className="new-chat-under">
        <AgentChats target={target} onContinue={onContinue} />
      </div>
    </div>
  );
}

/** The worktree's chats from other agents (Claude Code, Codex…), newest first, each to go on with in the new chat, attached. */
function AgentChats({ target, onContinue }: { target: Target | null; onContinue(thread: AgentThread): void }) {
  const found = useAgentThreads(target?.worktreePath ? target.projectId : null);
  const chats = found.filter((t) => t.worktreePath === target?.worktreePath);
  if (chats.length === 0) return null;
  return (
    <div className="new-chat-agents">
      <p className="section-label new-chat-agents-head">Or, continue these in Dispatch</p>
      <div className="new-chat-agents-list">
        {chats.map((thread) => (
          <button key={agentKey(thread)} type="button" className="list-item new-chat-agent" onClick={() => onContinue(thread)}>
            <AgentIcon agent={thread.agent} />
            <span className="label">{thread.title}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

