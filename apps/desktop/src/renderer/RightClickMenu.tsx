import clsx from "clsx";
import { Check, ChevronRight, Ellipsis } from "lucide-react";
import { ContextMenu, DropdownMenu } from "radix-ui";
import { cloneElement, createContext, useCallback, useContext, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode, type Ref } from "react";
import { usePopupBounds } from "./popups";

/**
 * An action in a row's or tab's menu, maybe with an icon before it. `key`: pressed while the menu
 * is open, it chooses this. `keep`: chosen, the menu stays open, its entries changed in its place by
 * what it runs. One with `submenu` opens more beside it.
 */
export type MenuEntry =
  | { label: string; run: () => void; key?: string; danger?: boolean; icon?: ReactNode; keep?: boolean; checked?: boolean }
  | { label: string; submenu: MenuEntry[] }
  | "separator";

/**
 * A menu's entries, each with its key at the right, for the right-click menu and the ⋯ one alike
 * (Radix gives them the same parts under different names).
 */
function useEntries(entries: MenuEntry[], menu: typeof ContextMenu | typeof DropdownMenu) {
  const { Item, Separator, Sub, SubTrigger, SubContent, Portal } = menu as typeof ContextMenu;
  // Once an entry is chosen, the focus stays where it put it (a rename's input, say), not on what opened the menu.
  const chosen = useRef(false);
  const bounds = usePopupBounds();
  const items = (list: MenuEntry[]): ReactNode[] =>
    list.map((entry, i) =>
      entry === "separator" ? (
        <Separator key={i} className="menu-separator" />
      ) : "submenu" in entry ? (
        <Sub key={entry.label}>
          <SubTrigger className="menu-item">
            <span className="label">{entry.label}</span>
            <ChevronRight size={12} className="menu-sub-chevron" />
          </SubTrigger>
          <Portal>
            <SubContent className="menu" sideOffset={2} alignOffset={-5} {...bounds}>
              {items(entry.submenu)}
            </SubContent>
          </Portal>
        </Sub>
      ) : (
        <Item
          key={entry.label}
          className={clsx("menu-item", entry.danger && "danger")}
          data-key={entry.key}
          aria-keyshortcuts={entry.key?.toUpperCase()}
          onSelect={(event) => {
            if (entry.keep) event.preventDefault();
            else chosen.current = true;
            entry.run();
          }}
        >
          {entry.icon}
          <span className="label">{entry.label}</span>
          {entry.checked && <Check size={14} className="menu-check" />}
          {entry.key && (
            <kbd className="menu-key" aria-hidden>
              {entry.key.toUpperCase()}
            </kbd>
          )}
        </Item>
      ),
    );
  return {
    items: items(entries),
    bounds,
    // An entry's key chooses it, as a click would; not from a submenu, which has none.
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1) return;
      if (!event.currentTarget.contains(event.target as Node)) return;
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
export function RightClickMenu({
  entries,
  disabled,
  onOpenChange,
  children,
}: {
  entries: MenuEntry[];
  disabled?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const menu = useEntries(entries, ContextMenu);
  return (
    <ContextMenu.Root onOpenChange={onOpenChange}>
      <ContextMenu.Trigger asChild disabled={disabled}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="menu" onKeyDown={menu.onKeyDown} onCloseAutoFocus={menu.onCloseAutoFocus} {...menu.bounds}>
          {menu.items}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

/** The elements inside `RightClickMenus` with a menu, and what's in it. */
const Shared = createContext<WeakMap<Element, () => MenuEntry[]> | null>(null);

/**
 * One right-click menu for all the elements inside with one (see `MenuOn`), rather than one each: a
 * long chat has hundreds. Right-clicking one opens its menu, the innermost's; anywhere else, none.
 */
export function RightClickMenus({ children }: { children: ReactElement }) {
  const [menus] = useState(() => new WeakMap<Element, () => MenuEntry[]>());
  const [entries, setEntries] = useState<MenuEntry[]>([]);
  const menu = useEntries(entries, ContextMenu);
  return (
    <Shared.Provider value={menus}>
      <ContextMenu.Root>
        <ContextMenu.Trigger
          asChild
          onContextMenu={(event) => {
            for (let el: Element | null = event.target as Element; el && el !== event.currentTarget; el = el.parentElement) {
              const of = menus.get(el);
              if (of) return setEntries(of());
            }
            // Not on one with a menu: none opens.
            event.preventDefault();
          }}
        >
          {children}
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content className="menu" onKeyDown={menu.onKeyDown} onCloseAutoFocus={menu.onCloseAutoFocus} {...menu.bounds}>
            {menu.items}
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
    </Shared.Provider>
  );
}

/**
 * `children`'s right-click menu: in the one around it (`RightClickMenus`), if it's in one, which it
 * finds `children` by (its element, without one of its own); else its own. Its entries are made as it opens.
 */
export function MenuOn({ entries, children }: { entries: () => MenuEntry[]; children: ReactElement<{ ref?: Ref<Element> }> }) {
  const menus = useContext(Shared);
  const latest = useRef(entries);
  latest.current = entries;
  const ref = useCallback((el: Element | null) => void (el && menus?.set(el, () => latest.current())), [menus]);
  if (!menus) return <RightClickMenu entries={entries()}>{children}</RightClickMenu>;
  return cloneElement(children, { ref });
}

/**
 * A menu opening from what it wraps (a row: clicking it), or from elsewhere through `open` (New project's, opened by
 * double-clicking under the projects too); its entries as a ⋯ menu's.
 */
export function AnchoredMenu({ entries, open, onOpenChange, children }: { entries: MenuEntry[]; open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode }) {
  const menu = useEntries(entries, DropdownMenu);
  return (
    <DropdownMenu.Root open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>
        <div>{children}</div>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="menu"
          align="start"
          sideOffset={4}
          {...menu.bounds}
          onKeyDown={menu.onKeyDown}
          onCloseAutoFocus={menu.onCloseAutoFocus}
        >
          {menu.items}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** A row's ⋯ button (or another icon: `children`, named `label`): the same menu as right-clicking it. No tooltip: ⋯ says what it is. */
export function MoreMenu({ entries, className = "row-button", label = "More", children = <Ellipsis size={14} /> }: { entries: MenuEntry[]; className?: string; label?: string; children?: ReactNode }) {
  const menu = useEntries(entries, DropdownMenu);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button type="button" className={className} aria-label={label}>
          {children}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="menu"
          align="start"
          sideOffset={4}
          {...menu.bounds}
          onKeyDown={menu.onKeyDown}
          onCloseAutoFocus={menu.onCloseAutoFocus}
        >
          {menu.items}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
