import clsx from "clsx";
import { ContextMenu } from "radix-ui";
import type { ReactNode } from "react";

export type MenuEntry = { label: string; run(): void; danger?: boolean } | "separator";

/** The right-click menu for a row or a tab, or for the empty space around them. */
export function RightClickMenu({
  entries,
  disabled,
  onCloseAutoFocus,
  children,
}: {
  entries: MenuEntry[];
  disabled?: boolean;
  onCloseAutoFocus?(event: Event): void;
  children: ReactNode;
}) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild disabled={disabled}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="menu" onCloseAutoFocus={onCloseAutoFocus}>
          {entries.map((entry, i) =>
            entry === "separator" ? (
              <ContextMenu.Separator key={i} className="menu-separator" />
            ) : (
              <ContextMenu.Item key={entry.label} className={clsx("menu-item", entry.danger && "danger")} onSelect={entry.run}>
                {entry.label}
              </ContextMenu.Item>
            ),
          )}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
