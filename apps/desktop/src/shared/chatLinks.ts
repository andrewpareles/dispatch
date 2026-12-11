/** A link to a chat in this app, as an agent writes one for the user: [its title](dispatch://chat/<its id>), which opens it. */
export const chatLink = (title: string, id: string) => `[${title.replace(/[\\[\]]/g, "\\$&")}](dispatch://chat/${id})`;

/** The chat a link's to: its id; null for any other address. */
export function linkedChat(href: string): string | null {
  return /^dispatch:\/\/chat\/([\w-]+)$/.exec(href)?.[1] ?? null;
}
