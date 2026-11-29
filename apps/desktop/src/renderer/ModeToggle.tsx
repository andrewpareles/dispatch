import { ToggleGroup } from "radix-ui";
import type { ChatMode } from "../shared/types";
import { useAiSettings, useSetChatMode } from "./queries";

/** At the right of the chat's header: how chats work, as a conversation (Legacy) or a spec; or, after a line, the worktree's tests. */
export function ModeToggle() {
  const settings = useAiSettings();
  const setMode = useSetChatMode();
  if (!settings) return null;
  return (
    <ToggleGroup.Root
      type="single"
      className="mode-toggle"
      aria-label="Chat mode"
      value={settings.mode}
      onValueChange={(mode) => {
        if (mode) setMode(mode as ChatMode);
      }}
    >
      <ToggleGroup.Item value="legacy" className="mode-toggle-item">
        Legacy
      </ToggleGroup.Item>
      <ToggleGroup.Item value="spec" className="mode-toggle-item">
        Spec
      </ToggleGroup.Item>
      <span className="mode-toggle-line" />
      <ToggleGroup.Item value="tests" className="mode-toggle-item">
        Tests
      </ToggleGroup.Item>
    </ToggleGroup.Root>
  );
}
