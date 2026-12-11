import { createContext, useContext } from "react";

/** Where a menu or tooltip opened inside it stays: the chat's pane, clear of the browser beside it (a view drawn over the page). */
export const PopupBoundary = createContext<Element | null>(null);

export function usePopupBounds(): { collisionBoundary?: Element; collisionPadding: number } {
  const boundary = useContext(PopupBoundary);
  return boundary ? { collisionBoundary: boundary, collisionPadding: 8 } : { collisionPadding: 8 };
}
