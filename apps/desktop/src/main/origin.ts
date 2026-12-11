import type { Thread } from "../shared/types";
import { currentAccount } from "./account";
import { installId } from "./analytics";

/** Who's making a chat (signed out, no one), who alone can change it, and on which computer (`devices.install_id`). */
export async function origin(): Promise<Pick<Thread, "creator" | "deviceId">> {
  const account = await currentAccount();
  const name = account?.email?.split("@")[0] || "You";
  return { ...(account ? { creator: { id: account.id, name } } : {}), deviceId: installId() };
}
