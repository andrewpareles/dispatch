import clsx from "clsx";
import { Check, ChevronRight, Ellipsis } from "lucide-react";
import { ContextMenu, DropdownMenu } from "radix-ui";
import { cloneElement, createContext, useCallback, useContext, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode, type Ref } from "react";
import { usePopupBounds } from "./popups";

/** `key`: pressed while the menu's open, it's chosen. `keep`: chosen, the menu stays open, its entries changed in place. */
export type MenuEntry =
  | { label: string; run: () => void; key?: string; danger?: boolean; icon?: ReactNode; keep?: boolean; checked?: boolean }
  | { label: string; submenu: MenuEntry[] }
  | "separator";

type Kit = typeof ContextMenu | typeof DropdownMenu;

/** A menu's entries and its content's props, for a right-click menu and a ⋯ one alike (Radix's parts are the same). */
function useMenu(entries: MenuEntry[], kit: Kit) {
  // Once an entry's chosen, the focus stays where it put it (a rename's input, say), not on what opened the menu.
  const chosen = useRef(false);
  const bounds = usePopupBounds();
  const items = (list: MenuEntry[]): ReactNode[] =>
    list.map((entry, i) =>
      entry === "separator" ? (
        <kit.Separator key={i} className="menu-separator" />
      ) : "submenu" in entry ? (
        <kit.Sub key={entry.label}>
          <kit.SubTrigger className="menu-item">
            <span className="label">{entry.label}</span>
            <ChevronRight size={12} className="menu-sub-chevron" />
          </kit.SubTrigger>
          <kit.Portal>
            <kit.SubContent className="menu" sideOffset={2} alignOffset={-5} {...bounds}>
              {items(entry.submenu)}
            </kit.SubContent>
          </kit.Portal>
        </kit.Sub>
      ) : (
        <kit.Item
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
        </kit.Item>
      ),
    );
  const content = {
    className: "menu",
    ...bounds,
    // An entry's key chooses it, as a click would; not in a submenu, whose entries have none.
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1) return;
      if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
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
  return { items: items(entries), content };
}

export function RightClickMenu({ entries, disabled, onOpenChange, children }: { entries: MenuEntry[]; disabled?: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode }) {
  const menu = useMenu(entries, ContextMenu);
  return (
    <ContextMenu.Root onOpenChange={onOpenChange}>
      <ContextMenu.Trigger asChild disabled={disabled}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content {...menu.content}>{menu.items}</ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

const Shared = createContext<WeakMap<Element, () => MenuEntry[]> | null>(null);

/**
 * One right-click menu for every element inside with one (`MenuOn`), rather than one each: a long chat has hundreds.
 * Right-clicking one opens the innermost's; anywhere else, none.
 */
export function RightClickMenus({ children }: { children: ReactElement }) {
  const [menus] = useState(() => new WeakMap<Element, () => MenuEntry[]>());
  const [entries, setEntries] = useState<MenuEntry[]>([]);
  const menu = useMenu(entries, ContextMenu);
  return (
    <Shared.Provider value={menus}>
      <ContextMenu.Root>
        <ContextMenu.Trigger
          asChild
          onContextMenu={(event) => {
            for (let el = event.target instanceof Element ? event.target : null; el && el !== event.currentTarget; el = el.parentElement) {
              const of = menus.get(el);
              if (of) return setEntries(of());
            }
            event.preventDefault();
          }}
        >
          {children}
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content {...menu.content}>{menu.items}</ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
    </Shared.Provider>
  );
}

/** `children`'s right-click menu, its entries made as it opens: the shared one around it (`RightClickMenus`), else its own. */
export function MenuOn({ entries, children }: { entries: () => MenuEntry[]; children: ReactElement<{ ref?: Ref<Element> }> }) {
  const menus = useContext(Shared);
  const latest = useRef(entries);
  latest.current = entries;
  const ref = useCallback(
    (el: Element | null) => {
      if (el) menus?.set(el, () => latest.current());
    },
    [menus],
  );
  if (!menus) return <RightClickMenu entries={entries()}>{children}</RightClickMenu>;
  return cloneElement(children, { ref });
}

function Dropdown({ entries, open, onOpenChange, trigger }: { entries: MenuEntry[]; open?: boolean; onOpenChange?: (open: boolean) => void; trigger: ReactElement }) {
  const menu = useMenu(entries, DropdownMenu);
  return (
    <DropdownMenu.Root open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} {...menu.content}>
          {menu.items}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** New project's menu: from what it wraps, or opened from elsewhere (double-clicking under the projects). */
export function AnchoredMenu({ entries, open, onOpenChange, children }: { entries: MenuEntry[]; open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode }) {
  return <Dropdown entries={entries} open={open} onOpenChange={onOpenChange} trigger={<div>{children}</div>} />;
}

/** A row's ⋯ (or another icon, `children`, named `label`): the same menu as right-clicking it. */
export function MoreMenu({ entries, className = "row-button", label = "More", children = <Ellipsis size={14} /> }: { entries: MenuEntry[]; className?: string; label?: string; children?: ReactNode }) {
  return (
    <Dropdown
      entries={entries}
      trigger={
        <button type="button" className={className} aria-label={label}>
          {children}
        </button>
      }
    />
  );
}
