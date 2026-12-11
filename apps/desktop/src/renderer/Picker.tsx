import { Check, ChevronDown } from "lucide-react";
import { Select } from "radix-ui";
import type { ReactNode } from "react";
import { usePopupBounds } from "./popups";

interface Option {
  value: string;
  label: string;
  /** Before the label in the list. */
  icon?: ReactNode;
  /** The keys that do it from where it's picked for (as ↩ or ⌘↩), at its right in the list. */
  keys?: string | undefined;
}

/**
 * A pill-shaped dropdown: `options`, or `groups` of them, each under its heading. Its list shows the one picked with a check, or
 * (`shade`) by its background, darker than the one pointed at's. `align`: which edge of the pill the list lines up with.
 */
export function Picker({ label, picked = "check", icon, value, placeholder, options = [], groups = [], onChange, align = "start" }: {
  label: string;
  picked?: "check" | "shade";
  icon?: ReactNode;
  value: string;
  placeholder?: string;
  options?: Option[];
  groups?: { label: string; options: Option[] }[];
  onChange: (value: string) => void;
  align?: "start" | "end";
}) {
  const bounds = usePopupBounds();
  const item = ({ value, label, icon, keys }: Option) => (
    <Select.Item key={value} value={value} className="menu-item">
      {icon}
      {/* Radix drops a class given to ItemText itself, so it's on the span it renders. */}
      <Select.ItemText asChild>
        <span className="label">{label}</span>
      </Select.ItemText>
      {keys && <kbd className="menu-key" aria-hidden>{keys}</kbd>}
      {picked === "check" && <Select.ItemIndicator className="menu-check"><Check size={12} /></Select.ItemIndicator>}
    </Select.Item>
  );
  return (
    <Select.Root value={value} onValueChange={onChange}>
      <Select.Trigger className="pill" aria-label={label}>
        {icon}
        <span className="pill-label"><Select.Value placeholder={placeholder} /></span>
        <Select.Icon className="pill-chevron"><ChevronDown size={12} /></Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content className={picked === "shade" ? "menu select-menu shaded" : "menu select-menu"} position="popper" side="bottom" align={align} sideOffset={6} {...bounds}>
          <Select.Viewport>
            {options.map(item)}
            {groups
              .filter((g) => g.options.length > 0)
              .map((g, i) => (
                <Select.Group key={g.label}>
                  {(options.length > 0 || i > 0) && <Select.Separator className="menu-separator" />}
                  <Select.Label className="menu-label">{g.label}</Select.Label>
                  {g.options.map(item)}
                </Select.Group>
              ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
