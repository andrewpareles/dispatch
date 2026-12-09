import clsx from "clsx";
import { Check, CircleAlert, CircleCheck, CircleDashed, CircleDot, GitPullRequest, LoaderCircle, ScanSearch, X } from "lucide-react";
import { AlertDialog, ContextMenu, Dialog, DropdownMenu, Tooltip } from "radix-ui";
import { createContext, useContext, useEffect, useState, type ReactElement, type ReactNode } from "react";
import { IMPORTANCE, type Board, type Importance, type Status, type Task } from "../shared/model";

/** Icon sizes, in pixels. */
export const TINY = 10;
export const SMALL = 12;
export const MEDIUM = 14;
export const LARGE = 16;
/** How far a tooltip and a menu sit from what they're for, in pixels. */
const TIP_OFFSET = 5;
const MENU_OFFSET = 4;

/** A tooltip, shown on hover as macOS shows them; not on focus, which a menu gives back to its button as it closes. */
/** Whose a task shown is, if it's another person's (an org's): only they change it, or write to its agents. Null: the person's own. */
export const Theirs = createContext<string | null>(null);

export function useTheirs(): string | null {
  return useContext(Theirs);
}

/** Whose a task is, if it isn't the person's own: an org's task's person's. */
export function theirsOf(task: Task, board: Board): string | null {
  return board.org !== null && task.person !== board.me ? (task.person ?? "Someone") : null;
}

