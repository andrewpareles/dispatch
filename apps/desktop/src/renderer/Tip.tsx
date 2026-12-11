import { Tooltip } from "radix-ui";
import { useState, type ReactElement, type ReactNode } from "react";
import { usePopupBounds } from "./popups";

interface TipProps {
  label: ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  /** Must accept a ref: a DOM element or a Radix trigger. */
  children: ReactElement;
}

/** A tooltip on `children` while there's a label. */
export function TipIf({ label, ...props }: Omit<TipProps, "label"> & { label: ReactNode | undefined }) {
  return label ? <Tip label={label} {...props} /> : props.children;
}

/**
 * A tooltip on `children`, while it's pointed at or focused from the keyboard (not when a menu it opened closes and gives
 * it focus back). Its portal is there only while it's open: a long chat has hundreds of tooltips.
 */
export function Tip({ label, side = "top", children }: TipProps) {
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
