import { createContext, useContext } from "react";

/**
 * Where a menu or tooltip opened inside it stays: the chat's pane, whose popups would otherwise go
 * past its edge, under the browser beside it (a view of its own, drawn over the page). Null: the
 * window, for those opened anywhere else.
 */
export const PopupBoundary = createContext<Element | null>(null);

/** A Radix popup's collision props: inside its pane, if it's opened in one, 8px in from its edges. */
export function usePopupBounds(): { collisionBoundary?: Element; collisionPadding: number } {
  const boundary = useContext(PopupBoundary);
  return boundary ? { collisionBoundary: boundary, collisionPadding: 8 } : { collisionPadding: 8 };
}
