import { useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Folder, KeyRound, Repeat, Search, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, type ReactNode } from "react";
import type { Every, Project } from "../../shared/types";
import { api, on } from "../api";
import { useAppState, useUpdateState } from "../queries";
import { showError } from "../ui/ErrorPopups";
import { Tip } from "../Tip";
import { folderName } from "../target";
import "./Settings.css";

interface ProjectSettingsProps {
  project: Project;
  onRename: (name: string) => void;
  /** Asks for a folder when there's no path; null takes it away. Resolves to why it can't be the folder, if it can't. */
  onSetFolder: (path?: string | null) => Promise<string | undefined>;
}

const EVERY: Record<Every, string> = { hour: "every hour", day: "every day", week: "every week" };

/**
 * A project's (repo's) settings, in a modal of their own: what its board's ⋯ and its sidebar row's ⋯ open (Settings…), not
 * the app's Settings. Its name over them; Escape, × or clicking outside closes it.
 */
export function ProjectSettingsModal({ project, onClose, ...props }: ProjectSettingsProps & { onClose: () => void }) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="modal project-settings-modal" aria-describedby={undefined}>
          <div className="modal-header">
            <Dialog.Title className="modal-title">{project.name}</Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="icon-button" aria-label="Close">
                <X size={16} />
              </button>
            </Dialog.Close>
          </div>
          <div className="modal-body">
            <ProjectSettings project={project} {...props} />
            <RepoBots projectId={project.id} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** What's removed, from a list's ×: its failure shown. */
const removing = (what: string, call: () => Promise<unknown>) => () => void call().catch((err: unknown) => showError(`Couldn’t remove ${what}`, err));

/**
 * A project's settings, here and in Settings: its name, its folder (which its chats' worktrees are made from), the
 * environment variables its agents asked for.
 */
export function ProjectSettings({ project, onRename, onSetFolder }: ProjectSettingsProps) {
  const client = useQueryClient();
  const envVars = useQuery({ queryKey: ["env-vars", project.id], queryFn: () => api.envVarNames(project.id) }).data ?? [];
  const setFolder = (path?: string | null) =>
    void onSetFolder(path).then(
      (why) => void (why && showError("Couldn’t use that folder", why)),
      (err: unknown) => showError("Couldn’t use that folder", err),
    );
  const rename = (input: HTMLInputElement) => {
    const name = input.value.replace(/\s+/g, " ").trim();
    if (name && name !== project.name) onRename(name);
    else input.value = project.name;
  };
  return (
    <>
      <label className="setting">
        <span className="setting-label">Name</span>
        <input
          // Shows a name changed elsewhere.
          key={project.name}
          defaultValue={project.name}
          onBlur={(e) => rename(e.currentTarget)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
      </label>
      <div className="setting">
        <span className="setting-label">Folder</span>
        {project.path ? (
          <span className="project-folder-setting">
            <Folder size={14} />
            <span className="folder-name">{folderName(project.path)}</span>
            <span className="folder-path">{project.path}</span>
            <Tip label="Remove folder">
              <button type="button" className="icon-button" aria-label="Remove folder" onClick={() => setFolder(null)}>
                <X size={14} />
              </button>
            </Tip>
          </span>
        ) : (
          <button type="button" className="button" onClick={() => setFolder()}>
            Add folder…
          </button>
        )}
      </div>
      {envVars.length > 0 && (
        <ListSetting
          label="Env variables"
          mono
          items={envVars.map((name) => ({
            id: name,
            name,
            icon: <KeyRound size={14} />,
            onRemove: removing(name, () => api.removeEnvVar(project.id, name).then((left) => client.setQueryData(["env-vars", project.id], left))),
          }))}
        />
      )}
    </>
  );
}

/**
 * A repository's own, in its settings' modal: its reviewers (saved from a swarm's reviewer agent, running on every swarm here
 * or on every pull request; and the team's PR reviewers from elsewhere) and recurring tasks, each to remove; its memories and
 * skills, to come.
 */
function RepoBots({ projectId }: { projectId: string }) {
  const update = useUpdateState();
  const state = useAppState();
  const bots = useQuery({ queryKey: ["bots", projectId], queryFn: () => api.bots(projectId) });
  useEffect(() => on("cloud:bots-changed", () => void bots.refetch()), [bots.refetch]);
  const recurring = state?.recurring.filter((r) => r.projectId === projectId) ?? [];
  const saved = state?.repoReviewers.filter((r) => r.projectId === projectId) ?? [];
  // The team's PR reviewers saved from elsewhere (another computer, the cloud's own): not one of these.
  const others = (bots.data ?? []).filter((bot) => !saved.some((r) => r.runs.kind === "pr" && r.runs.bot === bot.id));
  return (
    <>
      <ListSetting
        label="Reviewers"
        empty="None yet: save one from a reviewer agent’s tab"
        items={[
          ...saved.map((r) => ({
            id: r.id,
            name: r.name,
            detail: r.runs.kind === "pr" ? "on every pull request" : "on every swarm, here",
            icon: <Search size={14} />,
            onRemove: removing(r.name, () => update(() => api.deleteRepoReviewer(r.id))),
          })),
          ...others.map((bot) => ({
            id: bot.id,
            name: bot.name,
            detail: "on every pull request",
            icon: <Search size={14} style={{ color: `var(--bot-${bot.color})` }} />,
            onRemove: removing(bot.name, () => api.deleteBot(bot.id).then(() => bots.refetch())),
          })),
        ]}
      />
      <ListSetting
        label="Recurring"
        empty="None yet: pick Recurring under a task box"
        items={recurring.map((r) => ({
          id: r.id,
          name: r.title,
          detail: EVERY[r.every],
          icon: <Repeat size={14} />,
          onRemove: removing(r.title, () => update(() => api.deleteRecurring(r.id))),
        }))}
      />
      <ListSetting label="Memories" empty="Coming soon" items={[]} />
      <ListSetting label="Skills" empty="Coming soon" items={[]} />
    </>
  );
}

/** A setting that's a list (env variables, PR reviewers, recurring tasks): each item its icon, name and ×; with none, `empty`. */
function ListSetting({ label, items, empty = "None", mono = false }: { label: string; items: { id: string; name: string; detail?: string; icon: ReactNode; onRemove: () => void }[]; empty?: string; mono?: boolean }) {
  return (
    <div className="setting list-setting" data-setting={label}>
      <span className="setting-label">{label}</span>
      {items.length === 0 ? (
        <span className="setting-value">{empty}</span>
      ) : (
        <ul className="setting-list">
          {items.map((item) => (
            <li key={item.id}>
              {item.icon}
              <span className={clsx("setting-list-name", mono && "mono")}>{item.name}</span>
              {item.detail && <span className="setting-list-detail">{item.detail}</span>}
              <Tip label="Remove">
                <button type="button" className="icon-button" aria-label={`Remove ${item.name}`} onClick={item.onRemove}>
                  <X size={14} />
                </button>
              </Tip>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
