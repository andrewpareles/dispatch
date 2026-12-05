import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useCallback } from "react";
import type { DefaultEditor, Editor } from "../shared/types";
import { api, errorMessage } from "./api";
import { useConfirm } from "./ConfirmDialog";
import type { MenuEntry } from "./RightClickMenu";

const noEditors: Editor[] = [];

export const defaultEditorKey = ["default-editor"] as const;

/** What files and worktrees open in from their menus' first entry (Settings › Configurations › Editor). */
export const useDefaultEditor = (): DefaultEditor | undefined => useQuery({ queryKey: defaultEditorKey, queryFn: api.defaultEditor, staleTime: Infinity }).data;

/** The installed editors, each with its app's icon. */
export const useEditors = (): Editor[] => useQuery({ queryKey: ["editors"], queryFn: api.editors, staleTime: Infinity }).data ?? noEditors;

/** A menu's entry opening a file or a folder in the default editor (Settings › Configurations › Editor's); none while that's read. */
export function useOpenInDefault(): ((target: string) => MenuEntry[]) {
  const preferred = useDefaultEditor();
  const editors = useEditors();
  const confirm = useConfirm();
  return useCallback(
    (target: string): MenuEntry[] => {
      if (!preferred) return [];
      const icon = preferred.name ? editors.find((e) => e.id === preferred.id)?.icon : null;
      return [
        {
          label: preferred.name ? `Open in ${preferred.name}` : "Open in default app",
          icon: icon ? <img className="menu-icon" src={icon} alt="" /> : preferred.name ? undefined : <ExternalLink size={16} strokeWidth={1.75} />,
          run: () =>
            void api.openInEditor(preferred.id, target).catch((err: unknown) => confirm({ title: `Couldn’t open it in ${preferred.name ?? "its app"}`, description: errorMessage(err) })),
        },
      ];
    },
    [preferred, editors, confirm],
  );
}

/**
 * A file's entries in its menus: Open in the default editor (Settings › Configurations › Editor's); Open in, beside
 * it the editors installed and then the app the system opens it with; Open in Finder; and copying
 * its path. One that's `gone` (deleted) only has its path to copy.
 */
export function useFileMenu(): (file: string, relative: string, gone?: boolean) => MenuEntry[] {
  const editors = useEditors();
  const openInDefault = useOpenInDefault();
  const confirm = useConfirm();
  return useCallback(
    (file: string, relative: string, gone = false): MenuEntry[] => {
      const open = (editor: string, name: string) =>
        void api.openInEditor(editor, file).catch((err: unknown) => confirm({ title: `Couldn’t open it in ${name}`, description: errorMessage(err) }));
      const copy = (text: string) => void navigator.clipboard.writeText(text);
      const copying: MenuEntry[] = [
        { label: "Copy file path", run: () => copy(file) },
        { label: "Copy relative path", run: () => copy(relative) },
      ];
      if (gone) return copying;
      return [
        ...openInDefault(file),
        {
          label: "Open in",
          submenu: [
            ...editors.map(
              (editor): MenuEntry => ({
                label: editor.name,
                icon: editor.icon ? <img className="menu-icon" src={editor.icon} alt="" /> : undefined,
                run: () => open(editor.id, editor.name),
              }),
            ),
            ...(editors.length > 0 ? ["separator" as const] : []),
            { label: "System default", icon: <ExternalLink size={16} strokeWidth={1.75} />, run: () => open("system", "its app") },
          ],
        },
        { label: "Open in Finder", run: () => void api.revealFile(file) },
        ...copying,
      ];
    },
    [editors, openInDefault, confirm],
  );
}
