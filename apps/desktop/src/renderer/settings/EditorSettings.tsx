import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { api } from "../api";
import { defaultEditorKey, useDefaultEditor, useEditors } from "../fileMenu";
import { Picker } from "../Picker";
import "./Settings.css";

/** Settings › Configurations › Editor: what files and worktrees open in from their menus' first entry: an editor installed, or the system's app for each. */
export function EditorSettings() {
  const client = useQueryClient();
  const preferred = useDefaultEditor();
  const editors = useEditors();
  if (!preferred) return null;
  const options = [
    ...editors.map((e) => ({ value: e.id, label: e.name, icon: e.icon ? <img className="menu-icon" src={e.icon} alt="" /> : undefined })),
    { value: "system", label: "System default", icon: <ExternalLink size={14} /> },
  ];
  // The one picked, though it isn't installed (VS Code at first, say).
  if (!options.some((o) => o.value === preferred.id)) options.unshift({ value: preferred.id, label: preferred.name ?? "System default", icon: undefined });
  return (
    <div className="setting">
      <span className="setting-label">Editor</span>
      <Picker
        label="Editor"
        value={preferred.id}
        options={options}
        onChange={(next) => void api.setDefaultEditor(next).then((saved) => client.setQueryData(defaultEditorKey, saved))}
      />
    </div>
  );
}
