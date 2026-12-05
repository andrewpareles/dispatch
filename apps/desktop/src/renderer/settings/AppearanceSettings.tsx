import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Theme } from "../../shared/types";
import { api } from "../api";
import { Picker } from "../Picker";
import "./Settings.css";

const THEMES: { value: Theme; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const themeKey = ["theme"] as const;

/** Settings › Configurations › Theme: light, dark, or whatever the system uses; the app switches right away. */
export function AppearanceSettings() {
  const client = useQueryClient();
  const theme = useQuery({ queryKey: themeKey, queryFn: api.getTheme }).data;
  if (!theme) return null;
  return (
    <div className="setting">
      <span className="setting-label">Theme</span>
      <Picker
        label="Theme"
        value={theme}
        options={THEMES}
        onChange={(next) => {
          client.setQueryData(themeKey, next);
          api.setTheme(next as Theme).catch(() => void client.invalidateQueries({ queryKey: themeKey }));
        }}
      />
    </div>
  );
}
