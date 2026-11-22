import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useCallback } from "react";
import type { Editor } from "../shared/types";
import { api, errorMessage } from "./api";
import { useConfirm } from "./ConfirmDialog";
import type { MenuEntry } from "./RightClickMenu";

const noEditors: Editor[] = [];

/**
 * A file's entries in its menus: Open in, beside it the editors installed and then the app the
 * system opens it with; Open in Finder; and copying its path. One that's `gone` (deleted) only
 * has its path to copy.
 */
export function useFileMenu(): (file: string, relative: string, gone?: boolean) => MenuEntry[] {
  const editors = useQuery({ queryKey: ["editors"], queryFn: api.editors, staleTime: Infinity }).data ?? noEditors;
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
    [editors, confirm],
  );
}
