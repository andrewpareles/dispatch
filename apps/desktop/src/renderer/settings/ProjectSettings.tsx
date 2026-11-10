import { Folder, X } from "lucide-react";
import { useState } from "react";
import type { Project } from "../../shared/types";
import { errorMessage } from "../api";
import { Tip } from "../Tip";
import { folderName } from "../target";
import "./Settings.css";

interface ProjectSettingsProps {
  project: Project;
  onRename(name: string): void;
  /** Asks for a folder when there's no path; null takes it away. Resolves to why it can't be the folder, if it can't. */
  onSetFolder(path?: string | null): Promise<string | undefined>;
}

/** Settings › a project: its name, and its folder, which its chats' worktrees are made from. */
export function ProjectSettings({ project, onRename, onSetFolder }: ProjectSettingsProps) {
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
      {error && <p className="error">{error}</p>}
    </>
  );
}
