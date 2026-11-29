import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Folder } from "lucide-react";
import type { WorktreesFolder } from "../../shared/types";
import { api, errorMessage } from "../api";
import { ErrorNote } from "../ErrorNote";
import { folderName } from "../target";
import "./Settings.css";

const folderKey = ["worktrees-folder"] as const;

/** Settings › Worktrees: the folder new worktrees go in, to choose another, or reset to the default one. */
export function WorktreesSettings() {
  const client = useQueryClient();
  const folder = useQuery({ queryKey: folderKey, queryFn: api.getWorktreesFolder });
  const done = { onSuccess: (next: WorktreesFolder) => client.setQueryData(folderKey, next) };
  const choose = useMutation({ mutationFn: () => api.setWorktreesFolder(), ...done });
  const reset = useMutation({ mutationFn: () => api.setWorktreesFolder(null), ...done });
  const error = folder.error ?? choose.error ?? reset.error;

  return (
    <>
      {folder.data && (
        <div className="setting">
          <span className="setting-label">Folder</span>
          <span className="worktrees-folder-setting">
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
