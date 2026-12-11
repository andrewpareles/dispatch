import { Picker } from "./Picker";
import { useAiSettings, useSetAutoApprove } from "./queries";

const OPTIONS = [
  { value: "ask", label: "Ask" },
  { value: "auto", label: "Auto" },
];

/** Whether commands and file changes wait for the user's OK (Settings › Configurations' setting, for replies under way too); hidden with no model. */
export function PermissionPicker() {
  const settings = useAiSettings();
  const setAutoApprove = useSetAutoApprove();
  if (!settings?.models.length) return null;
  return <Picker label="Permissions" value={settings.autoApprove ? "auto" : "ask"} options={OPTIONS} onChange={(value) => setAutoApprove(value === "auto")} align="end" />;
}
