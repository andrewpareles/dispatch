import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Folder, KeyRound, X } from "lucide-react";
import { useState } from "react";
import type { Project } from "../../shared/types";
import { api, errorMessage } from "../api";
import { ErrorNote } from "../ErrorNote";
import { Tip } from "../Tip";
import { folderName } from "../target";
import "./Settings.css";

interface ProjectSettingsProps {
  project: Project;
  onRename(name: string): void;
  /** Asks for a folder when there's no path; null takes it away. Resolves to why it can't be the folder, if it can't. */
  onSetFolder(path?: string | null): Promise<string | undefined>;
}

/**
 * Settings › a project: its name, its folder (which its chats' worktrees are made from), and the
 * environment variables its agents asked for, by name, to remove.
 */
export function ProjectSettings({ project, onRename, onSetFolder }: ProjectSettingsProps) {
  const client = useQueryClient();
  const envVars = useQuery({ queryKey: ["env-vars", project.id], queryFn: () => api.envVarNames(project.id) }).data ?? [];
  const [error, setError] = useState<string | null>(null);
  const setFolder = (path?: string | null) =>
    void onSetFolder(path).then(
      (why) => setError(why ?? null),
      (err: unknown) => setError(errorMessage(err)),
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
        <div className="setting">
          <span className="setting-label">Env variables</span>
          <ul className="env-vars">
            {envVars.map((name) => (
              <li key={name}>
                <KeyRound size={14} />
                <code className="env-var-name">{name}</code>
                <Tip label="Remove">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Remove ${name}`}
                    onClick={() =>
                      void api.removeEnvVar(project.id, name).then(
                        (left) => client.setQueryData(["env-vars", project.id], left),
                        (err: unknown) => setError(errorMessage(err)),
                      )
                    }
                  >
                    <X size={14} />
                  </button>
                </Tip>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
    </>
  );
}
