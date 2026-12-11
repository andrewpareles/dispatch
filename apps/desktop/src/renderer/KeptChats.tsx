import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { scrollQuietly } from "./scroll";

/** How many chats stay drawn once shown: shown again, one is put back as it was, not drawn again. */
export const KEPT_CHATS = 4;

/** The kept chats' boxes, by chat: one made as a chat's first kept, gone once it isn't (KeptChats, ChatPlace). */
export function useChatBoxes(kept: string[]): Map<string, HTMLDivElement> {
  const [boxes] = useState(() => new Map<string, HTMLDivElement>());
  for (const id of kept) {
    if (boxes.has(id)) continue;
    const box = document.createElement("div");
    box.className = "kept-chat";
    boxes.set(id, box);
  }
  for (const id of [...boxes.keys()]) if (!kept.includes(id)) boxes.delete(id);
  return boxes;
}

/**
 * The chats shown last (`kept`), each drawn into its box (`useChatBoxes`), kept as it was: where it was scrolled, what was
 * opened in it, what was typed in it. The shown one's box is in the page, where ChatPlace is; the others are out of it,
 * laid out no more (and not in the page's queries), kept up to date as their chats change. Kept while the page shows
 * something else (a Kanban, Plugins) too: shown again, a chat's laid out again, but not drawn again, about half the time a
 * chat of hundreds of messages takes to draw, and nothing of it flashes. After ChatPlace in the page, so its effects put the
 * shown chat's box in the page before the chat's own run, which measure it.
 */
export function KeptChats({ boxes, kept, children }: { boxes: Map<string, HTMLDivElement>; kept: string[]; children: (id: string) => ReactNode }) {
  return <>{kept.map((id) => createPortal(children(id), boxes.get(id)!, id))}</>;
}

/** Where a chat was scrolled as it went out of the page: its scroller's top, and whether that was its bottom. */
const scrolled = new WeakMap<Element, { top: number; bottom: boolean }>();

/** Where the shown chat's box goes: in the page, the others out of it, each back where it was scrolled once it's back. */
export function ChatPlace({ box }: { box: HTMLDivElement | null }) {
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = place.current!;
    for (const child of [...el.children]) if (child !== box) child.remove();
    if (!box || box.parentNode === el) return;
    el.appendChild(box);
    // At its bottom, as it may have grown since; or where it was. Its input box takes the focus, as a chat shown does.
    const was = scrolled.get(box);
    const scroll = box.querySelector<HTMLElement>(".messages:not([hidden])");
    if (was && scroll) scrollQuietly(scroll, was.bottom ? scroll.scrollHeight - scroll.clientHeight : was.top);
    box.querySelector<HTMLTextAreaElement>(".thread-composer textarea")?.focus({ preventScroll: true });
    // Before the next chat shows (this runs as it's being committed, before the chat going is hidden): where this one is scrolled.
    return () => {
      const scroll = box.querySelector<HTMLElement>(".messages:not([hidden])");
      if (scroll) scrolled.set(box, { top: scroll.scrollTop, bottom: scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop <= 1 });
    };
  }, [box]);
  return <div className="chat-place" ref={place} />;
}
