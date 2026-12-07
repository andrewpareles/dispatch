import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Folder } from "lucide-react";
import type { FolderSetting } from "../../shared/types";
import { api, errorMessage } from "../api";
import { ErrorNote } from "../ErrorNote";
import { accountQuery } from "../queries";
import { folderName } from "../target";
import "./Settings.css";

const folderKey = ["projects-folder"] as const;

/**
 * Settings › New projects: the folder they're made in (each a folder of its name there), to choose another or reset to the
 * default one, the Desktop; and the GitHub account their private repositories are made on.
 */
export function NewProjectsSettings() {
  const client = useQueryClient();
  const folder = useQuery({ queryKey: folderKey, queryFn: api.getProjectsFolder });
  const account = useQuery(accountQuery).data;
  const done = { onSuccess: (next: FolderSetting) => client.setQueryData(folderKey, next) };
  const choose = useMutation({ mutationFn: () => api.setProjectsFolder(), ...done });
  const reset = useMutation({ mutationFn: () => api.setProjectsFolder(null), ...done });
  const error = folder.error ?? choose.error ?? reset.error;

  return (
    <>
      {folder.data && (
        <div className="setting">
          <span className="setting-label">Folder</span>
          <span className="projects-folder-setting">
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
      {account?.login && (
        <div className="setting">
          <span className="setting-label">GitHub</span>
          <span className="setting-value">{account.login}</span>
        </div>
      )}
      {error && <ErrorNote>{errorMessage(error)}</ErrorNote>}
    </>
  );
}
