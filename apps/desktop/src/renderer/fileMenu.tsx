import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import type { Editor } from "../shared/types";
import { api, errorMessage } from "./api";
import { useConfirm } from "./ConfirmDialog";
import type { MenuEntry } from "./RightClickMenu";

const noEditors: Editor[] = [];

/** The editors installed. */
export const useEditors = (): Editor[] => useQuery({ queryKey: ["editors"], queryFn: api.editors, staleTime: Infinity }).data ?? noEditors;

/** A menu's Open in, for a file or a folder: beside it, the editors installed, then the app the system opens it with. */
export function useOpenIn(): (target: string) => MenuEntry {
  const editors = useEditors();
  const confirm = useConfirm();
  return useCallback(
    (target: string): MenuEntry => {
      const open = (editor: string, name: string) =>
        void api.openInEditor(editor, target).catch((err: unknown) => confirm({ title: `Couldn’t open it in ${name}`, description: errorMessage(err) }));
      return {
        label: "Open in",
        submenu: [
          ...editors.map((editor): MenuEntry => ({ label: editor.name, run: () => open(editor.id, editor.name) })),
          ...(editors.length > 0 ? ["separator" as const] : []),
          { label: "System default", run: () => open("system", "its app") },
        ],
      };
    },
    [editors, confirm],
  );
}

/** A file's entries in its menus: Open in, Open in Finder, and copying its path. One that's `gone` (deleted) only has its path to copy. */
export function useFileMenu(): (file: string, relative: string, gone?: boolean) => MenuEntry[] {
  const openIn = useOpenIn();
  return useCallback(
    (file: string, relative: string, gone = false): MenuEntry[] => {
      const copy = (text: string) => void navigator.clipboard.writeText(text);
      const copying: MenuEntry[] = [
        { label: "Copy file path", run: () => copy(file) },
        { label: "Copy relative path", run: () => copy(relative) },
      ];
      if (gone) return copying;
      return [openIn(file), { label: "Open in Finder", run: () => void api.revealFile(file) }, ...copying];
    },
    [openIn],
  );
}
