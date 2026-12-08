import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Switch } from "radix-ui";
import { api } from "../api";
import "./Settings.css";

const privacyKey = ["privacy-mode"] as const;

/** Settings › Configurations › Privacy mode: on, the app sends no usage data at all (main's analytics.ts), from then on. */
export function PrivacySettings() {
  const client = useQueryClient();
  const on = useQuery({ queryKey: privacyKey, queryFn: api.getPrivacyMode }).data;
  // Its row from the first frame, set once it's read: nothing under it moves as it comes.
  return (
    <label className="setting setting-switch">
      <span>Privacy mode</span>
      <Switch.Root
        className="switch"
        checked={on ?? false}
        disabled={on === undefined}
        onCheckedChange={(next) => {
          client.setQueryData(privacyKey, next);
          api.setPrivacyMode(next).catch(() => void client.invalidateQueries({ queryKey: privacyKey }));
        }}
      >
        <Switch.Thumb className="switch-thumb" />
      </Switch.Root>
    </label>
  );
}
