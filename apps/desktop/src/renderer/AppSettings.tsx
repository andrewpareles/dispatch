import { useState, type ReactElement } from "react";
import type { AppSettings as Settings } from "../shared/ipc";
import { call, useAccount, useAgents, useAppSettings } from "./api";
import { ModelSelect } from "./ModelSelect";
import { Section } from "./Section";
import { Modal } from "./ui";

const THEMES = [
  { theme: "system", label: "Same as the Mac" },
  { theme: "light", label: "Light" },
  { theme: "dark", label: "Dark" },
] as const;

/** The app's settings, each changed where it is: who's signed in to Dispatch, the agents signed in here, the model new tasks start with, whether commands ask first, the look. */
export function AppSettings({ onClose }: { onClose: () => void }): ReactElement {
  const [version, setVersion] = useState(0);
  const settings = useAppSettings(version);
  const agents = useAgents();
  const account = useAccount();
  const save = (patch: Partial<Settings>) => void call("saveAppSettings", patch).then(() => setVersion((v) => v + 1));
  return (
    <Modal title="Settings" className="settings app-settings" onClose={onClose}>
      {account?.person && (
        <Section title="Account">
          <div className="row">
            <span className="grow">{account.person.email}</span>
            <button type="button" className="button" onClick={() => void call("signOut").catch((error: unknown) => console.error("Signing out didn't work.", { error }))}>
              Sign out
            </button>
          </div>
        </Section>
      )}
      <Section title="Agents">
        {agents.map((a) => (
          <div key={a.id} className="row agent-row">
            <span className="grow">{a.name}</span>
            <span className="faint">{a.how}</span>
          </div>
        ))}
      </Section>
      <Section>
        <label className="row">
          <span className="grow">Model for new tasks</span>
          <ModelSelect value={settings?.model ?? null} pick={(model) => save({ model })} label="Model for new tasks" />
        </label>
        <label className="row">
          <span className="grow">Ask before commands and file edits</span>
          <input type="checkbox" checked={!(settings?.autoApprove ?? false)} onChange={(e) => save({ autoApprove: !e.target.checked })} />
        </label>
        <label className="row">
          <span className="grow">Look</span>
          <select value={settings?.theme ?? "system"} onChange={(e) => save({ theme: THEMES.find((t) => t.theme === e.target.value)?.theme ?? "system" })}>
            {THEMES.map(({ theme, label }) => (
              <option key={theme} value={theme}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </Section>
    </Modal>
  );
}
