/** A link to a chat in this app, as an agent writes one for the user: [its title](void://chat/<its id>), which opens it. */
export const chatLink = (title: string, id: string) => `[${title.replace(/[\\[\]]/g, "\\$&")}](void://chat/${id})`;

/** The chat a link's to: its id; null for any other address. Links from before the app was Void say dispatch://. */
export function linkedChat(href: string): string | null {
  return /^(?:void|dispatch):\/\/chat\/([\w-]+)$/.exec(href)?.[1] ?? null;
}
