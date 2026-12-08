import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Switch } from "radix-ui";
import { api } from "../api";
import "./Settings.css";

const privacyKey = ["privacy-mode"] as const;

/**
 * Settings › Configurations › Share anonymous analytics?: on unless turned off; off (privacy, as main's analytics.ts keeps it),
 * the app sends no usage data at all, from then on.
 */
export function PrivacySettings() {
  const client = useQueryClient();
  const privacy = useQuery({ queryKey: privacyKey, queryFn: api.getPrivacyMode }).data;
  // Its row from the first frame, set once it's read: nothing under it moves as it comes.
  return (
    <label className="setting setting-switch">
      <span>Share anonymous analytics?</span>
      <Switch.Root
        className="switch"
        checked={privacy === false}
        disabled={privacy === undefined}
        onCheckedChange={(sharing) => {
          client.setQueryData(privacyKey, !sharing);
          api.setPrivacyMode(!sharing).catch(() => void client.invalidateQueries({ queryKey: privacyKey }));
        }}
      >
        <Switch.Thumb className="switch-thumb" />
      </Switch.Root>
    </label>
  );
}
