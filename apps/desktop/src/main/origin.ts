import type { Thread } from "../shared/types";
import { currentAccount } from "./account";
import { installId } from "./analytics";

/**
 * Who's making a chat, and on which computer, kept on it as it's made: its Kanban row names its creator, who alone can
 * change it, and it says which computer it's on (the install id, as `devices.install_id` has it). Signed out, no one.
 */
export async function origin(): Promise<Pick<Thread, "creator" | "deviceId">> {
  const account = await currentAccount();
  const name = account?.email?.split("@")[0] || "You";
  return { ...(account ? { creator: { id: account.id, name } } : {}), deviceId: installId() };
}
