import { Notification, type BrowserWindow } from "electron";
import { emit } from "./ipc";

// Automated runs keep the window hidden and show no notifications, unless a check asks for them.
const quiet = process.argv.includes("--hidden") && !process.env.DISPATCH_NOTIFICATIONS;

/**
 * Tells the user a chat waits on them, while they're in another app: a notification that, clicked,
 * brings the window up on that chat.
 */
export function notifyWaiting(win: BrowserWindow | null, threadId: string, chat: string, what: string): void {
  if (quiet || !win || win.isDestroyed() || win.isFocused() || !Notification.isSupported()) return;
  const notification = new Notification({ title: chat, body: what });
  notification.on("click", () => {
    if (win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    emit("chat:open", threadId);
  });
  notification.show();
}
