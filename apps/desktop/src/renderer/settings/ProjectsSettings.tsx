import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Folder } from "lucide-react";
import type { FolderSetting } from "../../shared/types";
import { api } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { useErrorPopup } from "../ui/ErrorPopups";
import { accountQuery } from "../queries";
import { folderName } from "../target";
import "./Settings.css";

function FolderRow({ label, get, set }: { label: string; get: () => Promise<FolderSetting>; set: (path?: string | null) => Promise<FolderSetting> }) {
  const client = useQueryClient();
  const read = useQuery({ queryKey: [label], queryFn: get });
  // null: the default again; undefined: one asked for.
  const change = useMutation({ mutationFn: (path: null | undefined) => set(path), onSuccess: (next) => client.setQueryData([label], next) });
  useErrorPopup(read.error ?? change.error, "Couldn’t change the folder");
  const folder = read.data;
  if (!folder) return null;
  return (
    <div className="setting">
      <span className="setting-label">{label}</span>
      <span className="folder-setting">
        <Folder size={14} />
        <span className="folder-name">{folderName(folder.path)}</span>
        <span className="folder-path">{folder.path}</span>
      </span>
      {folder.custom && (
        <button type="button" className="button" onClick={() => change.mutate(null)}>
          Reset
        </button>
      )}
      <button type="button" className="button" onClick={() => change.mutate(undefined)}>
        Choose folder…
      </button>
    </div>
  );
}

/** Settings › New projects; GitHub's Disconnect signs the GitHub CLI out, and the app then asks to sign in again. */
export function ProjectsSettings() {
  const client = useQueryClient();
  const confirm = useConfirm();
  const account = useQuery(accountQuery).data;
  const disconnect = useMutation({ mutationFn: () => api.signOutOfGitHub(), onSuccess: (next) => client.setQueryData(accountQuery.queryKey, next) });
  useErrorPopup(disconnect.error, "Couldn’t disconnect GitHub");
  const ask = {
    title: "Disconnect GitHub?",
    description: "This signs the GitHub CLI out on this Mac. Dispatch asks you to sign in again before you go on.",
    action: "Disconnect",
    danger: true,
  };
  return (
    <div className="projects-settings">
      <FolderRow label="New project folder" get={api.getProjectsFolder} set={api.setProjectsFolder} />
      <FolderRow label="New worktree folder" get={api.getWorktreesFolder} set={api.setWorktreesFolder} />
      {account?.signedIn && (
        <div className="setting">
          <span className="setting-label">GitHub</span>
          <span className="setting-value">{account.login ?? "Signed in"}</span>
          <button type="button" className="button" onClick={() => void confirm(ask).then((yes) => yes && disconnect.mutate())}>
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}
