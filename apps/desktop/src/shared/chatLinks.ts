/**
 * A link to a chat in this app, as an agent writes one in what it tells the user: [its title](dispatch://chat/<its id>).
 * A task's agent gets its subagents' (start_branch, list_branches); the app opens the chat when it's clicked.
 */
export const chatLink = (title: string, id: string) => `[${title.replace(/[\\[\]]/g, "\\$&")}](dispatch://chat/${id})`;

/** The chat a link's to, by its address: its id; null for any other address. */
export function linkedChat(href: string): string | null {
  return /^dispatch:\/\/chat\/([\w-]+)$/.exec(href)?.[1] ?? null;
}
