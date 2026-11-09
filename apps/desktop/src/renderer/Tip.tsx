import { Tooltip } from "radix-ui";
import type { ReactElement, ReactNode } from "react";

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

/** A tooltip on `children`. */
export function Tip({ label, side = "top", children }: TipProps) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="tooltip" side={side} sideOffset={6} collisionPadding={8}>
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
