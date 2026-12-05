import { Picker } from "./Picker";
import { useAiSettings, useSetAutoApprove } from "./queries";

const OPTIONS = [
  { value: "ask", label: "Ask" },
  { value: "auto", label: "Auto" },
];

/**
 * Whether commands and file changes wait for the user's OK: the setting in Settings › Configurations,
 * which applies to replies in progress too. Hidden until there's a model to reply.
 */
export function PermissionPicker() {
  const settings = useAiSettings();
  const setAutoApprove = useSetAutoApprove();
  if (!settings?.models.length) return null;
  return (
    <Picker
      label="Permissions"
      value={settings.autoApprove ? "auto" : "ask"}
      options={OPTIONS}
      onChange={(value) => setAutoApprove(value === "auto")}
      align="end"
    />
  );
}
