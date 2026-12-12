/**
 * A link to a chat in this app, as an agent writes one for the user: [its title](void-desktop://chat/<its id>), which opens it.
 * Not void://, the Void editor's (voideditor.com): that one's registered with the OS, which would open the editor with it.
 */
export const chatLink = (title: string, id: string) => `[${title.replace(/[\\[\]]/g, "\\$&")}](void-desktop://chat/${id})`;

/** The chat a link's to: its id; null for any other address. Older chats' links say void:// or, from before Void, dispatch://. */
export function linkedChat(href: string): string | null {
  return /^(?:void-desktop|void|dispatch):\/\/chat\/([\w-]+)$/.exec(href)?.[1] ?? null;
}
