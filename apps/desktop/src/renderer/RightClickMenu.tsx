import clsx from "clsx";
import { Ellipsis } from "lucide-react";
import { ContextMenu, DropdownMenu } from "radix-ui";
import { useRef, type KeyboardEvent, type ReactNode } from "react";

/** An action in a row's or tab's menu. `key`: pressed while the menu is open, it chooses this. */
export type MenuEntry = { label: string; run(): void; key?: string; danger?: boolean } | "separator";

/**
 * A menu's entries, each with its key at the right, for the right-click menu and the ⋯ one alike
 * (Radix gives them the same parts under different names).
 */
function useEntries(entries: MenuEntry[], menu: typeof ContextMenu | typeof DropdownMenu) {
  const { Item, Separator } = menu as typeof ContextMenu;
  // Once an entry is chosen, the focus stays where it put it (a rename's input, say), not on what opened the menu.
  const chosen = useRef(false);
  return {
    items: entries.map((entry, i) =>
      entry === "separator" ? (
        <Separator key={i} className="menu-separator" />
      ) : (
        <Item
          key={entry.label}
          className={clsx("menu-item", entry.danger && "danger")}
          data-key={entry.key}
          aria-keyshortcuts={entry.key?.toUpperCase()}
          onSelect={() => {
            chosen.current = true;
            entry.run();
          }}
        >
          <span className="label">{entry.label}</span>
          {entry.key && (
            <kbd className="menu-key" aria-hidden>
              {entry.key.toUpperCase()}
            </kbd>
          )}
        </Item>
      ),
    ),
    // An entry's key chooses it, as a click would.
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1) return;
      const item = event.currentTarget.querySelector<HTMLElement>(`[data-key="${CSS.escape(event.key.toLowerCase())}"]`);
      if (!item) return;
      event.preventDefault();
      item.click();
    },
    onCloseAutoFocus(event: Event) {
      if (!chosen.current) return;
      chosen.current = false;
      event.preventDefault();
    },
  };
}

/** The right-click menu for a row or a tab, or for the empty space around them. */
export function RightClickMenu({ entries, disabled, children }: { entries: MenuEntry[]; disabled?: boolean; children: ReactNode }) {
  const menu = useEntries(entries, ContextMenu);
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild disabled={disabled}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="menu" onKeyDown={menu.onKeyDown} onCloseAutoFocus={menu.onCloseAutoFocus}>
          {menu.items}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

/** A row's ⋯ button: the same menu as right-clicking it. No tooltip: ⋯ says what it is. */
export function MoreMenu({ entries }: { entries: MenuEntry[] }) {
  const menu = useEntries(entries, DropdownMenu);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="row-button" aria-label="More">
          <Ellipsis size={14} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="menu"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          onKeyDown={menu.onKeyDown}
          onCloseAutoFocus={menu.onCloseAutoFocus}
        >
          {menu.items}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
