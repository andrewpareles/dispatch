import type { ReactElement } from "react";
import { useAgents } from "./api";

/**
 * A plain select of every model of every agent signed in, by agent, as each agent lists them (Claude Code's own list, older
 * models too; Codex's model/list; Antigravity's); `value` null is the first. One no agent offers now still shows, as such.
 */
export function ModelSelect({ value, pick, label }: { value: string | null; pick: (model: string) => void; label: string }): ReactElement {
  const agents = useAgents().filter((a) => a.models.length);
  const shown = value ?? agents.flatMap((a) => a.models).at(0)?.id ?? "";
  const offered = agents.some((a) => a.models.some((m) => m.id === shown));
  // Before the agents' lists have come (the first time they're looked for takes seconds), it's just named.
  const why = agents.length ? " (not offered now)" : "";
  return (
    <select className="model-select" aria-label={label} value={shown} onChange={(e) => pick(e.target.value)}>
      {!offered && shown && <option value={shown}>{`${shown.replace(/^[^:]*:/, "")}${why}`}</option>}
      {agents.map((a) => (
        <optgroup key={a.id} label={a.name}>
          {a.models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
