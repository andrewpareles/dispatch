import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Folder } from "lucide-react";
import type { FolderSetting } from "../../shared/types";
import { api, errorMessage } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { ErrorNote } from "../ErrorNote";
import { accountQuery } from "../queries";
import { folderName } from "../target";
import "./Settings.css";

const projectsKey = ["projects-folder"] as const;
const worktreesKey = ["worktrees-folder"] as const;

/** A folder Dispatch makes things in: its name and path, Reset (once another's chosen), and Choose folder…. */
function FolderRow({ label, queryKey, get, set }: { label: string; queryKey: readonly string[]; get(): Promise<FolderSetting>; set(path?: string | null): Promise<FolderSetting> }) {
  const client = useQueryClient();
  const folder = useQuery({ queryKey, queryFn: get });
  const done = { onSuccess: (next: FolderSetting) => client.setQueryData(queryKey, next) };
  const choose = useMutation({ mutationFn: () => set(), ...done });
  const reset = useMutation({ mutationFn: () => set(null), ...done });
  const error = folder.error ?? choose.error ?? reset.error;
  return (
    <>
      {folder.data && (
        <div className="setting">
          <span className="setting-label">{label}</span>
          <span className="folder-setting">
            <Folder size={14} />
            <span className="folder-name">{folderName(folder.data.path)}</span>
            <span className="folder-path">{folder.data.path}</span>
          </span>
          {folder.data.custom && (
            <button type="button" className="button" onClick={() => reset.mutate()}>
              Reset
            </button>
          )}
          <button type="button" className="button" onClick={() => choose.mutate()}>
            Choose folder…
          </button>
        </div>
      )}
      {error && <ErrorNote>{errorMessage(error)}</ErrorNote>}
    </>
  );
}

/**
 * Settings › New projects: the folder new projects are made in (each a folder of its name there; the Desktop by default), the one
 * new worktrees are made in (~/.void/worktrees by default), and the GitHub account new projects' private repositories are made
 * on, to disconnect: the app then asks to sign in again, with it or another.
 */
export function ProjectsSettings() {
  const client = useQueryClient();
  const confirm = useConfirm();
  const account = useQuery(accountQuery).data;
  const disconnect = useMutation({
    mutationFn: api.signOutOfGitHub,
    onSuccess: (next) => client.setQueryData(accountQuery.queryKey, next),
  });
  return (
    <div className="projects-settings">
      <FolderRow label="New project folder" queryKey={projectsKey} get={api.getProjectsFolder} set={api.setProjectsFolder} />
      <FolderRow label="New worktree folder" queryKey={worktreesKey} get={api.getWorktreesFolder} set={api.setWorktreesFolder} />
      {account?.signedIn && (
        <div className="setting">
          <span className="setting-label">GitHub</span>
          <span className="setting-value">{account.login ?? "Signed in"}</span>
          <button
            type="button"
            className="button"
            onClick={() =>
              void confirm({
                title: "Disconnect GitHub?",
                description: "This signs the GitHub CLI out on this Mac. Dispatch asks you to sign in again before you go on.",
                action: "Disconnect",
                danger: true,
              }).then((yes) => yes && disconnect.mutate())
            }
          >
            Disconnect
          </button>
        </div>
      )}
      {disconnect.error && <ErrorNote>{errorMessage(disconnect.error)}</ErrorNote>}
    </div>
  );
}
