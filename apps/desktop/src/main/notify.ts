import { BrowserWindow, Notification } from "electron";
import { emit } from "./ipc";

// Tests keep the window hidden, and show no notifications.
const quiet = process.argv.includes("--hidden");

/** Tells the user a chat waits on them, while they're in another app: clicked, it brings the window up on that chat. */
export function notify(chat: { id: string; title: string; what: string }): void {
  const win = BrowserWindow.getAllWindows()[0];
  if (quiet || !win || win.isFocused() || !Notification.isSupported()) return;
  const notification = new Notification({ title: chat.title, body: chat.what });
  notification.on("click", () => {
    win.show();
    win.focus();
    emit("openChat", chat.id);
  });
  notification.show();
}
