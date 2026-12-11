import { Tooltip } from "radix-ui";
import { useState, type ReactElement, type ReactNode } from "react";
import { usePopupBounds } from "./popups";

/**
 * A tooltip on `children` (which takes a ref), while it's pointed at or focused from the keyboard: not when a menu it opened
 * closes and gives it focus back. Its portal's there only while it's open: a long chat has hundreds.
 */
export function Tip({ label, side = "top", children }: { label: ReactNode; side?: "top" | "right" | "bottom" | "left"; children: ReactElement }) {
  const [open, setOpen] = useState(false);
  const bounds = usePopupBounds();
  return (
    <Tooltip.Root open={open} onOpenChange={setOpen}>
      <Tooltip.Trigger asChild onFocus={(event) => event.currentTarget.matches(":focus-visible") || event.preventDefault()}>
        {children}
      </Tooltip.Trigger>
      {open && (
        <Tooltip.Portal>
          <Tooltip.Content className="tooltip" side={side} sideOffset={6} {...bounds}>
            {label}
          </Tooltip.Content>
        </Tooltip.Portal>
      )}
    </Tooltip.Root>
  );
}