export function Tip({ label, children }: { label: ReactNode; children: ReactElement }): ReactElement {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild onFocus={(e) => e.preventDefault()}>
        {children}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="tip" side="bottom" sideOffset={TIP_OFFSET}>
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/** A menu item: its label, an app's icon before it if it opens something in an app, and a word after it ("Owner"). */
export type MenuEntry = { label: string; run: () => void; danger?: boolean; checked?: boolean; icon?: string; note?: string } | "separator";

/** A menu's entries, in a dropdown (`Menu`) or on a right click (`RightClick`). */
function entries(items: MenuEntry[], parts: { Item: typeof DropdownMenu.Item | typeof ContextMenu.Item; Separator: typeof DropdownMenu.Separator }): ReactNode {
  return items.map((item, i) =>
    item === "separator" ? (
      <parts.Separator key={i} className="menu-separator" />
    ) : (
      <parts.Item key={item.label} className={clsx("menu-item", item.danger && "danger")} onSelect={item.run}>
        {item.icon && <img className="menu-icon" src={item.icon} alt="" />}
        <span className="grow">{item.label}</span>
        {item.note && <span className="menu-note">{item.note}</span>}
        {item.checked && <Check size={MEDIUM} />}
      </parts.Item>
    ),
  );
}

/**
 * A dropdown menu from its button, and the button's tooltip (`tip`), if it has one. The tooltip is around the button
 * alone: around the whole menu, the menu's pointer and focus would bubble to it through the portal, and show it. It's
 * on a span of its own, since on the button itself its data-state would take the place of the menu's.
 */
export function Menu({ trigger, items, tip }: { trigger: ReactElement; items: MenuEntry[]; tip?: string }): ReactElement {
  const button = <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>;
  return (
    <DropdownMenu.Root>
      {tip ? (
        <Tip label={tip}>
          <span>{button}</span>
        </Tip>
      ) : (
        button
      )}
      <DropdownMenu.Portal>
        {/* Its clicks are its own: in a portal, they'd still bubble to the React parents it opened from (the row its ⋯ is in, which opens its task). */}
        <DropdownMenu.Content className="menu" align="start" sideOffset={MENU_OFFSET} onClick={(e) => e.stopPropagation()}>
          {entries(items, { Item: DropdownMenu.Item, Separator: DropdownMenu.Separator })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** A right click's menu of `items`; with none, a right click on it is a right click anywhere. */
export function RightClick({ items, children }: { items: MenuEntry[]; children: ReactElement }): ReactElement {
  if (!items.length) return children;
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="menu" onClick={(e) => e.stopPropagation()}>
          {entries(items, { Item: ContextMenu.Item, Separator: ContextMenu.Separator })}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

/** A dialog over the window: Escape, a click outside or its × close it. */
export function Modal({ title, className, onClose, children }: { title: ReactNode; className?: string; onClose: () => void; children: ReactNode }): ReactElement {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className={clsx("modal", className)} aria-describedby={undefined} onOpenAutoFocus={(e) => e.preventDefault()}>
          <header className="modal-head">
            <Dialog.Title className="modal-title">{title}</Dialog.Title>
            <Dialog.Close className="icon-button" aria-label="Close">
              <X size={LARGE} />
            </Dialog.Close>
          </header>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** A question for the user, or (`alone`) news with just an OK: what went wrong. */
interface Confirmation {
  title: string;
  detail: string;
  action: string;
  alone?: boolean;
}
const ConfirmContext = createContext<(c: Confirmation) => Promise<boolean>>(() => Promise.resolve(false));

/** Asks the user to confirm something that can't be undone: `useConfirm()(…)` resolves to their answer. */
export function useConfirm(): (c: Confirmation) => Promise<boolean> {
  return useContext(ConfirmContext);
}

export function ConfirmProvider({ children }: { children: ReactNode }): ReactElement {
  const [asking, setAsking] = useState<(Confirmation & { resolve: (yes: boolean) => void }) | null>(null);
  const answer = (yes: boolean) => {
    asking?.resolve(yes);
    setAsking(null);
  };
  return (
    <ConfirmContext.Provider value={(c) => new Promise((resolve) => setAsking({ ...c, resolve }))}>
      {children}
      <AlertDialog.Root open={!!asking} onOpenChange={(open) => !open && answer(false)}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="overlay" />
          <AlertDialog.Content className="modal confirm">
            <AlertDialog.Title className="modal-title">{asking?.title}</AlertDialog.Title>
            <AlertDialog.Description className="muted">{asking?.detail}</AlertDialog.Description>
            <div className="confirm-buttons">
              {!asking?.alone && <AlertDialog.Cancel className="button">Cancel</AlertDialog.Cancel>}
              <AlertDialog.Action className={clsx("button", asking?.alone ? "primary" : "danger")} onClick={() => answer(true)}>
                {asking?.action}
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </ConfirmContext.Provider>
  );
}

const STATUS_ICON: Record<Status, ReactElement> = {
  "needs-you": <CircleAlert size={MEDIUM} />,
  working: <LoaderCircle size={MEDIUM} className="spin" />,
  reviewing: <ScanSearch size={MEDIUM} />,
  ready: <CircleCheck size={MEDIUM} />,
  pr: <GitPullRequest size={MEDIUM} />,
  backlog: <CircleDashed size={MEDIUM} />,
  done: <CircleDot size={MEDIUM} />,
};

export function StatusIcon({ status }: { status: Status }): ReactElement {
  return (
    <span className="status-icon" data-status={status}>
      {STATUS_ICON[status]}
    </span>
  );
}

const BARS = 3;

/** How much a task matters: three bars, as many lit as it matters, or ! for urgent. */
export function ImportanceIcon({ value }: { value: Importance }): ReactElement {
  if (value === 0) return <span className="importance urgent">!</span>;
  return (
    <span className="importance" aria-label={IMPORTANCE[value]}>
      {Array.from({ length: BARS }, (_, i) => BARS - i).map((bar) => (
        <i key={bar} className={clsx(value <= bar && "on", `bar-${String(bar)}`)} />
      ))}
    </span>
  );
}

const HUE_STEP = 31;
const HUES = 360;

/** A person, as their initials in a color of their own. */
export function Avatar({ name }: { name: string }): ReactElement {
  const hue = Array.from(name).reduce((h, c) => (h * HUE_STEP + c.charCodeAt(0)) % HUES, 0);
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w.charAt(0).toUpperCase())
      .join("") || "?";
  return (
    <span className="avatar" style={{ background: `hsl(${String(hue)} 45% 55%)` }}>
      {initials}
    </span>
  );
}

/** A title edited where it is: Enter or leaving it saves it, Escape puts it back. */
export function TitleInput({ value, onDone, className }: { value: string; onDone: (value: string) => void; className?: string }): ReactElement {
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  // Changed elsewhere, it shows the new title.
  if (shown !== value) {
    setShown(value);
    setDraft(value);
  }
  return (
    <input
      className={clsx("title-input", className)}
      value={draft}
      aria-label="Title"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft.trim() && draft.trim() !== value && onDone(draft.trim())}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key !== "Escape") return;
        setDraft(value);
        e.stopPropagation();
        e.currentTarget.blur();
      }}
    />
  );
}

/** Runs `onKey` for every key pressed in the window, while mounted. */
export function useKeys(onKey: (e: KeyboardEvent) => void): void {
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [onKey]);
}
